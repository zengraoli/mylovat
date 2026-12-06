from app.placement import GAP, find_positions


def rect(x, y, w=100, h=100):
    return {"x": x, "y": y, "width": w, "height": h}


def no_overlap(positions, sizes, rects):
    for (x, y), (w, h) in zip(positions, sizes):
        for r in rects:
            assert not (x < r["x"] + r["width"] and r["x"] < x + w and y < r["y"] + r["height"] and r["y"] < y + h), \
                f"({x},{y},{w},{h}) 压住了 {r}"


def test_first_image_at_origin():
    assert find_positions([], [(100, 100)]) == [(0, 0)]


def test_new_images_go_below_content():
    positions = find_positions([rect(0, 0), rect(200, 0)], [(100, 100)])
    assert positions[0][1] == 100 + GAP
    no_overlap(positions, [(100, 100)], [rect(0, 0), rect(200, 0)])


def test_multiple_images_side_by_side():
    sizes = [(100, 100)] * 4
    positions = find_positions([], sizes)
    xs = [p[0] for p in positions]
    assert xs == sorted(xs)
    assert positions[1][0] == 100 + GAP
    assert all(p[1] == 0 for p in positions)


def test_edit_result_right_of_source():
    src = rect(0, 0, 200, 100)
    positions = find_positions([src], [(200, 100)], near=src)
    assert positions[0] == (200 + GAP, 0)


def test_edit_result_avoids_neighbor():
    src = rect(0, 0, 200, 100)
    neighbor = rect(240, 0, 200, 100)
    positions = find_positions([src, neighbor], [(200, 100)], near=src)
    no_overlap(positions, [(200, 100)], [src, neighbor])


def test_crowded_canvas_finds_free_spot():
    rects = [rect(x * 140, 0) for x in range(10)]
    sizes = [(100, 100)] * 3
    positions = find_positions(rects, sizes, near=rects[0])
    no_overlap(positions, sizes, rects)
