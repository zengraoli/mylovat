# mylovart · 图像设计工具 v0.3

单人本地使用的 AI 图像设计网页工具。一个项目包含连续对话、项目级参考素材库和多个独立画布页面，支持 Agent 出图、直接出图、画布多图整理、本地图片处理和选区消除。深色界面。

- 当前产品需求：`docs/todolist-v0.3.md`
- 当前技术方案与验收规则：`docs/todolist-task-v0.3.md`
- v0.2 背景：`docs/todolist-v0.2.md`

## v0.3 功能

- **框选与全选**：选择工具下从空白处拖动，四方向框选均采用相交即选中；Shift 框选追加；画布获得焦点后 Ctrl／Cmd＋A 只全选当前页 ready 图片。输入框、文本域、可编辑区域和弹层保留自己的文字全选行为。
- **多图整体操作**：选中图片实时同步拖动，Ctrl／Cmd＋D 整批复制，Delete／Backspace 整批删除。副本统一偏移 40、40，保持相对位置；每批操作只产生一条撤销记录。
- **持久化编组**：两张以上图片可创建编组，点击或拖动任意成员都作用于整组；Shift 点击按组追加或移除。完整编组可解除；复制完整编组会建立独立的新组，不支持跨页或嵌套编组。
- **整理、对齐与分布**：自动整理使用 `ceil(√n)` 列、40 画布单位间距和行列最大尺寸；提供六种对齐及水平／垂直等间距分布。分布保持首尾不动，空间不足时允许负间距，不缩放图片。
- **合并图层**：按 z 顺序把所选 ready 图片合成透明 PNG，使用画布显示位置和尺寸，输出最长边不超过 4096。原 asset 和参考关系保留；合并、撤销和重做使用原 item ID，不会重新生成另一张图。
- **多图工具栏**：相对全部选择的包围盒顶部居中，窄画布贴边；包含自动整理、创建／解除编组、合并、对齐、分布和所选原图 ZIP 下载。ZIP 文件名含清理后的名称与短 ID，避免重名。
- **单图工具栏**：主栏为快捷编辑、变清晰、去背景、更多、画同款、下载；更多菜单为扩图改比例、智能消除、裁剪、调色、翻转与旋转。
- **本地变清晰**：2× 高质量重采样与适度锐化，最长边最多 4096，保留 alpha。它不调用模型，也不会恢复原本不存在的细节。
- **本地调色**：亮度、对比度、饱和度 50%～150%，色温 -100～100；支持即时近似预览、重置、取消和应用为新图。最终像素由 Pillow 确定性地处理，保留 alpha，不调用模型。
- **智能消除**：在原图上涂抹临时 mask，支持笔刷、逐笔撤销／重做、清空和质量选择，默认低质量、一次一张。只有点击「消除为新图」才调用模型；取消和 Escape 不请求。后端只把 mask 内的模型结果合成回处理后的原图，选区外保持原像素，输出不透明 PNG。

多页面、参考素材、预计进度、Agent 思考摘要、内容政策提示、失败手动重试、中键平移和 Ctrl／Cmd＋滚轮缩放等 v0.2 行为继续保留。生成中或失败占位框不参与框选、编组和合并。

## 技术栈

- 后端：Python 3 + Flask，标准库 `sqlite3`、httpx、Pillow、Waitress
- 前端：Vite + React + TypeScript + Tailwind v4 + react-konva + Zustand
- 出图和 Agent 循环在服务端后台线程执行，SSE 推送状态，状态先写 SQLite 再推送
- `backend/wsgi.py` 在本地生产模式同时提供 API、SSE 和 `frontend/dist` 静态文件

## 环境要求

- Windows 10/11（代码跨平台，Linux 部署不在当前版本范围内）
- Python 3.11+
- Node.js 与 npm（前端开发和构建需要）

## 配置密钥

复制 `.env.example` 为 `.env` 并填写：

| 变量 | 说明 |
|---|---|
| `OPENAI_API_KEY` | OpenAI 密钥（出图、智能消除和 Agent 文本模型） |
| `OPENAI_TEXT_MODEL` | 文本模型 |
| `OPENAI_IMAGE_MODEL` | 图像模型 |
| `OPENAI_PROXY_URL` | 只给 OpenAI 请求用的代理；为空则直连 |
| `DEEPSEEK_API_KEY` | DeepSeek 密钥（联网搜索、读网页） |
| `DEEPSEEK_BASE_URL` | DeepSeek 接口地址 |
| `PORT` | 后端端口，默认 3000 |
| `DATA_DIR` | 数据目录，默认 `./data` |

密钥和完整代理地址只存在于服务端，不会进前端代码和日志。`.env` 不进 git。

## 从零启动（Windows）

在 Git Bash 中执行：

```bash
python -m venv .venv
.venv/Scripts/python -m pip install -r backend/requirements.txt
cd frontend && npm install && npm run build && cd ..
.venv/Scripts/python backend/wsgi.py
```

打开 http://127.0.0.1:3000 。

开发模式：

```bash
.venv/Scripts/python -m pip install -r backend/requirements-dev.txt
.venv/Scripts/python dev.py
```

开发界面为 http://127.0.0.1:5173 ，Vite 把 `/api` 代理到 3000 端口；正式运行请使用 `backend/wsgi.py` 的 Waitress。

## 测试与构建

```bash
# 后端 pytest：假模型、临时数据库和本地生成图片
.venv/Scripts/python -m pytest backend/tests -q

# 前端 Vitest：纯函数、历史、组件和假 API
cd frontend && npm test

# TypeScript 检查和生产构建
cd frontend && npx tsc -b && npm run build
```

测试覆盖 v0.1／v0.2 的比例、找空位、重试、多页面、参考素材、生成数量、思考摘要、进度和 Agent 流程，以及 v0.3 的迁移、页面归属、事务回滚、框选纯函数、编组闭包、布局、合并、ZIP、本地图片工具、mask 校验、选区外合成和手动重试。

自动化测试不得调用真实付费模型。真实模型效果验证必须由用户另行明确确认，并只使用低质量、`n=1`。

## 数据、v0.3 迁移与备份

所有用户数据在 `DATA_DIR`（默认 `./data`）：

- `data/app.db`：项目、页面、画布元素、编组、对话、任务和参考关系。
- `data/assets/`：上传、生成和改图原图；多个页面和参考关系复用同一 asset。删除画布元素、解除编组和合并不会删除仍被复用的 asset。
- `data/masks/`：消除任务的临时蒙版。成功或移除失败任务后清理；失败任务暂时保留 mask，仅用于用户明确点击的手动重试。文件名使用服务端 job ID，不使用用户文件名，也不向前端暴露绝对路径。
- `data/backups/app-v03-日期时间.db`：v0.2 数据库首次升级 v0.3 前通过 SQLite backup API 创建的一致性备份。

首次 v0.3 启动会幂等地给 `items` 增加可空 `group_id`，旧数据全部为 `NULL`，并建立 `(page_id, group_id)` 索引。迁移不会删除或重建 `app.db`，不移动项目、页面或图片；重复启动不会重复备份或修改编组。旧版 v0.1 数据仍先按原兼容逻辑回填页面和参考关系。

手动完整备份前请停止服务再复制整个 `data/`；不要在 WAL 运行时用普通文件复制代替 SQLite 备份。

## 使用要点

- **框选**：选择工具下从空白处拖动；Shift 追加。Escape 取消未完成的框选，框选后的 click 不会清空结果。
- **快捷键**：画布获得焦点后，Ctrl／Cmd＋A 当前页全选，Ctrl／Cmd＋D 批量复制，Delete／Backspace 批量删除，Ctrl／Cmd＋Z 撤销，Ctrl／Cmd＋Y 或 Shift＋Ctrl／Cmd＋Z 重做。
- **编组与整理**：选中两张以上图片使用顶部多图工具栏；只有完整单一编组且没有额外散图时显示「解除编组」。分布至少三张。
- **合并**：合并是本地像素合成，不是可逆向拆分的设计源文件。撤销可恢复原画布元素，重做恢复原合并 item 和 asset。
- **本地工具**：变清晰、调色、整理、对齐、分布、合并、裁剪和翻转旋转不调用模型；快捷编辑、扩图、去背景和智能消除会调用图像模型。
- **智能消除**：更多 → 智能消除，涂抹、选择质量后点击「消除为新图」。失败不会自动重试；只有失败卡片的「重试」会再次请求。预计进度不是模型实时进度。
- **参考素材与页面**：参考素材跨页面复用；页面切换、后台任务和 Agent 更新只写入各自页面，不覆盖其他页面的选择或历史。

## 范围说明

本版不包含拆分图层、多角度、矢量化、GIF、改文字、移动位置、实物效果、嵌套编组、完整图层面板、多人协作或第三方服务，也不设置这些无行为入口。
