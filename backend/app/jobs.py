"""出图和改图任务：ThreadPoolExecutor(max_workers=2)，状态先写库再推送。"""

import base64
import logging
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from PIL import Image, ImageOps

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
from .image_models import get_default_model, get_model, normalize_image_settings, placeholder_dimensions, validate_size
from .image_pricing import estimate_image_cost, public_usage
from .usage import calculate_cost, record_event
from .openai_client import ModerationBlocked, OpenAIError
from .progress import estimate_seconds
from .sizes import fit_size, size_for_ratio

executor = ThreadPoolExecutor(max_workers=2, thread_name_prefix="image-job")
logger = logging.getLogger(__name__)


def _log_openai_failure(job, exc):
    payload = db.loads(job["payload"], {})
    logger.warning(
        "图像任务失败，job_id=%s，kind=%s，model=%s，tool=%s，error_kind=%s，http_status=%s，error_code=%s",
        job["id"], job["kind"], payload.get("model"), payload.get("tool") or "generate",
        exc.kind, exc.status, exc.code,
    )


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
    size = payload.get("size")
    if not size:
        if kind == "generate" or payload.get("tool") == "expand":
            size = size_for_ratio(payload.get("ratio", "auto"))
        else:
            size = f"{round(first_item['width'])}x{round(first_item['height'])}"
    width, height = placeholder_dimensions(size)
    if "cost_estimate" not in payload:
        try:
            cost_estimate = estimate_image_cost(
                payload.get("model") or get_default_model(),
                payload.get("quality") or "auto",
                size,
                payload.get("complexity"),
                payload.get("n") or 1,
                operation=payload.get("tool") or "generate",
            )
            payload = {**payload, "cost_estimate": cost_estimate}
        except ValueError:
            pass
    payload = {
        **payload,
        "estimated_seconds": estimate_seconds(
            width, height, payload.get("quality", "auto"), kind,
            model=payload.get("model"), complexity=payload.get("complexity"),
        ),
    }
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
        logger.error("图像任务未捕获异常，job_id=%s，异常类型=%s", job_id, type(exc).__name__)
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
        client.image_model = payload.get("model") or get_default_model()
        refs = payload.get("reference_asset_ids") or []
        ref_paths = []
        for aid in refs:
            a = store.get_asset(aid)
            if a:
                ref_paths.append(store.asset_path(a))
        model_prompt = prompt_with_reference_notes(payload["prompt"], refs, payload.get("reference_notes"))
        requested_size = payload.get("size") or size_for_ratio(payload.get("ratio", "auto"))
        resp = client.generate_images(
            model_prompt,
            requested_size,
            payload.get("quality", "auto"),
            len(item_ids),
            reference_paths=ref_paths,
            complexity=payload.get("complexity"),
        )
        data = resp.get("data", [])
        usage = public_usage(resp.get("usage"))
        actual_cost = calculate_cost(usage)
        record_event(
            pid, page_id=job["page_id"], job_id=job_id, operation="generate", model=client.image_model,
            provider_request_id=resp.get("id"), usage=usage,
        )
        for i, iid in enumerate(item_ids):
            if i >= len(data):
                store.delete_item(iid)
                continue
            params = {
                "model": client.image_model,
                "requested_size": requested_size,
                "requested_quality": payload.get("quality", "auto"),
                "size": resp.get("size") or requested_size,
                "quality": resp.get("quality") or payload.get("quality", "auto"),
                "ratio": payload.get("ratio"),
                "n": payload.get("n") or len(item_ids),
                "model_prompt": model_prompt,
                "reference_asset_ids": refs,
            }
            if payload.get("complexity") is not None:
                params["complexity"] = payload["complexity"]
            if payload.get("cost_estimate"):
                params["cost_estimate"] = payload["cost_estimate"]
            if usage:
                params["usage"] = usage
            params["actual_cost"] = {**actual_cost, "task_item_count": len(item_ids)}
            asset = save_result_asset(pid, data[i]["b64_json"], "generated", payload["prompt"], params)
            store.update_item(
                iid, asset_id=asset["id"], width=asset["width"], height=asset["height"],
                status="ready", error=None, name=_image_name(payload["prompt"], i),
            )
        set_job(job_id, "succeeded")
        reset_ask_count(pid)
    except ModerationBlocked as exc:
        logger.info("图像任务被内容政策拒绝，job_id=%s，kind=%s", job_id, job["kind"])
        _fail_items(job, exc.user_message, moderation=True)
        set_job(job_id, "failed", "moderation_blocked")
        bus.publish(pid, "toast", {"type": "error", "text": exc.user_message})
    except OpenAIError as exc:
        _log_openai_failure(job, exc)
        _fail_items(job, exc.user_message)
        set_job(job_id, "failed", exc.user_message)
        bus.publish(pid, "toast", {"type": "error", "text": exc.user_message})
    except OSError:
        logger.error("图像任务图片保存失败，job_id=%s，kind=%s", job_id, job["kind"])
        _fail_items(job, "图片保存失败，请检查磁盘空间")
        set_job(job_id, "failed", "磁盘写入失败")
        bus.publish(pid, "toast", {"type": "error", "text": "图片保存失败，请检查磁盘空间"})


QUICK_EDIT_SUFFIX = " Keep everything else exactly the same: layout, text, colors, and all other objects."
ENHANCE_MODEL_PROMPT = (
    "Upscale this image to the requested resolution. Keep the composition, every object, all text, all colors, "
    "and their positions and proportions unchanged. Preserve facial identity, the focal plane and depth of field: "
    "out-of-focus areas must remain out of focus. Do not add, remove, replace or redesign objects or text. "
    "Only render cleaner edges and plausible finer detail where supported by the source image."
)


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

    requested_size = payload.get("size") or f"{w}x{h}"
    if tool in ("region_edit", "markup_edit"):
        requested_size = f"{w}x{h}"

    if tool == "quick":
        prompt = payload["instruction"] + QUICK_EDIT_SUFFIX
        path = write_temp(img)
        return [path], prompt, requested_size, "opaque", None, cleanup

    if tool == "expand":
        normalized = validate_size(payload.get("model") or get_default_model(), requested_size)
        tw, th = normalized["width"], normalized["height"]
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
        return [path], prompt, requested_size, "transparent", "png", cleanup

    if tool == "enhance_model":
        validate_size(payload.get("model") or get_default_model(), requested_size)
        background = "transparent" if "A" in img.getbands() else "opaque"
        path = write_temp(img)
        return [path], ENHANCE_MODEL_PROMPT, requested_size, background, "png", cleanup

    if tool in ("erase", "region_edit"):
        mask = open_image(store.masks_dir() / payload["mask_filename"]).convert("RGBA")
        if mask.size != (w, h):
            mask = mask.resize((w, h), Image.Resampling.NEAREST)
        path = write_temp(img)
        write_temp(mask)
        if tool == "erase":
            prompt = (
                "Remove only the content inside the transparent mask area and naturally reconstruct that region using its surroundings. "
                "Do not add new objects, text or borders. Keep every pixel outside the mask unchanged."
            )
        else:
            prompt = (
                f"Edit only the content inside the transparent mask area according to this instruction: {payload['instruction']}. "
                "Reconstruct or modify that region naturally to match the surrounding scene. "
                "When the instruction asks to delete or remove text or an object, completely remove all text, strokes, shadows, "
                "remnants and fragments inside the transparent mask area, then naturally fill the entire masked area with the surrounding background. "
                "Do not create replacement text, retype or rearrange text, or move, redraw or otherwise change any other content. "
                "Do not expand the mask. Keep every pixel outside the mask unchanged. Do not add annotations or borders."
            )
        return [path], prompt, requested_size, "opaque", "png", cleanup

    if tool == "markup_edit":
        annotation = store.get_annotation(payload["annotation_id"])
        if not annotation:
            raise ValueError("图片标注不存在，请重新添加")
        path = write_temp(img)
        markup = open_image(store.annotation_path(annotation)).convert("RGBA")
        if markup.size != (w, h):
            markup = markup.resize((w, h), Image.Resampling.NEAREST)
        write_temp(markup)
        numbered = "\n".join(f"{comment['number']}. {comment['instruction']}" for comment in annotation["comments"])
        prompt = (
            "Apply the numbered edits to the corresponding marked objects in the first image.\n"
            "The separate transparent markup layer only indicates locations and numbers; it is not part of the desired output.\n"
            f"{numbered}\n"
            "Preserve unrelated objects, composition, colors and text. Remove all circles, numbers and annotation marks from the finished image."
        )
        return [path], prompt, requested_size, "opaque", "png", cleanup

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
    persistent_mask = store.masks_dir() / payload["mask_filename"] if payload.get("tool") in ("erase", "region_edit") else None
    succeeded = False
    try:
        source_item = store.get_item(payload["source_item_id"])
        source_asset = store.get_asset(source_item["asset_id"])
        if source_item["page_id"] != job["page_id"] or source_item["project_id"] != pid:
            raise OpenAIError("原图与任务页面不一致，请重新选择图片")
        if payload["tool"] == "markup_edit":
            annotation = store.get_annotation(payload.get("annotation_id", ""))
            if not annotation or annotation["project_id"] != pid or annotation["page_id"] != job["page_id"] or annotation["source_item_id"] != source_item["id"]:
                raise OpenAIError("图片标注与原图或页面不匹配，请重新添加")
        paths, prompt, size, background, fmt, cleanup = build_edit_request(job, source_asset)
        edit_refs = [] if payload["tool"] in ("enhance_model", "markup_edit") else payload.get("reference_asset_ids") or []
        for aid in edit_refs:
            a = store.get_asset(aid)
            if a:
                paths.append(store.asset_path(a))
        prompt = prompt_with_reference_notes(prompt, edit_refs, payload.get("reference_notes"))
        client = get_client()
        client.image_model = payload.get("model") or get_default_model()
        mask_path = cleanup[1] if payload["tool"] in ("erase", "region_edit") else None
        markup_path = cleanup[1] if payload["tool"] == "markup_edit" else None
        edit_options = {
            "background": background, "output_format": fmt, "mask_path": mask_path,
            "complexity": payload.get("complexity"),
        }
        if markup_path:
            edit_options["markup_path"] = markup_path
        resp = client.edit_images(
            prompt, paths, size, payload.get("quality") or "auto", 1, **edit_options,
        )
        data = resp.get("data", [])
        usage = public_usage(resp.get("usage"))
        actual_cost = calculate_cost(usage)
        record_event(
            pid, page_id=job["page_id"], job_id=job_id, operation=payload["tool"], model=client.image_model,
            provider_request_id=resp.get("id"), usage=usage,
        )
        if not data:
            raise OpenAIError("图像接口没有返回结果，请点击重试")
        if payload["tool"] == "remove_bg":
            import io

            img = Image.open(io.BytesIO(base64.b64decode(data[0]["b64_json"])))
            img.load()
            b64 = base64.b64encode(to_png_bytes(lift_alpha(img))).decode()
        elif payload["tool"] in ("erase", "region_edit"):
            import io

            result = Image.open(io.BytesIO(base64.b64decode(data[0]["b64_json"])))
            result.load()
            if payload["tool"] == "region_edit":
                original = ImageOps.exif_transpose(open_image(store.asset_path(source_asset)))
                mask = open_image(persistent_mask)
            else:
                original = open_image(cleanup[0])
                mask = open_image(cleanup[1])
            merged = composite_erase_result(result, original, mask)
            b64 = base64.b64encode(to_png_bytes(merged)).decode()
        elif payload["tool"] == "markup_edit":
            import io

            result = Image.open(io.BytesIO(base64.b64decode(data[0]["b64_json"])))
            result.load()
            original_size = ImageOps.exif_transpose(open_image(store.asset_path(source_asset))).size
            if result.size != original_size:
                result = result.resize(original_size, Image.Resampling.LANCZOS)
            b64 = base64.b64encode(to_png_bytes(result)).decode()
        else:
            b64 = data[0]["b64_json"]
        params = {
            "tool": payload["tool"],
            "model": client.image_model,
            "requested_size": size if payload["tool"] in ("region_edit", "markup_edit") else payload.get("size") or size,
            "requested_quality": payload.get("quality") or "auto",
            "quality": resp.get("quality") or payload.get("quality") or "auto",
            "size": resp.get("size") or size,
            "ratio": payload.get("ratio"),
            "n": 1,
            "model_prompt": prompt,
            "reference_asset_ids": [source_asset["id"], *edit_refs],
        }
        if payload.get("complexity") is not None:
            params["complexity"] = payload["complexity"]
        if payload.get("cost_estimate"):
            params["cost_estimate"] = payload["cost_estimate"]
        if usage:
            params["usage"] = usage
        params["actual_cost"] = {**actual_cost, "task_item_count": 1}
        if payload["tool"] == "markup_edit":
            params["annotation_id"] = payload["annotation_id"]
            params["markup_guided"] = True
        asset = save_result_asset(
            pid, b64, "edited", payload.get("instruction") or prompt, params,
            parent_asset_id=source_asset["id"],
        )
        store.update_item(
            item_ids[0], asset_id=asset["id"], width=asset["width"], height=asset["height"],
            status="ready", error=None, name=f"{source_item['name'] or '图片'} · {TOOL_NAMES.get(payload['tool'], '改图')}",
        )
        set_job(job_id, "succeeded")
        succeeded = True
        reset_ask_count(pid)
    except ModerationBlocked as exc:
        logger.info("图像任务被内容政策拒绝，job_id=%s，kind=%s", job_id, job["kind"])
        _fail_items(job, exc.user_message, moderation=True)
        set_job(job_id, "failed", "moderation_blocked")
        bus.publish(pid, "toast", {"type": "error", "text": exc.user_message})
    except OpenAIError as exc:
        _log_openai_failure(job, exc)
        _fail_items(job, exc.user_message)
        set_job(job_id, "failed", exc.user_message)
        bus.publish(pid, "toast", {"type": "error", "text": exc.user_message})
    except OSError:
        logger.error("图像任务图片保存失败，job_id=%s，kind=%s", job_id, job["kind"])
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


def create_markup_edit_job(annotation, image_settings, origin="direct"):
    from .placement import find_positions

    source_item = store.get_item(annotation["source_item_id"])
    if not source_item or source_item["project_id"] != annotation["project_id"] or source_item["page_id"] != annotation["page_id"]:
        raise ValueError("标注原图不存在或页面不匹配")
    if source_item["status"] != "ready" or not source_item["asset_id"] or source_item["locked"] or source_item["hidden"]:
        raise ValueError("原图尚未就绪、已锁定或已隐藏")
    source_asset = store.get_asset(source_item["asset_id"])
    if not source_asset or source_asset["project_id"] != annotation["project_id"]:
        raise ValueError("标注原图资产不存在")
    values = dict(image_settings)
    model = values.get("model") or get_default_model()
    if not get_model(model)["supports_markup"]:
        raise ValueError("GPT Image 2 不支持圈选评论，请改用涂抹选区或切换 GPT Image 2.5／2.6")
    with Image.open(store.asset_path(source_asset)) as original:
        original_size = ImageOps.exif_transpose(original).size
    size = "{}x{}".format(*fit_size(*original_size))
    settings = normalize_image_settings(model, {**values, "size": size}, operation="markup_edit")
    w, h = original_size
    instruction = "\n".join(f"{comment['number']}. {comment['instruction']}" for comment in annotation["comments"])
    cost_estimate = estimate_image_cost(model, settings["quality"], settings["size"], settings["complexity"], 1, operation="markup_edit")
    payload = {
        "tool": "markup_edit", "annotation_id": annotation["id"], "instruction": instruction,
        "source_item_id": source_item["id"], **settings, "n": 1, "origin": origin,
        "blur_asset_id": source_item["asset_id"], "reference_asset_ids": [], "reference_notes": {},
        "cost_estimate": cost_estimate,
    }
    x, y = find_positions(store.item_rects(annotation["project_id"], annotation["page_id"]), [(w, h)], near=source_item)[0]
    item = store.create_item(
        annotation["project_id"], x, y, w, h, status="generating", name=f"{source_item['name']} · 圈选修改",
        payload=payload, page_id=annotation["page_id"],
    )
    job_id = None
    try:
        job_id = create_job(annotation["project_id"], "edit", [item["id"]], payload, page_id=annotation["page_id"])
        submit_edit(job_id)
    except Exception:
        if job_id:
            db.execute("DELETE FROM jobs WHERE id=?", (job_id,))
        store.delete_item(item["id"])
        raise
    return item, job_id


TOOL_NAMES = {
    "quick": "快捷编辑", "expand": "扩图", "remove_bg": "去背景", "erase": "智能消除",
    "region_edit": "选区修改", "markup_edit": "圈选修改", "enhance_model": "模型高清",
}


def reset_ask_count(pid):
    db.execute("UPDATE projects SET ask_count=0 WHERE id=?", (pid,))


def _image_name(prompt, index):
    name = prompt.strip().split("\n")[0][:16] or "生成图片"
    return name if index == 0 else f"{name} {index + 1}"
