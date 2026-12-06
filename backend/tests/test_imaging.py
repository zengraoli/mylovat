from PIL import Image

from app.imaging import crop, expand_sides, flip, lift_alpha, make_expand_canvas, normalize_for_edit, rotate90


def test_expand_canvas_centered():
    img = Image.new("RGBA", (100, 50), (255, 0, 0, 255))
    canvas = make_expand_canvas(img, 300, 200)
    assert canvas.size == (300, 200)
    assert canvas.getpixel((0, 0))[3] == 0  # 四周透明
    assert canvas.getpixel((150, 100))[:3] == (255, 0, 0)
    # 原图完整保留
    assert canvas.getpixel((100, 75))[:3] == (255, 0, 0)
    assert canvas.getpixel((199, 124))[:3] == (255, 0, 0)


def test_expand_canvas_shrinks_when_too_big():
    img = Image.new("RGBA", (400, 400), (0, 255, 0, 255))
    canvas = make_expand_canvas(img, 200, 100)
    assert canvas.size == (200, 100)
    assert canvas.getpixel((100, 50))[:3] == (0, 255, 0)


def test_expand_sides():
    img = Image.new("RGB", (100, 100))
    assert expand_sides(img, 300, 100) == "left and right"
    assert expand_sides(img, 100, 300) == "top and bottom"
    assert "left" in expand_sides(img, 300, 300)


def test_lift_alpha():
    img = Image.new("RGBA", (2, 1))
    img.putpixel((0, 0), (10, 10, 10, 245))
    img.putpixel((1, 0), (10, 10, 10, 100))
    out = lift_alpha(img)
    assert out.getpixel((0, 0))[3] == 255
    assert out.getpixel((1, 0))[3] == 100


def test_crop_clamps():
    img = Image.new("RGB", (100, 100), (1, 2, 3))
    out = crop(img, 50, 50, 200, 200)
    assert out.size == (50, 50)
    out = crop(img, -10, -10, 20, 20)
    assert out.size == (20, 20)


def test_flip_and_rotate():
    img = Image.new("RGB", (2, 1))
    img.putpixel((0, 0), (255, 0, 0))
    img.putpixel((1, 0), (0, 0, 255))
    assert flip(img, True).getpixel((0, 0)) == (0, 0, 255)
    assert flip(img, False).size == (2, 1)
    assert rotate90(img).size == (1, 2)
    assert rotate90(img, False).size == (1, 2)


def test_normalize_for_edit():
    img = Image.new("RGB", (1000, 700))
    out, (w, h) = normalize_for_edit(img)
    assert w % 16 == 0 and h % 16 == 0
    assert out.size == (w, h)
