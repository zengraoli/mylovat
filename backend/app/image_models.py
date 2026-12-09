import re
from math import gcd

QUALITY_LABELS = {
    "auto": "自动",
    "low": "低",
    "medium": "中",
    "high": "高",
    "xhigh": "超高",
    "max": "极高",
}

COMPLEXITY_LABELS = {"low": "低", "medium": "中", "high": "高"}
DEFAULT_MODEL = "gpt-image-2.6-sunburst"
MAX_COUNT = 4

_IMAGE_26 = {
    "qualities": ["auto", "low", "medium", "high", "xhigh", "max"],
    "default_quality": "auto",
    "complexities": ["low", "medium", "high"],
    "api_default_complexity": "high",
    "size_profile": "flexible_v1",
    "supports_generate": True,
    "supports_edit": True,
    "supports_transparent": True,
    "supports_markup": True,
}
_IMAGE_25 = {
    **_IMAGE_26,
    "complexities": [],
    "api_default_complexity": None,
}

IMAGE_MODELS = {
    "gpt-image-2.6-sunburst": {
        **_IMAGE_26,
        "label": "GPT Image 2.6 Sunburst",
        "description": "精细构图、复杂视觉和图像编辑",
        "status": "active",
    },
    "gpt-image-2.6-flare": {
        **_IMAGE_26,
        "label": "GPT Image 2.6 Flare",
        "description": "快速迭代、交互式生成和图像编辑",
        "status": "active",
    },
    "gpt-image-2.5-sunburst": {
        **_IMAGE_25,
        "label": "GPT Image 2.5 Sunburst",
        "description": "强调编辑精度",
        "status": "active",
    },
    "gpt-image-2.5-flare": {
        **_IMAGE_25,
        "label": "GPT Image 2.5 Flare",
        "description": "日常快速生成",
        "status": "active",
    },
    "gpt-image-2": {
        **_IMAGE_25,
        "label": "GPT Image 2",
        "description": "旧版生成和编辑",
        "status": "deprecated",
        "qualities": ["auto", "low", "medium", "high"],
        "transparent_preview": True,
        "supports_markup": False,
    },
}

SIZE_PROFILES = {
    "flexible_v1": {
        "multiple": 16,
        "min_pixels": 655_360,
        "max_pixels": 8_294_400,
        "max_edge": 3840,
        "min_aspect": 1 / 3,
        "max_aspect": 3,
        "experimental_above": {
            "gpt-image-2.5-sunburst": [2560, 1440],
            "gpt-image-2.5-flare": [2560, 1440],
        },
        "ratios": {
            "1:1": ["1024x1024", "2048x2048", "2880x2880"],
            "3:2": ["1536x1024", "2304x1536", "3456x2304"],
            "2:3": ["1024x1536", "1536x2304", "2304x3456"],
            "4:3": ["1536x1152", "2304x1728", "3200x2400"],
            "3:4": ["1152x1536", "1728x2304", "2400x3200"],
            "16:9": ["1792x1008", "2560x1440", "3840x2160"],
            "9:16": ["1008x1792", "1440x2560", "2160x3840"],
        },
    },
}

DEFAULT_COMPLEXITY_BY_OPERATION = {
    "generate": "high",
    "agent_generate": "high",
    "quick": "low",
    "expand": "low",
    "remove_bg": "low",
    "erase": "low",
    "region_edit": "low",
    "markup_edit": "low",
    "enhance_model": "low",
}

_SIZE_RE = re.compile(r"([0-9]+)x([0-9]+)\Z")


def get_default_model():
    from .config import Config

    configured = getattr(Config, "OPENAI_IMAGE_MODEL", None)
    return configured if configured in IMAGE_MODELS else DEFAULT_MODEL


def get_model(model_id):
    if not isinstance(model_id, str) or model_id not in IMAGE_MODELS:
        raise ValueError("不支持的图像模型")
    return IMAGE_MODELS[model_id]


def public_capabilities():
    return {
        "version": 1,
        "default_model": get_default_model(),
        "quality_labels": QUALITY_LABELS,
        "complexity_labels": COMPLEXITY_LABELS,
        "models": IMAGE_MODELS,
        "size_profiles": SIZE_PROFILES,
        "max_count": MAX_COUNT,
    }


def parse_size(size):
    if not isinstance(size, str):
        raise ValueError("尺寸必须是 auto 或 WIDTHxHEIGHT 字符串")
    if size == "auto":
        return None
    match = _SIZE_RE.fullmatch(size)
    if not match:
        raise ValueError("尺寸格式无效，请输入整数宽x高，例如 1536x864")
    return int(match.group(1)), int(match.group(2))


def size_string(width, height):
    return f"{width}x{height}"


def ratio_for_size(size):
    dimensions = parse_size(size)
    if dimensions is None:
        return "auto"
    width, height = dimensions
    divisor = gcd(width, height)
    return f"{width // divisor}:{height // divisor}"


def validate_size(model_id, size):
    profile = SIZE_PROFILES[get_model(model_id)["size_profile"]]
    dimensions = parse_size(size)
    if dimensions is None:
        return {"size": "auto", "width": None, "height": None, "ratio": "auto", "experimental": False}
    width, height = dimensions
    multiple = profile["multiple"]
    if width % multiple or height % multiple:
        raise ValueError(f"宽和高都必须是 {multiple} 的倍数")
    if max(width, height) > profile["max_edge"]:
        raise ValueError(f"宽和高都不能超过 {profile['max_edge']} 像素")
    pixels = width * height
    if pixels < profile["min_pixels"]:
        raise ValueError(f"总像素不能少于 {profile['min_pixels']:,}")
    if pixels > profile["max_pixels"]:
        raise ValueError(f"总像素不能超过 {profile['max_pixels']:,}")
    if max(width, height) * 3 > min(width, height) * 9:
        raise ValueError("宽高比例必须在 1:3 到 3:1 之间")
    experimental_at = profile["experimental_above"].get(model_id)
    experimental = bool(experimental_at and pixels > experimental_at[0] * experimental_at[1])
    return {
        "size": size_string(width, height),
        "width": width,
        "height": height,
        "ratio": ratio_for_size(size),
        "experimental": experimental,
    }


def validate_quality(model_id, quality):
    model = get_model(model_id)
    quality = model["default_quality"] if quality is None else quality
    if not isinstance(quality, str) or quality not in model["qualities"]:
        raise ValueError("该模型不支持所选质量")
    return quality


def validate_complexity(model_id, complexity, operation="generate"):
    model = get_model(model_id)
    if not model["complexities"]:
        if complexity is not None:
            raise ValueError("该模型不支持复杂度参数")
        return None
    if operation not in DEFAULT_COMPLEXITY_BY_OPERATION:
        raise ValueError("不支持的操作类型")
    value = DEFAULT_COMPLEXITY_BY_OPERATION[operation] if complexity is None else complexity
    if not isinstance(value, str) or value not in model["complexities"]:
        raise ValueError("复杂度只支持低、中、高")
    return value


def validate_count(value):
    if isinstance(value, bool):
        raise ValueError("生成数量无效")
    try:
        count = int(value)
    except (TypeError, ValueError) as exc:
        raise ValueError("生成数量无效") from exc
    if isinstance(value, float) and not value.is_integer():
        raise ValueError("生成数量无效")
    if str(value).strip() != str(count) and not isinstance(value, int):
        raise ValueError("生成数量无效")
    if not 1 <= count <= MAX_COUNT:
        raise ValueError(f"生成数量必须是 1 到 {MAX_COUNT} 张")
    return count


def size_for_legacy_ratio(model_id, ratio):
    if ratio == "auto":
        return "auto"
    profile = SIZE_PROFILES[get_model(model_id)["size_profile"]]
    if not isinstance(ratio, str) or ratio not in profile["ratios"]:
        raise ValueError("不支持的比例")
    return profile["ratios"][ratio][0]


def placeholder_dimensions(size):
    dimensions = parse_size(size)
    return dimensions or (1024, 1024)


def default_image_settings(model_id=None, operation="generate"):
    model_id = model_id or get_default_model()
    model = get_model(model_id)
    size = size_for_legacy_ratio(model_id, "1:1")
    return {
        "model": model_id,
        "quality": model["default_quality"],
        "ratio": "1:1",
        "size": size,
        "complexity": validate_complexity(model_id, None, operation),
    }


def normalize_image_settings(model_id, values, operation="generate", legacy_ratio=True):
    get_model(model_id)
    values = values if isinstance(values, dict) else {}
    quality = validate_quality(model_id, values.get("quality"))
    complexity = validate_complexity(model_id, values.get("complexity"), operation)
    if "size" in values and values.get("size") is not None:
        size_value = values["size"]
    elif legacy_ratio:
        size_value = size_for_legacy_ratio(model_id, values.get("ratio", "auto"))
    else:
        size_value = "auto"
    normalized = validate_size(model_id, size_value)
    return {
        "model": model_id,
        "quality": quality,
        "ratio": normalized["ratio"],
        "size": normalized["size"],
        "complexity": complexity,
        "experimental": normalized["experimental"],
    }


def validate_size_error(model_id, size):
    try:
        validate_size(model_id, size)
        return None
    except ValueError as exc:
        return str(exc)
