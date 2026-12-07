import io
import ipaddress
import json
import queue
import socket
from urllib.parse import urljoin, urlsplit

import httpx
from flask import Blueprint, Response, current_app, jsonify, request, send_file
from PIL import Image

from . import agent, db, store
from .imaging import crop, flip, open_image, rotate90, save_png
from .jobs import create_job, submit_edit, submit_generate
from .placement import find_positions
from .sizes import MAX_COUNT, QUALITIES, RATIO_SIZES, placeholder_size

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


@api.get("/health")
def health():
    return jsonify({"ok": True})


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
    for f in files[:10]:
        try:
            item = _save_upload(pid, page["id"], f.read(), (f.filename or "上传图片")[:32])
            items.append(store.item_to_dict(item))
        except ValueError as exc:
            return err(str(exc))
        except OSError:
            return err("图片保存失败，请检查磁盘空间", 500)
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
    if store.get_item(b.get("id", "")):
        return jsonify(store.item_to_dict(store.get_item(b["id"])))
    item = store.create_item(
        pid, b.get("x", 0), b.get("y", 0), b.get("width", 100), b.get("height", 100),
        asset_id=b.get("asset_id"), name=b.get("name", ""), status=b.get("status", "ready"),
        payload=b.get("payload"), z=b.get("z"), item_id=b.get("id"), page_id=b.get("page_id"),
    )
    return jsonify(store.item_to_dict(item)), 201


@api.patch("/items/<iid>")
def update_item(iid):
    it = store.get_item(iid)
    if not it:
        return err("元素不存在", 404)
    fields = {k: body()[k] for k in ("x", "y", "width", "height", "z", "name") if k in body()}
    return jsonify(store.item_to_dict(store.update_item(iid, **fields)))


@api.delete("/items/<iid>")
def delete_item(iid):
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
    ratio = b.get("ratio", "auto")
    if ratio != "auto" and ratio not in RATIO_SIZES:
        return err("不支持的比例")
    quality = b.get("quality", "auto")
    if quality not in QUALITIES:
        return err("不支持的质量")
    try:
        n = int(b.get("n", 1) or 1)
    except (TypeError, ValueError):
        return err("生成数量无效")
    if not 1 <= n <= MAX_COUNT:
        return err(f"一次最多出 {MAX_COUNT} 张")
    refs = _valid_refs(pid, b.get("reference_asset_ids", []))
    reference_notes = store.reference_notes(pid, refs)
    w, h = placeholder_size(ratio)
    near = None
    if "x" in b and "y" in b:
        near = {"x": b["x"] - w - 40, "y": b["y"], "width": w, "height": h}
    positions = find_positions(store.item_rects(pid, page["id"]), [(w, h)] * n, near=near)
    item_ids = []
    for x, y in positions:
        it = store.create_item(pid, x, y, w, h, status="generating", name=prompt[:16], page_id=page["id"], payload={
            "prompt": prompt, "ratio": ratio, "quality": quality, "n": n,
            "reference_asset_ids": refs, "reference_notes": reference_notes, "origin": "direct",
        })
        item_ids.append(it["id"])
    job_id = create_job(pid, "generate", item_ids, {
        "prompt": prompt, "ratio": ratio, "quality": quality, "n": n,
        "reference_asset_ids": refs, "reference_notes": reference_notes,
    }, page_id=page["id"])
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
    job_id = create_job(job["project_id"], job["kind"], item_ids, db.loads(job["payload"], {}), page_id=job["page_id"])
    if job["kind"] == "generate":
        submit_generate(job_id)
    else:
        submit_edit(job_id)
    return jsonify({"job_id": job_id}), 202


# ---------- 改图 ----------

@api.post("/items/<iid>/edit")
def edit_item(iid):
    src = store.get_item(iid)
    if not src or not src["asset_id"]:
        return err("元素不存在", 404)
    b = body()
    tool = b.get("tool")
    if tool not in ("quick", "expand", "remove_bg"):
        return err("不支持的改图工具")
    if tool == "quick" and not (b.get("instruction") or "").strip():
        return err("请输入修改说明")
    if tool == "expand" and b.get("ratio") not in RATIO_SIZES:
        return err("请选择新比例")
    quality = b.get("quality", "auto")
    if quality not in QUALITIES:
        return err("不支持的质量")
    if tool == "expand":
        w, h = RATIO_SIZES[b["ratio"]]
    else:
        w, h = src["width"], src["height"]
    refs = _valid_refs(src["project_id"], b.get("reference_asset_ids", []))
    reference_notes = store.reference_notes(src["project_id"], refs)
    x, y = find_positions(store.item_rects(src["project_id"], src["page_id"]), [(w, h)], near=src)[0]
    payload = {
        "tool": tool, "instruction": b.get("instruction", ""), "ratio": b.get("ratio"),
        "source_item_id": iid, "quality": quality, "origin": "direct", "blur_asset_id": src["asset_id"],
        "reference_asset_ids": refs, "reference_notes": reference_notes,
    }
    item = store.create_item(src["project_id"], x, y, w, h, status="generating", name=f"{src['name']} · 改图", payload=payload, page_id=src["page_id"])
    job_id = create_job(src["project_id"], "edit", [item["id"]], payload, page_id=src["page_id"])
    submit_edit(job_id)
    return jsonify({"job_id": job_id, "item_id": item["id"]}), 202


@api.post("/items/<iid>/transform")
def transform_item(iid):
    src = store.get_item(iid)
    if not src or not src["asset_id"]:
        return err("元素不存在", 404)
    b = body()
    op = b.get("op")
    asset = store.get_asset(src["asset_id"])
    img = open_image(store.asset_path(asset))
    if op == "crop":
        img = crop(img, int(b.get("x", 0)), int(b.get("y", 0)), int(b.get("w", img.width)), int(b.get("h", img.height)))
        label = "裁剪"
    elif op in ("flip_h", "flip_v"):
        img = flip(img, op == "flip_h")
        label = "水平翻转" if op == "flip_h" else "垂直翻转"
    elif op in ("rotate_cw", "rotate_ccw"):
        img = rotate90(img, op == "rotate_cw")
        label = "旋转"
    else:
        return err("不支持的操作")
    aid = db.new_id()
    save_png(img, store.assets_dir() / f"{aid}.png")
    new_asset = store.create_asset(
        src["project_id"], f"{aid}.png", img.width, img.height, "edited",
        params={"op": op}, parent_asset_id=asset["id"], name=f"{src['name']} · {label}",
    )
    store.ensure_reference(src["project_id"], new_asset["id"], "edited")
    x, y = find_positions(store.item_rects(src["project_id"], src["page_id"]), [(img.width, img.height)], near=src)[0]
    item = store.create_item(
        src["project_id"], x, y, img.width, img.height,
        asset_id=new_asset["id"], name=f"{src['name']} · {label}", page_id=src["page_id"],
    )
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
    if not text and not refs:
        return err("消息不能为空")
    agent.record_user_message(pid, text, refs)
    agent.start_agent(pid, page["id"])
    return jsonify({"ok": True}), 202


@api.post("/projects/<pid>/retry")
def retry_agent(pid):
    page = _page(pid, body().get("page_id"))
    if not page:
        return err("页面不存在", 404)
    previous = db.query_one("SELECT id FROM messages WHERE project_id=? AND role='user' ORDER BY seq DESC LIMIT 1", (pid,))
    if not previous:
        return err("没有可以重试的对话", 409)
    if not agent.start_agent(pid, page["id"]):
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
    agent.record_user_message(pid, text)
    agent.start_agent(pid, store.get_project(pid)["active_page_id"])
    return jsonify({"ok": True}), 202


@api.post("/projects/<pid>/sample")
def accept_sample(pid):
    b = body()
    msg = store.get_message(b.get("message_id"))
    if not msg:
        return err("卡片不存在", 404)
    store.update_message(msg["id"], {**msg["content"], "status": "accepted"})
    assumptions = "；".join(msg["content"].get("assumptions", []))
    agent.record_user_message(pid, f"按这些假设先出一版示例：{assumptions}")
    agent.start_agent(pid, store.get_project(pid)["active_page_id"])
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
    from .events import bus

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
