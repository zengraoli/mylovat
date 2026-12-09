# mylovart 实现任务书 v0.6（给负责实现的模型）

你要在已经完成的 v0.5 项目上增量实现 v0.6。不要从零重写，不要改变既有模型列表、画布选择／编组／右键行为、生成参数、任务重试和撤销重做语义。

先完整阅读同目录的 `todolist-v0.6.md`，再阅读 v0.3 的涂抹消除、v0.4 的模型与费用、v0.5 的对话参考和首页导航实现。人类版定义产品行为，本文定义技术约束和验收标准；两份文档都没有要求的功能不要做。

## 1. 开工基线与调研结论

项目目录：`D:\myproject\opensource\lovart`。

现有技术栈：React、TypeScript、Vite、Tailwind、Zustand、react-konva；Python 3、Flask、Waitress、SQLite、httpx、Pillow；Vitest、pytest。

先阅读：

- `frontend/src/pages/HomePage.tsx`、`CanvasPage.tsx`
- `frontend/src/components/canvas/CanvasBoard.tsx`、`SelectionTools.tsx`、`CanvasContextMenu.tsx`、`EraseEditor.tsx`、`GeneratePanel.tsx`、`GeneratingNode.tsx`、`ImageInfoCard.tsx`
- `frontend/src/components/chat/ChatPanel.tsx`、`Composer.tsx`
- `frontend/src/components/projects/ProjectSidebar.tsx`
- `frontend/src/store.ts`、`api.ts`、`types.ts`、`index.css`
- `backend/app/openai_client.py`、`jobs.py`、`routes.py`、`agent.py`、`image_models.py`、`image_pricing.py`、`db.py`、`store.py`
- 现有 pytest、Vitest 和 `frontend/e2e/v04.mjs`、`v05.mjs`

2026-12-08 已实际查看 Lovart：

- 首页输入框「＋」包含上传文件和添加素材；本版只实现本地图片参考，不引入素材库。
- 画布评论工具可在图片上放置编号标记，编号会进入 Agent 输入；本版吸收“编号定位＋修改说明”，不实现多人评论系统。

OpenAI 官方文档确认：

- GPT Image 2.5／2.6 的 `POST /v1/images/edits` 支持独立透明 PNG `markup`，原图必须是第一张输入图。
- `markup` 与原图方向校正后的宽高必须一致，必须含透明像素，不能把标注层直接扁平化到原图。
- `markup` 与 `mask` 不能在同一次请求中混用；两者各自最多 16,777,216 像素，标注文件最多 50 MB。
- markup-guided edit 与普通 edit 使用相同 token 费率，没有额外标注费；complexity 本身不额外收费。
- 图片输出 $30／百万 token；图片输入 $8、缓存图片输入 $2、文字输入 $5、缓存文字输入 $1.25／百万 token。

官方来源：

- `https://developers.openai.com/api/docs/guides/image-generation`
- `https://developers.openai.com/api/docs/pricing`
- `https://developers.openai.com/api/docs/guides/image-cost-calculator`

这些结论不是要求调用真实付费模型。自动化测试继续使用假客户端，真实付费调用必须为 0。

先运行现有测试并记录基线。已有失败先报告，不要重构无关模块。

## 2. 必须完成与明确不做

必须完成：

1. 单图涂抹选区修改：选区＋修改提示词，选区外像素由后端保护。
2. 单图编号圈选评论：透明 markup、多个修改说明、直接修改和发送至 Agent 两条路径。
3. 首页首句需求的本地图片暂存、预览、上传和随首条消息发送。
4. 完整图像 usage 费用记录、美元与积分换算、Agent 文字费用记录和费用汇总。
5. 小／标准／大三档界面字体，本机持久化并兼容窄屏。
6. 数据库 v6 幂等迁移、备份、测试、README 和生产构建。

明确不做：

- 多人协作评论、回复、已解决状态、评论中心。
- 独立素材库、技能、连接器、多会话、充值支付、多用户体系。
- 本版不启用真实积分扣费、余额拦截、预冻结或欠费；只做用量记录和积分换算。
- 新模型、视频、SVG、GIF、自动付费实测或新的自动付费重试。
- 不把 `markup` 和 `mask` 混用，不让旧 GPT Image 2 调用 markup。

## 3. 不可违反的约束

### 3.1 付费和任务语义

- 涂抹、圈选、编辑说明、调整字体、选择首页参考和费用查询均不得调用模型。
- 只有用户点击「直接修改」或明确发送 Agent 消息后才能进入既有付费流程。
- 「发送至对话」只准备下一条消息，不自动发送、不自动出图。
- 所有新图像工具一次只生成 1 张，默认质量为低，结果为新 asset 和新 item，原图保留。
- 新工具沿用现有失败、内容政策、占位框、信息卡、画同款和撤销重做语义；不要自动追加第二次模型调用来“修正”结果。
- mask 和 markup 请求均禁止客户端内自动付费重试；失败后由用户手动重试。

### 3.2 数据和归属

- 所有 item、annotation、usage、费用汇总和项目资源都必须在服务端校验 project/page 归属，不能信任前端 projectId。
- 不删除或重建 `data/app.db`。首次从 v5 升级前使用 SQLite backup API 备份。
- 原图、生成图和标注文件分开保存；标注文件不得出现在画布、项目封面或普通参考素材列表中。
- 日志不得记录密钥、代理地址、完整提示词、评论全文、图片内容或 base64。
- 前端显示的费用不能作为后端记账依据；后端根据请求快照和返回 usage 计算。

### 3.3 历史与兼容

- 原 `/api/items/<iid>/erase` 和智能消除行为保留，可复用组件和底层函数，但不能改变“消除”的提示词。
- 原有快捷编辑、扩图、去背景、模型高清和本地调整不走新的 markup 路径。
- 新图产生后继续使用 parent_asset_id、既有 placement 和信息卡；原 item 不被替换。
- 首页首句需求继续自动命名，但必须防止刷新、前进后退或 React 重挂载造成重复发送。

## 4. 标定修改的统一交互

建议新增：

- `frontend/src/components/canvas/AnnotateEditor.tsx`
- `frontend/src/components/canvas/RegionEditEditor.tsx`，或从 EraseEditor 抽出共享笔刷组件
- `frontend/src/lib/annotations.ts`
- `frontend/src/lib/annotations.test.ts`

单图工具栏与右键菜单共享「标定修改」命令。锁定、隐藏、非 ready 或无 asset 的图片不能进入。

编辑器至少包含两个页签：

1. 「涂抹选区」：笔刷、撤销一笔、重做、清空、质量、修改说明、取消、生成新图。
2. 「圈选评论」：添加／移动编号、编辑说明、删除、质量、直接修改、发送至对话、取消。

要求：

- 编辑层以原 asset 的像素坐标为唯一坐标系，显示坐标与世界坐标、屏幕坐标之间必须通过当前缩放换算。
- 窗口 resize、画布缩放和侧栏拖宽后标记位置仍准确；不能直接用 clientX 当作图片像素。
- 编辑器打开时隔离底层画布的拖动、框选、删除、全选、复制和右键快捷键。
- 未提交前关闭不调用接口；直接修改和发送对话共用一个草稿，但不能双提交。
- 提交中禁用按钮；失败保留草稿并显示中文错误，不能清空用户说明。

## 5. 涂抹选区修改

### 5.1 前端

复用 EraseEditor 的 RGBA mask 生成方式：白色不透明底，涂抹区域通过 `destination-out` 变透明。笔刷坐标、undo/redo 和清空沿用现有测试语义。

必须新增非空 `instruction`。提交 FormData：

```text
mask: PNG
instruction: 用户修改说明
model / quality / complexity: 当前有效设置
```

不提交项目 `size`；后端始终根据方向校正后的原图推导请求尺寸，并忽略旧客户端可能传入的 `size`。无涂抹或无说明时禁用提交。默认质量 `low`，`n=1`。

### 5.2 接口与任务

新增：

```http
POST /api/items/<iid>/region-edit
Content-Type: multipart/form-data
```

复用 erase 的 mask 校验、上传上限、尺寸一致性和透明区域检查，新增 instruction 长度与空白校验。

任务 payload 使用 `tool='region_edit'`，保留 source_item_id、设置快照、费用预估和页面归属。`DEFAULT_COMPLEXITY_BY_OPERATION` 增加 `region_edit='low'`，TOOL_NAMES 增加「选区修改」。请求尺寸只由方向校正后的原图推导：先保持宽高比调整到合法模型尺寸，不能采用项目生成尺寸、比例或前端传入的其他 `size`；占位 item 直接使用原始 asset 宽高。

模型提示词建议：

```text
Edit only the content inside the transparent mask area according to this instruction: <instruction>.
Reconstruct or modify that region naturally to match the surrounding scene.
When deleting text or an object, completely remove all text, strokes, shadows, remnants and fragments inside the mask, then fill naturally from the surrounding background.
Do not create replacement text, retype or rearrange text, move or redraw other content, or expand the mask.
Keep every pixel outside the mask unchanged. Do not add annotations or borders.
```

必须保留用户原始修改说明。后端仍调用 `/v1/images/edits` 的 `mask` 字段。返回后 mask 外取方向校正后的完整分辨率原图，mask 内取恢复到原图宽高的模型结果，再保存透明／不透明属性符合现有规则的 PNG；最终 asset 与 item 必须使用原始 asset 宽高，不能只改占位框。

不能把“mask 是精确边界”写成绝对承诺；只能保证 mylovart 合成时保护选区外像素。

原 `/erase` 可以调用共用底层函数，但继续使用原消除提示词和 `tool='erase'`。

## 6. 圈选评论与透明 markup

### 6.1 标记和说明

前端草稿结构：

```ts
interface AnnotationPoint {
  id: string
  number: number
  x: number // 原图像素
  y: number
  radius: number
  instruction: string
}
```

- 点击添加，拖动移动，删除后按当前顺序重新编号。
- 半径按原图短边比例计算，并允许在纯函数中做边界约束。
- 至少 1 个标记，所有说明 trim 后非空才能提交。
- 单图标记数量设置合理上限，建议 20；说明总长度设置上限并服务端复核。

生成透明 RGBA PNG：

- 宽高原 asset.width／height。
- 每个标记绘制清晰圆圈和编号；必要时可使用短箭头，但不要绘制整图背景。
- 编号在模型输入中必须与 comments JSON 的编号一致。
- 不将圆圈或文字直接画进原图，不用 JPEG。

### 6.2 模型能力

在 `image_models.py` 的单源 KV 中增加：

```py
supports_markup = True  # gpt-image-2.5-*、gpt-image-2.6-*
supports_markup = False # gpt-image-2
```

`DEFAULT_COMPLEXITY_BY_OPERATION` 增加 `markup_edit='low'`。旧模型入口禁用并提示「GPT Image 2 不支持圈选评论，请改用涂抹选区或切换 GPT Image 2.5／2.6」。

后端必须再次校验，不能只靠前端禁用。

### 6.3 OpenAI 客户端

扩展 `edit_images(..., markup_path=None)`，保持现有调用方兼容：

- 仅允许单张源图和 `n=1`。
- 第一张 `image` 永远是原图；追加 multipart 字段 `markup=('markup.png', handle, 'image/png')`。
- `markup_path` 与 `mask_path` 同时存在时立即抛出 ValueError，不能发请求。
- markup 与 mask 都使用 `allow_retries=False`。
- 保留现有 model、prompt、size、quality、complexity、background 和 output_format 参数。

提示词至少包含：

```text
Apply the numbered edits to the corresponding marked objects in the first image.
The separate transparent markup layer only indicates locations and numbers; it is not part of the desired output.
1. <instruction>
2. <instruction>
Preserve unrelated objects, composition, colors and text. Remove all circles, numbers and annotation marks from the finished image.
```

markup 结果不执行 mask 合成，因为本请求没有 mask；保存前必须将模型返回图恢复到方向校正后的原始 asset 宽高，并据此写入最终 asset 与 item。模型请求本身必须保持原图宽高比，不能依赖把不同比例的项目尺寸结果简单拉伸。信息卡和文档必须说明它不保证圈外像素完全不变。

## 7. 标注持久化与 Agent 路径

### 7.1 数据表

数据库 v6 新增 `image_annotations`，建议字段：

```sql
id TEXT PRIMARY KEY,
project_id TEXT NOT NULL,
source_item_id TEXT NOT NULL,
filename TEXT NOT NULL,
comments TEXT NOT NULL,
created_at TEXT NOT NULL
```

标注文件保存到 `data/annotations/<project_id>/<annotation_id>.png`，数据库只保存文件名或相对路径，禁止保存 base64。

新增 `MAX_MARKUP_BYTES = 50 * 1024 * 1024`，同时校验 PNG、RGBA／透明像素、非空标注、尺寸和像素上限。源图方向校正必须与 markup 一致。

### 7.2 直接修改

新增：

```http
POST /api/items/<iid>/markup-edit
Content-Type: multipart/form-data

markup: PNG
comments: JSON 字符串
model / quality / complexity
```

不提交项目 `size`；服务端创建 annotation，随后创建 `tool='markup_edit'` 的既有 edit job，并始终按方向校正后的原图推导保持宽高比的合法请求尺寸，忽略项目尺寸及旧客户端传入值。占位 item 使用原始 asset 宽高。接口返回 202、job_id、item_id、annotation_id，失败时清理未使用文件和未完成记录。

### 7.3 发送至对话

前端点击「发送至对话」时先保留本地草稿，不上传、不发送。用户最终点击发送消息时：

1. 通过 `POST /api/projects/<pid>/annotations` 上传 source_item_id、markup 和 comments，获得 annotation_id。
2. 在现有 messages JSON 中增加 `annotation_id`，与文本、ref_asset_ids、page_id、image_settings 一起提交。
3. 上传或消息失败时保留 Composer 草稿；重试不能重复发送消息。

消息记录必须保存 annotation_id，使重试和刷新后仍能读取。Composer 显示「图片标注·N 条说明」及源图缩略图，可移除；移除不等于删除项目图片。

Agent 增加一个受控工具，例如 `edit_annotated_image(annotation_id)`：

- 只能使用当前项目、当前页面、当前消息关联的 annotation。
- 读取 comments 和 markup，创建 `markup_edit` job，参数使用消息中的图像设置快照。
- 不允许 Agent 任意传服务器文件路径，不允许把 annotation 用到另一个源图。
- 出图后仍遵循现有 `view_image` 收尾规则，按真实结果描述，不能把评论目标当成已完成效果。

直接修改与 Agent 修改最终共用同一个 job 构造函数和 OpenAI markup 路径，不能各写一套。

## 8. 首页参考图

### 8.1 暂存

HomePage 新增本地状态：

```ts
interface PendingHomeReference {
  id: string
  file: File
  previewUrl: string
}
```

- 支持文件选择、drop、paste，过滤 `image/*`，数量建议最多 8，并复用服务端上传大小限制。
- 预览使用 object URL，移除和组件卸载时 revoke；不要读成 base64 放进全局 store。
- 可按 name／size／lastModified 去重；参考顺序即上传和发送顺序。
- 项目创建前不调用上传接口，不写 sessionStorage／localStorage 中的大文件。

### 8.2 创建和发送

成功路径：

1. `createProject('未命名项目')`，得到 project 和 active_page_id。
2. 使用现有 `uploadFiles(pid, files, activePageId)` 一次上传，收集返回 items 的 asset_id，保持顺序。
3. 导航到项目，state 包含 `initialPrompt`、`initialRefIds`、`autoSend: true`。
4. CanvasPage load 完成后调用 `sendMessage(pid, prompt, initialRefIds, activePageId)`。

防止重复发送：

- 在调用 sendMessage 前用 `navigate(location.pathname, { replace: true, state: null })` 清除一次性 state，同时保留 ref 防重入。
- 只清 state，不清用户已上传的 asset；失败提示应允许用户手动重试。
- 无参考时保持原行为，initialRefIds 为 `[]`。

失败路径：

- 项目创建失败：停留首页，保留 prompt 和暂存文件。
- 项目已创建但参考上传失败：明确显示「项目已创建，首句需求尚未发送」，提供打开项目和重试上传的入口；重试使用已有 project，不能重复创建项目。
- 部分上传成功时不能假装全部成功，也不能自动发送；打开项目后可继续使用已上传图片。

增加 HomePage、CanvasPage 和端到端回归，覆盖有参考、无参考、上传失败和刷新不重复发送。

## 9. 费用引擎

### 9.1 保留预估，补齐实际费用

`image_pricing.py` 现有 output_tokens 公式保留。已复核：

- `gpt-image-2`、1024×1024、high 为 7024 output tokens、$0.21072，与官方 $0.211 示例一致，**不要误改成其他 base**。
- GPT Image 2.6、1024×1024、low 为 824 tokens、$0.02472。

将 `PRICING_VERSION` 更新为 `2026-12-08`，新增版本化费率 KV：

```py
IMAGE_RATES = {
  'text_input': Decimal('5'),
  'cached_text_input': Decimal('1.25'),
  'image_input': Decimal('8'),
  'cached_image_input': Decimal('2'),
  'image_output': Decimal('30'),
}
```

当前 Agent 默认 `gpt-6.2-sol` 的 2026-12-08 Standard 价格 KV：输入 $2、缓存输入 $0.10、输出 $10、30 分钟 cache write $2.50／百万 token。模型或服务层级变化时必须另建价格版本，不能硬套。

长上下文、Fast／Batch、区域处理和工具调用若没有完整信息，标记 `partial` 或 `unpriced`，不能给出虚假的精确总价。

### 9.2 usage 解析

扩展 usage 清洗和计算函数，保留：

- input_tokens、output_tokens、total_tokens。
- input_tokens_details 中 text／image 分类和 cached tokens。
- output_tokens_details、cache write、工具或请求 ID 等可用计费信息。

实际图像费用：

```text
(
  uncached_text_input * 5
  + cached_text_input * 1.25
  + uncached_image_input * 8
  + cached_image_input * 2
  + image_output * 30
) / 1_000_000 USD
```

要求：

- 先用 Decimal 汇总，再量化；禁止 float 累加和逐 token 四舍五入。
- 如果只有 input_tokens 总数，无法区分文字与图片，记为 `partial`，展示已知部分并说明缺少分类。
- `auto` 质量／尺寸仍可使用返回 usage 结算，不受事前不可精确预估限制。
- `n>1` 时 usage 通常是整个请求的总量，job 只记一次；不能每张 asset 再乘 n，也不能在汇总时重复累计。

积分换算：

```text
CREDIT_USD = Decimal('0.001')
credits = cost_usd / CREDIT_USD  # 等价于 cost_usd * 1000
```

界面显示 2 位小数，底层保存未格式化的精确值。该积分只是费用换算，不代表已扣款。

## 10. usage_events 与数据库 v6

新增 `usage_events`，建议字段：

```sql
id TEXT PRIMARY KEY,
project_id TEXT NOT NULL,
page_id TEXT,
job_id TEXT,
message_id TEXT,
provider TEXT NOT NULL,
operation TEXT NOT NULL,
model TEXT,
provider_request_id TEXT,
status TEXT NOT NULL,
usage TEXT,
cost_usd TEXT,
credits TEXT,
cost_status TEXT NOT NULL,
pricing_version TEXT NOT NULL,
created_at TEXT NOT NULL
```

- 图像成功任务按 job_id 写一条；Agent 每次 Responses API 完成响应各写一条，不能整轮只保留最后一次 usage。
- 可为图像 job 建唯一索引；Agent 使用事件 ID／provider_request_id 防重，重试产生的新 API 调用应单独记录。
- 失败且没有 usage 的请求可只记录状态，不伪造 0 美元供应商成本。
- 失败有 usage 时保留实际用量；本版不做用户扣费，因此无需“退款”流水。
- 汇总只读 usage_events，不回扫 asset.params 重复计费。

迁移：

- 从 v5 首次升级前备份 `data/backups/app-v05-日期时间.db` 并 integrity_check。
- 幂等创建 image_annotations、usage_events 和索引，旧数据不回填虚假费用。
- 迁移后 `PRAGMA user_version=6`，重复执行不重复备份。

## 11. Agent 与 DeepSeek 用量

`agent.py` 当前在 `response.completed / incomplete / failed` 中只取 output。增加 usage 捕获：

- 每次响应保存 response.usage、response.id、模型和完成状态。
- 流中断但没有 completed 响应时不要编造 usage；记录 failed／partial 状态即可。
- 多次函数调用循环的每次文本请求分别记录，关联当前用户 message_id 和 page_id。
- 图像工具自己的 usage 仍在 jobs 中记录，不能同时记成 Agent 文本费用。

DeepSeek：

- 记录 provider、search／fetch 操作、成功／失败和返回 usage（若有）。
- 当前价格未核实或返回缺少计费信息时 `cost_status='unpriced'`。
- 不根据第三方博客或猜测价格折算美元；后续确认官方价格后再增加版本化费率。

## 12. 费用展示

扩展现有 ImageInfoCard 和费用组件：

- 提交前继续显示「图像输出预估」，明确不包含输入和 Agent。
- 完成后显示「本次实际费用（USD）＋积分」；partial 时显示「已知费用／完整 usage 缺失」。
- 多张同任务显示「本任务 N 张合计」，不能在每张卡片上把总额理解成单张价格。
- 本地 Pillow 操作费用为 0，可不显示美元；不要生成虚假 usage 行。

共享左侧导航增加设置弹层，至少包含「界面」和「费用」两个页签。费用页提供：

- 当前项目／全部项目范围。
- 图像、Agent 文字、DeepSeek 工具的分类合计。
- 实际美元、积分和用量次数；unpriced 单独显示，不并入精确美元总额。

建议接口：

```http
GET /api/usage/summary?project_id=<可选>
GET /api/projects/<pid>/usage
```

所有查询限制归属和合理分页，不能把完整 prompt、评论或密钥返回前端。

## 13. 未来真实扣费方案（本版只写设计，不实现）

人类版选择 1 积分＝$0.001。后续若用户明确确认启用，再单独实施：

1. 提交前估算并预冻结最大可能费用，余额不足在付费请求前拒绝。
2. 成功按实际 usage 结算，多退少补；同一 provider 请求防重复结算。
3. 失败释放冻结；若供应商在失败时仍返回 usage，平台成本与用户扣费策略需另行确认。
4. 后端统一管理开关、汇率和价格版本，使用整数最小积分单位或 Decimal 账本及事务。
5. 需要充值、支付、多用户和余额安全时另行设计，不在本地单机版伪装完成。

本版禁止提前加入一个看似可扣费但无事务、无防重或无余额校验的开关。

## 14. 字体大小

新增共享设置，例如 `useUiFontScale`：

```ts
type UiFontSize = 'small' | 'standard' | 'large'
// 14px / 16px / 18px
```

- 写入 `document.documentElement.style.fontSize` 和 `data-ui-font`，localStorage key 使用 `mylovart:ui-font-size`。
- 初始读取需容错非法值；选择立即生效，刷新恢复。
- Tailwind 的 rem 尺寸会随根字号变化；相关固定 px 小字可局部改为语义字号，但不要全局缩放 body／transform，也不要修改 Konva world 坐标。
- 画布工具文字可在现有 toolbarFontSize／infoFontSize 基础上乘有限的 UI 字号系数，不能改变图片和选框尺寸。
- Agent 侧栏拖宽、最大化、窄屏抽屉继续有效；菜单和弹层重新测量并 clamp。
- 不拦截浏览器 Ctrl＋／Ctrl－缩放。

必须人工检查 800×900、常见桌面和高分辨率窗口下的小／标准／大三档。

## 15. 测试要求

### 15.1 后端 pytest

至少覆盖：

- region_edit 的 mask、instruction、归属、锁定和尺寸校验；选区外合成不变。
- markup 的 PNG、透明像素、尺寸、像素上限、comments、模型能力和归属校验。
- 1152×1536 原图＋项目 1024×1024 的两种标定回归：region_edit 与 markup_edit 都请求 1152×1536（3:4），最终 asset、item 和 PNG 均为 1152×1536；覆盖完整分辨率选区外像素不变，以及圈选对不同尺寸假返回图的恢复。
- `markup_path + mask_path` 在发请求前抛错；旧 GPT Image 2 被拦截。
- multipart 第一张是原图且包含独立 markup；失败不自动重试。
- direct 与 Agent annotation 共用 job；Agent 不能使用跨项目 annotation。
- 官方费用回归：2.6 low 824／$0.02472、gpt-image-2 high 7024／$0.21072。
- 文字／图片输入、缓存、输出和 partial usage 的 Decimal 计算。
- n=2／4 只记一次 job 费用；Agent 多轮 Responses 分别记录；DeepSeek unpriced。
- v5→v6 备份、旧数据保留和迁移幂等。

### 15.2 前端 Vitest

至少覆盖：

- 涂抹坐标、instruction 必填和原 erase 不回归。
- 编号添加、移动、删除重排、空说明禁止和 resize 坐标换算。
- markup canvas 为透明背景，编号与 comments 一致。
- 直接修改／发送对话互斥，失败保留草稿。
- 首页图片选择、去重、移除、object URL 清理和失败不自动发送。
- initialRefIds 传递和一次性 state 防重复发送。
- 三档字体持久化和非法存储值回退。
- 费用合计、partial 和多张任务文案。

### 15.3 浏览器端到端

新增 `frontend/e2e/v06.mjs`，使用隔离临时数据和假模型，至少完成：

1. 上传图片 → 涂抹修改 → 新图出现，验证 mask 请求。
2. 添加两个编号评论 → 直接修改，验证独立 markup 请求和 comments。
3. 圈选发送至对话 → 假 Agent 使用 annotation，未发送前模型调用为 0。
4. 首页暂存两张参考 → 创建项目 → Agent 收到首句与两个 ref；刷新不重复。
5. 字体三档切换、刷新恢复、800×900 无横向溢出。
6. 费用汇总无 n 倍重复，record-only 模式不产生扣费或余额拦截。

保留并运行 v04、v05 全部回归。完整命令可扩展为：

```json
"test:e2e": "node e2e/v04.mjs && node e2e/v05.mjs && node e2e/v06.mjs"
```

连续完整复跑至少 3 次，确保右键菜单、标注层和首页上传没有时序竞争。真实付费模型调用必须为 0。

## 16. README、交付和汇报

README 增加：

- 两种标定方式的区别、模型支持和原图保留规则。
- 首页参考图上传与失败行为。
- 费用公式、价格版本、积分换算和“本版不扣费”说明。
- 字体设置和数据备份位置。

完成后汇报：

1. 修改文件和数据库迁移／备份路径。
2. 后端、前端、tsc、构建和 3 次完整端到端结果。
3. 假图像／假文本调用次数，真实付费调用必须为 0。
4. 仍需人工真实低质量验证的涂抹、markup 和多物体效果。
5. 未实现范围：真实扣费、充值、多人评论和独立素材库。

未执行用户要求前，不要 git commit 或 git push。
