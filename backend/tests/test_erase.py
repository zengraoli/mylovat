import base64
import io
from pathlib import Path

import httpx
import pytest
from PIL import Image

from app import db, store
from app.jobs import run_edit
from app.openai_client import OpenAIClient, OpenAIError


def image_bytes(color=(10, 120, 60), size=64, mode="RGB"):
    buf = io.BytesIO()
    Image.new(mode, (size, size), color).save(buf, format="PNG")
    return buf.getvalue()


def mask_bytes(size=64, painted=True):
    image = Image.new("RGBA", (size, size), (255, 255, 255, 255))
    if painted:
        for x in range(size // 4):
            for y in range(size):
                image.putpixel((x, y), (0, 0, 0, 0))
    buf = io.BytesIO()
    image.save(buf, format="PNG")
    return buf.getvalue()


def upload_source(client, project, size=64):
    response = client.post(
        f"/api/projects/{project['id']}/upload",
        data={"file": (io.BytesIO(image_bytes(size=size)), "source.png")},
        content_type="multipart/form-data",
    )
    return response.get_json()["items"][0]


def erase(client, item_id, data=None, quality="low"):
    return client.post(
        f"/api/items/{item_id}/erase",
        data={"quality": quality, "mask": (io.BytesIO(mask_bytes() if data is None else data), "../../mask.png")},
        content_type="multipart/form-data",
    )


@pytest.mark.parametrize("data,quality", [
    (mask_bytes(32), "low"),
    (mask_bytes(64, False), "low"),
    (b"not-a-png", "low"),
    (mask_bytes(), "ultra"),
])
def test_erase_rejects_invalid_mask_without_job_or_file(client, project, data, quality):
    source = upload_source(client, project)
    response = erase(client, source["id"], data, quality)
    assert response.status_code == 400
    assert db.query("SELECT * FROM jobs") == []
    assert list(store.masks_dir().iterdir()) == []


def test_erase_rejects_large_mask(client, project, app):
    app.config["MAX_MASK_BYTES"] = 10
    source = upload_source(client, project)
    assert erase(client, source["id"]).status_code == 400
    assert db.query("SELECT * FROM jobs") == []


class FakeEraseClient:
    image_model = "fake-erase"
    calls = []

    def edit_images(self, prompt, paths, size, quality, n, **kwargs):
        captured_mask = kwargs.get("mask_path")
        self.calls.append({
            "prompt": prompt, "paths": paths, "size": size, "quality": quality, "n": n,
            "background": kwargs.get("background"), "format": kwargs.get("output_format"),
            "mask_path": captured_mask,
            "mask_alpha": Image.open(captured_mask).getchannel("A").getextrema(),
        })
        result = image_bytes((240, 20, 30), 768)
        return {"data": [{"b64_json": base64.b64encode(result).decode()}], "quality": quality, "size": size}


def test_erase_fake_model_composites_only_masked_region_and_cleans(client, project, monkeypatch):
    source = upload_source(client, project)
    FakeEraseClient.calls = []
    fake = FakeEraseClient()
    monkeypatch.setattr("app.jobs.get_client", lambda: fake)
    monkeypatch.setattr("app.routes.submit_edit", lambda job_id: None)
    response = erase(client, source["id"])
    assert response.status_code == 202
    data = response.get_json()
    job = db.query_one("SELECT * FROM jobs WHERE id=?", (data["job_id"],))
    payload = db.loads(job["payload"], {})
    persistent_mask = store.masks_dir() / payload["mask_filename"]
    assert persistent_mask.is_file()
    assert not Path(payload["mask_filename"]).is_absolute()
    assert payload["origin"] == "direct" and payload["quality"] == "low"
    assert payload["estimated_seconds"] == 18

    run_edit(data["job_id"])
    assert len(FakeEraseClient.calls) == 1
    call = FakeEraseClient.calls[0]
    assert call["n"] == 1 and call["quality"] == "low"
    assert call["background"] == "opaque" and call["format"] == "png"
    assert call["mask_alpha"] == (0, 255)
    assert "outside the mask unchanged" in call["prompt"]
    assert not Path(call["mask_path"]).exists()
    assert not persistent_mask.exists()
    assert store.get_item(source["id"])["status"] == "ready"
    result_item = store.get_item(data["item_id"])
    assert result_item["status"] == "ready"
    output = Image.open(store.asset_path(store.get_asset(result_item["asset_id"])))
    assert output.mode == "RGB"
    assert output.getpixel((output.width - 1, 0)) == (10, 120, 60)
    assert output.getpixel((0, 0)) == (240, 20, 30)
    assert store.get_asset(source["asset_id"]) is not None


def test_erase_failure_never_auto_retries_and_manual_retry_reuses_mask(client, project, monkeypatch):
    source = upload_source(client, project)
    monkeypatch.setattr("app.routes.submit_edit", lambda job_id: None)

    class FailingClient:
        image_model = "fake"
        calls = 0

        def edit_images(self, *args, **kwargs):
            self.calls += 1
            raise OpenAIError("网络请求失败，请稍后重试", kind="connect")

    failing = FailingClient()
    monkeypatch.setattr("app.jobs.get_client", lambda: failing)
    created = erase(client, source["id"]).get_json()
    job_id = created["job_id"]
    failed_item_id = created["item_id"]
    run_edit(job_id)
    run_edit(job_id)
    assert failing.calls == 1
    assert db.query_one("SELECT status FROM jobs WHERE id=?", (job_id,))["status"] == "failed"
    assert len(db.query("SELECT * FROM jobs")) == 1
    old_mask = store.masks_dir() / f"{job_id}.png"
    assert old_mask.is_file()

    monkeypatch.setattr("app.jobs.get_client", lambda: FakeEraseClient())
    retry = client.post(f"/api/items/{failed_item_id}/retry")
    assert retry.status_code == 202
    new_job_id = retry.get_json()["job_id"]
    assert new_job_id != job_id
    assert not old_mask.exists()
    assert (store.masks_dir() / f"{new_job_id}.png").is_file()
    run_edit(new_job_id)
    assert not (store.masks_dir() / f"{new_job_id}.png").exists()
    assert db.query_one("SELECT status FROM jobs WHERE id=?", (new_job_id,))["status"] == "succeeded"


def test_submit_failure_leaves_no_fake_item_job_or_mask(client, project, monkeypatch):
    source = upload_source(client, project)
    monkeypatch.setattr("app.routes.submit_edit", lambda job_id: (_ for _ in ()).throw(RuntimeError("submit failed")))
    with pytest.raises(RuntimeError):
        erase(client, source["id"])
    assert len(store.list_items(project["id"])) == 1
    assert db.query("SELECT * FROM jobs") == []
    assert list(store.masks_dir().iterdir()) == []


def test_openai_multipart_closes_files_and_does_not_retry_erase(monkeypatch, tmp_path):
    monkeypatch.setattr("time.sleep", lambda seconds: None)
    source_path = tmp_path / "source.png"
    mask_path = tmp_path / "mask.png"
    source_path.write_bytes(image_bytes())
    mask_path.write_bytes(mask_bytes())
    calls = []

    def handler(request):
        calls.append(request.content)
        return httpx.Response(500, json={"error": {"message": "fake failure"}})

    client = OpenAIClient(api_key="test", proxy=None)
    client._client.close()
    client._client = httpx.Client(transport=httpx.MockTransport(handler), trust_env=False)
    with pytest.raises(OpenAIError):
        client.edit_images(
            "erase", [source_path], "1024x1024", "low", 1,
            background="opaque", output_format="png", mask_path=mask_path,
        )
    assert len(calls) == 1
    assert b'name="image"' in calls[0] and b'name="mask"' in calls[0]
    assert b'name="n"\r\n\r\n1' in calls[0]
