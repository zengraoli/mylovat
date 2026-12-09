from decimal import Decimal
from fractions import Fraction

from .image_models import get_model, validate_complexity, validate_count, validate_quality, validate_size

PRICING_VERSION = "2026-12-08"
PRICING_SOURCE = "https://developers.openai.com/api/docs/guides/image-generation#calculating-costs"
OUTPUT_PRICE_PER_MILLION = Decimal("30")
IMAGE_RATES = {
    "text_input": Decimal("5"),
    "cached_text_input": Decimal("1.25"),
    "image_input": Decimal("8"),
    "cached_image_input": Decimal("2"),
    "image_output": Decimal("30"),
}
TEXT_MODEL_RATES = {
    "gpt-6.2-sol": {
        "input": Decimal("2"),
        "cached_input": Decimal("0.10"),
        "output": Decimal("10"),
        "cache_write": Decimal("2.50"),
    },
}
CREDIT_USD = Decimal("0.001")
TOKEN_BASE = {
    "gpt-image-2": {"low": 16, "medium": 48, "high": 96},
    "gpt-image-2.5": {"low": 16, "medium": 24, "high": 48, "xhigh": 64, "max": 96},
    "gpt-image-2.6": {"low": 16, "medium": 24, "high": 48, "xhigh": 64, "max": 96},
}
IMAGE_26_FACTOR = {
    "low": Fraction(42, 10),
    "medium": Fraction(33, 10),
    "high": Fraction(1),
    "xhigh": Fraction(1),
    "max": Fraction(1),
}


def _ceil_fraction(value):
    return -(-value.numerator // value.denominator)


def _round_half_even(value):
    floor = value.numerator // value.denominator
    remainder = value - floor
    if remainder < Fraction(1, 2):
        return floor
    if remainder > Fraction(1, 2):
        return floor + 1
    return floor if floor % 2 == 0 else floor + 1


def _model_family(model_id):
    if model_id == "gpt-image-2":
        return model_id
    if model_id.startswith("gpt-image-2.5-"):
        return "gpt-image-2.5"
    if model_id.startswith("gpt-image-2.6-"):
        return "gpt-image-2.6"
    return None


def output_tokens(model_id, quality, size):
    family = _model_family(model_id)
    if family is None:
        raise ValueError("该模型缺少价格数据")
    normalized = validate_size(model_id, size)
    quality = validate_quality(model_id, quality)
    if quality == "auto" or normalized["width"] is None:
        raise ValueError("自动质量或尺寸无法精确预估")
    width, height = normalized["width"], normalized["height"]
    long_edge, short_edge = max(width, height), min(width, height)
    base = TOKEN_BASE[family][quality]
    scaled = _round_half_even(Fraction(base * short_edge, long_edge))
    weighted = _ceil_fraction(Fraction(base * scaled * (2_000_000 + width * height), 4_000_000))
    if family == "gpt-image-2.6":
        weighted = _ceil_fraction(weighted * IMAGE_26_FACTOR[quality])
    return weighted


def _money(tokens):
    value = Decimal(tokens) * OUTPUT_PRICE_PER_MILLION / Decimal(1_000_000)
    return format(value.quantize(Decimal("0.00001")), "f")


def estimate_image_cost(model_id, quality, size, complexity=None, n=1, operation="generate"):
    model = get_model(model_id)
    quality = validate_quality(model_id, quality)
    normalized_size = validate_size(model_id, size)
    validate_complexity(model_id, complexity, operation)
    count = validate_count(n)
    family = _model_family(model_id)
    if family is None or normalized_size["width"] is None:
        return {
            "estimable": False,
            "basis": "output_only",
            "pricing_version": PRICING_VERSION,
            "source": PRICING_SOURCE,
        }
    qualities = [q for q in model["qualities"] if q != "auto"] if quality == "auto" else [quality]
    try:
        token_values = [output_tokens(model_id, item, normalized_size["size"]) for item in qualities]
    except ValueError:
        return {
            "estimable": False,
            "basis": "output_only",
            "pricing_version": PRICING_VERSION,
            "source": PRICING_SOURCE,
        }
    minimum, maximum = min(token_values) * count, max(token_values) * count
    return {
        "estimable": True,
        "currency": "USD",
        "min": _money(minimum),
        "max": _money(maximum),
        "output_tokens_min": minimum,
        "output_tokens_max": maximum,
        "basis": "output_only",
        "pricing_version": PRICING_VERSION,
        "source": PRICING_SOURCE,
    }


def public_usage(usage):
    if not isinstance(usage, dict):
        return None
    result = {}
    for key in ("input_tokens", "output_tokens", "total_tokens", "cache_creation_input_tokens"):
        value = usage.get(key)
        if isinstance(value, int) and not isinstance(value, bool) and value >= 0:
            result[key] = value
    if not result:
        return None
    for key in ("input_tokens_details", "output_tokens_details"):
        value = usage.get(key)
        if isinstance(value, dict):
            result[key] = {
                detail: number for detail, number in value.items()
                if isinstance(number, int) and not isinstance(number, bool) and number >= 0
            }
    return result
