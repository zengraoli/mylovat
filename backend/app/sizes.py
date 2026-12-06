"""比例换算与尺寸合规。尺寸界限来自 m0-verify 实测：

- 宽和高都要能被 16 整除
- 最长边不超过 3840
- 768x768 被拒（低于最小像素预算），896x896 可以
- 3840x2160 和 2880x2880 可以，3072x3072 被拒
"""

RATIO_SIZES = {
    "1:1": (1024, 1024),
    "3:2": (1536, 1024),
    "2:3": (1024, 1536),
    "4:3": (1536, 1152),
    "3:4": (1152, 1536),
    "16:9": (1792, 1008),
    "9:16": (1008, 1792),
}

RATIOS = list(RATIO_SIZES.keys()) + ["auto"]
QUALITIES = ["auto", "low", "medium", "high"]
MAX_COUNT = 4

MAX_EDGE = 3840
MIN_PIXELS = 896 * 896
MAX_PIXELS = 2880 * 2880


def size_for_ratio(ratio: str) -> str:
    if ratio == "auto":
        return "auto"
    if ratio not in RATIO_SIZES:
        raise ValueError(f"不支持的比例: {ratio}")
    w, h = RATIO_SIZES[ratio]
    return f"{w}x{h}"


def placeholder_size(ratio: str) -> tuple[int, int]:
    """占位框尺寸。自动比例先按 1:1 画，拿到结果后按返回尺寸调整。"""
    if ratio == "auto":
        return RATIO_SIZES["1:1"]
    return RATIO_SIZES[ratio]


def fit_size(width: int, height: int) -> tuple[int, int]:
    """把任意尺寸调整到图像接口接受的合规尺寸（用于上传图改图前预处理）。"""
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
