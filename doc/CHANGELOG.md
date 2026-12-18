# 更新日志

本文件记录 TavernGame 的每个版本改了什么。

站点只有一个：源码在 `v2/`，线上地址 <https://me-aqua.github.io/TavernGame/>。
旧站（源码在仓库根 `src/` 的那一版）已于 2026-12-04 退役，历史留在 Git 历史与标签 `old-site-final` 上。

格式参考 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/)，
版本号遵循 [语义化版本](https://semver.org/lang/zh-CN/)（当前 `package.json` 是 `1.2.1`）。

<!--
写法说明：
  每次准备发布一个新版本时，把「未发布」里的内容整理一下，
  在上面加一个新的版本小节，然后把对应的 Git 标签打上。

  分类用这几项：
    新增 Added      —— 加了新功能
    修改 Changed    —— 改了现有行为
    修复 Fixed      —— 修了 bug
    移除 Removed    —— 删掉了东西
-->

## [1.2.1] - 2026-12-18

### 修改

- **本机 AI 配图切换到 MOSS-Image-SFT**：网页生图请求改为 576×1024、50 步、CFG 3.0（随机 seed、单张，不发送 `sigmas` / `flow_shift`）；本机助手改用 MOSS-Image-SFT INT8 生成器、Qwen3.5-9B Q4_K_M 文本编码器、FLUX.2 VAE small 与 Qwen3.5 分词器，启动参数加 `--tokenizer`、`--flow-shift 5`、`--offload-to-cpu`，采样改用 euler；安装器 / 已安装清单升到 0.2.0，下载的助手 zip 同步重打（旧 Qwen 权重保留但不再被引用）。判据：`v2/tests/image-generation.test.js`。
- **生图提示词改为默认自然语言**：模型返回的外层 JSON 字符串数组只是信封，每项是一条发给 MOSS-Image 的完整 prompt；日常插画用自然语言描述，不再把 prompt 改写成 JSON。只有需要精确控制文字或物体位置时才用 MOSS 的 JSON 布局，且布局须先序列化为文本字符串作为一个数组项（数组项只能是字符串）；`image.promptFormat` 与生图节点注释同步。判据：`v2/tests/image-generation.test.js`。

### 修复

- **生图重发与故事回合并发时旧图复活**：第 N 轮已有配图，重新生图后、新图先写回，再让下一轮故事完成落盘时，旧回合快照里的旧图会按 id 被重新并回，导致同一轮出现新旧两批图。存档合并改为按轮号（turn）整组 latest-wins：最新存档中出现过的轮次，用新一批图整组替换故事快照里的同轮旧图；其他轮次保留。判据：`v2/tests/image-turn-merge.test.js`。

## [1.2.0] - 2026-12-17

### 新增

- **本机 AI 配图（独立生图节点）**：卡片编辑器工作流列表顶部新增「生图节点」（图片按钮），独立于普通 `chain`、不写状态；可配置模型预设、调用重试次数、历史回合数、只读状态树 / 公共提示词读眼睛，以及生图节点提示词；`imageNode.reads` 随状态树重排 / 删除 / 改类型自动重挂。内置样例卡「晨风镇」预置生图节点（读时间 / 世界地理 / 玩家 / 主要角色，1 轮历史，重试 1 次）。判据：`v2/tests/image-data-shape.test.js`、`v2/tests/image-remap.test.js`、`v2/tests/image-node-sample.test.js`。
- **对话页手动生图**：每条模型输出的故事 n 旁新增「生图」按钮；历史窗口按 N=0 只看故事 n、N=1 看故事 n-1 + 行动 n + 故事 n 的规则取剧情，节点按只读状态与公共提示词向 LLM 要 prompt 列表，再提交本机 sd.cpp 异步任务并写回图片。图片随存档保存（`save.images`，按故事 n 显示；不做存档导入导出），重新进入页面不会自动生图。
- **本机 AI 配图助手**：设置页新增安装 / 连接卡，提供「下载本机配图助手」、检测连接（`未安装 / 未连接 / 已连接`）与重新检测；Windows 启动器在同一窗口内启动提示词日志 sidecar，浏览器提交生图任务前把实际发送给本机模型的 prompt 打印到该终端；安装器日志按 1MB 封顶、下载只显示进度不落盘。判据：`v2/e2e/image-*.spec.js`、`v2/tests/image-*.test.js`。

### 修改

- **生图固定 9:16**：本机生图尺寸改为 576×1024，对话页图片显示容器同步为 9:16 并使用 `contain`；样例卡提示词同步更新。判据：`v2/tests/image-data-shape.test.js`、`v2/e2e/play-image.spec.js`。
- **同一故事再次生图：整批替换旧图**：不再越攒越多；刷新页面后也只保留新图。
- **本机服务连接探测**：设置页进入时探测本机服务，服务可达显示「已连接」，下载过助手但服务不可达显示「未连接」并可重新检测。

### 修复

- **历史故事生图使用该轮结束时的状态**：点第 n 轮生图时，历史窗口只取到故事 n，但只读状态树此前一直读 `save.tree`（整份存档的最后一轮），导致 5 轮存档点第 3 轮会带上第 5 轮的状态；现在 `buildImagePrompt` 优先取第 n+1 轮开始前的快照（= 第 n 轮结束状态），当前最新轮 / 无快照旧存档才回退 `save.tree`。历史窗口算法不变；判据：`v2/tests/image-generation.test.js`。
- **失败回合保存与取消竞态**：失败回合的保存走串行化，避免并发保存互相覆盖；在途生图请求被取消 / 离开页面后，迟到的旧请求不会清掉同一故事新请求的生成态；取消时已经拿到的 job id 会立即 cancel，不继续排队。判据：`v2/tests/image-generation.test.js`、`v2/e2e/image-generate.spec.js`。
- **本机助手启动可靠性**：修复 start-server 在 PowerShell 5.1 下被 sd-server 的 stderr 误判为终止错误、快捷方式一闪而退的问题；安装器日志封顶并节流下载进度。判据：`v2/e2e/image-*.spec.js`、`v2/tests/image-*.test.js`。

## [1.1.4] - 2026-12-11

### 新增

- **生成中计时 + 节点进度圈**：对话页的 `[data-generating]` 行改为**整回合都在**（`generating = running`，不再首字到达就消失），行内显示「生成中……」、`[data-generating-elapsed]`「已用 N 秒」（从发送 / 重发起每 250ms 更新，回合结束与离开页面清掉并归零）与 `[data-progress-ring]`（`conic-gradient` 画的 16px 圆环，`role="progressbar"` + `aria-valuemin` / `aria-valuemax` / `aria-valuenow`，`data-progress` = 0..100 的整数）。进度 = 引擎已发出 `trace` 的节点数 / `save.cardSnapshot.chain.length`，起点 0、封顶 100，**详情展开状态不影响计数**；首字到达之后生成行仍挂着，流式正文长在它下面。不新增存档字段、不改 `trace` 事件。契约 §8.3，判据 `v2/e2e/play.spec.js` + `v2/e2e/generating-progress.spec.js`。

### 修改

- **对话页的逐节点读数改成每轮单独展开（2026-12-11）**：每一轮在自己的合计读数行里多一颗 `[data-turn-details-toggle][data-details-turn="<n>"]`（文案「展开详情 / 收起详情」，带 `data-on` 与 `aria-expanded`），只有这一轮真有 `trace` 时才出现；回合号走独立的 `data-details-turn`，页栏那颗 `[data-turn]` 仍是全页唯一的回合数读数。正在生成的那一轮按钮挂在 `[data-generating]` 行里（`data-details-turn` = `save.turn + 1`），第一张 trace 还没到就可见，展开后新到的卡片实时出现。展开状态按回合号存在页面内（`Set<number>`，不写盘），点哪一轮只展开哪一轮、再点收起，刷新回到全部收起；回合完成时展开状态保持、下一回合默认收起；**回退重发时只保留目标回合及更早的展开状态**（被截掉的后续回合重跑出来默认收起）。**一回合的行序固定为「行动 → 合计行 → trace 卡片（展开时）→ 正文」**：事件流里 `turnStats` 本来排在回合最后，页面按最近那条 `action` 定位，把合计行插到行动之后。收起 = 那一轮的 trace 一个都不进 DOM（不是 `display:none`）。失败回合另有自己的 `[data-failed-details-toggle]`（默认收起），与回合详情互不影响。不改存档 / 事件流 / `trace` 形状 / 回合编号 / 生成计时与进度圈。契约 §8.3，判据 `v2/e2e/turn-details.spec.js` + `v2/e2e/play.spec.js` + `v2/e2e/failed-turn.spec.js`。
- **单次 provider 调用的硬上限再从 120 秒提到 240 秒**：`PROVIDER_TIMEOUT_MS` 由 `120_000` 改为 `240_000`（`src/core/deadline.ts`）—— 1.1.3 给的那一档对更慢的模型还是不够。deadline 的口径一个字没动：仍是**每次尝试各起一颗**（一个节点最多 `1 + retryCount` 次尝试，每次各自等 240 秒），起在 `await import('./provider')` **之前**、`finally` 里摘掉 —— 计时包住的是网络等待，不是那一块 chunk 的下载；超时提示里的秒数由常量算出（`PROVIDER_TIMEOUT_MS / 1000`），界面自动显示 240 秒，locale 一个字没改。契约 §4.5。

### 移除

- **对话页右上角的全局「调试」开关**：`[data-debug-toggle]`、`?debug=1` 与 `debugEnabled` 一起删掉 —— 它一次把整份存档所有回合的 trace 卡片全塞进 DOM，回合一多就卡死；现在只有每轮自己的「展开详情」（见上一条）。`tg2.settings` 里本来也没有 `debug` 这一格，行为与判据都不再读查询串。

### 修复

- **Gemini 4 Argon 的中转请求形状：按实测形状要回思考正文**：非 Google 主机 + model 匹配 `/gemini-4/i`（`gemini-4-argon` 这类）时，请求体在顶层 `reasoning_effort`（`off` ⇒ `none`）与 OpenRouter 的 `reasoning: { effort }` 之外**再发** `extra_body.google.thinking_config = { thinking_level, include_thoughts }`（`off` ⇒ `low` + `false`，low / medium / high ⇒ 同名档位 + `true`）与 `thought_tag_marker: 'thought'` —— 不带 `include_thoughts` 时中转只回思考签名（`extra_content.google.thought_signature`）、不回思考正文；带上之后思考正文整段落进 `choices[0].message.reasoning_content`、`content` 就是最终回答。回包这一侧把思考里的 `<thought>` / `</thought>` 标签**剥掉**再交给 `reasoning` / `trace.thinking`：大小写都认、标签内的字一个不动，非流式在拼好之后剥，流式在**累加完之后**剥一次（标签可能被分片边界劈开）；只剥思考，`text` / `onChunk` 一个字不动（`content` 本来就是最终回答）。gemini-2.5 的中转与 Google 直连的请求形状没改。契约 §4.5，判据 `v2/tests/provider-gemini-thinking.test.js`。
- **Gemini 4 Argon 的 OpenRouter 中转形状（请求与回包）**：非 Google 主机 + model 匹配 `/gemini-4/i` 时，请求体在顶层 `reasoning_effort`（`off` ⇒ `none`）之外**再发** OpenRouter 的 `reasoning: { effort }` —— `off` 没有 none 档 ⇒ `low`，low / medium / high ⇒ 同名档位，两格同源；仍然**不发** `extra_body`。gemini-2.5 的中转与 Google 直连的形状一个字没改。回包补上 OpenRouter 的两种思考形状：非流式 `choices[0].message.reasoning_details` 只把**带非空 `text` 的项**拼进 `reasoning`（`reasoning.encrypted` 这类没有正文的项跳过，`reasoning_content` / `reasoning` 别名照旧兼容）；`message.content` 是 `{type:'reasoning'|'thinking'|'reasoning_text'|'text'}` 分片数组时按类型拆开，并在交给 AI SDK **之前改写回包** —— `content` 换成正文串，`tool_calls` / `usage` 等其余字段原样保留，新 `Response` 用原状态 / 原头并删掉 `content-length` / `content-encoding` / `transfer-encoding`（此前数组形状会被 SDK 的 schema 直接判成类型错误）；流式 `delta.reasoning_details` 同样逐片累加进 `reasoning`，`text` / `onChunk` 仍然只有正文。契约 §4.5，判据 `v2/tests/provider-gemini-thinking.test.js`。
- **Gemini 4 Argon 的思考档位与思考正文都接上了（含中转站）**：`provider.ts` 的请求形状改成**只看端点**。Google 直连（hostname 精确等于 `generativelanguage.googleapis.com` / `aiplatform.googleapis.com`）：**不发**顶层 `reasoning_effort`（Google 把它映射到 thinking_level，但默认不返回思考正文；只发它时只调档位、看不到思考），发 `extra_body.google.thinking_config = { thinking_level, include_thoughts }` —— off ⇒ `low` + `false`（Gemini 4 关不掉思考，只能压低），low / medium / high ⇒ 同名档位 + `true`；流式与非流式同一份形状。其余 OpenAI-compatible（**含跑 gemini-3 / 4 模型的中转站**，如 `llm.modelhub.online`）：只发顶层 `reasoning_effort: none|low|medium|high`（gemini-4 另发 OpenRouter 的 `reasoning`，见上一条），**不发** `extra_body` —— 中转站是 OpenAI 形状，档位只认顶层这一格。回包这一侧按**模型名**（匹配 `/gemini-(3|4)(\.|-|$)/i`，与 host 无关）包 `extractReasoningMiddleware({ tagName: 'thought' })`（`wrapLanguageModel`）：正文里的 `<thought>…</thought>` 拆进 `reasoning` / `trace.thinking`，标签外的正文才是 `text` / `onChunk`（标签跨分片、`</thought>` 与正文同一片都认；分隔符空串，前后正文逐字相接），思考不再上屏；非流式再从**克隆**的回包里读 `choices[0].message.reasoning_content`（或 `reasoning`；字符串或字符串数组）—— 中转站把思考放在这一格，AI SDK 不解析它，原 body 仍留给 SDK。DeepSeek 的请求形状与原始分片取法一个字没改。契约 §4.4 / §4.5，判据 `v2/tests/provider-gemini-thinking.test.js`。

## [1.1.3] - 2026-12-08

### 修改

- **单次 provider 调用的硬上限从 60 秒提到 120 秒**：`PROVIDER_TIMEOUT_MS` 由 `60_000` 改为 `120_000`（`src/core/deadline.ts`）—— 给长思考 / 长输出的慢模型留出余量，一次到点就得整回合重发。deadline 仍是**每次尝试各起一颗**（一个节点最多 `1 + retryCount` 次尝试，每次各自等 120 秒），起在 `await import('./provider')` **之前**、`finally` 里摘掉 —— 计时包住的是网络等待，不是那一块 chunk 的下载（这条口径没动）；超时提示里的秒数由常量算出（`PROVIDER_TIMEOUT_MS / 1000`），界面自动显示 120 秒，locale 一个字没改。契约 §4.5。

## [1.1.2] - 2026-12-08

### 修复

- **流式复选框显示生效值**：设置页每条预设的 `[data-preset-streaming]` 现在按**实际生效值**勾选 —— `preset.streaming ?? 旧全局 Settings.streaming ?? false`。旧预设（缺 `streaming` 这一格）本来会回退旧全局设置，但复选框只认 `preset.streaming === true`，于是「实际在流式、框却是空的」，玩家得点两下才关得掉；现在框与行为一致。点一下照旧只写这一条预设的显式布尔，引擎与请求体口径一个字没变（§2.3 / §4.4 不动）。

## [1.1.1] - 2026-12-08

### 修改

- **前置注入改为每个节点自己开关**：开关就是 `chain[].reads` 里有没有 `pre-inject`（不新增节点字段；卡上只多一个可选的 `preInjectMigrated` 升级标记）。新建卡三个默认节点都带这个读（默认开）并带标记 `true`，内置样例卡「晨风镇」的四个节点也都带上、标记 `true`；标记是 `true` 的卡迁移不再碰 `reads`（玩家关掉的开关保持关，幂等）。引擎整回合只取一次正文，**只有当前节点开关打开时**才作为 system 消息发给 provider（关掉 ⇒ 只发 user；重试与流式同一条件）。编辑器右栏的注入块上，原来的「没有读眼睛」换成一颗 `[data-prompt-inject]`【注入】开关（`data-on` 跟当前节点走，点击只改当前节点），其他公共块仍是【读】；注入块照旧没有 ×、不可拖。契约 §2.1 / §4.5 / §5 / §8.2，判据 `v2/tests/pre-inject-toggle.test.js` + `v2/tests/provider-pre-inject.test.js` + `v2/e2e/pre-inject.spec.js`。

### 修复

- **前置注入 · 1.1.0 的卡 / 存档升级后保持默认开**：1.1.0 的卡与存档快照已经有 `pre-inject` 块、但节点 `reads` 是空的，也没有新标记 —— 如果只按「缺块才补 reads」迁移，升级后所有 1.1.0 卡会**静默变成注入关**。现在 `migrateCard` 以 `preInjectMigrated` 做**一次性**升级：标记不是 `true` ⇒ 保证块存在（缺才补在开场后）、把 `pre-inject` 加进每个节点的 `reads`、再设标记 `true`；标记是 `true` ⇒ 不再碰 `reads`。卡上没有开场 / 形状坏 ⇒ 什么都不动。`migrateSave` 对 `cardSnapshot` 走同一条；单卡导入 / 恢复样例也先迁移再校验。仍只读不写盘，下一次卡表整表写回才把升级值落盘。

## [1.1.0] - 2026-12-08

### 新增

- **前置注入**：每张卡新增一块固定的公共提示词【前置注入】（`id: 'pre-inject'`，紧跟开场），正文非空时作为**一条 system 消息**放在发给模型的对话最前面（`messages = [{role:'system',content:正文}, {role:'user',content:拼好的提示词}]`），正文空 / 纯空白 ⇒ 只发 user 一条；它**不算**节点读的公共提示词（不进 user 提示词，避免发两遍）、不进历史事件 / 故事流，**每个节点、每次重试**都带同一段。编辑器右栏里它与开场一样固定：没有删除按钮、不能拖、别的块也插不到它前面（**落到「开场后面」= 落到两块之后**），另外**没有读眼睛**（它永远注入），正文照常可编辑保存，标题来自 `card.preInjectTitle`。新建卡自带（正文空）、示例卡带一份空的；**旧卡 / 旧存档快照缺这一块** ⇒ 读入时在内存里补一块空正文（插在开场后，幂等；卡上没有开场就不补）—— **只读永远不写盘**，但 `loadCardEntries()` 交回的 `raw` 是迁移后的值，所以**任何一次卡表整表写回**（编辑器保存 / 改名 / 删卡与删坏项 / 单卡导入 / 恢复内置样例）都会把迁移后的卡序列化回去，**盘上的旧卡可能一起补上这一块**（值不变、不丢数据）。契约 §2.1 / §4.5 / §5 / §8.2，判据 `v2/tests/pre-inject.test.js` + `v2/tests/provider-pre-inject.test.js` + `v2/e2e/pre-inject.spec.js`。
- **容器按条增删改（含嵌套）**：`write_state` 新增可选 `op`（`set` / `add` / `update` / `delete`，省略 = `set`）与 `parent_ids`（嵌套容器的祖先 item / 条目 id，外层在前）—— 模型不必再整表覆盖数组 / 字典：`add` 追加一条（id 按**那个容器**当前最大 + 1 生成，`add` 不许带 id）、`update` / `delete` 按 `id` 换 / 删一条，字典 `add` 要求键值给全且同表内唯一、落盘仍按键值升序；嵌套容器（如 `2.4.2.2`）用 `parent_ids` 寻址，其余外层 item 与它们的字段逐字不变。未知 `op`、`op` 与载荷自相矛盾（`set` 带 `id`、`add` 带 `id`、`delete` 带 `value` …）一律 `E_VALIDATION` 且 tree 不动；旧写法 `id` + `value` / `id` + `delete: true` 与整表写逐字兼容。`<可写状态>` 段在有容器行时补一段 `op` / `parent_ids` 说明与 `2.4.2.2` + `["id_1"]` 的例子，数组 / 字典行不再写「整表替换，不是追加或局部修改」。trace 的前 / 后快照与 `write` 事件取目标容器自己的列表（嵌套也按 `parent_ids` 下钻）。
- **重试指引按容器 op 分岔**：`<工具执行失败>` 的「正确值形状」对**按条写**的调用（`op` 是 `add` / `update` / `delete`，或带了 `parent_ids`）改为容器口径 —— 说清三种 `op` 的语义、`add` / `update` 的 `value` 是一条完整 item / 条目、嵌套容器的 `parent_ids`（外层在前）并给 `2.4.2.2` + `["id_1"]` 的示例；指向容器的字段路径不再拿到「只改这一格，不能增删项目」那句（那是纯 `set` 的字段列口径，整表写与标量字段列的指引一个字没变）。
- **可写状态 / 重试指引的容器口径补齐**：容器**字段**行（如 `2.4.2.2「附魔」`）改成「`set` 是整列替换；也能按条改这个容器 —— `op` 的 `add` 新增一条、`update` / `delete` 用 `id` 换 / 删一条，嵌套容器再给 `parent_ids`」，不再说「不能增删项目」（标量字段列的文案与口径一个字没变）；重试指引把旧写法（`id` + `value` / `id` + `delete:true`）也认成按条写 —— 顶层容器上的按 id 调用不再拿到「整表替换」那张纸。顺带：`error.writeByIdUnknown` 的「数组里没有」改成「容器里没有」，`write_state` 的工具描述不再把 `op` 说成只对嵌套容器有效，`nextItemIdOf` 的注释改成「删掉末尾那条之后编号会被复用」（与 `add` 的实际行为一致，只改注释）。

### 修改

- **流式改为每条模型预设自己的开关**：新增 `Preset.streaming` —— 设置页每条预设第三行、【思考强度】右边一个 `[data-preset-streaming]` 复选框；显式 `true` / `false` 时**该节点只看自己解析到的预设**：`output` 节点才逐段回调 `chunk`，**每一跳**发出去的请求体 `stream` 也跟着该节点的预设走；新装默认两条与设置页新建的预设都显式 `false`（默认 `generateText` / `stream:false`）。**缺这一格 = 旧预设** ⇒ 回退旧全局 `Settings.streaming`（缺省 false），不迁移、不补写；设置页的全局 `[data-setting-streaming]` 开关已移除，`Settings.streaming` 的存储形状不变、只留作回退。
- **存档迁 IndexedDB（根治约 5M 字符上限）**：卡片 / 预设 / 设置 / 模型映射仍住 localStorage，**存档改住浏览器 IndexedDB**（数据库 `tavern-game`、object store `saves`，一份存档一条记录）—— 一回合只写这一份，不再整份数组重写，100 回合以上照常玩。首次打开自动迁移：库空且 `tg2.saves` 有数组 ⇒ 逐条导入（顺序不变）、**写成功之后**才删旧键；写失败 / 旧键坏 JSON ⇒ 旧键一个字节都不删并报中文错误；库非空 ⇒ 以库为准，旧键只有证明是安全副本（是数组、每条都有字符串 id、每个 id 库里都有，且本地 `updatedAt` 不比库里的新）时才删，判不了就逐字留着。首页 / 编辑器 / 游戏页每个写盘点都 `await` 写盘（写失败照旧整回合失败、界面不前进）；写不进后端（配额 / 事务失败）报「本地存档空间不足」/「存档写入失败」，不再落到「出了个没预料到的问题」。

### 修复

- **前置注入 · 「落到开场后面」不再越过 `pre-inject`**：`reorderPrompt` 里把普通提示词拖到 `开场` 后面时，落点改成**两块固定块之后**（取 `opening` / `pre-inject` 里靠后那一块的下标 + 1）；此前它按「开场下标 + 1」落在两者中间，等于把普通块塞到了钉死的 `pre-inject` 前面。「拖到 `pre-inject` 前面」照旧拒绝（`E_VALIDATION`、零写入），其余换序行为不变。
- **前置注入 · 卡上没有开场就不补块**：`migrateCard` 找不到 `opening` 时 `prompts` 原样不动（此前会退化成插在 0 位，与注释说的「原样跳过」不符）；缺开场仍由 `validateCard` 报 `E_VALIDATION`。
- **显示面板**：在扁平容器（直接孩子全是标量的数组 / 字典）里只勾叶子字段时，编辑器预览与游戏页仍渲染同一个扁平容器 —— 每条记录一列、只列勾中的内容字段、字典键值仍是记录头；不再退成每条记录一块的竖排分组。只勾一个叶子也一样平；嵌套容器与筛选剪枝的显示不变。
- **显示面板**：只勾字典键（`<D>.0`）时，键根落在扁平容器里也渲染同一个扁平容器 —— 每条记录只有记录头、0 个内容字段，与选容器同形；不再退成每条记录一块的键值分组。键根落在有嵌套孩子的容器上时仍是键值分组头（组体为空），选容器 / 选叶子的显示不变。
- **显示面板结构体父名**：扁平容器里的结构体单记录现在显示父元素名（`ownName`），例如「天气 晴朗 气温 18」；`showNames` 关闭时仍只显示值，字典记录 / 数组记录不变。
- **显示面板换行**：扁平容器整行放不下时，记录列**换行成多行**（`.flat.columns { flex-wrap: wrap }`），不再整块退成一条一行；只有宽度窄于 `recordWidth`（最宽的一条记录都放不下）才切 `stacked`。新增 `recordWidth` 读数与对应判据。
- **思考档位**：`preset.reasoning` 现在真的进请求 —— DeepSeek 用 `thinking:{type:'disabled'}` 关思考、`reasoning_effort` 控强度；其他 OpenAI-compatible 用 `reasoning_effort`。切到「关闭」不再被模型默认思考覆盖。
- **节点重试读数与上限**：调试卡片脚注新增 `[data-trace-retry]`（实际 `attempts.length - 1`，显示「重试 N 次」）；`retryCount` 上限从 5 提到 10（schema / 输入框 / 文案 / 契约同步）。

## [1.0.0] - 2026-12-04

第一个正式版。新站（`v2/`）接管主链接，旧站退役；本版把做卡、面板、存档和示例卡收成一条可用链路。

### 新增 / 修改

- **主站迁移**：线上地址前移为 `https://me-aqua.github.io/TavernGame/`；旧站已退役，历史留在 Git 历史与 `old-site-final` 标签上。
- **显示面板**：左右两个面板表、三态勾选、祖先键链、标量 / 容器（扁平 / 嵌套）渲染、空值「无」。
- **面板取等筛选**：状态值 / 手写字面量两档，`ref` 按目标身份比，`time` 不参与；样例卡按同场景筛角色。
- **面板块行拖拽**：预览、存档编辑器、游戏页都能拖；卡上默认顺序 + 存档 `panelOrder` 覆盖。
- **卡导入 / 导出 / 恢复内置样例**：单卡 JSON；导入与恢复都新建运行时 id，不覆盖已有卡。
- **新样例卡晨风镇**：41 个状态元素、1 左 3 右面板，作者手工改写版。
- **侧栏水填修复**：flex-shrink 总和小于 1 时按比例放大到 1，底部不再被裁切。
- **字典 / 面板小修**：有孩子的标量字段按结构体展开；只选字典键也渲染分组头；面板模式下状态树行点击只选中元素。

### 站点迁移（v2 成为主站 · 2026-12-04）

- **线上地址前移**：`https://me-aqua.github.io/TavernGame/v2/` → `https://me-aqua.github.io/TavernGame/`。
  `v2/vite.config.mjs` 的 `base` 改成 `'/TavernGame/'`、`build.outDir` 改成 `'../dist'`（仓库根的 `dist/`），
  `root: v2/` 与 `emptyOutDir: true` 不变。构建产物里的资源 URL 因此是 `/TavernGame/assets/...`。
- **旧站整站退役**（`git rm`，共 230 个文件）：`src/`（79）· 根 `tests/`（96）· 根 `e2e/`（28）· `public/`（2）·
  `prompts/`（5）· `cards/`（3）· `vite-plugins/`（1）· `.storybook/`（3）· 根 `index.html` ·
  `vite.config.ts` · `vitest.config.ts` · `playwright.config.ts` · `tsconfig.json` / `tsconfig.app.json` /
  `tsconfig.node.json` · `doc/DESIGN.md` · `doc/DESIGN-HISTORY.md` · `doc/cards/` ·
  `tools/render-card.mjs` / `tools/render-card.d.mts` · `.githooks/checks/prompts.mjs`。
  保留 `tools/eslint-plugin-comment-style.js`（eslint 仍 import 它）、`start.bat`（现在拉起的就是 v2 的开发服务器）。
- **根 `package.json` 收成单站**：`dev` / `build` / `preview` / `typecheck` / `lint` / `format` / `format:check` /
  `test` / `test:coverage` / `e2e` / `visual` / `stories` / `verify` 全部指向 `v2/`，`v2:*` 别名照旧可用。
  `check` 里加了 `v2:lines`（文件长度闸），`build` = 类型检查 + `v2:build`。
  删掉旧站专用依赖（`@vue-flow/core`、`@tailwindcss/vite`、`tailwindcss`、`@vue/test-utils`、`jsdom`、
  `vue-i18n`、`@storybook/addon-a11y`、`@storybook/addon-themes`）；`@ai-sdk/openai` 与 `ai` 仍被
  `v2/src/core/provider.ts` 使用，保留。
- **`eslint.config.js` 只覆盖 `v2/`**（`npm run lint` = `eslint v2`，296 个文件 0 错）；
  注释规范插件、类型感知规则、测试/脚本的放宽档都保留。
- **`.githooks` 收成 v2 单站的闸**：pre-commit = 密钥 / 换行·BOM·编码 / 语法 / ASCII / 标识符 /
  `v2:lines` / Prettier；pre-push = `v2:typecheck` / `v2:lines` / `v2:test` / `v2:build`；
  `checks/changelog.mjs` 的「改了产品代码」判据从 `src/`+`cards/` 改成 `v2/src/`；
  删掉只管旧站 `prompts/` 的 `checks/prompts.mjs`。理由：旧站目录删掉之后，那些检查要么永远扫不到东西，
  要么指着一堆不存在的路径，钩子会在每次提交时报错或静默失效。
- **`.github/workflows`**：`deploy.yml` 只构建 v2（`npm run build`）并上传仓库根的 `dist/`，旧站那一步删除；
  `ui.yml` 删掉旧站的 check / build / e2e / stories / visual 步骤，只留 v2 的两层（单测 + 浏览器层），
  截图工件改收 `artifacts/v2-stories`。
- **文档**：`README.md` 与本文按单站重写；`v2/SPEC.md` / `v2/CONTRACT.md` 里写死 URL 与产物目录的地方同步；
  `AGENTS.md` 的文档地图与「卡」一节改成指 v2 的现状（设计口径在 `v2/SPEC.md` 与 `v2/CONTRACT.md`）。
- **迁移当天的读数**（本机 Windows，2026-12-04）：`v2:typecheck` 0 错 · `v2:lines` 307 个文件、最长
  `v2/src/pages/EditorPage.vue` 799/800 · `lint` 296 个文件 0 错 · `v2:build` 产出根 `dist/index.html`
  （引用 `/TavernGame/assets/index-*.js`、`/TavernGame/assets/index-*.css`，没有 `/TavernGame/v2/`）·
  `v2:test` 86 文件 / 1333 用例 · `v2:e2e` 569 条 · `v2:visual` 4 张基线 · `v2:stories` 60 条 ·
  `v2:test:coverage` 通过。`vite preview` 下 `GET /TavernGame/` 200、两件资产 200。
  像素基线没有重录（`-win32` 那 4 张照旧通过：base 前移不改渲染）。

## 当前功能（v2）

下面这张单子描述**现在这一版能做什么**，不是版本沿革；每条的实现口径见 `v2/CONTRACT.md`。

### 显示面板

- 卡上带左右两个面板表（各 ≤5 块、合计 ≤10 块），每块从状态树里勾选要显示的元素；
  三态勾选 `N / C / E`（被容器带出的子项显示为 `C`，不可单独关）。
- 编辑器里可增删、同表换序、跨表拖拽、实时预览；游戏页按面板渲染三栏（左面板 / 对话 / 右面板），
  分隔条可拖、宽度按存档存本机，某一侧没有面板时那一侧连分隔条都不渲染。
- 侧栏按自然高排，放不下时从最高一块开始按需要夹取（每块不低于 80px，都放得下就回自然高）。
- 扁平容器在宽态每条记录一列并排、窄态每条一块；只勾其中几个字段时仍是同一个扁平容器、只列勾中的字段；空容器与筛选后 0 条命中都显示「无」。

### 面板筛选

- 一块面板最多带一条取等筛选（`filter`）：来源集合 + 左侧字段 + 右侧状态值，规则住在
  `v2/src/core/panel-filter.ts`；字段 / 目标都走白名单，`ref` 按解析后的目标身份比。
- 编辑器有筛选区（来源 / 字段 / 状态值三个下拉 + 手输或状态值两档）；换类型或删元素时筛选挂不住就整块摘掉，
  不会留下存不下去的卡。样例卡的面板用它只显示「与玩家同场景」的角色。

### 卡与存档的导入 / 导出

- 单卡导出：卡行上的按钮下载这一张卡的 JSON；单卡导入：选一个 `.json` 就校验并追加到卡列表
  （一律换成新的运行时 id，同一份文件导两次是两张独立的卡，失败时盘上一个字节都不写）。
- 存档同样能导出 / 导入；第一次打开自动种入示例卡，玩家删光后不再自动长回来。

### 恢复内置样例

- 卡列表右上多一颗「恢复内置样例」：点一次就把打包的 `v2/src/data/sample-card.json` 深拷贝、
  换新 id、校验后追加到列表末尾并选中；不覆盖已有卡、不动存档与节点模型映射。

### 面板块行拖拽换序

- 显示面板里「一条记录一块」的容器记录（字典条目 / 数组 item / 结构体）都能拖着换顺序；
  扁平容器的列与标量行没有抓手。
- 两层顺序：卡上的 `blockOrder`（作者默认）+ 存档上的 `panelOrder[面板 id]`（玩家这一局拖出来的），
  生效顺序是后者优先；两样都没有就是自然顺序，旧卡 / 旧存档不迁移。

### 新样例卡（晨风镇）

- 随包只带这一张卡，形状是当前的状态树格式：时间（`year-minute` + 三组节日勾选）+ `1 世界` + `2 玩家`，
  `2.4 背包` 是数组（`2.4.1 物品` / `2.4.2 数量`），角色用引用指向「当前场景」，面板按场景筛选。

### 其它现行能力

- 编辑器：状态树增删 / 拖拽换序 / 五类类型与类型转换矩阵、工作流节点增删与拖拽换序、
  公共提示词增删换序、保存警告层、撤销 / 复原（`Ctrl+Z` / `Ctrl+Y`）、三栏宽度可拖并持久化。
- 对话页：流式与停止、失败回合的调试槽、中间行动可改并回退重发、调试开关（逐节点 trace / token / 耗时）。
- 存档编辑器：改这一份存档的卡快照，结构锁死，节点模型映射按存档存。
- 设置：浅 / 深主题、模型预设（Base URL / 模型 / Key / 思考强度，Key 只住本机）。
