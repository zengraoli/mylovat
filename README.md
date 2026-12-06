# NOVA · 图像设计工具 v0.1

单人本地使用的 AI 图像设计网页工具：左边和设计 Agent 对话，右边是无限画布。
支持 Agent 出图、直接出图、七种改图工具、联网文字搜索。深色界面。

- 产品需求：`todolist-v0.1.md`
- 技术方案：`todolist-task-v0.1.md`
- 接口实测档案：`m0-verify/`（一次性验证脚本，不是产品代码）
- 设计源文件：`figma-designs/`（不是应用代码）

## 技术栈

- 后端：Python 3 + Flask，sqlite3（标准库）、httpx、Pillow、Waitress
- 前端：Vite + React + TypeScript + Tailwind v4 + shadcn/ui 风格组件 + react-konva
- 出图/Agent 循环在服务端后台线程执行，SSE 推送状态，状态先写 SQLite 再推送

## 环境要求

- Windows 10/11（代码跨平台，Linux 部署是 v0.2 范围）
- Python 3.13（开发验证版本 3.13.9，3.11+ 即可）
- Node.js 26 + npm（或 pnpm）（仅前端开发/构建需要）

## 配置密钥

复制 `.env.example` 为 `.env` 并填写：

| 变量 | 说明 |
|---|---|
| `OPENAI_API_KEY` | OpenAI 密钥（出图 + Agent 文本模型） |
| `OPENAI_TEXT_MODEL` | 文本模型，默认 `gpt-6.2-sol` |
| `OPENAI_IMAGE_MODEL` | 图像模型，默认 `gpt-image-2.6-sunburst` |
| `OPENAI_PROXY_URL` | 只给 OpenAI 请求用的代理；为空则直连 |
| `DEEPSEEK_API_KEY` | DeepSeek 密钥（联网搜索、读网页，直连不走代理） |
| `DEEPSEEK_BASE_URL` | 默认 `https://api.deepseek.com` |
| `PORT` | 后端端口，默认 3000 |
| `DATA_DIR` | 数据目录，默认 `./data` |

密钥和代理地址只存在于服务端，不会进前端代码和日志。`.env` 不进 git。

## 从零启动（Windows）

在 Git Bash 中执行：

```bash
# 1. 创建 Python 虚拟环境（项目根目录的 .venv，不进 git）
python -m venv .venv

# 2. 安装后端依赖
.venv/Scripts/python -m pip install -r backend/requirements.txt

# 3. 安装并构建前端
cd frontend && npm install && npm run build && cd ..

# 4. 启动（Waitress 提供接口、SSE 和前端静态文件）
.venv/Scripts/python backend/wsgi.py
```

打开 http://127.0.0.1:3000

## 开发模式（前后端热更新）

```bash
.venv/Scripts/python -m pip install -r backend/requirements-dev.txt
.venv/Scripts/python dev.py
```

打开 http://127.0.0.1:5173 （Vite 把 `/api` 代理到 3000 端口）。
正式运行请用 `backend/wsgi.py` 的 Waitress，不要用 Flask 内置服务器。

## 测试

```bash
# 后端（pytest，全部用假模型数据，不调用付费接口）
.venv/Scripts/python -m pytest backend/tests -q

# 前端（vitest）
cd frontend && npm test
```

真实模型调用只在手动验证时做，一律 `quality: "low"`、`n: 1`、1024x1024。

## 数据与备份

所有用户数据在 `DATA_DIR`（默认 `./data`）：

- `data/app.db`：项目、画布元素、对话、任务的 SQLite 数据库
- `data/assets/`：图片原图（上传、生成、改图结果）

备份 = 复制整个 `data/` 目录。该目录不进 git。

## 使用要点

- **新建项目**：项目列表页输入一句需求，自动建项目并进入画布，Agent 自动起项目名。
- **直接出图**：底部工具栏「出图」→ 画布上点击放占位框 → 填提示词、质量/比例/数量（一次最多 4 张）→ 生成。
- **改图**：选中图片出现浮动工具栏：快捷编辑、扩图改比例、去背景、裁剪、翻转旋转、画同款、下载。结果都是新图，原图不动。
- **上传**：工具栏上传按钮、拖入文件、粘贴图片或图片链接。
- **画布操作**：拖动/滚轮缩放、Shift 多选、Delete 删除、Ctrl+D 复制、Ctrl+Z/Y 撤销重做。快捷键只在画布获得焦点时生效。
- **Agent**：需求不清楚会先提问（最多 3 轮，每轮最多 3 问），之后建议先出示例；任务进行中发送按钮变停止。
- 等待时只显示占位框和已等待秒数，没有百分比和中间预览（接口不提供）。

## 项目结构

```
backend/
  app/            Flask 应用
    config.py     环境配置（读 .env）
    db.py         sqlite3 连接、schema、重启恢复
    sizes.py      比例→尺寸（M0 实测表）、尺寸合规
    placement.py  新元素找空位（不压住已有图）
    imaging.py    Pillow：扩图画布、去背景后处理、裁剪翻转旋转
    openai_client.py  httpx 客户端：代理、重试、moderation_blocked
    deepseek_client.py  搜索、读网页（直连）
    jobs.py       出图/改图任务（ThreadPoolExecutor max_workers=2）
    agent.py      Responses API 函数调用循环、提问计数、工具集
    store.py      项目/元素/图片/消息存取 + SSE 发布
    routes.py     REST API + SSE
  tests/          pytest 单元测试（假模型数据）
  wsgi.py         Waitress 入口（正式运行）
  dev.py          Flask 开发服务器（仅调试）
frontend/
  src/pages/      项目列表页、画布页
  src/components/ 画布（react-konva）、对话栏、shadcn 风格 UI 组件
  src/store.ts    zustand 状态 + SSE 接入
  src/history.ts  撤销/重做
dev.py            一条命令同时启动 Flask + Vite
```

## 范围说明

视频、多模型切换、登录多用户、技能市场、素材库、搜图选参考图、费用统计、Linux 部署等均为 v0.2+ 范围，本版不含。详见 `todolist-v0.1.md` 第 3、4 节。
