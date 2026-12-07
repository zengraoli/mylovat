import base64
import io
import json
import threading

from PIL import Image

from app import agent, db, store
from app.jobs import run_generate


def png_b64(w=1024, h=1024):
    buf = io.BytesIO()
    Image.new("RGB", (w, h), (10, 120, 60)).save(buf, format="PNG")
    return base64.b64encode(buf.getvalue()).decode()


def sse_response(output_items, text=None):
    lines = []
    if text:
        for ch in (text[:5], text[5:]):
            if ch:
                lines.append("data: " + json.dumps({"type": "response.output_text.delta", "delta": ch}))
    lines.append("data: " + json.dumps({"type": "response.completed", "response": {"output": output_items}}))

    class Resp:
        status_code = 200

        def iter_lines(self):
            yield from lines

    class CM:
        def __enter__(self):
            return Resp()

        def __exit__(self, *a):
            return False

    return CM()


def fn_call(name, args, call_id="c1"):
    return {"type": "function_call", "call_id": call_id, "name": name, "arguments": json.dumps(args, ensure_ascii=False)}


class FakeOpenAI:
    """按队列返回预设的 Responses 结果。"""

    queue = []

    def __init__(self):
        pass

    def responses_stream(self, input_items, tools=None):
        assert FakeOpenAI.queue, "没有预设的模型返回"
        return FakeOpenAI.queue.pop(0)

    def responses(self, input_items, tools=None):
        return {"output": [{"type": "message", "content": [{"type": "output_text", "text": "咖啡店海报"}]}]}


class FakeImageClient:
    image_model = "fake-image"

    def generate_images(self, prompt, size, quality, n, reference_paths=None, complexity=None):
        w, h = (1024, 1024) if size == "auto" else map(int, size.split("x"))
        return {"data": [{"b64_json": png_b64(w, h)}] * n, "quality": "high", "size": size}


class FakeDeepSeek:
    def search(self, query, count=8):
        return {"results": [{"title": "苏州博物馆", "url": "https://example.com", "site_name": "example", "snippet": "s", "summary": "u"}]}

    def fetch(self, url):
        return {"title": "t", "content": "c"}


def setup_fakes(monkeypatch):
    monkeypatch.setattr(agent, "OpenAIClient", FakeOpenAI)
    monkeypatch.setattr(agent, "DeepSeekClient", FakeDeepSeek)
    monkeypatch.setattr("app.jobs.get_client", lambda: FakeImageClient())
    monkeypatch.setattr(agent, "submit_generate", lambda job_id: run_generate(job_id))
    monkeypatch.setattr(agent, "start_agent", lambda pid, page_id=None, image_settings=None: True)


def test_ask_then_generate_flow(client, project, monkeypatch):
    pid = project["id"]
    store.rename_project(pid, "未命名项目")
    setup_fakes(monkeypatch)
    FakeOpenAI.queue = [
        sse_response([fn_call("ask_user", {"questions": [{"question": "海报上要写什么字？", "options": ["开业大吉", "新品上市"]}]})]),
        sse_response([fn_call("generate_image", {"prompt": "咖啡店开业海报", "ratio": "2:3", "quality": "low", "n": 1, "reference_asset_ids": [], "name": "海报"})]),
        sse_response([], text="海报已生成，假设了深棕配色，可以接着改文字。"),
    ]
    agent.record_user_message(pid, "帮我设计一张咖啡店开业海报")
    agent._run(pid, threading.Event())
    state = client.get(f"/api/projects/{pid}/state").get_json()
    cards = [m for m in state["messages"] if m["kind"] == "questions"]
    assert len(cards) == 1
    assert cards[0]["content"]["status"] == "waiting"
    assert store.get_project(pid)["ask_count"] == 1
    assert state["items"] == []
    resp = client.post(f"/api/projects/{pid}/answer", json={
        "message_id": cards[0]["id"],
        "answers": [{"question": "海报上要写什么字？", "answer": "开业大吉"}],
    })
    assert resp.status_code == 202
    agent._run(pid, threading.Event())
    state = client.get(f"/api/projects/{pid}/state").get_json()
    ready = [i for i in state["items"] if i["status"] == "ready"]
    assert len(ready) == 1
    assert ready[0]["width"] == 1024 and ready[0]["height"] == 1536
    assert store.get_project(pid)["ask_count"] == 0
    texts = [m for m in state["messages"] if m["kind"] == "text" and m["role"] == "assistant"]
    assert any("海报已生成" in (m["content"]["text"] or "") for m in texts)
    proc = [m for m in state["messages"] if m["kind"] == "process" and m["content"]["pkind"] == "generate"]
    assert proc and proc[0]["content"]["status"] == "done"
    assert proc[0]["content"]["asset_ids"]
    import time
    for _ in range(50):
        if store.get_project(pid)["name"] == "咖啡店海报":
            break
        time.sleep(0.1)
    assert store.get_project(pid)["name"] == "咖啡店海报"


def test_agent_moderation_creates_rejection_card(client, project, monkeypatch):
    from app.openai_client import ModerationBlocked

    class RejectImage:
        image_model = "fake"

        def generate_images(self, *a, **k):
            raise ModerationBlocked("rejected")

    monkeypatch.setattr(agent, "OpenAIClient", FakeOpenAI)
    monkeypatch.setattr(agent, "DeepSeekClient", FakeDeepSeek)
    monkeypatch.setattr("app.jobs.get_client", lambda: RejectImage())
    monkeypatch.setattr(agent, "submit_generate", lambda job_id: run_generate(job_id))
    FakeOpenAI.queue = [
        sse_response([fn_call("generate_image", {"prompt": " copyrighted characters", "ratio": "1:1", "quality": "low", "n": 1, "reference_asset_ids": [], "name": "x"})]),
        sse_response([], text="被拒绝了，原因是内容政策。我改为原创角色再出一版。"),
    ]
    agent.record_user_message(pid := project["id"], "画米老鼠")
    agent._run(pid, threading.Event())
    state = client.get(f"/api/projects/{pid}/state").get_json()
    cards = [m for m in state["messages"] if m["kind"] == "rejection"]
    assert len(cards) == 1
    assert cards[0]["content"]["prompt"]
    assert state["items"][0]["status"] == "failed"


def test_web_search_sources(client, project, monkeypatch):
    setup_fakes(monkeypatch)
    FakeOpenAI.queue = [
        sse_response([fn_call("web_search", {"query": "苏州博物馆"})]),
        sse_response([], text="搜到了苏州博物馆的资料：https://example.com"),
    ]
    agent.record_user_message(project["id"], "先搜一下苏州博物馆")
    agent._run(project["id"], threading.Event())
    state = client.get(f"/api/projects/{project['id']}/state").get_json()
    proc = [m for m in state["messages"] if m["kind"] == "process" and m["content"]["pkind"] == "search"]
    assert proc[0]["content"]["status"] == "done"
    assert proc[0]["content"]["text"] == "1 个网页"
    assert proc[0]["content"]["sources"][0]["url"] == "https://example.com"


def test_stop_flag(client, project, monkeypatch):
    setup_fakes(monkeypatch)
    stop = threading.Event()
    stop.set()
    agent.record_user_message(project["id"], "你好")
    agent._run(project["id"], stop)
    state = client.get(f"/api/projects/{project['id']}/state").get_json()
    assert not [m for m in state["messages"] if m["kind"] == "process"]


def test_stream_disconnect_shows_retryable_network_error(client, project, monkeypatch):
    import httpx
    setup_fakes(monkeypatch)

    class DisconnectOpenAI(FakeOpenAI):
        def responses_stream(self, input_items, tools=None):
            class Resp:
                status_code = 200
                def iter_lines(self):
                    raise httpx.RemoteProtocolError("incomplete chunked read")
            class CM:
                def __enter__(self):
                    return Resp()
                def __exit__(self, *args):
                    return False
            return CM()

    monkeypatch.setattr(agent, "OpenAIClient", DisconnectOpenAI)
    agent.record_user_message(project["id"], "直接出一张图")
    agent._run_guard(project["id"], {"stop": threading.Event()})
    state = client.get(f"/api/projects/{project['id']}/state").get_json()
    errors = [m for m in state["messages"] if m["kind"] == "error"]
    assert errors[-1]["content"]["text"] == "连接 OpenAI 中断，请点击重试"


def test_share_thinking_persists_summary_and_real_tool_history(client, project, monkeypatch):
    setup_fakes(monkeypatch)
    summary = "我会采用暖色纸张质感和竖版构图，接下来直接生成一张。"
    FakeOpenAI.queue = [
        sse_response([
            fn_call("share_thinking", {"summary": "  " + summary + "  "}, "think1"),
            fn_call("generate_image", {"prompt": "咖啡店海报", "ratio": "1:1", "quality": "low", "n": 1, "reference_asset_ids": [], "name": "海报"}, "gen1"),
        ]),
        sse_response([], text="已生成。"),
    ]
    agent.record_user_message(project["id"], "做一张海报")
    agent._run(project["id"], threading.Event())
    state = client.get(f"/api/projects/{project['id']}/state").get_json()
    thinking = [m for m in state["messages"] if m["kind"] == "process" and m["content"]["pkind"] == "thinking"]
    assert thinking[0]["content"]["summary"] == summary
    assert thinking[0]["content"]["status"] == "done"
    history_items = agent.history(project["id"])
    assert any(i.get("type") == "function_call" and i.get("name") == "share_thinking" for i in history_items)
    output = next(i for i in history_items if i.get("type") == "function_call_output" and i.get("call_id") == "think1")
    assert json.loads(output["output"]) == {"status": "shown"}
    assert any(i["status"] == "ready" for i in state["items"])


def test_thinking_summary_is_trimmed_and_limited(client, project, monkeypatch):
    setup_fakes(monkeypatch)
    FakeOpenAI.queue = [
        sse_response([fn_call("share_thinking", {"summary": " 摘 " * 500})]),
        sse_response([], text="已记录设计方向。"),
    ]
    agent.record_user_message(project["id"], "说说设计方向")
    agent._run(project["id"], threading.Event())
    thinking = db.query_one("SELECT content FROM messages WHERE project_id=? AND kind='process'", (project["id"],))
    summary = json.loads(thinking["content"])["summary"]
    assert len(summary) == 1200
    assert summary.startswith("摘")


def test_agent_generation_stays_on_message_page_after_switch(client, project, monkeypatch):
    setup_fakes(monkeypatch)
    pid = project["id"]
    page1 = project["active_page_id"]
    page2 = client.post(f"/api/projects/{pid}/pages").get_json()["active_page_id"]
    FakeOpenAI.queue = [
        sse_response([fn_call("generate_image", {
            "prompt": "页面归属测试", "ratio": "1:1", "quality": "low", "n": 2,
            "reference_asset_ids": [], "name": "测试",
        })]),
        sse_response([], text="已在原页面生成。"),
    ]
    agent.record_user_message(pid, "生成两张")
    agent._run(pid, threading.Event(), page1)
    assert store.list_items(pid, page2) == []
    items = store.list_items(pid, page1)
    assert len(items) == 2
    assert all(i["page_id"] == page1 and i["status"] == "ready" for i in items)
    assert db.query_one("SELECT * FROM jobs WHERE project_id=?", (pid,))["page_id"] == page1


def test_v02_mock_end_to_end_reference_summary_pages_and_reuse(client, project, monkeypatch):
    setup_fakes(monkeypatch)
    pid = project["id"]
    page1 = project["active_page_id"]
    uploaded = client.post(
        f"/api/projects/{pid}/upload",
        data={"page_id": page1, "file": (io.BytesIO(base64.b64decode(png_b64(64, 64))), "配色参考.png")},
        content_type="multipart/form-data",
    ).get_json()["items"][0]
    reference = store.list_references(pid)[0]
    client.patch(f"/api/references/{reference['id']}", json={"note": "只参考配色"})
    page2 = client.post(f"/api/projects/{pid}/pages").get_json()["active_page_id"]
    FakeOpenAI.queue = [
        sse_response([
            fn_call("share_thinking", {"summary": "我会只参考配色，采用竖版构图，接下来生成一张。"}, "think-e2e"),
            fn_call("generate_image", {
                "prompt": "咖啡店开业海报", "ratio": "2:3", "quality": "low", "n": 1,
                "reference_asset_ids": [uploaded["asset_id"]], "name": "开业海报",
            }, "generate-e2e"),
        ]),
        sse_response([], text="已在原页面生成，可继续复用参考图。"),
    ]
    agent.record_user_message(pid, "参考配色做一张海报", [uploaded["asset_id"]])
    agent._run(pid, threading.Event(), page1)
    assert store.list_items(pid, page2) == []
    generated = [item for item in store.list_items(pid, page1) if item["status"] == "ready" and item["asset"]["source"] == "generated"]
    assert len(generated) == 1
    thinking = [m for m in store.list_messages(pid) if m["content"].get("pkind") == "thinking"]
    assert thinking[0]["content"]["summary"].startswith("我会只参考配色")
    assert "只参考配色" in agent.history(pid)[0]["content"][0]["text"]
    assert len(store.list_references(pid)) == 2
    generated_ref = next(ref for ref in store.list_references(pid) if ref["asset_id"] == generated[0]["asset_id"])
    placed = client.post(f"/api/references/{generated_ref['id']}/place", json={"page_id": page2})
    assert placed.status_code == 201
    assert placed.get_json()["page_id"] == page2
    assert len(store.list_items(pid, page1)) == 2
    assert len(store.list_items(pid, page2)) == 1


def test_agent_edit_failure_stops_without_automatic_paid_retry(client, project, monkeypatch):
    from app.jobs import run_edit
    from app.openai_client import OpenAIError

    pid = project["id"]
    page_id = project["active_page_id"]
    source = client.post(
        f"/api/projects/{pid}/upload",
        data={"page_id": page_id, "file": (io.BytesIO(base64.b64decode(png_b64(64, 64))), "角色.png")},
        content_type="multipart/form-data",
    ).get_json()["items"][0]
    setup_fakes(monkeypatch)

    class FailingImage:
        def edit_images(self, *args, **kwargs):
            raise OpenAIError("网络请求失败，请稍后重试", kind="connect")

    monkeypatch.setattr("app.jobs.get_client", lambda: FailingImage())
    monkeypatch.setattr(agent, "submit_edit", lambda job_id: run_edit(job_id))
    FakeOpenAI.queue = [
        sse_response([fn_call("edit_image", {
            "item_id": source["id"], "instruction": "给角色加上一把剑", "ratio": "auto",
            "quality": "low", "reference_asset_ids": [], "name": "持剑角色",
        })]),
    ]
    agent.record_user_message(pid, "让这个角色配上这把剑")
    agent._run(pid, threading.Event(), page_id)

    state = client.get(f"/api/projects/{pid}/state").get_json()
    assert len([item for item in state["items"] if item["status"] == "failed"]) == 1
    assert db.query_one("SELECT COUNT(*) AS n FROM jobs WHERE project_id=? AND kind='edit'", (pid,))["n"] == 1
    assert any("已停止自动重试" in m["content"].get("text", "") for m in state["messages"] if m["kind"] == "error")
    assert FakeOpenAI.queue == []


def test_agent_retry_reuses_history_without_duplicate_user_message(client, project, monkeypatch):
    setup_fakes(monkeypatch)
    pid = project["id"]
    agent.record_user_message(pid, "让这个角色配上这把剑")
    before = store.list_messages(pid)
    resp = client.post(f"/api/projects/{pid}/retry", json={"page_id": project["active_page_id"]})
    assert resp.status_code == 202
    after = store.list_messages(pid)
    assert len(after) == len(before)
    assert [m["id"] for m in after] == [m["id"] for m in before]


def test_agent_create_generation_keeps_multiple_refs_and_count(client, project, monkeypatch):
    pid = project["id"]
    page_id = project["active_page_id"]
    refs = []
    for index in range(2):
        item = client.post(
            f"/api/projects/{pid}/upload",
            data={"page_id": page_id, "file": (io.BytesIO(base64.b64decode(png_b64(32, 32))), f"ref-{index}.png")},
            content_type="multipart/form-data",
        ).get_json()["items"][0]
        refs.append(item["asset_id"])
    monkeypatch.setattr(agent, "submit_generate", lambda job_id: None)
    item_ids, job_id = agent._create_generation(pid, "系列海报", "1:1", "medium", 2, refs, page_id=page_id)
    job = db.query_one("SELECT * FROM jobs WHERE id=?", (job_id,))
    payload = db.loads(job["payload"], {})
    assert len(item_ids) == 2
    assert payload["n"] == 2
    assert payload["reference_asset_ids"] == refs
    assert len(store.list_items(pid, page_id)) == 4


def test_agent_views_new_image_and_does_not_claim_missing_sword(client, project, monkeypatch):
    setup_fakes(monkeypatch)
    pid = project["id"]
    page_id = project["active_page_id"]
    model_calls = []

    class SwordOpenAI(FakeOpenAI):
        def responses_stream(self, input_items, tools=None):
            model_calls.append(1)
            if len(model_calls) == 1:
                return sse_response([fn_call("generate_image", {
                    "prompt": "一名战士，手持一把清晰可见的长剑",
                    "ratio": "1:1", "quality": "low", "n": 1,
                    "reference_asset_ids": [], "name": "战士",
                }, "generate-sword")])
            if len(model_calls) == 2:
                generation_output = next(
                    item for item in agent.history(pid)
                    if item.get("type") == "function_call_output" and item.get("call_id") == "generate-sword"
                )
                item_id = json.loads(generation_output["output"])["images"][0]["item_id"]
                return sse_response([fn_call("view_image", {"item_id": item_id}, "view-sword")])
            return sse_response([], text="实际画面中没有看到剑，因此不能说剑清晰可见；没有为补剑自动追加出图。")

    monkeypatch.setattr(agent, "OpenAIClient", SwordOpenAI)
    agent.record_user_message(pid, "生成一名持剑战士")
    agent._run(pid, threading.Event(), page_id)

    function_calls = [item for item in agent.history(pid) if item.get("type") == "function_call"]
    assert [call["name"] for call in function_calls] == ["generate_image", "view_image"]
    assert json.loads(function_calls[1]["arguments"])["item_id"]
    view_output = next(item for item in agent.history(pid) if item.get("type") == "function_call_output" and item.get("call_id") == "view-sword")
    assert any(part.get("type") == "input_image" for part in view_output["output"])
    assert len(model_calls) == 3
    assert db.query_one("SELECT COUNT(*) AS n FROM jobs WHERE project_id=? AND kind='generate'", (pid,))["n"] == 1
    final_text = [m for m in store.list_messages(pid) if m["kind"] == "text"][-1]["content"]["text"]
    assert "没有看到剑" in final_text
    assert "剑清晰可见" in final_text
