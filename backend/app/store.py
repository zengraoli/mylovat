"""项目、画布元素、图片资产、对话消息的存取。写库后通过 SSE 推送。"""

import shutil
from pathlib import Path

from . import db
from .config import Config
from .events import bus


def assets_dir() -> Path:
    d = Config.DATA_DIR / "assets"
    d.mkdir(parents=True, exist_ok=True)
    return d


def asset_path(asset: dict) -> Path:
    return assets_dir() / asset["filename"]


# ---------- projects ----------

def project_to_dict(p):
    return {"id": p["id"], "name": p["name"], "created_at": p["created_at"], "updated_at": p["updated_at"]}


def create_project(name="未命名项目"):
    pid = db.new_id()
    ts = db.now()
    db.execute(
        "INSERT INTO projects (id, name, created_at, updated_at) VALUES (?,?,?,?)",
        (pid, name, ts, ts),
    )
    return get_project(pid)


def get_project(pid):
    return db.query_one("SELECT * FROM projects WHERE id=?", (pid,))


def list_projects():
    rows = db.query("SELECT * FROM projects ORDER BY updated_at DESC")
    return [project_to_dict(p) for p in rows]


def touch_project(pid):
    db.execute("UPDATE projects SET updated_at=? WHERE id=?", (db.now(), pid))


def rename_project(pid, name):
    db.execute("UPDATE projects SET name=?, updated_at=? WHERE id=?", (name.strip() or "未命名项目", db.now(), pid))
    return get_project(pid)


def delete_project(pid):
    for a in db.query("SELECT filename FROM assets WHERE project_id=?", (pid,)):
        try:
            (assets_dir() / a["filename"]).unlink(missing_ok=True)
        except OSError:
            pass
    for table in ("items", "messages", "jobs", "assets", "projects"):
        db.execute(f"DELETE FROM {table} WHERE {'id' if table == 'projects' else 'project_id'}=?", (pid,))


# ---------- assets ----------

def asset_to_dict(a):
    return {
        "id": a["id"],
        "width": a["width"],
        "height": a["height"],
        "source": a["source"],
        "prompt": a["prompt"],
        "params": db.loads(a["params"], {}),
        "parent_asset_id": a["parent_asset_id"],
        "url": f"/api/assets/{a['id']}/file",
        "download_url": f"/api/assets/{a['id']}/download",
        "created_at": a["created_at"],
    }


def create_asset(pid, filename, width, height, source, prompt=None, params=None, parent_asset_id=None):
    aid = db.new_id()
    db.execute(
        "INSERT INTO assets (id, project_id, filename, width, height, source, prompt, params, parent_asset_id, created_at)"
        " VALUES (?,?,?,?,?,?,?,?,?,?)",
        (aid, pid, filename, width, height, source, prompt, db.dumps(params) if params else None, parent_asset_id, db.now()),
    )
    return get_asset(aid)


def get_asset(aid):
    return db.query_one("SELECT * FROM assets WHERE id=?", (aid,))


# ---------- items ----------

def item_to_dict(it):
    d = {
        "id": it["id"],
        "project_id": it["project_id"],
        "asset_id": it["asset_id"],
        "name": it["name"],
        "x": it["x"],
        "y": it["y"],
        "width": it["width"],
        "height": it["height"],
        "z": it["z"],
        "status": it["status"],
        "error": it["error"],
        "payload": db.loads(it["payload"], {}),
        "created_at": it["created_at"],
    }
    if it["asset_id"]:
        a = get_asset(it["asset_id"])
        if a:
            d["asset"] = asset_to_dict(a)
    return d


def list_items(pid):
    return [item_to_dict(it) for it in db.query("SELECT * FROM items WHERE project_id=? ORDER BY z, created_at", (pid,))]


def get_item(iid):
    return db.query_one("SELECT * FROM items WHERE id=?", (iid,))


def item_rects(pid):
    return db.query("SELECT x, y, width, height FROM items WHERE project_id=?", (pid,))


def create_item(pid, x, y, width, height, asset_id=None, name="", status="ready", payload=None, z=None, item_id=None):
    iid = item_id or db.new_id()
    ts = db.now()
    if z is None:
        row = db.query_one("SELECT COALESCE(MAX(z),0)+1 AS z FROM items WHERE project_id=?", (pid,))
        z = row["z"]
    db.execute(
        "INSERT INTO items (id, project_id, asset_id, name, x, y, width, height, z, status, payload, created_at, updated_at)"
        " VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)",
        (iid, pid, asset_id, name, x, y, width, height, z, status, db.dumps(payload) if payload else None, ts, ts),
    )
    touch_project(pid)
    item = get_item(iid)
    bus.publish(pid, "item.created", item_to_dict(item))
    return item


def update_item(iid, publish=True, **fields):
    it = get_item(iid)
    if not it:
        return None
    allowed = {"asset_id", "name", "x", "y", "width", "height", "z", "status", "error", "payload"}
    sets, args = [], []
    for k, v in fields.items():
        if k in allowed:
            sets.append(f"{k}=?")
            args.append(db.dumps(v) if k == "payload" and not isinstance(v, str) else v)
    sets.append("updated_at=?")
    args.append(db.now())
    args.append(iid)
    db.execute(f"UPDATE items SET {', '.join(sets)} WHERE id=?", args)
    touch_project(it["project_id"])
    it = get_item(iid)
    if publish:
        bus.publish(it["project_id"], "item.updated", item_to_dict(it))
    return it


def delete_item(iid, publish=True):
    it = get_item(iid)
    if not it:
        return
    db.execute("DELETE FROM items WHERE id=?", (iid,))
    touch_project(it["project_id"])
    if publish:
        bus.publish(it["project_id"], "item.deleted", {"id": iid})


# ---------- messages ----------

def add_message(pid, role, kind, content, publish=True):
    mid = db.new_id()
    row = db.query_one("SELECT COALESCE(MAX(seq),0)+1 AS seq FROM messages WHERE project_id=?", (pid,))
    seq = row["seq"]
    db.execute(
        "INSERT INTO messages (id, project_id, seq, role, kind, content, created_at) VALUES (?,?,?,?,?,?,?)",
        (mid, pid, seq, role, kind, db.dumps(content), db.now()),
    )
    touch_project(pid)
    msg = get_message(mid)
    if publish:
        bus.publish(pid, "message.created", msg)
    return msg


def get_message(mid):
    m = db.query_one("SELECT * FROM messages WHERE id=?", (mid,))
    if m:
        m["content"] = db.loads(m["content"], {})
    return m


def update_message(mid, content, publish=True):
    m = get_message(mid)
    if not m:
        return None
    db.execute("UPDATE messages SET content=? WHERE id=?", (db.dumps(content), mid))
    m = get_message(mid)
    if publish:
        bus.publish(m["project_id"], "message.updated", m)
    return m


def list_messages(pid):
    rows = db.query("SELECT * FROM messages WHERE project_id=? ORDER BY seq", (pid,))
    for m in rows:
        m["content"] = db.loads(m["content"], {})
    return rows


def delete_project_dir(pid):
    shutil.rmtree(Config.DATA_DIR / "projects" / pid, ignore_errors=True)
