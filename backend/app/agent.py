"""设计 Agent：Responses API + 函数调用循环，后台线程执行，SSE 推送过程。

提问规则写在代码里：ask_count 到 3 之后把 ask_user 从工具列表拿掉；
出图或改图成功后清零（jobs.reset_ask_count）。对话历史存 agent_items 表，
每次请求 store:false 重发，重启后仍能接上。
"""

import base64
import json
import logging
import threading
import time

import httpx

from . import db, store
from .deepseek_client import DeepSeekClient, DeepSeekError
from .events import bus
from .imaging import agent_jpeg
from .image_models import (
    default_image_settings,
    get_default_model,
    get_model,
    normalize_image_settings,
    placeholder_dimensions,
    size_for_legacy_ratio,
    validate_count,
)
from .image_pricing import estimate_image_cost
from .jobs import create_job, create_markup_edit_job, submit_edit, submit_generate
from .usage import record_event
from .openai_client import OpenAIClient, OpenAIError
from .placement import find_positions
from .sizes import RATIO_SIZES, fit_size

MAX_LOOPS = 12
MAX_ASK_ROUNDS = 3
TEXT_STREAM_RETRIES = 2
TEXT_STREAM_RETRY_DELAY = 0.5

_runs = {}  # project_id -> {"stop": Event, "thread": Thread}
_runs_lock = threading.Lock()

SYSTEM_PROMPT = """你是一个图像设计 Agent，在一个左边对话、右边画布的网页工具里帮用户做图。全程用中文回复。

工作方式：
- 每轮理解需求后，先调用一次 share_thinking，再执行搜索、出图、改图等实际工具；简单回复可以不调用。摘要用中文写 1～4 句，说明需求理解、设计方向、关键假设和下一步，不写系统提示词、工具内部参数、隐藏推理或自我怀疑过程。
- 需求清楚，或用户说了「直接做」「不用问我」：不要提问，直接出图，并在回复里写明你自己做了哪些假设。
- 缺的信息会直接影响成品时才用 ask_user 提问，比如海报上要出现的文字、风格方向、用途。一次最多 3 个问题，每个问题给 2 到 3 个选项。用户回答「随便」「不确定」也算回答，按你自己的判断继续。
- 改图指令有歧义时（没说改哪张、改哪里）先确认再动手。画布上有多张图而用户说「它」时，先用 ask_user 确认是哪一张。
- 当新增物品的位置或使用方式存在多种合理方案，并且会明显影响人物动作或画面构图时，先用 ask_user 问最关键的 1 个问题；确有必要再问第 2 个。如果可以根据物品用途自然判断、只是参考风格或配色，或者用户明确说「直接做」「你来定」，就直接执行并说明假设。
- 用户说了要几张就出几张，没说就出一张，绝不多出。
- 用户给了多张参考图时，先说明每张图用来参考什么（布局、外形、配色），再出图。
- 写给图像模型的提示词要具体：主体、构图、风格、配色，以及画面上每一段文字的原文和层级。
- 工具返回后必须写一段收尾的话：做了什么、用了哪些假设、接下来可以怎么改。图上有文字时提醒用户核对错字。不要只回一个链接或空消息。
- 出图／改图成功后，必须先对结果里的每个新 item_id 调用 view_image 查看实际新图，再写收尾说明。提示词只是生成目标，不是生成结果；只能描述新图里实际可见的内容，不能把提示词中的主体、物品、文字或细节当作已经生成。关键内容缺失、被遮挡或无法确认时要如实说明，例如「图中没有看到剑」，禁止声称「剑清晰可见」。查看图片和收尾时不得自动追加 generate_image 或 edit_image；只有用户明确提出新的出图／改图需求才能再次调用。
- 被内容政策拒绝（moderation_blocked）后：说明原因，给一个合规的替代方案并直接出一版。同一个请求不要换着说法反复重试，替代方案再被拒绝就停下。
- 用了 web_search 或 read_url 就在回复里列出来源链接。
- 需要看图时用 view_image；需要知道画布上有什么时用 list_canvas。
- 用户消息带图片标注时，原图、透明标注层和编号说明会一起提供。需要执行这些修改时调用 edit_annotated_image，只能使用当前消息关联的 annotation_id，不得改用普通 edit_image 代替；出图后仍须 view_image 再按真实结果收尾。
"""


def available_tools(ask_count, model_id=None):
    generate_image, edit_image = image_tool_schemas(model_id or get_default_model())
    tools = [SHARE_THINKING, ASK_USER, OFFER_SAMPLE, generate_image, edit_image, EDIT_ANNOTATED_IMAGE, WEB_SEARCH, READ_URL, LIST_CANVAS, VIEW_IMAGE]
    if not get_model(model_id or get_default_model())["supports_markup"]:
        tools = [tool for tool in tools if tool["name"] != "edit_annotated_image"]
    if ask_count >= MAX_ASK_ROUNDS:
        tools = [t for t in tools if t["name"] != "ask_user"]
    return tools


def is_running(pid):
    with _runs_lock:
        return pid in _runs


def stop_agent(pid):
    with _runs_lock:
        run = _runs.get(pid)
        if run:
            run["stop"].set()
            return True
    return False


def start_agent(pid, page_id=None, image_settings=None, message_id=None):
    with _runs_lock:
        if pid in _runs:
            return False
        project = store.get_project(pid)
        settings = image_settings or db.loads(project["image_settings"], None) or default_image_settings()
        run = {"stop": threading.Event(), "page_id": page_id or project["active_page_id"], "image_settings": settings, "message_id": message_id}
        t = threading.Thread(target=_run_guard, args=(pid, run), daemon=True, name=f"agent-{pid[:8]}")
        run["thread"] = t
        _runs[pid] = run
    t.start()
    return True


def _run_guard(pid, run):
    try:
        _run(pid, run["stop"], run.get("page_id"), run.get("image_settings"), run.get("message_id"))
    except OpenAIError as exc:
        logging.getLogger(__name__).warning("Agent 调用失败，project_id=%s，错误类型=%s", pid, type(exc).__name__)
        store.add_message(pid, "assistant", "error", {"text": exc.user_message})
    except DeepSeekError as exc:
        logging.getLogger(__name__).warning("DeepSeek 调用失败，project_id=%s", pid)
        store.add_message(pid, "assistant", "error", {"text": str(exc)})
    except Exception:
        logging.getLogger(__name__).exception("Agent 运行异常，project_id=%s", pid)
        store.add_message(pid, "assistant", "error", {"text": "Agent 运行出错，请重试"})
    finally:
        with _runs_lock:
            _runs.pop(pid, None)
        bus.publish(pid, "agent.status", {"running": False})


# ---------- 历史 ----------

def history(pid):
    rows = db.query("SELECT item FROM agent_items WHERE project_id=? ORDER BY seq", (pid,))
    return [json.loads(r["item"]) for r in rows]


def append_history(pid, items):
    for item in items:
        row = db.query_one("SELECT COALESCE(MAX(seq),0)+1 AS seq FROM agent_items WHERE project_id=?", (pid,))
        db.execute(
            "INSERT INTO agent_items (id, project_id, seq, item, created_at) VALUES (?,?,?,?,?)",
            (db.new_id(), pid, row["seq"], json.dumps(item, ensure_ascii=False), db.now()),
        )


def record_user_message(pid, text, ref_asset_ids=None, image_settings=None, annotation_id=None, page_id=None):
    """保存用户消息（展示 + Agent 历史），引用图与用途说明按相同顺序发给模型。"""
    valid_refs = []
    for aid in ref_asset_ids or []:
        asset = store.get_asset(aid)
        if asset and asset["project_id"] == pid and aid not in valid_refs:
            valid_refs.append(aid)
    annotation = store.get_annotation(annotation_id) if annotation_id else None
    if annotation_id and (not annotation or annotation["project_id"] != pid or (page_id and annotation["page_id"] != page_id)):
        raise ValueError("图片标注不存在或不属于当前页面")
    content_data = {"text": text, "refs": valid_refs}
    if image_settings:
        content_data["image_settings"] = image_settings
    if annotation:
        content_data["annotation_id"] = annotation["id"]
        content_data["annotation"] = store.annotation_to_dict(annotation)
    message = store.add_message(pid, "user", "text", content_data)
    notes = store.reference_notes(pid, valid_refs)
    ref_note = "".join(
        f"\n（用户引用图片 {index}，asset_id={aid}，用途说明={notes.get(aid) or '未填写'}）"
        for index, aid in enumerate(valid_refs, 1)
    )
    if annotation:
        numbered = "\n".join(f"{comment['number']}. {comment['instruction']}" for comment in annotation["comments"])
        ref_note += f"\n（用户附加图片标注 annotation_id={annotation['id']}。修改说明：\n{numbered}\n需要执行时调用 edit_annotated_image。）"
    content = [{"type": "input_text", "text": text + ref_note}]
    for aid in valid_refs:
        asset = store.get_asset(aid)
        b64 = base64.b64encode(agent_jpeg(store.asset_path(asset))).decode()
        content.append({"type": "input_image", "image_url": f"data:image/jpeg;base64,{b64}"})
    if annotation:
        source = store.get_item(annotation["source_item_id"])
        asset = store.get_asset(source["asset_id"])
        if asset["id"] not in valid_refs:
            b64 = base64.b64encode(agent_jpeg(store.asset_path(asset))).decode()
            content.append({"type": "input_image", "image_url": f"data:image/jpeg;base64,{b64}"})
        markup_b64 = base64.b64encode(store.annotation_path(annotation).read_bytes()).decode()
        content.append({"type": "input_image", "image_url": f"data:image/png;base64,{markup_b64}"})
    append_history(pid, [{"role": "user", "content": content}])
    return message


# ---------- 主循环 ----------

def _run(pid, stop, page_id=None, image_settings=None, message_id=None):
    bus.publish(pid, "agent.status", {"running": True})
    project = store.get_project(pid)
    latest = db.query_one("SELECT * FROM messages WHERE project_id=? AND role='user' ORDER BY seq DESC LIMIT 1", (pid,))
    message_id = message_id or (latest["id"] if latest else None)
    if image_settings is None:
        image_settings = (db.loads(latest["content"], {}).get("image_settings") if latest else None)
    image_settings = image_settings or db.loads(project["image_settings"], None) or default_image_settings()
    page_id = page_id or project["active_page_id"]
    if project and project["name"] == "未命名项目":
        threading.Thread(target=_name_project, args=(pid,), daemon=True).start()

    client = OpenAIClient()
    ds = DeepSeekClient()
    for _ in range(MAX_LOOPS):
        if stop.is_set():
            return
        ask_count = store.get_project(pid)["ask_count"]
        thinking = store.add_message(pid, "assistant", "process", {"pkind": "thinking", "status": "running", "text": "思考中…"})
        try:
            output_items, streamed_text = _call_model(pid, client, thinking, stop, image_settings["model"], page_id, message_id)
        except Exception:
            store.update_message(thinking["id"], {"pkind": "thinking", "status": "done", "text": "思考完成"})
            raise
        append_history(pid, output_items)
        if stop.is_set():
            return
        calls = [it for it in output_items if it.get("type") == "function_call"]
        if not calls:
            if not streamed_text:
                store.add_message(pid, "assistant", "text", {"text": "已完成。如果需要调整，告诉我具体要改哪里。"})
            return

        end_after = False
        failed_task = False
        pending = []  # 一次返回多个出图/改图调用时，先放所有占位框再统一等待
        for call in calls:
            if stop.is_set():
                return
            name = call["name"]
            args = json.loads(call.get("arguments") or "{}")
            if name == "share_thinking":
                summary = str(args.get("summary") or "").strip()[:1200]
                if summary:
                    latest = store.get_message(thinking["id"])
                    store.update_message(thinking["id"], {**latest["content"], "summary": summary})
                append_history(pid, [{
                    "type": "function_call_output", "call_id": call["call_id"],
                    "output": json.dumps({"status": "shown"}, ensure_ascii=False),
                }])
                continue
            if name in ("generate_image", "edit_image", "edit_annotated_image"):
                if name == "generate_image":
                    task = _tool_generate(pid, args, stop, page_id, image_settings)
                elif name == "edit_image":
                    task = _tool_edit(pid, args, stop, page_id, image_settings)
                else:
                    task = _tool_annotated_edit(pid, args, stop, page_id, image_settings, message_id)
                if "job_id" in task:
                    pending.append((call, task))
                else:
                    failed_task = failed_task or task.get("status") == "failed"
                    append_history(pid, [{"type": "function_call_output", "call_id": call["call_id"], "output": json.dumps(task, ensure_ascii=False)}])
                continue
            output, end = _dispatch(pid, client, ds, call, name, args, stop, page_id, image_settings, message_id)
            append_history(pid, [{"type": "function_call_output", "call_id": call["call_id"], "output": output}])
            end_after = end_after or end
        if pending:
            _wait_jobs(pid, [t["job_id"] for _, t in pending], stop)
            for call, task in pending:
                result = _generation_result(pid, task["proc_id"], task["job_id"], task["item_ids"], [])
                failed_task = failed_task or result.get("status") == "failed"
                append_history(pid, [{"type": "function_call_output", "call_id": call["call_id"], "output": json.dumps(result, ensure_ascii=False)}])
        if failed_task:
            store.add_message(pid, "assistant", "error", {
                "text": "本次图像任务失败，已停止自动重试。请根据失败提示处理后，点击失败卡片上的「重试」。"
            })
            return
        if end_after:
            return
    store.add_message(pid, "assistant", "text", {"text": "这一轮步骤较多，先到这里。需要继续的话直接说。"})


def _call_model(pid, client, thinking, stop, model_id=None, page_id=None, message_id=None):
    """流式调用文本模型；仅在工具调用执行前重试网络中断。"""
    input_items = [{"role": "developer", "content": SYSTEM_PROMPT}] + history(pid)
    ask_count = store.get_project(pid)["ask_count"]
    tools = available_tools(ask_count, model_id or get_default_model())
    assistant_msg = None
    logger = logging.getLogger(__name__)

    for attempt in range(TEXT_STREAM_RETRIES + 1):
        text_parts = []
        first_event = False
        output_items = []
        stage = "connect"
        try:
            with client.responses_stream(input_items, tools) as resp:
                if resp.status_code != 200:
                    resp.read()
                    raise OpenAIError(f"文本模型请求失败（HTTP {resp.status_code}）", status=resp.status_code)
                stage = "stream"
                for line in resp.iter_lines():
                    if stop.is_set():
                        break
                    if not line or not line.startswith("data:"):
                        continue
                    data = line[5:].strip()
                    if not data:
                        continue
                    try:
                        event = json.loads(data)
                    except ValueError:
                        continue
                    etype = event.get("type", "")
                    if etype == "response.output_text.delta":
                        if not first_event:
                            first_event = True
                            store.update_message(thinking["id"], {"pkind": "thinking", "status": "done", "text": "思考完成"})
                        text_parts.append(event.get("delta", ""))
                        if assistant_msg is None:
                            assistant_msg = store.add_message(pid, "assistant", "text", {"text": "".join(text_parts)})
                        else:
                            store.update_message(assistant_msg["id"], {"text": "".join(text_parts)})
                    elif etype in ("response.completed", "response.incomplete", "response.failed"):
                        response = event.get("response", {})
                        output_items = response.get("output", [])
                        record_event(
                            pid, page_id=page_id, message_id=message_id, operation="agent_text",
                            model=getattr(client, "text_model", None), provider_request_id=response.get("id"),
                            status={"response.completed": "succeeded", "response.incomplete": "incomplete", "response.failed": "failed"}[etype],
                            usage=response.get("usage"), kind="agent_text",
                        )
            if not first_event:
                store.update_message(thinking["id"], {"pkind": "thinking", "status": "done", "text": "思考完成"})
            return output_items, "".join(text_parts)
        except (httpx.HTTPError, OpenAIError) as exc:
            record_event(
                pid, page_id=page_id, message_id=message_id, operation="agent_text",
                model=getattr(client, "text_model", None), status="failed", kind="agent_text",
            )
            retryable = isinstance(exc, httpx.HTTPError) or exc.kind in ("connect", "timeout")
            if not retryable:
                raise
            if isinstance(exc, OpenAIError):
                error = exc
            elif isinstance(exc, httpx.TimeoutException):
                error = OpenAIError("OpenAI 请求超时，请稍后点重试", kind="timeout")
            else:
                error = OpenAIError("连接 OpenAI 中断，请点击重试", kind="connect")
            if attempt >= TEXT_STREAM_RETRIES or stop.is_set():
                logger.warning(
                    "OpenAI 文本流最终失败，project_id=%s，阶段=%s，异常类型=%s",
                    pid, stage, type(exc).__name__,
                )
                raise error from exc
            logger.warning(
                "OpenAI 文本流中断，准备重试，project_id=%s，阶段=%s，attempt=%s/%s，异常类型=%s",
                pid, stage, attempt + 1, TEXT_STREAM_RETRIES, type(exc).__name__,
            )
            if assistant_msg is not None:
                store.update_message(assistant_msg["id"], {"text": ""})
            time.sleep(TEXT_STREAM_RETRY_DELAY * (attempt + 1))

    raise OpenAIError("连接 OpenAI 中断，请点击重试", kind="connect")


def _dispatch(pid, client, ds, call, name, args, stop, page_id=None, image_settings=None, message_id=None):
    """执行一个工具调用，返回 (output, end_loop)。"""
    if name == "ask_user":
        questions = args.get("questions", [])[:3]
        for q in questions:
            q["options"] = q.get("options", [])[:3]
        db.execute("UPDATE projects SET ask_count=ask_count+1 WHERE id=?", (pid,))
        store.add_message(pid, "assistant", "questions", {"questions": questions, "status": "waiting"})
        return json.dumps({"status": "waiting_user", "note": "问题卡片已展示，等用户回答后继续"}, ensure_ascii=False), True

    if name == "offer_sample":
        store.add_message(pid, "assistant", "sample", {"assumptions": args.get("assumptions", []), "status": "waiting"})
        return json.dumps({"status": "waiting_user", "note": "已建议先出示例，等用户确认"}, ensure_ascii=False), True

    if name == "generate_image":
        result = _tool_generate(pid, args, stop, page_id, image_settings)
        return json.dumps(result, ensure_ascii=False), False

    if name == "edit_image":
        result = _tool_edit(pid, args, stop, page_id, image_settings)
        return json.dumps(result, ensure_ascii=False), False

    if name == "edit_annotated_image":
        result = _tool_annotated_edit(pid, args, stop, page_id, image_settings, message_id)
        return json.dumps(result, ensure_ascii=False), False

    if name == "web_search":
        return _tool_search(pid, ds, args, page_id, message_id), False

    if name == "read_url":
        return _tool_read_url(pid, ds, args, page_id, message_id), False

    if name == "list_canvas":
        items = store.list_items(pid, page_id)
        lines = []
        for i, it in enumerate(items, 1):
            if it["status"] != "ready" or not it.get("asset"):
                continue
            a = it["asset"]
            lines.append(f"{i}. item_id={it['id']} asset_id={it['asset_id']} 名称={it['name']} 尺寸={a['width']}x{a['height']} 来源={a['source']} 提示词={a.get('prompt') or '无'}")
        return json.dumps({"items": lines or ["画布上还没有图片"]}, ensure_ascii=False), False

    if name == "view_image":
        it = store.get_item(args.get("item_id", ""))
        if not it or not it["asset_id"] or (page_id and it["page_id"] != page_id):
            return json.dumps({"error": "没找到这张图，先用 list_canvas 查编号"}, ensure_ascii=False), False
        a = store.get_asset(it["asset_id"])
        b64 = base64.b64encode(agent_jpeg(store.asset_path(a))).decode()
        output = [
            {"type": "input_text", "text": f"图片 {it['name']}（{a['width']}x{a['height']}）："},
            {"type": "input_image", "image_url": f"data:image/jpeg;base64,{b64}"},
        ]
        return output, False

    return json.dumps({"error": f"未知工具 {name}"}), False


# ---------- 出图 / 改图工具 ----------

def _wait_jobs(pid, job_ids, stop):
    while True:
        rows = [db.query_one("SELECT status FROM jobs WHERE id=?", (j,)) for j in job_ids]
        if all(r and r["status"] in ("succeeded", "failed") for r in rows):
            return
        if stop.wait(0.2):
            # 用户停止：不再等待，已发出的请求不自动重发
            return


def _tool_generate(pid, args, stop, page_id=None, image_settings=None):
    prompt = args.get("prompt", "")
    if not isinstance(prompt, str) or not prompt.strip():
        return {"status": "failed", "error": "提示词不能为空"}
    run_settings = image_settings or db.loads(store.get_project(pid)["image_settings"], None) or default_image_settings()
    try:
        n = validate_count(args.get("n", 1))
        model = run_settings["model"]
        size = args.get("size")
        if size is None:
            size = size_for_legacy_ratio(model, args["ratio"]) if "ratio" in args else run_settings["size"]
        settings = normalize_image_settings(model, {
            "quality": args.get("quality") or run_settings.get("quality"),
            "complexity": args.get("complexity") if "complexity" in args else run_settings.get("complexity"),
            "size": size,
        }, operation="agent_generate")
    except (ValueError, TypeError) as exc:
        return {"status": "failed", "error": str(exc)}
    refs = []
    for aid in args.get("reference_asset_ids", []):
        asset = store.get_asset(aid)
        if asset and asset["project_id"] == pid and aid not in refs:
            refs.append(aid)
    proc = store.add_message(pid, "assistant", "process", {"pkind": "generate", "status": "running", "text": "正在生成图片", "item_ids": []})
    item_ids, job_id = _create_generation(
        pid, prompt, settings["ratio"], settings["quality"], n, refs, args.get("name"), page_id,
        size=settings["size"], complexity=settings["complexity"], model=model,
    )
    store.update_message(proc["id"], {"pkind": "generate", "status": "running", "text": "正在生成图片", "item_ids": item_ids})
    return {"proc_id": proc["id"], "job_id": job_id, "item_ids": item_ids}


def _create_generation(pid, prompt, ratio, quality, n, refs, name=None, page_id=None, size=None, complexity=None, model=None):
    project = store.get_project(pid)
    page_id = page_id or project["active_page_id"]
    model = model or db.loads(project["image_settings"], {}).get("model") or get_default_model()
    settings = normalize_image_settings(model, {
        "quality": quality,
        "complexity": complexity,
        "size": size or size_for_legacy_ratio(model, ratio),
    }, operation="agent_generate")
    n = validate_count(n)
    reference_notes = store.reference_notes(pid, refs)
    w, h = placeholder_dimensions(settings["size"])
    cost_estimate = estimate_image_cost(
        model, settings["quality"], settings["size"], settings["complexity"], n,
        operation="agent_generate",
    )
    payload = {
        "prompt": prompt, **settings, "n": n,
        "reference_asset_ids": refs, "reference_notes": reference_notes,
        "origin": "agent", "cost_estimate": cost_estimate,
    }
    positions = find_positions(store.item_rects(pid, page_id), [(w, h)] * n)
    item_ids = []
    for x, y in positions:
        it = store.create_item(
            pid, x, y, w, h, status="generating",
            name=name or prompt[:16], page_id=page_id, payload=payload,
        )
        item_ids.append(it["id"])
    job_id = create_job(pid, "generate", item_ids, payload, page_id=page_id)
    submit_generate(job_id)
    return item_ids, job_id


def _generation_result(pid, proc_id, job_id, item_ids, refs):
    job = db.query_one("SELECT * FROM jobs WHERE id=?", (job_id,))
    ok = job["status"] == "succeeded"
    results = []
    for iid in item_ids:
        it = store.get_item(iid)
        if it and it["status"] == "ready":
            results.append({"item_id": iid, "asset_id": it["asset_id"], "name": it["name"]})
    store.update_message(proc_id, {
        "pkind": "generate", "status": "done" if ok else "failed",
        "text": "正在生成图片", "item_ids": item_ids,
        "asset_ids": [r["asset_id"] for r in results],
    })
    if ok:
        return {"status": "success", "images": results, "note": "图片已放到画布上。必须先用 view_image 逐张查看这些新 item_id，再按实际画面收尾；不要把提示词目标当作结果，不要自动追加出图或改图"}
    moderation = job["error"] == "moderation_blocked"
    if moderation:
        job_payload = db.loads(job["payload"], {})
        store.add_message(pid, "assistant", "rejection", {
            "text": "请求被图像模型的内容政策拒绝，本次操作未产生图片。",
            "prompt": job_payload.get("prompt", ""),
        })
        return {"status": "moderation_blocked", "note": "向用户说明原因，给一个合规的替代方案并直接出一版；不要换说法重试同一个请求"}
    return {"status": "failed", "error": job["error"] or "生成失败"}


def _tool_edit(pid, args, stop, page_id=None, image_settings=None):
    project = store.get_project(pid)
    page_id = page_id or project["active_page_id"]
    source_item = store.get_item(args.get("item_id", ""))
    if not source_item or not source_item["asset_id"] or source_item["page_id"] != page_id:
        return {"status": "failed", "error": "没找到要改的图，先用 list_canvas 查一遍"}
    source_asset = store.get_asset(source_item["asset_id"])
    instruction = args.get("instruction", "")
    if not isinstance(instruction, str) or not instruction.strip():
        return {"status": "failed", "error": "修改说明不能为空"}
    run_settings = image_settings or db.loads(project["image_settings"], None) or default_image_settings()
    model = run_settings["model"]
    ratio = args.get("ratio") or "auto"
    original_size = "{}x{}".format(*fit_size(source_asset["width"], source_asset["height"]))
    try:
        size = args.get("size")
        if size is None:
            size = size_for_legacy_ratio(model, ratio) if ratio != "auto" else original_size
        tool = "expand" if ratio != "auto" or (size != "auto" and size != original_size) else "quick"
        settings = normalize_image_settings(model, {
            "quality": args.get("quality") or run_settings.get("quality"),
            "complexity": args.get("complexity"),
            "size": size,
        }, operation=tool)
        if tool == "expand" and settings["size"] == "auto":
            raise ValueError("扩图需要明确的目标尺寸")
    except ValueError as exc:
        return {"status": "failed", "error": str(exc)}
    refs = []
    for aid in args.get("reference_asset_ids", []):
        asset = store.get_asset(aid)
        if asset and asset["project_id"] == pid and aid not in refs:
            refs.append(aid)
    reference_notes = store.reference_notes(pid, refs)
    proc = store.add_message(pid, "assistant", "process", {"pkind": "generate", "status": "running", "text": "正在修改图片", "item_ids": []})
    w, h = placeholder_dimensions(settings["size"])
    cost_estimate = estimate_image_cost(
        model, settings["quality"], settings["size"], settings["complexity"], 1,
        operation=tool,
    )
    payload = {
        "tool": tool, "instruction": instruction, **settings, "n": 1,
        "source_item_id": source_item["id"],
        "reference_asset_ids": refs, "reference_notes": reference_notes,
        "origin": "agent", "blur_asset_id": source_item["asset_id"],
        "cost_estimate": cost_estimate,
    }
    x, y = find_positions(store.item_rects(pid, page_id), [(w, h)], near=source_item)[0]
    item = store.create_item(
        pid, x, y, w, h, status="generating", name=f"{source_item['name']} · 修改",
        page_id=page_id, payload=payload,
    )
    store.update_message(proc["id"], {"pkind": "generate", "status": "running", "text": "正在修改图片", "item_ids": [item["id"]]})
    job_id = create_job(pid, "edit", [item["id"]], payload, page_id=page_id)
    submit_edit(job_id)
    _wait_jobs(pid, [job_id], stop)
    return _generation_result(pid, proc["id"], job_id, [item["id"]], refs)


def _tool_annotated_edit(pid, args, stop, page_id=None, image_settings=None, message_id=None):
    annotation_id = args.get("annotation_id", "")
    message = store.get_message(message_id) if message_id else None
    if not message:
        message = db.query_one("SELECT * FROM messages WHERE project_id=? AND role='user' ORDER BY seq DESC LIMIT 1", (pid,))
        if message:
            message["content"] = db.loads(message["content"], {})
    if not message or message["project_id"] != pid or message["content"].get("annotation_id") != annotation_id:
        return {"status": "failed", "error": "只能使用当前用户消息关联的图片标注"}
    annotation = store.get_annotation(annotation_id)
    if not annotation or annotation["project_id"] != pid or annotation["page_id"] != page_id:
        return {"status": "failed", "error": "图片标注不属于当前项目页面"}
    proc = store.add_message(pid, "assistant", "process", {"pkind": "generate", "status": "running", "text": "正在按编号标注修改图片", "item_ids": []})
    try:
        item, job_id = create_markup_edit_job(annotation, image_settings or default_image_settings(), origin="agent")
    except ValueError as exc:
        store.update_message(proc["id"], {"pkind": "generate", "status": "failed", "text": "标注修改失败", "item_ids": []})
        return {"status": "failed", "error": str(exc)}
    store.update_message(proc["id"], {"pkind": "generate", "status": "running", "text": "正在按编号标注修改图片", "item_ids": [item["id"]]})
    _wait_jobs(pid, [job_id], stop)
    return _generation_result(pid, proc["id"], job_id, [item["id"]], [])


def _tool_search(pid, ds, args, page_id=None, message_id=None):
    proc = store.add_message(pid, "assistant", "process", {"pkind": "search", "status": "running", "text": "正在联网搜索", "sources": []})
    try:
        resp = ds.search(args.get("query", ""), count=8)
    except DeepSeekError as exc:
        record_event(pid, page_id=page_id, message_id=message_id, provider="deepseek", operation="web_search", status="failed", kind="deepseek_tool")
        store.update_message(proc["id"], {"pkind": "search", "status": "failed", "text": "搜索失败", "sources": []})
        return json.dumps({"error": str(exc)}, ensure_ascii=False)
    record_event(pid, page_id=page_id, message_id=message_id, provider="deepseek", operation="web_search", usage=resp.get("usage"), kind="deepseek_tool")
    results = resp.get("results", [])
    sources = [{"title": r.get("title", ""), "url": r.get("url", ""), "site": r.get("site_name", "")} for r in results]
    store.update_message(proc["id"], {"pkind": "search", "status": "done", "text": f"{len(sources)} 个网页", "sources": sources})
    slim = [{"title": r.get("title"), "url": r.get("url"), "snippet": r.get("snippet"), "summary": r.get("summary")} for r in results]
    return json.dumps({"results": slim}, ensure_ascii=False)[:12000]


def _tool_read_url(pid, ds, args, page_id=None, message_id=None):
    try:
        resp = ds.fetch(args.get("url", ""))
    except DeepSeekError as exc:
        record_event(pid, page_id=page_id, message_id=message_id, provider="deepseek", operation="read_url", status="failed", kind="deepseek_tool")
        return json.dumps({"error": str(exc)}, ensure_ascii=False)
    record_event(pid, page_id=page_id, message_id=message_id, provider="deepseek", operation="read_url", usage=resp.get("usage"), kind="deepseek_tool")
    content = (resp.get("content") or "")[:6000]
    return json.dumps({"title": resp.get("title", ""), "content": content}, ensure_ascii=False)


# ---------- 项目命名 ----------

def _name_project(pid):
    rows = db.query("SELECT * FROM messages WHERE project_id=? AND role='user' ORDER BY seq LIMIT 1", (pid,))
    if not rows:
        return
    first = db.loads(rows[0]["content"], {}).get("text", "")
    name = first.strip().split("\n")[0][:12] or "未命名项目"
    try:
        client = OpenAIClient()
        resp = client.responses([{
            "role": "user",
            "content": f"给这个设计需求起一个项目名，不超过 12 个字，只回复名字本身，不要标点：{first[:200]}",
        }])
        project = store.get_project(pid)
        record_event(
            pid, page_id=project["active_page_id"], message_id=rows[0]["id"], operation="agent_name",
            model=getattr(client, "text_model", None), provider_request_id=resp.get("id"), usage=resp.get("usage"), kind="agent_text",
        )
        text = _extract_text(resp).strip().strip("。！？\"' ")
        if text:
            name = text[:12]
    except Exception:
        pass
    store.rename_project(pid, name)
    bus.publish(pid, "project.renamed", {"id": pid, "name": store.get_project(pid)["name"]})


def _extract_text(resp):
    for item in resp.get("output", []):
        if item.get("type") == "message":
            for c in item.get("content", []):
                if c.get("type") == "output_text":
                    return c.get("text", "")
    return ""


# ---------- 工具 schema（strict） ----------

def _fn(name, description, properties, required):
    return {
        "type": "function",
        "name": name,
        "description": description,
        "strict": True,
        "parameters": {
            "type": "object",
            "properties": properties,
            "required": required,
            "additionalProperties": False,
        },
    }


SHARE_THINKING = _fn(
    "share_thinking", "向用户展示简短的中文设计理解和下一步工作说明，不是内部推理记录",
    {"summary": {"type": "string"}},
    ["summary"],
)
ASK_USER = _fn(
    "ask_user", "需求不清楚时向用户提问，一次 1 到 3 个问题，每个 2 到 3 个选项。调用后本轮结束，等用户回答。",
    {
        "questions": {
            "type": "array",
            "items": {
                "type": "object",
                "properties": {
                    "question": {"type": "string"},
                    "options": {"type": "array", "items": {"type": "string"}},
                },
                "required": ["question", "options"],
                "additionalProperties": False,
            },
        }
    },
    ["questions"],
)
OFFER_SAMPLE = _fn(
    "offer_sample", "追问多轮仍不明确时，列出当前假设，请用户确认是否先出一版示例。",
    {"assumptions": {"type": "array", "items": {"type": "string"}}},
    ["assumptions"],
)
def image_tool_schemas(model_id):
    model = get_model(model_id)
    ratios = list(RATIO_SIZES) + ["auto", "custom"]
    generate_properties = {
        "prompt": {"type": "string", "description": "写给图像模型的具体提示词"},
        "ratio": {"type": "string", "enum": ratios},
        "size": {"type": "string", "description": "最终输出尺寸，auto 或 WIDTHxHEIGHT；预设比例必须填写对应尺寸"},
        "quality": {"type": "string", "enum": model["qualities"]},
        "n": {"type": "integer", "minimum": 1, "maximum": 4},
        "reference_asset_ids": {"type": "array", "items": {"type": "string"}, "description": "参考图的 asset id"},
        "name": {"type": "string", "description": "图片名称"},
    }
    edit_properties = {
        "item_id": {"type": "string", "description": "画布元素 id，从 list_canvas 或用户引用获得"},
        "instruction": {"type": "string", "description": "先写必须保持的内容，再写需要修改的区域或目标"},
        "ratio": {"type": "string", "enum": ratios, "description": "扩图的新比例，不扩图用 auto"},
        "size": {"type": "string", "description": "最终输出尺寸，auto 或 WIDTHxHEIGHT；扩图必须明确尺寸"},
        "quality": {"type": "string", "enum": model["qualities"]},
        "reference_asset_ids": {"type": "array", "items": {"type": "string"}},
        "name": {"type": "string"},
    }
    generate_required = ["prompt", "ratio", "size", "quality", "n", "reference_asset_ids", "name"]
    edit_required = ["item_id", "instruction", "ratio", "size", "quality", "reference_asset_ids", "name"]
    if model["complexities"]:
        generate_properties["complexity"] = {"type": "string", "enum": model["complexities"]}
        edit_properties["complexity"] = {"type": "string", "enum": model["complexities"]}
        generate_required.append("complexity")
        edit_required.append("complexity")
    return (
        _fn(
            "generate_image", "出一张或一组图。张数严格按用户要求，没说就 1 张。模型由本轮设置固定，不可切换。",
            generate_properties, generate_required,
        ),
        _fn(
            "edit_image", "改画布上的一张图，结果是新图。需要扩图时传新比例和最终 size。模型由本轮设置固定，不可切换。",
            edit_properties, edit_required,
        ),
    )
EDIT_ANNOTATED_IMAGE = _fn(
    "edit_annotated_image", "按当前用户消息中的透明编号标注修改原图，结果为新图。模型和参数沿用本轮消息快照。",
    {"annotation_id": {"type": "string", "description": "当前用户消息关联的 annotation_id"}},
    ["annotation_id"],
)
WEB_SEARCH = _fn(
    "web_search", "联网搜索文字资料。",
    {"query": {"type": "string"}},
    ["query"],
)
READ_URL = _fn(
    "read_url", "读一个网页的正文。",
    {"url": {"type": "string"}},
    ["url"],
)
LIST_CANVAS = _fn("list_canvas", "列出画布上的图片：编号、名称、尺寸、来源、提示词。", {}, [])
VIEW_IMAGE = _fn(
    "view_image", "查看画布上某张图的内容。",
    {"item_id": {"type": "string"}},
    ["item_id"],
)
