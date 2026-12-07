# mylovart 实现任务书 v0.2（给负责实现的模型）

你要在一个已经通过人工验收的 v0.1 项目上实现 v0.2。不要从零重写，不要改变已验证的模型调用、图像处理和项目持久化行为，除非本文明确要求。

先完整阅读同目录的 `todolist-v0.2.md`，再读 `todolist-v0.1.md` 和第 1 节列出的现有代码。产品行为以 `todolist-v0.2.md` 为准，技术约束以本文为准；两份 v0.2 文档都没有要求的变化不要做。

## 1. 开工基线

项目目录：`D:\myproject\opensource\lovart`。

现有技术栈：

- 前端：Vite、React、TypeScript、Tailwind、react-konva、Zustand、Vitest。
- 后端：Python 3、Flask、Waitress、标准库 `sqlite3`、httpx、Pillow、pytest。
- 本地生产模式：`backend/wsgi.py` 提供 API、SSE 和 `frontend/dist` 静态文件。
- 数据：默认在 `data/`，数据库、图片、密钥和代理配置都不能提交到 git。

先阅读这些文件，不要凭空假设结构：

- `frontend/src/pages/CanvasPage.tsx`
- `frontend/src/components/canvas/CanvasBoard.tsx`
- `frontend/src/components/canvas/GeneratingNode.tsx`
- `frontend/src/components/canvas/GeneratePanel.tsx`
- `frontend/src/components/chat/ChatPanel.tsx`
- `frontend/src/components/chat/Composer.tsx`
- `frontend/src/store.ts`、`history.ts`、`api.ts`、`types.ts`
- `backend/app/db.py`、`store.py`、`routes.py`、`jobs.py`、`agent.py`、`sizes.py`、`placement.py`
- 现有 `backend/tests/` 和前端测试

开工时先运行现有后端和前端测试，记录基线。已有失败先报告，不要把旧失败当成自己引入的问题，也不要顺手重构无关代码。

## 2. 本版范围和优先级

必须完成：

1. 产品名从 NOVA 改为小写 `mylovart`。
2. 项目内多页面，以及旧数据迁移。
3. Ctrl／Cmd＋滚轮缩放、普通滚轮平移、中键临时拖动画布。
4. 按尺寸和质量估算的生成百分比，以及超过预估时间 15 秒的检查提示。
5. 可展开、可持久化的 Agent 中文思考摘要。
6. 项目级参考素材栏，与对话、画布和直接出图联动。
7. 自动化测试、构建、迁移验证和 README 更新。

不做 `todolist-v0.2.md` 第 5 节列出的高级编辑、完整设计编辑器、第三方连接器、图片搜索、登录和部署功能。不要因为 Lovart 有对应按钮就顺手加入。

## 3. 不可违反的约束

### 3.1 付费调用

- 所有 pytest、Vitest 和自动化浏览器验收必须使用假模型、假任务或本地上传图片，真实付费模型调用次数必须为 0。
- 不用为了测试超时真的等待几分钟，用可注入时钟或修改任务开始时间模拟。
- 手动真实模型验证不是自动化验收的前提；需要时单独向用户确认，只用低质量、n=1。
- 超时提示绝不触发自动重试或再次出图。

### 3.2 数据和兼容性

- 不删除、不重建用户的 `data/app.db`。
- 数据库变更必须是一次性、可重复执行、带旧数据回填的迁移，不能只修改 `CREATE TABLE` 让新库可用而旧库报错。
- 首次迁移前用 SQLite backup API 留一份带日期的备份，不能用普通文件复制去复制正在 WAL 模式使用的数据库。
- 迁移代码重复运行不能重复新增页面、重复加列或重复复制参考素材。
- 图片文件复用现有 asset；参考栏和多个画布元素指向同一 asset 时，不重复保存图片文件。
- 删除参考关系、切换页面、关闭空页面都不能误删 asset。

### 3.3 现有产品行为

- 改图仍生成新图，不覆盖原图。
- 出图数量前后端都限制为 1～4，多张参考图和数量 n 不得再出现丢失问题。
- 原有连接重试、内容政策拒绝、超时失败和重启恢复规则保持。
- 密钥、完整代理地址不能进入前端、日志、测试快照或文档。
- 自动化测试不得依赖用户现有 Lovart／OpenAI 账号或浏览器登录状态。

## 4. 数据库迁移与页面模型

### 4.1 新表和字段

建议新增 `pages` 与 `project_references`：

```sql
CREATE TABLE IF NOT EXISTS pages (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL,
    name TEXT NOT NULL,
    position INTEGER NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS project_references (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL,
    asset_id TEXT NOT NULL,
    note TEXT NOT NULL DEFAULT '',
    origin TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    UNIQUE(project_id, asset_id)
);
```

为现有表补充：

- `projects.active_page_id TEXT`，可空，迁移后必填到默认页面。
- `items.page_id TEXT`，迁移后指向该项目的默认页面。
- `jobs.page_id TEXT`，用于任务所属页面、页面状态标记和删除保护；也可同时在 payload 保存，但查询不能依赖解析 JSON 才能工作。
- `jobs.started_at TEXT`，排队时为空，首次进入 running 时写入；预计进度只从这一时间开始计算。

增加必要索引：

- `pages(project_id, position)`
- `items(project_id, page_id)`
- `jobs(project_id, page_id, status)`
- `project_references(project_id, created_at)`

### 4.2 v0.1 回填

对每个旧项目执行一次事务：

1. 新建名为「页面 1」、`position=1` 的页面。
2. 把该项目所有 `items.page_id IS NULL` 的元素指向它。
3. 把该项目未结束任务的 `jobs.page_id` 回填到默认页面。
4. 把 `projects.active_page_id` 指向默认页面。
5. 把该项目已有上传、生成、改图 asset 按 `UNIQUE(project_id, asset_id)` 加入参考库；origin 按 asset.source 映射，不复制图片文件。

如果项目已经有页面，不得再创建「页面 1」。迁移异常要回滚本项目并保留明确日志，不能半迁移后继续启动。

### 4.3 页面规则

- 新建项目时同时创建页面 1，项目与默认页面在同一个事务里提交。
- 新页面 position 使用当前最大值加 1；关闭页面后允许编号有空缺，不必重排其他页面名称。
- 最后一个页面禁止删除，返回 409 和中文提示。
- 有内容页面关闭需要前端二次确认；后端仍要校验最后一页和运行中任务。
- 有 queued／running 任务的页面禁止删除，返回 409：「页面还有生成任务，完成后再关闭」。
- 删除页面只删除该页 items 和页面记录；项目对话、其他页面和参考关系保留。被其他页面或参考关系使用的 asset 不得删除。
- 切换活动页面只改变项目的 active_page_id，不改变任何任务的目的页面。

## 5. 多页面 API 与 Agent 归属

### 5.1 建议 API

可以调整路径，但语义和校验要完整：

| 方法 | 路径 | 作用 |
|---|---|---|
| POST | `/api/projects/<pid>/pages` | 新建页面并切换 |
| PATCH | `/api/pages/<page_id>` | 重命名页面 |
| DELETE | `/api/pages/<page_id>` | 关闭页面，执行最后一页和任务保护 |
| PUT | `/api/projects/<pid>/active-page` | 保存当前页面 |
| GET | `/api/projects/<pid>/pages/<page_id>/items` | 切换时读取该页元素 |

项目 state 至少返回：项目、页面列表、active_page_id、当前页 items、项目消息、参考素材、agent_running。

发送 Agent 消息时增加 `page_id`。直接出图、上传上画布、参考图添加到画布也必须带当前 `page_id`。

### 5.2 服务端出图归属

`POST /messages` 收到请求时把 page_id 存入本次 agent run 的上下文，`_run`、`_tool_generate`、`_tool_edit`、`_create_generation`、create_job、item_rects 和 placement 都使用它。

要求：

- Agent 调用 list_canvas 时列出本次 run 所属页面，而不是用户后来切换到的页面。
- 生成途中切换页面，SSE 仍按 project 推送；前端根据 item.page_id 更新对应页面。
- 页面 1 的任务不能在页面 2 创建或替换元素。
- 改图必须校验 source_item 与目标 page_id 一致，不允许无意跨页修改。
- 项目级参考素材可以跨页使用，这是唯一默认跨页的数据。

### 5.3 前端状态

建议用 `itemsByPage: Record<string, CanvasItem[]>`，不要只保留一份当前页 items 导致后台页面结果被覆盖。

- pages、activePageId、itemsByPage 分开管理。
- 当前页 items 由 activePageId 派生。
- 每个页面独立保存 view、selection 和 undo／redo 历史；至少保证切换回来不错误撤销另一页。
- 非当前页任务完成时设置页面标签提醒，切到该页后清除。
- CanvasBoard 接收明确 pageId，所有上传、放置、生成、显示全部和位置避让都以 pageId 为边界。

## 6. 画布交互改造

修改 `CanvasBoard.tsx` 当前 onWheel 和 Stage draggable 逻辑。

### 6.1 滚轮

- `e.evt.ctrlKey || e.evt.metaKey`：沿用现有以指针为中心、0.05～4 倍限制的缩放算法，并 preventDefault。
- 无 Ctrl／Cmd：同时按 `deltaY` 和 `deltaX` 改变 view.y／view.x，不改变 scale。普通滚轮／触控板滚动即可上下、左右平移。
- 平移距离可按 `deltaY／deltaX` 直接换算屏幕像素，不必再除 scale。
- 只处理画布区域的滚轮；HTML 输入框、弹层和参考栏事件不能被画布监听器截获。

### 6.2 中键临时平移

用独立状态保存 `isMiddlePanning`，不要把用户当前 tool 永久改成 pan：

- `button === 1` 时 preventDefault、记录起点和起始 view，进入临时平移。
- mousemove 更新 view.x／view.y。
- window 级 mouseup、blur 和组件卸载都要结束状态。
- 中键路径不能触发图片 click、图片 drag、stage generate click 或 selection 改变。
- 中键拖动时显示 grabbing，结束后恢复当前 tool 的 cursor。
- 原有拖动工具和底部缩放按钮继续可用。

为纯计算抽取可测试函数：滚轮后的 view、中键拖动后的 view。浏览器测试至少覆盖普通滚轮不缩放、Ctrl 滚轮缩放、中键松开恢复、输入框滚轮不受影响。

## 7. 预计进度和超时提示

### 7.1 统一估算函数

在新增的后端纯函数模块中实现，禁止前端、Agent、直接出图各写一套不同数值：

```python
GENERATE_BASE = {"low": 17, "medium": 22, "high": 31, "auto": 31}
EDIT_BASE = {"low": 18, "medium": 23, "high": 32, "auto": 23}

factor = max(1.0, (width * height) / (1024 * 1024)) ** 0.2
estimated_seconds = round(base_seconds * factor)
```

规则：

- generate 使用 GENERATE_BASE，edit 使用 EDIT_BASE。
- 未知 quality 回退 auto；非法尺寸要报错，不能产生 NaN 或 0 秒。
- ratio=auto 在拿到实际尺寸前按 1024×1024 估算。
- n=1～4 不乘张数。
- 3840×2160 高质量应约 47 秒，与 v0.1 的 4K 实测 46 秒接近。
- 将 estimated_seconds 写入 job 和生成中 item 的 payload，前端不自行猜另一份数值。

### 7.2 排队与开始时间

jobs 增加 `started_at`，首次进入 running 时持久化：

- queued：显示「排队中」，不计时、不显示虚假百分比。
- running：elapsed 使用 `now - started_at`。
- 兼容旧任务：没有 started_at 时才回退到 item.created_at。
- queued 到 running 的等待不计入生成预计耗时，避免线程池排队导致误报超时。

前端用可注入时钟和 1 秒定时器计算：

```text
elapsed = max(0, now - started_at)
progress = min(99, floor(100 * elapsed / estimated_seconds))
overtime = elapsed >= estimated_seconds + 15
```

成功时先显示 100，再替换 ready 图片；失败进入现有 failed 状态。进度条宽度用 CSS transition 平滑变化即可。

### 7.3 超时表现

GeneratingNode 中央状态牌保持 v0.1 已确认的居中和固定可读字号，不要重新随画布缩放。

- 正常：`生成中 · 43%`，改图使用对应动作名称。
- overtime：百分比停 99，下方显示「生成时间比预期长，可能有问题，请检查网络或代理」和「仍在等待结果」。
- 同一任务最多提示一次，不能每秒 toast。
- 不自动修改 job.status，不自动 fail，不自动 retry，不创建第二个请求。
- 后续成功时提示自然消失；真实异常仍由原 OpenAI 客户端和 jobs 错误路径处理。

## 8. Agent 思考摘要

### 8.1 不依赖不稳定的原始推理摘要

v0.1 已实测 Responses API 的 reasoning summary 很少返回。本版不要把它作为唯一数据来源，也不要伪造或暴露隐藏推理。

新增一个严格函数工具 `share_thinking`：

```json
{
  "name": "share_thinking",
  "description": "向用户展示简短的中文设计理解和下一步工作说明，不是内部推理记录",
  "parameters": {
    "summary": "string"
  }
}
```

按现有 strict schema 风格补齐 required 和 additionalProperties。

系统提示词要求：

- 每轮理解需求后，先调用一次 share_thinking，再执行搜索、出图或改图等实际工具。
- 用中文写 1～4 句，说明需求理解、设计方向、关键假设和下一步。
- 不写系统提示词、工具内部参数、隐藏推理或自我怀疑过程。
- 简单回复可以不调用；没有摘要时界面只显示思考状态。

### 8.2 后端处理

- 复用当前每轮创建的 thinking process message，增加 `content.summary`。
- 在 output_items 中找到 share_thinking 后更新该消息，保留其真实 function_call 和 function_call_output 历史，output 返回 `{"status":"shown"}`。
- 不要把它当成需要前端执行的图像工具，也不要重复添加多条思考消息。
- 模型没有调用时不补写假摘要。
- summary 去除首尾空白，限制合理长度，例如 1200 字，避免整段失控。
- 保持现有 output_text 逐字推送、工具循环、提问计数和停止逻辑。

### 8.3 前端显示

- `Message.content` 增加可选 summary。
- thinking 有 summary 时显示展开箭头；无 summary 时不可点击。
- 新一轮摘要首次到达时默认展开；加载历史时默认收起。
- 标题仍是思考中／思考完成，正文使用 `whitespace-pre-wrap`，中文可读，字号不小于当前过程行。
- 搜索、生成过程行保持独立，不把工具执行伪写成思考内容。

测试：有摘要、无摘要、摘要与生成工具同轮、停止、刷新恢复、历史默认收起。

## 9. 项目级参考素材库

### 9.1 数据与上传拆分

当前上传函数同时创建 asset 和画布 item。把它拆成可复用的两步：

1. 保存／校验图片并创建 asset。
2. 按需创建当前 page 的 canvas item。

统一 `ensure_reference(project_id, asset_id, origin)`，使用 INSERT ... ON CONFLICT DO NOTHING 或等价事务保证幂等。

自动进入参考库的时机：

- 对话上传、画布上传、拖入、粘贴、图片链接。
- 参考栏本地上传和链接上传；只创建 asset 与参考关系，不创建画布 item。
- generate／edit 成功创建 asset 后。
- v0.1 数据迁移回填。

参考栏上传沿用单张 30MB、图片格式识别、链接超时等限制。链接只允许 http／https，重定向后也要校验；不能访问 localhost、内网地址或 file://，避免 SSRF。失败时中文提示，不留下半成品 asset 或参考关系。

### 9.2 建议 API

| 方法 | 路径 | 作用 |
|---|---|---|
| GET | `/api/projects/<pid>/references` | 列表，支持 q、origin、sort |
| POST | `/api/projects/<pid>/references/upload` | 本地上传，只进参考库 |
| POST | `/api/projects/<pid>/references/url` | 链接上传，只进参考库 |
| PATCH | `/api/references/<id>` | 修改 note，限制 200 字 |
| DELETE | `/api/references/<id>` | 只删除参考关系 |
| POST | `/api/references/<id>/place` | 用同 asset 在当前 page 创建 item |

place 使用现有 find_positions 避让；重复放到画布允许，因为每次是独立画布元素，但参考关系仍只有一条。

### 9.3 对话与直接出图共用

- 参考栏「引用到对话」与 Composer 的图片标签使用同一组 asset_id。
- 发送后保留 v0.1 的消息 refs；历史消息的名称从 asset／reference 获取，不能只从当前页 items 查，否则未上画布的参考图会显示成通用「图片」。
- GeneratePanel 新增「从参考库选择」，保留原上传、链接、画布选择；合并 ID 时继续使用已验证的 mergeRefIds，去重且不修改原数组。
- note 作为对应 asset 的用途说明传给 Agent。`record_user_message` 的 ref_note 要包含 asset_id 和 note，图像输入顺序与说明顺序一致。
- 直接出图把 reference_notes 一并存入 job payload；构造模型请求时把编号和用途说明加入文本提示，但 asset.prompt 仍保存用户原提示词，信息卡不要被内部说明污染。
- Agent 仍需按 v0.1 规则说明每张图参考什么，参考图和 n 参数不得丢失。

### 9.4 前端布局

新增 `ReferencePanel`，CanvasPage 改为 Chat / Reference / Canvas 三栏：

- 中间栏默认约 280～320px，可折叠；折叠状态可保存在前端本地。
- 双列卡片，缩略图、名称、尺寸、来源、note 和更多操作。
- 搜索、来源筛选、最近／最早排序。
- 空状态使用产品文档文案。
- 「添加到画布」始终使用当前 activePageId；后台生成页面不是当前页时也不例外。
- 删除参考只 DELETE 关系，前端不移除任何 canvas item 或 asset。
- 窗口较窄时优先折叠参考栏，不压缩对话输入和画布到不可用。

## 10. 产品改名

全局搜索 `NOVA` 和 `Nova`，修改用户可见名称、Logo 文案、浏览器 title、Agent 显示名、README 和示例文本。

- 显示统一为小写 `mylovart`。
- 根目录、Python 包、前端 import 别名、数据目录不做无意义重命名。
- npm 包名可改为 mylovart-frontend，但不能影响脚本和构建路径。
- 不修改 Lovart 官方调研项目或把其素材提交到仓库。

## 11. 里程碑与完成标准

按顺序执行。每个里程碑先跑相关测试再进入下一个；只有范围冲突、数据迁移风险或需要真实付费调用时才暂停询问。

### M0 基线、改名和迁移

- 现有测试基线已记录。
- 用户可见 NOVA 全部替换为 mylovart。
- 新库和 v0.1 旧库都能启动，旧项目自动有页面 1、active_page_id 和参考素材。
- 迁移运行两次结果一致，备份存在，原图片文件未变。

### M1 多页面

- 新建、切换、重命名、关闭页面全部可用，最后一页和生成中页面受保护。
- 两页分别上传图片互不串页，对话和参考库共享。
- 每页撤销历史独立，刷新恢复最后打开页面。
- 假 Agent 在页面 1 生成时切到页面 2，结果仍落页面 1，并有标签提醒。

### M2 画布手势

- 普通滚轮／触控板滚动可上下、左右平移，Ctrl／Cmd 滚轮缩放。
- 任意工具下中键临时平移，不误选、不出图、不移动图片。
- 窗口外松开、窗口失焦后不卡中键状态。
- 弹层和输入区域滚轮行为正常。

### M3 预计进度

- 估算函数覆盖七个比例、四档质量、出图／改图、4K 和非法输入。
- queued 不计时，running 从 started_at 计算，刷新不归零。
- 未完成最多 99%，成功 100%。
- 模拟 estimated＋14.9 秒不提示，estimated＋15 秒提示。
- 超时后继续成功和后续真实失败两条路径都通过，且没有自动重试。

### M4 思考摘要

- share_thinking 工具调用进入 thinking.summary，中文可展开，刷新恢复。
- 同轮生成、改图、搜索不受影响，无摘要时不伪造。
- 自动化测试使用假 Responses 流，不调用真实文本模型。

### M5 参考素材库

- 各上传来源和生成／改图结果自动入库且去重。
- 参考栏上传不上画布，place 后才进入当前页。
- note、搜索、筛选、排序、引用、移出参考均可用。
- 同一素材能跨页放置，移出参考不影响任何画布元素。
- 对话和直接出图共用参考库，多参考 ID 和 n 保持正确。

### M6 收尾

- 后端 pytest、前端 Vitest、tsc、Vite build 全通过。
- 用假模型完成一次「上传参考 → Agent 思考摘要 → 页面 1 生成 → 切页面 2 → 参考库复用」的端到端验收。
- README 更新三栏布局、多页面、画布手势、预计进度含义、数据迁移与备份。
- 不保留临时项目、测试图片、浏览器进程和调试日志。

## 12. 必测清单

### 后端单元测试

- 迁移幂等、旧项目回填、最后一页保护、页面任务归属。
- 估算表、4K 公式、非法尺寸、unknown quality。
- queued／running 时间字段、超时阈值、超时不改 job 状态。
- share_thinking 历史、无摘要和长度限制。
- reference 幂等、note、删除关系不删 asset、跨页 place。
- 非法链接、内网链接、重定向到内网、超大文件。

### 前端单元与交互测试

- itemsByPage 后台更新、当前页派生、独立历史。
- 滚轮／中键纯函数和事件边界。
- 假时钟下百分比、99% 上限、刷新、超时和成功。
- 思考摘要展开与历史默认收起。
- 参考选择合并、取消引用、跨页添加、移出参考。

### 构建与回归

- 继续跑 v0.1 的比例、找空位、重试、提问计数、Pillow、CRUD 和 Agent 测试。
- 重点回归多张参考图、生成数量 n、画同款、重启恢复和中文错误。
- 检查构建产物里没有密钥、代理认证信息、调研截图或 Lovart 官方素材。

## 13. 汇报格式

完成后用中文汇报：

1. 对照 v0.2 功能清单，哪些完成、如何验证。
2. 数据库迁移怎样验证，备份在哪里。
3. 后端／前端测试数量、构建结果和实际浏览器验收路径。
4. 自动化测试真实付费模型调用次数，必须为 0。
5. 未验证项和需要用户人工确认的真实出图效果。
6. 服务实际地址和启动状态；不要把逻辑预览端口当成真实服务端口。

没有实际验证的项目不要写成已通过，不要为了赶进度扩大 v0.2 范围。
