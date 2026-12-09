import base64
import io
import json

import httpx
import pytest
from PIL import Image, ImageChops, ImageDraw

from app import agent, db, store
from app.jobs import run_edit
from app.openai_client import OpenAIClient, OpenAIError


def dimensions(size):
    return (size, size) if isinstance(size, int) else size


def png_bytes(size=64, color=(10, 120, 60)):
    output = io.BytesIO()
    Image.new("RGB", dimensions(size), color).save(output, format="PNG")
    return output.getvalue()


def mask_bytes(size=64, painted=True):
    width, height = dimensions(size)
    image = Image.new("RGBA", (width, height), (255, 255, 255, 255))
    if painted:
        image.paste((0, 0, 0, 0), (0, 0, width // 2, height))
    output = io.BytesIO()
    image.save(output, format="PNG")
    return output.getvalue()


def markup_bytes(size=64, transparent=True):
    image = Image.new("RGBA", dimensions(size), (0, 0, 0, 0))
    if not transparent:
        image = Image.new("RGB", dimensions(size), (255, 255, 255))
    else:
        draw = ImageDraw.Draw(image)
        draw.ellipse((8, 8, 30, 30), outline=(195, 245, 132, 255), width=3)
        draw.text((16, 14), "1", fill=(255, 255, 255, 255))
    output = io.BytesIO()
    image.save(output, format="PNG")
    return output.getvalue()


def upload_source(client, project, size=64):
    response = client.post(
        f"/api/projects/{project['id']}/upload",
        data={"file": (io.BytesIO(png_bytes(size)), "source.png")}, content_type="multipart/form-data",
    )
    return response.get_json()["items"][0]


def comments(count=1):
    return json.dumps([{"number": index + 1, "instruction": f"修改物体 {index + 1}"} for index in range(count)], ensure_ascii=False)


class FakeEditClient:
    def __init__(self):
        self.calls = []
        self.image_model = None

    def edit_images(self, prompt, paths, size, quality, n=1, **kwargs):
        self.calls.append({"prompt": prompt, "paths": paths, "size": size, "quality": quality, "n": n, **kwargs})
        result = base64.b64encode(png_bytes(768, (240, 20, 30))).decode()
        return {
            "data": [{"b64_json": result}], "size": size, "quality": quality,
            "usage": {"input_tokens": 0, "output_tokens": 20, "total_tokens": 20},
        }


def install_fake(monkeypatch):
    fake = FakeEditClient()
    monkeypatch.setattr("app.jobs.get_client", lambda: fake)
    monkeypatch.setattr("app.routes.submit_edit", lambda job_id: None)
    monkeypatch.setattr("app.jobs.submit_edit", lambda job_id: None)
    return fake


def test_region_edit_requires_instruction_mask_and_unlocked_ready_source(client, project, monkeypatch):
    fake = install_fake(monkeypatch)
    source = upload_source(client, project)
    url = f"/api/items/{source['id']}/region-edit"
    for data in (
        {"instruction": "", "mask": (io.BytesIO(mask_bytes()), "mask.png")},
        {"instruction": "改色", "mask": (io.BytesIO(mask_bytes(painted=False)), "mask.png")},
        {"instruction": "改色", "mask": (io.BytesIO(mask_bytes(32)), "mask.png")},
        {"instruction": "改色", "mask": (io.BytesIO(b"bad"), "mask.png")},
    ):
        assert client.post(url, data=data, content_type="multipart/form-data").status_code == 400
    client.patch(f"/api/items/{source['id']}", json={"locked": True})
    assert client.post(url, data={"instruction": "改色", "mask": (io.BytesIO(mask_bytes()), "mask.png")}, content_type="multipart/form-data").status_code == 400
    assert fake.calls == [] and db.query("SELECT * FROM jobs") == []


def test_region_edit_preserves_original_and_pixels_outside_mask(client, project, monkeypatch):
    fake = install_fake(monkeypatch)
    source = upload_source(client, project)
    response = client.post(f"/api/items/{source['id']}/region-edit", data={
        "instruction": "把左侧物体改成红色", "quality": "low", "mask": (io.BytesIO(mask_bytes()), "mask.png"),
    }, content_type="multipart/form-data")
    assert response.status_code == 202
    created = response.get_json()
    run_edit(created["job_id"])
    assert len(fake.calls) == 1
    call = fake.calls[0]
    assert call["mask_path"] and "markup_path" not in call
    assert "Edit only the content inside" in call["prompt"] and "把左侧物体改成红色" in call["prompt"]
    result = store.get_item(created["item_id"])
    output = Image.open(store.asset_path(store.get_asset(result["asset_id"])))
    assert output.getpixel((output.width - 1, 0)) == (10, 120, 60)
    assert output.getpixel((0, 0)) == (240, 20, 30)
    assert store.get_asset(source["asset_id"]) is not None
    assert len(db.query("SELECT * FROM usage_events WHERE job_id=?", (created["job_id"],))) == 1


def test_region_edit_ignores_project_size_and_preserves_full_resolution(client, project, monkeypatch):
    fake = install_fake(monkeypatch)
    client.patch(f"/api/projects/{project['id']}/image-settings", json={"size": "1024x1024", "ratio": "1:1"})
    source = upload_source(client, project, (1152, 1536))
    response = client.post(f"/api/items/{source['id']}/region-edit", data={
        "instruction": "去掉开业", "quality": "low", "size": "1024x1024", "ratio": "1:1",
        "mask": (io.BytesIO(mask_bytes((1152, 1536))), "mask.png"),
    }, content_type="multipart/form-data")
    assert response.status_code == 202
    created = response.get_json()
    assert (store.get_item(created["item_id"])["width"], store.get_item(created["item_id"])["height"]) == (1152, 1536)
    run_edit(created["job_id"])

    call = fake.calls[0]
    assert call["size"] == "1152x1536"
    assert "去掉开业" in call["prompt"]
    assert "completely remove all text, strokes, shadows, remnants and fragments" in call["prompt"]
    assert "Do not create replacement text" in call["prompt"] and "Do not expand the mask" in call["prompt"]
    result_item = store.get_item(created["item_id"])
    result_asset = store.get_asset(result_item["asset_id"])
    assert (result_item["width"], result_item["height"]) == (1152, 1536)
    assert (result_asset["width"], result_asset["height"]) == (1152, 1536)
    assert db.loads(result_asset["params"], {})["requested_size"] == "1152x1536"
    with Image.open(store.asset_path(result_asset)) as output, Image.open(store.asset_path(store.get_asset(source["asset_id"]))) as original:
        assert output.size == (1152, 1536)
        outside = (576, 0, 1152, 1536)
        assert ImageChops.difference(output.convert("RGB").crop(outside), original.convert("RGB").crop(outside)).getbbox() is None
        assert output.getpixel((0, 0)) == (240, 20, 30)


def test_markup_validation_model_capability_and_project_ownership(client, project, monkeypatch):
    fake = install_fake(monkeypatch)
    source = upload_source(client, project)
    url = f"/api/items/{source['id']}/markup-edit"
    for data in (
        {"comments": comments(), "markup": (io.BytesIO(markup_bytes(32)), "markup.png")},
        {"comments": comments(), "markup": (io.BytesIO(markup_bytes(transparent=False)), "markup.png")},
        {"comments": json.dumps([{"number": 1, "instruction": " "}]), "markup": (io.BytesIO(markup_bytes()), "markup.png")},
    ):
        assert client.post(url, data=data, content_type="multipart/form-data").status_code == 400
    assert client.post(url, data={
        "model": "gpt-image-2", "comments": comments(), "markup": (io.BytesIO(markup_bytes()), "markup.png"),
    }, content_type="multipart/form-data").status_code == 400
    other = client.post("/api/projects", json={"name": "其他"}).get_json()
    assert client.post(f"/api/projects/{other['id']}/annotations", data={
        "source_item_id": source["id"], "comments": comments(), "markup": (io.BytesIO(markup_bytes()), "markup.png"),
    }, content_type="multipart/form-data").status_code == 400
    assert db.query("SELECT * FROM image_annotations") == [] and fake.calls == []


def test_direct_markup_has_separate_original_and_transparent_layer(client, project, monkeypatch):
    fake = install_fake(monkeypatch)
    source = upload_source(client, project)
    response = client.post(f"/api/items/{source['id']}/markup-edit", data={
        "comments": comments(2), "quality": "low", "markup": (io.BytesIO(markup_bytes()), "markup.png"),
    }, content_type="multipart/form-data")
    assert response.status_code == 202, response.get_json()
    created = response.get_json()
    annotation = store.get_annotation(created["annotation_id"])
    assert store.annotation_path(annotation).is_file()
    assert len(store.list_references(project["id"])) == 1
    run_edit(created["job_id"])
    call = fake.calls[0]
    assert call["n"] == 1 and call["mask_path"] is None and call["markup_path"]
    assert len(call["paths"]) == 1
    assert "1. 修改物体 1" in call["prompt"] and "2. 修改物体 2" in call["prompt"]
    assert "Remove all circles" in call["prompt"]
    result = store.get_asset(store.get_item(created["item_id"])["asset_id"])
    assert db.loads(result["params"], {})["tool"] == "markup_edit"
    assert store.annotation_path(annotation).is_file()


def test_markup_edit_ignores_project_size_and_restores_different_fake_result(client, project, monkeypatch):
    fake = install_fake(monkeypatch)
    client.patch(f"/api/projects/{project['id']}/image-settings", json={"size": "1024x1024", "ratio": "1:1"})
    source = upload_source(client, project, (1152, 1536))
    response = client.post(f"/api/items/{source['id']}/markup-edit", data={
        "comments": comments(), "quality": "low", "size": "1024x1024", "ratio": "1:1",
        "markup": (io.BytesIO(markup_bytes((1152, 1536))), "markup.png"),
    }, content_type="multipart/form-data")
    assert response.status_code == 202
    created = response.get_json()
    assert (store.get_item(created["item_id"])["width"], store.get_item(created["item_id"])["height"]) == (1152, 1536)
    run_edit(created["job_id"])

    assert fake.calls[0]["size"] == "1152x1536"
    result_item = store.get_item(created["item_id"])
    result_asset = store.get_asset(result_item["asset_id"])
    assert (result_item["width"], result_item["height"]) == (1152, 1536)
    assert (result_asset["width"], result_asset["height"]) == (1152, 1536)
    assert db.loads(result_asset["params"], {})["requested_size"] == "1152x1536"
    with Image.open(store.asset_path(result_asset)) as output:
        assert output.size == (1152, 1536)
        assert output.getpixel((0, 0)) == (240, 20, 30)


def test_agent_annotation_uses_shared_job_and_rejects_other_message(client, project, monkeypatch):
    fake = install_fake(monkeypatch)
    monkeypatch.setattr("app.jobs.submit_edit", lambda job_id: run_edit(job_id))
    source = upload_source(client, project)
    created = client.post(f"/api/projects/{project['id']}/annotations", data={
        "source_item_id": source["id"], "comments": comments(), "markup": (io.BytesIO(markup_bytes()), "markup.png"),
    }, content_type="multipart/form-data").get_json()["annotation"]
    rejected = agent._tool_annotated_edit(project["id"], {"annotation_id": created["id"]}, __import__("threading").Event(), source["page_id"], project["image_settings"])
    assert rejected["status"] == "failed" and not fake.calls
    message = agent.record_user_message(project["id"], "按标注修改", image_settings=project["image_settings"], annotation_id=created["id"], page_id=source["page_id"])
    result = agent._tool_annotated_edit(project["id"], {"annotation_id": created["id"]}, __import__("threading").Event(), source["page_id"], project["image_settings"], message["id"])
    assert result["status"] == "success"
    job = db.query_one("SELECT * FROM jobs WHERE project_id=?", (project["id"],))
    payload = db.loads(job["payload"], {})
    assert payload["tool"] == "markup_edit" and payload["origin"] == "agent" and payload["annotation_id"] == created["id"]
    assert len(fake.calls) == 1


def test_openai_markup_and_mask_are_exclusive_and_multipart_never_retries(monkeypatch, tmp_path):
    source = tmp_path / "source.png"
    markup = tmp_path / "markup.png"
    mask = tmp_path / "mask.png"
    source.write_bytes(png_bytes())
    markup.write_bytes(markup_bytes())
    mask.write_bytes(mask_bytes())
    requests = []

    def handler(request):
        requests.append(request.content)
        return httpx.Response(500, json={"error": {"message": "fake"}})

    client = OpenAIClient(api_key="test", proxy=None)
    client._client.close()
    client._client = httpx.Client(transport=httpx.MockTransport(handler), trust_env=False)
    with pytest.raises(ValueError):
        client.edit_images("p", [source], "1024x1024", "low", mask_path=mask, markup_path=markup)
    assert requests == []
    with pytest.raises(OpenAIError):
        client.edit_images("p", [source], "1024x1024", "low", markup_path=markup)
    assert len(requests) == 1
    body = requests[0]
    assert body.find(b'name="image"') < body.find(b'name="markup"')
    assert b'name="mask"' not in body


def test_markup_rejects_more_than_16777216_pixels(client, project, monkeypatch):
    install_fake(monkeypatch)
    source = upload_source(client, project)
    large = Image.new("RGBA", (4097, 4097), (0, 0, 0, 0))
    large.putpixel((10, 10), (255, 255, 255, 255))
    output = io.BytesIO()
    large.save(output, format="PNG")
    response = client.post(f"/api/items/{source['id']}/markup-edit", data={
        "comments": comments(), "markup": (io.BytesIO(output.getvalue()), "markup.png"),
    }, content_type="multipart/form-data")
    assert response.status_code == 400 and "16,777,216" in response.get_json()["error"]
    assert db.query("SELECT * FROM image_annotations") == []
