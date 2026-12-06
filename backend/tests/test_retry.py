import httpx
import pytest

from app.openai_client import InvalidKey, ModerationBlocked, OpenAIClient, OpenAIError


def make_client(handler):
    client = OpenAIClient(api_key="k", proxy=None)
    client._client.close()
    client._client = httpx.Client(
        transport=httpx.MockTransport(handler),
        trust_env=False,
        timeout=httpx.Timeout(connect=1.0, read=1.0, write=1.0, pool=1.0),
    )
    return client


def test_success_no_retry():
    calls = []

    def handler(request):
        calls.append(1)
        return httpx.Response(200, json={"data": []})

    client = make_client(handler)
    resp = client._request("POST", "/v1/images/generations", json_body={})
    assert resp.status_code == 200
    assert len(calls) == 1


def test_connect_error_retries_4_times(monkeypatch):
    monkeypatch.setattr("time.sleep", lambda s: None)
    calls = []

    def handler(request):
        calls.append(1)
        raise httpx.ConnectError("boom")

    client = make_client(handler)
    with pytest.raises(OpenAIError) as e:
        client._request("POST", "/v1/images/generations", json_body={})
    assert e.value.kind == "connect"
    assert len(calls) == 5  # 首次 + 4 次重试


def test_500_retries_once(monkeypatch):
    monkeypatch.setattr("time.sleep", lambda s: None)
    calls = []

    def handler(request):
        calls.append(1)
        return httpx.Response(500, json={"error": {"message": "x"}})

    client = make_client(handler)
    with pytest.raises(OpenAIError):
        client._request("POST", "/v1/images/generations", json_body={})
    assert len(calls) == 2


def test_429_then_success(monkeypatch):
    monkeypatch.setattr("time.sleep", lambda s: None)
    calls = []

    def handler(request):
        calls.append(1)
        if len(calls) == 1:
            return httpx.Response(429, json={"error": {"message": "rate"}})
        return httpx.Response(200, json={"ok": True})

    client = make_client(handler)
    resp = client._request("POST", "/v1/images/generations", json_body={})
    assert resp.status_code == 200
    assert len(calls) == 2


def test_read_timeout_not_retried():
    calls = []

    def handler(request):
        calls.append(1)
        raise httpx.ReadTimeout("slow")

    client = make_client(handler)
    with pytest.raises(OpenAIError) as e:
        client._request("POST", "/v1/images/generations", json_body={})
    assert e.value.kind == "timeout"
    assert len(calls) == 1


def test_moderation_blocked():
    def handler(request):
        return httpx.Response(400, json={"error": {"code": "moderation_blocked", "type": "image_generation_user_error", "message": "rejected"}})

    client = make_client(handler)
    with pytest.raises(ModerationBlocked) as e:
        client._request("POST", "/v1/images/generations", json_body={})
    assert "内容政策" in e.value.user_message


def test_other_400_not_retried():
    calls = []

    def handler(request):
        calls.append(1)
        return httpx.Response(400, json={"error": {"code": "invalid_size", "message": "bad"}})

    client = make_client(handler)
    with pytest.raises(OpenAIError) as e:
        client._request("POST", "/v1/images/generations", json_body={})
    assert e.value.kind == "api"
    assert len(calls) == 1


def test_invalid_key_message():
    def handler(request):
        return httpx.Response(401, json={"error": {"message": "bad key"}})

    client = make_client(handler)
    with pytest.raises(InvalidKey) as e:
        client._request("POST", "/v1/images/generations", json_body={})
    assert "密钥" in e.value.user_message


def test_missing_key():
    client = OpenAIClient(api_key="", proxy=None)
    with pytest.raises(InvalidKey):
        client._request("POST", "/v1/images/generations", json_body={})
