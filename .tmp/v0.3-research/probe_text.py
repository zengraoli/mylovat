import json
import sys
import time
from pathlib import Path

from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "backend"))
from app.openai_client import OpenAIClient
from probe_api import OUT, SOURCE, save_response

mask_path = OUT / "api-text-mask.png"
mask = Image.new("RGBA", (1024, 1024), (255, 255, 255, 255))
ImageDraw.Draw(mask).rectangle((120, 710, 760, 850), fill=(255, 255, 255, 0))
mask.save(mask_path)
client = OpenAIClient()
started = time.monotonic()
with SOURCE.open("rb") as image, mask_path.open("rb") as mask_file:
    resp = client._request(
        "POST",
        "/v1/images/edits",
        data={
            "model": client.image_model,
            "prompt": "In the masked area, replace the words LAYER TEST with the exact text HELLO v0.3. Use simple white sans-serif letters in the same location. Remove the old words completely. Keep everything outside the masked area unchanged.",
            "size": "1024x1024",
            "quality": "low",
            "n": "1",
            "output_format": "png",
        },
        files={"image": ("source.png", image, "image/png"), "mask": ("mask.png", mask_file, "image/png")},
    ).json()
result = save_response(resp, "api-text")
result["elapsed_seconds"] = round(time.monotonic() - started, 2)
(OUT / "api-text.json").write_text(json.dumps(result, ensure_ascii=False, indent=2), encoding="utf-8")
print(json.dumps(result, ensure_ascii=False))
