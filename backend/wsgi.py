"""本地生产模式：Waitress 提供接口、SSE 和前端构建后的静态文件。

用法：python backend/wsgi.py
"""

import os
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

from dotenv import load_dotenv

load_dotenv(Path(__file__).resolve().parent.parent / ".env")

from app import create_app
from app.config import Config

app = create_app()

if __name__ == "__main__":
    from waitress import serve

    port = int(os.environ.get("PORT", Config.PORT))
    print(f"mylovart 已启动：http://127.0.0.1:{port}")
    serve(app, host="127.0.0.1", port=port, threads=16, channel_timeout=300)
