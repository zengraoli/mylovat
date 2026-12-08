import io

import pytest
from PIL import Image

from app import db, store


def png_bytes(color=(200, 30, 30, 255), size=(64, 64)):
    output = io.BytesIO()
    Image.new("RGBA", size, color).save(output, format="PNG")
    return output.getvalue()


def upload(client, pid, color=(200, 30, 30, 255), name="图片.png", x=None):
    page_id = store.get_project(pid)["active_page_id"]
    response = client.post(
        f"/api/projects/{pid}/upload",
        data={"page_id": page_id, "file": (io.BytesIO(png_bytes(color)), name)},
        content_type="multipart/form-data",
    )
    assert response.status_code == 201
    item = response.get_json()["items"][0]
    if x is not None:
        item = client.patch(f"/api/items/{item['id']}", json={"x": x[0], "y": x[1]}).get_json()
    return item


def paste_payload(items, placement="pointer", anchor=None):
    return {
        "items": [{
            "asset_id": item["asset_id"], "name": item["name"], "width": item["width"], "height": item["height"],
            "relative_x": item.get("relative_x", index * 100), "relative_y": item.get("relative_y", 0),
            "group_key": item.get("group_key"),
        } for index, item in enumerate(items)],
        "placement": placement,
        "anchor": anchor or {"x": 500, "y": 400},
    }


def test_paste_preserves_geometry_groups_reuses_assets_and_unlocks(client, project):
    pid = project["id"]
    page_id = project["active_page_id"]
    first = upload(client, pid, x=(0, 0))
    second = upload(client, pid, x=(100, 20))
    client.patch(f"/api/items/{first['id']}", json={"locked": True})
    files_before = {path.name for path in store.assets_dir().iterdir()}
    payload = paste_payload([
        {**first, "relative_x": 0, "relative_y": 0, "group_key": "one"},
        {**second, "relative_x": 100, "relative_y": 20, "group_key": "one"},
    ])
    response = client.post(f"/api/pages/{page_id}/items/paste", json=payload)
    assert response.status_code == 201
    copies = response.get_json()["items"]
    assert (copies[0]["x"], copies[0]["y"]) == (418, 358)
    assert (copies[1]["x"] - copies[0]["x"], copies[1]["y"] - copies[0]["y"]) == (100, 20)
    assert copies[0]["group_id"] == copies[1]["group_id"] is not None
    assert all(item["hidden"] is False and item["locked"] is False for item in copies)
    assert [item["z"] for item in copies] == [3, 4]
    assert {path.name for path in store.assets_dir().iterdir()} == files_before
    assert copies[0]["asset_id"] == first["asset_id"]


def test_paste_validates_ownership_dimensions_and_rolls_back(client, project):
    pid = project["id"]
    page_id = project["active_page_id"]
    first = upload(client, pid)
    other = client.post("/api/projects", json={"name": "其他"}).get_json()
    foreign = upload(client, other["id"])
    before = len(store.list_items(pid, page_id))
    bad = paste_payload([{**first, "relative_x": 0}, {**foreign, "relative_x": 100}], placement="offset", anchor={"x": 0, "y": 0})
    assert client.post(f"/api/pages/{page_id}/items/paste", json=bad).status_code == 400
    assert len(store.list_items(pid, page_id)) == before
    invalid = paste_payload([{**first, "relative_x": 0}], placement="offset", anchor={"x": 0, "y": 0})
    invalid["items"][0]["width"] = float("nan")
    assert client.post(f"/api/pages/{page_id}/items/paste", json=invalid).status_code == 400
    db.execute("DELETE FROM assets WHERE id=?", (foreign["asset_id"],))
    assert client.post(f"/api/pages/{page_id}/items/paste", json=bad).status_code == 400
    assert len(store.list_items(pid, page_id)) == before
    assert client.post(f"/api/pages/{page_id}/items/paste", json={"items": []}).status_code == 400


def test_keyboard_offset_paste_places_at_requested_origin(client, project):
    pid = project["id"]
    page_id = project["active_page_id"]
    source = upload(client, pid)
    payload = paste_payload([{**source, "relative_x": 0, "relative_y": 0}], placement="offset", anchor={"x": 120, "y": 80})
    response = client.post(f"/api/pages/{page_id}/items/paste", json=payload)
    assert response.status_code == 201
    assert (response.get_json()["items"][0]["x"], response.get_json()["items"][0]["y"]) == (120, 80)


@pytest.mark.parametrize("operation,expected", [
    ("move_up", ["b", "c", "a", "d"]),
    ("move_down", ["a", "d", "b", "c"]),
    ("bring_to_front", ["a", "d", "b", "c"]),
    ("send_to_back", ["b", "c", "a", "d"]),
])
def test_reorder_moves_selection_as_stable_block(client, project, operation, expected):
    pid = project["id"]
    page_id = project["active_page_id"]
    items = [upload(client, pid, name=f"{name}.png") for name in "abcd"]
    by_name = {item["name"][0]: item["id"] for item in items}
    response = client.post(f"/api/pages/{page_id}/items/reorder", json={"item_ids": [by_name["b"], by_name["c"]], "operation": operation})
    assert response.status_code == 200
    result = response.get_json()["items"]
    assert [item["name"][0] for item in result] == expected
    assert [item["z"] for item in result] == list(range(4))
    assert [item["id"] for item in store.list_items(pid, page_id)] == [by_name[name] for name in expected]


def test_reorder_group_closure_boundaries_and_stale_ids(client, project):
    pid = project["id"]
    page_id = project["active_page_id"]
    items = [upload(client, pid, name=f"{index}.png") for index in range(3)]
    client.post(f"/api/pages/{page_id}/groups", json={"item_ids": [items[0]["id"], items[1]["id"]]})
    response = client.post(f"/api/pages/{page_id}/items/reorder", json={"item_ids": [items[0]["id"]], "operation": "bring_to_front"})
    assert response.status_code == 200
    assert [item["id"] for item in response.get_json()["items"]] == [items[2]["id"], items[0]["id"], items[1]["id"]]
    unchanged = client.post(f"/api/pages/{page_id}/items/reorder", json={"item_ids": [items[0]["id"]], "operation": "bring_to_front"})
    assert unchanged.get_json()["changed"] is False
    assert client.post(f"/api/pages/{page_id}/items/reorder", json={"item_ids": ["missing"], "operation": "move_up"}).status_code == 400


def test_lock_protects_mutations_but_copy_duplicate_and_unlock_work(client, project, monkeypatch):
    monkeypatch.setattr("app.jobs.get_client", lambda: (_ for _ in ()).throw(AssertionError("不应调用模型")))
    pid = project["id"]
    page_id = project["active_page_id"]
    first = upload(client, pid)
    second = upload(client, pid)
    assert client.patch(f"/api/items/{first['id']}", json={"locked": 1}).status_code == 400
    locked = client.patch(f"/api/items/{first['id']}", json={"locked": True})
    assert locked.status_code == 200 and locked.get_json()["locked"] is True
    duplicate = client.post(f"/api/pages/{page_id}/items/duplicate", json={"item_ids": [first["id"]]})
    assert duplicate.status_code == 201 and duplicate.get_json()["items"][0]["locked"] is False
    for method, url, payload in [
        ("patch", f"/api/items/{first['id']}", {"x": 900}),
        ("delete", f"/api/items/{first['id']}", None),
        ("post", f"/api/pages/{page_id}/items/delete", {"item_ids": [first["id"]]}),
        ("post", f"/api/pages/{page_id}/items/reorder", {"item_ids": [first["id"]], "operation": "move_up"}),
        ("post", f"/api/items/{first['id']}/transform", {"op": "flip_h"}),
        ("post", f"/api/items/{first['id']}/edit", {"tool": "remove_bg"}),
        ("post", f"/api/pages/{page_id}/merge", {"item_ids": [first["id"], second["id"]]}),
    ]:
        response = getattr(client, method)(url, json=payload) if payload is not None else getattr(client, method)(url)
        assert response.status_code == 400, (url, response.get_json())
        assert "解锁" in response.get_json()["error"]
    assert store.get_item(first["id"])["x"] == first["x"]
    unlocked = client.patch(f"/api/pages/{page_id}/items/batch", json={"updates": [{"id": first["id"], "locked": False, "x": first["x"]}]})
    assert unlocked.status_code == 200
    assert client.post(f"/api/items/{first['id']}/transform", json={"op": "flip_h"}).status_code == 201


def test_hidden_serialization_merge_and_zip_guards(client, project):
    pid = project["id"]
    page_id = project["active_page_id"]
    first = upload(client, pid)
    second = upload(client, pid)
    response = client.patch(f"/api/pages/{page_id}/items/batch", json={"updates": [{"id": first["id"], "hidden": True}]})
    assert response.status_code == 200
    assert response.get_json()["items"][0]["hidden"] is True
    state = client.get(f"/api/projects/{pid}/state").get_json()
    assert type(state["items"][0]["hidden"]) is bool and type(state["items"][0]["locked"]) is bool
    assert client.post(f"/api/pages/{page_id}/merge", json={"item_ids": [first["id"], second["id"]]}).status_code == 400
    assert client.post(f"/api/pages/{page_id}/download-selection", json={"item_ids": [first["id"], second["id"]]}).status_code == 400
    assert client.patch(f"/api/items/{first['id']}", json={"hidden": "false"}).status_code == 400


def test_reorder_changes_merged_overlap_pixels(client, project):
    pid = project["id"]
    page_id = project["active_page_id"]
    red = upload(client, pid, color=(255, 0, 0, 255), name="红.png", x=(0, 0))
    blue = upload(client, pid, color=(0, 0, 255, 255), name="蓝.png", x=(20, 0))
    response = client.post(f"/api/pages/{page_id}/items/reorder", json={"item_ids": [blue["id"]], "operation": "send_to_back"})
    assert response.status_code == 200
    merged = client.post(f"/api/pages/{page_id}/merge", json={"item_ids": [red["id"], blue["id"]]})
    assert merged.status_code == 201
    result = Image.open(store.asset_path(store.get_asset(merged.get_json()["item"]["asset_id"])))
    assert result.getpixel((30, 20)) == (255, 0, 0, 255)


def test_reference_from_asset_is_idempotent_and_has_no_side_effects(client, project):
    pid = project["id"]
    item = upload(client, pid)
    files_before = {path.name for path in store.assets_dir().iterdir()}
    counts_before = (len(db.query("SELECT * FROM messages")), len(db.query("SELECT * FROM jobs")))
    url = f"/api/projects/{pid}/references/from-asset"
    first = client.post(url, json={"asset_id": item["asset_id"]})
    second = client.post(url, json={"asset_id": item["asset_id"]})
    assert first.status_code == second.status_code == 200
    assert first.get_json()["reference"]["id"] == second.get_json()["reference"]["id"]
    assert len(store.list_references(pid)) == 1
    assert counts_before == (len(db.query("SELECT * FROM messages")), len(db.query("SELECT * FROM jobs")))
    assert {path.name for path in store.assets_dir().iterdir()} == files_before
    other = client.post("/api/projects", json={"name": "其他"}).get_json()
    assert client.post(f"/api/projects/{other['id']}/references/from-asset", json={"asset_id": item["asset_id"]}).status_code == 404
