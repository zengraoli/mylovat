# mylovart · 图像设计工具 v0.2

单人本地使用的 AI 图像设计网页工具。一个项目包含连续对话、项目级参考素材库和多个独立画布页面，支持 Agent 出图、直接出图、七种改图工具和联网文字搜索。深色界面。

- 当前产品需求：`docs/todolist-v0.2.md`
- 当前技术方案与验收规则：`docs/todolist-task-v0.2.md`
- v0.1 实测档案：`m0-verify/`（一次性验证脚本，不是产品代码）
- 设计源文件：`figma-designs/`（不是应用代码）

## v0.2 功能

- **多页面**：顶部新增、切换、重命名和关闭页面；各页图片、视图、选择及撤销／重做历史独立。最后一个页面和有 queued／running 任务的页面不能关闭。非当前页任务完成时显示提醒点。
- **三栏工作区**：左侧项目对话，中间可折叠参考素材栏，右侧当前页画布。对话和参考素材跨页面保留。
- **参考素材**：对话、画布、直接上传、图片链接、生成和改图结果统一入库；支持用途说明、搜索、来源筛选、排序、对话引用、跨页添加、下载和移出参考。移出参考不会删除画布图片或原图。
- **预计生成进度**：按尺寸和质量估算批次耗时，区分排队、生成、超时和失败；不是模型实时进度。超过预计时间 15 秒只提示检查网络或代理，不自动取消、判失败或重试。
- **Agent 思考摘要**：通过真实的 `share_thinking` 工具展示简短中文设计理解和下一步动作；没有返回摘要时不伪造内容。摘要随对话持久化。
- **画布手势**：Ctrl／Cmd＋滚轮以鼠标为中心缩放；普通滚轮纵向平移；Shift＋滚轮横向平移；任意工具下按住中键临时平移，松开或窗口失焦后恢复原工具。
- **兼容 v0.1**：项目管理、自动保存、图片编辑、多选复制删除、撤销重做、Agent 提问、搜索来源、内容政策拒绝、停止与失败重试继续保留。改图结果始终是新图。

## 技术栈

- 后端：Python 3 + Flask，sqlite3（标准库）、httpx、Pillow、Waitress
- 前端：Vite + React + TypeScript + Tailwind v4 + shadcn/ui 风格组件 + react-konva + Zustand
- 出图和 Agent 循环在服务端后台线程执行，SSE 推送状态，状态先写 SQLite 再推送
- `backend/wsgi.py` 在本地生产模式同时提供 API、SSE 和 `frontend/dist` 静态文件

## 环境要求

- Windows 10/11（代码跨平台，Linux 部署不在当前版本范围内）
- Python 3.13（开发验证版本 3.13.9，3.11+ 即可）
- Node.js 26 + npm（或 pnpm）（仅前端开发和构建需要）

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

## 测试与构建

```bash
# 后端 pytest：使用假模型和临时数据目录，不调用付费接口
.venv/Scripts/python -m pytest backend/tests -q

# 前端 Vitest
cd frontend && npm test

# TypeScript 检查和生产构建
cd frontend && npx tsc -b && npm run build
```

测试覆盖旧库迁移、页面归属和保护、画布手势、预计进度和超时阈值、思考摘要、参考素材、多参考图与生成数量，以及 v0.1 的比例、找空位、重试、提问、Pillow、CRUD 和 Agent 流程。

自动化测试和浏览器验收只能使用假模型、假任务或本地上传图片。真实模型调用必须先得到用户明确同意，手动验证一律 `quality: "low"`、`n: 1`、1024×1024。

## 数据、迁移与备份

所有用户数据在 `DATA_DIR`（默认 `./data`）：

- `data/app.db`：项目、页面、画布元素、对话、任务和参考关系的 SQLite 数据库
- `data/assets/`：上传、生成和改图的图片原图；多个页面和参考关系复用同一 asset，不重复保存文件
- `data/backups/app-v02-日期时间.db`：首次 v0.2 迁移前通过 SQLite backup API 创建的数据库备份

v0.1 项目首次启动时自动创建一个「页面 1」，回填原图、未结束任务和活动页，并把已有图片加入项目参考库。迁移可重复执行，不重复新增页面、字段或参考关系，也不移动目录和图片文件。

手动完整备份前请先停止服务，再复制整个 `data/` 目录；不要在 WAL 数据库运行时用普通文件复制代替 SQLite 备份。

## 使用要点

- **新建项目**：项目列表输入一句需求，自动建项目并进入「页面 1」，Agent 自动起项目名。
- **多个页面**：顶部「＋」新建并切换；双击页面标签重命名。生成途中切页不会改变任务结果所属页面。
- **直接出图**：底部工具栏「出图」→ 画布点击放占位框 → 填提示词、质量／比例／数量（1～4 张）和参考图 → 生成。参考图可来自项目参考库、上传、链接或当前画布。
- **参考素材**：中间栏新增图片默认只进参考库；点击「添加到画布」才进入当前页面。用途说明会按参考图顺序传给 Agent 或直接出图请求，图片信息卡仍只显示用户原提示词。
- **改图**：选中图片出现浮动工具栏：快捷编辑、扩图改比例、去背景、裁剪、翻转旋转、画同款、下载。结果都是新图，原图不动。
- **上传**：工具栏上传按钮、拖入文件、粘贴图片或图片链接，自动进入参考库并放到当前画布。
- **画布操作**：Ctrl／Cmd＋滚轮缩放，普通／Shift 滚轮平移，中键临时平移；Shift 多选、Delete 删除、Ctrl+D 复制、Ctrl+Z/Y 撤销重做。快捷键只在画布获得焦点时生效。
- **Agent**：需求不清楚会先提问（最多 3 轮，每轮最多 3 问）；任务进行中发送按钮变停止。思考摘要可展开，历史摘要默认收起。
- **预计进度**：排队时不计时；真正开始请求后从 `started_at` 计算，刷新不会归零。成功前最多 99%，接口不提供真实进度或中间预览。

## 项目结构

```
backend/
  app/            Flask 应用
    config.py     环境配置（读 .env）
    db.py         schema、v0.1→v0.2 迁移、备份、重启恢复
    sizes.py      比例→尺寸、尺寸合规
    progress.py   统一耗时估算和进度阈值
    placement.py  当前页面新元素找空位
    imaging.py    Pillow：扩图、去背景后处理、裁剪翻转旋转
    openai_client.py  httpx 客户端：代理、重试、内容政策拒绝
    deepseek_client.py  搜索、读网页
    jobs.py       出图/改图任务和 started_at
    agent.py      Responses API、share_thinking、页面绑定、工具集
    store.py      项目/页面/元素/参考/消息存取 + SSE 发布
    routes.py     REST API + SSE + 安全图片链接下载
  tests/          pytest 单元与 Mock 端到端测试
  wsgi.py         Waitress 入口（正式运行）
frontend/
  src/pages/      项目列表页、三栏画布工作区
  src/components/ 页面标签、参考栏、对话、react-konva 画布
  src/store.ts    itemsByPage、独立视图/选择/历史、SSE
  src/history.ts  撤销/重做
  src/lib/        引用合并、画布手势、预计进度纯函数
dev.py            一条命令同时启动 Flask + Vite
```

## 范围说明

文字和形状编辑器、高级局部改图、视频、多模型切换、图片搜索、Pinterest、第三方连接器、跨项目素材库、登录多用户、积分分享评论和 Linux 部署均不在 v0.2 范围内。详见 `docs/todolist-v0.2.md` 第 5 节。
