# mylovart 实现任务书 v0.3（给负责实现的模型）

你要在一个已经通过人工验收的 v0.2 项目上实现 v0.3。不要从零重写，不要改变已验证的模型调用、项目持久化、多页面和参考素材行为，除非本文明确要求。

先完整阅读同目录的 `todolist-v0.3.md`，再读 `todolist-v0.2.md` 和第 1 节列出的现有代码。产品行为以 `todolist-v0.3.md` 为准，技术约束以本文为准；两份文档都没有要求的功能不要做。

## 1. 开工基线

项目目录：`D:\myproject\opensource\lovart`。

现有技术栈：

- 前端：Vite、React、TypeScript、Tailwind、react-konva、Zustand、Vitest。
- 后端：Python 3、Flask、Waitress、标准库 `sqlite3`、httpx、Pillow、pytest。
- 本地生产模式：`backend/wsgi.py` 提供 API、SSE 和 `frontend/dist` 静态文件。
- 数据：默认在 `data/`，数据库、图片、蒙版、密钥和代理配置都不能提交到 git。

先阅读这些文件，不要凭空假设结构：

- `frontend/src/pages/CanvasPage.tsx`
- `frontend/src/components/canvas/CanvasBoard.tsx`
- `frontend/src/components/canvas/SelectionTools.tsx`
- `frontend/src/components/canvas/CenteredFloatingPanel.tsx`
- `frontend/src/components/canvas/GeneratingNode.tsx`
- `frontend/src/store.ts`、`history.ts`、`api.ts`、`types.ts`
- `frontend/src/lib/canvasGestures.ts`、`floatingLayout.ts`、`refs.ts`
- `backend/app/db.py`、`store.py`、`routes.py`、`jobs.py`、`agent.py`
- `backend/app/imaging.py`、`openai_client.py`、`placement.py`、`progress.py`（若存在）
- 现有 `backend/tests/` 和前端测试

开工先运行现有后端和前端测试，记录基线。已有失败先报告，不要顺手重构无关代码。

## 2. 本版范围和优先级

必须完成：

1. 空白处鼠标框选、Shift 追加框选、Ctrl／Cmd＋A 当前页全选。
2. 多图实时整体拖动、批量复制／删除、一次操作一条撤销记录。
3. 可持久化编组／解除编组，整组选择、拖动和复制。
4. 自动整理、六种对齐、水平／垂直等间距分布。
5. 按 z 顺序合并图层，合并／撤销／重做完整。
6. 单图工具栏和「⋯」菜单改版，本地变清晰、调色。
7. 基于涂抹 mask 的智能消除，复用任务、进度、失败和重试流程。
8. 自动化测试、构建、迁移验证和 README 更新。

不做拆分图层、多角度、矢量化、GIF、改文字、移动位置、实物效果、嵌套编组或完整图层面板。不要添加无行为按钮。

## 3. 不可违反的约束

### 3.1 付费调用

- 所有 pytest、Vitest 和自动化浏览器验收使用假模型、假任务或本地上传图片，真实付费模型调用必须为 0。
- 只有用户在真实界面涂抹并点击「消除为新图」才允许发起一次消除请求；进入模式、涂抹、取消、失败和超时都不能自动请求或重试。
- 消除一次只生成 1 张，前端质量默认 low；前后端都校验 quality 属于现有四档。
- 手动真实模型验证需要单独向用户确认，只用低质量、n=1。
- 不用为了超时测试等待真实分钟数，使用可注入时钟或修改 started_at。

### 3.2 数据与兼容性

- 不删除、不重建用户的 `data/app.db`。
- 数据库迁移必须幂等、可重复执行，并在首次迁移前用 SQLite backup API 留带日期的备份。
- 不复制正在 WAL 模式使用的数据库文件来冒充备份。
- 所有批量操作只影响指定 project/page 下的 item；后端必须验证归属，不能信任前端传入的 page_id。
- 删除画布 item、解除编组、合并画布元素都不能误删仍被参考素材或其他页面使用的 asset。
- 密钥、完整代理地址、mask 本地绝对路径不能进入前端、日志、测试快照或文档。

### 3.3 历史与原子性

- 多图拖动、复制、删除、编组、解除、整理、对齐、分布、合并，各自只产生一条 HistoryEntry。
- 服务端批量位置更新、编组变更和合并数据库变更使用事务；不能出现一半成功、一半失败。
- 前端乐观更新失败时要重新加载当前页或回滚，不能长期与数据库不一致。
- `history.ts` 的恢复和更新必须包含 `group_id`；合并历史同时覆盖原 items 的删除和新 item 的新建。
- 当前页面切换、后台任务完成和 Agent 更新不能覆盖另一页的 items 或历史。

## 4. 数据迁移与 API 基础

### 4.1 items 增加 group_id

本版不需要独立 groups 表。给 `items` 增加：

```sql
group_id TEXT NULL
```

并增加 `(page_id, group_id)` 索引。一个非空 group_id 表示同页同组；解除编组就是把这些 items 的 group_id 设为 NULL。

规则：

- 旧数据迁移后全部为 NULL。
- 同组 item 必须属于同一 project/page，服务端创建编组时校验。
- 不支持嵌套；对多个完整编组和散图再次编组时，给所有选中 item 写入一个新的 group_id。
- 删除 item 后不需要清理空 group 记录，因为没有 groups 表。
- 合并产生的新 item `group_id=NULL`，原 item 的 group_id 仍保留在历史快照中供撤销恢复。

### 4.2 建议 API

路径可调整，但语义、事务和校验必须完整：

| 方法 | 路径 | 作用 |
|---|---|---|
| PATCH | `/api/pages/<page_id>/items/batch` | 批量位置／尺寸／z／group_id 更新 |
| POST | `/api/pages/<page_id>/groups` | body 为 item_ids，创建新 group_id |
| DELETE | `/api/pages/<page_id>/groups/<group_id>` | 清除该页该组全部 item 的 group_id |
| POST | `/api/pages/<page_id>/items/duplicate` | 批量复制，保持相对位置和新编组 |
| POST | `/api/pages/<page_id>/items/delete` | 批量删除 |
| POST | `/api/pages/<page_id>/merge` | 合并选中 ready 图片 |
| POST | `/api/pages/<page_id>/download-selection` | body 为 item_ids，返回所选原图 ZIP |
| POST | `/api/items/<iid>/erase` | multipart 上传 mask 和 quality，创建消除任务 |

批量复制继续保证 1 次操作的整体性，不要前端循环调用单张 duplicate 后各记一条历史。副本统一偏移 40、40；组内相对位置不变。若原选择包含完整编组，为每个原组创建一个新的副本 group_id；散图副本保持 NULL。

多图下载使用 ZIP，文件名包含清理后的图片名称和短 ID 以防重名；不得压缩失败占位框，不泄露磁盘路径。

## 5. 框选、全选与选择模型

### 5.1 可测试纯函数

新增例如 `frontend/src/lib/canvasSelection.ts`：

```ts
normalizeMarquee(start, current): Rect
rectsIntersect(a, b): boolean
idsInMarquee(items, rect): string[]
expandSelectionForGroups(items, ids): string[]
```

要求：

- 支持向左上、左下、右上、右下拖动，矩形宽高不能为负。
- 坐标统一使用画布世界坐标；不要混用 Stage 屏幕坐标。
- 框选只包含 `status==='ready'` 且有 asset 的图片。
- 采用相交即选中，边界相接触可视为相交；文档和测试保持一致。
- `expandSelectionForGroups` 是闭包扩展：选中一个组成员就补齐同组全部成员，普通散图不受影响。

### 5.2 框选事件

在 CanvasBoard 增加独立 marquee 状态：

- 只有 tool==='select'、鼠标左键、按下目标是 Stage 空白、没有中键平移、没有裁剪／消除／生成草稿模式时开始。
- mousemove 用 `(pointer - view.x/y) / view.scale` 转世界坐标并更新矩形。
- mouseup 计算相交 IDs；无 Shift 替换，有 Shift 与原选择求并集，然后做编组闭包扩展。
- window 级 mouseup、blur、Escape 和组件卸载都要结束框选。
- 用 suppressClick 或等价机制阻止紧随其后的 Stage click 清空选择。
- Konva Rect 绘制半透明填充和虚线边框；缩放时保持可读，不要因 scale 变得极粗。

### 5.3 Ctrl／Cmd＋A

- 画布容器可 focus；鼠标进入或按下画布时，如果当前 activeElement 不是输入区域，可以 focus 画布且 preventScroll。
- 在画布 onKeyDown 中拦截 Ctrl／Cmd＋A，preventDefault，选中当前 pageId 全部 ready 图片并做编组闭包扩展。
- target 是 INPUT、TEXTAREA、SELECT、contentEditable 或打开的对话框控件时直接返回。
- 不要因为全局 window 监听而在聊天框、参考栏搜索或其他页面触发画布全选。
- 页面切换后快捷键只读新 active page 的 items，不能闭包引用旧 pageId。

### 5.4 Composer 拖入图片

- 在 Composer 输入区域处理 dragenter／dragover／dragleave／drop，拖入时高亮；嵌套子元素引发的 enter／leave 不能让高亮闪烁，drop 和移出后都要清理状态。
- 文件选择按钮和 drop 复用同一个 `uploadFiles(files)`：过滤 `image/*`，调用 `api.uploadFiles(projectId, images, activePageId)`，把响应中全部有效 `asset_id` 加入 `chatRefIds`。
- 一次可以拖入多张图片。存在非图片时用中文提示已忽略；没有有效图片时不发请求。
- 用同步 ref 锁和 uploading 状态防止上传完成前的重复 drop／文件选择；finally 释放锁，失败后允许手动重试。
- drop 只在 Composer 容器内 preventDefault／stopPropagation，不修改 CanvasBoard 的 onDragOver／onDrop，保证画布拖放行为不变。
- Vitest 覆盖多图上传页面与引用、拖入高亮、非图片提示和上传防重复。

## 6. 多图实时拖动、复制和删除

当前实现只在 dragEnd 更新其他选中图片，本版必须改为拖动中同步：

1. `onDragStart` 保存所有实际移动 item 的 x/y/width/height 快照。
2. 若拖动的是编组成员或未选中的组成员，先把选择扩展为整个编组；未选中散图可按现有单选逻辑处理。
3. `onDragMove` 读取被拖节点的 dx/dy，除当前拖动节点外，把其余移动节点设置为 `snapshot + dx/dy`，实现实时同步。
4. `onDragEnd` 用同一个 dx/dy 计算全部 after，统一更新 store，并调用批量 API。
5. dx/dy 都为 0 时不写历史；非 0 时只 record 一次。
6. API 失败重新加载当前页或回滚全部位置，并显示中文错误。

批量复制和删除也一次性更新 store、调用一个批量接口、记录一条历史。复制后选择全部副本；删除后清空已删除 IDs 的选择。

撤销／重做需要回归：多图移动、跨组移动、复制整个编组、删除混合选择、连续撤销和重做。

## 7. 编组

### 7.1 选择行为

- 普通点击：若 item.group_id 非空，选择当前页同组全部 ready items；否则单选。
- Shift 点击：按整个组追加或移除。若当前只选中了组的一部分，数据加载后应先规范化成完整组。
- Ctrl／Cmd＋A 仍选当前页全部 ready 图片。
- 多选工具栏只有在选择为一个完整 group 且没有额外散图时显示「解除编组」；两张以上普通多选显示「创建编组」。

### 7.2 服务端

创建编组：

- 至少两个有效 ready item，全部属于 page_id 对应页面。
- 在事务中生成一个新 group_id 并写入全部 item。
- 返回更新后的完整 item 列表，前端用返回值更新，不自行生成另一份 group_id。

解除编组：

- 校验 page 和 group 匹配，把该页该组全部 item 的 group_id 设为 NULL。
- 返回受影响 items；没有匹配时返回 404。

编组、解除都写入历史 before/after 的 group_id。刷新项目 state 后 group_id 由 `item_to_dict` 返回。

## 8. 多图布局算法

新增 `frontend/src/lib/canvasLayout.ts`，不在组件里散落计算公式。

### 8.1 对齐

设全部选择包围盒为 minX、maxX、minY、maxY：

- left：`x = minX`
- horizontal-center：`x = minX + (maxX-minX-width)/2`
- right：`x = maxX-width`
- top：`y = minY`
- vertical-center：`y = minY + (maxY-minY-height)/2`
- bottom：`y = maxY-height`

### 8.2 分布

水平分布按 x 再按稳定 ID／z 排序；首尾不动。设固定总占用为除首尾外全部宽度加首尾宽度，可用空白为：

```text
gap = ((last.x + last.width) - first.x - sum(all widths)) / (count - 1)
```

从 first 右边缘开始依次放置。垂直同理。不要用图片中心间距冒充空白间距。数量少于 3 时按钮禁用。

### 8.3 自动整理

- 列数 `ceil(sqrt(n))`，按当前选择顺序逐行填充。
- 每列宽为该列最大 width，每行高为该行最大 height。
- gap=40，单元格内图片左上对齐，不缩放、不居中。
- 起始 x/y 是原选择包围盒 minX/minY。
- 所有结果先计算成一份 changes，再一次批量提交和 record。

为这些函数写不同尺寸、2／3／6 张、负间距、空输入和稳定顺序测试。

## 9. 合并图层

### 9.1 后端合成

新增 Pillow 纯函数，例如：

```python
merge_canvas_images(sources, output_w, output_h, scale) -> Image.Image
```

每个 source 包含 asset 图片、相对包围盒的 x/y、显示 width/height 和 z。

规则：

1. 至少两个同页 ready item，全部有有效 asset。
2. 包围盒 `min(x)`、`min(y)`、`max(x+width)`、`max(y+height)`。
3. `scale=min(1,4096/bbox_width,4096/bbox_height)`；输出尺寸至少 1 像素。
4. 新建 RGBA 透明画布，按 z 从小到大绘制，z 相同时使用稳定创建顺序。
5. 每个源图 convert('RGBA')，等比 resize 到其显示尺寸×scale，再 alpha_composite 到正确位置。
6. 保存 PNG，创建 source='edited' 的新 asset，params 记录 op='merge'、source_item_ids/source_asset_ids 和输出尺寸。
7. 新 item 位于原 minX/minY，width/height 为原画布包围盒尺寸，z 为原选择最大 z 加 1，group_id=NULL。
8. 删除原选中 items，创建新 item 和参考关系在同一事务提交；文件写失败时不改数据库，数据库失败时清理新文件。
9. 返回 merged item 和 removed_ids。前端合并为一条历史：原 items before→null，新 item null→after。

合并不调用 OpenAI。原 asset 文件和参考关系保持，即使原画布 items 被替换。

### 9.2 撤销／重做

- 撤销：删除 merged item，恢复原 items（含原 group_id、z、位置、尺寸）。
- 重做：删除原 items，按原 ID 恢复 merged item。
- 检查 `history.apply` 顺序，避免同一 ID 冲突；必要时为复合操作明确排序。
- 重做不能重新调用合成接口生成另一张 ID 不同的图片。

## 10. 多图工具栏

新增 `MultiSelectionTools`，复用 `CenteredFloatingPanel` 的实际宽度和边缘贴边逻辑：

- 以全部选择的世界包围盒计算顶部中心，不是某一张图的中心。
- 工具栏至少包含自动整理、创建／解除编组、合并图层、对齐菜单、分布菜单、下载。
- 按钮 `shrink-0`、`whitespace-nowrap`，菜单打开时不改变工具栏宽度。
- 分布少于 3 张禁用，合并／编组少于 2 张禁用。
- 窄画布优先边缘贴边，保留 v0.2 已验收的单图工具栏行为。

## 11. 单图工具栏和本地图片工具

### 11.1 工具入口

主工具栏：quick、enhance、remove_bg、更多菜单、画同款、下载。

更多菜单：expand、erase、crop、adjust、transform。保留原有各操作的中文标题、结果新图、位置避让和 alpha 处理。不要显示拆分图层等未实现入口。

### 11.2 变清晰

扩展现有 transform/local edit API，增加 op='enhance'：

- 后端打开源图并 convert('RGBA')。
- 目标尺寸为 2×，若最长边超过 4096，则按 4096 等比缩小目标尺寸；尺寸至少 1。
- 使用 `Image.Resampling.LANCZOS` 和温和 `ImageFilter.UnsharpMask`，例如 radius=1.2、percent=80、threshold=3。
- 保存 PNG，新 asset、参考关系和新 item 复用现有本地 transform 流程。
- params 记录 op、原始尺寸、输出尺寸；不调用模型。

### 11.3 调色

增加 op='adjust' 和严格参数：

```text
brightness: 0.5～1.5，默认 1
contrast:   0.5～1.5，默认 1
saturation: 0.5～1.5，默认 1
temperature: -100～100，默认 0
```

后端：

- 拒绝 bool、NaN、Infinity、字符串非数值和越界值。
- 分离 alpha；RGB 依次做亮度、对比度、饱和度。
- 色温用确定的通道增益，例如正温度增加 R、略减 B，负温度相反，最后 clamp 0～255；不要引入随机或外部服务。
- 重新附原 alpha，保存 PNG，生成新图。

前端：

- 使用 CSS filter 或 Konva filter 做即时预览，参数与后端含义尽量一致；应用以后端结果为准。
- 色温预览可以用透明暖／冷色叠加近似，但要在说明中避免承诺逐像素一致。
- 重置恢复默认值；取消不请求；应用只调用一次。

## 12. 智能消除

### 12.1 涂抹编辑器

新增独立 EraseEditor／蒙版状态，不把 mask 混进 crop：

- 基于原 asset 尺寸建立离屏 mask canvas；初始 alpha 全 255。
- 画笔在显示图片上绘制，但坐标必须换算到 asset 像素；图片被缩放、Stage 缩放后仍准确。
- 上传给后端的 mask 中，涂抹区域 alpha=0，其余 alpha=255。另维护可显示的高亮涂抹层。
- 支持笔刷大小、撤销一笔、重做一笔、清空；每笔是连续路径，不是每个 mousemove 一条历史。
- Escape／取消关闭编辑器并丢弃临时 mask，不调用 API。
- 没有涂抹像素时禁用提交；提交后锁定编辑，防止重复点击。

### 12.2 上传与服务端任务

`POST /api/items/<iid>/erase` 接收 multipart：

- `mask`: PNG 文件，限制合理大小，例如 15MB。
- `quality`: low／medium／high／auto，默认 low。

服务端：

1. 校验源 item ready、有 asset、属于当前项目；mask 真实解码为 PNG 且尺寸与源 asset 一致。
2. mask 转 RGBA，确认至少一个像素 alpha=0；空 mask 返回 400。
3. 在 `data/masks/` 以 job_id 命名保存，目录加入现有数据忽略规则，不使用用户提供的文件名。
4. payload 增加 tool='erase'、source_item_id、quality、mask_filename、origin='direct' 和现有进度字段。
5. 创建生成中 item、job 并复用 submit_edit；请求失败清理 mask 文件，不留下假任务。

### 12.3 OpenAIClient 与 jobs

扩展 `edit_images` 支持可选 mask_path，保持已有调用签名兼容：

- erase 只有一张源图，multipart 同时包含 image 和 mask。
- 所有打开的文件在 finally 关闭。
- `background='opaque'`、`output_format='png'`、n=1。
- prompt 明确要求只移除 mask 区域内容并自然补全，不增加新物体、文字或边框。

`build_edit_request` 增加 erase：

- 源图沿用 `normalize_for_edit`，mask 用 NEAREST resize 到同一尺寸。
- 返回或保存处理后的原图和 mask，供响应合成使用；临时文件在 finally 清理，包括 data/masks 中本次文件。

响应处理：

1. 解码结果并 convert('RGBA')，必要时 resize 到处理后的原图尺寸。
2. 从处理后的 mask  alpha 反相得到 L 模式 edit_region。
3. `Image.composite(result, original, edit_region)`，确保 mask 外像素来自 original，而不是模型自由改写。
4. 保存不透明 PNG；不要对 erase 使用 remove_bg 的 lift_alpha。
5. 复用现有 asset、item、job、参考关系、中文错误、预计进度和手动 retry 流程。
6. TOOL_NAMES 和前端 payload 类型加入 erase。

测试覆盖 mask 尺寸不匹配、空 mask、文件过大、伪造 PNG、任务清理、请求失败不自动重试，以及“结果图在 mask 外被模型改成另一颜色时，最终输出仍保持原像素”。

## 13. 里程碑与完成标准

按顺序执行，每个里程碑先跑相关测试再进入下一个。

### M0 基线与迁移

- 记录现有测试基线。
- group_id 迁移幂等，旧数据为空，备份存在。
- item API、类型、历史和恢复都携带 group_id。

### M1 选择与多图操作

- 框选、Shift 追加、Ctrl／Cmd＋A、输入区域隔离通过。
- 多图实时拖动、批量复制／删除、一次撤销通过。
- 编组选择、持久化、整组复制和解除通过。

### M2 布局与工具栏

- 自动整理、六种对齐、水平／垂直分布纯函数和接口通过。
- 多图工具栏整体居中、边缘贴边、按钮不换行。
- 多图 ZIP 下载内容正确。

### M3 合并图层

- 不同尺寸、透明图、遮挡顺序和 4096 上限通过。
- 合并事务、原 asset 保留、参考入库通过。
- 撤销／重做恢复原 ID 和编组关系通过。

### M4 本地图片工具

- 单图主工具栏和更多菜单只包含已实现工具。
- 变清晰尺寸、锐化、alpha 和零模型调用通过。
- 调色参数边界、非法值、取消、重置、应用和 alpha 通过。

### M5 智能消除

- 涂抹坐标、路径撤销重做、空 mask、取消零请求通过。
- 假模型验证 image+mask 请求、进度、成功、失败和手动重试。
- mask 外像素保持、临时文件清理和重启恢复通过。

### M6 收尾

- 后端 pytest、前端 Vitest、tsc、Vite build 全通过。
- 用本地上传图和假模型完成一次「框选 → 编组 → 对齐 → 合并 → 撤销 → 涂抹消除」端到端验收。
- README 更新快捷键、多图工具、本地处理与模型消除的区别、数据迁移。
- 不保留临时项目、测试图片、浏览器进程和调试日志。

## 14. 必测清单

### 后端

- 迁移幂等、旧数据 group_id 为空、备份可打开。
- 批量接口项目／页面归属、事务回滚、非法 ID。
- 编组完整性和跨页拒绝；复制组映射独立。
- 合并 z 顺序、alpha、尺寸上限、文件失败和数据库失败。
- 变清晰和调色不调用 client；参数非法、alpha 保留。
- erase mask 校验、multipart 文件关闭、请求参数、选区外合成、失败清理。
- ZIP 名称冲突和只包含所选原图。

### 前端

- 四方向 marquee、相交判断、Shift 并集、编组闭包。
- Ctrl／Cmd＋A 与输入框隔离、跨页切换。
- 多图 dragMove 同步和 dragEnd 单历史。
- 对齐、分布、自动整理的不同宽高和负间距。
- 多图工具栏包围盒居中与边缘贴边。
- 合并复合历史、组复制、批量删除。
- 调色取消／重置／应用；erase 路径撤销、重做、空选区和重复提交防护。

### 构建与回归

- 继续跑 v0.1／v0.2 的比例、找空位、重试、多页面、参考素材、生成数量、思考摘要、进度和 Agent 测试。
- 重点回归中键平移、Ctrl 滚轮、单图工具栏、画同款、重启恢复和中文错误。
- 检查构建产物没有密钥、代理认证、调研截图、API 实验图或 Lovart 官方素材。
- 自动化真实付费模型调用次数必须为 0。

## 15. 汇报格式

完成后用中文汇报：

1. 对照 v0.3 功能清单，哪些完成、如何验证。
2. 数据库迁移怎样验证，备份在哪里。
3. 后端／前端测试数量、构建结果和实际浏览器验收路径。
4. 自动化测试真实付费模型调用次数，必须为 0。
5. 未验证项和需要用户人工确认的真实消除效果。
6. 服务实际地址和启动状态；不要把逻辑预览端口当成真实服务端口。

没有实际验证的项目不要写成已通过，不要为了赶进度加入拆分图层或其他未规划功能。
