import io
import json
import queue

import httpx
from flask import Blueprint, Response, current_app, jsonify, request, send_file
from PIL import Image

from . import agent, db, store
from .imaging import crop, flip, open_image, rotate90, save_png
from .jobs import create_job, submit_edit, submit_generate
from .openai_client import OpenAIError
from .placement import find_positions
from .sizes import MAX_COUNT, QUALITIES, RATIO_SIZES, placeholder_size, size_for_ratio

api = Blueprint("api", __name__)


def err(message, status=400):
    return jsonify({"error": message}), status


def body():
    return request.get_json(silent=True) or {}


@api.get("/health")
def health():
    return jsonify({"ok": True})


# ---------- 项目 ----------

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
        "items": store.list_items(pid),
        "messages": store.list_messages(pid),
        "agent_running": agent.is_running(pid),
    })


# ---------- 图片上传 ----------

def _save_upload(pid, data: bytes, display_name="上传图片"):
    if len(data) > current_app.config["MAX_UPLOAD_BYTES"]:
        raise ValueError("图片太大，单张不超过 30MB")
    try:
        img = Image.open(io.BytesIO(data))
        img.load()
    except Exception:
        raise ValueError("无法识别这张图片，请换一张")
    aid = db.new_id()
    filename = f"{aid}.png"
    save_png(img, store.assets_dir() / filename)
    asset = store.create_asset(pid, filename, img.width, img.height, "uploaded")
    x, y = find_positions(store.item_rects(pid), [(img.width, img.height)])[0]
    item = store.create_item(pid, x, y, img.width, img.height, asset_id=asset["id"], name=display_name)
    return item


@api.post("/projects/<pid>/upload")
def upload(pid):
    if not store.get_project(pid):
        return err("项目不存在", 404)
    files = request.files.getlist("file")
    if not files:
        return err("没有收到文件")
    items = []
    for f in files[:10]:
        try:
            item = _save_upload(pid, f.read(), (f.filename or "上传图片")[:32])
            items.append(store.item_to_dict(item))
        except ValueError as exc:
            return err(str(exc))
        except OSError:
            return err("图片保存失败，请检查磁盘空间", 500)
    return jsonify({"items": items}), 201


@api.post("/projects/<pid>/upload_url")
def upload_url(pid):
    if not store.get_project(pid):
        return err("项目不存在", 404)
    url = (body().get("url") or "").strip()
    if not url.startswith(("http://", "https://")):
        return err("只接受 http 和 https 的图片地址")
    try:
        with httpx.Client(trust_env=False, timeout=30, follow_redirects=True) as client:
            with client.stream("GET", url) as resp:
                if resp.status_code != 200:
                    return err(f"图片下载失败（HTTP {resp.status_code}）")
                chunks = []
                total = 0
                limit = current_app.config["MAX_REFERENCE_BYTES"]
                for chunk in resp.iter_bytes():
                    total += len(chunk)
                    if total > limit:
                        return err("图片太大，下载已取消")
                    chunks.append(chunk)
    except httpx.HTTPError:
        return err("图片下载失败，请检查链接是否可访问")
    try:
        item = _save_upload(pid, b"".join(chunks), "链接图片")
    except ValueError as exc:
        return err(str(exc))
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


# ---------- 画布元素 ----------

@api.post("/projects/<pid>/items")
def restore_item(pid):
    """撤销删除 / 重做新建时按原 id 恢复元素。"""
    if not store.get_project(pid):
        return err("项目不存在", 404)
    b = body()
    if store.get_item(b.get("id", "")):
        return jsonify(store.item_to_dict(store.get_item(b["id"])))
    item = store.create_item(
        pid, b.get("x", 0), b.get("y", 0), b.get("width", 100), b.get("height", 100),
        asset_id=b.get("asset_id"), name=b.get("name", ""), status=b.get("status", "ready"),
        payload=b.get("payload"), z=b.get("z"), item_id=b.get("id"),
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
    rects = store.item_rects(it["project_id"])
    x, y = find_positions(rects, [(it["width"], it["height"])], near=it)[0]
    new = store.create_item(
        it["project_id"], x, y, it["width"], it["height"],
        asset_id=it["asset_id"], name=it["name"], payload=db.loads(it["payload"], {}),
    )
    return jsonify(store.item_to_dict(new)), 201


# ---------- 直接出图 ----------

@api.post("/projects/<pid>/generate")
def generate(pid):
    if not store.get_project(pid):
        return err("项目不存在", 404)
    b = body()
    prompt = (b.get("prompt") or "").strip()
    if not prompt:
        return err("提示词不能为空")
    ratio = b.get("ratio", "auto")
    if ratio != "auto" and ratio not in RATIO_SIZES:
        return err("不支持的比例")
    quality = b.get("quality", "auto")
    if quality not in QUALITIES:
        return err("不支持的质量")
    n = int(b.get("n", 1) or 1)
    if not 1 <= n <= MAX_COUNT:
        return err(f"一次最多出 {MAX_COUNT} 张")
    refs = [a for a in b.get("reference_asset_ids", []) if store.get_asset(a)]
    w, h = placeholder_size(ratio)
    near = None
    if "x" in b and "y" in b:
        near = {"x": b["x"] - w - 40, "y": b["y"], "width": w, "height": h}
    positions = find_positions(store.item_rects(pid), [(w, h)] * n, near=near)
    item_ids = []
    for x, y in positions:
        it = store.create_item(pid, x, y, w, h, status="generating", name=prompt[:16], payload={
            "prompt": prompt, "ratio": ratio, "quality": quality, "reference_asset_ids": refs, "origin": "direct",
        })
        item_ids.append(it["id"])
    job_id = create_job(pid, "generate", item_ids, {"prompt": prompt, "ratio": ratio, "quality": quality, "n": n, "reference_asset_ids": refs})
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
    for i in item_ids:
        store.update_item(i, status="generating", error=None)
    job_id = create_job(job["project_id"], job["kind"], item_ids, db.loads(job["payload"], {}))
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
    x, y = find_positions(store.item_rects(src["project_id"]), [(w, h)], near=src)[0]
    payload = {
        "tool": tool, "instruction": b.get("instruction", ""), "ratio": b.get("ratio"),
        "source_item_id": iid, "quality": quality, "origin": "direct", "blur_asset_id": src["asset_id"],
    }
    item = store.create_item(src["project_id"], x, y, w, h, status="generating", name=f"{src['name']} · 改图", payload=payload)
    job_id = create_job(src["project_id"], "edit", [item["id"]], payload)
    submit_edit(job_id)
    return jsonify({"job_id": job_id, "item_id": item["id"]}), 202


@api.post("/items/<iid>/transform")
def transform_item(iid):
    """裁剪、翻转、旋转：Pillow 本地处理，不调模型，结果同样是新图。"""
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
    new_asset = store.create_asset(src["project_id"], f"{aid}.png", img.width, img.height, "edited", params={"op": op}, parent_asset_id=asset["id"])
    x, y = find_positions(store.item_rects(src["project_id"]), [(img.width, img.height)], near=src)[0]
    item = store.create_item(
        src["project_id"], x, y, img.width, img.height,
        asset_id=new_asset["id"], name=f"{src['name']} · {label}",
    )
    return jsonify(store.item_to_dict(item)), 201


# ---------- 对话 / Agent ----------

@api.post("/projects/<pid>/messages")
def send_message(pid):
    if not store.get_project(pid):
        return err("项目不存在", 404)
    text = (body().get("text") or "").strip()
    refs = body().get("ref_asset_ids", [])
    if not text and not refs:
        return err("消息不能为空")
    agent.record_user_message(pid, text, refs)
    agent.start_agent(pid)
    return jsonify({"ok": True}), 202


@api.post("/projects/<pid>/answer")
def answer_questions(pid):
    b = body()
    mid = b.get("message_id")
    msg = store.get_message(mid)
    if not msg:
        return err("提问卡片不存在", 404)
    answers = b.get("answers") or []
    skipped = b.get("skipped", False)
    lines = []
    for q in msg["content"].get("questions", []):
        question = q.get("question", "")
        answer = next((a.get("answer") for a in answers if a.get("question") == question), "")
        lines.append(f"问：{question}\n答：{answer or '你来定'}")
    store.update_message(mid, {**msg["content"], "status": "answered", "answers": answers, "skipped": skipped})
    text = ("我对问题的回答（我选择跳过，由你决定）：" if skipped else "我对问题的回答：") + "\n" + "\n".join(lines)
    agent.record_user_message(pid, text)
    agent.start_agent(pid)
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
    agent.start_agent(pid)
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
