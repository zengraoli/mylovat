import base64
import io

from PIL import Image

from app import db, store


def upload(client, pid, page_id, color=(200, 30, 30)):
    buf = io.BytesIO()
    Image.new("RGB", (64, 64), color).save(buf, format="PNG")
    resp = client.post(
        f"/api/projects/{pid}/upload",
        data={"page_id": page_id, "file": (io.BytesIO(buf.getvalue()), "page.png")},
        content_type="multipart/form-data",
    )
    assert resp.status_code == 201
    return resp.get_json()["items"][0]


def test_project_has_default_page_and_project_count(client, project):
    state = client.get(f"/api/projects/{project['id']}/state").get_json()
    assert state["pages"][0]["name"] == "页面 1"
    assert state["active_page_id"] == state["pages"][0]["id"]
    listed = client.get("/api/projects").get_json()[0]
    assert listed["page_count"] == 1


def test_page_create_rename_switch_and_isolated_items(client, project):
    pid = project["id"]
    page1 = project["active_page_id"]
    first = upload(client, pid, page1)
    created = client.post(f"/api/projects/{pid}/pages").get_json()
    page2 = created["active_page_id"]
    assert created["page"]["name"] == "页面 2"
    assert client.get(f"/api/projects/{pid}/state").get_json()["items"] == []

    second = upload(client, pid, page2, (20, 30, 200))
    assert first["page_id"] == page1
    assert second["page_id"] == page2
    assert len(client.get(f"/api/projects/{pid}/pages/{page1}/items").get_json()["items"]) == 1
    assert len(client.get(f"/api/projects/{pid}/pages/{page2}/items").get_json()["items"]) == 1
    assert len(client.get(f"/api/projects/{pid}/references").get_json()["references"]) == 2

    renamed = client.patch(f"/api/pages/{page2}", json={"name": "横版方案"}).get_json()
    assert renamed["name"] == "横版方案"
    client.put(f"/api/projects/{pid}/active-page", json={"page_id": page1})
    assert client.get(f"/api/projects/{pid}/state").get_json()["active_page_id"] == page1


def test_last_page_and_running_page_cannot_be_deleted(client, project, monkeypatch):
    pid = project["id"]
    page1 = project["active_page_id"]
    resp = client.delete(f"/api/pages/{page1}")
    assert resp.status_code == 409
    assert "最后一个页面" in resp.get_json()["error"]

    page2 = client.post(f"/api/projects/{pid}/pages").get_json()["active_page_id"]
    monkeypatch.setattr("app.routes.submit_generate", lambda job_id: None)
    generated = client.post(f"/api/projects/{pid}/generate", json={"page_id": page2, "prompt": "测试"}).get_json()
    job = db.query_one("SELECT * FROM jobs WHERE id=?", (generated["job_id"],))
    assert job["page_id"] == page2
    assert job["started_at"] is None
    resp = client.delete(f"/api/pages/{page2}")
    assert resp.status_code == 409
    assert resp.get_json()["error"] == "页面还有生成任务，完成后再关闭"


def test_delete_page_keeps_shared_reference_and_asset(client, project):
    pid = project["id"]
    page1 = project["active_page_id"]
    item = upload(client, pid, page1)
    page2 = client.post(f"/api/projects/{pid}/pages").get_json()["active_page_id"]
    ref = client.get(f"/api/projects/{pid}/references").get_json()["references"][0]
    placed = client.post(f"/api/references/{ref['id']}/place", json={"page_id": page2})
    assert placed.status_code == 201

    assert client.delete(f"/api/pages/{page2}").status_code == 200
    assert store.get_asset(item["asset_id"]) is not None
    assert store.get_item(item["id"]) is not None
    assert store.get_reference(ref["id"]) is not None
    state = client.get(f"/api/projects/{pid}/state").get_json()
    assert state["active_page_id"] == page1
    assert [i["id"] for i in state["items"]] == [item["id"]]


def test_direct_generation_preserves_page_refs_notes_and_count(client, project, monkeypatch):
    pid = project["id"]
    page1 = project["active_page_id"]
    source = upload(client, pid, page1)
    ref = client.get(f"/api/projects/{pid}/references").get_json()["references"][0]
    client.patch(f"/api/references/{ref['id']}", json={"note": "只参考配色"})
    captured = {}

    class FakeClient:
        image_model = "fake"

        def generate_images(self, prompt, size, quality, n, reference_paths=None, complexity=None):
            captured.update(prompt=prompt, n=n, refs=reference_paths)
            buf = io.BytesIO()
            Image.new("RGB", (1024, 1024)).save(buf, format="PNG")
            b64 = base64.b64encode(buf.getvalue()).decode()
            return {"data": [{"b64_json": b64}] * n, "quality": quality, "size": size}

    monkeypatch.setattr("app.jobs.get_client", lambda: FakeClient())
    monkeypatch.setattr("app.routes.submit_generate", lambda job_id: None)
    resp = client.post(f"/api/projects/{pid}/generate", json={
        "page_id": page1, "prompt": "开业海报", "ratio": "1:1", "quality": "low", "n": 3,
        "reference_asset_ids": [source["asset_id"], source["asset_id"]],
    })
    assert resp.status_code == 202
    job_id = resp.get_json()["job_id"]
    job = db.query_one("SELECT * FROM jobs WHERE id=?", (job_id,))
    payload = db.loads(job["payload"], {})
    assert payload["n"] == 3
    assert payload["reference_asset_ids"] == [source["asset_id"]]
    assert payload["reference_notes"] == {source["asset_id"]: "只参考配色"}
    assert payload["estimated_seconds"] == 17

    from app.jobs import run_generate, set_job

    run_generate(job_id)
    assert captured["n"] == 3
    assert len(captured["refs"]) == 1
    assert "只参考配色" in captured["prompt"]
    assert job["started_at"] is None
    assert db.query_one("SELECT started_at FROM jobs WHERE id=?", (job_id,))["started_at"]
    assert len(store.list_items(pid, page1)) == 4
    assert store.get_asset(store.get_item(resp.get_json()["item_ids"][0])["asset_id"])["prompt"] == "开业海报"
