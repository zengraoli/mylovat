import io

import pytest
from PIL import Image

from app import db, routes, store


def png_bytes(size=64):
    buf = io.BytesIO()
    Image.new("RGB", (size, size), (30, 120, 80)).save(buf, format="PNG")
    return buf.getvalue()


def reference_upload(client, pid, name="ref.png"):
    return client.post(
        f"/api/projects/{pid}/references/upload",
        data={"file": (io.BytesIO(png_bytes()), name)},
        content_type="multipart/form-data",
    )


def test_reference_upload_note_search_and_delete_relation(client, project):
    pid = project["id"]
    resp = reference_upload(client, pid, "很长的参考图名称.png")
    assert resp.status_code == 201
    ref = resp.get_json()["references"][0]
    assert ref["name"] == "很长的参考图名称.png"
    assert client.get(f"/api/projects/{pid}/state").get_json()["items"] == []

    assert client.patch(f"/api/references/{ref['id']}", json={"note": "只参考配色"}).get_json()["note"] == "只参考配色"
    assert client.patch(f"/api/references/{ref['id']}", json={"note": "长" * 201}).status_code == 400
    assert len(client.get(f"/api/projects/{pid}/references?q=参考图").get_json()["references"]) == 1
    assert client.get(f"/api/projects/{pid}/references?q=没有").get_json()["references"] == []
    assert client.get(f"/api/projects/{pid}/references?origin=generated").get_json()["references"] == []

    store.ensure_reference(pid, ref["asset_id"], "uploaded")
    assert len(client.get(f"/api/projects/{pid}/references").get_json()["references"]) == 1
    assert client.delete(f"/api/references/{ref['id']}").status_code == 200
    assert store.get_asset(ref["asset_id"]) is not None
    assert db.query_one("SELECT * FROM project_references WHERE id=?", (ref["id"],)) is None


def test_place_same_reference_on_two_pages_then_remove_relation(client, project):
    pid = project["id"]
    page1 = project["active_page_id"]
    ref = reference_upload(client, pid).get_json()["references"][0]
    page2 = client.post(f"/api/projects/{pid}/pages").get_json()["active_page_id"]
    first = client.post(f"/api/references/{ref['id']}/place", json={"page_id": page1}).get_json()
    second = client.post(f"/api/references/{ref['id']}/place", json={"page_id": page2}).get_json()
    assert first["page_id"] == page1
    assert second["page_id"] == page2
    assert first["asset_id"] == second["asset_id"] == ref["asset_id"]

    client.delete(f"/api/references/{ref['id']}")
    assert store.get_item(first["id"]) is not None
    assert store.get_item(second["id"]) is not None
    assert store.get_asset(ref["asset_id"]) is not None


def test_oversized_reference_leaves_no_asset_or_relation(client, project, app):
    app.config["MAX_UPLOAD_BYTES"] = 10
    resp = reference_upload(client, project["id"])
    assert resp.status_code == 400
    assert db.query("SELECT * FROM assets") == []
    assert db.query("SELECT * FROM project_references") == []


@pytest.mark.parametrize("url", ["file:///etc/passwd", "http://localhost/a.png", "http://127.0.0.1/a.png", "http://192.168.1.2/a.png"])
def test_remote_url_rejects_invalid_and_internal_targets(url):
    with pytest.raises(ValueError):
        routes._validate_remote_url(url)


def test_redirect_to_internal_target_is_rejected_before_second_request(client, project, monkeypatch):
    calls = []

    def fake_dns(host, port, type=0):
        address = "127.0.0.1" if host == "127.0.0.1" else "93.184.216.34"
        return [(2, 1, 6, "", (address, port))]

    class Response:
        status_code = 302
        headers = {"location": "http://127.0.0.1/private.png"}

    class Stream:
        def __enter__(self):
            return Response()

        def __exit__(self, *args):
            return False

    class FakeClient:
        def __init__(self, **kwargs):
            pass

        def __enter__(self):
            return self

        def __exit__(self, *args):
            return False

        def stream(self, method, url):
            calls.append(url)
            return Stream()

    monkeypatch.setattr(routes.socket, "getaddrinfo", fake_dns)
    monkeypatch.setattr(routes.httpx, "Client", FakeClient)
    with pytest.raises(ValueError, match="内网"):
        routes._download_remote_image("https://example.com/image.png")
    assert calls == ["https://example.com/image.png"]
