import base64
import io
import json
import threading
from decimal import Decimal

import pytest
from PIL import Image

from app import agent, db, store
from app.image_pricing import estimate_image_cost, output_tokens
from app.jobs import run_generate
from app.usage import calculate_cost, usage_summary


def png_b64(size):
    width, height = map(int, size.split("x"))
    output = io.BytesIO()
    Image.new("RGB", (width, height), (20, 100, 180)).save(output, format="PNG")
    return base64.b64encode(output.getvalue()).decode()


def test_official_output_price_regressions():
    assert output_tokens("gpt-image-2.6-flare", "low", "1024x1024") == 824
    assert estimate_image_cost("gpt-image-2.6-flare", "low", "1024x1024", "low", 1)["min"] == "0.02472"
    assert output_tokens("gpt-image-2", "high", "1024x1024") == 7024
    assert estimate_image_cost("gpt-image-2", "high", "1024x1024", None, 1)["min"] == "0.21072"


def test_image_usage_decimal_cached_and_partial_calculation():
    result = calculate_cost({
        "input_tokens": 1500, "output_tokens": 824, "total_tokens": 2324,
        "input_tokens_details": {"text_tokens": 500, "image_tokens": 1000, "cached_text_tokens": 0, "cached_image_tokens": 0},
    })
    assert result == {"cost_usd": "0.035220000000", "credits": "35.220000000", "cost_status": "complete", "pricing_version": "2026-12-08"}
    cached = calculate_cost({
        "input_tokens": 1500, "output_tokens": 824,
        "input_tokens_details": {"text_tokens": 500, "image_tokens": 1000, "cached_text_tokens": 100, "cached_image_tokens": 200},
    })
    expected = Decimal(400 * 5 + 100 * Decimal("1.25") + 800 * 8 + 200 * 2 + 824 * 30) / Decimal(1_000_000)
    assert Decimal(cached["cost_usd"]) == expected
    partial = calculate_cost({"input_tokens": 1500, "output_tokens": 824})
    assert partial["cost_status"] == "partial" and Decimal(partial["cost_usd"]) == Decimal("0.024720000000")
    assert calculate_cost(None)["cost_status"] == "missing"


def test_agent_text_and_unpriced_tool_costs():
    text = calculate_cost({
        "input_tokens": 1000, "output_tokens": 100,
        "input_tokens_details": {"cached_tokens": 200}, "cache_creation_input_tokens": 100,
    }, "agent_text", "gpt-6.2-sol")
    expected = Decimal(700 * 2 + 200 * Decimal("0.1") + 100 * Decimal("2.5") + 100 * 10) / Decimal(1_000_000)
    assert Decimal(text["cost_usd"]) == expected and text["cost_status"] == "complete"
    assert calculate_cost({"input_tokens": 1, "output_tokens": 1}, "agent_text", "other")["cost_status"] == "unpriced"


@pytest.mark.parametrize("count", [2, 4])
def test_multi_image_job_records_usage_once(client, project, monkeypatch, count):
    class FakeClient:
        image_model = None
        def generate_images(self, prompt, size, quality, n, **kwargs):
            return {
                "data": [{"b64_json": png_b64(size)} for _ in range(n)], "size": size, "quality": quality,
                "usage": {"input_tokens": 0, "output_tokens": 20 * n, "total_tokens": 20 * n},
            }
    monkeypatch.setattr("app.jobs.get_client", lambda: FakeClient())
    monkeypatch.setattr("app.routes.submit_generate", lambda job_id: None)
    created = client.post(f"/api/projects/{project['id']}/generate", json={"prompt": "多张", "n": count, "quality": "low"}).get_json()
    run_generate(created["job_id"])
    events = db.query("SELECT * FROM usage_events WHERE job_id=?", (created["job_id"],))
    assert len(events) == 1
    assert Decimal(events[0]["cost_usd"]) == Decimal("0.0006") * count
    assert len(created["item_ids"]) == count
    for item_id in created["item_ids"]:
        asset = store.get_asset(store.get_item(item_id)["asset_id"])
        assert db.loads(asset["params"], {})["actual_cost"]["task_item_count"] == count
    assert Decimal(usage_summary(project["id"])["total"]["cost_usd"]) == Decimal(events[0]["cost_usd"])


def response_with_usage(request_id, text=""):
    lines = []
    if text:
        lines.append("data: " + json.dumps({"type": "response.output_text.delta", "delta": text}))
    lines.append("data: " + json.dumps({"type": "response.completed", "response": {
        "id": request_id, "output": [], "usage": {"input_tokens": 10, "output_tokens": 5, "total_tokens": 15},
    }}))
    class Response:
        status_code = 200
        def iter_lines(self):
            yield from lines
    class Context:
        def __enter__(self):
            return Response()
        def __exit__(self, *args):
            return False
    return Context()


def test_agent_each_response_and_deepseek_have_separate_events(client, project):
    pid = project["id"]
    message = agent.record_user_message(pid, "两轮文本")
    class TextClient:
        text_model = "gpt-6.2-sol"
        def __init__(self):
            self.count = 0
        def responses_stream(self, *args):
            self.count += 1
            return response_with_usage(f"response-{self.count}", "完成")
    thinking = store.add_message(pid, "assistant", "process", {"pkind": "thinking", "status": "running"})
    text_client = TextClient()
    agent._call_model(pid, text_client, thinking, threading.Event(), page_id=project["active_page_id"], message_id=message["id"])
    agent._call_model(pid, text_client, thinking, threading.Event(), page_id=project["active_page_id"], message_id=message["id"])
    class DeepSeek:
        def search(self, query, count=8):
            return {"results": [], "usage": {"input_tokens": 3, "output_tokens": 0, "total_tokens": 3}}
    agent._tool_search(pid, DeepSeek(), {"query": "测试"}, project["active_page_id"], message["id"])
    events = db.query("SELECT * FROM usage_events WHERE message_id=? ORDER BY created_at,id", (message["id"],))
    assert [event["operation"] for event in events] == ["agent_text", "agent_text", "web_search"]
    assert events[-1]["cost_status"] == "unpriced" and events[-1]["cost_usd"] is None
    summary = client.get(f"/api/projects/{pid}/usage").get_json()
    assert summary["mode"] == "record_only"
    assert next(row for row in summary["categories"] if row["key"] == "agent_text")["event_count"] == 2
    assert next(row for row in summary["categories"] if row["key"] == "deepseek_tool")["unpriced_count"] == 1


@pytest.mark.parametrize("text_tokens,image_tokens", [(400, 1000), (500, 1100)])
def test_image_usage_with_mismatched_input_classification_is_partial(text_tokens, image_tokens):
    result = calculate_cost({
        "input_tokens": 1500, "output_tokens": 824, "total_tokens": 2324,
        "input_tokens_details": {
            "text_tokens": text_tokens, "image_tokens": image_tokens,
            "cached_text_tokens": 0, "cached_image_tokens": 0,
        },
    })
    assert result["cost_status"] == "partial"
    assert Decimal(result["cost_usd"]) == Decimal("0.024720000000")


def test_agent_text_rejects_cached_plus_cache_write_above_input():
    result = calculate_cost({
        "input_tokens": 1000, "output_tokens": 100, "total_tokens": 1100,
        "input_tokens_details": {"cached_tokens": 700},
        "cache_creation_input_tokens": 500,
    }, "agent_text", "gpt-6.2-sol")
    assert result["cost_status"] == "partial"
    assert result["cost_usd"] is None
    assert result["credits"] is None
