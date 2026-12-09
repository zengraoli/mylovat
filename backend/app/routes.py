import io
import ipaddress
import json
import math
import queue
import re
import shutil
import socket
import zipfile
from urllib.parse import urljoin, urlsplit

import httpx
from flask import Blueprint, Response, current_app, jsonify, request, send_file
from PIL import Image, ImageOps

from . import agent, db, store
from .canvas_order import reorder_ids
from .events import bus
from .imaging import adjust_image, crop, enhance_image, flip, merge_canvas_images, open_image, rotate90, save_png
from .image_models import (
    default_image_settings,
    get_default_model,
    get_model,
    normalize_image_settings,
    placeholder_dimensions,
    public_capabilities,
    size_for_legacy_ratio,
    validate_count,
    validate_size,
)
from .image_pricing import estimate_image_cost
from .jobs import create_job, create_markup_edit_job, submit_edit, submit_generate
from .placement import find_positions
from .sizes import fit_size
from .usage import usage_summary

api = Blueprint("api", __name__)


def err(message, status=400):
    return jsonify({"error": message}), status


def body():
    return request.get_json(silent=True) or {}


def _page(pid, page_id=None):
    project = store.get_project(pid)
    if not project:
        return None
    return store.get_page(page_id or project["active_page_id"], pid)


def _valid_refs(pid, asset_ids):
    refs = []
    for aid in asset_ids or []:
        asset = store.get_asset(aid)
        if asset and asset["project_id"] == pid and aid not in refs:
            refs.append(aid)
    return refs


def _item_ids(values, minimum=1):
    if not isinstance(values, list) or len(values) < minimum:
        raise ValueError(f"至少选择 {minimum} 张图片")
    if any(not isinstance(iid, str) or not iid for iid in values) or len(set(values)) != len(values):
        raise ValueError("图片 ID 无效或重复")
    return values


def _selected_rows(conn, page_id, item_ids, ready=False, require_unlocked=False, visible=False):
    ids = _item_ids(item_ids)
    placeholders = ",".join("?" for _ in ids)
    condition = " AND status='ready' AND asset_id IS NOT NULL" if ready else ""
    rows = conn.execute(
        f"SELECT * FROM items WHERE page_id=? AND id IN ({placeholders}){condition}", [page_id, *ids]
    ).fetchall()
    if len(rows) != len(ids):
        raise ValueError("所选图片不存在、未就绪或不属于当前页面")
    if require_unlocked and any(row["locked"] for row in rows):
        raise ValueError("所选图片包含锁定项，请先解锁")
    if visible and any(row["hidden"] for row in rows):
        raise ValueError("隐藏图片不参与此操作，请先显示")
    by_id = {row["id"]: row for row in rows}
    return [by_id[iid] for iid in ids]


def _require_unlocked(item):
    if item["locked"]:
        raise ValueError("图片已锁定，请先解锁")


def _boolean(value, label):
    if type(value) is not bool:
        raise ValueError(f"{label}必须是布尔值")
    return value


def _finite_number(value, label, positive=False):
    if isinstance(value, bool):
        raise ValueError(f"{label}无效")
    try:
        number = float(value)
    except (TypeError, ValueError) as exc:
        raise ValueError(f"{label}无效") from exc
    if not math.isfinite(number) or (positive and number <= 0):
        raise ValueError(f"{label}无效")
    return number


def _adjustment(b, key, default, minimum, maximum):
    if key not in b:
        return default
    value = _finite_number(b[key], "调色参数")
    if not minimum <= value <= maximum:
        raise ValueError("调色参数超出范围")
    return value


@api.get("/health")
def health():
    return jsonify({"ok": True})


@api.get("/image-models")
def image_models():
    return jsonify(public_capabilities())


@api.post("/image-cost/estimate")
def image_cost_estimate():
    b = body()
    try:
        model = b.get("model") or get_default_model()
        result = estimate_image_cost(
            model, b.get("quality"), b.get("size"), b.get("complexity"),
            b.get("n", 1), operation=b.get("operation") or "generate",
        )
    except ValueError as exc:
        return err(str(exc))
    return jsonify(result)


@api.get("/usage/summary")
def global_usage_summary():
    project_id = request.args.get("project_id")
    if project_id and not store.get_project(project_id):
        return err("项目不存在", 404)
    return jsonify(usage_summary(project_id or None))


@api.get("/projects/<pid>/usage")
def project_usage(pid):
    if not store.get_project(pid):
        return err("项目不存在", 404)
    return jsonify(usage_summary(pid))


def _request_image_settings(pid, values, operation="generate", default_quality=None):
    project = store.get_project(pid)
    current = db.loads(project["image_settings"], None) or default_image_settings()
    values = values if isinstance(values, dict) else {}
    model = values.get("model") or current.get("model") or get_default_model()
    get_model(model)
    merged = {**current, **{key: values[key] for key in ("model", "quality", "ratio", "size", "complexity") if key in values}}
    merged["model"] = model
    if "quality" not in values:
        if default_quality is not None:
            merged["quality"] = default_quality
        elif model != current.get("model"):
            merged["quality"] = None
    if "complexity" not in values and model != current.get("model"):
        merged["complexity"] = None
    if "size" not in values:
        if "ratio" in values:
            merged["size"] = size_for_legacy_ratio(model, values["ratio"])
        elif model != current.get("model") and not current.get("size"):
            merged["size"] = "auto"
    return normalize_image_settings(model, merged, operation=operation)


# ---------- 项目与页面 ----------

@api.get("/projects")
def list_projects():
    return jsonify(store.list_projects())


@api.post("/projects")
def create_project():
    name = (body().get("name") or "").strip() or "未命名项目"
    return jsonify(store.project_to_dict(store.create_project(name))), 201


@api.get("/projects/<pid>")
def get_project(pid):
    p = store.get_project(pid)
    if not p:
        return err("项目不存在", 404)
    return jsonify(store.project_to_dict(p))


@api.get("/projects/<pid>/image-settings")
def get_image_settings(pid):
    project = store.get_project(pid)
    if not project:
        return err("项目不存在", 404)
    return jsonify({"image_settings": db.loads(project["image_settings"], None) or default_image_settings()})


@api.patch("/projects/<pid>/image-settings")
def update_image_settings(pid):
    project = store.get_project(pid)
    if not project:
        return err("项目不存在", 404)
    b = body()
    current = db.loads(project["image_settings"], None) or default_image_settings()
    model = b.get("model") or current.get("model") or get_default_model()
    quality_reset = False
    try:
        get_model(model)
        if model != current.get("model") and "quality" not in b and current.get("quality") not in get_model(model)["qualities"]:
            b["quality"] = None
            quality_reset = True
        if model != current.get("model") and "complexity" not in b:
            b["complexity"] = None
        settings = _request_image_settings(pid, {**current, **b, "model": model})
    except ValueError as exc:
        return err(str(exc))
    store.update_image_settings(pid, settings)
    return jsonify({"image_settings": settings, "quality_reset": quality_reset})


@api.patch("/projects/<pid>")
def rename_project(pid):
    if not store.get_project(pid):
        return err("项目不存在", 404)
    return jsonify(store.project_to_dict(store.rename_project(pid, body().get("name", ""))))


@api.delete("/projects/<pid>")
def delete_project(pid):
    agent.stop_agent(pid)
    store.delete_project(pid)
    return jsonify({"ok": True})


@api.get("/projects/<pid>/state")
def project_state(pid):
    p = store.get_project(pid)
    if not p:
        return err("项目不存在", 404)
    return jsonify({
        "project": store.project_to_dict(p),
        "pages": store.list_pages(pid),
        "active_page_id": p["active_page_id"],
        "items": store.list_items(pid, p["active_page_id"]),
        "messages": store.list_messages(pid),
        "references": store.list_references(pid),
        "jobs": store.list_active_jobs(pid),
        "agent_running": agent.is_running(pid),
    })


@api.post("/projects/<pid>/pages")
def create_page(pid):
    if not store.get_project(pid):
        return err("项目不存在", 404)
    page = store.create_page(pid)
    return jsonify({"page": store.page_to_dict(page), "active_page_id": page["id"]}), 201


@api.patch("/pages/<page_id>")
def rename_page(page_id):
    page = store.rename_page(page_id, body().get("name", ""))
    if not page:
        return err("页面不存在", 404)
    return jsonify(store.page_to_dict(page))


@api.delete("/pages/<page_id>")
def delete_page(page_id):
    page = store.get_page(page_id)
    if not page:
        return err("页面不存在", 404)
    pid = page["project_id"]
    try:
        active_page_id = store.delete_page(page_id)
    except store.PageRuleError as exc:
        return err(str(exc), 409)
    project = store.get_project(pid)
    return jsonify({
        "ok": True,
        "active_page_id": active_page_id,
        "pages": store.list_pages(pid),
        "project": store.project_to_dict(project),
    })


@api.put("/projects/<pid>/active-page")
def active_page(pid):
    project = store.set_active_page(pid, body().get("page_id", ""))
    if not project:
        return err("页面不存在", 404)
    return jsonify({"active_page_id": project["active_page_id"]})


@api.get("/projects/<pid>/pages/<page_id>/items")
def page_items(pid, page_id):
    if not _page(pid, page_id):
        return err("页面不存在", 404)
    return jsonify({"items": store.list_items(pid, page_id)})


# ---------- 图片上传与下载 ----------

def _save_asset(pid, data: bytes, display_name="上传图片", source="uploaded"):
    if len(data) > current_app.config["MAX_UPLOAD_BYTES"]:
        raise ValueError("图片太大，单张不超过 30MB")
    try:
        img = Image.open(io.BytesIO(data))
        img.load()
        img = ImageOps.exif_transpose(img)
    except Exception:
        raise ValueError("无法识别这张图片，请换一张")
    aid = db.new_id()
    filename = f"{aid}.png"
    path = store.assets_dir() / filename
    try:
        save_png(img, path)
        return store.create_asset(pid, filename, img.width, img.height, source, name=display_name[:80])
    except Exception:
        path.unlink(missing_ok=True)
        raise


def _save_upload(pid, page_id, data: bytes, display_name="上传图片"):
    asset = _save_asset(pid, data, display_name)
    store.ensure_reference(pid, asset["id"], "uploaded")
    x, y = find_positions(store.item_rects(pid, page_id), [(asset["width"], asset["height"])])[0]
    item = store.create_item(
        pid, x, y, asset["width"], asset["height"], asset_id=asset["id"], name=display_name, page_id=page_id
    )
    return item


def _validate_remote_url(url):
    parsed = urlsplit(url)
    if parsed.scheme not in ("http", "https") or not parsed.hostname:
        raise ValueError("只接受 http 和 https 的图片地址")
    if parsed.username or parsed.password:
        raise ValueError("图片链接不能包含账号或密码")
    try:
        port = parsed.port or (443 if parsed.scheme == "https" else 80)
        addresses = socket.getaddrinfo(parsed.hostname, port, type=socket.SOCK_STREAM)
    except (socket.gaierror, ValueError) as exc:
        raise ValueError("无法解析图片链接") from exc
    for address in addresses:
        ip = ipaddress.ip_address(address[4][0])
        if not ip.is_global:
            raise ValueError("图片链接不能访问本机或内网地址")
    return url


def _download_remote_image(url):
    current = _validate_remote_url(url.strip())
    chunks = []
    total = 0
    limit = current_app.config["MAX_REFERENCE_BYTES"]
    try:
        with httpx.Client(trust_env=False, timeout=30, follow_redirects=False) as client:
            for _ in range(6):
                with client.stream("GET", current) as resp:
                    if resp.status_code in (301, 302, 303, 307, 308):
                        location = resp.headers.get("location")
                        if not location:
                            raise ValueError("图片下载失败：重定向缺少目标地址")
                        current = _validate_remote_url(urljoin(current, location))
                        continue
                    if resp.status_code != 200:
                        raise ValueError(f"图片下载失败（HTTP {resp.status_code}）")
                    for chunk in resp.iter_bytes():
                        total += len(chunk)
                        if total > limit:
                            raise ValueError("图片太大，下载已取消")
                        chunks.append(chunk)
                    return b"".join(chunks)
            raise ValueError("图片下载失败：重定向次数过多")
    except httpx.HTTPError as exc:
        raise ValueError("图片下载失败，请检查链接是否可访问") from exc


@api.post("/projects/<pid>/upload")
def upload(pid):
    page = _page(pid, request.form.get("page_id"))
    if not page:
        return err("页面不存在", 404)
    files = request.files.getlist("file")
    if not files:
        return err("没有收到文件")
    items = []
    for index, f in enumerate(files[:10]):
        try:
            item = _save_upload(pid, page["id"], f.read(), (f.filename or "上传图片")[:32])
            items.append(store.item_to_dict(item))
        except ValueError as exc:
            return jsonify({"error": str(exc), "items": items, "failed_index": index}), 400
        except OSError:
            return jsonify({"error": "图片保存失败，请检查磁盘空间", "items": items, "failed_index": index}), 500
    return jsonify({"items": items}), 201


@api.post("/projects/<pid>/upload_url")
def upload_url(pid):
    page = _page(pid, body().get("page_id"))
    if not page:
        return err("页面不存在", 404)
    try:
        data = _download_remote_image(body().get("url") or "")
        item = _save_upload(pid, page["id"], data, "链接图片")
    except ValueError as exc:
        return err(str(exc))
    except OSError:
        return err("图片保存失败，请检查磁盘空间", 500)
    return jsonify({"item": store.item_to_dict(item)}), 201


@api.get("/assets/<aid>/file")
def asset_file(aid):
    a = store.get_asset(aid)
    if not a:
        return err("图片不存在", 404)
    return send_file(store.asset_path(a), mimetype="image/png", max_age=3600)


@api.get("/assets/<aid>/download")
def asset_download(aid):
    a = store.get_asset(aid)
    if not a:
        return err("图片不存在", 404)
    return send_file(store.asset_path(a), mimetype="image/png", as_attachment=True, download_name=f"{a['id'][:8]}.png")


# ---------- 项目级参考素材 ----------

@api.get("/projects/<pid>/references")
def references(pid):
    if not store.get_project(pid):
        return err("项目不存在", 404)
    return jsonify({"references": store.list_references(
        pid,
        q=request.args.get("q", ""),
        origin=request.args.get("origin", ""),
        sort=request.args.get("sort", "newest"),
    )})


@api.post("/projects/<pid>/references/from-asset")
def reference_from_asset(pid):
    if not store.get_project(pid):
        return err("项目不存在", 404)
    asset_id = body().get("asset_id")
    if not isinstance(asset_id, str) or not asset_id:
        return err("图片资产 ID 无效")
    asset = store.get_asset(asset_id)
    if not asset or asset["project_id"] != pid:
        return err("图片资产不存在或不属于当前项目", 404)
    reference = store.ensure_reference(pid, asset_id)
    return jsonify({"reference": store.reference_to_dict(reference)})


@api.post("/projects/<pid>/references/upload")
def reference_upload(pid):
    if not store.get_project(pid):
        return err("项目不存在", 404)
    files = request.files.getlist("file")
    if not files:
        return err("没有收到文件")
    result = []
    for f in files[:10]:
        try:
            asset = _save_asset(pid, f.read(), (f.filename or "上传图片")[:32])
            ref = store.ensure_reference(pid, asset["id"], "uploaded")
            result.append(store.reference_to_dict(ref))
        except ValueError as exc:
            return err(str(exc))
        except OSError:
            return err("图片保存失败，请检查磁盘空间", 500)
    return jsonify({"references": result}), 201


@api.post("/projects/<pid>/references/url")
def reference_url(pid):
    if not store.get_project(pid):
        return err("项目不存在", 404)
    try:
        data = _download_remote_image(body().get("url") or "")
        asset = _save_asset(pid, data, "链接图片")
        ref = store.ensure_reference(pid, asset["id"], "uploaded")
    except ValueError as exc:
        return err(str(exc))
    except OSError:
        return err("图片保存失败，请检查磁盘空间", 500)
    return jsonify({"reference": store.reference_to_dict(ref)}), 201


@api.patch("/references/<reference_id>")
def update_reference(reference_id):
    note = body().get("note", "")
    if not isinstance(note, str) or len(note.strip()) > 200:
        return err("用途说明不能超过 200 字")
    ref = store.update_reference_note(reference_id, note)
    if not ref:
        return err("参考素材不存在", 404)
    return jsonify(store.reference_to_dict(ref))


@api.delete("/references/<reference_id>")
def delete_reference(reference_id):
    if not store.delete_reference(reference_id):
        return err("参考素材不存在", 404)
    return jsonify({"ok": True})


@api.post("/references/<reference_id>/place")
def place_reference(reference_id):
    ref = store.get_reference(reference_id)
    if not ref:
        return err("参考素材不存在", 404)
    page = _page(ref["project_id"], body().get("page_id"))
    if not page:
        return err("页面不存在", 404)
    asset = store.get_asset(ref["asset_id"])
    x, y = find_positions(store.item_rects(ref["project_id"], page["id"]), [(asset["width"], asset["height"])])[0]
    item = store.create_item(
        ref["project_id"], x, y, asset["width"], asset["height"],
        asset_id=asset["id"], name=asset["name"] or "参考图片", page_id=page["id"],
    )
    return jsonify(store.item_to_dict(item)), 201


# ---------- 画布元素 ----------

@api.post("/projects/<pid>/items")
def restore_item(pid):
    if not store.get_project(pid):
        return err("项目不存在", 404)
    b = body()
    if not _page(pid, b.get("page_id")):
        return err("页面不存在", 404)
    existing = store.get_item(b.get("id", ""))
    if existing:
        if existing["project_id"] != pid or existing["page_id"] != b.get("page_id"):
            return err("元素不属于当前项目或页面", 400)
        return jsonify(store.item_to_dict(existing))
    asset = store.get_asset(b.get("asset_id")) if b.get("asset_id") else None
    if b.get("asset_id") and (not asset or asset["project_id"] != pid):
        return err("图片资产不存在", 404)
    try:
        hidden = _boolean(b.get("hidden", False), "隐藏状态")
        locked = _boolean(b.get("locked", False), "锁定状态")
    except ValueError as exc:
        return err(str(exc))
    item = store.create_item(
        pid, b.get("x", 0), b.get("y", 0), b.get("width", 100), b.get("height", 100),
        asset_id=b.get("asset_id"), name=b.get("name", ""), status=b.get("status", "ready"),
        payload=b.get("payload"), z=b.get("z"), item_id=b.get("id"), page_id=b.get("page_id"),
        group_id=b.get("group_id"), hidden=hidden, locked=locked,
    )
    return jsonify(store.item_to_dict(item)), 201


@api.patch("/items/<iid>")
def update_item(iid):
    it = store.get_item(iid)
    if not it:
        return err("元素不存在", 404)
    b = body()
    fields = {k: b[k] for k in ("x", "y", "width", "height", "z", "name", "group_id", "hidden", "locked") if k in b}
    try:
        for key in ("hidden", "locked"):
            if key in fields:
                fields[key] = _boolean(fields[key], "隐藏状态" if key == "hidden" else "锁定状态")
        if it["locked"] and fields.get("locked") is not False and any(key not in ("locked",) for key in fields):
            raise ValueError("图片已锁定，请先解锁")
        if not fields:
            raise ValueError("没有有效的更新字段")
    except ValueError as exc:
        return err(str(exc))
    return jsonify(store.item_to_dict(store.update_item(iid, **fields)))


@api.delete("/items/<iid>")
def delete_item(iid):
    item = store.get_item(iid)
    if not item:
        return err("元素不存在", 404)
    try:
        _require_unlocked(item)
    except ValueError as exc:
        return err(str(exc))
    store.delete_item(iid)
    return jsonify({"ok": True})


@api.post("/items/<iid>/duplicate")
def duplicate_item(iid):
    it = store.get_item(iid)
    if not it:
        return err("元素不存在", 404)
    rects = store.item_rects(it["project_id"], it["page_id"])
    x, y = find_positions(rects, [(it["width"], it["height"])], near=it)[0]
    new = store.create_item(
        it["project_id"], x, y, it["width"], it["height"],
        asset_id=it["asset_id"], name=it["name"], payload=db.loads(it["payload"], {}), page_id=it["page_id"],
    )
    return jsonify(store.item_to_dict(new)), 201


@api.patch("/pages/<page_id>/items/batch")
def batch_update_items(page_id):
    page = store.get_page(page_id)
    if not page:
        return err("页面不存在", 404)
    updates = body().get("updates")
    if not isinstance(updates, list) or not updates:
        return err("没有要更新的图片")
    try:
        ids = _item_ids([update.get("id") if isinstance(update, dict) else None for update in updates])
        conn = db.get_db()
        with conn:
            rows = _selected_rows(conn, page_id, ids)
            locked_ids = {row["id"] for row in rows if row["locked"]}
            for update in updates:
                if update["id"] in locked_ids and update.get("locked") is not False and any(key != "locked" for key in update if key != "id"):
                    raise ValueError("所选图片包含锁定项，请先解锁")
                fields = {}
                for key in ("x", "y", "width", "height"):
                    if key in update:
                        fields[key] = _finite_number(update[key], "位置或尺寸", positive=key in ("width", "height"))
                if "z" in update:
                    z = _finite_number(update["z"], "层级")
                    if not z.is_integer():
                        raise ValueError("层级无效")
                    fields["z"] = int(z)
                for key in ("hidden", "locked"):
                    if key in update:
                        fields[key] = int(_boolean(update[key], "隐藏状态" if key == "hidden" else "锁定状态"))
                if "group_id" in update:
                    group_id = update["group_id"]
                    if group_id is not None and (not isinstance(group_id, str) or not group_id):
                        raise ValueError("编组 ID 无效")
                    fields["group_id"] = group_id
                if "name" in update:
                    if not isinstance(update["name"], str):
                        raise ValueError("图片名称无效")
                    fields["name"] = update["name"][:80]
                if not fields:
                    raise ValueError("没有有效的更新字段")
                assignments = ",".join(f"{key}=?" for key in fields)
                conn.execute(
                    f"UPDATE items SET {assignments},updated_at=? WHERE id=? AND page_id=?",
                    [*fields.values(), db.now(), update["id"], page_id],
                )
            conn.execute("UPDATE projects SET updated_at=? WHERE id=?", (db.now(), page["project_id"]))
    except ValueError as exc:
        return err(str(exc))
    for iid in ids:
        item = store.get_item(iid)
        bus.publish(page["project_id"], "item.updated", store.item_to_dict(item))
    return jsonify({"items": store.list_items(page["project_id"], page_id)})


@api.post("/pages/<page_id>/groups")
def create_group(page_id):
    page = store.get_page(page_id)
    if not page:
        return err("页面不存在", 404)
    try:
        ids = _item_ids(body().get("item_ids"), minimum=2)
        group_id = db.new_id()
        conn = db.get_db()
        with conn:
            _selected_rows(conn, page_id, ids, ready=True, require_unlocked=True, visible=True)
            placeholders = ",".join("?" for _ in ids)
            conn.execute(
                f"UPDATE items SET group_id=?,updated_at=? WHERE page_id=? AND id IN ({placeholders})",
                [group_id, db.now(), page_id, *ids],
            )
            conn.execute("UPDATE projects SET updated_at=? WHERE id=?", (db.now(), page["project_id"]))
    except ValueError as exc:
        return err(str(exc))
    for iid in ids:
        bus.publish(page["project_id"], "item.updated", store.item_to_dict(store.get_item(iid)))
    return jsonify({"group_id": group_id, "items": store.list_items(page["project_id"], page_id)}), 201


@api.delete("/pages/<page_id>/groups/<group_id>")
def delete_group(page_id, group_id):
    page = store.get_page(page_id)
    if not page:
        return err("页面不存在", 404)
    conn = db.get_db()
    with conn:
        rows = conn.execute("SELECT * FROM items WHERE page_id=? AND group_id=?", (page_id, group_id)).fetchall()
        if not rows:
            return err("编组不存在", 404)
        if any(row["locked"] for row in rows):
            return err("编组包含锁定图片，请先解锁", 400)
        conn.execute("UPDATE items SET group_id=NULL,updated_at=? WHERE page_id=? AND group_id=?", (db.now(), page_id, group_id))
        conn.execute("UPDATE projects SET updated_at=? WHERE id=?", (db.now(), page["project_id"]))
    for row in rows:
        bus.publish(page["project_id"], "item.updated", store.item_to_dict(store.get_item(row["id"])))
    return jsonify({"items": [store.item_to_dict(store.get_item(row["id"])) for row in rows]})


@api.post("/pages/<page_id>/items/duplicate")
def duplicate_items(page_id):
    page = store.get_page(page_id)
    if not page:
        return err("页面不存在", 404)
    try:
        ids = _item_ids(body().get("item_ids"))
        copies = []
        events = []
        conn = db.get_db()
        with conn:
            rows = _selected_rows(conn, page_id, ids, ready=True)
            group_ids = {}
            next_z = conn.execute("SELECT COALESCE(MAX(z),0)+1 AS z FROM items WHERE page_id=?", (page_id,)).fetchone()["z"]
            for index, row in enumerate(rows):
                old_group = row["group_id"]
                if old_group and old_group not in group_ids:
                    group_ids[old_group] = db.new_id()
                item_id = db.new_id()
                ts = db.now()
                conn.execute(
                    """INSERT INTO items (id, project_id, page_id, asset_id, name, x, y, width, height, z, group_id, status, payload, created_at, updated_at)
                       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)""",
                    (
                        item_id, page["project_id"], page_id, row["asset_id"], row["name"],
                        row["x"] + 40, row["y"] + 40, row["width"], row["height"], next_z + index,
                        group_ids.get(old_group) if old_group else None, row["status"], row["payload"], ts, ts,
                    ),
                )
                events.append(item_id)
            conn.execute("UPDATE projects SET updated_at=? WHERE id=?", (db.now(), page["project_id"]))
        for item_id in events:
            item = store.item_to_dict(store.get_item(item_id))
            copies.append(item)
            bus.publish(page["project_id"], "item.created", item)
    except ValueError as exc:
        return err(str(exc))
    return jsonify({"items": copies}), 201


@api.post("/pages/<page_id>/items/paste")
def paste_items(page_id):
    page = store.get_page(page_id)
    if not page:
        return err("页面不存在", 404)
    b = body()
    values = b.get("items")
    if not isinstance(values, list) or not values or len(values) > 100:
        return err("粘贴内容为空或超过 100 张图片")
    placement = b.get("placement", "offset")
    if placement not in ("pointer", "offset"):
        return err("粘贴位置无效")
    try:
        anchor = b.get("anchor") or {}
        anchor_x = _finite_number(anchor.get("x"), "粘贴坐标")
        anchor_y = _finite_number(anchor.get("y"), "粘贴坐标")
        normalized = []
        for value in values:
            if not isinstance(value, dict):
                raise ValueError("粘贴内容无效")
            asset_id = value.get("asset_id")
            if not isinstance(asset_id, str) or not asset_id:
                raise ValueError("图片资产 ID 无效")
            width = _finite_number(value.get("width"), "图片宽度", positive=True)
            height = _finite_number(value.get("height"), "图片高度", positive=True)
            group_key = value.get("group_key")
            if group_key is not None and (not isinstance(group_key, str) or not group_key):
                raise ValueError("编组标识无效")
            normalized.append({
                "asset_id": asset_id,
                "name": (value.get("name") or "图片")[:80],
                "width": width,
                "height": height,
                "relative_x": _finite_number(value.get("relative_x"), "相对坐标"),
                "relative_y": _finite_number(value.get("relative_y"), "相对坐标"),
                "group_key": group_key,
            })
        min_x = min(value["relative_x"] for value in normalized)
        min_y = min(value["relative_y"] for value in normalized)
        max_x = max(value["relative_x"] + value["width"] for value in normalized)
        max_y = max(value["relative_y"] + value["height"] for value in normalized)
        origin_x = anchor_x - (min_x + max_x) / 2 if placement == "pointer" else anchor_x
        origin_y = anchor_y - (min_y + max_y) / 2 if placement == "pointer" else anchor_y
        created_ids = []
        conn = db.get_db()
        with conn:
            for value in normalized:
                asset = conn.execute(
                    "SELECT * FROM assets WHERE id=? AND project_id=?", (value["asset_id"], page["project_id"])
                ).fetchone()
                if not asset:
                    raise ValueError("图片资产不存在或不属于当前项目")
            next_z = conn.execute("SELECT COALESCE(MAX(z),-1)+1 AS z FROM items WHERE page_id=?", (page_id,)).fetchone()["z"]
            group_ids = {}
            ts = db.now()
            for index, value in enumerate(normalized):
                group_key = value["group_key"]
                if group_key and group_key not in group_ids:
                    group_ids[group_key] = db.new_id()
                item_id = db.new_id()
                conn.execute(
                    """INSERT INTO items (id, project_id, page_id, asset_id, name, x, y, width, height, z, group_id, hidden, locked, status, payload, created_at, updated_at)
                       VALUES (?,?,?,?,?,?,?,?,?,?,?,0,0,'ready',NULL,?,?)""",
                    (
                        item_id, page["project_id"], page_id, value["asset_id"], value["name"],
                        origin_x + value["relative_x"], origin_y + value["relative_y"], value["width"], value["height"],
                        next_z + index, group_ids.get(group_key) if group_key else None, ts, ts,
                    ),
                )
                created_ids.append(item_id)
            conn.execute("UPDATE projects SET updated_at=? WHERE id=?", (ts, page["project_id"]))
    except ValueError as exc:
        return err(str(exc))
    created = []
    for item_id in created_ids:
        item = store.item_to_dict(store.get_item(item_id))
        created.append(item)
        bus.publish(page["project_id"], "item.created", item)
    return jsonify({"items": created}), 201


@api.post("/pages/<page_id>/items/reorder")
def reorder_items(page_id):
    page = store.get_page(page_id)
    if not page:
        return err("页面不存在", 404)
    operation = body().get("operation")
    try:
        ids = _item_ids(body().get("item_ids"))
        conn = db.get_db()
        changed_ids = []
        with conn:
            rows = conn.execute("SELECT * FROM items WHERE page_id=?", (page_id,)).fetchall()
            by_id = {row["id"]: row for row in rows}
            if any(iid not in by_id for iid in ids):
                raise ValueError("所选图片不存在或不属于当前页面")
            groups = {by_id[iid]["group_id"] for iid in ids if by_id[iid]["group_id"]}
            target_ids = [row["id"] for row in rows if row["id"] in ids or row["group_id"] in groups]
            if any(by_id[iid]["locked"] for iid in target_ids):
                raise ValueError("所选图片包含锁定项，请先解锁")
            old_order = [row["id"] for row in sorted(rows, key=lambda row: (row["z"], row["created_at"], row["id"]))]
            new_order = reorder_ids(rows, target_ids, operation)
            if old_order == new_order:
                return jsonify({"items": store.list_items(page["project_id"], page_id), "changed": False})
            previous_z = {row["id"]: row["z"] for row in rows}
            ts = db.now()
            for z, item_id in enumerate(new_order):
                if previous_z[item_id] != z:
                    conn.execute("UPDATE items SET z=?,updated_at=? WHERE id=? AND page_id=?", (z, ts, item_id, page_id))
                    changed_ids.append(item_id)
            conn.execute("UPDATE projects SET updated_at=? WHERE id=?", (ts, page["project_id"]))
    except ValueError as exc:
        return err(str(exc))
    for item_id in changed_ids:
        bus.publish(page["project_id"], "item.updated", store.item_to_dict(store.get_item(item_id)))
    return jsonify({"items": store.list_items(page["project_id"], page_id), "changed": True})


@api.post("/pages/<page_id>/items/delete")
def delete_items(page_id):
    page = store.get_page(page_id)
    if not page:
        return err("页面不存在", 404)
    try:
        ids = _item_ids(body().get("item_ids"))
        conn = db.get_db()
        with conn:
            _selected_rows(conn, page_id, ids, require_unlocked=True)
            placeholders = ",".join("?" for _ in ids)
            conn.execute(f"DELETE FROM items WHERE page_id=? AND id IN ({placeholders})", [page_id, *ids])
            conn.execute("UPDATE projects SET updated_at=? WHERE id=?", (db.now(), page["project_id"]))
    except ValueError as exc:
        return err(str(exc))
    for iid in ids:
        bus.publish(page["project_id"], "item.deleted", {"id": iid, "page_id": page_id})
    return jsonify({"removed_ids": ids})


@api.post("/pages/<page_id>/download-selection")
def download_selection(page_id):
    page = store.get_page(page_id)
    if not page:
        return err("页面不存在", 404)
    try:
        rows = _selected_rows(db.get_db(), page_id, body().get("item_ids"), ready=True, visible=True)
        archive = io.BytesIO()
        with zipfile.ZipFile(archive, "w", zipfile.ZIP_DEFLATED) as output:
            for row in rows:
                asset = store.get_asset(row["asset_id"])
                if not asset or asset["project_id"] != page["project_id"]:
                    raise ValueError("图片资产不存在")
                name = re.sub(r'[<>:"/\\|?*\x00-\x1f]', "_", row["name"] or asset["name"] or "图片").strip(" .")[:60] or "图片"
                name = re.sub(r"\.(png|jpe?g|webp|bmp|gif)$", "", name, flags=re.IGNORECASE)
                output.write(store.asset_path(asset), f"{name}-{row['id'][:8]}.png")
        archive.seek(0)
        return send_file(archive, mimetype="application/zip", as_attachment=True, download_name="mylovart-selection.zip")
    except (ValueError, OSError) as exc:
        return err(str(exc) if isinstance(exc, ValueError) else "原图读取失败", 400 if isinstance(exc, ValueError) else 500)


@api.post("/pages/<page_id>/merge")
def merge_items(page_id):
    page = store.get_page(page_id)
    if not page:
        return err("页面不存在", 404)
    output_path = None
    opened = []
    try:
        ids = _item_ids(body().get("item_ids"), minimum=2)
        rows = sorted(
            _selected_rows(db.get_db(), page_id, ids, ready=True, require_unlocked=True, visible=True),
            key=lambda row: (row["z"], row["created_at"], row["id"]),
        )
        min_x = min(row["x"] for row in rows)
        min_y = min(row["y"] for row in rows)
        max_x = max(row["x"] + row["width"] for row in rows)
        max_y = max(row["y"] + row["height"] for row in rows)
        bbox_width = max_x - min_x
        bbox_height = max_y - min_y
        scale = min(1, 4096 / bbox_width, 4096 / bbox_height)
        sources = []
        source_asset_ids = []
        for row in rows:
            asset = store.get_asset(row["asset_id"])
            if not asset or asset["project_id"] != page["project_id"]:
                raise ValueError("图片资产不存在")
            image = open_image(store.asset_path(asset))
            opened.append(image)
            source_asset_ids.append(asset["id"])
            sources.append({
                "image": image, "x": row["x"] - min_x, "y": row["y"] - min_y,
                "width": row["width"], "height": row["height"], "z": row["z"],
            })
        merged = merge_canvas_images(sources, bbox_width, bbox_height, scale)
        asset_id = db.new_id()
        item_id = db.new_id()
        filename = f"{asset_id}.png"
        output_path = store.assets_dir() / filename
        save_png(merged, output_path)
        ts = db.now()
        params = {
            "op": "merge", "source_item_ids": ids, "source_asset_ids": source_asset_ids,
            "output_width": merged.width, "output_height": merged.height,
        }
        conn = db.get_db()
        with conn:
            _selected_rows(conn, page_id, ids, ready=True, require_unlocked=True, visible=True)
            max_z = max(row["z"] for row in rows)
            conn.execute(
                """INSERT INTO assets (id, project_id, filename, name, width, height, source, prompt, params, parent_asset_id, created_at)
                   VALUES (?,?,?,?,?,?,?,?,?,?,?)""",
                (asset_id, page["project_id"], filename, "合并图片", merged.width, merged.height, "edited", None, db.dumps(params), None, ts),
            )
            conn.execute(
                """INSERT INTO items (id, project_id, page_id, asset_id, name, x, y, width, height, z, group_id, status, payload, created_at, updated_at)
                   VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)""",
                (item_id, page["project_id"], page_id, asset_id, "合并图片", min_x, min_y, bbox_width, bbox_height, max_z + 1, None, "ready", None, ts, ts),
            )
            placeholders = ",".join("?" for _ in ids)
            conn.execute(f"DELETE FROM items WHERE page_id=? AND id IN ({placeholders})", [page_id, *ids])
            conn.execute(
                """INSERT INTO project_references (id, project_id, asset_id, note, origin, created_at, updated_at)
                   VALUES (?,?,?,?,?,?,?) ON CONFLICT(project_id, asset_id) DO NOTHING""",
                (db.new_id(), page["project_id"], asset_id, "", "edited", ts, ts),
            )
            conn.execute("UPDATE projects SET updated_at=? WHERE id=?", (ts, page["project_id"]))
        for iid in ids:
            bus.publish(page["project_id"], "item.deleted", {"id": iid, "page_id": page_id})
        result = store.item_to_dict(store.get_item(item_id))
        bus.publish(page["project_id"], "item.created", result)
        return jsonify({"item": result, "removed_ids": ids}), 201
    except ValueError as exc:
        if output_path:
            output_path.unlink(missing_ok=True)
        return err(str(exc))
    except OSError:
        if output_path:
            output_path.unlink(missing_ok=True)
        return err("合并图片保存失败，请检查磁盘空间", 500)
    except Exception:
        if output_path:
            output_path.unlink(missing_ok=True)
        raise
    finally:
        for image in opened:
            image.close()


# ---------- 直接出图 ----------

@api.post("/projects/<pid>/generate")
def generate(pid):
    b = body()
    page = _page(pid, b.get("page_id"))
    if not page:
        return err("页面不存在", 404)
    prompt = (b.get("prompt") or "").strip()
    if not prompt:
        return err("提示词不能为空")
    try:
        settings = _request_image_settings(pid, b)
        n = validate_count(b.get("n", 1))
    except ValueError as exc:
        return err(str(exc))
    refs = _valid_refs(pid, b.get("reference_asset_ids", []))
    reference_notes = store.reference_notes(pid, refs)
    w, h = placeholder_dimensions(settings["size"])
    cost_estimate = estimate_image_cost(
        settings["model"], settings["quality"], settings["size"], settings["complexity"], n,
    )
    snapshot = {
        "prompt": prompt, **settings, "n": n,
        "reference_asset_ids": refs, "reference_notes": reference_notes,
        "origin": "direct", "cost_estimate": cost_estimate,
    }
    near = None
    if "x" in b and "y" in b:
        near = {"x": b["x"] - w - 40, "y": b["y"], "width": w, "height": h}
    positions = find_positions(store.item_rects(pid, page["id"]), [(w, h)] * n, near=near)
    item_ids = []
    for x, y in positions:
        it = store.create_item(
            pid, x, y, w, h, status="generating", name=prompt[:16],
            page_id=page["id"], payload=snapshot,
        )
        item_ids.append(it["id"])
    job_id = create_job(pid, "generate", item_ids, snapshot, page_id=page["id"])
    submit_generate(job_id)
    return jsonify({"job_id": job_id, "item_ids": item_ids}), 202


@api.post("/items/<iid>/retry")
def retry_item(iid):
    it = store.get_item(iid)
    if not it:
        return err("元素不存在", 404)
    if it["status"] != "failed":
        return err("只有失败的元素可以重试")
    job = db.query_one("SELECT * FROM jobs WHERE item_ids LIKE ? ORDER BY created_at DESC LIMIT 1", (f'%"{iid}"%',))
    if not job:
        return err("找不到原始任务")
    item_ids = db.loads(job["item_ids"], [])
    for item_id in item_ids:
        store.update_item(item_id, status="generating", error=None)
    payload = db.loads(job["payload"], {})
    new_job_id = db.new_id()
    old_mask = None
    new_mask = None
    if payload.get("tool") in ("erase", "region_edit"):
        old_mask = store.masks_dir() / payload.get("mask_filename", "")
        if not old_mask.is_file():
            return err("涂抹蒙版不可用，请重新涂抹后再试", 409)
        new_mask = store.masks_dir() / f"{new_job_id}.png"
        try:
            shutil.copyfile(old_mask, new_mask)
        except OSError:
            return err("消除蒙版读取失败，请重新涂抹后再试", 500)
        payload = {**payload, "mask_filename": new_mask.name}
    try:
        job_id = create_job(job["project_id"], job["kind"], item_ids, payload, page_id=job["page_id"], job_id=new_job_id)
        if job["kind"] == "generate":
            submit_generate(job_id)
        else:
            submit_edit(job_id)
    except Exception:
        if new_mask:
            new_mask.unlink(missing_ok=True)
        raise
    if old_mask:
        old_mask.unlink(missing_ok=True)
    return jsonify({"job_id": job_id}), 202


# ---------- 改图 ----------

@api.post("/items/<iid>/edit")
def edit_item(iid):
    src = store.get_item(iid)
    if not src or not src["asset_id"]:
        return err("元素不存在", 404)
    if src["locked"]:
        return err("图片已锁定，请先解锁", 400)
    source_asset = store.get_asset(src["asset_id"])
    if not source_asset or source_asset["project_id"] != src["project_id"]:
        return err("图片资产不存在", 404)
    b = body()
    tool = b.get("tool")
    if tool not in ("quick", "expand", "remove_bg", "enhance_model"):
        return err("不支持的改图工具")
    if tool == "quick" and not (b.get("instruction") or "").strip():
        return err("请输入修改说明")
    try:
        model = b.get("model") or (db.loads(store.get_project(src["project_id"])["image_settings"], {}) or default_image_settings())["model"]
        get_model(model)
        if "size" in b:
            size = b["size"]
        elif tool == "expand":
            size = size_for_legacy_ratio(model, b.get("ratio"))
        elif tool == "enhance_model":
            size = f"{source_asset['width'] * 2}x{source_asset['height'] * 2}"
        else:
            size = "{}x{}".format(*fit_size(source_asset["width"], source_asset["height"]))
        settings = _request_image_settings(
            src["project_id"], {**b, "model": model, "size": size}, operation=tool,
            default_quality="high" if tool == "enhance_model" else None,
        )
        if tool in ("expand", "enhance_model") and settings["size"] == "auto":
            raise ValueError("扩图和模型高清需要明确的目标尺寸")
    except ValueError as exc:
        return err(str(exc))
    refs = [] if tool == "enhance_model" else _valid_refs(src["project_id"], b.get("reference_asset_ids", []))
    reference_notes = store.reference_notes(src["project_id"], refs)
    w, h = placeholder_dimensions(settings["size"])
    cost_estimate = estimate_image_cost(**{
        "model_id": settings["model"], "quality": settings["quality"], "size": settings["size"],
        "complexity": settings["complexity"], "n": 1, "operation": tool,
    })
    payload = {
        "tool": tool, "instruction": b.get("instruction", ""), **settings, "n": 1,
        "source_item_id": iid, "origin": "direct", "blur_asset_id": src["asset_id"],
        "reference_asset_ids": refs, "reference_notes": reference_notes,
        "cost_estimate": cost_estimate,
    }
    x, y = find_positions(store.item_rects(src["project_id"], src["page_id"]), [(w, h)], near=src)[0]
    item = store.create_item(
        src["project_id"], x, y, w, h, status="generating",
        name=f"{src['name']} · 改图", payload=payload, page_id=src["page_id"],
    )
    job_id = create_job(src["project_id"], "edit", [item["id"]], payload, page_id=src["page_id"])
    submit_edit(job_id)
    return jsonify({"job_id": job_id, "item_id": item["id"]}), 202


def _masked_edit(iid, tool):
    src = store.get_item(iid)
    if not src or not src["asset_id"] or src["status"] != "ready":
        return err("元素不存在或尚未就绪", 404)
    if src["locked"]:
        return err("图片已锁定，请先解锁", 400)
    if tool == "region_edit" and src["hidden"]:
        return err("隐藏图片不能标定修改，请先显示", 400)
    source_asset = store.get_asset(src["asset_id"])
    if not source_asset or source_asset["project_id"] != src["project_id"]:
        return err("图片资产不存在", 404)
    instruction = (request.form.get("instruction") or "").strip()
    if tool == "region_edit" and (not instruction or len(instruction) > 2000):
        return err("修改说明不能为空，且不能超过 2000 字")
    try:
        with Image.open(store.asset_path(source_asset)) as original:
            original_size = ImageOps.exif_transpose(original).size
        size = "{}x{}".format(*fit_size(*original_size))
        settings = _request_image_settings(
            src["project_id"], {
                "model": request.form.get("model") or None,
                "quality": request.form.get("quality", "low"),
                "complexity": request.form.get("complexity") or None,
                "size": (request.form.get("size") or size) if tool == "erase" else size,
            }, operation=tool,
        )
    except ValueError as exc:
        return err(str(exc))
    upload = request.files.get("mask")
    if not upload:
        return err("请上传涂抹蒙版")
    limit = current_app.config["MAX_MASK_BYTES"]
    data = upload.stream.read(limit + 1)
    if len(data) > limit:
        return err("蒙版太大，不能超过 15MB")
    try:
        mask = Image.open(io.BytesIO(data))
        if mask.format != "PNG":
            raise ValueError("蒙版必须是 PNG")
        mask.load()
        mask = mask.convert("RGBA")
    except Exception:
        return err("蒙版不是有效的 PNG 图片")
    expected_mask_size = original_size if tool == "region_edit" else (source_asset["width"], source_asset["height"])
    if mask.size != expected_mask_size:
        return err("蒙版尺寸必须与原图一致")
    if mask.getchannel("A").getextrema()[0] != 0:
        return err("请先涂抹要修改的区域")

    job_id = db.new_id()
    mask_path = store.masks_dir() / f"{job_id}.png"
    item = None
    try:
        save_png(mask, mask_path)
        w, h = original_size if tool == "region_edit" else placeholder_dimensions(settings["size"])
        x, y = find_positions(store.item_rects(src["project_id"], src["page_id"]), [(w, h)], near=src)[0]
        cost_estimate = estimate_image_cost(
            settings["model"], settings["quality"], settings["size"], settings["complexity"], 1,
            operation=tool,
        )
        payload = {
            "tool": tool, "source_item_id": iid, **settings, "n": 1,
            "mask_filename": mask_path.name, "origin": "direct", "blur_asset_id": src["asset_id"],
            "reference_asset_ids": [], "reference_notes": {}, "cost_estimate": cost_estimate,
        }
        if tool == "region_edit":
            payload["instruction"] = instruction
        label = "智能消除" if tool == "erase" else "选区修改"
        item = store.create_item(
            src["project_id"], x, y, w, h, status="generating", name=f"{src['name']} · {label}",
            payload=payload, page_id=src["page_id"],
        )
        create_job(src["project_id"], "edit", [item["id"]], payload, page_id=src["page_id"], job_id=job_id)
        submit_edit(job_id)
    except Exception:
        mask_path.unlink(missing_ok=True)
        db.execute("DELETE FROM jobs WHERE id=?", (job_id,))
        if item:
            store.delete_item(item["id"])
        raise
    return jsonify({"job_id": job_id, "item_id": item["id"]}), 202


@api.post("/items/<iid>/erase")
def erase_item(iid):
    return _masked_edit(iid, "erase")


@api.post("/items/<iid>/region-edit")
def region_edit_item(iid):
    return _masked_edit(iid, "region_edit")


def _annotation_comments(value):
    try:
        comments = json.loads(value or "")
    except (TypeError, ValueError):
        raise ValueError("标注说明格式无效")
    if not isinstance(comments, list) or not 1 <= len(comments) <= 20:
        raise ValueError("请添加 1 到 20 条编号说明")
    normalized = []
    total = 0
    for index, comment in enumerate(comments, 1):
        if not isinstance(comment, dict) or type(comment.get("number")) is not int or comment["number"] != index:
            raise ValueError("标注编号必须从 1 开始连续排列")
        instruction = comment.get("instruction")
        if not isinstance(instruction, str) or not instruction.strip():
            raise ValueError("每个编号都必须填写修改说明")
        instruction = instruction.strip()
        total += len(instruction)
        if len(instruction) > 1000 or total > 4000:
            raise ValueError("标注说明总长度不能超过 4000 字")
        normalized.append({"number": index, "instruction": instruction})
    return normalized


def _save_annotation(pid, source_item_id=None):
    source = store.get_item(source_item_id or request.form.get("source_item_id", ""))
    if not source or source["project_id"] != pid or not source["asset_id"] or source["status"] != "ready":
        raise ValueError("标注原图不存在或尚未就绪")
    if source["locked"] or source["hidden"]:
        raise ValueError("原图已锁定或隐藏，无法添加标注")
    asset = store.get_asset(source["asset_id"])
    if not asset or asset["project_id"] != pid:
        raise ValueError("标注原图资产不存在")
    comments = _annotation_comments(request.form.get("comments"))
    upload = request.files.get("markup")
    if not upload:
        raise ValueError("请上传透明标注层")
    limit = current_app.config["MAX_MARKUP_BYTES"]
    data = upload.stream.read(limit + 1)
    if len(data) > limit:
        raise ValueError("标注层太大，不能超过 50MB")
    try:
        markup = Image.open(io.BytesIO(data))
        if markup.format != "PNG" or markup.mode != "RGBA":
            raise ValueError("标注层必须是 RGBA PNG")
        markup.load()
    except Exception as exc:
        raise ValueError("标注层不是有效的 RGBA PNG") from exc
    if markup.width * markup.height > 16_777_216:
        raise ValueError("标注层不能超过 16,777,216 像素")
    with Image.open(store.asset_path(asset)) as original:
        original_size = ImageOps.exif_transpose(original).size
    if markup.size != original_size:
        raise ValueError("标注层尺寸必须与方向校正后的原图一致")
    alpha_min, alpha_max = markup.getchannel("A").getextrema()
    if alpha_min != 0 or alpha_max == 0:
        raise ValueError("标注层必须包含透明背景和可见标注")
    annotation_id = db.new_id()
    filename = f"{annotation_id}.png"
    path = store.annotations_dir() / pid / filename
    try:
        save_png(markup, path)
        annotation = store.create_annotation(pid, source["page_id"], source["id"], filename, comments, annotation_id)
    except Exception:
        path.unlink(missing_ok=True)
        raise
    return annotation


@api.post("/projects/<pid>/annotations")
def create_annotation(pid):
    if not store.get_project(pid):
        return err("项目不存在", 404)
    try:
        annotation = _save_annotation(pid)
    except ValueError as exc:
        return err(str(exc))
    except OSError:
        return err("标注保存失败，请检查磁盘空间", 500)
    return jsonify({"annotation": store.annotation_to_dict(annotation)}), 201


@api.post("/items/<iid>/markup-edit")
def markup_edit_item(iid):
    source = store.get_item(iid)
    if not source or source["status"] != "ready" or not source["asset_id"]:
        return err("元素不存在或尚未就绪", 404)
    if source["locked"] or source["hidden"]:
        return err("图片已锁定或隐藏，请先解锁或显示", 400)
    asset = store.get_asset(source["asset_id"])
    if not asset or asset["project_id"] != source["project_id"]:
        return err("图片资产不存在", 404)
    try:
        with Image.open(store.asset_path(asset)) as original:
            original_size = ImageOps.exif_transpose(original).size
        size = "{}x{}".format(*fit_size(*original_size))
        settings = _request_image_settings(source["project_id"], {
            "model": request.form.get("model") or None,
            "quality": request.form.get("quality", "low"),
            "complexity": request.form.get("complexity") or None,
            "size": size,
        }, operation="markup_edit", default_quality="low")
        if not get_model(settings["model"])["supports_markup"]:
            raise ValueError("GPT Image 2 不支持圈选评论，请改用涂抹选区或切换 GPT Image 2.5／2.6")
        annotation = _save_annotation(source["project_id"], iid)
    except ValueError as exc:
        return err(str(exc))
    try:
        item, job_id = create_markup_edit_job(annotation, settings)
    except ValueError as exc:
        store.delete_annotation(annotation["id"])
        return err(str(exc))
    except Exception:
        store.delete_annotation(annotation["id"])
        raise
    return jsonify({"job_id": job_id, "item_id": item["id"], "annotation_id": annotation["id"]}), 202


@api.post("/items/<iid>/transform")
def transform_item(iid):
    src = store.get_item(iid)
    if not src or not src["asset_id"] or src["status"] != "ready":
        return err("元素不存在或尚未就绪", 404)
    if src["locked"]:
        return err("图片已锁定，请先解锁", 400)
    b = body()
    op = b.get("op")
    asset = store.get_asset(src["asset_id"])
    if not asset or asset["project_id"] != src["project_id"]:
        return err("图片资产不存在", 404)
    try:
        adjustments = {
            "brightness": _adjustment(b, "brightness", 1.0, 0.5, 1.5),
            "contrast": _adjustment(b, "contrast", 1.0, 0.5, 1.5),
            "saturation": _adjustment(b, "saturation", 1.0, 0.5, 1.5),
            "temperature": _adjustment(b, "temperature", 0.0, -100, 100),
        } if op == "adjust" else {}
        img = open_image(store.asset_path(asset))
        original_size = img.size
        if op == "crop":
            img = crop(img, int(b.get("x", 0)), int(b.get("y", 0)), int(b.get("w", img.width)), int(b.get("h", img.height)))
            label = "裁剪"
        elif op in ("flip_h", "flip_v"):
            img = flip(img, op == "flip_h")
            label = "水平翻转" if op == "flip_h" else "垂直翻转"
        elif op in ("rotate_cw", "rotate_ccw"):
            img = rotate90(img, op == "rotate_cw")
            label = "旋转"
        elif op == "enhance":
            img = enhance_image(img)
            label = "变清晰"
        elif op == "adjust":
            img = adjust_image(img, **adjustments)
            label = "调色"
        else:
            return err("不支持的操作")
    except (TypeError, ValueError) as exc:
        return err(str(exc) or "图片参数无效")
    aid = db.new_id()
    path = store.assets_dir() / f"{aid}.png"
    params = {"op": op, "original_width": original_size[0], "original_height": original_size[1], "output_width": img.width, "output_height": img.height, **adjustments}
    try:
        save_png(img, path)
        new_asset = store.create_asset(
            src["project_id"], f"{aid}.png", img.width, img.height, "edited",
            params=params, parent_asset_id=asset["id"], name=f"{src['name']} · {label}",
        )
        store.ensure_reference(src["project_id"], new_asset["id"], "edited")
        x, y = find_positions(store.item_rects(src["project_id"], src["page_id"]), [(img.width, img.height)], near=src)[0]
        item = store.create_item(
            src["project_id"], x, y, img.width, img.height,
            asset_id=new_asset["id"], name=f"{src['name']} · {label}", page_id=src["page_id"],
        )
    except Exception:
        path.unlink(missing_ok=True)
        raise
    return jsonify(store.item_to_dict(item)), 201


# ---------- 对话 / Agent ----------

@api.post("/projects/<pid>/messages")
def send_message(pid):
    b = body()
    page = _page(pid, b.get("page_id"))
    if not page:
        return err("页面不存在", 404)
    text = (b.get("text") or "").strip()
    refs = _valid_refs(pid, b.get("ref_asset_ids", []))
    annotation_id = b.get("annotation_id")
    annotation = store.get_annotation(annotation_id) if annotation_id else None
    if annotation_id and (not annotation or annotation["project_id"] != pid or annotation["page_id"] != page["id"]):
        return err("图片标注不存在或不属于当前页面", 404)
    if not text and not refs and not annotation:
        return err("消息不能为空")
    try:
        settings = _request_image_settings(pid, b.get("image_settings") or b, operation="agent_generate")
        message = agent.record_user_message(pid, text, refs, image_settings=settings, annotation_id=annotation_id, page_id=page["id"])
    except ValueError as exc:
        return err(str(exc))
    agent.start_agent(pid, page["id"], image_settings=settings)
    return jsonify({"ok": True}), 202


@api.post("/projects/<pid>/retry")
def retry_agent(pid):
    page = _page(pid, body().get("page_id"))
    if not page:
        return err("页面不存在", 404)
    previous = db.query_one("SELECT * FROM messages WHERE project_id=? AND role='user' ORDER BY seq DESC LIMIT 1", (pid,))
    if not previous:
        return err("没有可以重试的对话", 409)
    content = db.loads(previous["content"], {})
    if not agent.start_agent(pid, page["id"], image_settings=content.get("image_settings")):
        return err("Agent 正在运行，请稍后再试", 409)
    return jsonify({"ok": True}), 202


@api.post("/projects/<pid>/answer")
def answer_questions(pid):
    b = body()
    msg = store.get_message(b.get("message_id"))
    if not msg:
        return err("提问卡片不存在", 404)
    answers = b.get("answers") or []
    skipped = b.get("skipped", False)
    lines = []
    for q in msg["content"].get("questions", []):
        question = q.get("question", "")
        answer = next((a.get("answer") for a in answers if a.get("question") == question), "")
        lines.append(f"问：{question}\n答：{answer or '你来定'}")
    store.update_message(msg["id"], {**msg["content"], "status": "answered", "answers": answers, "skipped": skipped})
    text = ("我对问题的回答（我选择跳过，由你决定）：" if skipped else "我对问题的回答：") + "\n" + "\n".join(lines)
    settings = _request_image_settings(pid, {}, operation="agent_generate")
    agent.record_user_message(pid, text, image_settings=settings)
    agent.start_agent(pid, store.get_project(pid)["active_page_id"], image_settings=settings)
    return jsonify({"ok": True}), 202


@api.post("/projects/<pid>/sample")
def accept_sample(pid):
    b = body()
    msg = store.get_message(b.get("message_id"))
    if not msg:
        return err("卡片不存在", 404)
    store.update_message(msg["id"], {**msg["content"], "status": "accepted"})
    assumptions = "；".join(msg["content"].get("assumptions", []))
    settings = _request_image_settings(pid, {}, operation="agent_generate")
    agent.record_user_message(pid, f"按这些假设先出一版示例：{assumptions}", image_settings=settings)
    agent.start_agent(pid, store.get_project(pid)["active_page_id"], image_settings=settings)
    return jsonify({"ok": True}), 202


@api.post("/projects/<pid>/stop")
def stop(pid):
    agent.stop_agent(pid)
    return jsonify({"ok": True})


@api.get("/agent/status/<pid>")
def agent_status(pid):
    return jsonify({"running": agent.is_running(pid)})


# ---------- SSE ----------

@api.get("/projects/<pid>/events")
def events(pid):
    def stream():
        q = bus.subscribe(pid)
        try:
            yield "retry: 3000\n\n"
            while True:
                try:
                    event, data = q.get(timeout=25)
                    yield f"event: {event}\ndata: {json.dumps(data, ensure_ascii=False)}\n\n"
                except queue.Empty:
                    yield ": heartbeat\n\n"
        finally:
            bus.unsubscribe(pid, q)

    return Response(stream(), mimetype="text/event-stream", headers={
        "Cache-Control": "no-cache",
        "X-Accel-Buffering": "no",
    })
