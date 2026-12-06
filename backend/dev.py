"""开发模式：Flask 内置服务器（仅调试用，正式运行用 wsgi.py 的 Waitress）。"""

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

from app import create_app
from app.config import Config

app = create_app()

if __name__ == "__main__":
    app.run(host="127.0.0.1", port=Config.PORT, debug=False, threaded=True)
