import io
import sqlite3
import zipfile

import pytest
from PIL import Image

from app import db, routes, store


def png_bytes(w=64, h=64, color=(200, 30, 30, 255)):
    buf = io.BytesIO()
    Image.new("RGBA", (w, h), color).save(buf, format="PNG")
    return buf.getvalue()


def upload(client, pid, page_id=None, name="图.png", w=64, h=64, color=(200, 30, 30, 255)):
    response = client.post(
        f"/api/projects/{pid}/upload",
        data={"page_id": page_id or pid and store.get_project(pid)["active_page_id"], "file": (io.BytesIO(png_bytes(w, h, color)), name)},
        content_type="multipart/form-data",
    )
    assert response.status_code == 201
    return response.get_json()["items"][0]


def test_group_and_batch_updates_are_page_scoped_and_atomic(client, project):
    pid = project["id"]
    page1 = project["active_page_id"]
    first = upload(client, pid, page1)
    second = upload(client, pid, page1)
    page2 = client.post(f"/api/projects/{pid}/pages").get_json()["active_page_id"]
    other = upload(client, pid, page2)

    response = client.post(f"/api/pages/{page1}/groups", json={"item_ids": [first["id"], other["id"]]})
    assert response.status_code == 400
    assert store.get_item(first["id"])["group_id"] is None

    response = client.post(f"/api/pages/{page1}/groups", json={"item_ids": [first["id"], second["id"]]})
    assert response.status_code == 201
    group_id = response.get_json()["group_id"]
    assert all(item["group_id"] == group_id for item in response.get_json()["items"])

    response = client.patch(f"/api/pages/{page1}/items/batch", json={"updates": [
        {"id": first["id"], "x": 500},
        {"id": second["id"], "x": 900, "y": float("nan")},
    ]})
    assert response.status_code == 400
    assert store.get_item(first["id"])["x"] == first["x"]

    response = client.patch(f"/api/pages/{page1}/items/batch", json={"updates": [
        {"id": first["id"], "x": 100, "group_id": group_id},
        {"id": second["id"], "x": 300, "group_id": group_id},
        {"id": other["id"], "x": -1000},
    ]})
    assert response.status_code == 400
    assert store.get_item(first["id"])["x"] == first["x"]
    assert store.get_item(other["id"])["x"] == other["x"]

    response = client.delete(f"/api/pages/{page1}/groups/{group_id}")
    assert response.status_code == 200
    assert [item["group_id"] for item in response.get_json()["items"]] == [None, None]
    assert client.delete(f"/api/pages/{page1}/groups/missing").status_code == 404


def test_duplicate_preserves_relative_geometry_and_maps_independent_groups(client, project):
    pid = project["id"]
    page_id = project["active_page_id"]
    first = upload(client, pid, page_id, name="同名.png")
    second = upload(client, pid, page_id, name="同名.png")
    third = upload(client, pid, page_id, name="散图.png")
    group = client.post(f"/api/pages/{page_id}/groups", json={"item_ids": [first["id"], second["id"]]}).get_json()["group_id"]

    response = client.post(f"/api/pages/{page_id}/items/duplicate", json={"item_ids": [first["id"], second["id"], third["id"]]})
    assert response.status_code == 201
    copies = response.get_json()["items"]
    assert len(copies) == 3
    for copy, original in zip(copies, (first, second, third)):
        assert copy["x"] == original["x"] + 40
        assert copy["y"] == original["y"] + 40
        assert copy["asset_id"] == original["asset_id"]
    grouped = [copy for copy in copies if copy["name"] == "同名.png"]
    assert grouped[0]["group_id"] == grouped[1]["group_id"]
    assert grouped[0]["group_id"] not in (None, group)
    assert next(copy for copy in copies if copy["name"] == "散图.png")["group_id"] is None


def test_batch_delete_keeps_assets_and_references(client, project):
    pid = project["id"]
    page_id = project["active_page_id"]
    first = upload(client, pid, page_id)
    second = upload(client, pid, page_id)
    response = client.post(f"/api/pages/{page_id}/items/delete", json={"item_ids": [first["id"], second["id"]]})
    assert response.status_code == 200
    assert store.list_items(pid, page_id) == []
    assert store.get_asset(first["asset_id"]) is not None
    assert store.get_asset(second["asset_id"]) is not None
    assert len(store.list_references(pid)) == 2


def test_selection_zip_has_only_selected_originals_and_unique_names(client, project):
    pid = project["id"]
    page_id = project["active_page_id"]
    first = upload(client, pid, page_id, name="重名.png", color=(1, 2, 3, 255))
    second = upload(client, pid, page_id, name="重名.png", color=(4, 5, 6, 255))
    upload(client, pid, page_id, name="不要下载.png")
    client.patch(f"/api/pages/{page_id}/items/batch", json={"updates": [{"id": first["id"], "name": "重名.png"}, {"id": second["id"], "name": "重名.png"}]})
    response = client.post(f"/api/pages/{page_id}/download-selection", json={"item_ids": [first["id"], second["id"]]})
    assert response.status_code == 200
    with zipfile.ZipFile(io.BytesIO(response.data)) as archive:
        names = archive.namelist()
        assert len(names) == len(set(names)) == 2
        assert all(name.startswith("重名-") and name.endswith(".png") for name in names)
        pixels = sorted(Image.open(io.BytesIO(archive.read(name))).getpixel((0, 0)) for name in names)
        assert pixels == [(1, 2, 3, 255), (4, 5, 6, 255)]


def test_merge_respects_z_bbox_and_preserves_sources(client, project):
    pid = project["id"]
    page_id = project["active_page_id"]
    bottom = upload(client, pid, page_id, name="底", w=40, h=40, color=(255, 0, 0, 255))
    top = upload(client, pid, page_id, name="顶", w=40, h=40, color=(0, 0, 255, 255))
    client.post(f"/api/pages/{page_id}/groups", json={"item_ids": [bottom["id"], top["id"]]})
    client.patch(f"/api/pages/{page_id}/items/batch", json={"updates": [
        {"id": bottom["id"], "x": -20, "y": 10, "z": 1},
        {"id": top["id"], "x": 0, "y": 10, "z": 8},
    ]})
    response = client.post(f"/api/pages/{page_id}/merge", json={"item_ids": [bottom["id"], top["id"]]})
    assert response.status_code == 201
    data = response.get_json()
    merged = data["item"]
    assert (merged["x"], merged["y"], merged["width"], merged["height"], merged["z"], merged["group_id"]) == (-20, 10, 60, 40, 9, None)
    assert merged["asset"]["params"]["op"] == "merge"
    result = Image.open(store.asset_path(store.get_asset(merged["asset_id"])))
    assert result.mode == "RGBA"
    assert result.getpixel((30, 20)) == (0, 0, 255, 255)
    assert result.getpixel((5, 20)) == (255, 0, 0, 255)
    assert store.get_item(bottom["id"]) is None and store.get_item(top["id"]) is None
    assert store.get_asset(bottom["asset_id"]) is not None and store.get_asset(top["asset_id"]) is not None
    assert len(store.list_references(pid)) == 3


def test_merge_limits_output_and_keeps_transparency(client, project):
    pid = project["id"]
    page_id = project["active_page_id"]
    first = upload(client, pid, page_id, color=(0, 0, 0, 0))
    second = upload(client, pid, page_id)
    client.patch(f"/api/pages/{page_id}/items/batch", json={"updates": [
        {"id": first["id"], "x": 0, "y": 0, "width": 2500, "height": 1000},
        {"id": second["id"], "x": 2500, "y": 0, "width": 2500, "height": 1000},
    ]})
    response = client.post(f"/api/pages/{page_id}/merge", json={"item_ids": [first["id"], second["id"]]})
    assert response.status_code == 201
    merged = response.get_json()["item"]
    assert (merged["asset"]["width"], merged["asset"]["height"]) == (4096, 819)
    assert Image.open(store.asset_path(store.get_asset(merged["asset_id"]))).getpixel((0, 0))[3] == 0


def test_merge_file_failure_rolls_back_and_db_failure_cleans_file(client, project, monkeypatch):
    pid = project["id"]
    page_id = project["active_page_id"]
    first = upload(client, pid, page_id)
    second = upload(client, pid, page_id)
    original_save_png = routes.save_png
    monkeypatch.setattr(routes, "save_png", lambda *args: (_ for _ in ()).throw(OSError("disk")))
    assert client.post(f"/api/pages/{page_id}/merge", json={"item_ids": [first["id"], second["id"]]}).status_code == 500
    assert len(store.list_items(pid, page_id)) == 2
    assert len(db.query("SELECT * FROM assets")) == 2
    monkeypatch.setattr(routes, "save_png", original_save_png)
    db.execute("""CREATE TRIGGER reject_merge BEFORE INSERT ON items
                  BEGIN SELECT RAISE(ABORT, 'merge rejected'); END""")
    files_before = {path.name for path in store.assets_dir().iterdir()}
    with pytest.raises(sqlite3.IntegrityError):
        client.post(f"/api/pages/{page_id}/merge", json={"item_ids": [first["id"], second["id"]]})
    assert {path.name for path in store.assets_dir().iterdir()} == files_before
    assert len(store.list_items(pid, page_id)) == 2
    assert len(db.query("SELECT * FROM assets")) == 2


def test_enhance_and_adjust_are_local_and_keep_alpha(client, project, monkeypatch):
    monkeypatch.setattr("app.jobs.get_client", lambda: (_ for _ in ()).throw(AssertionError("不应调用模型")))
    source = upload(client, project["id"], w=100, h=60, color=(100, 120, 140, 128))
    response = client.post(f"/api/items/{source['id']}/transform", json={"op": "enhance"})
    assert response.status_code == 201
    enhanced = response.get_json()
    assert (enhanced["asset"]["width"], enhanced["asset"]["height"]) == (200, 120)
    assert Image.open(store.asset_path(store.get_asset(enhanced["asset_id"]))).getpixel((0, 0))[3] == 128
    assert enhanced["asset"]["params"]["original_width"] == 100

    response = client.post(f"/api/items/{source['id']}/transform", json={"op": "adjust", "brightness": 1.2, "contrast": 1, "saturation": 0.8, "temperature": 30})
    assert response.status_code == 201
    adjusted = response.get_json()
    image = Image.open(store.asset_path(store.get_asset(adjusted["asset_id"])))
    assert image.getpixel((0, 0))[3] == 128
    assert adjusted["asset"]["params"]["temperature"] == 30


@pytest.mark.parametrize("field,value", [
    ("brightness", True), ("contrast", float("nan")), ("saturation", float("inf")),
    ("temperature", "warm"), ("brightness", 0.49), ("contrast", 1.51), ("temperature", 101),
])
def test_adjust_rejects_invalid_values_without_creating_items(client, project, field, value):
    source = upload(client, project["id"])
    response = client.post(f"/api/items/{source['id']}/transform", json={"op": "adjust", field: value})
    assert response.status_code == 400
    assert len(store.list_items(project["id"])) == 1
