import io
import json
from pathlib import Path
from email.message import Message
import unittest
from unittest.mock import Mock, patch
from uuid import uuid4

import prelabel
from worker import CONFIDENCE_INSTRUCTION, Worker, binding_for, prompt_content
import online_model


IMAGE_CONFIG = """<View><Image name="image" value="$image"/>
<Choices name="classification" toName="image" required="true">
<Choice value="正常" alias="label_2b26b6c99549c8823763b5c7e0e7ee32"/>
<Choice value="异常" alias="label_31e67818e7804b2d5b7493f1196399a3"/>
</Choices></View>"""


class WorkerLabelsTest(unittest.TestCase):
    def test_confidence_instruction_accompanies_default_and_custom_prompts(self):
        defaults = {"task": "返回标签 ID", "guidelines": "标注说明", "labels": ["ok"]}
        task = f'返回标签 ID {CONFIDENCE_INSTRUCTION}'
        for editor_config in ({}, {"aiPrompt": "  "}):
            self.assertEqual(json.loads(prompt_content({"editorConfig": editor_config}, defaults,
                                                        sample="样本", labels=["ok"])), {**defaults, "task": task})
        execution = {"editorConfig": {"aiPrompt": "标注说明"}}
        self.assertEqual(json.loads(prompt_content(execution, defaults, sample="样本", labels=["ok"])), {
            "instructions": "标注说明", "sample": "样本", "labels": ["ok"],
            "output_contract": {"task": task},
        })
        execution["onlineModel"] = {"protocol": "prediction-v1"}
        execution["editorConfig"]["aiPrompt"] = "另写指令"
        self.assertEqual(json.loads(prompt_content(execution, defaults, sample="样本", labels=["ok"])),
                         {**defaults, "task": task, "guidelines": "另写指令"})

    def test_custom_ai_prompt_reaches_each_native_model_request(self):
        record = {"person": "张三", "description": "张三任职于星河科技", "company": "星河科技"}
        cases = [
            ("image", "classify_image", {"inputFormat": "image", "url": "/internal/labeling/v1/sample/file?generation=1"},
             {"labelId": "ok", "confidence": 0.8}, "labelId", "image is attached"),
            ("timeseries", "annotate_time_series", {"inputFormat": "time-series-window-input-v2",
             "series": {"time": [0, 1000], "value": [2, 3]}},
             {"windows": [{"startIndex": 0, "endIndex": 1, "labelId": "ok"}]}, "windows", "series"),
            ("structured", "extract_structured_entities", {"inputFormat": "structured-record-input-v1", "record": record},
             {"entities": [{"path": "/person", "text": "张三", "occurrence": 1, "labelId": "ok"}],
              "confidence": 0}, "entities", "/person"),
            ("semi-structured", "extract_relations", {"inputFormat": "semi-structured-document-input-v1", "record": record},
             {"entities": [], "relations": [{"from": "/person", "to": "/company", "labelId": "ok"}],
              "confidence": None}, "relations", "/company"),
        ]
        for mode, method, data, answer, expected_result, sample_text in cases:
            with self.subTest(mode=mode):
                worker = Worker("http://127.0.0.1:8083", "fixture", {"mode": mode})
                worker.call = Mock(return_value=data)
                image = io.BytesIO(b"fixture image")
                image.headers = Message()
                image.headers["Content-Type"] = "image/png"
                worker.request = Mock(return_value=image)
                execution = {"onlineModel": {"protocol": "openai-chat"}, "labels": [{"id": "ok", "name": "目标"}],
                             "specInstructions": "人工说明", "instructions": "本轮说明",
                             "editorConfig": {"aiPrompt": "自定义指令 {{sample}} {{labels}} {{output_contract}}"}}
                with patch.object(online_model, "predict", return_value=answer) as predict:
                    result, confidence = getattr(worker, method)("/sample", {"generation": 1}, execution)
                content = predict.call_args.args[1]["messages"][0]["content"]
                if isinstance(content, list):
                    self.assertTrue(content[1]["image_url"]["url"].startswith("data:image/png;base64,"))
                    content = content[0]["text"]
                sent = json.loads(content)
                self.assertEqual(set(sent), {"instructions", "batchNotes"})
                self.assertIn("自定义指令", sent["instructions"])
                self.assertIn(sample_text, sent["instructions"])
                self.assertIn('"id": "ok"', sent["instructions"])
                self.assertIn(expected_result, sent["instructions"])
                self.assertIn(json.dumps(CONFIDENCE_INSTRUCTION)[1:-1], sent["instructions"])
                self.assertNotIn("人工说明", content)
                self.assertEqual(sent["batchNotes"], "本轮说明")
                self.assertEqual(confidence, answer.get("confidence"))
                self.assertTrue(result)

    def test_relation_worker_writes_field_and_entity_endpoints(self):
        execution_id, sample_id = uuid4(), uuid4()
        root = f"/executions/{execution_id}"
        worker = Worker("http://127.0.0.1:8083", "fixture", {"mode": "semi-structured"})
        execution = {
            "executionId": str(execution_id), "generation": 1, "sampleProgressVersion": 1,
            "templateId": "semi-structured-relation-annotation", "templateVersion": "1.0.0",
            "onlineModel": {"protocol": "openai-chat"},
            "labels": [{"id": "works_for", "name": "任职于"}],
            "editorConfig": {"entityLabels": [{"id": "person", "name": "人员"}]},
        }
        record = {"description": "😀周予清任职于云岫智造", "company": {"name": "云岫智造"}, "person": "周予清"}

        def respond(method, endpoint, body=None, query=None, key=None):
            if endpoint == "/executions/claim":
                self.assertEqual(query, {"onlineModels": "true", "managedCredentials": "true"})
                return execution
            if endpoint == root + "/items":
                return {"items": [{"sampleId": str(sample_id)}]}
            if endpoint.endswith("/data"):
                return {"inputFormat": "semi-structured-document-input-v1", "record": record}
            return None

        worker.call = Mock(side_effect=respond)
        answer = {
            "entities": [{"path": "/description", "text": "周予清", "occurrence": 1, "labelId": "person"}],
            "relations": [{"from": "entity:0", "to": "/company/name", "labelId": "works_for"},
                          {"from": "/person", "to": "/company/name", "labelId": "works_for"}],
        }
        with patch.dict("os.environ", {"LABELING_ONLINE_MODEL_HOSTS": "models.example.test"}), \
                patch.object(online_model, "predict", return_value=answer) as predict:
            self.assertTrue(worker.run_once())
        completion = predict.call_args.args[1]
        prompt = json.loads(completion["messages"][0]["content"])
        examples = prompt["outputExamples"]
        self.assertEqual(examples["fieldEndpoints"]["entities"], [])
        span_output = examples["textSpanEndpoints"]["output"]
        self.assertEqual([set(entity) for entity in span_output["entities"]],
                         [{"path", "text", "occurrence", "labelId"}] * 2)
        self.assertEqual(span_output["relations"][0]["from"], "entity:0")
        self.assertEqual(span_output["relations"][0]["to"], "entity:1")
        worker.call.assert_any_call("PUT", f"{root}/outputs/{sample_id}", {
            "generation": 1, "status": "SUCCEEDED", "confidence": None,
            "result": {
                "schemaVersion": "semi-structured-relation-result@1.0.0",
                "entities": [{"id": "prediction-0", "path": "/description", "start": 2, "end": 5, "labelId": "person"}],
                "relations": [{**answer["relations"][0], "from": "prediction-0"}, answer["relations"][1]],
            },
        })

    def test_relation_worker_validates_endpoints_labels_and_empty_results(self):
        worker = Worker("http://127.0.0.1:8083", "fixture", {"mode": "semi-structured"})
        worker.call = Mock(return_value={"inputFormat": "semi-structured-document-input-v1",
                                        "record": {"person": "张三", "company": "星河科技"}})
        execution = {"onlineModel": {"protocol": "openai-chat"},
                     "labels": [{"id": "works_for", "name": "任职于"}]}
        relation = {"from": "/person", "to": "/company", "labelId": "works_for"}
        for proposed, code in [
            ([dict(relation, to="entity:5")], "MODEL_OUTPUT_INVALID_RELATION_ENDPOINT"),
            ([dict(relation, to="/person")], "MODEL_OUTPUT_INVALID_RELATION_ENDPOINT"),
            ([dict(relation, labelId="unknown")], "MODEL_LABEL_UNMAPPED"),
            ([], "MODEL_OUTPUT_EMPTY_RELATIONS"),
        ]:
            with self.subTest(code=code), patch.object(online_model, "predict", return_value={"entities": [], "relations": proposed}):
                with self.assertRaisesRegex(online_model.OnlineModelError, f"^{code}$"):
                    worker.extract_relations("/sample", {"generation": 1}, execution)
        execution["editorConfig"] = {"completion": {"allowEmpty": True}}
        with patch.object(online_model, "predict", return_value={"entities": [], "relations": []}):
            result, _ = worker.extract_relations("/sample", {"generation": 1}, execution)
            self.assertEqual(result["relations"], [])

    def test_structured_worker_sends_only_the_specified_field_and_resolves_repeated_mentions(self):
        execution_id, sample_id = uuid4(), uuid4()
        root = f"/executions/{execution_id}"
        path = f"{root}/samples/{sample_id}"
        lease = {"generation": 1}
        worker = Worker("http://127.0.0.1:8083", "fixture", {"mode": "structured"})
        record = {"record_id": "REC-001", "title": "设备交付", "description": "😀周予清又遇到周予清"}
        execution = {"executionId": str(execution_id), **lease, "templateId": "structured-entity-extraction",
                     "templateVersion": "1.0.0", "onlineModel": {"protocol": "openai-chat"},
                     "sampleProgressVersion": 1,
                     "labels": [{"id": "person", "name": "人物"}], "specInstructions": "只在 description 字段中标注人物。"}

        def respond(method, endpoint, body=None, query=None, key=None):
            if endpoint == "/executions/claim":
                self.assertEqual(query, {"onlineModels": "true", "managedCredentials": "true"})
                return execution
            if endpoint == root + "/items":
                return {"items": [{"sampleId": str(sample_id)}]}
            if endpoint == path + "/data":
                self.assertEqual(query, lease)
                return {"inputFormat": "structured-record-input-v1", "record": record}
            return None

        worker.call = Mock(side_effect=respond)
        with patch.dict("os.environ", {"LABELING_ONLINE_MODEL_HOSTS": "models.example.test"}), \
                patch.object(online_model, "predict", return_value={"entities": [
                    {"path": "/description", "text": "周予清", "occurrence": 1, "labelId": "person"},
                    {"path": "/description", "text": "周予清", "occurrence": 2, "labelId": "person"},
                ]}) as predict:
            self.assertTrue(worker.run_once())
        prompt = json.loads(predict.call_args.args[1]["messages"][0]["content"])
        self.assertEqual(prompt["fields"], [{"path": "/description", "text": record["description"]}])
        self.assertEqual(prompt["guidelines"], execution["specInstructions"])
        self.assertEqual(prompt["labels"], execution["labels"])
        worker.call.assert_any_call("PUT", f"{root}/outputs/{sample_id}", dict(lease, status="SUCCEEDED",
            result={"schemaVersion": "structured-entity-result@1.0.0", "relations": [], "entities": [
                {"id": "prediction-0", "path": "/description", "start": 2, "end": 5, "labelId": "person"},
                {"id": "prediction-1", "path": "/description", "start": 8, "end": 11, "labelId": "person"},
            ]}, confidence=None))
        worker.call.assert_any_call("POST", root + "/finish", lease, key=f"finish-{execution_id}-1")
        writes = [(call.args[1], call.args[2].get("stage")) for call in worker.call.call_args_list
                  if call.args[0] == "PUT"]
        self.assertEqual(writes, [(path + "/progress", "SAMPLE_READ"),
                                  (path + "/progress", "INFERENCE_STARTED"),
                                  (path + "/progress", "INFERENCE_COMPLETED"),
                                  (f"{root}/outputs/{sample_id}", None)])

    def test_failed_model_call_does_not_report_inference_completed(self):
        worker = Worker("http://127.0.0.1:8083", "fixture", {"mode": "structured"})
        worker.call = Mock(return_value={"inputFormat": "structured-record-input-v1",
                                        "record": {"description": "周予清"}})
        execution = {"sampleProgressVersion": 1, "onlineModel": {"protocol": "openai-chat"},
                     "labels": [{"id": "person", "name": "人物"}]}
        lease = {"generation": 2}
        with patch.object(online_model, "predict", side_effect=online_model.OnlineModelError("MODEL_ERROR")):
            with self.assertRaises(online_model.OnlineModelError):
                worker.extract_structured_entities("/sample", lease, execution)
        stages = [call.args[2] for call in worker.call.call_args_list if call.args[0] == "PUT"]
        self.assertEqual(stages, [dict(lease, stage="SAMPLE_READ"), dict(lease, stage="INFERENCE_STARTED")])

    def test_structured_worker_rejects_unmatched_mentions_and_respects_empty_completion(self):
        worker = Worker("http://127.0.0.1:8083", "fixture", {"mode": "structured"})
        worker.call = Mock(return_value={"inputFormat": "structured-record-input-v1",
                                        "record": {"description": "周予清", "title": "周予清"}})
        execution = {"labels": [{"id": "person", "name": "人物"}], "onlineModel": {"protocol": "openai-chat"},
                     "specInstructions": "仅在 `/description` 字段内抽取。"}
        entity = {"path": "/description", "text": "周予清", "occurrence": 1, "labelId": "person"}
        for entities, code in [([], "MODEL_OUTPUT_EMPTY_ENTITIES"),
                               ([dict(entity, path="/title")], "MODEL_OUTPUT_ENTITY_NOT_FOUND"),
                               ([dict(entity, occurrence=2)], "MODEL_OUTPUT_ENTITY_NOT_FOUND"),
                               ([dict(entity, labelId="other")], "MODEL_LABEL_UNMAPPED"),
                               ([entity, entity], "MODEL_OUTPUT_INVALID_ENTITIES")]:
            with self.subTest(code=code), patch.object(online_model, "predict", return_value={"entities": entities}):
                with self.assertRaisesRegex(online_model.OnlineModelError, f"^{code}$"):
                    worker.extract_structured_entities("/sample", {"generation": 1}, execution)
        execution["editorConfig"] = {"completion": {"allowEmpty": True}}
        with patch.object(online_model, "predict", return_value={"entities": []}):
            result, confidence = worker.extract_structured_entities("/sample", {"generation": 1}, execution)
        self.assertEqual(result, {"schemaVersion": "structured-entity-result@1.0.0", "entities": [], "relations": []})
        self.assertIsNone(confidence)

    def test_native_time_series_uses_original_time_axis_and_reports_invalid_bounds(self):
        execution_id = uuid4()
        good, bad = uuid4(), uuid4()
        root = f"/executions/{execution_id}"
        lease = {"generation": 2}
        worker = Worker("http://127.0.0.1:8083", "fixture", {"mode": "timeseries"})
        times = [1700000000000, 1700003600000, 1700010800000]

        def respond(method, endpoint, body=None, query=None, key=None):
            if endpoint == root + "/items":
                return {"items": [{"sampleId": str(good)}, {"sampleId": str(bad)}]}
            if endpoint.endswith("/data"):
                self.assertEqual(query, lease)
                return {"inputFormat": "time-series-window-input-v2",
                        "series": {"time": times, "value": [4.2, None, 9.3]}}
            return None

        worker.call = Mock(side_effect=respond)
        worker.request = Mock(side_effect=AssertionError("Unexpected file request"))
        with patch.object(online_model, "predict", side_effect=[
            {"windows": [{"startIndex": 1, "endIndex": 2, "labelId": "spike"}]},
            {"windows": [{"startIndex": 1, "endIndex": 3, "labelId": "spike"}]},
        ]) as predict, patch("sys.stderr", new_callable=io.StringIO) as diagnostics:
            worker.execute({"executionId": str(execution_id), **lease, "templateId": "time-series-window",
                            "templateVersion": "2.0.0", "onlineModel": {"protocol": "openai-chat"},
                            "labels": [{"id": "spike", "name": "尖峰"}],
                            "specInstructions": "区间内能耗突然升高时标记尖峰", "instructions": "重点看末尾"})
        prompt = json.loads(predict.call_args_list[0].args[1]["messages"][0]["content"])
        self.assertIn("from 0 through 2, inclusive", prompt["task"])
        self.assertIn("startIndex=0 and endIndex=2", prompt["task"])
        self.assertEqual(prompt["series"], {"time": times, "value": [4.2, None, 9.3]})
        self.assertEqual(prompt["guidelines"], "区间内能耗突然升高时标记尖峰")
        self.assertEqual(prompt["batchNotes"], "重点看末尾")
        worker.call.assert_any_call("PUT", f"{root}/outputs/{good}", dict(lease, status="SUCCEEDED",
                                    result={"schemaVersion": "2.0.0", "windows": [
                                        {"id": "prediction-0", "startTime": times[1], "endTime": times[2], "labelId": "spike"}]},
                                    confidence=None))
        worker.call.assert_any_call("PUT", f"{root}/outputs/{bad}", dict(lease, status="FAILED",
                                    errorCode="MODEL_OUTPUT_WINDOW_INDEX_RANGE",
                                    errorMessage="Model inference or candidate validation failed"))
        detail = json.loads(diagnostics.getvalue().split(": ", 1)[1])
        self.assertEqual(detail["samplePath"], f"{root}/samples/{bad}")
        self.assertEqual(detail["startIndex"], {"type": "int", "value": 1})
        self.assertEqual(detail["endIndex"], {"type": "int", "value": 3})
        self.assertEqual(detail["lastIndex"], 2)
        worker.call.assert_any_call("POST", root + "/finish", lease, key=f"finish-{execution_id}-2")

    def test_native_time_series_distinguishes_order_from_type_and_omits_model_text(self):
        worker = Worker("http://127.0.0.1:8083", "fixture", {"mode": "timeseries"})
        worker.call = Mock(return_value={"inputFormat": "time-series-window-input-v2",
                                        "series": {"time": [0, 1000], "value": [1, 1]}})
        execution = {"labels": [{"id": "spike", "name": "尖峰"}], "onlineModel": {"protocol": "openai-chat"}}
        for start, end, code in [(1, 0, "MODEL_OUTPUT_WINDOW_INDEX_ORDER"),
                                 ("untrusted model text", 1, "MODEL_OUTPUT_WINDOW_INDEX_TYPE")]:
            with self.subTest(code=code), patch("sys.stderr", new_callable=io.StringIO) as diagnostics, \
                    patch.object(online_model, "predict", return_value={
                        "windows": [{"startIndex": start, "endIndex": end, "labelId": "spike"}]}):
                with self.assertRaisesRegex(online_model.OnlineModelError, f"^{code}$"):
                    worker.annotate_time_series("/sample", {"generation": 1}, execution)
                self.assertNotIn("untrusted model text", diagnostics.getvalue())

    def test_native_time_series_empty_result_follows_frozen_completion_rule(self):
        worker = Worker("http://127.0.0.1:8083", "fixture", {"mode": "timeseries"})
        worker.call = Mock(return_value={"inputFormat": "time-series-window-input-v2",
                                        "series": {"time": [0, 1000], "value": [1, 1]}})
        execution = {"labels": [{"id": "spike", "name": "尖峰"}], "onlineModel": {"protocol": "openai-chat"}}
        with patch.object(online_model, "predict", return_value={"windows": []}):
            with self.assertRaisesRegex(online_model.OnlineModelError, "^MODEL_OUTPUT_EMPTY_WINDOWS$"):
                worker.annotate_time_series("/sample", {"generation": 1}, execution)
            execution["editorConfig"] = {"completion": {"allowEmpty": True}}
            self.assertEqual(worker.annotate_time_series("/sample", {"generation": 1}, execution),
                             ({"schemaVersion": "2.0.0", "windows": []}, None))

    def test_native_classification_writes_plugin_result_and_rejects_unknown_label(self):
        execution_id = uuid4()
        sample_ids = [uuid4(), uuid4()]
        root = f"/executions/{execution_id}"
        lease = {"generation": 2}
        connection = {"protocol": "openai-chat"}
        worker = Worker("http://127.0.0.1:8083", "fixture", {"mode": "image"})

        def respond(method, endpoint, body=None, query=None, key=None):
            if endpoint == root + "/items":
                return {"items": [{"sampleId": str(sample)} for sample in sample_ids]}
            if endpoint.endswith("/data"):
                self.assertEqual(query, lease)
                return {"inputFormat": "image", "url":
                        "/internal/labeling/v1" + endpoint.removesuffix("/data") + "/file?generation=2"}
            return None

        def image_response(method, endpoint, query):
            self.assertEqual(method, "GET")
            self.assertEqual(query, lease)
            self.assertTrue(endpoint.endswith("/file"))
            response = io.BytesIO(b"fixture image")
            response.headers = Message()
            response.headers["Content-Type"] = "image/png"
            return response

        worker.call = Mock(side_effect=respond)
        worker.request = Mock(side_effect=image_response)
        with patch.object(online_model, "predict", side_effect=[
            {"labelId": "defect", "confidence": 0.8}, {"labelId": "unknown"},
        ]) as predict:
            worker.execute({"executionId": str(execution_id), **lease,
                            "templateId": "image-classification", "templateVersion": "1.0.0",
                            "labels": [{"id": "defect", "name": "缺陷"}],
                            "specInstructions": "有裂纹标为缺陷", "onlineModel": connection})
        model_connection, completion = predict.call_args_list[0].args
        self.assertEqual(model_connection, connection)
        content = completion["messages"][0]["content"]
        self.assertEqual(json.loads(content[0]["text"])["guidelines"], "有裂纹标为缺陷")
        self.assertTrue(content[1]["image_url"]["url"].startswith("data:image/png;base64,"))
        worker.call.assert_any_call("PUT", f"{root}/outputs/{sample_ids[0]}",
                                    dict(lease, status="SUCCEEDED", result={"labelId": "defect"}, confidence=0.8))
        worker.call.assert_any_call("PUT", f"{root}/outputs/{sample_ids[1]}",
                                    dict(lease, status="FAILED", errorCode="MODEL_LABEL_UNMAPPED",
                                         errorMessage="Model inference or candidate validation failed"))
        worker.call.assert_any_call("POST", root + "/finish", lease, key=f"finish-{execution_id}-2")

    def test_worker_loads_managed_key_once_and_keeps_claim_payload_unchanged(self):
        worker = Worker("http://127.0.0.1:8083", "fixture-worker", {"mode": "image"})
        execution_id = uuid4()
        path = f"/executions/{execution_id}"
        execution = {"executionId": str(execution_id), "generation": 4,
                     "onlineModel": {"managedCredential": True, "protocol": "openai-chat"}}
        items = [{"sampleId": str(uuid4())} for _ in range(2)]
        worker.infer = Mock(return_value=prelabel.Prediction([]))

        def respond(method, endpoint, body=None, query=None, key=None):
            if endpoint == path + "/items":
                return {"items": items}
            if endpoint == path + "/credential":
                self.assertEqual(query, {"generation": 4})
                return {"apiKey": "fixture-managed"}
            self.assertNotIn("fixture-managed", json.dumps(body))
            return None

        worker.call = Mock(side_effect=respond)
        worker.execute(execution)
        self.assertEqual(worker.infer.call_count, 2)
        worker.call.assert_any_call("GET", path + "/credential", query={"generation": 4})
        self.assertEqual(sum(call.args[1] == path + "/credential" for call in worker.call.call_args_list), 1)
        self.assertNotIn("apiKey", execution["onlineModel"])
        for call in worker.infer.call_args_list:
            self.assertEqual(call.args[2]["onlineModel"]["apiKey"], "fixture-managed")

    def test_image_uses_display_labels_in_prompt_and_serializes_selected_alias(self):
        worker = Worker("http://127.0.0.1:8083", "fixture", {
            "mode": "image", "options": {"weights": "stub", "projector": "stub"},
        })
        worker.call = Mock(return_value={
            "task": {"data": {"image": "000.JPG"}},
            "resources": [{"field": "image", "mediaType": "image/jpeg",
                           "resourceId": "c55a319e-03d0-4f48-9d41-23e4d7802cab"}],
        })
        worker.request = Mock(return_value=io.BytesIO(b"test image"))

        def respond(**kwargs):
            prompt = json.loads(kwargs["messages"][0]["content"][0]["text"])
            self.assertEqual(prompt["labels"], ["正常", "异常"])
            self.assertEqual(prompt["guidelines"], "发现表面裂痕就标异常。")
            model_output = json.dumps({"label": "异常"})
            return {"choices": [{"message": {"content": model_output}}]}

        model = Mock()
        model.create_chat_completion.side_effect = respond
        with patch.object(prelabel, "prompted_model", return_value=model):
            prediction = worker.infer("/sample", {"generation": 1}, {
                "editorConfig": {"labelConfig": IMAGE_CONFIG},
                "specInstructions": "发现表面裂痕就标异常。",
            })
        self.assertEqual(prediction.candidates[0]["value"]["choices"], ["label_31e67818e7804b2d5b7493f1196399a3"])
        self.assertIsNone(prediction.confidence)

    def test_energy_daily_and_interval_controls_use_their_own_aliases(self):
        xml = Path(__file__).with_name("energy-prelabel.xml").read_text(encoding="utf-8")
        xml = xml.replace('<Choice value="低负荷"', '<Choice value="低负荷" alias="label_low"')
        xml = xml.replace('<Label value="尖峰"', '<Label value="尖峰" alias="label_spike"')
        binding, _, _ = binding_for({"labelConfig": xml}, "timeseries")
        regions = prelabel.prompted_intervals(binding, [7, 8], [{"label": "尖峰", "start": 8, "end": 8}])
        candidates = prelabel.series_result(binding, regions, "低负荷", "08 时读数升高。")
        self.assertEqual(candidates[0]["value"]["choices"], ["label_low"])
        self.assertEqual(candidates[1]["value"]["timeserieslabels"], ["label_spike"])

    def test_image_labels_without_alias_keep_their_values(self):
        xml = IMAGE_CONFIG.replace(' alias="label_2b26b6c99549c8823763b5c7e0e7ee32"', "")
        binding, _, _ = binding_for({"labelConfig": xml}, "image")
        self.assertEqual(prelabel.result(binding, "choices", {"choices": ["正常"]})["value"]["choices"],
                         ["正常"])
