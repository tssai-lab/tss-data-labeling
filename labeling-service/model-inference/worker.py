"""Consume labeling executions using a fixed model configuration."""

import argparse
import base64
import json
import math
import os
from pathlib import Path
import re
import shutil
import sys
import tempfile
import threading
import time
from urllib.error import HTTPError
from urllib.parse import urlencode, urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener
from uuid import UUID
from xml.etree import ElementTree

import prelabel
import online_model
from online_model import OnlineModelError


IMAGE_CLASSIFICATION = ("image-classification", "1.0.0")
TIME_SERIES_WINDOW = ("time-series-window", "2.0.0")
STRUCTURED_ENTITY_EXTRACTION = ("structured-entity-extraction", "1.0.0")
STRUCTURED_ENTITY_RESULT = "structured-entity-result@1.0.0"
SEMI_STRUCTURED_RELATION = ("semi-structured-relation-annotation", "1.0.0")
SEMI_STRUCTURED_RELATION_RESULT = "semi-structured-relation-result@1.0.0"
MAX_RECORD_ENTITIES = 1000
MAX_MODEL_IMAGE_BYTES = 20 * 1024 * 1024
ENTITY_FIELD = re.compile(r"(?:只|仅)在\s*`?([^`\s，。；]+)`?\s*字段(?:中|内)")
PROMPT_PLACEHOLDER = re.compile(r"\{\{\s*(sample|labels|output_contract)\s*\}\}")
CONFIDENCE_INSTRUCTION = (
    'Include a top-level "confidence" field with a JSON number from 0 to 1 that reflects your confidence '
    'in the annotation for the entire sample. Apply any project-specific scoring criteria. '
    'Use a lower score when the evidence is weak. Return null if you cannot assess confidence.'
)


def custom_ai_prompt(execution):
    value = (execution.get("editorConfig") or {}).get("aiPrompt")
    return value.strip() if isinstance(value, str) else ""


def prompt_content(execution, defaults, *, sample, labels):
    defaults = {**defaults, "task": f'{defaults["task"]} {CONFIDENCE_INSTRUCTION}'}
    custom = custom_ai_prompt(execution)
    if not custom:
        return json.dumps(defaults, ensure_ascii=False, allow_nan=False)

    # The editable instructions and the task's required protocol travel together.
    contract = {key: defaults[key] for key in ("task", "outputExamples", "completionRule") if key in defaults}
    sections = {"sample": sample, "labels": labels, "output_contract": contract}
    used = set()

    def insert(match):
        name = match.group(1)
        used.add(name)
        return json.dumps(sections[name], ensure_ascii=False, allow_nan=False)

    rendered = PROMPT_PLACEHOLDER.sub(insert, custom)
    if (execution.get("onlineModel") or {}).get("protocol") == "prediction-v1":
        # Prediction services consume the original structured input, including sample fields.
        return json.dumps({**defaults, "guidelines": rendered}, ensure_ascii=False, allow_nan=False)
    request = {"instructions": rendered, **{name: value for name, value in sections.items() if name not in used}}
    if defaults.get("batchNotes"):
        request["batchNotes"] = defaults["batchNotes"]
    return json.dumps(request, ensure_ascii=False, allow_nan=False)


def pointer_token(key):
    return key.replace("~", "~0").replace("/", "~1")


def record_fields(value, path=""):
    if isinstance(value, dict):
        for key, child in value.items():
            yield from record_fields(child, f"{path}/{pointer_token(key)}")
    elif isinstance(value, list):
        for index, child in enumerate(value):
            yield from record_fields(child, f"{path}/{index}")
    elif isinstance(value, (int, float)) or (isinstance(value, str) and value.strip()):
        yield path, value


def entity_properties(fields, label_ids):
    return {
        "path": {"type": "string", "enum": list(fields)},
        "text": {"type": "string", "minLength": 1},
        "occurrence": {"type": "integer", "minimum": 1},
        "labelId": {"type": "string", "enum": sorted(label_ids)},
    }


def resolve_entities(proposed, fields, label_ids):
    if not isinstance(proposed, list) or len(proposed) > MAX_RECORD_ENTITIES:
        raise OnlineModelError("MODEL_OUTPUT_INVALID_ENTITIES")
    entities = []
    seen = set()
    matches = {}
    for entity in proposed:
        if not isinstance(entity, dict) or entity.keys() != {"path", "text", "occurrence", "labelId"}:
            raise OnlineModelError("MODEL_OUTPUT_INVALID_ENTITIES")
        field_path, text = entity["path"], entity["text"]
        occurrence, label = entity["occurrence"], entity["labelId"]
        if (not isinstance(field_path, str) or not isinstance(text, str) or not text.strip()
                or type(occurrence) is not int or occurrence < 1 or not isinstance(label, str)):
            raise OnlineModelError("MODEL_OUTPUT_INVALID_ENTITIES")
        if label not in label_ids:
            raise OnlineModelError("MODEL_LABEL_UNMAPPED")
        source = fields.get(field_path)
        if source is None:
            raise OnlineModelError("MODEL_OUTPUT_ENTITY_NOT_FOUND")
        match_key = (field_path, text)
        if match_key not in matches:
            matches[match_key] = [match.start() for match in re.finditer(re.escape(text), source)]
        positions = matches[match_key]
        if occurrence > len(positions):
            raise OnlineModelError("MODEL_OUTPUT_ENTITY_NOT_FOUND")
        start = len(source[:positions[occurrence - 1]].encode("utf-16-le")) // 2
        end = start + len(text.encode("utf-16-le")) // 2
        span = (field_path, start, end, label)
        if span in seen:
            raise OnlineModelError("MODEL_OUTPUT_INVALID_ENTITIES")
        seen.add(span)
        entities.append({"id": f"prediction-{len(entities)}", "path": field_path,
                         "start": start, "end": end, "labelId": label})
    return entities


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


def label_binding(control, target_name, tag):
    aliases = {}
    for option in control.iter(tag):
        label = option.attrib["value"]
        alias = option.get("alias") or label
        if aliases.setdefault(label, alias) != alias:
            raise ValueError("A project label has multiple result aliases")
    if not aliases or any(label.startswith("$") for label in aliases):
        raise ValueError("Expected static project labels")
    return {
        "fromName": control.attrib["name"], "toName": target_name,
        "labels": list(aliases), "labelAliases": aliases,
    }


def binding_for(config, mode):
    root = ElementTree.fromstring(config["labelConfig"])
    control_tag = {"image": "Choices", "pcb": "RectangleLabels", "timeseries": "TimeSeriesLabels"}[mode]
    controls = list(root.iter(control_tag))
    if len(controls) != 1:
        raise ValueError("Expected one matching annotation control")
    control = controls[0]
    object_tag = "TimeSeries" if mode == "timeseries" else "Image"
    targets = [node for node in root.iter(object_tag) if node.get("name") == control.attrib["toName"]]
    if len(targets) != 1:
        raise ValueError("Expected one bound data object")
    target = targets[0]
    source = target.attrib["value"]
    if not source.startswith("$"):
        raise ValueError("Expected a data-bound input")
    tag = "Choice" if mode == "image" else "Label"
    binding = label_binding(control, target.attrib["name"], tag)
    if mode == "timeseries":
        daily = root.find(".//Choices[@name='energy_daily']")
        rationale = root.find(".//TextArea[@name='energy_rationale']")
        if ((daily is not None and rationale is not None) or
                (binding["fromName"] == "energy_events" and (daily is not None or rationale is not None))):
            if (daily is None or rationale is None
                    or daily.get("toName") != binding["toName"]
                    or rationale.get("toName") != binding["toName"]):
                raise ValueError("Energy day and rationale controls must bind to the same curve")
            binding["daily"] = label_binding(daily, binding["toName"], "Choice")
            binding["daily"]["required"] = daily.get("required") == "true"
            binding["rationale"] = rationale.attrib["name"]
    return binding, source[1:], target


class Worker:
    def __init__(self, base, key, model):
        address = urlsplit(base)
        if address.scheme not in {"http", "https"} or not address.netloc or address.path not in {"", "/"} or address.query or address.fragment or address.username:
            raise ValueError("Expected an internal HTTP(S) origin")
        self.base = base.rstrip("/") + "/internal/labeling/v1"
        self.key = key
        self.model = model

    def request(self, method, path, body=None, query=None, key=None):
        headers = {"X-Worker-Key": self.key}
        data = None
        if body is not None:
            data = json.dumps(body, allow_nan=False).encode()
            headers["Content-Type"] = "application/json"
        if key:
            headers["Idempotency-Key"] = key
        url = self.base + path + ("?" + urlencode(query) if query else "")
        return build_opener(NoRedirect()).open(Request(url, data, headers, method=method), timeout=30)

    def call(self, method, path, body=None, query=None, key=None):
        with self.request(method, path, body, query, key) as response:
            return None if response.status == 204 else json.load(response)

    def report_stage(self, path, lease, execution, stage):
        if execution.get("sampleProgressVersion") == 1:
            self.call("PUT", path + "/progress", dict(lease, stage=stage))

    def run_inference(self, path, lease, execution, predict, *args):
        self.report_stage(path, lease, execution, "INFERENCE_STARTED")
        result = predict(*args)
        self.report_stage(path, lease, execution, "INFERENCE_COMPLETED")
        return result

    def classify_image(self, path, lease, execution):
        connection = execution.get("onlineModel") or self.model.get("options", {}).get("onlineModel")
        if not connection:
            raise OnlineModelError("MODEL_CONFIGURATION_INVALID")
        labels = execution["labels"]
        label_ids = [label["id"] for label in labels]
        input_data = self.call("GET", path + "/data", query=lease)
        expected_url = f"/internal/labeling/v1{path}/file?{urlencode(lease)}"
        if input_data.get("inputFormat") != "image" or input_data.get("url") != expected_url:
            raise OnlineModelError("MODEL_INPUT_INVALID")
        with self.request("GET", path + "/file", query=lease) as response:
            media_type = response.headers.get_content_type()
            if media_type not in {"image/jpeg", "image/png"}:
                raise OnlineModelError("MODEL_INPUT_INVALID")
            binary = response.read(MAX_MODEL_IMAGE_BYTES + 1)
        if not binary or len(binary) > MAX_MODEL_IMAGE_BYTES:
            raise OnlineModelError("MODEL_INPUT_INVALID")
        self.report_stage(path, lease, execution, "SAMPLE_READ")
        image = base64.b64encode(binary).decode("ascii")
        prompt = {
            "task": (
                'Classify the image using the project guidelines. Return only a JSON object. '
                'Use the exact key "labelId" and the selected label ID as its value.'
            ),
            "guidelines": execution.get("specInstructions") or "",
            "batchNotes": execution.get("instructions") or "",
            "labels": [{"id": label["id"], "name": label["name"]} for label in labels],
        }
        completion = {
            "messages": [{"role": "user", "content": [
                {"type": "text", "text": prompt_content(execution, prompt,
                    sample="The image is attached to this request.", labels=prompt["labels"])},
                {"type": "image_url", "image_url": {"url": f"data:{media_type};base64,{image}"}},
            ]}],
            "response_format": {"type": "json_object", "schema": {
                "type": "object",
                "required": ["labelId"],
                "properties": {
                    "labelId": {"type": "string", "enum": label_ids},
                    "confidence": {"type": ["number", "null"], "minimum": 0, "maximum": 1},
                },
            }},
        }
        answer = self.run_inference(path, lease, execution, online_model.predict, connection, completion)
        if answer["labelId"] not in label_ids:
            raise OnlineModelError("MODEL_LABEL_UNMAPPED")
        return {"labelId": answer["labelId"]}, answer.get("confidence")

    def annotate_time_series(self, path, lease, execution):
        connection = execution.get("onlineModel") or self.model.get("options", {}).get("onlineModel")
        if not connection:
            raise OnlineModelError("MODEL_CONFIGURATION_INVALID")
        sample = self.call("GET", path + "/data", query=lease)
        self.report_stage(path, lease, execution, "SAMPLE_READ")
        if sample.get("inputFormat") != "time-series-window-input-v2":
            raise OnlineModelError("MODEL_INPUT_INVALID")
        series = sample["series"]
        times, values = series["time"], series["value"]
        if (not isinstance(times, list) or not isinstance(values, list)
                or not 2 <= len(times) <= 50000 or len(times) != len(values)
                or any(type(point) is not int for point in times)
                or any(first >= second for first, second in zip(times, times[1:]))
                or any(value is not None and (type(value) not in (int, float) or not math.isfinite(value))
                       for value in values)):
            raise OnlineModelError("MODEL_INPUT_INVALID")

        labels = [{"id": label["id"], "name": label["name"]} for label in execution["labels"]]
        label_ids = {label["id"] for label in labels}
        allow_empty = (execution.get("editorConfig") or {}).get("completion", {}).get("allowEmpty") is True
        last_index = len(times) - 1
        prompt = {
            "task": (
                'Annotate the series using the project guidelines. Return only a JSON object with a '
                '"windows" array. Each window has exactly "startIndex", '
                '"endIndex", and "labelId". Use zero-based indices into series.time and series.value. '
                f'Both endpoints must be integer sample indices from 0 through {last_index}, inclusive. '
                'The start index must be strictly less than the end index. '
                f'If a window spans the full sample, use startIndex=0 and endIndex={last_index}. '
                'A null reading is missing data. '
                'Use only label IDs from labels.'
            ),
            "guidelines": execution.get("specInstructions") or "",
            "batchNotes": execution.get("instructions") or "",
            "labels": labels,
            "allowEmpty": allow_empty,
            "completionRule": "Return an empty array if no window applies." if allow_empty
                else "At least one valid window is required to complete the task.",
            "timeUnit": "unix-milliseconds",
            "series": {"time": times, "value": values},
            "context": {key: sample[key] for key in ("dateLocal", "dailyKwh", "timeZone") if key in sample},
        }
        completion = {
            "messages": [{"role": "user", "content": prompt_content(execution, prompt,
                sample={key: prompt[key] for key in ("series", "context", "timeUnit")}, labels=labels)}],
            "response_format": {"type": "json_object", "schema": {
                "type": "object",
                "required": ["windows"],
                "properties": {
                    "windows": {"type": "array", "minItems": 0 if allow_empty else 1, "maxItems": 10000,
                                "items": {"type": "object", "additionalProperties": False,
                                          "required": ["startIndex", "endIndex", "labelId"],
                                          "properties": {
                                              "startIndex": {"type": "integer", "minimum": 0, "maximum": last_index},
                                              "endIndex": {"type": "integer", "minimum": 0, "maximum": last_index},
                                              "labelId": {"type": "string", "enum": sorted(label_ids)},
                                          }}},
                    "confidence": {"type": ["number", "null"], "minimum": 0, "maximum": 1},
                },
            }},
        }
        answer = self.run_inference(path, lease, execution, online_model.predict, connection, completion)
        proposed = answer["windows"]
        if not isinstance(proposed, list) or len(proposed) > 10000:
            raise OnlineModelError("MODEL_OUTPUT_INVALID_WINDOWS")
        if not proposed and not allow_empty:
            raise OnlineModelError("MODEL_OUTPUT_EMPTY_WINDOWS")
        windows = []
        for index, window in enumerate(proposed):
            if not isinstance(window, dict) or window.keys() != {"startIndex", "endIndex", "labelId"}:
                raise OnlineModelError("MODEL_OUTPUT_INVALID_WINDOWS")
            start, end, label = window["startIndex"], window["endIndex"], window["labelId"]
            boundary_error = None
            if type(start) is not int or type(end) is not int:
                boundary_error = "MODEL_OUTPUT_WINDOW_INDEX_TYPE"
            elif not (0 <= start <= last_index and 0 <= end <= last_index):
                boundary_error = "MODEL_OUTPUT_WINDOW_INDEX_RANGE"
            elif start >= end:
                boundary_error = "MODEL_OUTPUT_WINDOW_INDEX_ORDER"
            if boundary_error:
                endpoints = {
                    name: {"type": type(value).__name__,
                           "value": value if type(value) is int and value.bit_length() <= 53 else None}
                    for name, value in (("startIndex", start), ("endIndex", end))
                }
                diagnostic = {"samplePath": path, "generation": lease["generation"],
                              "window": index, "lastIndex": last_index,
                              "code": boundary_error, **endpoints}
                print(f"Invalid time window: {json.dumps(diagnostic)}", file=sys.stderr, flush=True)
                raise OnlineModelError(boundary_error)
            if not isinstance(label, str) or label not in label_ids:
                raise OnlineModelError("MODEL_LABEL_UNMAPPED")
            windows.append({"id": f"prediction-{index}", "startTime": times[start],
                            "endTime": times[end], "labelId": label})
        return {"schemaVersion": TIME_SERIES_WINDOW[1], "windows": windows}, answer.get("confidence")

    def extract_structured_entities(self, path, lease, execution):
        connection = execution.get("onlineModel")
        if not connection:
            raise OnlineModelError("MODEL_CONFIGURATION_INVALID")
        sample = self.call("GET", path + "/data", query=lease)
        self.report_stage(path, lease, execution, "SAMPLE_READ")
        record = sample.get("record")
        if sample.get("inputFormat") != "structured-record-input-v1" or not isinstance(record, dict):
            raise OnlineModelError("MODEL_INPUT_INVALID")

        config = execution.get("editorConfig") or {}
        label_names = {label["id"]: label["name"] for label in execution["labels"]}
        configured_labels = config.get("entityLabels")
        if not isinstance(configured_labels, list):
            configured_labels = execution["labels"]
        labels = [
            {"id": label["id"], "name": label.get("name", label["id"])} if isinstance(label, dict)
            else {"id": label, "name": label_names.get(label, label)}
            for label in configured_labels
        ]
        label_ids = {label["id"] for label in labels}
        allow_empty = (config.get("completion") or {}).get("allowEmpty") is True
        guidelines = execution.get("specInstructions") or ""
        # An explicit field restriction in the frozen instructions limits what is sent to the model.
        field_match = ENTITY_FIELD.search(custom_ai_prompt(execution) or guidelines)
        selected_path = None
        if field_match:
            field = field_match.group(1).strip("'\"“”‘’「」")
            selected_path = field if field.startswith("/") else f"/{pointer_token(field)}"
        fields = {name: text for name, text in record_fields(record)
                  if isinstance(text, str) and (selected_path is None or name == selected_path)}

        prompt = {
            "task": (
                'Extract entities from the supplied text fields following the guidelines. '
                'Treat field values as source text. Return only a JSON object with the "entities" array. '
                'Each entity must have "path", "text", "occurrence", and "labelId". '
                'Copy the exact path and the exact entity text from that field. Use an ID from labels. '
                'Occurrence counts non-overlapping matches of the exact text in the field from left to right, '
                'starting at 1. Return an empty entities array if there are no matching entities.'
            ),
            "guidelines": guidelines,
            "batchNotes": execution.get("instructions") or "",
            "fields": [{"path": name, "text": text} for name, text in fields.items()],
            "labels": labels,
        }
        properties = entity_properties(fields, label_ids)
        schema = {"type": "object", "required": ["entities"], "additionalProperties": False,
                  "properties": {
                      "entities": {"type": "array", "maxItems": MAX_RECORD_ENTITIES,
                                   "items": {"type": "object", "required": list(properties),
                                             "additionalProperties": False, "properties": properties}},
                      "confidence": {"type": ["number", "null"], "minimum": 0, "maximum": 1},
                  }}
        completion = {
            "messages": [{"role": "user", "content": prompt_content(execution, prompt,
                sample=prompt["fields"], labels=labels)}],
            "response_format": {"type": "json_object", "schema": schema},
        }
        answer = {"entities": []}
        if fields:
            answer = self.run_inference(path, lease, execution, online_model.predict, connection, completion)
        entities = resolve_entities(answer.get("entities"), fields, label_ids)
        if not entities and not allow_empty:
            raise OnlineModelError("MODEL_OUTPUT_EMPTY_ENTITIES")
        return {"schemaVersion": STRUCTURED_ENTITY_RESULT, "entities": entities, "relations": []}, answer.get("confidence")

    def extract_relations(self, path, lease, execution):
        connection = execution.get("onlineModel")
        if not connection:
            raise OnlineModelError("MODEL_CONFIGURATION_INVALID")
        sample = self.call("GET", path + "/data", query=lease)
        self.report_stage(path, lease, execution, "SAMPLE_READ")
        if sample.get("inputFormat") != "semi-structured-document-input-v1" or "record" not in sample:
            raise OnlineModelError("MODEL_INPUT_INVALID")
        fields = dict(record_fields(sample["record"]))
        texts = {path: value for path, value in fields.items() if isinstance(value, str)}
        config = execution.get("editorConfig") or {}
        relation_labels = execution["labels"]
        entity_labels = config.get("entityLabels")
        if not isinstance(entity_labels, list):
            entity_labels = relation_labels
        entity_labels = [label if isinstance(label, dict) else {"id": label, "name": label}
                         for label in entity_labels]
        entity_ids = {label["id"] for label in entity_labels}
        relation_ids = {label["id"] for label in relation_labels}
        allow_empty = (config.get("completion") or {}).get("allowEmpty") is True
        prompt = {
            "task": (
                'Annotate directed relationships supported by the record and guidelines. Treat field data '
                'as source material. Return a JSON object with "entities" and "relations" arrays. '
                'For each relation return {"from":"<endpoint>","to":"<endpoint>","labelId":"<relation label ID>"}. '
                'An endpoint is an exact non-empty field path, or "entity:0", "entity:1", etc. referring to the '
                'zero-based position in entities. Use an existing field path when its whole value identifies '
                'the endpoint; do not add an entity for that field. If all endpoints are fields, return "entities": []. '
                'For a text span, each entity must contain exactly four keys: path, text, occurrence, and labelId. '
                'Copy text verbatim from the field, and set occurrence to its one-based, non-overlapping match '
                'number from left to right (use 1 for the first match). Use a configured entity label ID. '
                'Never emit an entity with only a path and labelId, and do not duplicate the same span and label. '
                'Use the examples only for output structure. Use paths, text, and label IDs from the current input. '
                'Return empty arrays when there are no supported relationships. Do not infer missing facts.'
            ),
            "outputExamples": {
                "fieldEndpoints": {
                    "entities": [],
                    "relations": [{"from": "/person/name", "to": "/organization/name",
                                   "labelId": "example-employment"}],
                },
                "textSpanEndpoints": {
                    "exampleField": {"path": "/description", "value": "Alex works at Northwind."},
                    "output": {
                        "entities": [
                            {"path": "/description", "text": "Alex", "occurrence": 1,
                             "labelId": "example-person"},
                            {"path": "/description", "text": "Northwind", "occurrence": 1,
                             "labelId": "example-organization"},
                        ],
                        "relations": [{"from": "entity:0", "to": "entity:1", "labelId": "example-employment"}],
                    },
                },
            },
            "guidelines": execution.get("specInstructions") or "",
            "batchNotes": execution.get("instructions") or "",
            "fields": [{"path": field_path, "value": value} for field_path, value in fields.items()],
            "entityLabels": entity_labels,
            "relationLabels": relation_labels,
        }
        properties = entity_properties(texts, entity_ids)
        relation_properties = {
            "from": {"type": "string", "minLength": 1},
            "to": {"type": "string", "minLength": 1},
            "labelId": {"type": "string", "enum": sorted(relation_ids)},
        }
        entity_array = {"type": "array", "maxItems": 0}
        if texts and entity_ids:
            entity_array = {"type": "array", "maxItems": MAX_RECORD_ENTITIES, "items": {
                "type": "object", "required": list(properties), "properties": properties,
                "additionalProperties": False}}
        schema = {
            "type": "object", "required": ["entities", "relations"], "additionalProperties": False,
            "properties": {
                "entities": entity_array,
                "relations": {"type": "array", "maxItems": MAX_RECORD_ENTITIES, "items": {
                    "type": "object", "required": list(relation_properties),
                    "properties": relation_properties, "additionalProperties": False}},
                "confidence": {"type": ["number", "null"], "minimum": 0, "maximum": 1},
            },
        }
        answer = {"entities": [], "relations": []}
        if fields:
            completion = {
                "messages": [{"role": "user", "content": prompt_content(execution, prompt,
                    sample=prompt["fields"], labels={"entityLabels": entity_labels, "relationLabels": relation_labels})}],
                "response_format": {"type": "json_object", "schema": schema},
            }
            answer = self.run_inference(path, lease, execution, online_model.predict, connection, completion)
        entities = resolve_entities(answer.get("entities"), texts, entity_ids)
        proposed = answer.get("relations")
        if not isinstance(proposed, list) or len(proposed) > MAX_RECORD_ENTITIES:
            raise OnlineModelError("MODEL_OUTPUT_INVALID_RELATIONS")
        if not proposed and not allow_empty:
            raise OnlineModelError("MODEL_OUTPUT_EMPTY_RELATIONS")
        endpoints = {field_path: field_path for field_path in fields if field_path}
        endpoints.update({f"entity:{index}": entity["id"] for index, entity in enumerate(entities)})
        relations = []
        seen = set()
        for relation in proposed:
            if (not isinstance(relation, dict) or relation.keys() != relation_properties.keys()
                    or any(not isinstance(value, str) for value in relation.values())):
                raise OnlineModelError("MODEL_OUTPUT_INVALID_RELATIONS")
            label = relation["labelId"]
            if label not in relation_ids:
                raise OnlineModelError("MODEL_LABEL_UNMAPPED")
            source, target = endpoints.get(relation["from"]), endpoints.get(relation["to"])
            if source is None or target is None or source == target:
                raise OnlineModelError("MODEL_OUTPUT_INVALID_RELATION_ENDPOINT")
            key = (source, target, label)
            if key not in seen:
                seen.add(key)
                relations.append({"from": source, "to": target, "labelId": label})
        return {"schemaVersion": SEMI_STRUCTURED_RELATION_RESULT, "entities": entities,
                "relations": relations}, answer.get("confidence")

    def infer(self, path, lease, execution):
        input_data = self.call("GET", path + "/data", query=lease)
        mode = self.model["mode"]
        config = execution["editorConfig"]
        binding, source, target = binding_for(config, mode)
        task_data = input_data["task"]["data"]
        request = dict(self.model.get("options", {}), binding=binding)
        if execution.get("onlineModel") is not None:
            request["onlineModel"] = execution["onlineModel"]
        spec_instructions = (execution.get("specInstructions") or "").strip()
        batch_notes = (execution.get("instructions") or "").strip()
        request["guidelines"] = spec_instructions or batch_notes or request.get("guidelines", "")
        if spec_instructions and batch_notes:
            request["batchNotes"] = batch_notes
        if mode == "timeseries":
            self.report_stage(path, lease, execution, "SAMPLE_READ")
            columns = task_data[source]
            channel, = target.findall("Channel")
            request.update(mode="timeseries", times=columns[target.attrib["timeColumn"]],
                           values=columns[channel.attrib["column"]])
            context = dict(task_data.get("history_summary") or {})
            if "daily_kwh" in task_data:
                context["dailyKwh"] = task_data["daily_kwh"]
            request["sample"] = context
            if binding["fromName"] == "energy_events" and config.get("timeseriesPrelabelMode") != "instructions":
                request["legacyEnergyRules"] = config.get("energyRules", {})
            else:
                request["seriesMetadata"] = {
                    "timeColumn": target.attrib["timeColumn"],
                    "measurementColumn": channel.attrib["column"],
                    "units": channel.get("units"),
                }
                for key in ("station", "date", "context"):
                    if key in task_data:
                        context[key] = task_data[key]
            return self.run_inference(path, lease, execution, prelabel.prompted_prediction, request)

        resource, = [item for item in input_data["resources"] if item["field"] == source]
        suffix = {"image/jpeg": ".jpg", "image/png": ".png"}.get(resource["mediaType"])
        if suffix is None:
            raise ValueError("Expected JPEG or PNG")
        with tempfile.TemporaryDirectory() as directory:
            image = Path(directory) / ("input" + suffix)
            resource_id = UUID(resource["resourceId"])
            with self.request("GET", f"{path}/resources/{resource_id}", query=lease) as response:
                with image.open("wb") as output:
                    shutil.copyfileobj(response, output)
            self.report_stage(path, lease, execution, "SAMPLE_READ")
            request["image"] = str(image)
            if mode == "image":
                request.pop("mode", None)
                return self.run_inference(path, lease, execution, prelabel.prompted_prediction, request)

            from PIL import Image

            project_labels = set(binding["labels"])
            request["classMap"] = {
                name: label for name, label in request["classMap"].items() if label in project_labels
            }
            if not request["classMap"]:
                raise ValueError("No model classes map to the project labels")
            candidates = self.run_inference(path, lease, execution, prelabel.yolo, dict(request, mode="detection"))
            with Image.open(image) as opened:
                width, height = opened.size
            for candidate in candidates:
                candidate.update(original_width=width, original_height=height)
            return prelabel.Prediction(candidates)

    def execute(self, execution):
        execution_id = UUID(execution["executionId"])
        path = f"/executions/{execution_id}"
        lease = {"generation": execution["generation"]}
        stop = threading.Event()
        lost = threading.Event()

        def heartbeat():
            while not stop.wait(30):
                try:
                    self.call("POST", path + "/heartbeat", lease)
                except OSError:
                    lost.set()
                    return

        thread = threading.Thread(target=heartbeat, daemon=True)
        thread.start()
        try:
            cursor = None
            connection = execution.get("onlineModel")
            needs_credential = connection is not None and connection.get("managedCredential")
            while not lost.is_set():
                query = dict(lease, limit=20)
                if cursor:
                    query["cursor"] = cursor
                page = self.call("GET", path + "/items", query=query)
                for item in page["items"]:
                    if lost.is_set():
                        return
                    if item.get("outputStatus") in {"SUCCEEDED", "FAILED"}:
                        continue
                    sample_id = UUID(item["sampleId"])
                    output_path = f"{path}/outputs/{sample_id}"
                    try:
                        if needs_credential:
                            try:
                                credential = self.call("GET", path + "/credential", query=lease)
                            except HTTPError as error:
                                if error.code in (404, 503):
                                    raise OnlineModelError("MODEL_CREDENTIAL_UNAVAILABLE") from None
                                raise
                            execution = dict(execution, onlineModel=dict(connection, apiKey=credential["apiKey"]))
                            needs_credential = False
                        sample_path = f"{path}/samples/{sample_id}"
                        binding = (execution.get("templateId"), execution.get("templateVersion"))
                        if binding == IMAGE_CLASSIFICATION:
                            result, confidence = self.classify_image(sample_path, lease, execution)
                        elif binding == TIME_SERIES_WINDOW:
                            result, confidence = self.annotate_time_series(sample_path, lease, execution)
                        elif binding == STRUCTURED_ENTITY_EXTRACTION:
                            result, confidence = self.extract_structured_entities(sample_path, lease, execution)
                        elif binding == SEMI_STRUCTURED_RELATION:
                            result, confidence = self.extract_relations(sample_path, lease, execution)
                        else:
                            prediction = self.infer(sample_path, lease, execution)
                            candidates = prediction.candidates
                            for index, candidate in enumerate(candidates):
                                candidate["id"] = f"prediction-{index}"
                            result = {"result": candidates}
                            if not candidates:
                                result["emptyReason"] = "模型未生成有依据的标注候选"
                            confidence = prediction.confidence
                        if lost.is_set():
                            return
                        self.call("PUT", output_path, dict(lease, status="SUCCEEDED", result=result,
                                                          confidence=confidence))
                    except OnlineModelError as error:
                        if lost.is_set():
                            return
                        self.fail_item(output_path, lease, error.code, error.provider_error)
                    except HTTPError as error:
                        if error.code != 422:
                            raise
                        self.fail_item(output_path, lease, "MODEL_RESULT_INCOMPATIBLE")
                    except (ValueError, KeyError, TypeError, RuntimeError, ImportError, OSError) as error:
                        if isinstance(error, OSError) and not isinstance(error, FileNotFoundError):
                            raise
                        if lost.is_set():
                            return
                        print(f"Sample {sample_id} failed ({type(error).__name__})", file=sys.stderr)
                        self.fail_item(output_path, lease, "MODEL_INFERENCE_FAILED")
                cursor = page.get("nextCursor")
                if cursor is None and not lost.is_set():
                    self.call("POST", path + "/finish", lease, key=f"finish-{execution_id}-{lease['generation']}")
                    return
        finally:
            stop.set()
            thread.join(timeout=1)

    def fail_item(self, path, lease, code, provider_error=None):
        failure = dict(lease, status="FAILED", errorCode=code,
                       errorMessage="Model inference or candidate validation failed")
        if provider_error:
            failure["providerError"] = provider_error
        self.call("PUT", path, failure)

    def run_once(self):
        online = self.model["mode"] in {"image", "timeseries", "structured", "semi-structured"} and os.getenv("LABELING_ONLINE_MODEL_HOSTS", "").strip()
        query = {"onlineModels": "true", "managedCredentials": "true"} if online else None
        execution = self.call("POST", "/executions/claim", query=query)
        if execution is None:
            return False
        self.execute(execution)
        return True


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("config", type=Path)
    parser.add_argument("--once", action="store_true")
    args = parser.parse_args()
    config = json.loads(args.config.read_text(encoding="utf-8-sig"))
    worker = Worker(config["baseUrl"], os.environ["LABELING_MODEL_WORKER_KEY"], config["model"])
    if args.once:
        worker.run_once()
        return
    while True:
        try:
            if not worker.run_once():
                time.sleep(3)
        except OSError as error:
            print(f"Worker request failed ({type(error).__name__})", file=sys.stderr)
            time.sleep(5)


if __name__ == "__main__":
    main()
