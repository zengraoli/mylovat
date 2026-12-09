import json
import sqlite3
import threading
import uuid
from datetime import datetime, timezone
from pathlib import Path

from .config import Config

_local = threading.local()

SCHEMA = """
CREATE TABLE IF NOT EXISTS projects (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    ask_count INTEGER NOT NULL DEFAULT 0,
    active_page_id TEXT,
    image_settings TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS pages (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL,
    name TEXT NOT NULL,
    position INTEGER NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS assets (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL,
    filename TEXT NOT NULL,
    name TEXT NOT NULL DEFAULT '',
    width INTEGER NOT NULL,
    height INTEGER NOT NULL,
    source TEXT NOT NULL,
    prompt TEXT,
    params TEXT,
    parent_asset_id TEXT,
    created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS items (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL,
    page_id TEXT,
    asset_id TEXT,
    name TEXT NOT NULL DEFAULT '',
    x REAL NOT NULL,
    y REAL NOT NULL,
    width REAL NOT NULL,
    height REAL NOT NULL,
    z INTEGER NOT NULL DEFAULT 0,
    group_id TEXT,
    hidden INTEGER NOT NULL DEFAULT 0 CHECK(hidden IN (0, 1)),
    locked INTEGER NOT NULL DEFAULT 0 CHECK(locked IN (0, 1)),
    status TEXT NOT NULL DEFAULT 'ready',
    error TEXT,
    payload TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS messages (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL,
    seq INTEGER NOT NULL,
    role TEXT NOT NULL,
    kind TEXT NOT NULL,
    content TEXT NOT NULL,
    created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS jobs (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL,
    page_id TEXT,
    kind TEXT NOT NULL,
    status TEXT NOT NULL,
    item_ids TEXT,
    error TEXT,
    payload TEXT,
    started_at TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS agent_items (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL,
    seq INTEGER NOT NULL,
    item TEXT NOT NULL,
    created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS project_references (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL,
    asset_id TEXT NOT NULL,
    note TEXT NOT NULL DEFAULT '',
    origin TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    UNIQUE(project_id, asset_id)
);
CREATE TABLE IF NOT EXISTS image_annotations (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL,
    page_id TEXT NOT NULL,
    source_item_id TEXT NOT NULL,
    filename TEXT NOT NULL,
    comments TEXT NOT NULL,
    created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS usage_events (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL,
    page_id TEXT,
    job_id TEXT,
    message_id TEXT,
    provider TEXT NOT NULL,
    operation TEXT NOT NULL,
    model TEXT,
    provider_request_id TEXT,
    status TEXT NOT NULL,
    usage TEXT,
    cost_usd TEXT,
    credits TEXT,
    cost_status TEXT NOT NULL,
    pricing_version TEXT NOT NULL,
    created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_items_project ON items(project_id);
CREATE INDEX IF NOT EXISTS idx_messages_project ON messages(project_id, seq);
CREATE INDEX IF NOT EXISTS idx_assets_project ON assets(project_id);
"""


def now() -> str:
    return datetime.now(timezone.utc).isoformat()


def new_id() -> str:
    return uuid.uuid4().hex


def connect(db_path: Path) -> sqlite3.Connection:
    conn = sqlite3.connect(str(db_path), timeout=30)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA journal_mode=WAL")
    conn.execute("PRAGMA foreign_keys=ON")
    return conn


def get_db() -> sqlite3.Connection:
    conn = getattr(_local, "conn", None)
    if conn is None:
        Config.DATA_DIR.mkdir(parents=True, exist_ok=True)
        conn = connect(Config.DATA_DIR / "app.db")
        _local.conn = conn
    return conn


def close_db(exc=None):
    conn = getattr(_local, "conn", None)
    if conn is not None:
        conn.close()
        _local.conn = None


def backup_database(conn: sqlite3.Connection, version="v03") -> Path:
    backup_dir = Config.DATA_DIR / "backups"
    backup_dir.mkdir(parents=True, exist_ok=True)
    stamp = datetime.now().strftime("%Y%m%d-%H%M%S-%f")
    path = backup_dir / f"app-{version}-{stamp}.db"
    target = sqlite3.connect(str(path))
    try:
        conn.backup(target)
        integrity = target.execute("PRAGMA integrity_check").fetchone()[0]
        if integrity != "ok":
            raise RuntimeError(f"数据库备份完整性检查失败：{integrity}")
    finally:
        target.close()
    return path


def _ensure_column(conn, table, column, declaration):
    columns = {row["name"] for row in conn.execute(f"PRAGMA table_info({table})")}
    if column not in columns:
        conn.execute(f"ALTER TABLE {table} ADD COLUMN {column} {declaration}")


def _backfill_project(conn, project_id):
    ts = now()
    page = conn.execute(
        "SELECT * FROM pages WHERE project_id=? ORDER BY position, created_at LIMIT 1", (project_id,)
    ).fetchone()
    if page is None:
        page_id = new_id()
        conn.execute(
            "INSERT INTO pages (id, project_id, name, position, created_at, updated_at) VALUES (?,?,?,?,?,?)",
            (page_id, project_id, "页面 1", 1, ts, ts),
        )
    else:
        page_id = page["id"]
    conn.execute("UPDATE items SET page_id=? WHERE project_id=? AND page_id IS NULL", (page_id, project_id))
    conn.execute("UPDATE jobs SET page_id=? WHERE project_id=? AND page_id IS NULL", (page_id, project_id))
    conn.execute(
        "UPDATE projects SET active_page_id=? WHERE id=? AND (active_page_id IS NULL OR active_page_id NOT IN (SELECT id FROM pages WHERE project_id=?))",
        (page_id, project_id, project_id),
    )
    conn.execute(
        """INSERT INTO project_references (id, project_id, asset_id, note, origin, created_at, updated_at)
           SELECT id, ?, id, '', CASE source WHEN 'generated' THEN 'generated' WHEN 'edited' THEN 'edited' ELSE 'uploaded' END, created_at, created_at
           FROM assets WHERE project_id=? ON CONFLICT(project_id, asset_id) DO NOTHING""",
        (project_id, project_id),
    )
    conn.execute(
        """UPDATE assets SET name=COALESCE((
               SELECT name FROM items WHERE items.asset_id=assets.id AND items.name<>'' ORDER BY items.created_at LIMIT 1
           ), '') WHERE project_id=? AND name=''""",
        (project_id,),
    )


def init_db():
    conn = get_db()
    version = conn.execute("PRAGMA user_version").fetchone()[0]
    if version < 2:
        backup_database(conn, "v02")
    elif version < 3:
        backup_database(conn, "v03")
    elif version < 4:
        backup_database(conn, "v03")
    elif version < 5:
        backup_database(conn, "v04")
    elif version < 6:
        backup_database(conn, "v05")
    conn.executescript(SCHEMA)
    for table, column, declaration in (
        ("projects", "active_page_id", "TEXT"),
        ("projects", "image_settings", "TEXT"),
        ("assets", "name", "TEXT NOT NULL DEFAULT ''"),
        ("items", "page_id", "TEXT"),
        ("items", "group_id", "TEXT"),
        ("items", "hidden", "INTEGER NOT NULL DEFAULT 0 CHECK(hidden IN (0, 1))"),
        ("items", "locked", "INTEGER NOT NULL DEFAULT 0 CHECK(locked IN (0, 1))"),
        ("jobs", "page_id", "TEXT"),
        ("jobs", "started_at", "TEXT"),
    ):
        _ensure_column(conn, table, column, declaration)
    conn.executescript("""
        CREATE INDEX IF NOT EXISTS idx_pages_project_position ON pages(project_id, position);
        CREATE INDEX IF NOT EXISTS idx_items_project_page ON items(project_id, page_id);
        CREATE INDEX IF NOT EXISTS idx_items_page_group ON items(page_id, group_id);
        CREATE INDEX IF NOT EXISTS idx_items_page_order ON items(page_id, z, created_at, id);
        CREATE INDEX IF NOT EXISTS idx_jobs_project_page_status ON jobs(project_id, page_id, status);
        CREATE INDEX IF NOT EXISTS idx_references_project_created ON project_references(project_id, created_at);
        CREATE INDEX IF NOT EXISTS idx_annotations_project_item ON image_annotations(project_id, source_item_id);
        CREATE INDEX IF NOT EXISTS idx_usage_project_created ON usage_events(project_id, created_at);
        CREATE UNIQUE INDEX IF NOT EXISTS idx_usage_job ON usage_events(job_id) WHERE job_id IS NOT NULL;
        CREATE UNIQUE INDEX IF NOT EXISTS idx_usage_provider_request ON usage_events(provider, operation, provider_request_id) WHERE provider_request_id IS NOT NULL;
    """)
    project_ids = [r["id"] for r in conn.execute("SELECT id FROM projects").fetchall()]
    from .image_models import default_image_settings

    for project_id in project_ids:
        with conn:
            _backfill_project(conn, project_id)
            row = conn.execute("SELECT image_settings FROM projects WHERE id=?", (project_id,)).fetchone()
            if not loads(row["image_settings"], None):
                conn.execute(
                    "UPDATE projects SET image_settings=? WHERE id=?",
                    (dumps(default_image_settings()), project_id),
                )
    conn.execute("PRAGMA user_version=6")
    conn.commit()


def query(sql: str, args=()) -> list[dict]:
    rows = get_db().execute(sql, args).fetchall()
    return [dict(r) for r in rows]


def query_one(sql: str, args=()) -> dict | None:
    row = get_db().execute(sql, args).fetchone()
    return dict(row) if row else None


def execute(sql: str, args=()):
    conn = get_db()
    with conn:
        cur = conn.execute(sql, args)
    return cur


def dumps(value) -> str:
    return json.dumps(value, ensure_ascii=False)


def loads(value, default=None):
    if not value:
        return default
    try:
        return json.loads(value)
    except (TypeError, ValueError):
        return default


def recover_interrupted():
    """服务重启时，把上次没跑完的任务和生成中元素标成失败。"""
    ts = now()
    execute(
        "UPDATE items SET status='failed', error=?, updated_at=? WHERE status='generating'",
        ("服务重启，生成任务中断，请点击重试", ts),
    )
    execute(
        "UPDATE jobs SET status='failed', error=?, updated_at=? WHERE status IN ('queued','running')",
        ("服务重启，任务中断", ts),
    )
