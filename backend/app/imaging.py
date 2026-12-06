"""Pillow 图片处理：扩图画布、去背景后处理、裁剪/翻转/旋转、尺寸预处理、缩略图。"""

import io
from pathlib import Path

from PIL import Image

from .sizes import fit_size


def open_image(path: Path) -> Image.Image:
    img = Image.open(path)
    img.load()
    return img


def save_png(img: Image.Image, path: Path):
    path.parent.mkdir(parents=True, exist_ok=True)
    img.save(path, format="PNG")


def normalize_for_edit(img: Image.Image) -> tuple[Image.Image, tuple[int, int]]:
    """上传图改图前调到合规尺寸（16 的倍数、像素预算内）。"""
    target = fit_size(img.width, img.height)
    if target == (img.width, img.height):
        return img, target
    return img.resize(target, Image.Resampling.LANCZOS), target


def make_expand_canvas(img: Image.Image, target_w: int, target_h: int) -> Image.Image:
    """把原图居中放进目标尺寸的透明画布，放不下就先等比缩小。"""
    scale = min(1.0, target_w / img.width, target_h / img.height)
    w = max(1, round(img.width * scale))
    h = max(1, round(img.height * scale))
    resized = img.resize((w, h), Image.Resampling.LANCZOS) if (w, h) != img.size else img.copy()
    canvas = Image.new("RGBA", (target_w, target_h), (0, 0, 0, 0))
    canvas.paste(resized.convert("RGBA"), ((target_w - w) // 2, (target_h - h) // 2))
    return canvas


def expand_sides(img: Image.Image, target_w: int, target_h: int) -> str:
    """判断要补哪几边，返回 left/right/top/bottom 的组合描述。"""
    sides = []
    if target_w > img.width:
        sides += ["left", "right"]
    if target_h > img.height:
        sides += ["top", "bottom"]
    return " and ".join(sides) if sides else "empty"


def lift_alpha(img: Image.Image) -> Image.Image:
    """去背景结果主体透明度是 240 到 253，把 240 以上的提成 255。"""
    rgba = img.convert("RGBA")
    alpha = rgba.getchannel("A").point(lambda a: 255 if a >= 240 else a)
    rgba.putalpha(alpha)
    return rgba


def crop(img: Image.Image, x: int, y: int, w: int, h: int) -> Image.Image:
    x = max(0, min(x, img.width - 1))
    y = max(0, min(y, img.height - 1))
    w = max(1, min(w, img.width - x))
    h = max(1, min(h, img.height - y))
    return img.crop((x, y, x + w, y + h))


def flip(img: Image.Image, horizontal: bool) -> Image.Image:
    return img.transpose(Image.Transpose.FLIP_LEFT_RIGHT if horizontal else Image.Transpose.FLIP_TOP_BOTTOM)


def rotate90(img: Image.Image, clockwise: bool = True) -> Image.Image:
    return img.transpose(Image.Transpose.ROTATE_270 if clockwise else Image.Transpose.ROTATE_90)


def agent_jpeg(path: Path, max_edge: int = 1024) -> bytes:
    """发给文本模型看图用：长边 1024 的 JPEG。"""
    img = open_image(path).convert("RGB")
    img.thumbnail((max_edge, max_edge), Image.Resampling.LANCZOS)
    buf = io.BytesIO()
    img.save(buf, format="JPEG", quality=85)
    return buf.getvalue()


def to_png_bytes(img: Image.Image) -> bytes:
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    return buf.getvalue()
