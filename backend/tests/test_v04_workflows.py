import base64
import io
import json
import logging
import threading

import pytest
from PIL import Image

from app import agent, db, store
from app.jobs import run_edit, run_generate
from app.openai_client import OpenAIError


def png_bytes(width=1024, height=1024, mode="RGB"):
    output = io.BytesIO()
    color = (20, 100, 180, 128) if mode == "RGBA" else (20, 100, 180)
    Image.new(mode, (width, height), color).save(output, format="PNG")
    return output.getvalue()


def upload(client, pid, mode="RGB"):
    response = client.post(
        f"/api/projects/{pid}/upload",
        data={"file": (io.BytesIO(png_bytes(mode=mode)), "source.png")},
        content_type="multipart/form-data",
    )
    assert response.status_code == 201
    return response.get_json()["items"][0]


class FakeImageClient:
    def __init__(self):
        self.calls = []
        self.fail = False
        self.image_model = None

    def _response(self, size, quality, n):
        if size == "auto":
            width, height = 1024, 1024
        else:
            width, height = map(int, size.split("x"))
        encoded = base64.b64encode(png_bytes(width, height)).decode()
        return {
            "data": [{"b64_json": encoded}] * n,
            "quality": quality,
            "size": size,
            "usage": {
                "input_tokens": 10, "output_tokens": 20 * n, "total_tokens": 10 + 20 * n,
                "input_tokens_details": {"text_tokens": 10, "image_tokens": 0},
            },
        }

    def generate_images(self, prompt, size, quality, n, reference_paths=None, background=None, complexity=None):
        self.calls.append({
            "kind": "generate", "model": self.image_model, "prompt": prompt, "size": size,
            "quality": quality, "n": n, "references": reference_paths, "complexity": complexity,
        })
        if self.fail:
            raise OpenAIError("假模型失败", kind="api")
        return self._response(size, quality, n)

    def edit_images(self, prompt, paths, size, quality, n=1, background="opaque", output_format=None, mask_path=None, complexity=None):
        self.calls.append({
            "kind": "edit", "model": self.image_model, "prompt": prompt, "paths": paths,
            "size": size, "quality": quality, "n": n, "background": background,
            "output_format": output_format, "mask_path": mask_path, "complexity": complexity,
        })
        if self.fail:
            raise OpenAIError("假模型失败", kind="api")
        return self._response(size, quality, n)


def install_fake(monkeypatch):
    fake = FakeImageClient()
    monkeypatch.setattr("app.jobs.get_client", lambda: fake)
    monkeypatch.setattr("app.routes.submit_generate", lambda job_id: None)
    monkeypatch.setattr("app.routes.submit_edit", lambda job_id: None)
    monkeypatch.setattr(agent, "submit_generate", lambda job_id: None)
    monkeypatch.setattr(agent, "submit_edit", lambda job_id: None)
    return fake


def test_capabilities_settings_and_quality_reset(client, project):
    capabilities = client.get("/api/image-models").get_json()
    assert capabilities["default_model"] == "gpt-image-2.6-sunburst"
    assert len(capabilities["models"]) == 5
    assert "OPENAI_API_KEY" not in json.dumps(capabilities)
    assert project["image_settings"]["model"] == "gpt-image-2.6-sunburst"

    response = client.patch(f"/api/projects/{project['id']}/image-settings", json={
        "model": "gpt-image-2.6-flare", "quality": "xhigh", "complexity": "medium", "size": "1536x864",
    })
    assert response.status_code == 200
    assert response.get_json()["image_settings"]["complexity"] == "medium"
    assert client.get(f"/api/projects/{project['id']}").get_json()["image_settings"]["size"] == "1536x864"

    reset = client.patch(f"/api/projects/{project['id']}/image-settings", json={"model": "gpt-image-2"})
    assert reset.status_code == 200
    assert reset.get_json()["quality_reset"] is True
    assert reset.get_json()["image_settings"]["quality"] == "auto"
    assert reset.get_json()["image_settings"]["complexity"] is None
    assert client.get(f"/api/projects/{project['id']}/image-settings").get_json()["image_settings"]["model"] == "gpt-image-2"


@pytest.mark.parametrize("patch", [
    {"size": "1000x1000"}, {"size": "768x768"}, {"size": "4096x1024"},
    {"model": "unknown"}, {"model": "gpt-image-2", "quality": "max"},
    {"model": "gpt-image-2.5-flare", "complexity": "low"}, {"n": 0}, {"n": 5},
])
def test_invalid_generation_creates_nothing_and_never_calls_model(client, project, monkeypatch, patch):
    fake = install_fake(monkeypatch)
    response = client.post(f"/api/projects/{project['id']}/generate", json={"prompt": "保留原文", **patch})
    assert response.status_code == 400
    assert response.get_json()["error"]
    assert store.list_items(project["id"]) == []
    assert db.query("SELECT * FROM jobs") == []
    assert list(store.assets_dir().iterdir()) == []
    assert fake.calls == []


def test_direct_generation_uses_frozen_snapshot_and_records_usage(client, project, monkeypatch):
    fake = install_fake(monkeypatch)
    response = client.post(f"/api/projects/{project['id']}/generate", json={
        "prompt": "  原始提示词  ", "model": "gpt-image-2.6-flare", "quality": "low",
        "complexity": "medium", "size": "1536x864", "ratio": "1:1", "n": 2,
    })
    assert response.status_code == 202
    created = response.get_json()
    items = [store.get_item(item_id) for item_id in created["item_ids"]]
    assert [(item["width"], item["height"]) for item in items] == [(1536, 864)] * 2
    original_job = db.query_one("SELECT * FROM jobs WHERE id=?", (created["job_id"],))
    original_payload = db.loads(original_job["payload"], {})
    assert original_payload["ratio"] == "16:9"
    assert original_payload["cost_estimate"]["min"] == original_payload["cost_estimate"]["max"]

    client.patch(f"/api/projects/{project['id']}/image-settings", json={"model": "gpt-image-2", "quality": "high"})
    run_generate(created["job_id"])
    assert fake.calls[0]["model"] == "gpt-image-2.6-flare"
    assert fake.calls[0]["size"] == "1536x864"
    assert fake.calls[0]["quality"] == "low"
    assert fake.calls[0]["complexity"] == "medium"
    assert fake.calls[0]["n"] == 2
    asset = store.get_asset(store.get_item(created["item_ids"][0])["asset_id"])
    params = db.loads(asset["params"], {})
    assert params["requested_size"] == "1536x864" and params["size"] == "1536x864"
    assert params["requested_quality"] == "low" and params["quality"] == "low"
    assert params["usage"] == {
        "input_tokens": 10, "output_tokens": 40, "total_tokens": 50,
        "input_tokens_details": {"text_tokens": 10, "image_tokens": 0},
    }
    assert params["cost_estimate"] == original_payload["cost_estimate"]
    assert "b64_json" not in json.dumps(params)


def test_failed_generation_manual_retry_keeps_old_parameters_and_none_complexity(client, project, monkeypatch):
    fake = install_fake(monkeypatch)
    fake.fail = True
    created = client.post(f"/api/projects/{project['id']}/generate", json={
        "prompt": "重试快照", "model": "gpt-image-2.6-flare", "quality": "low",
        "size": "1024x1024", "complexity": "low", "n": 1,
    }).get_json()
    old_job = db.query_one("SELECT * FROM jobs WHERE id=?", (created["job_id"],))
    old_payload = db.loads(old_job["payload"], {})
    old_payload["complexity"] = None
    db.execute("UPDATE jobs SET payload=? WHERE id=?", (db.dumps(old_payload), old_job["id"]))
    run_generate(old_job["id"])
    run_generate(old_job["id"])
    assert len(fake.calls) == 1
    item_id = created["item_ids"][0]
    assert store.get_item(item_id)["status"] == "failed"

    client.patch(f"/api/projects/{project['id']}/image-settings", json={"model": "gpt-image-2", "size": "1792x1008"})
    fake.fail = False
    retry = client.post(f"/api/items/{item_id}/retry")
    assert retry.status_code == 202
    new_payload = db.loads(db.query_one("SELECT payload FROM jobs WHERE id=?", (retry.get_json()["job_id"],))["payload"], {})
    assert new_payload["model"] == "gpt-image-2.6-flare"
    assert new_payload["size"] == "1024x1024"
    assert new_payload["complexity"] is None
    assert new_payload["cost_estimate"] == old_payload["cost_estimate"]
    run_generate(retry.get_json()["job_id"])
    assert fake.calls[-1]["model"] == "gpt-image-2.6-flare"
    assert fake.calls[-1]["complexity"] is None
    assert len(fake.calls) == 2


def test_agent_run_snapshot_tools_and_no_model_override(client, project, monkeypatch):
    fake = install_fake(monkeypatch)
    captured = {}
    monkeypatch.setattr(agent, "start_agent", lambda pid, page_id=None, image_settings=None: captured.setdefault("settings", image_settings) or True)
    response = client.post(f"/api/projects/{project['id']}/messages", json={
        "text": "直接出图", "image_settings": {
            "model": "gpt-image-2", "quality": "high", "size": "1792x1008", "ratio": "16:9", "complexity": None,
        },
    })
    assert response.status_code == 202
    assert captured["settings"]["model"] == "gpt-image-2"
    latest = store.list_messages(project["id"])[-1]
    assert latest["content"]["image_settings"]["size"] == "1792x1008"
    tools = agent.available_tools(0, "gpt-image-2")
    generate_schema = next(tool for tool in tools if tool["name"] == "generate_image")
    assert generate_schema["parameters"]["properties"]["quality"]["enum"] == ["auto", "low", "medium", "high"]
    assert "complexity" not in generate_schema["parameters"]["properties"]
    assert "model" not in generate_schema["parameters"]["properties"]
    tools_26 = agent.available_tools(0, "gpt-image-2.6-flare")
    assert "xhigh" in next(tool for tool in tools_26 if tool["name"] == "generate_image")["parameters"]["properties"]["quality"]["enum"]

    result = agent._tool_generate(project["id"], {
        "prompt": "Agent 原图", "ratio": "16:9", "size": "1792x1008", "quality": "high", "n": 1,
        "reference_asset_ids": [], "name": "Agent 图", "model": "gpt-image-2.6-flare",
    }, threading.Event(), project["active_page_id"], captured["settings"])
    run_generate(result["job_id"])
    assert fake.calls[0]["model"] == "gpt-image-2"
    assert fake.calls[0]["complexity"] is None
    assert fake.calls[0]["size"] == "1792x1008"


def test_agent_invalid_size_creates_no_paid_task(client, project, monkeypatch):
    fake = install_fake(monkeypatch)
    before = len(store.list_messages(project["id"]))
    result = agent._tool_generate(project["id"], {
        "prompt": "不合法", "size": "1000x1000", "quality": "low", "n": 1,
    }, threading.Event())
    assert result["status"] == "failed"
    assert store.list_items(project["id"]) == []
    assert db.query("SELECT * FROM jobs") == []
    assert len(store.list_messages(project["id"])) == before
    assert fake.calls == []


@pytest.mark.parametrize("tool,body,expected_size", [
    ("quick", {"instruction": "只改背景"}, "1024x1024"),
    ("expand", {"ratio": "3:2", "size": "1536x1024"}, "1536x1024"),
    ("remove_bg", {}, "1024x1024"),
])
def test_edit_tools_receive_snapshot(client, project, monkeypatch, tool, body, expected_size):
    fake = install_fake(monkeypatch)
    source = upload(client, project["id"])
    response = client.post(f"/api/items/{source['id']}/edit", json={
        "tool": tool, "model": "gpt-image-2.6-flare", "quality": "medium", "complexity": "medium", **body,
    })
    assert response.status_code == 202
    created = response.get_json()
    payload = db.loads(db.query_one("SELECT payload FROM jobs WHERE id=?", (created["job_id"],))["payload"], {})
    assert payload["model"] == "gpt-image-2.6-flare" and payload["complexity"] == "medium"
    run_edit(created["job_id"])
    call = fake.calls[-1]
    assert call["model"] == "gpt-image-2.6-flare"
    assert call["size"] == expected_size and call["quality"] == "medium" and call["complexity"] == "medium"
    assert store.get_item(source["id"])["status"] == "ready"
    assert store.get_asset(store.get_item(created["item_id"])["asset_id"])["parent_asset_id"] == source["asset_id"]


def test_erase_receives_model_size_and_low_default_complexity(client, project, monkeypatch):
    fake = install_fake(monkeypatch)
    source = upload(client, project["id"])
    mask = Image.new("RGBA", (1024, 1024), (255, 255, 255, 255))
    mask.paste((0, 0, 0, 0), (0, 0, 100, 100))
    output = io.BytesIO()
    mask.save(output, format="PNG")
    response = client.post(f"/api/items/{source['id']}/erase", data={
        "model": "gpt-image-2.6-flare", "quality": "low", "size": "1024x1024",
        "mask": (io.BytesIO(output.getvalue()), "mask.png"),
    }, content_type="multipart/form-data")
    assert response.status_code == 202
    created = response.get_json()
    payload = db.loads(db.query_one("SELECT payload FROM jobs WHERE id=?", (created["job_id"],))["payload"], {})
    assert payload["complexity"] == "low" and payload["n"] == 1
    run_edit(created["job_id"])
    assert fake.calls[0]["model"] == "gpt-image-2.6-flare"
    assert fake.calls[0]["complexity"] == "low"
    assert fake.calls[0]["size"] == "1024x1024"


@pytest.mark.parametrize("mode,expected_background", [("RGB", "opaque"), ("RGBA", "transparent")])
def test_model_enhance_preserves_original_and_uses_exact_target(client, project, monkeypatch, mode, expected_background):
    fake = install_fake(monkeypatch)
    source = upload(client, project["id"], mode=mode)
    response = client.post(f"/api/items/{source['id']}/edit", json={
        "tool": "enhance_model", "model": "gpt-image-2.6-flare", "size": "2048x2048",
        "reference_asset_ids": [source["asset_id"]],
    })
    assert response.status_code == 202
    created = response.get_json()
    payload = db.loads(db.query_one("SELECT payload FROM jobs WHERE id=?", (created["job_id"],))["payload"], {})
    assert payload["quality"] == "high" and payload["complexity"] == "low" and payload["n"] == 1
    assert payload["reference_asset_ids"] == []
    run_edit(created["job_id"])
    call = fake.calls[0]
    assert call["size"] == "2048x2048" and call["n"] == 1
    assert call["background"] == expected_background and call["output_format"] == "png"
    assert call["mask_path"] is None and len(call["paths"]) == 1
    assert "depth of field" in call["prompt"] and "facial identity" in call["prompt"]
    result = store.get_item(created["item_id"])
    assert result["status"] == "ready" and result["width"] == 2048
    assert result["x"] >= source["x"] + source["width"]
    assert store.get_asset(source["asset_id"]) is not None
    result_asset = store.get_asset(result["asset_id"])
    assert result_asset["parent_asset_id"] == source["asset_id"]
    assert result_asset["source"] == "edited"
    assert db.loads(result_asset["params"], {})["tool"] == "enhance_model"


def test_model_enhance_failure_does_not_retry_or_fallback_to_local(client, project, monkeypatch):
    fake = install_fake(monkeypatch)
    fake.fail = True
    source = upload(client, project["id"])
    created = client.post(f"/api/items/{source['id']}/edit", json={
        "tool": "enhance_model", "model": "gpt-image-2.5-flare", "quality": "high", "size": "2048x2048",
    }).get_json()
    run_edit(created["job_id"])
    run_edit(created["job_id"])
    assert len(fake.calls) == 1
    assert len(store.list_items(project["id"])) == 2
    assert store.get_item(created["item_id"])["status"] == "failed"
    fake.fail = False
    retry = client.post(f"/api/items/{created['item_id']}/retry").get_json()
    payload = db.loads(db.query_one("SELECT payload FROM jobs WHERE id=?", (retry["job_id"],))["payload"], {})
    assert payload["model"] == "gpt-image-2.5-flare" and payload["size"] == "2048x2048"
    run_edit(retry["job_id"])
    assert len(fake.calls) == 2


def test_invalid_double_size_is_not_silently_changed(client, project, monkeypatch):
    fake = install_fake(monkeypatch)
    source = upload(client, project["id"])
    response = client.post(f"/api/items/{source['id']}/edit", json={
        "tool": "enhance_model", "model": "gpt-image-2.6-flare", "size": "2048x2048", "quality": "low",
    })
    assert response.status_code == 202
    item_id = response.get_json()["item_id"]
    store.update_item(item_id, status="failed")
    job = db.query_one("SELECT * FROM jobs WHERE item_ids LIKE ?", (f'%"{item_id}"%',))
    payload = db.loads(job["payload"], {})
    payload["size"] = "4000x4000"
    db.execute("UPDATE jobs SET payload=? WHERE id=?", (db.dumps(payload), job["id"]))
    retry = client.post(f"/api/items/{item_id}/retry")
    assert retry.status_code == 202
    retry_job_id = retry.get_json()["job_id"]
    with pytest.raises(ValueError):
        from app.jobs import build_edit_request
        build_edit_request(db.query_one("SELECT * FROM jobs WHERE id=?", (retry_job_id,)), store.get_asset(source["asset_id"]))
    assert len(fake.calls) == 0


def test_cost_estimate_endpoint_has_no_side_effects(client, project, monkeypatch):
    fake = install_fake(monkeypatch)
    exact = client.post("/api/image-cost/estimate", json={
        "model": "gpt-image-2.6-flare", "quality": "low", "size": "896x896", "complexity": "low", "n": 2,
    })
    assert exact.status_code == 200
    assert exact.get_json()["min"] == exact.get_json()["max"] == "0.04536"
    automatic = client.post("/api/image-cost/estimate", json={
        "model": "gpt-image-2.6-flare", "quality": "low", "size": "auto", "complexity": "low", "n": 1,
    })
    assert automatic.get_json()["estimable"] is False
    assert client.post("/api/image-cost/estimate", json={
        "model": "gpt-image-2", "quality": "xhigh", "size": "1024x1024",
    }).status_code == 400
    assert db.query("SELECT * FROM jobs") == []
    assert store.list_items(project["id"]) == []
    assert list(store.assets_dir().iterdir()) == []
    assert fake.calls == []



def test_failed_image_job_logs_safe_metadata(client, project, monkeypatch, caplog):
    fake = install_fake(monkeypatch)
    fake.fail = True
    prompt = "完整提示词不应进入日志"
    created = client.post(f"/api/projects/{project['id']}/generate", json={
        "prompt": prompt, "model": "gpt-image-2.5-flare", "quality": "high", "size": "1536x2048",
    }).get_json()
    caplog.set_level(logging.WARNING, logger="app.jobs")
    run_generate(created["job_id"])
    assert created["job_id"] in caplog.text
    assert "kind=generate" in caplog.text
    assert "model=gpt-image-2.5-flare" in caplog.text
    assert "error_kind=api" in caplog.text
    assert prompt not in caplog.text


def test_unexpected_job_guard_logs_type_without_sensitive_exception(client, project, monkeypatch, caplog):
    install_fake(monkeypatch)
    created = client.post(f"/api/projects/{project['id']}/generate", json={"prompt": "测试"})
    caplog.set_level(logging.ERROR, logger="app.jobs")
    from app.jobs import _guard
    _guard(lambda job_id: (_ for _ in ()).throw(RuntimeError("https://secret-proxy.invalid")), created.get_json()["job_id"])
    assert "RuntimeError" in caplog.text
    assert "secret-proxy" not in caplog.text
