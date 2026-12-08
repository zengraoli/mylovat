# mylovart 实现任务书 v0.5（给负责实现的模型）

你要在已经完成的 v0.4 项目上增量实现 v0.5。不要从零重写，不要改动五个模型、生成参数、价格、OpenAI 请求、Agent 工具和任务重试逻辑。

先完整阅读同目录的 `todolist-v0.5.md`，再阅读 `todolist-v0.4.md`、`todolist-task-v0.4.md` 和 `todolist-v0.3.md` 的 2.5 遗留说明。人类版定义产品行为，本文定义技术约束和验收标准；两份文档都没有要求的功能不要做。

## 1. 开工基线与调研结论

项目目录：`D:\myproject\opensource\lovart`。

现有技术栈：React、TypeScript、Vite、Tailwind、Zustand、react-konva；Python 3、Flask、Waitress、SQLite、httpx、Pillow；Vitest、pytest。

先阅读：

- `frontend/src/pages/CanvasPage.tsx`、`ProjectsPage.tsx`、`App.tsx`
- `frontend/src/components/canvas/CanvasBoard.tsx`、`SelectionTools.tsx`、`MultiSelectionTools.tsx`
- `frontend/src/components/chat/ChatPanel.tsx`、`Composer.tsx`
- `frontend/src/components/references/ReferencePanel.tsx`
- `frontend/src/store.ts`、`history.ts`、`api.ts`、`types.ts`
- `frontend/src/lib/canvasSelection.ts`、`canvasLayout.ts`、`refs.ts`
- `backend/app/db.py`、`store.py`、`routes.py`、`imaging.py`
- 现有后端、前端和端到端测试

2026-12-08 已在登录状态实际查看 `https://www.lovart.ai/zh/projects` 和一个已有画布，确认：

- 图片右键菜单包含复制、剪切、粘贴、副本、四个层级操作、发送至对话、编组、自动整理、合并、显示／隐藏、锁定／解锁、水平／垂直翻转、导出和删除。
- Agent 顶部有新建对话、历史对话、最大化对话区和收起对话区；侧栏分隔线使用 `col-resize`。
- 项目页为左侧导航＋右侧项目网格，首页与项目是两个入口；技能、素材等不属于本次范围。

这些是交互调研结论，不是要求照抄 Lovart 的 DOM、样式、接口或第三方功能。不要在产品代码中依赖 Lovart 的 testid、网络资源或页面脚本。

先运行现有测试并记录基线。已有失败先报告，不要重构无关模块。

## 2. 必须完成与明确不做

必须完成：

1. 单图、多图、编组可用的画布右键菜单，以及对应快捷键。
2. 画布内部复制／剪切／粘贴、副本、四层 z 顺序调整。
3. 持久化显示／隐藏、锁定／解锁；隐藏图片仍可找回。
4. 现有图片从画布和 Agent 对话缩略图加入下一次对话参考。
5. Agent 侧栏拖动宽度、双击复位、最大化／还原、收起／展开。
6. 共享左侧导航，拆分首页与完整项目列表，保留两种项目创建方式。
7. 数据库 v5 幂等迁移、复合历史、测试、README 和生产构建。
8. 通过可用的 z 顺序管理补齐 v0.3 合并图层遗留。

明确不做：

- 新建对话、历史对话和多会话数据模型。
- 独立「我的素材」、技能、个人主页、设计委托、评论、涂鸦、分享、Pinterest、Clipper。
- 拆分图层、视频、操作系统图片剪贴板写入、跨项目粘贴。
- 新模型、新生成参数、新付费工具或自动付费重试。
- 为对齐 Lovart 而放置无实际功能的按钮、菜单或导航项。

## 3. 不可违反的约束

### 3.1 付费与现有行为

- 所有 pytest、Vitest 和自动化浏览器测试使用假客户端，真实付费模型调用必须为 0。
- 右键菜单、加入参考、调整侧栏和项目导航本身不得调用图像模型、Responses、DeepSeek 或费用接口。
- 加入参考不等于发送消息；只有用户再次明确提交时才能进入既有生成／Agent 流程。
- 进行中的 Agent、图像任务、SSE、内容政策、失败重试和参数快照行为不变。
- 水平／垂直翻转继续复用现有本地 Pillow transform 路径，原图保留并生成新图，不另写模型请求。
- 首页首句需求创建项目继续传 `initialPrompt`；新建项目卡片创建空白项目，两种路径不能串。

### 3.2 数据与兼容

- 不删除或重建 `data/app.db`。首次升级 v5 前使用 SQLite backup API 创建一致性备份。
- 旧项目、旧页面、旧消息、旧参考关系和旧资产参数不改写。
- 旧 items 默认 `hidden=false`、`locked=false`，既有 z 值保留到用户第一次执行层级操作。
- 所有隐藏、锁定、层级、粘贴和删除接口在服务端校验项目、页面和 item 归属，不能信任前端传入的 projectId。
- 资产只复用，不因复制、剪切、粘贴或加入参考重复写文件；删除画布 item 不删除原 asset。
- 日志不得记录密钥、代理地址、完整提示词、图片内容或 base64。

### 3.3 历史与一致性

- 复制、加入参考、侧栏调整和项目导航不进入画布撤销历史。
- 剪切、粘贴、副本、层级、隐藏／锁定、编组、合并、翻转和删除遵循既有历史语义；一次用户操作只产生一条历史。
- 多图操作必须事务化，失败返回中文错误并回读服务端状态，不能出现只改一半。
- 保留 v0.3 对解除编组的修复：局部响应只能 upsert 变化的元素，不得用不完整数组替换全页。
- 所有快捷键在 `INPUT`、`TEXTAREA`、`contenteditable` 和弹层文本编辑中隔离；不能抢浏览器的文本复制／粘贴。

## 4. 数据库 v5 与 item 序列化

### 4.1 迁移

将 `user_version` 升到 5，给 `items` 增加：

```sql
hidden INTEGER NOT NULL DEFAULT 0 CHECK(hidden IN (0, 1));
locked INTEGER NOT NULL DEFAULT 0 CHECK(locked IN (0, 1));
```

SQLite 添加列时可采用与现有迁移兼容的默认值写法，再通过应用层校验布尔值；不要为加列重建整张表。

要求：

- 首次从 v4 升级前备份为 `data/backups/app-v04-日期时间.db`。
- 备份后执行 `PRAGMA integrity_check`，迁移重复执行不重复备份、不覆盖用户状态。
- 可增加 `(page_id, z, created_at, id)` 相关索引，但不是强制项。
- v0.4 及更旧数据仍按现有顺序逐级迁移。

### 4.2 类型与存取

`CanvasItem` 增加必填布尔字段：

```ts
hidden: boolean
locked: boolean
```

后端 `item_to_dict()` 将 SQLite 整数转为 JSON boolean；`create_item`、`update_item`、批量更新、恢复、复制和页面查询均正确携带这两个字段。

- 新建、恢复旧数据和生成占位框默认 false／false。
- 复制、剪切后粘贴和创建副本产生的新 item 默认可见且未锁定，避免用户粘贴后仍无法操作。
- 载荷中的业务参数保持不变，不把 hidden／locked 塞进 generation payload。

## 5. 右键菜单架构

新增独立组件和纯函数，例如：

- `frontend/src/components/canvas/CanvasContextMenu.tsx`
- `frontend/src/lib/canvasMenu.ts`
- `frontend/src/lib/canvasClipboard.ts`

不要把所有菜单判断继续堆进 `CanvasBoard.tsx`。菜单只负责展示和分发命令，实际操作复用 CanvasBoard／store 中抽出的共享命令，顶部工具栏与右键菜单不得各写一套互相漂移的实现。

### 5.1 打开与选择

- 使用 Konva 的 `contextmenu` 事件并 `preventDefault()`，只在画布图片区域屏蔽浏览器默认菜单。
- 记录 `clientX/clientY` 作为菜单位置，同时把屏幕坐标换算成当前页面的 world 坐标，供右键粘贴使用。
- 右键未选中的 ready 图片：选中该图，取消其他选择。
- 右键已选集合内部的图片：保留原选择，不改成单选。
- 右键编组成员：沿用现有编组闭包，操作整组。
- 右键隐藏占位：只选中该隐藏 item，菜单优先提供「显示」。
- 非 ready 生成占位不套用完整图片菜单；可保留现有删除能力，但不允许复制、合并、改图或导出。
- 页面切换、图片删除或项目切换后关闭菜单，禁止对旧 item 执行命令。

### 5.2 菜单展示与可用性

菜单顺序参照人类版：基本操作、层级、发送至对话、编组／整理／合并、显示／锁定、翻转、导出、删除。快捷键右对齐，删除使用危险色。

至少集中计算以下 capability，而不是在各按钮中散落判断：

```ts
interface SelectionCapabilities {
  readyAssetIds: string[]
  hasLocked: boolean
  hasHidden: boolean
  canCopy: boolean
  canCut: boolean
  canMutate: boolean
  canGroup: boolean
  canUngroup: boolean
  canMerge: boolean
  canExport: boolean
}
```

规则：

- 复制、副本、加入参考和下载允许锁定图片；副本／粘贴结果默认解锁。
- 剪切、移动、缩放、层级、编组、解除编组、整理、合并、翻转和删除遇到锁定项时禁用或返回明确错误，不能静默跳过部分锁定项。
- 隐藏项不参与普通全选、自动整理、对齐、分布、合并或 ZIP 导出；对隐藏占位的右键菜单可提供显示、复制、加入参考和删除。
- 合并要求至少两个可见、未锁定、ready 且有 asset 的 item。
- 编组／解除编组继续遵循现有最小数量和 group_id 规则。
- 不可用菜单项使用 `aria-disabled`，并通过 title 或辅助文字说明「请先解锁」「至少选择两张可见图片」等原因。

### 5.3 定位、焦点和关闭

- 菜单用 Portal 渲染，初始位置在鼠标附近，测量尺寸后 clamp 到视口内，四周保留至少 8 px。
- 支持 `Esc` 关闭、点击外部关闭、菜单按钮键盘焦点和合理的 `aria` 标记。
- 画布拖动、缩放、页面切换和窗口 resize 时关闭或重新定位，不能让菜单停在错误的图片上。
- 菜单打开不触发画布拖动、框选、缩放或图片选中以外的操作。
- 菜单容器不能干扰既有全局 paste、Delete、Ctrl／Cmd+A 等快捷键。

### 5.4 快捷键统一分发

将右键命令和快捷键映射到同一组命令函数，至少覆盖：

| 操作 | Windows 快捷键 | 处理要求 |
|---|---|---|
| 复制／剪切 | Ctrl+C／Ctrl+X | 仅在画布选择存在且非文本编辑时接管 |
| 粘贴 | Ctrl+V | 进入第 6.3 节统一 paste 流程，不能双执行 |
| 创建副本 | Ctrl+D | 阻止浏览器收藏书签的默认行为 |
| 上移／下移一层 | Ctrl+]／Ctrl+[ | 与置顶／置底区分 |
| 置顶／置底 | ]／[ | 不与输入快捷键冲突 |
| 编组／解除编组 | Ctrl+G／Ctrl+Shift+G | 复用现有命令 |
| 自动整理 | Shift+A | 不与 Ctrl／Cmd+A 全选混淆 |
| 合并图层 | Ctrl+E | 只走现有本地合并 |
| 显示／隐藏 | Ctrl+Shift+H | 按第 8 节混合状态规则执行 |
| 锁定／解锁 | Ctrl+Shift+L | 按第 8 节混合状态规则执行 |
| 删除 | Delete／Backspace | Backspace 仅在画布非文本状态可用 |

macOS 可将对应 Ctrl 映射为 Cmd，但 Windows 验收以表中快捷键为准。所有命令先检查当前路由、activePageId、选择、菜单／弹层状态和文本编辑状态；正在编辑 mask、裁剪或输入文本时不得误操作底层画布。

## 6. 复制、剪切、粘贴与副本

### 6.1 内部剪贴板

使用内存中的应用剪贴板，不要求系统剪贴板权限，不宣称已经写入操作系统图片剪贴板。结构示意：

```ts
interface CanvasClipboardSnapshot {
  projectId: string
  sourcePageId: string
  copiedAt: number
  items: Array<{
    assetId: string
    name: string
    width: number
    height: number
    relativeX: number
    relativeY: number
    groupKey: string | null
  }>
}
```

- 复制／剪切时按当前选择顺序记录 item，但坐标以选中包围盒归一化，保持相对位置和编组关系。
- 只允许 ready 且有 asset_id 的图片；快照绑定 projectId，切换项目后禁用内部粘贴。
- 相同 group_id 用同一 groupKey，粘贴时映射成新的 group_id；未选中的组员不能通过伪造快照混入。
- 复制不修改画布、不创建历史；剪切先建立快照，再调用现有多图删除，删除失败时保留原图并提示。
- 粘贴以快照为准，即使源 item 之后被删除也能复用仍存在的 asset；asset 不存在时返回中文错误。

### 6.2 粘贴接口

建议新增：

```http
POST /api/pages/<page_id>/items/paste
Content-Type: application/json

{
  "items": [
    {
      "asset_id": "……",
      "name": "图片",
      "width": 1024,
      "height": 1024,
      "relative_x": 0,
      "relative_y": 0,
      "group_key": "g1"
    }
  ],
  "anchor": {"x": 100, "y": 200},
  "placement": "pointer"
}
```

也可以封装现有存取函数，但必须满足：

1. 服务端验证目标页面存在、每个 asset 属于该页面所在项目、宽高为有限正数、数量有合理上限。
2. 新 item 使用新 ID、新 z、新 group_id，hidden=false、locked=false，asset 文件复用。
3. `placement='pointer'` 时让粘贴包围盒中心落在右键对应的 world 坐标；键盘粘贴时在原包围盒基础上偏移 40 px。
4. 同一快照连续键盘粘贴可递增偏移，新的复制／剪切重置偏移次数。
5. 创建在一个 SQLite 事务中完成，返回所有新 item，并逐个发布 `item.created`。
6. 不使用不受控的 `find_positions` 把右键粘贴移到远离指针的位置；只避免完全重叠的键盘递增偏移即可。

### 6.3 与文件／URL 粘贴共存

统一现有 `CanvasPage` 的全局 paste 处理，优先级为：

1. 用户剪贴板中实际存在的图片文件；
2. 非空的 mylovart 内部画布快照；
3. 符合现有规则的图片 URL 文本。

不要因为新增内部快照而重复上传文件或执行两次粘贴。输入框、文本编辑区和 Composer 的文本／图片粘贴继续走原逻辑。右键「粘贴」只使用内部快照，无快照时禁用。

`Ctrl+D` 继续复用现有单图／多图 duplicate，保留相对位置、编组映射和一次历史；不要让副本再走另一套粘贴接口。

## 7. z 顺序管理与合并图层

### 7.1 服务端重排

建议新增：

```http
POST /api/pages/<page_id>/items/reorder
Content-Type: application/json

{"item_ids": ["……"], "operation": "move_up"}
```

operation 只接受 `move_up`、`move_down`、`bring_to_front`、`send_to_back`。

- 在事务中重新读取整页 items，按 `(z, created_at, id)` 稳定排序。
- 使用现有选择／编组闭包语义；任一目标 locked 时拒绝整个操作。
- 多选作为一个连续块移动，块内相对顺序不变。
- 上移／下移只越过相邻的一个未选中位置；已经在顶／底时不产生伪变化。
- 置顶／置底将选中块移动到整页顶部／底部，未选中项相对顺序不变。
- 操作后可将整页 z 规范化为连续整数 `0…N-1`，返回变化项或完整页面 items，并发布对应 `item.updated`。
- 并发或前端 stale id 导致目标不存在时返回错误并允许前端回读，不静默重排错误集合。

把排序算法提取为可单测纯函数；服务端和前端预览不得各维护一套不同规则。

### 7.2 画布与合并

- Konva 继续按 z 稳定渲染，重排后立即反映遮挡关系。
- 一次 reorder 写入一条复合历史，撤销／重做恢复所有受影响的 z。
- `POST /pages/<page_id>/merge` 继续按 `(z, created_at, id)` 从底到顶合成；现在用户可通过菜单改变这个顺序。
- 合并请求包含 hidden 或 locked 项时服务端拒绝，不能靠前端菜单禁用作为唯一保护。
- 增加像素级测试：两张不同颜色、部分重叠的图片在置顶／置底后，重叠区域颜色和合并 PNG 必须随之改变。
- 本版完成后 README 和人类版不得再写「无法指定或调整 z 顺序」。

## 8. 隐藏与锁定

### 8.1 隐藏

- ready 图片 hidden=true 时不绘制图片内容，在原 rect 绘制可命中的虚线占位和「已隐藏」标记。
- 点击隐藏占位可选中，并通过右键或 `Ctrl+Shift+H` 恢复显示。
- 隐藏后立即清除普通多选中的该 item，避免后续对齐、合并或导出意外包含它。
- `Ctrl／Cmd+A` 只选择当前页可见、ready 图片；锁定图片可以被选中以便解锁。
- 隐藏不是删除，不改变 asset、参考关系、项目封面查询或父图关系。
- 显示／隐藏持久化并支持撤销／重做，刷新后仍能通过占位找回。

### 8.2 锁定

locked=true 时：

- 图片仍可点选、框选、右键、复制、创建副本、加入参考和下载。
- 禁止 Konva 拖动和 Transformer 缩放／旋转，禁止删除、剪切、层级、编组、整理、合并、翻转、裁剪、调色、快捷编辑、扩图、去背景、消除和模型高清。
- 顶部工具栏可以隐藏受限操作或显示禁用原因；右键菜单必须明确禁用原因。
- 解锁本身始终可用，解锁后恢复原有能力。
- 服务端所有相关修改路由复用集中校验，例如 `_selected_rows(..., require_unlocked=True)`，不能只做前端限制。

`Ctrl+Shift+H` 和 `Ctrl+Shift+L` 对当前合法选择执行一次批量切换；混合状态时以「全部隐藏／全部锁定」还是「全部显示／全部解锁」要有确定规则。建议：只要存在未隐藏项就全部隐藏，否则全部显示；只要存在未锁定项就全部锁定，否则全部解锁。存在锁定时不能批量隐藏其中的锁定项，应先提示解锁。

## 9. 现有图片加入对话参考

### 9.1 统一动作

在 store 或独立 hook 中提供唯一动作，例如：

```ts
addAssetToConversation(projectId: string, assetId: string): Promise<void>
```

要求：

1. 验证 asset 属于当前项目。
2. 若 `references` 已有该 asset，直接 `addChatRef(assetId)`。
3. 若旧数据没有参考记录，调用一个幂等后端入口，例如 `POST /api/projects/<pid>/references/from-asset`，服务端复用 `store.ensure_reference()`；origin 保留已有记录，新记录可按资产来源使用 generated／edited／uploaded。
4. 更新参考列表并加入 `chatRefIds`，使用既有 `mergeRefIds` 去重且保持稳定顺序。
5. await 期间切换项目时，旧响应不得写入新项目；失败保留当前草稿并 toast 中文原因。

该动作不上传文件、不发送 message、不创建 job、不改变 generation mode、不影响正在运行的 Agent。

### 9.2 画布入口

- 右键「发送至对话」和单图 SelectionTools 的「＋参考」都调用上述统一动作。
- 多图右键可一次加入全部选中 asset，按当前选择顺序去重；任一失败时明确报告，已成功项保持可见，不重复添加。
- 画布普通单击仍然是选择，不直接把图片加入参考。
- 加入后 Composer 参考区域立即可见并可移除，切换 Agent／图像模式继续保留。

### 9.3 Agent 对话缩略图

抽出共享 `ConversationAssetThumbnail` 组件，至少覆盖：

- `ProcessLine` 的 `asset_ids` 生成结果小图。
- 用户消息 `content.refs` 对应的已上传／已引用图片。
- 其他已经只有 asset_id 的对话图片展示。

每个缩略图提供：

- 普通点击图片打开大图预览，可用共享 Dialog 实现；预览不需要新建 asset 或修改画布。
- 独立的「＋参考」按钮，`stopPropagation()`，有 `aria-label="加入参考"` 和已加入状态。
- 已加入时显示勾选或「已加入」，再次点击可移除或保持幂等；行为必须统一，建议允许再次点击取消引用。
- 缩略图加载失败有占位，不暴露本地磁盘路径。

不要自动把历史所有小图都加入参考，只有用户明确点击才修改 `chatRefIds`。

## 10. Agent 侧栏与顶部控件

### 10.1 状态与持久化

在 `CanvasPage` 或独立 `useAgentPanelLayout` 中管理：

```ts
interface AgentPanelLayout {
  width: number
  collapsed: boolean
  maximized: boolean
}
```

- 默认 width=360，常规范围 320～640。
- 使用带版本字段的 localStorage，例如 `mylovart:agent-panel-layout:v1`；损坏数据回退默认。
- 最大化前保存 previousWidth，还原后恢复；收起／展开不丢 width。
- 布局偏好是本机 UI 状态，不写项目数据库，也不进入历史。

### 10.2 拖动

- 分隔线视觉宽度可小，但命中区域约 8 px，cursor=`col-resize`。
- 使用 Pointer Events 和 `setPointerCapture`，处理 pointerup、pointercancel 和组件卸载。
- 每次移动只更新布局，不调用 API、不重新加载项目、不改变 stage scale／position。
- 实际最大值为 `min(640, 当前窗口可用宽度)`，同时给画布保留至少 480 px；窗口不足时按第 10.3 节使用窄屏布局，不制造横向滚动。
- 双击分隔线恢复 360 px。
- 拖动期间禁止文本选择，结束后恢复正常 cursor。

### 10.3 最大化、收起与窄屏

- 侧栏标题区增加最大化／还原和收起按钮，使用现有图标库与风格，提供 title／aria-label。
- 最大化让对话区占据主要内容区域，可暂时隐藏画布和参考栏；还原后回到之前的宽度、参考栏和画布视图。
- 收起后显示约 40 px 的展开轨道或固定展开按钮；ChatPanel 尽量保持挂载，避免草稿、问题卡本地状态和滚动状态被意外重置。
- Agent 运行中收起、最大化或拖宽不停止 SSE，不清空 composer draft。
- 小于约 960 px 时可默认收起 Agent；用户展开后使用覆盖式抽屉，宽度不超过 `calc(100vw - 48px)`。此时不强制同时保留 320 px 侧栏和 480 px 画布。
- 所有弹层、Composer 控件和顶部按钮在窄屏不溢出，项目名可省略但不能挤掉关键操作。

本版不新增 conversations 表，不做新建／历史对话，也不提供点击后仅 toast「敬请期待」的按钮。

## 11. 首页、项目列表与共享导航

### 11.1 路由和组件

建议路由：

```tsx
<Route path="/" element={<HomePage />} />
<Route path="/projects" element={<ProjectsPage />} />
<Route path="/project/:id" element={<CanvasPage />} />
```

可拆出：

- `components/projects/ProjectSidebar.tsx`
- `components/projects/ProjectCard.tsx`
- `pages/HomePage.tsx`
- 改造现有 `pages/ProjectsPage.tsx`
- 共享 `useProjects()` 或等价数据层，避免两个页面各自维护不一致的项目列表。

### 11.2 左侧导航

- 包含 mylovart Logo、「新建项目」、「首页」、「项目」和「最近项目」。
- 当前路由有明确 active 状态；Logo 去首页，画布返回按钮去 `/projects`。
- 「新建项目」调用现有 `api.createProject('未命名项目')`，创建后进入空白画布。
- 最近项目按后端 updated_at 顺序取前 5 个，可直接打开；空列表不报错。
- 重命名或删除后，侧边最近项目和主网格使用同一刷新结果。
- 不显示技能、素材、个人主页、设计委托、Pinterest、Clipper 等占位入口。
- 窄屏可折叠为图标栏或抽屉，并保留当前页识别和新建入口。

### 11.3 首页

把现有「今天想设计什么？」和一句需求输入移到 HomePage：

- 输入非空 prompt 后创建项目并 navigate，继续携带 `state.initialPrompt`。
- 首句需求自动命名和 CanvasPage 自动发送逻辑不改。
- loading、防重复提交、空输入和错误提示保留。
- 首页可展示少量最近项目卡片，但不要求完整管理网格。

### 11.4 项目页

- 主区域标题为「项目」，采用响应式卡片网格。
- 第一张为新建项目卡片，视觉与 Lovart 的空白＋卡片相近即可，不需要复制其样式。
- 项目卡片继续使用 `thumbnail_url`；后端仍取第一张 ready 画布 asset，不因 hidden／locked 改查询。
- 无封面显示空状态图标，不用随机图或外链图。
- 保留 page_count、updated_at、重命名、删除及二次确认。
- 卡片点击打开项目，菜单点击 stopPropagation，窄屏菜单不裁切。
- 更新本地版本标识为 v0.5，README 当前需求链接改为 v0.5。

## 12. 历史、SSE 与错误恢复

- 为 z、hidden、locked 和粘贴扩展 `history.ts` 的复合条目；旧历史数据不需要持久化迁移。
- 服务端响应是唯一事实来源，成功后再更新 store；乐观更新必须能回滚。
- SSE `item.created/updated/deleted` 继续按 page_id upsert，不得因新增字段把布尔值转成真假错误的字符串。
- 撤销／重做跨页面时只恢复目标页面，当前 activePageId 不被无意切换。
- 多图粘贴、重排、隐藏和锁定失败时重新获取该页 items；不能只 toast 后留下半套前端状态。
- 右键菜单和 Agent 缩略图组件卸载后取消过期请求或忽略旧响应。
- 项目切换后清空旧菜单、内部粘贴目标、chatRefIds 和布局临时拖动状态；本机侧栏宽度可以保留。

## 13. 测试要求

### 13.1 后端

至少覆盖：

1. v4→v5 迁移、旧 item 默认 false／false、备份 integrity_check、重复迁移幂等。
2. item CRUD、state、单页查询、SSE 序列化中的 hidden／locked 为 JSON boolean。
3. 复制／粘贴资产归属校验、多图相对位置、编组映射、新 z、新 item 默认可见解锁、原 asset 不重复写文件。
4. 粘贴坐标、连续偏移、空数据、非法宽高、跨项目 asset、已删除 asset 和事务回滚。
5. 剪切遇到锁定项拒绝；复制和副本允许锁定项；删除 item 不删除 asset。
6. 四种 reorder 的单图、多图、顶部／底部边界、稳定顺序和编组闭包。
7. reorder 后 z 连续且持久化；隐藏／锁定项目归属与非法布尔值校验。
8. 锁定 item 的修改、删除、transform、edit、merge 等服务端路径均被保护；解锁后恢复。
9. hidden 项不能合并或进入多图 ZIP，隐藏本身可撤销所需的数据完整。
10. 合并像素测试验证置顶／置底改变重叠区域及最终 PNG。
11. from-asset 参考入口幂等、跨项目拒绝、不重复 asset 文件、不创建 message／job。
12. 既有生成参数、费用、Agent 和重试测试全部保持通过。

### 13.2 前端

至少覆盖：

1. 右键未选中图片变为单选，右键多选内部保留选择，编组闭包正确。
2. 菜单 capability、锁定／隐藏禁用原因、ready 最小数量和多图 ZIP 状态。
3. 菜单在四个视口边缘均不溢出，Esc／外部点击关闭。
4. 复制无历史，剪切一条历史，粘贴一条历史，副本一条历史；多图撤销／重做完整。
5. 内部快照与文件／URL 粘贴优先级正确，不重复上传；输入框快捷键隔离。
6. 四种 reorder 纯函数、多选内部顺序、边界无操作和合并顺序。
7. 隐藏占位可选中并恢复，Ctrl+A 排除隐藏，锁定不可拖动／缩放／删除。
8. 画布和 Agent 小图共用加入参考动作；重复点击去重／取消行为一致。
9. 加入参考不调用 sendMessage、generate、edit 或模型；模式切换保留，项目切换不串。
10. Agent 小图普通点击只打开预览，「＋参考」不触发预览。
11. 侧栏拖动 clamp、pointercancel、双击复位、localStorage 损坏回退。
12. 最大化／还原、收起／展开保留草稿和 Agent 状态，不重新 load 项目。
13. `/`、`/projects`、`/project/:id` 路由和返回路径正确。
14. 首页 initialPrompt 创建与空白新建是两条独立路径，防重复创建有效。
15. 项目网格第一张为新建卡，封面、空项目、重命名、删除和最近项目同步刷新。
16. 窄屏导航、侧栏、项目卡片和菜单不横向溢出。

### 13.3 自动化端到端验收

使用隔离临时数据目录、无头 Chrome 和假模型完成：

1. 创建空白项目 → 上传四张本地图片 → 多选 → 右键复制／粘贴 → 调整层级 → 隐藏一张再恢复 → 锁定一张验证不可拖动 → 解锁 → 合并并验证顺序 → 撤销／重做。
2. 右键图片发送至对话 → Agent 假任务生成结果小图 → 小图加入参考 → 验证去重和移除 → 切 Agent／图像模式参考仍在 → 不发生额外出图。
3. 拖动 Agent 分隔线 → 双击复位 → 最大化／还原 → 收起／展开 → 刷新后宽度恢复，运行状态与草稿不丢。
4. 首页输入首句需求创建项目 → 返回项目列表 → 空白新建另一个项目 → 重命名／删除 → 验证最近项目、封面和路由。
5. 从 v0.4 临时数据库升级 → 打开旧项目 → 验证图片可见未锁定、编组和参考关系不变、备份可打开。

所有自动化真实付费模型调用必须为 0。不要复用 m0-verify 的真实探针作为产品测试。

## 14. 交付要求

- 更新 README：右键菜单与快捷键、内部剪贴板边界、层级与合并、隐藏／锁定、加入参考、Agent 侧栏、首页／项目路由、v5 数据迁移和备份。
- 保留 `m0-verify` 和 `figma-designs` 的忽略规则，不提交探针输出、密钥、数据、依赖、临时截图或构建产物。
- 最终报告列出修改文件、后端／前端测试数、tsc／build、端到端结果、迁移验证和真实模型调用次数。
- 明确区分：Lovart 调研观察、假模型自动化已验证、仍需人工确认的菜单手感／侧栏拖动／窄屏布局。
- v0.3 合并图层 z 顺序遗留已完成，不得继续写成未解决；真实画质和模型效果不属于本版验收。
- 不执行 git commit 或 git push，除非用户另外明确要求。
