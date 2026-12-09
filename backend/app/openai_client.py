"""只给 OpenAI 用的 httpx 客户端。

- 显式读取 OPENAI_PROXY_URL，trust_env=False，不继承 shell 里的环境代理。
- 连接阶段失败最多重试 4 次（间隔递增）；429/5xx 最多再试 1 次；超时不自动重试。
- HTTP 400 且 error.code == moderation_blocked 抛 ModerationBlocked。
"""

import json
import logging
import time

import httpx

from .config import Config
from .image_models import get_default_model, get_model

CONNECT_RETRIES = 4
STATUS_RETRIES = 1


class OpenAIError(Exception):
    def __init__(self, message, status=None, code=None, kind="api"):
        super().__init__(message)
        self.user_message = message
        self.status = status
        self.code = code
        self.kind = kind  # connect / timeout / api / moderation


class ModerationBlocked(OpenAIError):
    def __init__(self, message):
        super().__init__(
            "生成失败：内容不符合图像模型的内容政策，请修改后重试",
            status=400,
            code="moderation_blocked",
            kind="moderation",
        )
        self.raw_message = message


class InvalidKey(OpenAIError):
    pass


def _user_message(status, body):
    if status == 401:
        return "OpenAI 密钥无效，请检查 .env 里的 OPENAI_API_KEY"
    if status == 429:
        return "OpenAI 请求过于频繁或额度不足，请稍后重试"
    if status and status >= 500:
        return "OpenAI 服务暂时不可用，请稍后重试"
    return f"OpenAI 请求失败（HTTP {status}）"


class OpenAIClient:
    def __init__(self, api_key=None, proxy=None, base_url=None, text_model=None, image_model=None):
        self.api_key = Config.OPENAI_API_KEY if api_key is None else api_key
        self.base_url = (base_url or Config.OPENAI_BASE_URL).rstrip("/")
        self.text_model = text_model or Config.OPENAI_TEXT_MODEL
        self.image_model = image_model or get_default_model()
        get_model(self.image_model)
        proxy = Config.OPENAI_PROXY_URL if proxy is None else proxy
        timeout = httpx.Timeout(connect=15.0, read=180.0, write=180.0, pool=180.0)
        self._client = httpx.Client(
            proxy=proxy or None,
            trust_env=False,
            timeout=timeout,
            headers={"Authorization": f"Bearer {self.api_key}"},
        )

    def close(self):
        self._client.close()

    def _request(self, method, path, *, json_body=None, data=None, files=None, stream=False, allow_retries=True):
        if not self.api_key:
            raise InvalidKey("还没有配置 OpenAI 密钥，请在 .env 里填 OPENAI_API_KEY", kind="auth")
        url = f"{self.base_url}{path}"
        last_error = None
        connect_attempts = 0
        status_attempts = 0
        while True:
            try:
                if stream:
                    return self._client.stream(method, url, json=json_body, data=data, files=files)
                resp = self._client.request(method, url, json=json_body, data=data, files=files)
            except (httpx.ConnectError, httpx.ConnectTimeout) as exc:
                last_error = OpenAIError("连接 OpenAI 失败，请检查代理（OPENAI_PROXY_URL）是否可用", kind="connect")
                if allow_retries and connect_attempts < CONNECT_RETRIES:
                    connect_attempts += 1
                    time.sleep(0.5 * connect_attempts)
                    continue
                raise last_error from exc
            except httpx.TimeoutException as exc:
                raise OpenAIError("OpenAI 请求超时，请稍后点重试", kind="timeout") from exc
            except httpx.HTTPError as exc:
                logging.getLogger(__name__).warning("OpenAI 网络请求中断，异常类型=%s", type(exc).__name__)
                raise OpenAIError("网络请求失败，请稍后重试", kind="connect") from exc

            if resp.status_code == 200:
                return resp
            body = _safe_json(resp)
            err = body.get("error", {}) if isinstance(body, dict) else {}
            code = err.get("code")
            message = err.get("message", "")
            if resp.status_code == 400 and code == "moderation_blocked":
                raise ModerationBlocked(message)
            if resp.status_code == 401:
                raise InvalidKey(_user_message(401, body), status=401, kind="auth")
            if resp.status_code == 429 or resp.status_code >= 500:
                last_error = OpenAIError(_user_message(resp.status_code, body), status=resp.status_code, code=code)
                if allow_retries and status_attempts < STATUS_RETRIES:
                    status_attempts += 1
                    time.sleep(1.0)
                    continue
                raise last_error
            raise OpenAIError(
                f"{_user_message(resp.status_code, body)}：{message}" if message else _user_message(resp.status_code, body),
                status=resp.status_code,
                code=code,
            )

    def generate_images(self, prompt, size, quality, n, reference_paths=None, background=None, complexity=None):
        """出图。无参考图走 generations，有参考图走 edits（image[] 多字段）。"""
        if reference_paths:
            return self.edit_images(
                prompt, reference_paths, size, quality, n,
                background=background or "opaque", complexity=complexity,
            )
        body = {
            "model": self.image_model,
            "prompt": prompt,
            "size": size,
            "quality": quality,
            "n": n,
        }
        if complexity is not None:
            body["complexity"] = complexity
        if background:
            body["background"] = background
        return self._request("POST", "/v1/images/generations", json_body=body).json()

    def edit_images(self, prompt, image_paths, size, quality, n=1, background="opaque", output_format=None, mask_path=None, complexity=None, markup_path=None):
        """改图；mask 与 markup 互斥，两者都只允许单图单结果且禁止自动重试。"""
        if mask_path and markup_path:
            raise ValueError("mask 与 markup 不能在同一次请求中使用")
        if (mask_path or markup_path) and (len(image_paths) != 1 or n != 1):
            raise ValueError("选区或标注修改只支持一张源图和一个结果")
        data = {
            "model": self.image_model,
            "prompt": prompt,
            "size": size,
            "quality": quality,
            "n": str(n),
            "background": background,
        }
        if output_format:
            data["output_format"] = output_format
        if complexity is not None:
            data["complexity"] = complexity
        handles = []
        try:
            if len(image_paths) == 1:
                handle = open(image_paths[0], "rb")
                handles.append(handle)
                files = {"image": ("image.png", handle, "image/png")}
            else:
                files = []
                for i, path in enumerate(image_paths):
                    handle = open(path, "rb")
                    handles.append(handle)
                    files.append(("image[]", (f"image{i}.png", handle, "image/png")))
            if mask_path:
                handle = open(mask_path, "rb")
                handles.append(handle)
                files["mask"] = ("mask.png", handle, "image/png")
            if markup_path:
                handle = open(markup_path, "rb")
                handles.append(handle)
                files["markup"] = ("markup.png", handle, "image/png")
            return self._request(
                "POST", "/v1/images/edits", data=data, files=files, allow_retries=not (mask_path or markup_path),
            ).json()
        finally:
            for handle in handles:
                handle.close()

    def responses_stream(self, input_items, tools=None):
        """Responses API 流式请求，返回 context manager。"""
        body = {
            "model": self.text_model,
            "input": input_items,
            "store": False,
            "stream": True,
        }
        if tools:
            body["tools"] = tools
        return self._request("POST", "/v1/responses", json_body=body, stream=True)

    def responses(self, input_items, tools=None):
        body = {"model": self.text_model, "input": input_items, "store": False}
        if tools:
            body["tools"] = tools
        return self._request("POST", "/v1/responses", json_body=body).json()


def _safe_json(resp):
    try:
        return resp.json()
    except (ValueError, json.JSONDecodeError):
        return {}
