"""新元素找空位：改图结果放原图右侧，出图放在现有内容下方；重叠就继续往右或往下找。"""

GAP = 40
_SCAN_LIMIT = 20000


def _overlaps(x, y, w, h, rects):
    for r in rects:
        if x < r["x"] + r["width"] and r["x"] < x + w and y < r["y"] + r["height"] and r["y"] < y + h:
            return r
    return None


def _find_spot(rects, width, height, start_x, start_y, gap=GAP):
    x, y = start_x, start_y
    while True:
        hit = _overlaps(x, y, width, height, rects)
        if hit is None:
            return x, y
        nx = hit["x"] + hit["width"] + gap
        if nx - start_x > _SCAN_LIMIT:
            x = start_x
            y = max(r["y"] + r["height"] for r in rects) + gap
        else:
            x = nx


def find_positions(rects, sizes, near=None, gap=GAP):
    """为一组新元素找位置，返回 [(x, y), ...]，同组并排放。

    rects: 已有元素 [{x, y, width, height}]；sizes: [(width, height)]；
    near: 改图时的原图 rect，结果优先放在它右侧。
    """
    placed = list(rects)
    positions = []
    if near is not None:
        cursor_x = near["x"] + near["width"] + gap
        base_y = near["y"]
        for w, h in sizes:
            x, y = _find_spot(placed, w, h, cursor_x, base_y, gap)
            positions.append((x, y))
            placed.append({"x": x, "y": y, "width": w, "height": h})
            cursor_x = x + w + gap
        return positions

    if placed:
        base_y = max(r["y"] + r["height"] for r in placed) + gap
        base_x = min(r["x"] for r in placed)
    else:
        base_x, base_y = 0, 0
    cursor_x = base_x
    for w, h in sizes:
        x, y = _find_spot(placed, w, h, cursor_x, base_y, gap)
        positions.append((x, y))
        placed.append({"x": x, "y": y, "width": w, "height": h})
        cursor_x = x + w + gap
    return positions
