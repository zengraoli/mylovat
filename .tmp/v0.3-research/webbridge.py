import json
import subprocess
import sys
import uuid
from pathlib import Path

root = Path(__file__).parent
request = json.loads(Path(sys.argv[1]).read_text(encoding="utf-8"))
body = root / f"body-{uuid.uuid4().hex}.json"
try:
    body.write_text(json.dumps(request, ensure_ascii=False), encoding="utf-8")
    result = subprocess.run(
        ["curl.exe", "-s", "-X", "POST", "http://127.0.0.1:10086/command", "-H", "Content-Type: application/json", "--data-binary", f"@{body}"],
        capture_output=True,
        text=True,
        encoding="utf-8",
        check=True,
    )
    print(result.stdout)
finally:
    body.unlink(missing_ok=True)
