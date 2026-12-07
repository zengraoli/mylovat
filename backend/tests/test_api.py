import base64
import io

from PIL import Image


def png_bytes(w=64, h=64, color=(200, 30, 30)):
    buf = io.BytesIO()
    Image.new("RGB", (w, h), color).save(buf, format="PNG")
    return buf.getvalue()


def upload(client, pid, w=64, h=64):
    resp = client.post(f"/api/projects/{pid}/upload", data={"file": (io.BytesIO(png_bytes(w, h)), "a.png")}, content_type="multipart/form-data")
    assert resp.status_code == 201
    return resp.get_json()["items"][0]


def test_project_crud(client):
    resp = client.post("/api/projects", json={})
    assert resp.status_code == 201
    pid = resp.get_json()["id"]
    assert resp.get_json()["name"] == "未命名项目"

    assert client.patch(f"/api/projects/{pid}", json={"name": "新名字"}).get_json()["name"] == "新名字"
    assert len(client.get("/api/projects").get_json()) == 1
    assert client.get(f"/api/projects/{pid}/state").status_code == 200
    assert client.delete(f"/api/projects/{pid}").status_code == 200
    assert client.get("/api/projects").get_json() == []


def test_project_list_uses_first_ready_canvas_image(client, project):
    pid = project["id"]
    listed = client.get("/api/projects").get_json()[0]
    assert listed["thumbnail_url"] is None

    first = upload(client, pid, w=40, h=40)
    second = upload(client, pid, w=80, h=80)
    listed = client.get("/api/projects").get_json()[0]
    assert listed["thumbnail_url"] == first["asset"]["url"]

    client.delete(f"/api/items/{first['id']}")
    listed = client.get("/api/projects").get_json()[0]
    assert listed["thumbnail_url"] == second["asset"]["url"]


def test_upload_and_item_ops(client, project):
    pid = project["id"]
    item = upload(client, pid)
    assert item["status"] == "ready"
    assert item["asset"]["width"] == 64

    resp = client.patch(f"/api/items/{item['id']}", json={"x": 500, "y": 600, "width": 128})
    assert resp.get_json()["x"] == 500

    dup = client.post(f"/api/items/{item['id']}/duplicate").get_json()
    assert dup["id"] != item["id"]
    assert dup["asset_id"] == item["asset_id"]

    state = client.get(f"/api/projects/{pid}/state").get_json()
    assert len(state["items"]) == 2

    client.delete(f"/api/items/{dup['id']}")
    state = client.get(f"/api/projects/{pid}/state").get_json()
    assert len(state["items"]) == 1


def test_upload_rejects_non_image(client, project):
    resp = client.post(f"/api/projects/{project['id']}/upload", data={"file": (io.BytesIO(b"not an image"), "a.png")}, content_type="multipart/form-data")
    assert resp.status_code == 400


def test_upload_url_rejects_bad_scheme(client, project):
    resp = client.post(f"/api/projects/{project['id']}/upload_url", json={"url": "file:///etc/passwd"})
    assert resp.status_code == 400


def test_asset_download(client, project):
    item = upload(client, project["id"])
    resp = client.get(item["asset"]["download_url"])
    assert resp.status_code == 200
    assert "attachment" in resp.headers.get("Content-Disposition", "")


def test_generate_validation(client, project):
    pid = project["id"]
    assert client.post(f"/api/projects/{pid}/generate", json={"prompt": ""}).status_code == 400
    assert client.post(f"/api/projects/{pid}/generate", json={"prompt": "x", "n": 5}).status_code == 400
    assert client.post(f"/api/projects/{pid}/generate", json={"prompt": "x", "ratio": "5:5"}).status_code == 400
    assert client.post(f"/api/projects/{pid}/generate", json={"prompt": "x", "model": "gpt-image-2", "quality": "xhigh"}).status_code == 400


def test_transform_local(client, project):
    item = upload(client, project["id"], 100, 60)
    resp = client.post(f"/api/items/{item['id']}/transform", json={"op": "rotate_cw"})
    assert resp.status_code == 201
    new_item = resp.get_json()
    assert new_item["asset"]["width"] == 60
    assert new_item["asset"]["height"] == 100
    # 原图不动
    state = client.get(f"/api/projects/{project['id']}/state").get_json()
    assert len(state["items"]) == 2

    resp = client.post(f"/api/items/{item['id']}/transform", json={"op": "crop", "x": 10, "y": 10, "w": 40, "h": 30})
    assert resp.get_json()["asset"]["width"] == 40

    assert client.post(f"/api/items/{item['id']}/transform", json={"op": "flip_h"}).status_code == 201
    assert client.post(f"/api/items/{item['id']}/transform", json={"op": "unknown"}).status_code == 400


def test_generate_with_fake_model(client, project, monkeypatch):
    pid = project["id"]

    class FakeClient:
        image_model = "fake-image"

        def generate_images(self, prompt, size, quality, n, reference_paths=None, complexity=None):
            b64 = base64.b64encode(png_bytes(1024, 1024)).decode()
            return {"data": [{"b64_json": b64}] * n, "quality": "high", "size": size}

    monkeypatch.setattr("app.jobs.get_client", lambda: FakeClient())
    monkeypatch.setattr("app.routes.submit_generate", lambda j: None)
    resp = client.post(f"/api/projects/{pid}/generate", json={"prompt": "一只猫", "ratio": "1:1", "quality": "auto", "n": 2})
    assert resp.status_code == 202
    job_id = resp.get_json()["job_id"]

    from app.jobs import run_generate

    run_generate(job_id)  # 测试里同步执行，真实环境由线程池跑

    state = client.get(f"/api/projects/{pid}/state").get_json()
    ready = [it for it in state["items"] if it["status"] == "ready"]
    assert len(ready) == 2
    assert ready[0]["asset"]["prompt"] == "一只猫"
    assert ready[0]["asset"]["params"]["quality"] == "high"  # 显示实际质量
    assert ready[0]["asset"]["params"]["n"] == 2  # 保存本次数量，画同款不回退
    # 并排放，不重叠
    assert ready[0]["x"] + ready[0]["width"] <= ready[1]["x"]


def test_generate_moderation_keeps_prompt(client, project, monkeypatch):
    from app.openai_client import ModerationBlocked

    class FakeClient:
        image_model = "fake"

        def generate_images(self, *a, **k):
            raise ModerationBlocked("rejected")

    monkeypatch.setattr("app.jobs.get_client", lambda: FakeClient())
    monkeypatch.setattr("app.routes.submit_generate", lambda j: None)
    resp = client.post(f"/api/projects/{project['id']}/generate", json={"prompt": "违规内容", "n": 1})
    job_id = resp.get_json()["job_id"]

    from app.jobs import run_generate

    run_generate(job_id)
    state = client.get(f"/api/projects/{project['id']}/state").get_json()
    item = state["items"][0]
    assert item["status"] == "failed"
    assert item["payload"]["moderation"] is True
    assert item["payload"]["prompt"] == "违规内容"  # 提示词不丢


def test_recovery_marks_generating_failed(app, client, project):
    item = upload(client, project["id"])
    from app import store
    from app.db import recover_interrupted

    store.update_item(item["id"], status="generating")
    recover_interrupted()
    state = client.get(f"/api/projects/{project['id']}/state").get_json()
    assert state["items"][0]["status"] == "failed"
    assert "重启" in state["items"][0]["error"]
