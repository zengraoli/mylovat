import base64
import io
import json
import threading

from PIL import Image

from app import agent, store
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

    def generate_images(self, prompt, size, quality, n, reference_paths=None):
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
    monkeypatch.setattr(agent, "start_agent", lambda pid: True)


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
    # 提问后本轮结束，没有出图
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
    assert store.get_project(pid)["ask_count"] == 0  # 出图成功清零
    texts = [m for m in state["messages"] if m["kind"] == "text" and m["role"] == "assistant"]
    assert any("海报已生成" in (m["content"]["text"] or "") for m in texts)
    proc = [m for m in state["messages"] if m["kind"] == "process" and m["content"]["pkind"] == "generate"]
    assert proc and proc[0]["content"]["status"] == "done"
    assert proc[0]["content"]["asset_ids"]
    # 自动命名（后台线程，轮询等待）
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
    item = state["items"][0]
    assert item["status"] == "failed"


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
    # 停止时不再调用模型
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
