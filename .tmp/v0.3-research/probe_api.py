import base64
import io
import json
import sys
import time
from pathlib import Path

from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "backend"))
from app.openai_client import OpenAIClient

OUT = Path(__file__).parent
SOURCE = OUT / "api-source.png"
MASK = OUT / "api-mask.png"


def make_source():
    img = Image.new("RGB", (1024, 1024), "#18354b")
    d = ImageDraw.Draw(img)
    d.rectangle((90, 90, 934, 934), outline="#5d8199", width=4)
    d.ellipse((570, 220, 850, 500), fill="#69c782")
    d.rectangle((170, 390, 440, 660), fill="#e15d55")
    d.text((170, 760), "LAYER TEST", fill="#ffffff", font_size=54)
    img.save(SOURCE)
    mask = Image.new("RGBA", img.size, (255, 255, 255, 255))
    md = ImageDraw.Draw(mask)
    md.rectangle((130, 350, 480, 700), fill=(255, 255, 255, 0))
    mask.save(MASK)


def save_response(resp, stem):
    item = resp["data"][0]
    if item.get("b64_json"):
        raw = base64.b64decode(item["b64_json"])
    else:
        raise RuntimeError("响应没有 b64_json，未自动下载远程结果")
    path = OUT / f"{stem}.png"
    path.write_bytes(raw)
    img = Image.open(io.BytesIO(raw))
    alpha = img.convert("RGBA").getchannel("A")
    return {
        "path": str(path),
        "format": img.format,
        "size": list(img.size),
        "mode": img.mode,
        "alpha_extrema": list(alpha.getextrema()),
        "response_keys": sorted(resp.keys()),
        "item_keys": sorted(item.keys()),
    }


def main():
    make_source()
    mode = sys.argv[1]
    client = OpenAIClient()
    started = time.monotonic()
    if mode == "erase":
        with SOURCE.open("rb") as image, MASK.open("rb") as mask:
            resp = client._request(
                "POST",
                "/v1/images/edits",
                data={
                    "model": client.image_model,
                    "prompt": "Remove the red square completely and fill that area with the existing dark blue background. Keep the green circle, white text, border and everything else unchanged.",
                    "size": "1024x1024",
                    "quality": "low",
                    "n": "1",
                    "output_format": "png",
                },
                files={"image": ("source.png", image, "image/png"), "mask": ("mask.png", mask, "image/png")},
            ).json()
    elif mode == "foreground":
        resp = client.edit_images(
            "Isolate only the red square. Remove the dark blue background, green circle, white text and border. Return the red square on a fully transparent background; do not redraw or add anything else.",
            [str(SOURCE)],
            "1024x1024",
            "low",
            1,
            background="transparent",
            output_format="png",
        )
    else:
        raise SystemExit("unknown mode")
    result = save_response(resp, f"api-{mode}")
    result["mode"] = mode
    result["elapsed_seconds"] = round(time.monotonic() - started, 2)
    (OUT / f"api-{mode}.json").write_text(json.dumps(result, ensure_ascii=False, indent=2), encoding="utf-8")
    print(json.dumps(result, ensure_ascii=False))


if __name__ == "__main__":
    main()
