import json
from pathlib import Path
from urllib.request import urlopen

root = Path(__file__).parent
for pid in ["515982227abb48dcacf52a41299f18d2", "b0965e2f773241fcb91e025e4aa77fb6"]:
    with urlopen(f"http://127.0.0.1:3000/api/projects/{pid}/state", timeout=10) as response:
        state = json.load(response)
    (root / f"state-{pid}.json").write_text(json.dumps(state, ensure_ascii=False, indent=2), encoding="utf-8")
    print("\nPROJECT", pid, state["project"].get("name"), "page", state["active_page_id"])
    for item in state["items"]:
        print(json.dumps({key: item.get(key) for key in ["id", "name", "x", "y", "width", "height", "z", "group_id", "status"]}, ensure_ascii=False))
    print("messages", len(state["messages"]), "active_jobs", len(state["jobs"]), "agent_running", state["agent_running"])
