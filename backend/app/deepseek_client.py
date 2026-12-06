"""DeepSeek 搜索和读网页。直连，不走代理。408/429/5xx 可重试，其他 4xx 不重试。"""

import time

import httpx

from .config import Config


class DeepSeekError(Exception):
    pass


class DeepSeekClient:
    def __init__(self, api_key=None, base_url=None):
        self.api_key = Config.DEEPSEEK_API_KEY if api_key is None else api_key
        self.base_url = (base_url or Config.DEEPSEEK_BASE_URL).rstrip("/")
        self._client = httpx.Client(trust_env=False, timeout=httpx.Timeout(30.0))

    def _post(self, path, body):
        if not self.api_key:
            raise DeepSeekError("还没有配置 DeepSeek 密钥，联网搜索不可用")
        for attempt in range(3):
            try:
                resp = self._client.post(
                    f"{self.base_url}{path}",
                    json=body,
                    headers={"Authorization": f"Bearer {self.api_key}"},
                )
            except httpx.HTTPError as exc:
                if attempt < 2:
                    time.sleep(0.5 * (attempt + 1))
                    continue
                raise DeepSeekError("联网搜索连接失败，请稍后重试") from exc
            if resp.status_code == 200:
                return resp.json()
            if resp.status_code in (408, 429) or resp.status_code >= 500:
                if attempt < 2:
                    time.sleep(0.5 * (attempt + 1))
                    continue
            if resp.status_code == 401:
                raise DeepSeekError("DeepSeek 密钥无效，请检查 .env 里的 DEEPSEEK_API_KEY")
            raise DeepSeekError(f"联网搜索失败（HTTP {resp.status_code}）")
        raise DeepSeekError("联网搜索失败，请稍后重试")

    def search(self, query, count=8, need_content=False):
        return self._post("/v1/tools/search", {"query": query[:128], "count": count, "need_content": need_content})

    def fetch(self, url):
        return self._post("/v1/tools/fetch", {"url": url})
