from .image_models import (
    MAX_COUNT,
    SIZE_PROFILES,
    get_default_model,
    placeholder_dimensions,
    size_for_legacy_ratio,
)

_PROFILE = SIZE_PROFILES["flexible_v1"]
RATIO_SIZES = {
    ratio: placeholder_dimensions(sizes[0])
    for ratio, sizes in _PROFILE["ratios"].items()
}
RATIOS = list(RATIO_SIZES) + ["auto"]
QUALITIES = ["auto", "low", "medium", "high"]
MAX_EDGE = _PROFILE["max_edge"]
MIN_PIXELS = _PROFILE["min_pixels"]
MAX_PIXELS = _PROFILE["max_pixels"]


def size_for_ratio(ratio: str) -> str:
    return size_for_legacy_ratio(get_default_model(), ratio)


def placeholder_size(ratio: str) -> tuple[int, int]:
    return RATIO_SIZES["1:1"] if ratio == "auto" else RATIO_SIZES[ratio]


def fit_size(width: int, height: int) -> tuple[int, int]:
    if width <= 0 or height <= 0:
        raise ValueError("图片尺寸无效")
    w, h = float(width), float(height)
    scale = min(1.0, MAX_EDGE / max(w, h), (MAX_PIXELS / (w * h)) ** 0.5)
    if w * h < MIN_PIXELS:
        scale = max(scale, (MIN_PIXELS / (w * h)) ** 0.5)
    w, h = w * scale, h * scale
    out_w = max(16, round(w / 16) * 16)
    out_h = max(16, round(h / 16) * 16)
    out_w = min(out_w, MAX_EDGE // 16 * 16)
    out_h = min(out_h, MAX_EDGE // 16 * 16)
    while out_w * out_h > MAX_PIXELS:
        if out_w >= out_h:
            out_w -= 16
        else:
            out_h -= 16
    return out_w, out_h
