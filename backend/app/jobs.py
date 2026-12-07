"""出图和改图任务：ThreadPoolExecutor(max_workers=2)，状态先写库再推送。"""

import base64
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from PIL import Image

from . import db, store
from .events import bus
from .imaging import (
    expand_sides,
    lift_alpha,
    make_expand_canvas,
    composite_erase_result,
    normalize_for_edit,
    open_image,
    save_png,
    to_png_bytes,
)
from .openai_client import ModerationBlocked, OpenAIError
from .progress import estimate_seconds
from .sizes import RATIO_SIZES, placeholder_size, size_for_ratio

executor = ThreadPoolExecutor(max_workers=2, thread_name_prefix="image-job")


def get_client():
    from .openai_client import OpenAIClient

    return OpenAIClient()


def set_job(job_id, status, error=None):
    previous = db.query_one("SELECT * FROM jobs WHERE id=?", (job_id,))
    if not previous:
        return
    ts = db.now()
    started_at = previous["started_at"]
    if status == "running" and not started_at:
        started_at = ts
    db.execute(
        "UPDATE jobs SET status=?, error=?, started_at=?, updated_at=? WHERE id=?",
        (status, error, started_at, ts, job_id),
    )
    job = db.query_one("SELECT * FROM jobs WHERE id=?", (job_id,))
    bus.publish(job["project_id"], "job.updated", store.job_to_dict(job))


def create_job(pid, kind, item_ids, payload, page_id=None, job_id=None):
    first_item = store.get_item(item_ids[0]) if item_ids else None
    page_id = page_id or (first_item["page_id"] if first_item else store.get_project(pid)["active_page_id"])
    if kind == "generate":
        width, height = placeholder_size(payload.get("ratio", "auto"))
    elif payload.get("tool") == "expand":
        width, height = RATIO_SIZES[payload["ratio"]]
    else:
        width, height = first_item["width"], first_item["height"]
    payload = {**payload, "estimated_seconds": estimate_seconds(width, height, payload.get("quality", "auto"), kind)}
    for iid in item_ids:
        item = store.get_item(iid)
        if item:
            store.update_item(iid, publish=False, payload={**db.loads(item["payload"], {}), "estimated_seconds": payload["estimated_seconds"]})
    jid = job_id or db.new_id()
    ts = db.now()
    db.execute(
        "INSERT INTO jobs (id, project_id, page_id, kind, status, item_ids, payload, started_at, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)",
        (jid, pid, page_id, kind, "queued", db.dumps(item_ids), db.dumps(payload), None, ts, ts),
    )
    bus.publish(pid, "job.updated", store.job_to_dict(db.query_one("SELECT * FROM jobs WHERE id=?", (jid,))))
    return jid


def submit_generate(job_id):
    executor.submit(_guard, run_generate, job_id)
    return job_id


def submit_edit(job_id):
    executor.submit(_guard, run_edit, job_id)
    return job_id


def _guard(fn, job_id):
    try:
        fn(job_id)
    except Exception as exc:  # 兜底：任何异常都要让任务和占位框进入失败态
        job = db.query_one("SELECT * FROM jobs WHERE id=?", (job_id,))
        if job:
            _fail_items(job, "任务执行失败，请点击重试")
            set_job(job_id, "failed", "任务执行失败，请点击重试")


def _fail_items(job, message, moderation=False):
    for iid in db.loads(job["item_ids"], []):
        store.update_item(iid, status="failed", error=message, payload={**_item_payload(iid), "moderation": moderation})


def _item_payload(iid):
    it = store.get_item(iid)
    return db.loads(it["payload"], {}) if it else {}


def save_result_asset(pid, b64, source, prompt, params, parent_asset_id=None):
    import io

    from PIL import Image

    raw = base64.b64decode(b64)
    img = Image.open(io.BytesIO(raw))
    img.load()
    aid = db.new_id()
    filename = f"{aid}.png"
    save_png(img, store.assets_dir() / filename)
    asset = store.create_asset(
        pid, filename, img.width, img.height, source,
        prompt=prompt, params=params, parent_asset_id=parent_asset_id,
        name=(prompt or "生成图片").strip().split("\n")[0][:32],
    )
    store.ensure_reference(pid, asset["id"], "generated" if source == "generated" else "edited")
    return asset


def prompt_with_reference_notes(prompt, reference_ids, reference_notes):
    lines = []
    for index, asset_id in enumerate(reference_ids or [], 1):
        note = (reference_notes or {}).get(asset_id, "")
        lines.append(f"参考图 {index}（asset_id={asset_id}）：{note or '作为画面参考'}")
    if not lines:
        return prompt
    return prompt + "\n\n请按以下说明分别使用参考图：\n" + "\n".join(lines)


def run_generate(job_id):
    job = db.query_one("SELECT * FROM jobs WHERE id=?", (job_id,))
    if not job or job["status"] == "failed":
        return
    pid = job["project_id"]
    payload = db.loads(job["payload"], {})
    item_ids = db.loads(job["item_ids"], [])
    set_job(job_id, "running")
    try:
        client = get_client()
        refs = payload.get("reference_asset_ids") or []
        ref_paths = []
        for aid in refs:
            a = store.get_asset(aid)
            if a:
                ref_paths.append(store.asset_path(a))
        model_prompt = prompt_with_reference_notes(payload["prompt"], refs, payload.get("reference_notes"))
        resp = client.generate_images(
            model_prompt,
            size_for_ratio(payload.get("ratio", "auto")),
            payload.get("quality", "auto"),
            len(item_ids),
            reference_paths=ref_paths,
        )
        data = resp.get("data", [])
        actual = {"quality": resp.get("quality"), "size": resp.get("size"), "model": client.image_model}
        for i, iid in enumerate(item_ids):
            if i >= len(data):
                store.delete_item(iid)
                continue
            asset = save_result_asset(pid, data[i]["b64_json"], "generated", payload["prompt"], {
                **{k: payload.get(k) for k in ("ratio", "n")}, **actual,
            })
            store.update_item(
                iid, asset_id=asset["id"], width=asset["width"], height=asset["height"],
                status="ready", error=None, name=_image_name(payload["prompt"], i),
            )
        set_job(job_id, "succeeded")
        reset_ask_count(pid)
    except ModerationBlocked as exc:
        _fail_items(job, exc.user_message, moderation=True)
        set_job(job_id, "failed", "moderation_blocked")
        bus.publish(pid, "toast", {"type": "error", "text": exc.user_message})
    except OpenAIError as exc:
        _fail_items(job, exc.user_message)
        set_job(job_id, "failed", exc.user_message)
        bus.publish(pid, "toast", {"type": "error", "text": exc.user_message})
    except OSError:
        _fail_items(job, "图片保存失败，请检查磁盘空间")
        set_job(job_id, "failed", "磁盘写入失败")
        bus.publish(pid, "toast", {"type": "error", "text": "图片保存失败，请检查磁盘空间"})


QUICK_EDIT_SUFFIX = " Keep everything else exactly the same: layout, text, colors, and all other objects."


def build_edit_request(job, source_asset):
    """按工具构造改图输入。返回 (input_paths, prompt, size, background, output_format, cleanup_paths)。"""
    import tempfile

    payload = db.loads(job["payload"], {})
    tool = payload["tool"]
    src_path = store.asset_path(source_asset)
    img = open_image(src_path)
    img, (w, h) = normalize_for_edit(img)
    cleanup = []

    def write_temp(image):
        f = tempfile.NamedTemporaryFile(suffix=".png", delete=False)
        f.close()
        save_png(image, Path(f.name))
        cleanup.append(f.name)
        return f.name

    if tool == "quick":
        prompt = payload["instruction"] + QUICK_EDIT_SUFFIX
        path = write_temp(img)
        return [path], prompt, f"{w}x{h}", "opaque", None, cleanup

    if tool == "expand":
        from .sizes import RATIO_SIZES

        tw, th = RATIO_SIZES[payload["ratio"]]
        canvas = make_expand_canvas(img, tw, th)
        sides = expand_sides(img, tw, th)
        prompt = (
            f"Fill the empty {sides} areas by continuing the existing scene, extending its background, surfaces and lighting naturally. "
            "Keep the existing content unchanged, at exactly the same position and scale. "
            "Do not add new objects or text. Fill the entire canvas with an opaque background."
        )
        path = write_temp(canvas)
        return [path], prompt, f"{tw}x{th}", "opaque", None, cleanup

    if tool == "remove_bg":
        prompt = (
            "Remove the background and make it transparent. Keep only the main subject of this image. "
            "Do not redraw, move, resize, recolor or restyle the subject: it must stay at exactly the same position and size, pixel for pixel."
        )
        path = write_temp(img)
        return [path], prompt, f"{w}x{h}", "transparent", "png", cleanup

    if tool == "erase":
        mask = open_image(store.masks_dir() / payload["mask_filename"]).convert("RGBA")
        if mask.size != (w, h):
            mask = mask.resize((w, h), Image.Resampling.NEAREST)
        path = write_temp(img)
        mask_path = write_temp(mask)
        prompt = (
            "Remove only the content inside the transparent mask area and naturally reconstruct that region using its surroundings. "
            "Do not add new objects, text or borders. Keep every pixel outside the mask unchanged."
        )
        return [path], prompt, f"{w}x{h}", "opaque", "png", cleanup

    raise ValueError(f"未知改图工具: {tool}")


def run_edit(job_id):
    job = db.query_one("SELECT * FROM jobs WHERE id=?", (job_id,))
    if not job or job["status"] == "failed":
        return
    pid = job["project_id"]
    payload = db.loads(job["payload"], {})
    item_ids = db.loads(job["item_ids"], [])
    set_job(job_id, "running")
    cleanup = []
    persistent_mask = store.masks_dir() / payload["mask_filename"] if payload.get("tool") == "erase" else None
    succeeded = False
    try:
        source_item = store.get_item(payload["source_item_id"])
        source_asset = store.get_asset(source_item["asset_id"])
        if source_item["page_id"] != job["page_id"]:
            raise OpenAIError("原图与任务页面不一致，请重新选择图片")
        paths, prompt, size, background, fmt, cleanup = build_edit_request(job, source_asset)
        edit_refs = payload.get("reference_asset_ids") or []
        for aid in edit_refs:
            a = store.get_asset(aid)
            if a:
                paths.append(store.asset_path(a))
        prompt = prompt_with_reference_notes(prompt, edit_refs, payload.get("reference_notes"))
        client = get_client()
        mask_path = cleanup[1] if payload["tool"] == "erase" else None
        resp = client.edit_images(
            prompt, paths, size, payload.get("quality") or "auto", 1,
            background=background, output_format=fmt, mask_path=mask_path,
        )
        data = resp.get("data", [])
        if not data:
            raise OpenAIError("图像接口没有返回结果，请点击重试")
        if payload["tool"] == "remove_bg":
            import io

            img = Image.open(io.BytesIO(base64.b64decode(data[0]["b64_json"])))
            img.load()
            b64 = base64.b64encode(to_png_bytes(lift_alpha(img))).decode()
        elif payload["tool"] == "erase":
            import io

            result = Image.open(io.BytesIO(base64.b64decode(data[0]["b64_json"])))
            result.load()
            merged = composite_erase_result(result, open_image(cleanup[0]), open_image(cleanup[1]))
            b64 = base64.b64encode(to_png_bytes(merged)).decode()
        else:
            b64 = data[0]["b64_json"]
        asset = save_result_asset(pid, b64, "edited", payload.get("instruction") or payload["tool"], {
            "tool": payload["tool"], "quality": resp.get("quality"), "size": resp.get("size"), "model": client.image_model,
        }, parent_asset_id=source_asset["id"])
        store.update_item(
            item_ids[0], asset_id=asset["id"], width=asset["width"], height=asset["height"],
            status="ready", error=None, name=f"{source_item['name'] or '图片'} · {TOOL_NAMES.get(payload['tool'], '改图')}",
        )
        set_job(job_id, "succeeded")
        succeeded = True
        reset_ask_count(pid)
    except ModerationBlocked as exc:
        _fail_items(job, exc.user_message, moderation=True)
        set_job(job_id, "failed", "moderation_blocked")
        bus.publish(pid, "toast", {"type": "error", "text": exc.user_message})
    except OpenAIError as exc:
        _fail_items(job, exc.user_message)
        set_job(job_id, "failed", exc.user_message)
        bus.publish(pid, "toast", {"type": "error", "text": exc.user_message})
    except OSError:
        _fail_items(job, "图片保存失败，请检查磁盘空间")
        set_job(job_id, "failed", "磁盘写入失败")
        bus.publish(pid, "toast", {"type": "error", "text": "图片保存失败，请检查磁盘空间"})
    finally:
        import os

        for p in cleanup:
            try:
                os.unlink(p)
            except OSError:
                pass
        if succeeded and persistent_mask:
            persistent_mask.unlink(missing_ok=True)


TOOL_NAMES = {"quick": "快捷编辑", "expand": "扩图", "remove_bg": "去背景", "erase": "智能消除"}


def reset_ask_count(pid):
    db.execute("UPDATE projects SET ask_count=0 WHERE id=?", (pid,))


def _image_name(prompt, index):
    name = prompt.strip().split("\n")[0][:16] or "生成图片"
    return name if index == 0 else f"{name} {index + 1}"
