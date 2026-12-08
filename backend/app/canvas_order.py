OPERATIONS = {"move_up", "move_down", "bring_to_front", "send_to_back"}


def reorder_ids(rows, item_ids, operation):
    if operation not in OPERATIONS:
        raise ValueError("不支持的层级操作")
    ordered = sorted(rows, key=lambda row: (row["z"], row["created_at"], row["id"]))
    ordered_ids = [row["id"] for row in ordered]
    selected = set(item_ids)
    if not selected or not selected.issubset(ordered_ids):
        raise ValueError("所选图片不存在或不属于当前页面")
    block = [iid for iid in ordered_ids if iid in selected]
    others = [iid for iid in ordered_ids if iid not in selected]
    first = next(index for index, iid in enumerate(ordered_ids) if iid in selected)
    insertion = first
    if operation == "bring_to_front":
        result = others + block
    elif operation == "send_to_back":
        result = block + others
    elif operation == "move_up":
        insertion = max(0, insertion - 1)
        result = others[:insertion] + block + others[insertion:]
    else:
        insertion = min(len(others), insertion + 1)
        result = others[:insertion] + block + others[insertion:]
    return result
