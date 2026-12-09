import argparse
import base64
import io
import json
import re
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from PIL import Image
from flask import jsonify, request
from waitress import serve

from app import agent, create_app, jobs
from app.config import Config
from app.openai_client import OpenAIError

STATE = {"calls": [], "text_calls": 0, "fail_next": False, "cost_failure": False}


def png_b64(size):
    width, height = (1024, 1024) if size == "auto" else map(int, size.split("x"))
    output = io.BytesIO()
    Image.new("RGBA", (width, height), (35, 120, 180, 220)).save(output, format="PNG")
    return base64.b64encode(output.getvalue()).decode()


class FakeImageClient:
    def __init__(self):
        self.image_model = None

    def generate_images(self, prompt, size, quality, n, reference_paths=None, background=None, complexity=None):
        STATE["calls"].append({
            "kind": "generate", "model": self.image_model, "size": size, "quality": quality,
            "complexity": complexity, "n": n, "reference_count": len(reference_paths or []),
        })
        return {
            "data": [{"b64_json": png_b64(size)} for _ in range(n)], "size": size, "quality": quality,
            "usage": {"input_tokens": 3, "output_tokens": 20 * n, "total_tokens": 3 + 20 * n},
        }

    def edit_images(self, prompt, paths, size, quality, n=1, background="opaque", output_format=None, mask_path=None, complexity=None, markup_path=None):
        tool = "other"
        if "Upscale this image" in prompt:
            tool = "enhance_model"
        elif "Edit only the content inside" in prompt:
            tool = "region_edit"
        elif "Apply the numbered edits" in prompt:
            tool = "markup_edit"
        elif "Remove only the content inside" in prompt:
            tool = "erase"
        STATE["calls"].append({
            "kind": "edit", "tool": tool, "model": self.image_model, "size": size, "quality": quality,
            "complexity": complexity, "n": n, "has_mask": bool(mask_path), "has_markup": bool(markup_path),
            "source_count": len(paths), "comments": [line for line in prompt.splitlines() if re.match(r"^\d+\. ", line)],
        })
        if STATE["fail_next"]:
            STATE["fail_next"] = False
            raise OpenAIError("端到端假模型失败", kind="api")
        return {
            "data": [{"b64_json": png_b64(size)}], "size": size, "quality": quality,
            "usage": {"input_tokens": 5, "output_tokens": 20, "total_tokens": 25},
        }


class FakeTextClient:
    text_model = "gpt-6.2-sol"

    def __init__(self, *args, **kwargs):
        pass

    def responses_stream(self, input_items, tools=None):
        STATE["text_calls"] += 1
        serialized = json.dumps(input_items, ensure_ascii=False)
        annotation_match = re.search(r"annotation_id=([0-9a-f]+)", serialized)
        annotation_finished = any(
            entry.get("type") == "function_call_output" and entry.get("call_id") == "e2e-annotate"
            and json.loads(entry.get("output") or "{}").get("status") == "success"
            for entry in input_items if isinstance(entry, dict)
        )
        annotation_viewed = any(entry.get("type") == "function_call" and entry.get("call_id") == "e2e-view-annotation" for entry in input_items if isinstance(entry, dict))
        output = []
        if annotation_match and not annotation_finished:
            output = [{
                "type": "function_call", "call_id": "e2e-annotate", "name": "edit_annotated_image",
                "arguments": json.dumps({"annotation_id": annotation_match.group(1)}),
            }]
        elif annotation_finished and not annotation_viewed:
            completed = json.loads(serialized)
            item_id = None
            for entry in reversed(completed):
                if entry.get("type") == "function_call_output" and entry.get("call_id") == "e2e-annotate":
                    item_id = json.loads(entry["output"])["images"][0]["item_id"]
                    break
            output = [{"type": "function_call", "call_id": "e2e-view-annotation", "name": "view_image", "arguments": json.dumps({"item_id": item_id})}]
        elif not annotation_match and not any(entry.get("type") == "function_call" and entry.get("name") == "generate_image" for entry in input_items if isinstance(entry, dict)):
            generate = next(tool for tool in tools if tool["name"] == "generate_image")
            arguments = {
                "prompt": "Agent 假出图", "ratio": "1:1", "size": "1024x1024", "quality": "low",
                "n": 1, "reference_asset_ids": [], "name": "Agent 假图",
            }
            if "complexity" in generate["parameters"]["properties"]:
                arguments["complexity"] = "high"
            output = [{
                "type": "function_call", "call_id": "e2e-generate", "name": "generate_image",
                "arguments": json.dumps(arguments, ensure_ascii=False),
            }]
        response = {
            "id": f"fake-response-{STATE['text_calls']}", "output": output,
            "usage": {"input_tokens": 10, "output_tokens": 5, "total_tokens": 15},
        }
        events = ["data: " + json.dumps({"type": "response.completed", "response": response})]

        class Response:
            status_code = 200

            def iter_lines(self):
                yield from events

        class Context:
            def __enter__(self):
                return Response()

            def __exit__(self, *args):
                return False

        return Context()

    def responses(self, input_items, tools=None):
        return {"output": [{"type": "message", "content": [{"type": "output_text", "text": "端到端项目"}]}]}


class FakeDeepSeek:
    def __init__(self, *args, **kwargs):
        pass


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--port", type=int, required=True)
    parser.add_argument("--data-dir", type=Path, required=True)
    args = parser.parse_args()
    Config.DATA_DIR = args.data_dir.resolve()
    Config.OPENAI_API_KEY = "fake-key"
    Config.DEEPSEEK_API_KEY = "fake-key"
    jobs.get_client = lambda: FakeImageClient()
    agent.OpenAIClient = FakeTextClient
    agent.DeepSeekClient = FakeDeepSeek
    app = create_app({"TESTING": True})
    original_cost = app.view_functions["api.image_cost_estimate"]

    def cost_view():
        if STATE["cost_failure"]:
            return jsonify({"error": "假预估失败"}), 500
        return original_cost()

    app.view_functions["api.image_cost_estimate"] = cost_view

    @app.get("/api/__test__/calls")
    def calls():
        return jsonify({"calls": STATE["calls"], "text_calls": STATE["text_calls"]})

    @app.post("/api/__test__/fail-next")
    def fail_next():
        STATE["fail_next"] = True
        return jsonify({"ok": True})

    @app.post("/api/__test__/cost-mode")
    def cost_mode():
        STATE["cost_failure"] = bool(request.get_json().get("failed"))
        return jsonify({"ok": True})

    print(f"E2E_READY http://127.0.0.1:{args.port}", flush=True)
    serve(app, host="127.0.0.1", port=args.port, threads=8)


if __name__ == "__main__":
    main()
