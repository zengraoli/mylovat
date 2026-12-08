import json
from pathlib import Path

root = Path(__file__).resolve().parents[2]
svg_path = root / "figma-designs" / "v03" / "mylovart-v03-all-screens.svg"
svg = svg_path.read_text(encoding="utf-8")
code = f"""(() => {{
const svg = {json.dumps(svg, ensure_ascii=False)};
const file = new File([svg], 'mylovart-v03-all-screens.svg', {{type: 'image/svg+xml'}});
const data = new DataTransfer();
data.items.add(file);
const target = document.elementFromPoint(1000, 500);
for (const type of ['dragenter', 'dragover', 'drop']) {{
  target.dispatchEvent(new DragEvent(type, {{bubbles: true, cancelable: true, dataTransfer: data, clientX: 1000, clientY: 500}}));
}}
return JSON.stringify({{name: file.name, size: file.size, target: target.tagName}});
}})()"""
request = {"action": "evaluate", "args": {"code": code}, "session": "mylovart-v03-research"}
Path(__file__).with_name("request-drop-v03-svg.json").write_text(json.dumps(request, ensure_ascii=False), encoding="utf-8")
