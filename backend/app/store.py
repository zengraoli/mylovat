"""项目、页面、画布元素、图片资产、参考素材和对话消息的存取。"""

import shutil
from pathlib import Path

from . import db
from .config import Config
from .events import bus
from .image_models import default_image_settings


class PageRuleError(ValueError):
    pass


def assets_dir() -> Path:
    d = Config.DATA_DIR / "assets"
    d.mkdir(parents=True, exist_ok=True)
    return d


def masks_dir() -> Path:
    d = Config.DATA_DIR / "masks"
    d.mkdir(parents=True, exist_ok=True)
    return d


def annotations_dir() -> Path:
    d = Config.DATA_DIR / "annotations"
    d.mkdir(parents=True, exist_ok=True)
    return d


def asset_path(asset: dict) -> Path:
    return assets_dir() / asset["filename"]


def annotation_path(annotation: dict) -> Path:
    return annotations_dir() / annotation["project_id"] / annotation["filename"]


# ---------- projects ----------

def project_to_dict(p):
    return {
        "id": p["id"],
        "name": p["name"],
        "active_page_id": p["active_page_id"],
        "image_settings": db.loads(p["image_settings"], None) or default_image_settings(),
        "created_at": p["created_at"],
        "updated_at": p["updated_at"],
    }


def create_project(name="未命名项目"):
    pid = db.new_id()
    page_id = db.new_id()
    ts = db.now()
    conn = db.get_db()
    with conn:
        conn.execute(
            "INSERT INTO projects (id, name, active_page_id, image_settings, created_at, updated_at) VALUES (?,?,?,?,?,?)",
            (pid, name, page_id, db.dumps(default_image_settings()), ts, ts),
        )
        conn.execute(
            "INSERT INTO pages (id, project_id, name, position, created_at, updated_at) VALUES (?,?,?,?,?,?)",
            (page_id, pid, "页面 1", 1, ts, ts),
        )
    return get_project(pid)


def get_project(pid):
    return db.query_one("SELECT * FROM projects WHERE id=?", (pid,))


def list_projects():
    rows = db.query("""
        SELECT p.*,
               (SELECT COUNT(*) FROM pages WHERE project_id=p.id) AS page_count,
               (SELECT COUNT(*) FROM project_references WHERE project_id=p.id) AS reference_count,
               (SELECT i.asset_id FROM items i
                WHERE i.project_id=p.id AND i.asset_id IS NOT NULL AND i.status='ready'
                ORDER BY i.created_at, i.rowid LIMIT 1) AS thumbnail_asset_id
        FROM projects p ORDER BY updated_at DESC
    """)
    return [{
        **project_to_dict(p),
        "page_count": p["page_count"],
        "reference_count": p["reference_count"],
        "thumbnail_url": f"/api/assets/{p['thumbnail_asset_id']}/file" if p["thumbnail_asset_id"] else None,
    } for p in rows]


def touch_project(pid):
    db.execute("UPDATE projects SET updated_at=? WHERE id=?", (db.now(), pid))


def rename_project(pid, name):
    db.execute("UPDATE projects SET name=?, updated_at=? WHERE id=?", (name.strip() or "未命名项目", db.now(), pid))
    return get_project(pid)


def update_image_settings(pid, settings):
    db.execute(
        "UPDATE projects SET image_settings=?, updated_at=? WHERE id=?",
        (db.dumps(settings), db.now(), pid),
    )
    return get_project(pid)


def delete_project(pid):
    for item in db.query("SELECT payload FROM items WHERE project_id=?", (pid,)):
        cleanup_item_mask(item)
    for a in db.query("SELECT filename FROM assets WHERE project_id=?", (pid,)):
        try:
            (assets_dir() / a["filename"]).unlink(missing_ok=True)
        except OSError:
            pass
    shutil.rmtree(annotations_dir() / pid, ignore_errors=True)
    for table in ("items", "messages", "jobs", "agent_items", "project_references", "image_annotations", "usage_events", "pages", "assets", "projects"):
        db.execute(f"DELETE FROM {table} WHERE {'id' if table == 'projects' else 'project_id'}=?", (pid,))


# ---------- pages ----------

def page_to_dict(page):
    row = db.query_one("SELECT COUNT(*) AS count FROM items WHERE page_id=?", (page["id"],))
    return {
        "id": page["id"],
        "project_id": page["project_id"],
        "name": page["name"],
        "position": page["position"],
        "item_count": row["count"],
        "created_at": page["created_at"],
        "updated_at": page["updated_at"],
    }


def list_pages(pid):
    return [page_to_dict(p) for p in db.query("SELECT * FROM pages WHERE project_id=? ORDER BY position, created_at", (pid,))]


def get_page(page_id, pid=None):
    if pid:
        return db.query_one("SELECT * FROM pages WHERE id=? AND project_id=?", (page_id, pid))
    return db.query_one("SELECT * FROM pages WHERE id=?", (page_id,))


def create_page(pid):
    project = get_project(pid)
    if not project:
        return None
    page_id = db.new_id()
    ts = db.now()
    conn = db.get_db()
    with conn:
        position = conn.execute("SELECT COALESCE(MAX(position),0)+1 AS position FROM pages WHERE project_id=?", (pid,)).fetchone()["position"]
        conn.execute(
            "INSERT INTO pages (id, project_id, name, position, created_at, updated_at) VALUES (?,?,?,?,?,?)",
            (page_id, pid, f"页面 {position}", position, ts, ts),
        )
        conn.execute("UPDATE projects SET active_page_id=?, updated_at=? WHERE id=?", (page_id, ts, pid))
    return get_page(page_id)


def rename_page(page_id, name):
    page = get_page(page_id)
    if not page:
        return None
    db.execute("UPDATE pages SET name=?, updated_at=? WHERE id=?", ((name or "").strip() or page["name"], db.now(), page_id))
    touch_project(page["project_id"])
    return get_page(page_id)


def set_active_page(pid, page_id):
    if not get_project(pid) or not get_page(page_id, pid):
        return None
    db.execute("UPDATE projects SET active_page_id=?, updated_at=? WHERE id=?", (page_id, db.now(), pid))
    return get_project(pid)


def delete_page(page_id):
    page = get_page(page_id)
    if not page:
        raise PageRuleError("页面不存在")
    pid = page["project_id"]
    pages = db.query("SELECT * FROM pages WHERE project_id=? ORDER BY position", (pid,))
    if len(pages) <= 1:
        raise PageRuleError("最后一个页面不能关闭")
    running = db.query_one(
        "SELECT id FROM jobs WHERE page_id=? AND status IN ('queued','running') LIMIT 1", (page_id,)
    )
    if running:
        raise PageRuleError("页面还有生成任务，完成后再关闭")
    project = get_project(pid)
    active_page_id = project["active_page_id"]
    if active_page_id == page_id:
        active_page_id = next(p["id"] for p in pages if p["id"] != page_id)
    conn = db.get_db()
    for item in db.query("SELECT payload FROM items WHERE page_id=?", (page_id,)):
        cleanup_item_mask(item)
    with conn:
        conn.execute("DELETE FROM items WHERE page_id=?", (page_id,))
        conn.execute("DELETE FROM pages WHERE id=?", (page_id,))
        conn.execute("UPDATE projects SET active_page_id=?, updated_at=? WHERE id=?", (active_page_id, db.now(), pid))
    bus.publish(pid, "page.deleted", {"id": page_id, "active_page_id": active_page_id})
    return active_page_id


# ---------- assets ----------

def asset_to_dict(a):
    return {
        "id": a["id"],
        "name": a["name"],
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


def create_asset(pid, filename, width, height, source, prompt=None, params=None, parent_asset_id=None, name=""):
    aid = db.new_id()
    db.execute(
        "INSERT INTO assets (id, project_id, filename, name, width, height, source, prompt, params, parent_asset_id, created_at)"
        " VALUES (?,?,?,?,?,?,?,?,?,?,?)",
        (aid, pid, filename, name, width, height, source, prompt, db.dumps(params) if params else None, parent_asset_id, db.now()),
    )
    return get_asset(aid)


def get_asset(aid):
    return db.query_one("SELECT * FROM assets WHERE id=?", (aid,))


# ---------- project references ----------

ORIGIN_BY_SOURCE = {"generated": "generated", "edited": "edited"}
REFERENCE_NAMES = {"uploaded": "上传图片", "generated": "生成图片", "edited": "改图结果"}


def ensure_reference(pid, asset_id, origin="uploaded"):
    asset = get_asset(asset_id)
    if not asset or asset["project_id"] != pid:
        return None
    origin = origin if origin in REFERENCE_NAMES else ORIGIN_BY_SOURCE.get(asset["source"], "uploaded")
    ts = db.now()
    db.execute(
        """INSERT INTO project_references (id, project_id, asset_id, note, origin, created_at, updated_at)
           VALUES (?,?,?,?,?,?,?) ON CONFLICT(project_id, asset_id) DO NOTHING""",
        (db.new_id(), pid, asset_id, "", origin, ts, ts),
    )
    return db.query_one("SELECT * FROM project_references WHERE project_id=? AND asset_id=?", (pid, asset_id))


def get_reference(reference_id):
    return db.query_one("SELECT * FROM project_references WHERE id=?", (reference_id,))


def reference_to_dict(ref):
    asset = get_asset(ref["asset_id"])
    if not asset:
        return None
    name = asset["name"]
    if not name:
        item = db.query_one("SELECT name FROM items WHERE asset_id=? AND name<>'' ORDER BY created_at LIMIT 1", (asset["id"],))
        name = item["name"] if item else REFERENCE_NAMES.get(ref["origin"], "参考图片")
    return {
        "id": ref["id"],
        "project_id": ref["project_id"],
        "asset_id": ref["asset_id"],
        "name": name,
        "note": ref["note"],
        "origin": ref["origin"],
        "created_at": ref["created_at"],
        "updated_at": ref["updated_at"],
        "asset": asset_to_dict(asset),
    }


def list_references(pid, q="", origin="", sort="newest"):
    refs = db.query("SELECT * FROM project_references WHERE project_id=?", (pid,))
    result = [r for r in (reference_to_dict(ref) for ref in refs) if r]
    if q:
        needle = q.strip().lower()
        result = [r for r in result if needle in r["name"].lower()]
    if origin in REFERENCE_NAMES:
        result = [r for r in result if r["origin"] == origin]
    result.sort(key=lambda r: (r["created_at"], r["id"]), reverse=sort != "oldest")
    return result


def update_reference_note(reference_id, note):
    ref = get_reference(reference_id)
    if not ref:
        return None
    db.execute("UPDATE project_references SET note=?, updated_at=? WHERE id=?", (note.strip(), db.now(), reference_id))
    return get_reference(reference_id)


def delete_reference(reference_id):
    ref = get_reference(reference_id)
    if not ref:
        return False
    db.execute("DELETE FROM project_references WHERE id=?", (reference_id,))
    touch_project(ref["project_id"])
    return True


def reference_notes(pid, asset_ids):
    notes = {}
    for aid in asset_ids:
        ref = db.query_one("SELECT note FROM project_references WHERE project_id=? AND asset_id=?", (pid, aid))
        if ref and ref["note"]:
            notes[aid] = ref["note"]
    return notes


# ---------- items ----------

def item_to_dict(it):
    d = {
        "id": it["id"],
        "project_id": it["project_id"],
        "page_id": it["page_id"],
        "asset_id": it["asset_id"],
        "name": it["name"],
        "x": it["x"],
        "y": it["y"],
        "width": it["width"],
        "height": it["height"],
        "z": it["z"],
        "group_id": it["group_id"],
        "hidden": bool(it["hidden"]),
        "locked": bool(it["locked"]),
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


def _page_id(pid, page_id=None):
    if page_id:
        page = get_page(page_id, pid)
        if not page:
            raise ValueError("页面不存在")
        return page_id
    project = get_project(pid)
    return project["active_page_id"] if project else None


def list_items(pid, page_id=None):
    page_id = _page_id(pid, page_id)
    return [item_to_dict(it) for it in db.query("SELECT * FROM items WHERE project_id=? AND page_id=? ORDER BY z, created_at, id", (pid, page_id))]


def get_item(iid):
    return db.query_one("SELECT * FROM items WHERE id=?", (iid,))


def item_rects(pid, page_id=None):
    page_id = _page_id(pid, page_id)
    return db.query("SELECT x, y, width, height FROM items WHERE project_id=? AND page_id=?", (pid, page_id))


def create_item(pid, x, y, width, height, asset_id=None, name="", status="ready", payload=None, z=None, item_id=None, page_id=None, group_id=None, hidden=False, locked=False):
    page_id = _page_id(pid, page_id)
    iid = item_id or db.new_id()
    ts = db.now()
    if z is None:
        row = db.query_one("SELECT COALESCE(MAX(z),0)+1 AS z FROM items WHERE project_id=? AND page_id=?", (pid, page_id))
        z = row["z"]
    db.execute(
        "INSERT INTO items (id, project_id, page_id, asset_id, name, x, y, width, height, z, group_id, hidden, locked, status, payload, created_at, updated_at)"
        " VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
        (iid, pid, page_id, asset_id, name, x, y, width, height, z, group_id, int(hidden), int(locked), status, db.dumps(payload) if payload else None, ts, ts),
    )
    touch_project(pid)
    item = get_item(iid)
    bus.publish(pid, "item.created", item_to_dict(item))
    return item


def update_item(iid, publish=True, **fields):
    it = get_item(iid)
    if not it:
        return None
    allowed = {"asset_id", "name", "x", "y", "width", "height", "z", "group_id", "hidden", "locked", "status", "error", "payload"}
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


def cleanup_item_mask(item):
    payload = db.loads(item["payload"], {})
    if payload.get("tool") not in ("erase", "region_edit"):
        return
    filename = payload.get("mask_filename")
    if isinstance(filename, str) and filename and Path(filename).name == filename:
        (masks_dir() / filename).unlink(missing_ok=True)


def delete_item(iid, publish=True):
    it = get_item(iid)
    if not it:
        return
    cleanup_item_mask(it)
    db.execute("DELETE FROM items WHERE id=?", (iid,))
    touch_project(it["project_id"])
    if publish:
        bus.publish(it["project_id"], "item.deleted", {"id": iid, "page_id": it["page_id"]})


# ---------- annotations ----------

def create_annotation(pid, page_id, source_item_id, filename, comments, annotation_id=None):
    annotation_id = annotation_id or db.new_id()
    db.execute(
        "INSERT INTO image_annotations (id, project_id, page_id, source_item_id, filename, comments, created_at) VALUES (?,?,?,?,?,?,?)",
        (annotation_id, pid, page_id, source_item_id, filename, db.dumps(comments), db.now()),
    )
    return get_annotation(annotation_id)


def get_annotation(annotation_id):
    row = db.query_one("SELECT * FROM image_annotations WHERE id=?", (annotation_id,))
    if row:
        row["comments"] = db.loads(row["comments"], [])
    return row


def annotation_to_dict(annotation):
    source = get_item(annotation["source_item_id"])
    return {
        "id": annotation["id"],
        "project_id": annotation["project_id"],
        "page_id": annotation["page_id"],
        "source_item_id": annotation["source_item_id"],
        "source_asset_id": source["asset_id"] if source else None,
        "comment_count": len(annotation["comments"]),
    }


def delete_annotation(annotation_id):
    annotation = get_annotation(annotation_id)
    if not annotation:
        return
    db.execute("DELETE FROM image_annotations WHERE id=?", (annotation_id,))
    annotation_path(annotation).unlink(missing_ok=True)


# ---------- jobs ----------

def job_to_dict(job):
    payload = db.loads(job["payload"], {})
    return {
        "id": job["id"],
        "project_id": job["project_id"],
        "page_id": job["page_id"],
        "kind": job["kind"],
        "status": job["status"],
        "item_ids": db.loads(job["item_ids"], []),
        "error": job["error"],
        "estimated_seconds": payload.get("estimated_seconds"),
        "started_at": job["started_at"],
        "created_at": job["created_at"],
        "updated_at": job["updated_at"],
    }


def list_active_jobs(pid):
    return [job_to_dict(j) for j in db.query("SELECT * FROM jobs WHERE project_id=? AND status IN ('queued','running') ORDER BY created_at", (pid,))]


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
