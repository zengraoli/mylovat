import sqlite3
from pathlib import Path

from app import db
from app.config import Config


LEGACY_SCHEMA = """
CREATE TABLE projects (id TEXT PRIMARY KEY, name TEXT NOT NULL, ask_count INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
CREATE TABLE assets (id TEXT PRIMARY KEY, project_id TEXT NOT NULL, filename TEXT NOT NULL, width INTEGER NOT NULL, height INTEGER NOT NULL, source TEXT NOT NULL, prompt TEXT, params TEXT, parent_asset_id TEXT, created_at TEXT NOT NULL);
CREATE TABLE items (id TEXT PRIMARY KEY, project_id TEXT NOT NULL, asset_id TEXT, name TEXT NOT NULL DEFAULT '', x REAL NOT NULL, y REAL NOT NULL, width REAL NOT NULL, height REAL NOT NULL, z INTEGER NOT NULL DEFAULT 0, status TEXT NOT NULL DEFAULT 'ready', error TEXT, payload TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
CREATE TABLE messages (id TEXT PRIMARY KEY, project_id TEXT NOT NULL, seq INTEGER NOT NULL, role TEXT NOT NULL, kind TEXT NOT NULL, content TEXT NOT NULL, created_at TEXT NOT NULL);
CREATE TABLE jobs (id TEXT PRIMARY KEY, project_id TEXT NOT NULL, kind TEXT NOT NULL, status TEXT NOT NULL, item_ids TEXT, error TEXT, payload TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
CREATE TABLE agent_items (id TEXT PRIMARY KEY, project_id TEXT NOT NULL, seq INTEGER NOT NULL, item TEXT NOT NULL, created_at TEXT NOT NULL);
"""


def test_v01_migration_is_backfilled_and_idempotent(tmp_path, monkeypatch):
    data_dir = tmp_path / "data"
    data_dir.mkdir()
    monkeypatch.setattr(Config, "DATA_DIR", data_dir)
    db.close_db()
    conn = sqlite3.connect(data_dir / "app.db")
    conn.executescript(LEGACY_SCHEMA)
    ts = "2026-01-01T00:00:00+00:00"
    conn.execute("INSERT INTO projects VALUES ('p1', '旧项目', 0, ?, ?)", (ts, ts))
    conn.execute("INSERT INTO assets VALUES ('a1', 'p1', 'old.png', 64, 32, 'uploaded', NULL, NULL, NULL, ?)", (ts,))
    conn.execute("INSERT INTO assets VALUES ('a2', 'p1', 'generated.png', 64, 64, 'generated', NULL, NULL, NULL, ?)", (ts,))
    conn.execute(
        "INSERT INTO items VALUES ('i1', 'p1', 'a1', '旧图', 0, 0, 64, 32, 1, 'ready', NULL, NULL, ?, ?)",
        (ts, ts),
    )
    conn.execute("INSERT INTO jobs VALUES ('j1', 'p1', 'generate', 'succeeded', '[\"i1\"]', NULL, '{}', ?, ?)", (ts, ts))
    conn.commit()
    conn.close()
    assets = data_dir / "assets"
    assets.mkdir()
    original = b"original-image-bytes"
    (assets / "old.png").write_bytes(original)

    db.init_db()
    page = db.query_one("SELECT * FROM pages WHERE project_id='p1'")
    assert page["name"] == "页面 1"
    assert db.query_one("SELECT active_page_id FROM projects WHERE id='p1'")["active_page_id"] == page["id"]
    assert db.query_one("SELECT page_id FROM items WHERE id='i1'")["page_id"] == page["id"]
    assert db.query_one("SELECT page_id FROM jobs WHERE id='j1'")["page_id"] == page["id"]
    refs = db.query("SELECT * FROM project_references WHERE project_id='p1' ORDER BY asset_id")
    assert [ref["asset_id"] for ref in refs] == ["a1", "a2"]
    assert [ref["origin"] for ref in refs] == ["uploaded", "generated"]
    assert len({ref["id"] for ref in refs}) == 2
    assert db.query_one("SELECT name FROM assets WHERE id='a1'")["name"] == "旧图"
    assert len(list((data_dir / "backups").glob("app-v02-*.db"))) == 1
    assert (assets / "old.png").read_bytes() == original

    db.init_db()
    assert len(db.query("SELECT * FROM pages WHERE project_id='p1'")) == 1
    assert len(db.query("SELECT * FROM project_references WHERE project_id='p1'")) == 2
    assert len(list((data_dir / "backups").glob("app-v02-*.db"))) == 1
    db.close_db()
