import json
import logging
import threading

import httpx
import pytest

from app import agent, store
from app.openai_client import OpenAIError


def text_response(text):
    class Resp:
        status_code = 200

        def iter_lines(self):
            yield "data: " + json.dumps({"type": "response.output_text.delta", "delta": text})
            yield "data: " + json.dumps({"type": "response.completed", "response": {"output": []}})

    class CM:
        def __enter__(self):
            return Resp()

        def __exit__(self, *args):
            return False

    return CM()


def thinking_message(pid):
    return store.add_message(pid, "assistant", "process", {"pkind": "thinking", "status": "running", "text": "思考中…"})


def test_stream_retries_connection_entry_without_logging_exception_details(project, monkeypatch, caplog):
    pid = project["id"]
    calls = []
    monkeypatch.setattr(agent.time, "sleep", lambda seconds: None)

    class FakeClient:
        def responses_stream(self, input_items, tools=None):
            calls.append(1)
            if len(calls) == 1:
                raise httpx.ConnectError("https://secret-token.invalid/v1/responses")
            return text_response("连接已恢复")

    caplog.set_level(logging.WARNING, logger="app.agent")
    output, text = agent._call_model(pid, FakeClient(), thinking_message(pid), threading.Event())

    assert output == []
    assert text == "连接已恢复"
    assert len(calls) == 2
    assert "阶段=connect" in caplog.text
    assert "ConnectError" in caplog.text
    assert "secret-token" not in caplog.text


def test_stream_retries_iter_lines_disconnect_and_replaces_partial_text(project, monkeypatch):
    pid = project["id"]
    calls = []
    monkeypatch.setattr(agent.time, "sleep", lambda seconds: None)

    class Interrupted:
        status_code = 200

        def iter_lines(self):
            yield "data: " + json.dumps({"type": "response.output_text.delta", "delta": "不完整内容"})
            raise httpx.RemoteProtocolError("incomplete chunked read")

    class InterruptedCM:
        def __enter__(self):
            return Interrupted()

        def __exit__(self, *args):
            return False

    class FakeClient:
        def responses_stream(self, input_items, tools=None):
            calls.append(1)
            return InterruptedCM() if len(calls) == 1 else text_response("完整回复")

    output, text = agent._call_model(pid, FakeClient(), thinking_message(pid), threading.Event())

    assert output == []
    assert text == "完整回复"
    assert len(calls) == 2
    messages = [m for m in store.list_messages(pid) if m["kind"] == "text"]
    assert len(messages) == 1
    assert messages[0]["content"]["text"] == "完整回复"


def test_stream_retry_count_is_finite(project, monkeypatch):
    pid = project["id"]
    calls = []
    monkeypatch.setattr(agent.time, "sleep", lambda seconds: None)

    class FakeClient:
        def responses_stream(self, input_items, tools=None):
            calls.append(1)
            raise httpx.ConnectError("offline")

    with pytest.raises(OpenAIError) as exc_info:
        agent._call_model(pid, FakeClient(), thinking_message(pid), threading.Event())

    assert exc_info.value.kind == "connect"
    assert len(calls) == agent.TEXT_STREAM_RETRIES + 1
