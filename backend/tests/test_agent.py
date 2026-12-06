from app.agent import available_tools, MAX_ASK_ROUNDS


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
