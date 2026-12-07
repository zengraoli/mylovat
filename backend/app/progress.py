"""按尺寸和质量估算批次耗时；图像接口不提供真实生成进度。"""

from datetime import datetime, timezone

from .image_models import IMAGE_MODELS

GENERATE_BASE = {"low": 17, "medium": 22, "high": 31, "auto": 31}
EDIT_BASE = {"low": 18, "medium": 23, "high": 32, "auto": 23}
GENERATE_BASE_BY_MODEL = {model: GENERATE_BASE for model in IMAGE_MODELS}
EDIT_BASE_BY_MODEL = {model: EDIT_BASE for model in IMAGE_MODELS}
BASE_PIXELS = 1024 * 1024
OVERTIME_GRACE_SECONDS = 15


def estimate_seconds(width, height, quality="auto", kind="generate", model=None, complexity=None):
    if isinstance(width, bool) or isinstance(height, bool):
        raise ValueError("图片尺寸无效")
    try:
        width, height = int(width), int(height)
    except (TypeError, ValueError) as exc:
        raise ValueError("图片尺寸无效") from exc
    if width <= 0 or height <= 0:
        raise ValueError("图片尺寸无效")
    if kind not in ("generate", "edit"):
        raise ValueError("不支持的任务类型")
    model_bases = GENERATE_BASE_BY_MODEL if kind == "generate" else EDIT_BASE_BY_MODEL
    bases = model_bases.get(model, GENERATE_BASE if kind == "generate" else EDIT_BASE)
    base = bases.get(quality, bases["auto"])
    if quality == "xhigh":
        base *= 1.5
    elif quality == "max":
        base *= 2
    factor = max(1.0, (width * height) / BASE_PIXELS) ** 0.2
    return max(1, round(base * factor))


def parse_time(value):
    if not value:
        return None
    try:
        parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
        return parsed.replace(tzinfo=timezone.utc) if parsed.tzinfo is None else parsed
    except (TypeError, ValueError):
        return None


def progress_at(job, now=None, fallback_started_at=None):
    status = job.get("status")
    if status == "succeeded":
        return {"progress": 100, "overtime": False, "elapsed": 0}
    if status == "queued":
        return {"progress": 0, "overtime": False, "elapsed": 0}
    started = parse_time(job.get("started_at")) or parse_time(fallback_started_at)
    if not started:
        return {"progress": 0, "overtime": False, "elapsed": 0}
    now = now or datetime.now(timezone.utc)
    if now.tzinfo is None:
        now = now.replace(tzinfo=timezone.utc)
    elapsed = max(0, (now - started).total_seconds())
    estimated = job.get("estimated_seconds") or 1
    return {
        "progress": min(99, int(100 * elapsed / estimated)),
        "overtime": elapsed >= estimated + OVERTIME_GRACE_SECONDS,
        "elapsed": elapsed,
    }
