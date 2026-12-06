import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

# 这台 Windows 机器创建符号链接会卡住约 30 秒（权限限制），
# pytest 的 tmp_path 每次都要建 numbered-dir 的 "current" 符号链接，禁掉它。
from _pytest import pathlib as _pytest_pathlib

_pytest_pathlib._force_symlink = lambda *args, **kwargs: None


@pytest.fixture()
def app(tmp_path, monkeypatch):
    from app.config import Config

    monkeypatch.setattr(Config, "DATA_DIR", tmp_path / "data")
    monkeypatch.setattr(Config, "OPENAI_API_KEY", "test-key")
    monkeypatch.setattr(Config, "DEEPSEEK_API_KEY", "test-ds-key")
    from app import create_app, db

    orig_connect = db.connect

    def fast_connect(path):
        conn = orig_connect(path)
        conn.execute("PRAGMA synchronous=OFF")  # 仅测试环境加速，生产保持默认
        return conn

    monkeypatch.setattr(db, "connect", fast_connect)

    application = create_app({"TESTING": True})
    with application.app_context():
        yield application
    db.close_db()


@pytest.fixture()
def client(app):
    return app.test_client()


@pytest.fixture()
def project(client):
    resp = client.post("/api/projects", json={"name": "测试项目"})
    return resp.get_json()
