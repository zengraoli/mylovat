# mylovart 实现任务书 v0.4（给负责实现的模型）

你要在已经完成的 v0.3 项目上增量实现 v0.4。不要从零重写，不要顺手修改画布选择、编组、布局、合并或参考素材行为。

先完整阅读同目录的 `todolist-v0.4.md`，再读 `todolist-v0.3.md` 的 2.5 遗留说明。人类版定义产品行为，本文定义技术约束和验收标准；两份文档都没有要求的功能不要做。

## 1. 开工基线

项目目录：`D:\myproject\opensource\lovart`。

现有技术栈：React、TypeScript、Vite、Tailwind、Zustand、react-konva；Python 3、Flask、Waitress、SQLite、httpx、Pillow；Vitest、pytest。

先阅读：

- `backend/app/config.py`、`openai_client.py`、`sizes.py`、`progress.py`
- `backend/app/routes.py`、`jobs.py`、`agent.py`、`store.py`、`db.py`
- `frontend/src/types.ts`、`api.ts`、`store.ts`
- `frontend/src/components/canvas/GeneratePanel.tsx`、`CanvasBoard.tsx`、`SelectionTools.tsx`、`GeneratingNode.tsx`、`ImageInfoCard.tsx`
- `frontend/src/components/chat/Composer.tsx`、`ChatPanel.tsx`
- `frontend/src/lib/generationProgress.ts`
- 现有后端和前端测试
- `m0-verify/README.md` 的「先出小图再放大」、`m0-verify/v04-models.mjs` 和本次 v04 结果记录

参考资料：

- [图像提示词指南](https://developers.openai.com/zh-Hans/api/docs/guides/image-prompting?model=gpt-image-2.6)
- [图像生成指南](https://developers.openai.com/zh-Hans/api/docs/guides/image-generation)
- [图像生成参数](https://developers.openai.com/api/reference/resources/images/methods/generate)
- [图像编辑参数](https://developers.openai.com/api/reference/resources/images/methods/edit)

用户此前提供的 `image-cost-calculator` 页面主要计算视觉图片输入成本；本版的图像生成预估必须以图像生成指南中的生成计算器／输出 token 规则为依据，不能混用两套计算方式。

先运行现有测试并记录基线。已有失败先报告，不要重构无关模块。v0.3 的 2.5 合并图层 z 管理不在本版范围，不要补做或勾选。

## 2. 必须完成与明确不做

必须完成：

1. 对话框内统一的 `Agent／图像` 工作方式切换，且图像模式真正绕过 Agent。
2. 五个图像模型的选择、项目级持久化和旧版状态展示。
3. 后端单源 KV 能力表，驱动模型、质量、复杂度、尺寸和前端控件。
4. 常用比例的三档尺寸、自定义宽高、前后端严格校验。
5. 模型和最终参数贯通直接出图、Agent、改图、重试、信息卡和画同款。
6. 明确参数的预计输出费用提示、自动参数的范围／不可预估状态、真实 usage 保存。
7. 「变清晰」弹层：模型高清与本地快速放大，默认推荐模型但不自动扣费。
8. 进度兼容、新参数测试、数据库迁移、README 和生产构建。

不做：SVG、GIF、Batch、Responses API 内置图像工具改造、自动模型降级、自动付费重试、Agent 自动高清、合并图层 z 管理、透明 markup 编辑改造。

## 3. 不可违反的约束

### 3.1 付费与网络

- 所有 pytest、Vitest 和自动化浏览器测试使用假客户端，真实付费模型调用必须为 0。
- 不要把规划阶段的真实探针重跑成测试。`m0-verify` 是验证资料，不是产品测试依赖。
- 真实人工验证由用户主动发起；默认低质量、单张。模型高清需要弹层内再次确认。
- 连接／429／5xx／超时的既有重试策略不变。参数 400 不重试，模型不可用不自动切换。
- 重试任务使用原任务 model、size、quality、complexity、n 和参考图，不能读取后来修改的项目设置。
- 费用预估不是创建任务的依据，预估接口失败不得自动放行一个用户未确认的付费请求；应保留草稿并允许重试预估或明确显示「暂无法准确预估」。
- 已完成任务的失败重试、内容政策拒绝和模型高清失败均不得自动发起第二次付费图像调用。

### 3.2 数据与密钥

- 不删除或重建 `data/app.db`。迁移幂等，首次迁移前用 SQLite backup API 留带日期的备份。
- 能力表、价格表和项目设置不能包含 API key、代理地址或请求头。
- `/api/image-models` 只返回公开能力，不返回 `.env` 内容。
- 资产 params 只保存模型、参数、估算和真实用量等可展示信息，不保存本地敏感路径。
- 日志不得记录完整提示词、参考图内容、密钥、代理地址或响应 base64。

### 3.3 兼容与可预测性

- 保留旧客户端只传 `ratio／quality／n` 的兼容路径；旧项目缺省模型为 `gpt-image-2.6-sunburst`。
- 新请求以最终 `size` 为准，`ratio` 只作 UI 元数据。二者冲突时以通过校验的 size 重新推导显示信息，不相信前端 ratio。
- 不合法参数必须返回中文 400，不创建占位框、任务或付费请求。
- 不静默修正付费请求尺寸。预处理上传图以符合接口输入要求可以继续沿用现有逻辑，但输出 size 必须是用户明确选择的值。
- 原图、原 asset 和参考关系不删除；模型高清和本地放大均产生新图。
- 直接图像模式不得暗中改写提示词、调用 Agent、自动追问或自动添加用户未要求的风格。

## 4. Agent／图像工作方式

### 4.1 类型与共享草稿

新增前端联合类型，例如：

```ts
type GenerationMode = 'agent' | 'image'

interface ComposerDraft {
  mode: GenerationMode
  prompt: string
  model: string
  quality: ImageQuality
  complexity: 'low' | 'medium' | 'high' | null
  ratio: string
  size: string
  n: number
  referenceAssetIds: string[]
}
```

实际字段可适配现有 store，但必须满足：

- 默认 `mode='agent'`，保持旧版本对话行为。
- 两种模式共享同一份 prompt、参考图和项目图像设置；切换 mode 只改变提交路径，不重置草稿。
- 上传、拖入和画布选取参考图仍归入当前 `activePageId`；mode 切换不能改变 pageId 或丢失 `referenceAssetIds`。
- 不需要为 mode 新增数据库字段；若保存界面偏好，可按项目存前端 UI 状态，但全新项目必须默认 Agent。
- 进行中的 Agent 运行不能因切换 mode 被静默取消；其停止、错误和流式状态仍对应原 run。新模式只影响下一次提交。

### 4.2 Agent 模式

- 沿用现有 Agent 运行、提问、搜索、看图、出图、改图和 SSE 流程。
- 发送时冻结本轮模型和图像设置快照；同一 run 中的图像调用使用该快照。
- Agent 不通过工具参数切换模型，不因失败自动改用其他模型。
- 必要提问和「直接做／你来定」的现有策略不变；不要因新增图像模式而削弱 Agent 的需求澄清能力。

### 4.3 图像模式

- Composer 主按钮提交到现有直接生成流程，最终调用 `POST /api/projects/<pid>/generate`。
- 不得创建 Agent run，不得调用 Responses／DeepSeek，不得生成伪造的 Agent 文字回复。
- 提示词按用户输入传递；只做现有必须的空白检查和安全处理，不做隐藏扩写。
- 复用画布占位框、参考图、n=1～4、任务进度、结果避让、失败重试和信息卡逻辑，不复制出第二套任务系统。
- 参数校验失败、连接失败或内容政策拒绝时保留 prompt 和参考图，方便修改后重试。
- 图像模式没有 Agent「停止运行」语义；停止按钮只控制真实存在的 Agent run，画布任务仍按现有任务规则处理。
- 可在对话区展示本次直接出图的参数／状态卡，但不是本版强制项；若实现，不得把它伪装成 Agent 思考或回复。

### 4.4 入口与画同款

- 工作方式菜单只显示 `Agent` 和 `图像`；`图像` 可附说明「直接生成，不经过 Agent」。不得出现其他未定义或无效占位项。
- 画布 GeneratePanel 保留，和 Composer 读写同一份项目图像设置。
- 信息卡「画同款」将 Composer 切到 `image`，回填 prompt、model、quality、size、ratio、complexity、n 和已有参考关系；只回填并聚焦，不自动提交。
- 若历史资产缺少新字段，只回填确实存在的数据，其余使用当前默认值并明确显示；不得猜测。

## 5. 后端模型能力 KV

新增例如 `backend/app/image_models.py`。它是模型能力的唯一事实来源；`sizes.py` 可保留为兼容适配层，但不能再维护另一份互相矛盾的全局规则。

### 5.1 模型表

结构可以调整，语义必须等价：

```python
QUALITY_LABELS = {
    "auto": "自动", "low": "低", "medium": "中",
    "high": "高", "xhigh": "超高", "max": "极高",
}

IMAGE_MODELS = {
    "gpt-image-2.6-sunburst": {
        "label": "GPT Image 2.6 Sunburst",
        "description": "精细构图、复杂视觉和图像编辑",
        "status": "active",
        "qualities": ["auto", "low", "medium", "high", "xhigh", "max"],
        "default_quality": "auto",
        "complexities": ["low", "medium", "high"],
        "api_default_complexity": "high",
        "size_profile": "flexible_v1",
        "supports_generate": True,
        "supports_edit": True,
        "supports_transparent": True,
    },
    "gpt-image-2.6-flare": {
        "label": "GPT Image 2.6 Flare",
        "description": "快速迭代、交互式生成和图像编辑",
        "status": "active",
        "qualities": ["auto", "low", "medium", "high", "xhigh", "max"],
        "default_quality": "auto",
        "complexities": ["low", "medium", "high"],
        "api_default_complexity": "high",
        "size_profile": "flexible_v1",
        "supports_generate": True,
        "supports_edit": True,
        "supports_transparent": True,
    },
    "gpt-image-2.5-sunburst": {
        "label": "GPT Image 2.5 Sunburst",
        "description": "强调编辑精度",
        "status": "active",
        "qualities": ["auto", "low", "medium", "high", "xhigh", "max"],
        "default_quality": "auto",
        "complexities": [],
        "api_default_complexity": None,
        "size_profile": "flexible_v1",
        "supports_generate": True,
        "supports_edit": True,
        "supports_transparent": True,
    },
    "gpt-image-2.5-flare": {
        "label": "GPT Image 2.5 Flare",
        "description": "日常快速生成",
        "status": "active",
        "qualities": ["auto", "low", "medium", "high", "xhigh", "max"],
        "default_quality": "auto",
        "complexities": [],
        "api_default_complexity": None,
        "size_profile": "flexible_v1",
        "supports_generate": True,
        "supports_edit": True,
        "supports_transparent": True,
    },
    "gpt-image-2": {
        "label": "GPT Image 2",
        "description": "旧版生成和编辑",
        "status": "deprecated",
        "qualities": ["auto", "low", "medium", "high"],
        "default_quality": "auto",
        "complexities": [],
        "api_default_complexity": None,
        "size_profile": "flexible_v1",
        "supports_generate": True,
        "supports_edit": True,
        "supports_transparent": True,
    },
}
```

`supports_transparent` 对 GPT Image 2 的官方说明是 preview，返回给前端时可附 `transparent_preview=True`，但不要因此阻止现有透明流程。

默认模型：`OPENAI_IMAGE_MODEL` 若存在且存在于 KV 则作为旧环境兼容默认；否则使用 `gpt-image-2.6-sunburst`。不要把任意环境字符串直接传给 API。

### 5.2 复杂度按操作区分

不能所有工作流固定传 `high`。增加集中纯函数，例如：

```python
DEFAULT_COMPLEXITY_BY_OPERATION = {
    "generate": "high",
    "agent_generate": "high",
    "quick": "low",
    "expand": "low",
    "remove_bg": "low",
    "erase": "low",
    "enhance_model": "low",
}
```

规则：

- 上表只对 2.6 生效；2.5 和 GPT Image 2 一律返回 None 并省略请求字段。
- 新任务未显式传 complexity 时按 operation 填默认值，并写入任务快照。
- `enhance_model=low` 是保守的产品初始值，不是「低复杂度效果最好」的实测结论；弹层允许改为中／高，人工验收需对比。
- 旧任务重试必须复制旧快照：旧快照为 None 时继续省略，不按新默认重写历史。
- 用户显式选择的低／中／高优先于操作默认值。
- 不增加名为 `auto` 的 complexity API 值；界面若使用「默认」文案，必须在提交前解析成具体操作默认值。

### 5.3 尺寸 profile

```python
SIZE_PROFILES = {
    "flexible_v1": {
        "multiple": 16,
        "min_pixels": 655_360,
        "max_pixels": 8_294_400,
        "max_edge": 3840,
        "min_aspect": 1 / 3,
        "max_aspect": 3,
        "experimental_above": {
            "gpt-image-2.5-sunburst": (2560, 1440),
            "gpt-image-2.5-flare": (2560, 1440),
        },
        "ratios": {
            "1:1": ["1024x1024", "2048x2048", "2880x2880"],
            "3:2": ["1536x1024", "2304x1536", "3456x2304"],
            "2:3": ["1024x1536", "1536x2304", "2304x3456"],
            "4:3": ["1536x1152", "2304x1728", "3200x2400"],
            "3:4": ["1152x1536", "1728x2304", "2400x3200"],
            "16:9": ["1792x1008", "2560x1440", "3840x2160"],
            "9:16": ["1008x1792", "1440x2560", "2160x3840"],
        },
    },
}
```

实现纯函数，例如：

```python
get_model(model_id) -> dict
parse_size(size) -> tuple[int, int] | None  # auto 返回 None
validate_size(model_id, size) -> NormalizedSize
validate_quality(model_id, quality) -> str
validate_complexity(model_id, complexity, operation) -> str | None
size_for_legacy_ratio(model_id, ratio) -> str
placeholder_dimensions(size) -> tuple[int, int]
```

校验要求：

- 只接受字符串 `auto` 或十进制 `WIDTHxHEIGHT`，禁止浮点、布尔、科学计数、负数和额外空格拼出模糊参数。
- 宽高必须为 16 的整数倍，像素总量和边长不越界，比例使用分数或交叉乘法判断，避免浮点误差。
- 所有 21 个预设必须纳入参数化测试。
- `placeholder_dimensions('auto')` 沿用 1024×1024；其他 size 返回真实宽高。
- 对 2.5 的高分辨率提示只影响展示，不改变请求。

### 5.4 只读能力 API

提供例如：

```http
GET /api/image-models
```

返回 `default_model`、`models` KV 和关联的 size profiles。前端以此生成选项。可以增加接口版本字段，但不要泄露服务器环境信息。

## 6. 项目设置、请求与任务贯通

### 6.1 项目级设置

在 projects 增加一个 `image_settings` JSON 字段，或采用等价持久化方案。至少保存：

```json
{
  "model": "gpt-image-2.6-sunburst",
  "quality": "auto",
  "ratio": "1:1",
  "size": "1024x1024",
  "complexity": "high"
}
```

- 旧数据迁移为模型默认值，不改已有资产 params。
- 提供读取／更新项目图像设置的 API，更新时复用第 5 节校验。
- 非 2.6 项目的 complexity 存为 null；切回 2.6 时恢复 high 或上次合法值均可，但界面必须明确。
- GeneratePanel 和 Composer 读写同一份当前模型及参数；刷新／重启后不能丢。
- mode 不属于付费任务参数，不要求写入 projects；每次图像调用仍需保存自己的完整参数快照。

### 6.2 直接出图与 Composer 图像模式

`POST /api/projects/<pid>/generate` 新请求支持：

```json
{
  "prompt": "……",
  "model": "gpt-image-2.6-flare",
  "size": "1536x864",
  "ratio": "16:9",
  "quality": "low",
  "complexity": "high",
  "n": 1,
  "reference_asset_ids": [],
  "page_id": "……"
}
```

规则：

1. model 省略时使用项目设置；所有省略字段按旧默认或第 5.2 节操作默认处理。
2. 新客户端显式传 size；旧客户端只有 ratio 时取该比例的第一个预设。
3. 校验全部通过后才创建占位框和 job。
4. item payload 和 job payload 都保存最终 model、size、ratio、quality、complexity、n。
5. 占位框和避让布局使用最终 size 的像素宽高，不再只认固定比例表。
6. `n` 仍限制 1～4。
7. Composer 图像模式和 GeneratePanel 必须进入同一个路由和校验函数，不得复制一套容易漂移的参数逻辑。

### 6.3 OpenAIClient 与 jobs

可按现有结构给 `OpenAIClient` 传 `image_model=payload['model']`，并给 `generate_images`／`edit_images` 增加可选 `complexity`：

- 请求体 model 来自任务，不从可变全局配置临时读取。
- complexity 仅在当前模型 KV 声明支持时发送；其他模型省略字段，而不是发送 null 碰运气。
- generations 和 edits 都传递相同模型语义。
- 响应实际 quality／size 继续记录；model 记录本次明确请求的模型，不伪称响应含有额外模型字段。
- 若响应带 usage，资产 params 保存 input_tokens、output_tokens、total_tokens 及已有明细；不得保存 base64 到数据库。

重试通过复制原 job payload 创建新 job，不能重新按当前项目设置覆盖。

### 6.4 改图、消除与模型高清

现有 quick／expand／remove_bg／erase 都增加 model、size（适用时）和 complexity 的任务传递：

- 请求未显式给模型时使用该项目当前模型。
- expand 同时支持最终 size，不能仍只查全局 RATIO_SIZES。
- erase 的 multipart 增加 model／complexity 字段并做相同校验；mask 行为不变。
- 局部编辑的新任务按第 5.2 节默认低复杂度；用户显式值仍优先。
- 本地 crop／adjust／transform／merge／本地 enhance 不需要模型字段，也不能发起模型请求。

### 6.5 Agent

发送消息时把当前图像模型及必要设置随本轮 Agent 运行保存。一次运行中的所有出图／改图固定使用该模型，中途切换只影响下一次发送。

- Agent 不允许通过工具参数自行换模型。
- GENERATE_IMAGE／EDIT_IMAGE 的 quality enum 根据本轮模型能力生成；GPT Image 2 不包含 xhigh／max。
- 工具增加最终 `size` 字符串，允许 `auto` 或合法 `WIDTHxHEIGHT`；保留 ratio 作为辅助展示。预设比例必须传对应 size，自定义时 ratio 可为 `custom`。
- complexity 根据本轮模型和操作默认生成；2.6 工具可允许低／中／高，其他模型不得出现该参数。
- 服务端仍逐个校验工具参数；不合法时不创建付费任务，可让 Agent 修正参数或给出明确错误。
- 多个出图调用先放全部占位框再执行的现有行为保持不变。
- 停止、流式重试、失败、内容政策和看图收尾规则不变。

### 6.6 信息卡与画同款

资产 params 至少保留：

```json
{
  "model": "gpt-image-2.6-sunburst",
  "requested_size": "2048x2048",
  "size": "2048x2048",
  "quality": "high",
  "complexity": "low",
  "tool": "enhance_model",
  "cost_estimate": {
    "currency": "USD",
    "min": "由真实价格表计算",
    "max": "由真实价格表计算",
    "basis": "output_only"
  },
  "usage": {"input_tokens": 0, "output_tokens": 0, "total_tokens": 0}
}
```

上述字符串和 0 只是结构示意，不得保存为假数据。没有 usage 或可靠估算时省略对应字段，历史缺字段时界面显示「未记录」。

画同款恢复原模型和参数并切到图像模式；若原模型仍在 KV 但 API 当前不可用，展示原错误，不自动替换。

## 7. 提示词与参考图约束

结合官方 prompting 指南，本版只做可验证的提示词传递和记录，不开发复杂的自动提示词产品：

- 图像模式保留用户原文，不自动扩写；Agent 可组织提示词，但必须保留用户明确的对象、数量、构图、文字、颜色和禁止项。
- Agent 组织复杂提示词时可按主体、环境、构图、光线、风格、约束排列，但不得为了套模板加入用户未要求的内容。
- 改图提示词先写必须保持的内容，再写需要修改的区域或目标；不得同时出现互相冲突的「保持不变」和「重新设计」。
- 参考图顺序必须稳定地从任务创建传到 API；需要原图作为第一张的编辑流程不得被其他参考图抢占。
- 在信息卡保存实际提交给图像接口的提示词及参数，便于画同款和问题复核；日志仍不输出完整提示词。
- 本版不接入 2.6 的透明 markup 标注编辑，不与现有 mask 混传，不宣称 markup 已验证或优于 mask。
- 不启用 partial images，不重写到 Responses API 内置图像工具，不根据 GPT Image 2／2.6 擅自增加 `input_fidelity`。

## 8. 输出费用预估与真实用量

### 8.1 独立价格模块

新增例如 `backend/app/image_pricing.py`，不要把价格公式散落在 React 组件中。

- 从官方图像生成指南的计算器／token 表提取五个模型的公开单价和输出 token 映射，记录来源 URL 与核对日期。
- 当前规划记录没有完整保存 token 映射公式，因此实现时必须重新核对官方页面；禁止根据少量探针的 180／756 token 反推出通用公式。
- 使用 `Decimal` 或整数最小货币单位计算，禁止二进制浮点直接拼接金额。
- 价格表与模型能力表分离，但用 model ID 关联；缺少价格数据的模型返回不可预估，不得按另一个模型估算。
- 将官方计算示例做成参数化测试；若无法核实完整规则，宁可关闭精确预估并返回 `estimable=false`。

### 8.2 预估接口

可提供：

```http
POST /api/image-cost/estimate
Content-Type: application/json

{
  "model": "gpt-image-2.6-flare",
  "quality": "low",
  "size": "1536x864",
  "complexity": "high",
  "n": 1
}
```

返回语义例如：

```json
{
  "estimable": true,
  "currency": "USD",
  "min": "Decimal 字符串",
  "max": "Decimal 字符串",
  "basis": "output_only",
  "pricing_version": "核对日期或版本"
}
```

规则：

- 精确可算时 min=max；范围预估时 min<max；无法预估时 `estimable=false` 且不返回伪造金额。
- quality=auto 且 size 明确时，可按已核实的质量范围给 min／max；size=auto 无法可靠确定输出 token 时直接返回不可预估。
- complexity 对费用的影响只有在官方规则明确时才计入；否则显示范围或不可预估，不能假设免费或固定系数。
- n 必须纳入直接出图总输出预估，并同样校验 1～4。
- 该估算只含图像输出费用，不含参考图输入、Agent 文本、搜索等成本；界面必须写清「预计输出费用，以实际账单为准」。
- Agent 模式最多展示「单次图像调用预估」，不得承诺整个 Agent run 的总价，因为工具调用次数可能动态变化。
- 预估接口不得创建 item／job，不得调用付费模型。

### 8.3 展示与快照

- 图像模式显示本次 n 张合计预计输出费用；模型高清显示单张预计输出费用。
- 图像模式和 GeneratePanel 将费用放在设置弹层底部、生成按钮上方，随 model／quality／size／n 实时重新计算；文案结构为「预计输出费用：约 $…／本次 n 张」。界面中的具体金额必须来自价格接口，文档示例金额不得硬编码。
- Agent 模式只显示「单次出图预计 $…～$…，实际取决于 Agent 调用次数」，不得显示整个 run 的固定总价。
- 模型高清在弹层主按钮附近显示「本次生成 1 张，预计输出费用约 $…」，主按钮仍使用「生成高清新图」。
- 精确结果显示单一金额；范围结果显示 min～max；size=auto 或缺价格时显示「暂无法准确预估」，禁止显示 $0／免费。
- 所有预估统一附说明「仅为图像输出估算，不含参考图和 Agent 费用，以实际账单为准」；窄屏可折叠为帮助提示，但费用本身可见。
- 信息卡默认保持模型和参数摘要；展开详情显示当时估算及真实 input／output token。没有 usage 显示「未记录」，没有可信账单不显示「实际扣费」。
- 任务创建时保存估算快照和价格版本；真实响应返回后保存 usage。
- 不用 usage 反推出已扣款金额，不展示「实际扣费」除非有可信账单数据。
- 历史任务保留当时估算，切换价格表后不得改写旧记录。

## 9. 前端模型、模式与尺寸控件

### 9.1 数据获取和状态

- 在项目加载时获取 `/api/image-models`，提供加载失败和空数据状态。
- 删除 `frontend/src/types.ts` 中作为唯一事实来源的固定 QUALITIES／RATIOS 用法；可保留从能力数据派生的共享函数。
- Draft 增加 mode、model、size、complexity；保留 prompt、ratio、n 和参考图。
- 切换 model 时重新派生质量与复杂度选项。当前 quality 不受支持时设为 auto，并显示一次「该模型不支持原质量，已改为自动」。
- 当前 size 在新模型仍合法时保留；不合法时禁止生成并提示，不静默修改。
- 切换 mode 不清空 prompt、参考图或参数；项目切换时再加载对应项目草稿／设置，避免串项目。

### 9.2 Composer

- 在上传和发送控件附近使用一个工作方式菜单：`Agent／图像`。
- Agent 为默认；图像模式展开模型、质量、复杂度、比例、尺寸、数量等完整参数入口。
- Agent 模式保留紧凑模型按钮，例如「2.6 Sunburst ▾」，并可查看当前参数摘要。
- 控件不能挤压图片引用、拖放、上传或停止按钮；窄屏时弹层不超出视口，按钮文字不换行。
- 图像模式提交调用直接生成 callback／API；Agent 模式提交调用现有 Agent callback／API。用测试锁定两条路径不能互相误调。
- 提交中防止重复点击；创建失败保留草稿，成功后按现有交互清理或保留输入，但不能重复创建任务。

### 9.3 GeneratePanel

设置弹层宽度可按内容适当增加，但不能超出画布或使按钮压缩换行。顺序：

1. 模型下拉：分组显示 2.6、2.5、旧版；deprecated 标签可见。
2. 质量：按 KV 生成，六档时采用合理网格。
3. 复杂度：仅 KV 非空时显示，默认值按操作解析。
4. 比例：七个常用比例、自动、自定义。
5. 尺寸：显示真实像素预设；自定义显示 W／H 和比例锁定。
6. 数量：保持 1～4。
7. 预计输出费用：精确值、范围或不可预估状态。

自定义输入使用文本受控值保存正在编辑的内容，失焦或提交时严格解析；不要一边输入一边把 `1` 强行改成某个付费尺寸。错误文案分别指出 16 倍数、比例、像素总量或边长问题。

CanvasBoard 创建和更新 draft 时用 size 推导占位宽高；选择预设时同步 size，输入自定义尺寸时同步占位框，不修改其他图片。

## 10. 变清晰

### 10.1 交互

SelectionTools 点击 enhance 只执行 `onMode('enhance')`，不再直接调用 `transformItem`。

弹层包含：

- 「模型高清（推荐）」：补充细节，可能改变内容，调用模型并产生费用。
- 「本地快速放大」：2×放大与锐化，不调用模型，不新增真实细节。
- 取消／关闭：不创建任务、不调用接口。
- 本地确认：沿用 `POST /api/items/<iid>/transform`，`op='enhance'`。
- 模型确认：走编辑任务，`tool='enhance_model'`、n=1，显示「生成高清新图」。

模型路径默认 high 质量，模型取当前项目选择；2.6 初始 complexity=low，用户可改为中／高。目标尺寸默认原图 2 倍并保持比例。目标必须经 KV 校验并展示准确 W／H。若 2 倍超限，提供最大合法尺寸并说明，不能直接替用户发送缩小后的请求。

### 10.2 后端 enhance_model

在 `build_edit_request` 增加独立分支：

- 输入为归一化后的原图；size 为弹层确认的目标尺寸。
- 输出格式 PNG；无透明通道的源图使用 opaque，有透明通道的源图使用 transparent。
- 不附 mask，不附其他参考图，一次一张。
- 提示词以 m0 已验证版本为基础，合并照片景深约束，例如：

```text
Upscale this image to the requested resolution. Keep the composition, every object, all text, all colors, and their positions and proportions unchanged. Preserve facial identity, the focal plane and depth of field: out-of-focus areas must remain out of focus. Do not add, remove, replace or redesign objects or text. Only render cleaner edges and plausible finer detail where supported by the source image.
```

这段是起始提示词，不保证逐像素不变。界面必须保留风险提示，人工验收文字、人脸、景深和透明边缘。

- 结果走现有 save_result_asset，parent_asset_id 指向原图，source='edited'，tool='enhance_model'。
- 新图放原图右侧并避让，原图不删。
- 成功、失败、超时、政策拒绝和手动重试复用现有任务流程。
- 不自动重试付费请求，不自动回退 Pillow，不让 Agent 自动触发。

## 11. 预计进度

`progress.py` 的接口扩展为接收 model、width、height、quality、kind 和可选 complexity。

- 保留现有 low／medium／high／auto 基准，避免无依据地重调旧模型。
- 新模型没有足够实测时可复用同档基准，但配置按模型 key 组织，便于以后校准。
- 初版产品估算可将 xhigh／max 分别配置为 high 基准的 1.5／2 倍；这只是保守 UI 估算，不得写成实测结论。
- auto 沿用现有策略；复杂度不额外伪装出精确系数。
- queued 仍为 0，running 最大 99，成功 100，超过预计＋15 秒只提示不取消。
- 刷新后继续按 started_at 计算，模型高清与 Agent 任务同样适用。

## 12. 测试要求

### 12.1 后端

至少覆盖：

1. KV 恰好包含五个目标模型，默认模型和 deprecated 状态正确。
2. 2.5／2.6 六档质量，GPT Image 2 拒绝 xhigh／max。
3. complexity 只对 2.6 发送；低／中／高合法，其他值和其他模型拒绝。
4. 新生成／Agent 默认 high，局部编辑和模型高清默认 low；显式值优先；旧任务 None 重试不被改写。
5. 21 个尺寸预设全部通过，且比例、16 倍数、像素和边长约束正确。
6. auto、合法自定义、非法格式、非 16 倍数、低于／高于像素、极端比例、超过 3840、bool／float／None。
7. 旧 ratio 请求兼容；新 size 请求优先；ratio 与 size 不冲突地记录。
8. 非法请求没有 item、job、文件或假模型调用。
9. 直接出图、Agent、quick、expand、remove_bg、erase、enhance_model 的假客户端均收到任务自己的 model／size／quality／complexity。
10. 切换项目模型不影响已创建任务；重试保留原参数；不自动降级模型。
11. 信息卡数据、画同款、usage 记录和历史缺字段兼容。
12. 价格表使用官方已核实示例；明确参数精确预估、auto 范围／不可预估、n 倍计算、缺价格数据和货币精度正确。
13. 预估接口无任务、无文件、无付费调用；任务保存当时估算快照，后续价格表变化不改历史。
14. enhance_model 原图保留、结果新建、透明／不透明分支、失败手动重试；本地 enhance 仍无模型调用。
15. 数据库从 v0.3 迁移、旧设置默认、备份可打开、迁移重复执行幂等。
16. xhigh／max 进度有限且不超过 99，queued／succeeded 行为不回归。

### 12.2 前端

至少覆盖：

1. 默认 Agent，菜单只有 Agent／图像，不包含其他未定义选项。
2. 两种模式切换保留 prompt、多参考图、模型和尺寸；项目切换不串草稿。
3. 图像模式只调用直接生成，不调用 Agent；Agent 模式只走原 Agent 流程。
4. 图像模式失败保留输入，防重复提交；进行中的 Agent 不被模式切换静默取消。
5. 模型选项来自 API，deprecated 标签和默认模型正确。
6. 切模型更新质量／复杂度；不支持质量回退 auto 且有提示。
7. 比例预设同步 size；自定义 W／H、比例锁定、编辑中和非法状态正确。
8. 生成请求提交最终 model、size、quality、complexity、n；非法时按钮禁用。
9. 占位框随 size 更新，自动尺寸保持旧行为。
10. Composer 与 GeneratePanel 共享项目设置，发送后修改不影响已发送参数。
11. 画同款切到图像模式并完整回填，不自动提交。
12. 费用精确值／范围／不可预估、n 合计、Agent 单次说明和真实用量缺字段展示正确。
13. 点击变清晰只打开弹层；取消和本地路径无模型调用。
14. 模型高清默认 high、complexity=low、n=1，提交准确目标尺寸；失败不自动重试。
15. 信息卡、画同款、历史缺字段和任务进度显示正常。
16. 工具栏贴边、弹层不超出视口、按钮不压缩、不换行。

### 12.3 自动化验收

用隔离临时数据目录、无头 Chrome 和假模型完成：

- 创建项目 → 默认 Agent → 输入提示词并拖入两张参考图 → 切到图像 → 确认草稿保留 → 选择 2.6 Flare → 自定义 1536×864 → 低质量出图 → 验证只走直接生成 → 检查占位、估算和参数 → 画同款回填但不自动提交。
- 切回 Agent → 切到 GPT Image 2 → 验证高档质量不可选 → 发送 Agent 假出图 → 验证任务模型且没有走 Composer 直接生成路径。
- 上传图片 → 打开变清晰 → 取消无任务 → 本地放大成功 → 模型高清假任务成功 → 原图和两张新图都存在。
- 模拟模型失败 → 不自动调用第二次 → 手动重试仍使用原模型和尺寸。
- 模拟预估接口失败／缺价格 → 显示不可预估，不产生假金额，不创建任务。

自动化真实付费调用必须为 0。不要把 `m0-verify` 的真实探针接入 pytest、Vitest 或启动流程。

## 13. 交付要求

- 更新 README：Agent／图像区别、模型列表、deprecated 说明、尺寸规则、复杂度操作默认、输出费用估算边界、真实 usage、模型高清与本地区别、项目设置迁移。
- 保留 `m0-verify` 和 `figma-designs` 的忽略规则，不提交探针输出、密钥、数据、依赖或构建产物。
- 最终报告列出修改文件、后端／前端测试数、tsc／build、迁移验证和真实模型调用次数。
- 明确区分：官方文档支持、规划阶段低质量探针已验证、实现后假模型测试已验证、仍需人工付费效果验收。
- 模型高清需人工对比低／中复杂度后再决定是否调整初始默认值；不得把当前 low 默认值写成实测最佳。
- 不执行 git commit 或 git push，除非用户另外明确要求。
