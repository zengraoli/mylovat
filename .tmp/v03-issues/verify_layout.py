import json
from pathlib import Path

state = json.loads((Path(__file__).parent / "state-b0965e2f773241fcb91e025e4aa77fb6.json").read_text(encoding="utf-8"))
items = state["items"]
min_x = min(item["x"] for item in items)
max_x = max(item["x"] + item["width"] for item in items)
center = (min_x + max_x) / 2
aligned = [dict(item, x=center - item["width"] / 2) for item in items]
print("horizontal_center_x", center)
for item in aligned:
    print(item["id"][:8], "x", round(item["x"], 3), "y", round(item["y"], 3), "w", item["width"], "h", item["height"])
ordered = sorted(aligned, key=lambda item: (item["y"], item["z"], item["id"]))
first, last = ordered[0], ordered[-1]
span = last["y"] + last["height"] - first["y"]
occupied = sum(item["height"] for item in ordered)
gap = (span - occupied) / (len(ordered) - 1)
print("vertical_span", round(span, 3), "occupied", occupied, "equal_gap", round(gap, 3))
cursor = first["y"] + first["height"]
for item in ordered[1:-1]:
    cursor += gap
    item["y"] = cursor
    cursor += item["height"]
for before, after in zip(ordered, ordered[1:]):
    overlap = min(before["y"] + before["height"], after["y"] + after["height"]) - max(before["y"], after["y"])
    print("pair", before["id"][:8], after["id"][:8], "vertical_overlap", round(max(0, overlap), 3), "gap", round(-overlap, 3))
