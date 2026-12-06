"""开发模式一条命令：同时启动 Flask（后端）和 Vite（前端）。

用法（Git Bash / PowerShell / CMD 均可）：
    .venv/Scripts/python dev.py        # Windows
    .venv/bin/python dev.py            # Linux/macOS

前端 http://127.0.0.1:5173 （/api 自动代理到 3000 端口的后端）
"""

import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent


def main():
    backend = subprocess.Popen([sys.executable, str(ROOT / "backend" / "dev.py")], cwd=ROOT)
    frontend = subprocess.Popen(
        ["npm", "run", "dev"],
        cwd=ROOT / "frontend",
        shell=sys.platform == "win32",
    )
    print("后端: http://127.0.0.1:3000  前端: http://127.0.0.1:5173")
    try:
        backend.wait()
    except KeyboardInterrupt:
        pass
    finally:
        backend.terminate()
        frontend.terminate()


if __name__ == "__main__":
    main()
