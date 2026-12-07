from app.agent import available_tools, MAX_ASK_ROUNDS, SYSTEM_PROMPT


def test_accessory_questions_depend_on_material_ambiguity():
    assert "存在多种合理方案" in SYSTEM_PROMPT
    assert "明显影响人物动作或画面构图" in SYSTEM_PROMPT
    assert "最关键的 1 个问题" in SYSTEM_PROMPT
    assert "确有必要再问第 2 个" in SYSTEM_PROMPT
    assert "只是参考风格或配色" in SYSTEM_PROMPT
    assert "直接执行并说明假设" in SYSTEM_PROMPT


def test_generation_requires_grounded_view_before_summary():
    assert "必须先对结果里的每个新 item_id 调用 view_image" in SYSTEM_PROMPT
    assert "提示词只是生成目标，不是生成结果" in SYSTEM_PROMPT
    assert "图中没有看到剑" in SYSTEM_PROMPT
    assert "禁止声称「剑清晰可见」" in SYSTEM_PROMPT
    assert "不得自动追加 generate_image 或 edit_image" in SYSTEM_PROMPT
    assert "生成完成后不需要再看图" not in SYSTEM_PROMPT


def test_ask_user_removed_after_3_rounds():
    names = [t["name"] for t in available_tools(0)]
    assert "ask_user" in names
    names = [t["name"] for t in available_tools(MAX_ASK_ROUNDS - 1)]
    assert "ask_user" in names
    names = [t["name"] for t in available_tools(MAX_ASK_ROUNDS)]
    assert "ask_user" not in names
    assert "offer_sample" in names


def test_other_tools_always_available():
    for count in range(5):
        names = [t["name"] for t in available_tools(count)]
        for expected in ("generate_image", "edit_image", "web_search", "read_url", "list_canvas", "view_image", "offer_sample"):
            assert expected in names


def test_tool_schemas_strict():
    for t in available_tools(0):
        assert t["strict"] is True
        assert t["parameters"]["additionalProperties"] is False
        assert t["type"] == "function"
