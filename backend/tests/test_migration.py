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


def test_v02_to_v03_group_migration_backup_and_idempotency(tmp_path, monkeypatch):
    data_dir = tmp_path / "data"
    data_dir.mkdir()
    monkeypatch.setattr(Config, "DATA_DIR", data_dir)
    db.close_db()
    conn = sqlite3.connect(data_dir / "app.db")
    conn.executescript(db.SCHEMA)
    conn.execute("DROP INDEX IF EXISTS idx_items_page_group")
    conn.execute("ALTER TABLE items DROP COLUMN group_id")
    conn.execute("PRAGMA user_version=2")
    ts = "2026-01-01T00:00:00+00:00"
    conn.execute("INSERT INTO projects (id, name, ask_count, active_page_id, created_at, updated_at) VALUES ('p2', 'v02', 0, 'page', ?, ?)", (ts, ts))
    conn.execute("INSERT INTO pages (id, project_id, name, position, created_at, updated_at) VALUES ('page', 'p2', '页面 1', 1, ?, ?)", (ts, ts))
    conn.execute("""INSERT INTO items (id, project_id, page_id, asset_id, name, x, y, width, height, z, status, error, payload, created_at, updated_at)
                    VALUES ('i2', 'p2', 'page', NULL, '旧图', 0, 0, 64, 64, 1, 'ready', NULL, NULL, ?, ?)""", (ts, ts))
    conn.commit()
    conn.close()

    db.init_db()
    assert db.query_one("SELECT group_id FROM items WHERE id='i2'")["group_id"] is None
    assert db.get_db().execute("PRAGMA user_version").fetchone()[0] == 6
    backups = list((data_dir / "backups").glob("app-v03-*.db"))
    assert len(backups) == 1
    with sqlite3.connect(backups[0]) as backup:
        assert backup.execute("SELECT id FROM items").fetchone()[0] == "i2"
        assert "group_id" not in {row[1] for row in backup.execute("PRAGMA table_info(items)")}
    db.init_db()
    assert len(list((data_dir / "backups").glob("app-v03-*.db"))) == 1
    assert db.query_one("SELECT COUNT(*) AS n FROM items")["n"] == 1
    db.close_db()



def test_v03_to_v04_image_settings_backup_and_idempotency(tmp_path, monkeypatch):
    data_dir = tmp_path / "data"
    data_dir.mkdir()
    monkeypatch.setattr(Config, "DATA_DIR", data_dir)
    db.close_db()
    conn = sqlite3.connect(data_dir / "app.db")
    conn.executescript(db.SCHEMA)
    conn.execute("ALTER TABLE projects DROP COLUMN image_settings")
    conn.execute("PRAGMA user_version=3")
    ts = "2026-01-01T00:00:00+00:00"
    conn.execute(
        "INSERT INTO projects (id, name, ask_count, active_page_id, created_at, updated_at) VALUES ('p3', 'v03', 0, 'page3', ?, ?)",
        (ts, ts),
    )
    conn.execute(
        "INSERT INTO pages (id, project_id, name, position, created_at, updated_at) VALUES ('page3', 'p3', '页面 1', 1, ?, ?)",
        (ts, ts),
    )
    conn.commit()
    conn.close()

    db.init_db()
    settings = db.loads(db.query_one("SELECT image_settings FROM projects WHERE id='p3'")["image_settings"], {})
    assert settings["model"] == "gpt-image-2.6-sunburst"
    assert settings["size"] == "1024x1024" and settings["complexity"] == "high"
    assert db.get_db().execute("PRAGMA user_version").fetchone()[0] == 6
    backups = list((data_dir / "backups").glob("app-v03-*.db"))
    assert len(backups) == 1
    with sqlite3.connect(backups[0]) as backup:
        assert backup.execute("SELECT id FROM projects").fetchone()[0] == "p3"
        assert "image_settings" not in {row[1] for row in backup.execute("PRAGMA table_info(projects)")}
    db.init_db()
    assert len(list((data_dir / "backups").glob("app-v03-*.db"))) == 1
    assert db.query_one("SELECT image_settings FROM projects WHERE id='p3'")["image_settings"] == db.dumps(settings)
    db.close_db()



def test_v04_to_v05_visibility_lock_backup_and_idempotency(tmp_path, monkeypatch):
    data_dir = tmp_path / "data"
    data_dir.mkdir()
    monkeypatch.setattr(Config, "DATA_DIR", data_dir)
    db.close_db()
    conn = sqlite3.connect(data_dir / "app.db")
    conn.executescript(db.SCHEMA)
    conn.execute("DROP INDEX IF EXISTS idx_items_page_order")
    conn.execute("ALTER TABLE items DROP COLUMN hidden")
    conn.execute("ALTER TABLE items DROP COLUMN locked")
    conn.execute("PRAGMA user_version=4")
    ts = "2026-01-01T00:00:00+00:00"
    conn.execute(
        "INSERT INTO projects (id, name, ask_count, active_page_id, image_settings, created_at, updated_at) VALUES ('p4', 'v04', 0, 'page4', NULL, ?, ?)",
        (ts, ts),
    )
    conn.execute(
        "INSERT INTO pages (id, project_id, name, position, created_at, updated_at) VALUES ('page4', 'p4', '页面 1', 1, ?, ?)",
        (ts, ts),
    )
    conn.execute(
        """INSERT INTO items (id, project_id, page_id, asset_id, name, x, y, width, height, z, group_id, status, error, payload, created_at, updated_at)
           VALUES ('i4', 'p4', 'page4', NULL, '旧图', 1, 2, 64, 64, 7, 'old-group', 'ready', NULL, NULL, ?, ?)""",
        (ts, ts),
    )
    conn.commit()
    conn.close()

    db.init_db()
    item = db.query_one("SELECT * FROM items WHERE id='i4'")
    assert item["hidden"] == 0 and item["locked"] == 0 and item["z"] == 7 and item["group_id"] == "old-group"
    assert db.get_db().execute("PRAGMA user_version").fetchone()[0] == 6
    backups = list((data_dir / "backups").glob("app-v04-*.db"))
    assert len(backups) == 1
    with sqlite3.connect(backups[0]) as backup:
        assert backup.execute("PRAGMA integrity_check").fetchone()[0] == "ok"
        assert backup.execute("SELECT z FROM items WHERE id='i4'").fetchone()[0] == 7
        assert "hidden" not in {row[1] for row in backup.execute("PRAGMA table_info(items)")}

    db.execute("UPDATE items SET hidden=1,locked=1 WHERE id='i4'")
    db.init_db()
    item = db.query_one("SELECT hidden,locked FROM items WHERE id='i4'")
    assert (item["hidden"], item["locked"]) == (1, 1)
    assert len(list((data_dir / "backups").glob("app-v04-*.db"))) == 1
    db.close_db()



def test_v05_to_v06_usage_annotations_backup_and_idempotency(tmp_path, monkeypatch):
    data_dir = tmp_path / "data"
    data_dir.mkdir()
    monkeypatch.setattr(Config, "DATA_DIR", data_dir)
    db.close_db()
    conn = sqlite3.connect(data_dir / "app.db")
    conn.row_factory = sqlite3.Row
    conn.executescript(db.SCHEMA)
    conn.execute("DROP TABLE image_annotations")
    conn.execute("DROP TABLE usage_events")
    conn.execute("PRAGMA user_version=5")
    ts = "2026-01-01T00:00:00+00:00"
    conn.execute(
        "INSERT INTO projects (id,name,ask_count,active_page_id,image_settings,created_at,updated_at) VALUES ('p5','v05',0,'page5',NULL,?,?)",
        (ts, ts),
    )
    conn.execute(
        "INSERT INTO pages (id,project_id,name,position,created_at,updated_at) VALUES ('page5','p5','页面 1',1,?,?)",
        (ts, ts),
    )
    conn.execute("INSERT INTO messages VALUES ('m5','p5',1,'user','text','{\"text\":\"保留对话\"}',?)", (ts,))
    conn.commit()
    conn.close()

    db.init_db()
    assert db.get_db().execute("PRAGMA user_version").fetchone()[0] == 6
    assert db.query_one("SELECT content FROM messages WHERE id='m5'") is not None
    assert db.query("SELECT * FROM usage_events") == []
    backups = list((data_dir / "backups").glob("app-v05-*.db"))
    assert len(backups) == 1
    with sqlite3.connect(backups[0]) as backup:
        assert backup.execute("PRAGMA integrity_check").fetchone()[0] == "ok"
        assert backup.execute("PRAGMA user_version").fetchone()[0] == 5
        assert backup.execute("SELECT content FROM messages WHERE id='m5'").fetchone()[0]
    db.init_db()
    assert len(list((data_dir / "backups").glob("app-v05-*.db"))) == 1
    db.close_db()
