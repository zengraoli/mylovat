import json
import sqlite3
from pathlib import Path

path = Path(__file__).resolve().parents[2] / "data" / "app.db"
conn = sqlite3.connect(f"file:{path.as_posix()}?mode=ro", uri=True)
conn.row_factory = sqlite3.Row
pid = "515982227abb48dcacf52a41299f18d2"
rows = conn.execute("SELECT seq, item FROM agent_items WHERE project_id=? ORDER BY seq", (pid,)).fetchall()
print("history_items", len(rows), "total_chars", sum(len(row["item"]) for row in rows))
for row in rows:
    item = json.loads(row["item"])
    content = item.get("content")
    content_types = [part.get("type") for part in content] if isinstance(content, list) else []
    output = item.get("output")
    print(json.dumps({
        "seq": row["seq"], "type": item.get("type"), "role": item.get("role"),
        "name": item.get("name"), "call_id_present": bool(item.get("call_id")),
        "status": item.get("status"), "content_types": content_types,
        "chars": len(row["item"]), "output_type": type(output).__name__,
        "output_preview": (json.dumps(output, ensure_ascii=False)[:240] if output is not None else None),
    }, ensure_ascii=False))
