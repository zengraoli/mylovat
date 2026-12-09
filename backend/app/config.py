import os
from pathlib import Path

from dotenv import load_dotenv

ROOT_DIR = Path(__file__).resolve().parent.parent.parent
load_dotenv(ROOT_DIR / ".env")


class Config:
    OPENAI_API_KEY = os.environ.get("OPENAI_API_KEY", "")
    OPENAI_TEXT_MODEL = os.environ.get("OPENAI_TEXT_MODEL", "gpt-6.2-sol")
    OPENAI_IMAGE_MODEL = os.environ.get("OPENAI_IMAGE_MODEL", "gpt-image-2.6-sunburst")
    OPENAI_PROXY_URL = os.environ.get("OPENAI_PROXY_URL", "") or None
    OPENAI_BASE_URL = os.environ.get("OPENAI_BASE_URL", "https://api.openai.com")

    DEEPSEEK_API_KEY = os.environ.get("DEEPSEEK_API_KEY", "")
    DEEPSEEK_BASE_URL = os.environ.get("DEEPSEEK_BASE_URL", "https://api.deepseek.com")

    DATA_DIR = Path(os.environ.get("DATA_DIR", str(ROOT_DIR / "data"))).resolve()
    PORT = int(os.environ.get("PORT", "3000"))

    MAX_UPLOAD_BYTES = 30 * 1024 * 1024
    MAX_REFERENCE_BYTES = 30 * 1024 * 1024
    MAX_MASK_BYTES = 15 * 1024 * 1024
    MAX_MARKUP_BYTES = 50 * 1024 * 1024
