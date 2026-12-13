"""HTTP transport for online models used by the annotation Worker."""

import json
import os
import re
from http.client import HTTPException
from socket import timeout
from urllib.error import HTTPError, URLError
from urllib.parse import urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener


class OnlineModelError(RuntimeError):
    def __init__(self, code, provider_error=None):
        super().__init__(code)
        self.code = code
        self.provider_error = provider_error


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def provider_error_details(error, secret):
    def token(value, pattern):
        if (isinstance(value, str) and re.fullmatch(pattern, value)
                and not value.lower().startswith(("sk-", "bearer")) and (not secret or secret not in value)):
            return value
        return None

    detail = {"httpStatus": error.code}
    try:
        raw = error.read(16385) if error.fp is not None else b""
        payload = json.loads(raw) if 0 < len(raw) <= 16384 else {}
    except (OSError, ValueError, HTTPException):
        payload = {}
    if not isinstance(payload, dict):
        payload = {}
    body = payload.get("error")
    if not isinstance(body, dict):
        body = payload
    code_pattern = r"[A-Za-z][A-Za-z0-9_.:-]{0,63}"
    code = next((value for raw in (body.get("code"), payload.get("code"), body.get("type"))
                 if (value := token(raw, code_pattern))), None)
    request_pattern = r"[A-Za-z0-9][A-Za-z0-9_-]{7,95}"
    headers = error.headers or {}
    request_id = next((value for raw in (body.get("request_id"), body.get("requestId"), payload.get("request_id"),
                                         payload.get("requestId"), headers.get("x-request-id"),
                                         headers.get("x-dashscope-request-id"))
                       if (value := token(raw, request_pattern))), None)
    if code:
        detail["code"] = code
    if request_id:
        detail["requestId"] = request_id
    return detail


def request_model(connection, completion, *, schema=None, request_timeout=90):
    endpoint = connection["endpoint"]
    parsed = urlsplit(endpoint)
    hosts = {host.strip().lower() for host in os.getenv("LABELING_ONLINE_MODEL_HOSTS", "").split(",")}
    if (parsed.scheme != "https" or not parsed.hostname or parsed.hostname not in hosts
            or parsed.username or parsed.password or parsed.query or parsed.fragment):
        raise OnlineModelError("MODEL_ENDPOINT_NOT_ALLOWED")

    secret_env = connection.get("apiKeyEnv")
    secret = None
    headers = {"Content-Type": "application/json", "Accept": "application/json"}
    if connection.get("managedCredential"):
        secret = connection.get("apiKey")
        if not secret:
            raise OnlineModelError("MODEL_CREDENTIAL_MISSING")
        headers["Authorization"] = f"Bearer {secret}"
    elif secret_env:
        if secret_env == "DASHSCOPE_API_KEY" and not (
                parsed.hostname == "dashscope.aliyuncs.com" or parsed.hostname.endswith(".maas.aliyuncs.com")
                or parsed.hostname in {"dashscope-intl.aliyuncs.com", "dashscope-us.aliyuncs.com",
                                       "maas.qianwenaiapi.com"}):
            raise OnlineModelError("MODEL_ENDPOINT_NOT_ALLOWED")
        secret = os.getenv(secret_env)
        if not secret:
            raise OnlineModelError("MODEL_CREDENTIAL_MISSING")
        headers["Authorization"] = f"Bearer {secret}"

    protocol = connection["protocol"]
    if protocol == "openai-chat":
        model = connection.get("model")
        if not model:
            raise OnlineModelError("MODEL_CONFIGURATION_INVALID")
        body = {**completion, "model": model, "stream": False}
        if schema is not None:
            body["response_format"] = {"type": "json_object"}
        if connection.get("enableThinking") is not None:
            body["enable_thinking"] = connection["enableThinking"]
    elif protocol == "prediction-v1" and schema is not None:
        content = completion["messages"][0]["content"]
        text = content if isinstance(content, str) else content[0]["text"]
        body = {"model": connection.get("model"), "input": json.loads(text), "outputSchema": schema}
        if not isinstance(content, str):
            body["image"] = content[1]["image_url"]["url"]
    else:
        raise OnlineModelError("MODEL_PROTOCOL_UNSUPPORTED")

    request = Request(endpoint, json.dumps(body, ensure_ascii=False, allow_nan=False).encode(), headers)
    try:
        with build_opener(NoRedirect()).open(request, timeout=request_timeout) as response:
            encoded = response.read(1024 * 1024 + 1)
            if len(encoded) > 1024 * 1024:
                raise OnlineModelError("MODEL_OUTPUT_TOO_LARGE")
            payload = json.loads(encoded)
    except HTTPError as error:
        try:
            detail = provider_error_details(error, secret)
        finally:
            if error.fp is not None:
                error.close()
        if error.code == 429:
            raise OnlineModelError("MODEL_RATE_LIMITED", detail) from None
        if error.code in (401, 403):
            raise OnlineModelError("MODEL_AUTH_FAILED", detail) from None
        if error.code >= 500:
            raise OnlineModelError("MODEL_UNAVAILABLE", detail) from None
        raise OnlineModelError("MODEL_REQUEST_REJECTED", detail) from None
    except (timeout, URLError, OSError) as error:
        reason = getattr(error, "reason", error)
        code = "MODEL_TIMEOUT" if isinstance(reason, timeout) else "MODEL_UNAVAILABLE"
        raise OnlineModelError(code) from None
    except (ValueError, UnicodeError):
        raise OnlineModelError("MODEL_RESPONSE_INVALID_JSON") from None

    return payload


def chat_content(payload):
    try:
        choice = payload["choices"][0]
        finish_reason = choice.get("finish_reason")
    except (AttributeError, KeyError, TypeError, IndexError):
        raise OnlineModelError("MODEL_RESPONSE_NO_ANSWER") from None
    if finish_reason == "length":
        raise OnlineModelError("MODEL_OUTPUT_TRUNCATED")
    message = choice.get("message")
    content = message.get("content") if isinstance(message, dict) else None
    if not isinstance(content, str) or not content.strip():
        raise OnlineModelError("MODEL_RESPONSE_NO_ANSWER")
    return content


def answer(connection, messages, *, request_timeout):
    if connection["protocol"] != "openai-chat":
        raise OnlineModelError("MODEL_PROTOCOL_UNSUPPORTED")
    payload = request_model(connection, {"messages": messages, "max_tokens": 1024},
                            request_timeout=request_timeout)
    return chat_content(payload).strip()


def predict(connection, completion, *, request_timeout=90):
    schema = completion["response_format"]["schema"]
    payload = request_model(connection, completion, schema=schema, request_timeout=request_timeout)
    if connection["protocol"] == "openai-chat":
        try:
            payload = json.loads(chat_content(payload))
        except ValueError:
            raise OnlineModelError("MODEL_OUTPUT_INVALID_JSON") from None

    if not isinstance(payload, dict):
        raise OnlineModelError("MODEL_OUTPUT_NOT_OBJECT")
    required = set(schema["required"])
    missing = required - payload.keys()
    if missing:
        code = "MODEL_OUTPUT_MISSING_LABEL_ID" if "labelId" in missing else "MODEL_OUTPUT_MISSING_FIELDS"
        raise OnlineModelError(code)
    allowed = required | set(schema.get("properties", {}))
    if payload.keys() - allowed:
        raise OnlineModelError("MODEL_OUTPUT_UNEXPECTED_FIELDS")
    confidence = payload.get("confidence")
    if confidence is not None and (type(confidence) not in (int, float) or not 0 <= confidence <= 1):
        raise OnlineModelError("MODEL_OUTPUT_INVALID_CONFIDENCE")
    return payload
