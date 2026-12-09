from decimal import Decimal

from . import db
from .image_pricing import CREDIT_USD, IMAGE_RATES, PRICING_VERSION, TEXT_MODEL_RATES, public_usage


def _result(cost, status):
    if cost is None:
        return {"cost_usd": None, "credits": None, "cost_status": status, "pricing_version": PRICING_VERSION}
    cost = cost.quantize(Decimal("0.000000000001"))
    credits = (cost / CREDIT_USD).quantize(Decimal("0.000000001"))
    return {
        "cost_usd": format(cost, "f"),
        "credits": format(credits, "f"),
        "cost_status": status,
        "pricing_version": PRICING_VERSION,
    }


def _image_cost(usage):
    usage = public_usage(usage)
    if not usage:
        return _result(None, "missing")
    input_tokens = usage.get("input_tokens")
    output_tokens = usage.get("output_tokens")
    if output_tokens is None:
        return _result(None, "partial")
    details = usage.get("input_tokens_details") or {}
    output_details = usage.get("output_tokens_details") or {}
    output = output_details.get("image_tokens", output_tokens)
    cost = Decimal(output) * IMAGE_RATES["image_output"]
    partial = input_tokens is None
    if input_tokens:
        text = details.get("text_tokens")
        image = details.get("image_tokens")
        if text is None or image is None:
            partial = True
        else:
            cached_text = details.get("cached_text_tokens")
            cached_image = details.get("cached_image_tokens")
            generic_cached = details.get("cached_tokens")
            if cached_text is None and cached_image is None and generic_cached is not None:
                if text == 0:
                    cached_text, cached_image = 0, generic_cached
                elif image == 0:
                    cached_text, cached_image = generic_cached, 0
                else:
                    partial = True
            cached_text = cached_text or 0
            cached_image = cached_image or 0
            if not partial:
                if cached_text > text or cached_image > image or text + image != input_tokens:
                    partial = True
                else:
                    cost += Decimal(text - cached_text) * IMAGE_RATES["text_input"]
                    cost += Decimal(cached_text) * IMAGE_RATES["cached_text_input"]
                    cost += Decimal(image - cached_image) * IMAGE_RATES["image_input"]
                    cost += Decimal(cached_image) * IMAGE_RATES["cached_image_input"]
    return _result(cost / Decimal(1_000_000), "partial" if partial else "complete")


def _text_cost(usage, model):
    usage = public_usage(usage)
    if not usage:
        return _result(None, "missing")
    rates = TEXT_MODEL_RATES.get(model or "")
    if not rates:
        return _result(None, "unpriced")
    input_tokens = usage.get("input_tokens")
    output_tokens = usage.get("output_tokens")
    if input_tokens is None or output_tokens is None:
        return _result(None, "partial")
    details = usage.get("input_tokens_details") or {}
    cached = details.get("cached_tokens", 0)
    cache_write = usage.get("cache_creation_input_tokens", details.get("cache_creation_input_tokens", 0))
    if cached + cache_write > input_tokens:
        return _result(None, "partial")
    cost = (
        Decimal(input_tokens - cached - cache_write) * rates["input"]
        + Decimal(cached) * rates["cached_input"]
        + Decimal(cache_write) * rates["cache_write"]
        + Decimal(output_tokens) * rates["output"]
    )
    return _result(cost / Decimal(1_000_000), "complete")


def calculate_cost(usage, kind="image", model=None):
    return _text_cost(usage, model) if kind in ("agent_text", "deepseek_tool") else _image_cost(usage)


def record_event(project_id, *, page_id=None, job_id=None, message_id=None, provider="openai", operation,
                 model=None, provider_request_id=None, status="succeeded", usage=None, kind="image",
                 cost_status=None):
    cleaned = public_usage(usage)
    if kind == "deepseek_tool":
        cost = _result(None, "unpriced")
    else:
        cost = calculate_cost(cleaned, kind, model)
    if cost_status:
        cost = {**cost, "cost_status": cost_status}
    event_id = db.new_id()
    db.execute(
        """INSERT INTO usage_events
           (id, project_id, page_id, job_id, message_id, provider, operation, model, provider_request_id,
            status, usage, cost_usd, credits, cost_status, pricing_version, created_at)
           VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT DO NOTHING""",
        (
            event_id, project_id, page_id, job_id, message_id, provider, operation, model, provider_request_id,
            status, db.dumps(cleaned) if cleaned else None, cost["cost_usd"], cost["credits"],
            cost["cost_status"], cost["pricing_version"], db.now(),
        ),
    )


def usage_summary(project_id=None):
    where = "WHERE project_id=?" if project_id else ""
    args = (project_id,) if project_id else ()
    rows = db.query(f"SELECT * FROM usage_events {where} ORDER BY created_at,id", args)
    categories = {"image": "图像", "agent_text": "Agent 文字", "deepseek_tool": "DeepSeek 工具"}

    def empty(key, label):
        return {
            "key": key, "label": label, "event_count": 0, "input_tokens": 0, "output_tokens": 0,
            "cost_usd": "0", "credits": "0", "partial_count": 0, "unpriced_count": 0,
        }

    grouped = {key: empty(key, label) for key, label in categories.items()}
    grouped["total"] = empty("total", "全部已知费用")
    for row in rows:
        key = "image" if row["operation"] not in ("agent_text", "agent_name", "web_search", "read_url") else (
            "deepseek_tool" if row["operation"] in ("web_search", "read_url") else "agent_text"
        )
        usage = db.loads(row["usage"], {}) or {}
        for target in (grouped[key], grouped["total"]):
            target["event_count"] += 1
            target["input_tokens"] += usage.get("input_tokens", 0)
            target["output_tokens"] += usage.get("output_tokens", 0)
            target["partial_count"] += int(row["cost_status"] == "partial")
            target["unpriced_count"] += int(row["cost_status"] == "unpriced")
            if row["cost_usd"] is not None:
                target["cost_usd"] = format(Decimal(target["cost_usd"]) + Decimal(row["cost_usd"]), "f")
                target["credits"] = format(Decimal(target["credits"]) + Decimal(row["credits"]), "f")
    return {
        "mode": "record_only",
        "pricing_version": PRICING_VERSION,
        "credit_usd": format(CREDIT_USD, "f"),
        "categories": [grouped[key] for key in ("image", "agent_text", "deepseek_tool")],
        "total": grouped["total"],
    }
