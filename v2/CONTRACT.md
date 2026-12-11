# TavernGame v2 · 技术契约（CONTRACT）

> 技术栈：Vite + Vue 3 + TypeScript；provider 由浏览器直连（Vercel AI SDK），Key 只存本机。
> 需求上游是 `v2/SPEC.md`；冲突以 SPEC 为准并报组长；已落进本文的口径以本文为准。

## 0. 四条总则

1. **新旧站隔离**：`v2/` 是独立 Vite 应用，不 import 旧站 `src/` 的组件 / store / 类型，不读写旧站 `tg.*`，也不搬旧站的卡格式 / 状态树；判据 `v2/tests/boundaries.test.js`。
2. **项目本体不含玩家数据**：仓库里没有卡 / 存档 / 预设种子；卡 / 预设 / 设置 / 模型映射住浏览器 localStorage 的 `tg2.*`，**存档住浏览器 IndexedDB**（数据库 `tavern-game`，§3.2）—— 旧 `tg2.saves` 只在迁移成功或证明是安全副本时才删（示例卡资产与首次种入见 §3.1）。
3. **中文文案住在 `v2/src/locales/zh-CN.json`**：`.ts` / `.vue` / `.html` / `.css` / `.js` 只出现 key（`t('key')`），注释除外；这是提交钩子的硬约束（§9.3）。
4. **Vue 只负责界面**：存储 / 引擎 / 提示词 / 校验是 `src/core/**` 的纯 TS；不 import `vue`、不碰 DOM，引擎可在 node 里单测。

## 1. 目录与模块边界

```text
v2/
  index.html  SPA: #app + /src/main.ts（纯 ASCII）
  vite.config.mjs  root v2/, base '/TavernGame/', outDir '../dist', plugin vue()
  tsconfig.json  strict + include src/**/*.ts|vue + stories/**/*.ts + .storybook/**/*.ts
  scripts/check-lines.mjs  v2 文件长度闸（800 行）
  src/  main.ts  router.ts  i18n.ts  env.d.ts  indexeddb-store.ts
    core/  storage.ts errors.ts prompt.ts engine.ts schema.ts statetree.ts chain-edit.ts panels.ts panel-flat.ts panel-order.ts panel-values.ts panel-filter.ts mock.ts tool-definitions.ts (+ provider.ts deadline.ts types.ts)
       statetree 的活按种类分在 state-codes / state-values / state-array / state-data / state-issues（statetree 只留导出面）
       chain-edit 管工作流节点的增删 / 换序 / 保存警告（纯函数，不碰 DOM）
       panels 管卡上的显示面板表 / 三态勾选 / 状态 code 变化时的重挂 / 纯数据渲染模型（不碰 DOM）
       panel-flat 管扁平容器节点：每条记录一列 / 一块、选叶子时只列勾中的内容字段、空容器落「无」
       panel-order 管块行的显示顺序：块键（`<容器 code>:<记录身份>`，多层 `/` 连）、逐层排序、`blockOrderOf` 种子、换序与形状校验
       panel-values 管渲染值 → 人话字符串（数字 / 时间 / 引用投影 / 缺值）与扁平列表的宽度估算
       panel-filter 管面板取等筛选：字段 / 目标白名单、默认等值、求值（`matchesPanelFilter`）、筛选校验与重挂
    components/*.vue  pages/ HomePage.vue EditorPage.vue PlayPage.vue SettingsPage.vue  locales/zh-CN.json  data/sample-card.json  styles/*.css
  tests/  vitest（node，被测 src/core/**）  e2e/  Playwright（根 dist/）  stories/ .storybook/  组件故事与巡检
```

**硬边界**

| 规则                                                                       | 说明                                                     |
| -------------------------------------------------------------------------- | -------------------------------------------------------- |
| `src/core/**` 不 import `vue` / `components/` / `pages/`                   | 引擎与存储要能在 node 里单测                             |
| `src/core/**` 不碰 `document` / `window` / `globalThis.localStorage`       | 存储 backend 由调用方注入，只有 `main.ts` 给浏览器默认值 |
| `src/**` 不 import 旧站（`../../src/`、`@/`、`cards/`）、`react`、`svelte` | 新旧站隔离；`@/` 是旧站别名                              |
| `src/**` 不把示例卡 / 存档搬进项目                                         | 数据与本体分离                                           |
| 不引入 `vue-router` / `pinia`                                              | 原生 hashchange + 一份存储层（§3）                       |

`v2/tsconfig.json` 是硬要求：`strict` 与 `include` 不许去掉。
`v2/vite.config.mjs` 的 `root` / `base` / `build.outDir` 与 vue 插件不许去掉。

## 2. 数据模型（`schemaVersion: 1`）

### 2.1 Card

```js
{
  schemaVersion: 1,
  preInjectMigrated?: boolean,           // 可选：true = 已做过「前置注入默认开」的一次性升级（用户关掉的开关不再被迁移打开）
  id: 'c-<string>', name: string,        // id 创建时生成且稳定；name 非空，重命名只改它
  state: [{ code, name, note, type, values?, min?, max?, stepMin?, stepMax?,
            timeMode?, holidays?, initial? }],
  chain: [{ id, type: 'time' | 'normal' | 'output', name,
            reads: string[], writable: string[], readsUpstream: string[],
            historyTurns: number, retryCount: number, prompt: string }], // 顺序即执行顺序
  prompts: [{ id, title, body }],
  panels?: { left: DisplayPanel[], right: DisplayPanel[] }  // 可选；缺失 = 两张空表
}
// DisplayPanel = { id: 'panel-N', name: string, showNames: boolean, items: string[], filter?: PanelFilter,
//                  blockOrder?: string[] }
// PanelFilter  = { source: string, field: string,
//                  equals: { kind: 'state', code: string } | { kind: 'literal', value: string | number } }
```

- **状态树是扁平的、键是完整 code**（v5）：`state[]` 只是**声明**，值住在存档的 `tree` 里（§2.2）。
- `type ∈ 'time' | 'text' | 'integer' | 'enum' | 'array' | 'dictionary' | 'ref'` —— **合法类型只有六种**（`text` / `integer` / `enum` / `array` / `dictionary` / `ref`），外加只住根 `0` 的 `time`。**`object` 已从类型集删除**：旧卡带 `type: 'object'` 是 `E_VALIDATION`（`cardIssues` 报「类型不认识」），**没有迁移、没有转换路径**。「结构体」不是一种类型 —— 它就是**有孩子的 `text`**（编辑器里那一档也只显示「文字」，底层 `type` 仍是 `text`）。**作者能在类型下拉里选全这六档**（没有 `time`：时间只住在根 `0`，它的类型行是模式选择器；字典的键元素只列 `text` / `integer` / `enum`，见下）。`type` 描述的是**自身值**，所以标量节点也可以有孩子。
- **编号铁律**：`state[0].code === '0'` 且 `type === 'time'`（整张卡只能有一个 `time`，它不能有孩子）；节点自己的值住在**隐式**的 `<code>.0`（**不进 `state[]`**），可见孩子从 `<code>.1` 起、**严格升序**编号（**允许断号**，见下一条）；顶层根从 `1` 起**连续**；父 code 必须存在；深度（`.0` 不计）最大 5（`1.1.1.1.1` 合法）。
- **兄弟编号允许断号（2026-11-29 决定）**：兄弟只要求「第一个是 1、严格升序、不重复」，**不要求 1..n 连续**。删掉中间一格后，后面的 code **不重排**（`2.5` 删掉，`2.6` 仍是 `2.6`）—— code 是**身份**：重排会让引用（`2.6.1`）、旧存档 `tree` 的键与节点提示词里的编号一起对不上。样例卡的 `2.4` / `2.6` 就是这一形状。重排只发生在**编辑器删元素**（`removeNode` 把后面的兄弟前移）与**拖拽换序**（`reorderState` 按落点重编号，见 §8.2 与 `doc/DESIGN.md` 决定 #68）两步；手写 / 导入的卡允许断号；**顶层根仍是 `1..n` 连续**（`0` 固定第一位，删顶层 / 根换序同样重排）。
- **数组节点**（阶段 3）：`type: 'array'` 的元素，**值就住在它自己的 code**（`2.4`），是一份 **item 结构体列表**；子元素是 item 的**字段定义**（schema），不是值路径。数组**容器自己**没有「自身值」这一格（`2.4.0` 五处都不出现）；item 里**字段**的自身值住在 `<field>.0`（见下面的「字段与普通节点同权」）。item 的键 = 字段的**完整 code**（`2.4.1`）**再加一个隐藏 `id`**；item 之间**同构**（键集合恰好等于「字段定义全集 + `id`」，缺键 / 多键 / 缺 id / id 重复 / id 形状不是 `id_N` 都是坏值）；数组顺序 = 存储顺序。字段类型只允许 `text | integer | enum | array | dictionary | ref`（**`time` 不能做字段**，嵌套子孙也不行）；`ref` 字段指向另一个数组的 item（见 §4.3 / §8.2）。**字段与普通节点同权**：`type` 只描述它自己的值，孩子是另一层；标量字段**可以同时有自己的值和子字段**（有孩子时 item 里的值是 `{ `<code>.0`: 自己, 孩子 code: 孩子值, … }`，键集合恰好是「自身值路径 + 每个孩子」），`array` / `dictionary` 字段必须有孩子，数组必须有 ≥1 个字段，空数组 `[]` 合法。无孩子的字段值仍是裸标量（旧行为不变）。数组允许重复项；**每个 item 都带隐藏 `id`**（`id_1`… 本数组内唯一、机器生成、不可编辑；玩家 / 编辑器看不到，模型提示词与 `write_state` 入参可见）。
- **引用（`type: 'ref'`）恰好一个目标**（2026-11-30，R1 / R2 / R5）：值形状由**源的层数**决定，只有两种 —— 源在顶层（根到源容器之间没有数组 item / 字典 entry，如 `2.4` / `1.4` / `3`）⇒ 值是**单个 id 字符串**；源在嵌套实例里（如 `2.4` 的 item 里的 `2.4.4`、字典套字典的 `1.1.1.2`）⇒ 值是 `{ scope: string[], id: string }`，`scope` 逐层选出实例、长度 = 根到源容器经过的 item / entry 层数（`2.4.4` 是 1、`1.1.1.2` 是 2），逐层解析、不跨实例串号。**没有 `min` / `max`、没有 `null`、没有 id 数组**：`min` / `max` 出现即 `E_VALIDATION`（连 `0..1` 也拒），`null` / `[]` / `[id]` / `{}` / 数字也都 `E_VALIDATION`；「暂时没有」只能用**外层数组为空**表达（多个引用 = 数组，item 里放一个单引用，数组本身可以为空）。投影恒是**一个对象**：源是字典时**先带键值**（`refFields` 为空 ⇒ 只有键值；非空 ⇒ 键值 + 选中字段），嵌套源还**逐层带出祖先条目的键值**（`2.7` 一个 ref 就带出区域名 / 地点名 / 场景名 / 场景描述）。旧卡 / 旧存档带旧形状 ⇒ `E_VALIDATION`，**不迁移、不改写入参**（不排序、不去重、不截断、不补值）。
- **字典节点**（阶段 5）：`type: 'dictionary'` 是**独立类型**，**值就住在它自己的 code**（`3`），是一份**条目列表** `[{ id: 'id_N', '<D>.0': 键值, '<D>.1': …, … }]`；子元素是 schema，不是值路径。**键元素 `<D>.0`** 必须存在、只能 `text` / `integer` / `enum`、**不能有孩子、不能删**；它的 code 是唯一合法的 `.0`（非字典父下的 `.0` 照旧是坏卡）。**模板字段 `<D>.1 … <D>.n`** 所有条目共用一份（所有条目共用一份模板）；模板字段可以是 `text` / `integer` / `enum` / `array` / `dictionary` / `ref`，**不能是 `time`**。**模板字段与普通节点同权**：**有孩子的标量字段按结构体展开** —— 条目里这一格的值是 `{ "<code>.0": 自己, "<孩子 code>": 孩子值, … }`（与数组字段同一套口径），编辑器里自己的输入读写 `<code>.0`、孩子的行紧跟在下面。条目键集合**恰好**等于 `id` + 键元素 + 模板字段（缺键 / 多键 / 缺 id / id 形状不是 `id_N` / id 重复都是坏值）；字典**各自从 `id_1` 起**、条目不在左栏编号。**键值规则**（值层唯一一把尺：卡初始值 / 存档树 / 写入执行共用）：非空（去掉首尾空白后仍非空）、同一字典内唯一、长度 ≤ 64 字符、不含控制字符；类型由键元素决定（integer 键必须是 JSON 整数，enum 键必须在白名单里；`'1'` 不是整数键）。**存储顺序**：写入层按键值升序落盘（integer 按数值、text / enum 按 code-unit，locale 不敏感），所以改键值会重排；**读入的乱序存档照收**（顺序不是语义，`initialTreeOf` 不重排作者写下的初始值）。**空字典 `[]` 合法**，嵌套字典合法，字典**算一层深度**（`1.1.1.2.1` 是第 5 层；`.0` 不计）。字典的初始值也住在根那张扁平表里：键就是字典自己的 code（`3`），值是整份条目列表。**字典与其它类型之间的转换走 §2.1 那套 6 型矩阵**（不再拒绝）。
- **类型转换（6 型矩阵）**（卡编辑器；存档编辑器锁死）：**六种类型两两都能转，没有「不能转」的类型组合**（唯一拒绝的是位置约束：时间两个方向、字典的键元素 → 容器 / 引用）。四条落法：① **文本 / 整数 / 下拉 / 引用**互转 ⇒ **只清空自身值**（文本 `'`、整数 `0`、下拉白名单第一项、引用空指针），孩子与孩子值一个字不动、不做强制转换；② 这四个 → **数组**：自身值 → 新首字段 `.1`（承接源的声明），原孩子整体后移成 `.2…`，值 = 一条 item；→ **字典**：自身值 → 键元素 `.0`（引用源用文本键），孩子留成同 code 的模板字段，值 = 一条 entry（没有孩子 ⇒ 一条只有键的 entry，不是 0 条）；③ **数组 → 四标量**：自身值恒空，字段原 code 留成孩子，值取**第 1 项**（其余丢弃 + 警告）；**字典 → 四标量**：自身值恒空，键 `.0` → 孩子 `.1`、模板 `.k` → 孩子 `.k+1`，值取**键序第 1 条**；④ **数组 → 字典**：原字段 code / 声明 / 值一个字不动，最前面插一个新**文本**键元素 `.0`，每个 item 生成一个键（`条目1`、`条目2`……），id 原样；**字典 → 数组**：键 `.0` → 首字段 `.1`、模板 `.k` → `.k+1`，id 原样、按键序展开。**键值空 / 重复 / 超长 / 非标量一律自动生成**（文字 `条目N`、整数取范围内最小未用整数、下拉取白名单未用值；白名单不够用 ⇒ 键元素退回文字），一条记录都不丢、不拒绝整次转换。**容器子树里的字段也能换类型**（数组字段 / 字典模板字段）：schema 只改一次，值**逐 item / 逐 entry** 套同一套矩阵，0 项 / 0 条 ⇒ 只改 schema；字段的孩子 code 移位时 `reads` / `writable` / `refSource` / `refFields` / `refFilter.field` 一起重挂，指向被丢记录 / 源不再是容器的引用**清成空指针 + 警告**。字典的**键元素**是键 schema：只有 `text` / `integer` / `enum`，不走容器字段那条路（键值换类型时逐条清空再整列去重）。整个转换是**一次可撤销的编辑器动作**，有损失时转换前弹确认（清空的值 / 丢弃的记录数 / 待选引用数）。
- **初始值只挂在根元素上**（`code` 不含 `.`）：它不是「元素自己的值」，而是**整棵子树的扁平值表**（键是完整 code，口径与存档 `tree` 完全一致）；时间根是唯一例外 —— 它的 `initial` 就是时间值本身。数组的初始值也在这张表里：键就是**数组自己的 code**（`2.4`），值是整份 item 列表（不写 `2.4.0`，也不写字段 code）。**子元素一个字节都不许存 `initial`**（有这一格就是坏卡 ⇒ `E_VALIDATION`）。摊平成新建存档的 `tree` 由 `initialTreeOf` 做（数组 / item 对象 / 嵌套数组都**深拷贝**）。
- 各类型的格子：`enum` 的 `values` 非空 / 不重复 / 都是字符串，初始值必须是其中一项；`integer` 的 `min`/`max`（缺省 ∓1e9）与 `stepMin`/`stepMax`（缺省 0 / 1e9）是值范围与**单次写入的步幅**（`|new − old|`），初始值只受上下限约束；`time` 的 `timeMode` 必填（`year-minute` / `year-date` / `days-minute`，见 §2.6）、`holidays` 在前两个模式必填且天数模式不许有；**能推进哪些单位只由 `timeMode` 决定**（§2.6 的表就是唯一来源），卡里没有、也不认任何颗粒度字段。
- 其它类型身上残留 `timeMode` / `holidays` **不管**（与「多余字段宽容」同一口径）。
- `validateCard` 对多余字段宽容（卡里残留 `presetId` 不报错，引擎一个字节都不看），但对**旧形状不迁移**：`type: 'string'`、`tree['0']` 是 `{ day, hour }`、缺 `opening`、布尔 `readsUpstream`、带校对节点的卡一律中文 `E_VALIDATION`。
- `reads` 是混合数组：`prompts[].id` = 读这块公共提示词，**元素 code** = 读这个元素（**数组 / 字典元素**读出整份值；**标量元素只读它自己的值**），**`<code>.0`** = 只读这个元素的自身值，**数组字段 code**（`2.4.1` / `2.4.2.2.1`）= 只读**每个 item 里的这一格**；创建方保证同一字符串不同时是两者。
- **`.0` 引用**：只有「真的有自身值、而且住在 `.0`」的节点才有这一格 —— 有孩子的标量（`1.1` 是 enum 且有孩子 ⇒ `1.1.0` 合法）；叶子自己就是 `<code>`，所以 `2.1.0` 非法；数组没有自身值 ⇒ `2.4.0` 非法（字典的 `.0` 只留给键元素 `3.0` 这一条元素）；时间元素没有孩子 ⇒ `0.0` 非法；父 code 不存在 ⇒ 非法。`reads` / `writable` 都按这一条判（悬空 / `2.4.0` / 字段的 `.0` ⇒ `E_VALIDATION`）。**数组字段引用是合法的权限引用**（不是值路径）。
- **值路径与权限引用是两套东西**：`pathsOf` 只给 `tree` 里真落值的格子 —— 数组 / 字典只有它自己的 code（`2.4` / `3`）一条，字段定义 / 条目模板不产出、`elementOfPath` 认不出字段；`reads` / `writable` 里的引用可以更细：`2.4` = 整个数组（读全字段 / 整表替换、可增删 item），`2.4.1` = 所有 item 里的「物品」那一格（只投影这些字段 / 整列替换、不增删 item）；字典同理（`3` = 整张表、`3.0` = 键列、`3.1` = 模板字段列）。**字段写由该字段的引用，或它的容器引用授权**（容器写 ⊇ 字段写）；**整表替换 / 增删条目只由容器引用授权**（字段引用不授权整表）。数组字段 refs 把 `toolsForNode` 也带出 `write_state`（数组不是时间，不派生 `advance_time`）。
- 新建卡默认三节点（顺序 / id / name / reads / writable / readsUpstream / historyTurns / retryCount / prompt）：

| #   | id       | type     | name | reads            | writable                               | readsUpstream | historyTurns | retryCount | prompt |
| --- | -------- | -------- | ---- | ---------------- | -------------------------------------- | ------------- | ------------ | ---------- | ------ |
| 1   | `time`   | `time`   | 时间 | `['pre-inject']` | `['0']`                                | `[]`          | `0`          | `0`        | `''`   |
| 2   | `check`  | `normal` | 判定 | `['pre-inject']` | `[]`（建卡时只有 `'0'`；新增不自动加） | `[]`          | `0`          | `0`        | `''`   |
| 3   | `output` | `output` | 输出 | `['pre-inject']` | `[]`                                   | `['check']`   | `3`          | `0`        | `''`   |

`id` 是结构（选择器 / 链引用 / 测试），必须 ASCII 且稳定；`name` 是展示文案，住 `locales/zh-CN.json`。

- 新建卡 `state = [{ code:'0', name:'时间', note:'', type:'time', timeMode:'year-minute', initial:{year:1024,month:1,day:1,hour:8,minute:0}, holidays:{international:false,china:false,traditional:false} }]`，`prompts = [{ id:'opening', title:'开场', body:'' }, { id:'pre-inject', title:'前置注入', body:'' }]`，`preInjectMigrated: true`；每张卡都带 `opening`（新建 / 删不掉 / 排第一，标题来自 `card.openingTitle`）与 `pre-inject`（新建 / 删不掉 / 排第二，标题来自 `card.preInjectTitle`）。
- **前置注入**（定形 `.team/leader/2026-12-08/定形-前置注入开关.md`；`PRE_INJECT_PROMPT_ID = 'pre-inject'`，与 `OPENING_PROMPT_ID` 同在 `core/schema.ts`）：块本身的形状与普通公共提示词一样（`{ id, title, body }`），玩法却不同 —— 它有一个**每节点独立**的开关（同一份 `node.reads`：含 `pre-inject` = 这个节点打开注入，缺省 / 移除 = 关），打开且正文非空时正文作为 **system 消息**排在发给模型的对话最前面（§4.5），**不进** user 提示词（§5）、不写进存档事件 / 故事流。新建卡三个默认节点都带这个读（默认开）并带 `preInjectMigrated: true`；内置样例卡也带这个标记。右栏里它钉在开场之后（§8.2）。
- **前置注入的一次性升级**（`preInjectMigrated`）：卡上标记不是 `true`（老卡 / 1.1.0 的卡 —— 块可能已经在、节点 `reads` 却是空的）⇒ `migrateCard` 读入时先保证块存在（缺才补一块空正文在开场后），再把 `pre-inject` 加进**每个**节点的 `reads`（原有读保留、已有不重复，没有 `reads` 数组的节点跳过），最后把标记设成 `true`；**标记是 `true` ⇒ 迁移一个字节都不碰 `reads`**（玩家之后关掉的开关保持关）。卡上没有开场 / `prompts` / `chain` 形状坏 ⇒ 一个字都不动（连标记也不设），缺开场由 §6.1 报。补出来的块按 `card.preInjectTitle` 取标题；`migrateSave` 对 `cardSnapshot` 走同一条，所以 1.1.0 的存档快照升级一次就是默认开。**落盘的真话**：**只读永远不写盘**，但 `loadCardEntries()` 交回的 `raw` 是**迁移之后**的值（§3.1，与数组 item 补 id 同一条既有口径）⇒ **任何一次卡表整表写回**（编辑器保存 / 改名 / 删卡与删坏项 / 单卡导入 / 恢复内置样例）都会把迁移后的 entries 序列化回去，**盘上的旧卡可能一起补上这一块空正文、每个节点的这个读与这个标记**；值不变、不丢数据。存档是逐条写的，只有真写的那一份会带上（§3.2）。单卡导入与「恢复内置样例」也先迁移再校验（§8.1）。
- 新增状态元素 / 提示词块不自动进入任何节点的 `reads` / `writable`，作者用眼睛打开。
- **显示面板**（阶段 7 契约 `.team/leader/2026-12-01/显示面板-契约.md`；`src/core/panels.ts`）：`panels` 是**可选新增字段**（旧卡 / 手写卡缺失 ⇒ 读成 `{ left: [], right: [] }`，不迁移、不报错；新建卡显式带两张空表）。**左右是两个独立列表**（没有 `side` 字段）：各自维护顺序 / 新增 / 删除 / 排序，数组顺序 = 玩家页从上到下；每侧最多 5 块、合计最多 10 块。`DisplayPanel.items` **只存显式 E** 的状态元素 code（`C` 被祖先带出 / 祖先键链、`N` 未选都是现算、不落盘）；面板与 `reads` / `writable` 是两套独立数据。面板 id 是 ASCII `panel-N`（新建取两张表里未用的最小编号），`name` 允许空串（显示时回退「面板」）、不要求全局唯一。`cardIssues` 对 `panels` 做形状校验（必须是 `{ left: DisplayPanel[], right: DisplayPanel[] }`；每项 id 非空且两张表唯一、showNames 布尔、items 是字符串数组且每个 code 都在当前 `state` 里、`blockOrder` 见下一条；left / right 各 ≤5（合计 ≤10 是这条的推论，不再单列一条校验）；`filter` 见下面的「面板取等筛选」）⇒ `E_VALIDATION`，保存被拦。
- **块行的显示顺序**（`DisplayPanel.blockOrder` 与 `Save.panelOrder`，2026-12-04；`src/core/panel-order.ts`）：两层都是**显示顺序** —— 不写状态、不进存档树、不改 `items`。卡上的 `blockOrder` 是作者默认顺序（编辑器预览用它、也当回落）；存档上的 `panelOrder[面板 id]` 是玩家在这一局拖出来的顺序；**生效顺序 = `save.panelOrder?.[面板 id] ?? panel.blockOrder`**（游戏页与存档编辑器都用这一把尺；两样都没有 ⇒ 自然顺序）。顺序是**不透明块键**的扁平数组（所有层混在一张表里）：一段 = `<容器 code>:<记录身份>`，多层用 `/` 连（`1.1:%E6%99%A8%E9%A3%8E%E9%95%87/1.1.2:p1`）；记录身份 = 字典键值 / 数组隐藏 id 的编号（`id_7` ⇒ `7`，运行时 id 不进模型与卡）/ 结构体的容器 code，身份做 URI 编码 ⇒ 键文本撞不进分隔符。面板的**记录 / 分组节点**带 `orderKey`（本行路径）与 `parentKey`（同级归属，顶层 = 空串）；`renderPanelModel` 收尾时**逐层**按生效顺序排兄弟块行（不只顶层），**认不出的键保持自然顺序、排在认得的键之后**（记录没了 / 手改过 ⇒ 不迁移、不报错）；扁平容器（`columns` / `stacked`）与标量行**没有块键**，排序不挪它们的位置。`blockOrderOf(nodes)` 给编辑器当种子（当前模型按自然顺序的全部块键）；`reorderedBlockOrder` 做「一次拖拽之后要存下来的整份顺序」（现有顺序打底 + 补上模型里新出现的键，没挪动 ⇒ `undefined` 不写盘）。`copyPanel` 深拷 `blockOrder`、`remapPanels` **原样保留**（块键不是状态 code，映射不到也留着，渲染层忽略过期键）；形状校验：两层都缺省合法，出现就必须是**非空字符串数组** ⇒ 否则 `E_VALIDATION`（卡：`issue.panelBlockOrder`；存档：`error.field`）。**卡编辑器预览与游戏页都能拖**（§8.2 / §8.3）；存档编辑器预览也能拖，写的是这一份存档的 `panelOrder`。
- **面板三态与祖先键链**（`panelStateOf`）：`E` = 自己的 code 在 `items` 里；`C` = 不在、但**任一祖先元素**（不只数组 / 字典）在 `items` 里；**字典键链**（面板专用）：选中的元素在字典嵌套内部时，从顶层字典到直接父字典的**每一层键元素 `<D>.0` 都显示为 C**（由被选中的后代带出；容器本身仍 `N`；这些键 C 不写进 `items`）。点击矩阵与读写权限一致：`N` / `C` ⇒ `E`（只加自己，不拆祖先），`E` ⇒ 摘自己（还有祖先覆盖 ⇒ `C`，否则 `N`）；没有 `C → N`。有效渲染根（`effectivePanelRoots`）= `items` 里存在的显式 E 去掉被另一个 E 祖先覆盖的项，按 code 数字序。
- **状态树变化时面板重挂**（`remapPanels`，与 `reads` / `writable` / `refFields` 同一张映射表）：`Map<string, string | undefined>`，键 = 旧 code、值 = 新 code；`undefined` 或**键缺失** ⇒ 从 `items` 移除。换序 / 删元素 / 换类型都在**同一个 `updateCard`** 里算完 ⇒ 一次 `Ctrl+Z` 状态与面板一起回；面板本身不删（`items` 清空后显示「未选择显示内容」）。**筛选里的 `source` / `field` / `equals.code` 走同一张映射**（字面量 `value` 不动）；三段里任一段映射不到 ⇒ **整块 `filter` 摘掉**（与 items 清理同一口径，不让卡片因为一次状态重排变得存不下去）。重挂之后还要按**新卡**逐块复检（`panelFilterFits`：类型 / 来源 / 字段 / 目标都可能已经不成立）—— 不再成立就**同一次更新里**摘掉 `filter`，否则作者改一次类型就会留下一张存不下去的卡。左栏勾选变化让来源不再是「这个面板渲染经过的集合」时，同一次 `togglePanelItem` 里也把 `filter` 摘掉。
- **面板渲染模型**（`renderPanelModel`，纯数据、编辑器预览与游戏页共用）：标量 = `field` 一行；嵌套容器 / 有孩子的标量 = 每条记录一个 `record` 块；**扁平容器** = `columns`（宽态，每条记录一列；整行放不下时**换行成多行**，列内不折行）或 `stacked`（窄态，每条记录一块、块内可折行），由 `options.width` 与模型自带的 `recordWidth`（最宽的一条记录）决定：`width < recordWidth` ⇒ `stacked`，否则 `columns`（不传宽度 = `columns`；`minWidth` 仍是整行并排的估算值）；位于字典嵌套内的根按**祖先键链分组**（`group`，同一记录下的多个选中项合并进同一组）；**选中的叶子落在扁平容器里时仍渲染同一个扁平容器** —— 与选整个容器同形（每条记录一列 / 一块，只列选中的内容字段，字典键值仍是记录头；只选一个叶子也一样平，`minWidth` 按选中的字段算）；有嵌套孩子的容器不压平（`record` / `group` 照旧）；**只勾字典键 `<D>.0` 时键值就是记录头** —— 键根落在扁平容器里时仍落同一个扁平容器（每条记录一列 / 一块、0 个内容字段），落在有嵌套孩子的容器上时按祖先键链分组（见下面的键分组）；空数组 / 空字典 = `empty`。**一个孩子都没有的分组 / 记录整块剪掉**（递归）—— 嵌套来源被筛空时不留空标题，那一支收敛成外层的一个 `empty`（「无」）；**例外是显式勾出的字典键**（`<D>.0`）：键根落在非扁平容器上时，那一组只留键值分组头（组体可以为空），嵌套键逐层成组（`1.1.2.0` 地点名落在有孩子的 `1.1.2` 上 ⇒ 区域 → 地点两层分组头）。值一律是人话字符串：数字 `String`、时间 `formatTime`、引用给投影文字（字典源先键值、再投影字段，不出现裸 id / `[object Object]`）、缺值「—」；扁平容器里的**结构体单记录**带 `ownName`（元素名），渲染时在自身值前显示（`showNames` 控制；字典记录用 `keyName`，数组记录没有）；`showNames` 只决定渲染层显不显示名字（模型里 `name` 一直在），**字典键值照旧显示、数组一律不显示序号**（模型里不出现 `#n`）。模型是**纯**的：`blockOrder` 只影响兄弟块行的顺序（`orderKey` / `parentKey` 就在节点上），入参卡 / 面板 / 值树一个字不改。
- **空值文案（7.5 定稿）**：空数组 / 空字典 ⇒ **「无」**（不再是「（空）」）；筛选后 0 条命中 ⇒ 同一个 `empty` 节点，也是 **「无」**；缺值 / 悬空引用 ⇒ `—`；一个有效根都没有 ⇒ 「未选择显示内容」（`model.empty === true`，与「无」是两回事）。**只勾字典的键**（`<D>.0`）⇒ 与选容器同形：键根落在扁平容器里时渲染同一个扁平容器，每条记录只有记录头、0 个内容字段（`showNames=false` 只显示键值）；落在有嵌套孩子的容器上时显示键值分组头（组体可空）。**键值不单独成一行** —— 它就是记录头 / 分组的头。
- **面板取等筛选**（7.5 契约 §8；`PanelFilter` 住在 `core/types.ts`，规则住在 `core/panel-filter.ts`）：一块面板最多一个 `filter`，**缺省 = 不过滤**（旧卡不迁移）。它只作用于 `source` 这个集合的**条目**：渲染前逐条求值（`matchesPanelFilter`），同面板别的根不受影响；不写状态、不进存档、不改 `items`，编辑器预览与游戏页共用同一份（卡编辑器用初始值树、存档编辑器 / 游戏页用 `save.tree`）。
  - **来源**：该面板**渲染时经过**的数组 / 字典 —— 选中的集合根本身，或选中项所在的祖先集合（样例 `panel-3` 选的是 `3.0…3.5` 这些字段，`source` 仍是字典 `3`）。完全不相干的集合 ⇒ `E_VALIDATION`。
  - **左侧字段**：`source` 条目的**直接叶子** —— `text` / `integer` / `enum` / 无孩子的 `ref`、字典键 `<D>.0`；**`time` 与一切容器（数组 / 字典 / 结构体）不参与**，也不穿透到更深层的字段。
  - **右侧 `equals`**：`state` 必须是**单值状态元素**（顶层叶子标量 / 无孩子的顶层引用 / 单值结构体里的直接标量字段；集合内的字段是多值，不算），`literal` 只允许 `text` / `integer` / `enum` 且与左侧同类型（`enum` 比原始值、`integer` 比数字、`text` 比字符串）。左右类型必须兼容；`ref` 只能与**同一 `refSource`** 的 `ref` 比，比较的是**解析后的目标身份**（`scope` + `id`），不是投影文字。
  - **求值不抛**：字段缺值 / 目标缺值 / 悬空引用 / 形状不对 / 类型不匹配 ⇒ 该条目不命中；0 命中 ⇒ 面板仍是「无」，不弹错误、不阻止保存。
  - **不成立就摘掉**：勾选变化（`togglePanelItem`）与状态重挂（`remapForState`）之后都按新卡复检一次（`panelFilterFits`），不再成立就同一次更新里删掉整个 `filter` —— 界面上不会留下「存不下去的筛选」，也不会出现「状态值下拉显示一个不在选项里的值」。
  - **校验**（`panelIssues` / `validateCard`，与阶段 7 同一份清单）：`filter` 必须是对象、`source` / `field` 是字符串、`equals.kind` 只能是 `state` / `literal`；形状 / 来源 / 字段 / 目标 / 类型任何一格不成立 ⇒ `E_VALIDATION`（`filter: null` 也是坏形状，与 `panels: null` 同一条尺）。
- **新增工作流节点**（阶段 6）：只能加**普通节点**（时间 / 输出各恰好一个，由硬约束守），id 取链上未用的最小编号 `node-1`…（新建卡用 `time` / `output` 这两个名字，手写卡的节点 id 只要非空且唯一即可，硬校验不强制这两个名字），默认字段逐字 `{ id:'node-N', type:'normal', name:'新节点', reads:[], writable:[], readsUpstream:[], historyTurns:0, retryCount:0, prompt:'' }`，插在输出节点前一个位置。节点 id 是 `readsUpstream` 的身份：重命名节点不改 id，删节点时该 id 从每个节点的 `readsUpstream` 里清掉。没有类型下拉（`time` / `normal` / `output` 创建后不能互转）。
- **不做旧卡兼容 / 迁移**：没有 `normalizeCard`；`type:'string'`、`{day,hour}` 时间、缺 `opening`、带 `proof`、`readsUpstream` 是布尔的老卡，`validateCard` 直接报中文 `E_VALIDATION`（链规矩坏了是 `E_CHAIN`），不补字段。**唯一的例外是 `pre-inject`**：那一块不是旧形状，而是 2026-12-08 新增的默认块 —— 缺它不算坏卡，`migrateCard` 在内存里补一块空正文，并按 `preInjectMigrated` 做**一次**默认开升级（见上一条与 §8.1）。
- `readsUpstream` 是节点 id 数组，只能引用链上排在它前面的节点（自己与下游 ⇒ `E_CHAIN`）；空数组 = 不读上游。
- `historyTurns`：最近 N 条叙事 + 最近 N 条行动（含本回合）；本回合输入恒为历史块最后一个 `<第{save.turn + 1}轮·玩家输入>` 块（详见 §5）。
- `retryCount`：**第一次之外的额外尝试次数**，`0..10` 的整数，缺省 `0`（旧卡没有这一格 = 0，不迁移、不回写；新建卡显式写 `0`）。越界 / 小数 / 字符串 ⇒ `E_CHAIN`（§6.1）。`output` 节点上合法但无意义 —— 它没有工具可失败（§4.6）。

### 2.2 Save

```js
{
  schemaVersion: 1, id: 's-<string>', cardId: string,
  cardSnapshot: Card,                    // 新建时整张卡深拷贝，此后不随卡改动
  nodeModels?: { [nodeId]: presetId },   // 这一份存档自己的映射；缺省 = 回落卡级
  name: string, turn: number,            // 已完成回合数；新建为 0
  tree: { [path]: string | number | TimeValue | ArrayValue },  // TimeValue 的格子跟着卡的 timeMode 走（§2.6）；数组值是 item 列表
  events: Event[], updatedAt: string,     // ISO 时间戳
  snapshots?: TurnSnapshot[],             // 回退用的行动前快照（可选；最多 50 条）
  panelOrder?: { [panelId]: string[] }    // 玩家在这一局拖出来的块行顺序（可选；缺省 = 卡的 blockOrder）
}
```

- `TurnSnapshot = { turn: number, tree: Tree, eventCount: number }`：`turn` 是**即将执行**的轮次（1 基）、`tree` 是行动前的状态树（深拷贝）、`eventCount` 是行动前的 `events.length`。**每个成功回合追加一条**（内容是行动开始前），**最多保留最近 50 条**（超出丢最旧）；第 1 轮的快照 = 开场后、第一次行动前的树。**旧存档没有这一格 = 空**（不能回退到未记录的轮次）。回退 / 编辑中间行动的还原步骤见 §8.3。

- `tree` 是**扁平完整 code 的值表**，新建时由 `initialTreeOf(cardSnapshot)` 展开：每个根元素的初始值摊平（键就是完整 code），时间根的值按 `timeMode` 收格后深拷贝。其余是字符串或整数。
- **`panelOrder`（2026-12-04）**：玩家在游戏页拖出的块行顺序，键 = 面板 id、值 = 块键数组（与卡上 `blockOrder` 同一套键，见 §2.1）。它是**这一局自己的显示顺序**：不写卡、不改 `cardSnapshot`、不进 `tree` / `events`、不动回合数；旧存档没有这一格 ⇒ 回落卡的 `blockOrder`，再没有 ⇒ 自然顺序。`validateSave` 判形状（缺省合法；出现就必须是「非空字符串数组」的对象，否则 `E_VALIDATION`），**不判面板 id 在不在现卡上** —— 卡改过留下的过期面板不会把存档判坏，渲染层看不到那块面板就不显示。
- `validateSave(save, card)` 要求 `tree` **覆盖全部值路径**（`pathsOf`）且**没有多余键**：**有孩子的标量**的自身 code（`2`，此时自身值住 `2.0`）与「拿父 code 顶替 `<code>.0`」都被拒；`tree['0']` 的格子按 `card.state[0].timeMode` 判（没给 `card` 时三种形状都收），旧六格 / `{day,hour}` ⇒ `E_VALIDATION`。
- `Event = { type, text, detail?, at }`，`type` 允许 `'action' | 'narration' | 'node' | 'request' | 'tool' | 'write' | 'toolResult' | 'error' | 'trace' | 'turnStats'`；`chunk` 不是持久事件（只走 `onEvent`）。
- `trace` 每节点一条、按链顺序：`detail = { nodeId, nodeName, nodeType, presetId, prompt, thinking, toolCalls: [{ name, args, result?, before?, after? }], output, usage: { inputTokens, outputTokens, totalTokens } | null, durationMs, tps: number | null, turn }`，`text = node.name`。`before` / `after` 是**被寻址那一格**的前后快照（`advance_time` = 格式化时间串；`write_state` = 目标值，字段引用取整个容器列表，按条写取**目标容器自己的列表**——嵌套容器是 `parent_ids` 下钻后的那一层，不是 `tree[path]`），只进运行时 trace、不进卡 schema；旧存档没有这两格。
- `turnStats` 每回合一条、回合末尾：`detail = { turn, totalMs, usage, tps }`，`text = 'turn <n>'`；`usage` 是各节点之和，`tps` 量不出为 `null`。
- `failedTurn? = { action, at, error: { code, message, nextStep? }, events: SaveEvent[], text }` 是**失败回合的调试槽**（可选）：只在 `PlayPage.send` 失败时写；`turn` / `tree` / `events` 一个字不动，`events` 是失败那次收到的 `trace` / `turnStats`，`text` 是已收到的半截正文。**不并进 `save.events`**、不占回合；`validateSave` 判它的形状（`action` / `at` / `error.code` / `error.message` / `text` 字符串，`error.nextStep` 可选字符串，`events` 是事件数组）。
- 引擎**一律读 `save.cardSnapshot`**，不读 `tg2.cards`；改卡只影响之后新建的存档。
- 新建存档把卡级 `tg2.nodeModels[cardId]` 整片拷进 `save.nodeModels`；播放优先用它，没有这一格才回落卡级映射（旧存档不迁移）；存档编辑器改它，卡映射不动。

### 2.3 Preset

```js
{ id, name, provider: 'openai-compatible' | 'mock', baseUrl, model, apiKey, reasoning, streaming?, mockChunkDelayMs? } // mockChunkDelayMs 仅 mock，缺省 0
```

- `baseUrl` 只写根（如 `https://api.deepseek.com/v1`）；请求发 `${baseUrl}/chat/completions`，末尾斜杠归一化。
- `reasoning ∈ 'off' | 'low' | 'medium' | 'high'`；Key 不写日志、不外发、不进卡。
- `streaming`（2026-12-08）：**这一条预设自己的流式开关**。显式 `true` / `false` ⇒ 解析到它的节点只看它（`output` 是否回调 `chunk`、请求体 `stream` 是什么都跟着走）；**缺这一格 = 旧预设** ⇒ 回退 `runTurn({ streaming })`（旧全局 `Settings.streaming` 那条路），不迁移、不补写。新装默认两条与设置页新建的预设都显式 `false`。

### 2.4 Settings

```js
{ schemaVersion: 1, theme: 'light' | 'dark', editorColumns: { left: number, right: number },
  playerColumns?: { left: number, right: number }, streaming?: boolean, sampleSeeded?: boolean }
// editorColumns / playerColumns 单位 px（中栏 / 中间栏 = 余量）；sampleSeeded 是示例卡已种过的一次性标记
```

默认 `{ schemaVersion: 1, theme: 'light', editorColumns: { left: 280, right: 320 }, streaming: false }`；`playerColumns` 在玩家第一次拖游戏页分隔条时写入，缺省 = 左 300 / 右 300（`DEFAULT_PLAYER_COLUMNS`，不在 `DEFAULT_SETTINGS` 里 —— 旧设置读回来不多出这一格）。**`streaming` 是旧全局流式设置**：设置页**没有**它的入口（流式按 `Preset.streaming` 逐条决定，§2.3）；存储形状不变、缺省 `false`（旧设置读回来也按 false），只在预设缺 `streaming` 这一格时作回退。设置页那一行复选框显示的是**生效值**（`preset.streaming ?? Settings.streaming ?? false`）：旧预设没写这一格时按回退值显示，点一下写的是该预设自己的显式布尔。

### 2.5 NodeModels（本机映射，不是卡的一部分）

```js
// localStorage key: tg2.nodeModels
{ [cardId]: { [nodeId]: presetId } }
```

- 缺省：卡没有映射 / 映射没有节点 ⇒ 该节点用 `tg2.presets[0].id`。
- 落地：打开卡编辑器时，若这张卡还没有映射，写一条「每个节点 → `tg2.presets[0].id`」；一个预设都没有时**不写**（运行时 `E_VALIDATION`）。
- 编辑器 `[data-node-preset]` 改的是映射（写 `tg2.nodeModels`），不动卡。
- 删卡**不删** `tg2.nodeModels[cardId]`。
- 映射指向已删除的预设 ⇒ 运行时 `E_VALIDATION`，不静默退回第一个。

### 2.6 时间与节日（`src/core/timevalue.ts` · `src/core/holidays.ts` · `src/core/lunar-table.ts`）

时间是**带模式的公历值**：三种模式各自的格子、各自能推进的单位、各自的显示。**没有秒**。

| 模式          | 值（`tree['0']`）              | 可推进单位                                | 显示                        |
| ------------- | ------------------------------ | ----------------------------------------- | --------------------------- |
| `year-minute` | `{year,month,day,hour,minute}` | year · month · week · day · hour · minute | `2024-02-10 08:30（周六）`  |
| `year-date`   | `{year,month,day}`             | year · month · week · day                 | `2024-02-10（周六）`        |
| `days-minute` | `{day,hour,minute}`            | day · hour · minute                       | `第 5 天 08:30`（没有星期） |

- **年份**：`-551 … -1` 与 `1 … 9999`（`YEAR_MIN` / `YEAR_MAX`），**没有公元 0 年**；显示成 `YYYY`（补到 4 位）或 `公元前{N}`（不补零）。换算一律先换**天文年**（`astro = year < 0 ? year + 1 : year`）：闰年 / 当月天数 / 星期几都按天文年算，所以公元前 1 年是闰年（`-1-02-29` 合法）。公历用 Hinnant 的 civil-from-days 那一对公式（纯算术，**不接第三方历法库**）。
- `days-minute` 的 `day` 是**正整数天数计数**（安全整数、`>= 1`），没有年月；时分满 24 / 60 进一天。
- `isTimeValue(value, mode?)`：给了 `mode` ⇒ 键集合必须**恰好**是那个模式的 5 / 3 / 3 格（多一格少一格都不认）；省略 ⇒ 三种形状任一（存档没有卡可比时用）。
- 卡里时间元素的 `initial` **必须恰好是这个模式的格子**（`year-minute` 5 格 / `year-date` 3 格 / `days-minute` 3 格）：多一格（例如 `year-date` 里带着钟点）⇒ `E_VALIDATION`（`issue.timeValue`）。`initialTreeOf` 把它深拷贝进 `tree['0']`，不收格、不改写。
- `advanceTime(value, amount, unit, { mode })`：`amount` 正整数、`unit` 必须在 `unitsOfMode(mode)` 里（第四参只有 `mode`；传了旧字段也当没传）；年 / 月按公历进位、目标月没有那一天就夹到月末（`2024-01-31 +1 月 = 2024-02-29`）、`week` = 7 × amount 天；跨「没有 0 年」按天文年（公元前 1 年 +1 年 = 公元 1 年）；越界 ⇒ `E_VALIDATION`。
- **节日是派生只读列表**，由「时间值 + 三个勾选」当场算出来（`holidaysOf(value, mode, holidays)`），**不写进 `state[]` / `tree` / 事件**：

| 组                       | 条目                                                                                         |
| ------------------------ | -------------------------------------------------------------------------------------------- |
| `international` 现代国际 | 元旦 1/1 · 情人节 2/14 · 妇女节 3/8 · 劳动节 5/1 · 儿童节 6/1 · 万圣节 10/31 · 圣诞节 12/25  |
| `china` 现代中国         | 元旦 1/1 · 劳动节 5/1 · 国庆节 10/1（**没有**任何农历派生节日）                              |
| `traditional` 中国传统   | 春节 · 元宵 · 龙抬头 · 端午 · 七夕 · 中元 · 中秋 · 重阳 · 腊八 · 小年 · 除夕（腊月最后一天） |

- 顺序 = 组顺序 × 组内定义顺序，**按名字去重、保留第一次出现**（元旦 / 劳动节同时住在两组里）；`days-minute` 模式与 `holidays` 缺失 ⇒ `[]`。没有清明（节气不是农历节日）。
- 传统节日只用一张**有界的农历年历表**（`LUNAR_INFO`，201 项 = 1900–2100，低 4 位闰月、bit4..15 月大小、bit16 闰月大小）：换算方向是**公历 → 农历 → 查节日表**，所以腊八 / 小年 / 除夕落在次年 1 月时照样算对；**闰月不算节日**。年份不在 `1900–2100`（或早于表内第一天 `1900-01-31`）⇒ 这一组一条都不产出，**不报错**；勾选**永远可点**（不置灰）。

## 3. 存储层（`src/core/storage.ts`）

```js
export const STORAGE_KEYS = { cards: 'tg2.cards', saves: 'tg2.saves', presets: 'tg2.presets', settings: 'tg2.settings', nodeModels: 'tg2.nodeModels' }
export const DEFAULT_SETTINGS = { schemaVersion: 1, theme: 'light', editorColumns: { left: 280, right: 320 } }
// backend 由调用方注入；saveStore 给了就只把「存档」改走它（浏览器里是 IndexedDB）
export function createStorage(backend, saveStore?) -> Storage

// 存档后端（一份存档一条记录；raw 是那条存档的 JSON 值）
SaveStore = {
  loadAll(): Promise<{ key, order, raw }[]>          // 按 order 升序读回全部
  write(changed: { key, order, raw }[], removedKeys: string[]): Promise<void>
}
```

`backend` 只需实现 `getItem(key) / setItem(key, value) / removeItem(key)`。

| 方法                                        | 语义                                                                                                                                                        |
| ------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `init()`                                    | `Promise<void>`。有 `saveStore` 时打开它（库空则导入 `tg2.saves`，见 §3.2）；没有时什么都不做                                                               |
| `loadCards()`                               | 无键 ⇒ `[]`；否则逐张 `validateCard`；不合法 ⇒ `E_VALIDATION`                                                                                               |
| `loadCardEntries()`                         | 按盘上顺序逐条（`raw` 是解析值）⇒ `{ raw, card }` / `{ raw, error }`；一条坏的只影响它自己                                                                  |
| `loadCardById(id)`                          | 按严格相等的字符串 id 找那一条并只校验它；找不到 / 不合法 ⇒ 中文 `E_VALIDATION`                                                                             |
| `saveCards(cards)`                          | 整表写入（JSON 字符串），无返回值                                                                                                                           |
| `saveCardsLoose(entries)`                   | 原样写 `entries`（不校验 / 不归一化 / 不丢项）；坏项 **JSON 值**不变（不承诺字节逐字相同）                                                                  |
| `loadSaves()` / `saveSaves(saves)`          | 同卡（`validateSave`）；`saveSaves` 有 `saveStore` 时返回 Promise、没有时同步写 `tg2.saves` 返回 void                                                       |
| `loadSaveEntries()`                         | 按盘上顺序逐条（`raw` 是解析值；有 `saveStore` 时是库里那份原值、引用不变）；`validateSave` 只校验存档自身那一半 + 快照必须有字符串 name + 快照本身是合法卡 |
| `loadSaveById(id)`                          | 按严格相等的字符串 id 找那一条并只校验存档自身那一半；目标坏 / 不存在 ⇒ 中文 `E_VALIDATION`                                                                 |
| `saveSavesLoose(entries)`                   | 同宽松写（有 `saveStore` 时只写变化的记录 + 删掉的键），返回值同 `saveSaves`                                                                                |
| `loadPresets()` / `savePresets(presets)`    | 无键 ⇒ `[]`；不校验任何字段                                                                                                                                 |
| `loadSettings()` / `saveSettings(settings)` | 无键 ⇒ `DEFAULT_SETTINGS`；有键按默认值深合并（缺字段补默认，未知字段保留）；不是对象 ⇒ 报错                                                                |
| `loadNodeModels()` / `saveNodeModels(map)`  | 无键 ⇒ `{}`；有键必须是「对象套对象套字符串」，否则 `E_VALIDATION`（不静默当空）                                                                            |

1. **五个键之外一个字节都不许写**，尤其不写 `tg.*`（旧站）；判据 `v2/tests/storage.test.js`。
2. **存储层不种数据**：任何 `load*()` 都不在空后端写默认卡 / 存档 / 映射。
3. **坏 JSON / 坏 schemaVersion / 顶层不是数组 ⇒ 抛 `E_VALIDATION`**，不许静默当空列表；读失败不改盘。
4. `saveCards([])` 之后 `loadCards()` 必须是 `[]`（删空后机制照常）。
5. **不放松整表读**：`loadCards()` / `loadSaves()` 仍整表逐条校验、坏一条就抛；逐条读与宽松写是另外入口；逐条读只把 `AppError` 收成「这一条坏了」，其它异常原样抛。
6. **存档可以换后端**：给了 `saveStore` ⇒ 存档只走它（**一个字节都不写 `tg2.saves`**；唯一的删除是 `init()` 判定旧键可安全删除 —— 迁移成功，或已证明是所有 id 都在库里、且不比库里新的安全副本）；没给 ⇒ 照旧整表写 localStorage。有后端时 `saveSaves` / `saveSavesLoose` 返回 Promise，**页面每个调用点都要 await**（写失败整回合失败）。
7. **同步读只认缓存**：`init()` 之后 `loadSaves` / `loadSaveEntries` / `loadSaveById` 从内存缓存读，页面读法不变；缓存没打开完就挂 App 会先画出空列表，所以 `main.ts` 先 `await storage.init()` 再 mount。

### 3.1 内置示例卡（`晨风镇`）—— 资产，不是玩家数据

- 卡片本体住在 `v2/src/data/sample-card.json`（**资产**，随构建发布）；代码里不写死它的内容，只有 `main.ts` 引入它。
- 资产形状 = 阶段 2.1 的 v5 样例 + 阶段 3 的背包 + 阶段 4 的引用：时间（`0`，推进单位由 `timeMode` 决定）+ `1 世界`（`text` + 空自身值 + 子节点；`1.1 区域` 下拉自身值 + `1.1.1 地点` 文字；`1.2 天气` 下拉；`1.3 氛围` 文字；**`1.4 状态` 数组**：`1.4.1 名称` + `1.4.2 描述`，初始值三项 `微醺` / `潮湿` / `受伤`）+ `2 玩家`（`text` + 空自身值 + 子节点；`2.1 名字` / `2.2 体力` 0..100 步幅 1..10 / `2.3 状态` 下拉（与 `1.4` **同名不同码**）/ **`2.4 背包` 数组**：`2.4.1 物品` 文字 + `2.4.2 数量` 整数 0..999，初始值 `initial['2.4'] = [{'2.4.1':'短剑','2.4.2':1},{'2.4.1':'斗篷','2.4.2':1},{'2.4.1':'银币','2.4.2':3}]` / **`2.6 当前状态` 数组**：`2.6.1 来源`（ref → `1.4`，投影 `1.4.1` + `1.4.2`，恰好一个目标）+ `2.6.2 严重程度` 下拉）。`2.5` 整格删掉（编号断号是合法的，见 §2.1「兄弟编号允许断号」）。人物与线索不在 2.1 里。
- 种下去的是克隆 + 运行时不透明 id：克隆后 `id = c-<uuid>`（与首页新建卡同一套生成器）；资产 id 不进 URL / 存档；存档 `cardSnapshot.id` 用运行时 id。
- 首次打开：`main.ts` 看 `tg2.settings.sampleSeeded`；不是 `true` ⇒ 若 `tg2.cards` 为空就写入示例卡，并把标记置 `true`（卡表非空也置 `true`、不种；一次性，不新增第六个键）。
- 删了不复种：玩家删掉示例卡后再打开，列表就是空的（标记已落盘；删卡不动标记）。
- 同一份资产也是首页「恢复内置样例」`[data-restore-sample]` 的来源（§8.1）：克隆 + 新运行时 id，不覆盖玩家已有卡。
- 设置读不出来 / 卡表读不出来 / 资产本身不合法 ⇒ 不种、不写标记，启动照常。
- 判据 `v2/e2e/sample.spec.js`；其它所有 e2e 由 `boot()` 默认写标记 ⇒ 看到的是「没有示例卡」的世界。

### 3.2 存档后端（`SaveStore` / IndexedDB）

- 浏览器实现 `createIndexedDbSaveStore()`（`src/indexeddb-store.ts`）：数据库 `tavern-game`、object store `saves`（`keyPath: 'key'`、index `order`）。**一份存档一条记录**，一回合只写这一份 —— 不再整份数组重写，localStorage 的约 5M 字符配额不再是存档上限。
- `main.ts` 有 IndexedDB 就注入它、没有就退回 localStorage（单测 / 老环境）；**`await storage.init()` 之后才 mount App**。`init()` 失败 ⇒ 挂带中文错误的页面（`bootError`），不种卡、不铺预设、不动任何旧数据。
- **迁移**（`init()` 里一次）：
  · 库空 + `tg2.saves` 是数组 ⇒ 逐条导入（`order` = 数组下标，顺序不变）⇒ **写成功之后**才删 `tg2.saves`；
  · 库空 + 导入写失败 / `tg2.saves` 坏 JSON / 顶层不是数组 ⇒ 旧键**一个字节都不删**，`init()` 抛中文 `AppError`；
  · 库非空 ⇒ 以库为准（按 `order` 读回）。旧键只有**证明是安全过期副本**时才删：它是数组、每条都有字符串 id、每个 id 库里都有，而且本地那份的 `updatedAt` **不比库里的新**（相同或更旧）；坏 JSON / 非数组 / 缺 id / 库外 id / 缺或解析不了 `updatedAt` / 本地更新 / 库里有同 id 的多份 ⇒ 一律**逐字保留**（另一个标签页可能刚写回一条库里的存档，删了就丢数据），启动照常；
  · 库与旧键都空 / 旧键是空数组 ⇒ 正常读空，旧键不出现。
- **写只写变化的记录**：按 `raw` **对象引用**认「没变」（页面都是不可变更新，原样传回的那一条不写）；引用不同再按存档 `id` 认同一条记录（改名 / 换回合只写这一条）。新条目进 `changed`、列表里没了的键进 `removedKeys`；`order` 变了也要写（否则刷新后顺序回退）。没有变化就不发 `write()`。
- **缓存里一条记录存两样**：`raw` = 页面最后交来的那份引用（按引用认「没变」），`plain` = 它过完 JSON 的值（迁移 / 校验 / 写后端只用这份）。理由：页面交来的是 Vue 响应式代理，而 `migrateSave` 的 `structuredClone` 与 IndexedDB 的结构克隆都不认代理；没变的记录 `plain` 原样复用，不重复克隆。`loadSaveEntries()` 交回的 `raw` 仍是页面那份引用（原样传回 ⇒ 不写）。
- **坏项宽松写回照旧**：没有合法 id 的坏项用 `k-<n>` 当键，JSON 值原样进库，不修、不迁移、不丢项。
- **错误**：后端读写失败一律抛中文 `AppError`（码 `E_VALIDATION`，见 §6）：写配额（`QuotaExceededError`）⇒「本地存档空间不足」；其它写失败 ⇒「存档写入失败」；读失败 ⇒「存档读取失败」。不落到 `E_UNKNOWN` 的泛文案。
- 判据 `v2/tests/save-store.test.js`（21 条：迁移 / 安全副本判定含 `updatedAt` / 只写变化 / 100 回合 / 写失败）+ `v2/tests/storage.test.js`（localStorage 那条路与五个键）；真 IndexedDB 不进单测（注入 fake store）。浏览器侧由 `v2/e2e/**` 覆盖：`boot()` 仍把存档种进 `tg2.saves`，首次加载的迁移把它导入 IndexedDB；spec 用 `support/app.js` 的 `readSaves` / `writeSaves` 直接读写 IndexedDB（`readStorage` / `readRaw` 对存档键也走它）。

## 4. 引擎（`src/core/engine.ts`）

### 4.1 公共 API

```js
export async function runTurn({ card, save, presets, nodePresets, action, streaming, onEvent, signal }) -> { save, events }
export function resolveNodePreset({ presets, nodePresets, nodeId }) -> Preset
export function applyWrite({ card, node, tree, path, value, id, delete, op, parent_ids }) -> Tree
export { advanceTime }   // 语义见 src/core/timevalue.ts：advanceTime(value, amount, unit, { mode })
// src/core/statetree.ts（状态树：形状 / 派生 / 同步 / 校验；时间那半原样转出）:
export const YEAR_MIN, YEAR_MAX, TIME_MODES, TIME_UNITS
export function codeDepth(code) -> number
export function childrenOf(state, code) -> StateElement[]
export function isInsideArray(state, code) -> boolean   // 字段定义（数组的子孙）⇒ true
export function pathsOf(state, ref) -> string[]   // ref = 元素 code（自身值 + 子树；数组只有它自己）或 `<code>.0`（只有自身值）；认不出 / 字段 ⇒ []
export function elementOfPath(state, path) -> StateElement | undefined
export function arrayValueFits(state, code, value) -> boolean   // 数组值：同构 item 列表（§2.1）；[] 合法
export function arrayItemOf(state, code) -> ItemObject          // 新 item 的默认值（编辑器加一项 / 加字段共用）
export function isFieldRef(state, ref) -> boolean               // 数组字段引用（`2.4.1` 这类权限引用，不是值路径）
export function refElementOf(state, ref) -> StateElement | undefined   // 值路径元素 / `.0` 的基元素 / 数组字段定义
export function refPathsOf(state, ref) -> string[]              // 字段 ⇒ [ref]；别的走 pathsOf
export function refCoveredBy(state, list, ref) -> boolean       // list 里有没有引用覆盖 ref（自己，或 array / dictionary 祖先）
export function arrayDiscardedCount(card, code) -> number       // 数组 → 对象前提示用：会丢几个 item
export function valueFits(state, element, value) -> boolean     // 标量 / 时间 / 数组共用的值形状判据
export function unitsOfMode(mode) -> TimeUnit[]
export function integerRangeOf(element) -> { min, max, stepMin, stepMax }   // 数字的生效格子；校验与编辑器 `min~max` 小字共用
// src/core/tool-definitions.ts:
export function toolDefinitionsOf(mode) -> { [name]: { description, inputSchema } }   // advance_time.unit 枚举 = unitsOfMode(mode)
export function advanceTimeSchemaOf(mode) -> JSONSchema7
export function cellsOfMode(mode) -> (keyof YearMinuteValue)[]
export function defaultTimeOf(mode) -> TimeValue
export function isTimeValue(value, mode?) -> boolean
export function formatTime(value, mode) -> string
export function advanceTime(value, amount, unit, { mode }) -> TimeValue
export function initialTreeOf(card) -> Tree
export function addChild(card, code) -> Card
export function removeNode(card, code) -> Card
export function setElementType(card, code, type) -> Card
export function setInitial(card, path, value) -> Card
export function setTimeMode(card, mode) -> Card
export function cardIssues(card, { initial? }) -> CardIssue[]
export function saveTreeIssues(card, tree) -> CardIssue[]
export function refChangeIssues(prevCard, nextCard, save) -> CardIssue[]   // 存档模式的 ref 定义自由度（§4 补充契约 §4）
export function refValueOf(state, element, value, tree) -> unknown   // 引用投影：一个对象（嵌套源按 `scope` 逐层解析）
// src/core/reorder.ts（编辑器拖拽换序，§8.2）:
export function reorderState(card, sourceCode, targetCode, placement) -> Card   // placement = 'before' | 'after'；被拒 ⇒ E_VALIDATION、零写入
export function reorderPrompt(card, sourceId, targetId, placement) -> Card
export function canReorderState(card, sourceCode, targetCode, placement) -> boolean   // 合法性预判（UI 的 dragover / dropEffect 用），规则与 reorderState 同一份
export function canReorderPrompt(card, sourceId, targetId, placement) -> boolean
// src/core/holidays.ts:
export function holidaysOf(value, mode, holidays) -> string[]
// src/core/schema.ts:
export function toolsForNode(card, node) -> string[]
export { elementOfPath }   // 转出 `statetree` 那一份（老的调用方从这里取）
```

- `runTurn` **不修改入参**（`save` / `card` / `presets` / `nodePresets` 只读），返回**新的** `save`；失败一律 `throw AppError`，不返回 `{ error }` 混合形状。
- 每节点最多 `1 + retryCount` 次模型尝试（默认 1 次，不做多步工具循环）：一次尝试里的工具调用要么全生效、要么全丢弃，失败按 §4.6 重试。
- 节点模型解析（`resolveNodePreset`）：`nodePresets?.[nodeId]` 有值 ⇒ 在 `presets` 里按 id 找；没有 ⇒ 用 `presets[0]`；找不到（池子空 / 映射指向已删预设）⇒ `E_VALIDATION`（消息指向设置页，不静默退回）；卡里残留的 `presetId` 一律忽略。
- 调试读数只有 `trace` / `turnStats` 事件，没有独立 debug 载荷；两者都进 `save.events`，同时经 `onEvent` 实时发出，因此重开旧存档也能回看历史每一步。

### 4.2 一回合的执行

`runTurn` 顺序做四件事，**任何一步失败都中止本回合、存档保持调用前的样子**：

1. `validateCard(card)` → `validateSave(save, card)`；`card` 与 `save.cardSnapshot` 必须**同 id**；`signal` 已中止 ⇒ `E_ABORTED`。
2. 追加一条 `action` 事件（`text = action`）。
3. 按 `chain` 顺序逐节点执行：`node` 事件（`text = node.name`，`detail = { id, type }`）→ 解析预设 → `buildPrompt`（用**此刻**的 tree）→ 按 `retryCount` 做模型尝试与工具执行（§4.6）→ `trace` 事件；`output` 节点再追加 `narration`。
4. 收尾：追加 `turnStats`、`turn += 1`、刷新 `updatedAt`；提交前再跑一次 `validateSave(nextSave, card)`，通过后返回 `{ save, events }`；`save.events` = 旧 + 新，`events` = **只有本回合新事件**（同一批对象）。

### 4.3 工具与写入（`writable` 是唯一的权限来源）

- **节点类型不决定能写什么**：`time` / `normal` 的 `writable` 里都可以有时间元素 `'0'` 与普通元素（也可以写 `<code>.0`，只拿自身值的写权限）；工具由**每个引用覆盖到的值路径**（`pathsOf`）派生：覆盖到时间 ⇒ `advance_time`，覆盖到任何非时间 / 非结构体的值 ⇒ `write_state`，两样都覆盖 ⇒ 两个工具。
- 唯一例外是 `output`：它只产故事，`writable` 必须是空的（卡校验 `E_CHAIN`），`toolsForNode` 给它 `[]`。
- `advance_time({ amount, unit })`：`amount` 是**正整数**，`unit` 必须在**当前时间模式**的单位表（`unitsOfMode(mode)`）里，否则 `E_VALIDATION`；按公历推进（年 / 月月底夹取、`week` = 7 × amount 天、越过 `-551..9999` 年或天数越界 ⇒ `E_VALIDATION`），写回该时间元素自己的值路径；工具结果用 `formatTime(next, mode)`。**provider 声明的 `unit` 枚举按模式收窄**（`toolDefinitionsOf(mode)` / `advanceTimeSchemaOf(mode)`，来源就是 `unitsOfMode`）：year-date 的模型看不到 `hour` / `minute`，days-minute 看不到 `year` / `month` / `week`；静态 `TOOL_DEFINITIONS` 保留六个单位的全集给没有卡可比的调用方，执行器照旧再判一次模式。
- `write_state({ path, value?, id?, delete?, op?, parent_ids? })` 只能写 `node.writable` 授权的路径（完整 code；有孩子的节点自身值是 `<code>.0`，数组容器是它自己的 code，数组字段是一列；**字段写可由该字段的引用或它的数组容器引用授权**）：值按元素类型收：`text` 字符串、`integer` 安全整数 + 上下限 + 单次步幅、`enum` 白名单、`array` 一份合法 item 列表、`ref` 值（顶层源 = 一个 id 字符串；嵌套源 = `{ scope, id }`，见 §2.1）；写时间 ⇒ `E_CHAIN`（提示改用 `advance_time`）。模型可能把整数写成 JSON 字符串（schema 的 `value` 收 `string | integer | array | object`）⇒ `integer` 收到**数字字符串**时先收成数字（`"85"` ⇒ `85`，落进 `tree` 的是数字），再做上下限 / 单次步幅；非数字串（`"abc"` / 空串）照旧 `E_VALIDATION`。`writable` 写的是 `<code>.0` 时，只有那一格可写，孩子不在权限里。**`op` 省略 = `set`**（整表 / 整列替换，即整条历史行为）；`op: 'add' | 'update' | 'delete'` 是按条写（见下两条），`parent_ids` 给嵌套容器的祖先 id（外层在前，顶层给 `[]` 或省略）。`op` 不在那四档里 ⇒ `E_VALIDATION`（**不静默当 `set`**）；`op` 与载荷自相矛盾（`set` 带 `id` / `delete` / 非空 `parent_ids`、`add` 带 `id` 或 `delete`、`update` / `delete` 缺 `id`、`delete` 带 `value`、`update` 缺 `value`）⇒ 一律 `E_VALIDATION`，不猜意图。
- `applyWrite`：时间 ⇒ `E_CHAIN`；不在覆盖范围（越权 / 路径不存在 / 父 code 本身 / 结构体自身 code / 没授权的字段 / `2.4.0`）⇒ `E_CHAIN`；结构体没有自身值 ⇒ `E_VALIDATION`；值类型或范围不符 ⇒ `E_VALIDATION`；合法返回**新** tree（入参 tree 一个字都不改）。**先判权限（`E_CHAIN`）再判值（`E_VALIDATION`）**。
- **数组整表替换**（`op` 省略 / `'set'`）：命中数组容器（值路径 = 数组 code）时，`value` 必须是合法数组（§2.1 的 item 形状，空数组合法）：旧 item 全部消失、新 item 按给定顺序落进 `tree[path]`；形状不对 ⇒ `E_VALIDATION` 且 tree 一个字不动；item 里的 integer **只判上下限、不判步幅**（整表替换没有「单次写入」的旧值可比），**不做数字字符串收编**（`"1"` 是坏值）。整表写里**不带 id 的 item 由机器生成 id**（删掉末尾那条后编号会被复用）；没有「按下标改一项」的路径（按条写是另一条入口，见下）。
- **数组 / 字典按条写**（`op: 'add' | 'update' | 'delete'`，2026-12-07）：地址恒是**容器**（`array` / `dictionary`）的值路径 —— 顶层容器（`2.4`）直接给 code，**嵌套容器**（`2.4.2.2`）再给 `parent_ids`：它每一层**祖先容器**的 item / entry id，从最外层到最近一层、**外层在前**（`2.4.2.2` 里外层 `2.4` 的 item `id_1` ⇒ `["id_1"]`）；层数 / 某个 id 找不到 / 不是字符串数组 / 顶层给了非空 ⇒ `E_VALIDATION` 且 tree 一个字不动。三种语义：① `add` —— 数组**追加到末尾**、字典**插一条**（`value` 是一条**完整** item / entry，字典的键值必须给且同表内唯一；落盘仍按键值升序），id 恒由机器按**那个容器当前最大 + 1** 生成（每个容器各自编号），`add` 不许自带 `id`（实参 / `value.id` 都算）⇒ `E_VALIDATION`；② `update` —— `id` + 完整一条，**只换那一条**（id 不变、别的 item / entry 一个字不动，字典换完按键值重排）；③ `delete` —— 只有 `id`，**只删那一条**（带 `value` ⇒ `E_VALIDATION`），走与整表删条目**同一条**引用级联检查（被引用 ⇒ `E_VALIDATION` 并点名全部引用者）。**嵌套写只重建那一串外层 item**：其余外层 item、被点到那个 item 的其余字段逐字不变。旧写法 `{ path, id, value }` / `{ path, id, delete: true }`（不带 `op`）就是 `update` / `delete`，与显式 `op` 落出**逐字相同**的 tree。**权限只认容器**：目标容器的 code 或任一**容器祖先**的 code 在 `writable` 里即可（标量祖先的引用不算）；只有字段引用（`2.4.1`）⇒ `E_CHAIN`；判序仍是**先权限再值**。
- **数组字段整列替换**：命中字段引用（`2.4.1`）时，`value` 是**按数组层嵌套**的数组：最外层长度 = 外层 item 数；路上每穿过一个 `array` 字段多一层数组，每层长度 = 那一层的当前 item 数（`[]` 也要逐层对上）；最内层每项按字段类型严格判（integer 只判上下限、不判步幅）。只改这一格 —— 其余字段 / item 顺序 / 外层 item 数一个字不动；长度 / 形状 / 类型不符 ⇒ `E_VALIDATION`、tree 不动；**不许借字段写增删外层 item**。字段写由**该字段的引用或它的 object / array 容器引用**授权（`2.4` 授权 `2.4.1`；`2.4.2` 对象字段授权 `2.4.2.1`；`2.4.2.2` 授权 `2.4.2.2.1`；标量字段 / 标量元素的引用不授权孩子）；字段引用不授权整表 / 增删 item，未授权 ⇒ `E_CHAIN`。`write` 事件的 `path` = 字段引用、`detail.value` = 这次写进去的那一列值。
- **字典写（与数组共用同一个入口，2026-11-30）**：地址恒是**字典容器**的 code（`3`）或它的字段列（`3.0` / `3.1`）；`x.0` 不是值路径、不进 code 路径，条目身份是隐藏 `id`。五种写法（按条写那一套的 `op` / `parent_ids` 见上一条）：① 整表 `{ path: <D>, value: [entry…] }` —— 可增删条目，新条目**不带 id**、由机器按**当前表最大 + 1** 生成（带已有 id 的条目保留身份），**键值必须给**（模板字段缺了按类型补默认值），落盘前按键值升序排好，坏形状 ⇒ `E_VALIDATION`；② 字段列 `{ path: <D>.k, value: [...] }` —— 按下标对应**键升序后的条目**，长度必须等于条数（不增删条目），改完按键值重排；③ 按 id 写 `{ path: <D>, id, value }`（= `op: 'update'`）—— `value` 是**完整条目**（`value.id` 可省略、带了必须等于地址 id），只换那一条、换完按新键值重排，不能新增 / 改 id；④ 按 id 删 `{ path: <D>, id, delete: true }`（= `op: 'delete'`）—— 走与整表删条目相同的引用级联检查（被任何 ref 指到 ⇒ `E_VALIDATION` 并点名**全部**引用者）；⑤ `op: 'add'` `{ path: <D>, op: 'add', value: <一条完整条目> }` —— 键值必须给且同表内唯一，id 由机器按当前表最大 + 1 生成，落盘按键值升序。**按 id 写与整表写（同一份最终数据）落出的 tree 逐字相同**。**权限**：整表写 / 按条写 / 键列写只认**容器权限**（容器自己的 code 在 `writable` 里，或由 object / array / dictionary 祖先容器带出）；容器权限**必然包含** `x.0`；`x.0` 显式权限**不反推**容器（也不能写普通字段列）；判序仍是**先权限再值**。
- 工具调用被引擎执行时记两条事件：`tool`（`detail = { name, args }`）与 `write`（`detail = { path, value }`）；同一次调用还进该节点的 `trace.toolCalls`（带 `result` 与 `before` / `after` 快照）；模型正文里的工具调用**一律不认**。`write` 事件的 `detail.value` 与 `before` / `after` 取**真正落进树的那一格**：按条写 ⇒ 目标容器自己的列表（嵌套也按 `parent_ids` 下钻，不是 `tree[path]`）；字段列 ⇒ 那一列的值（前 / 后快照取整个容器列表）；其余 ⇒ `tree[path]`。
- **工具参数表只有一份**（`src/core/tool-definitions.ts`）：provider 序列化给模型的 `inputSchema` 与引擎执行器读的实参名是同一张形状表（`advance_time` = `amount`/`unit`、`write_state` = `path`/`op`/`parent_ids`/`value`/`id`/`delete`；`write_state` 的 `required` 只有 `path`，`op` / `parent_ids` / `value` / `id` / `delete` 的条件必填由执行器判），值域仍由执行器判。`advance_time.unit` 的枚举**按时间模式生成**：`toolDefinitionsOf(mode)`（= `TOOL_DEFINITIONS` + `advanceTimeSchemaOf(mode)`）用 `unitsOfMode(mode)`，引擎把卡里的 `timeMode` 传给 `callProvider`。
- 节点文本：`output` 节点的文本 → `narration` 事件；所有节点的文本都进自己的 `trace.output`。

### 4.4 流式与中止

- **默认不流式**：`Preset.streaming` 缺省关（新装 / 新建预设显式 `false`）；预设缺这一格（旧预设 / 旧存档）时回退 `runTurn({ streaming })`（缺省 false，即旧全局 `Settings.streaming`）。**每个节点按它自己解析到的预设**算出生效值 `nodeStreaming = typeof preset.streaming === 'boolean' ? preset.streaming : streaming`：`callProvider({ streaming: nodeStreaming })`，`false` 走 `generateText`、请求体 `stream:false`；`true` 走 `streamText`、请求体 `stream:true`。**只有 `output` 节点**边收边回调 `onEvent({ type: 'chunk', text })`（非 `output` 节点即使流式请求也不上屏），`text` 是**增量**；把该节点所有 chunk 拼起来 === 该节点最终 `narration` 事件的 `text`。**chunk 只带正文**：`<thought>…</thought>`（gemini-3 / 4 模型，Google 直连与中转站都可能这样回）在 provider 那一层就被剥掉（§4.5），一个字都不许上屏。
- `signal`（`AbortSignal`，可选）：中止 ⇒ 已发出的 chunk 之后不再回调（非流式在请求返回后即结束），`runTurn` 以 `AppError.code = 'E_ABORTED'` reject；**本回合不写入任何持久事件、`save` 不变**。
- 中止按「用户主动停止」处理，不是错误现场（§8.3）。

### 4.5 provider 调用（`provider: 'openai-compatible'`）

- `POST ${baseUrl}/chat/completions`，头 `Authorization: Bearer ${apiKey}`、`Content-Type: application/json`；body 至少 `{ model, stream: <streaming>, messages: [{ role, content }], tools: [...] }`；`maxRetries: 0`；**不绕过 AI SDK 自建 fetch**（只用一个 `fetch` 包装补 AI SDK 不认识的思考 / stream 字段）。
- **`messages` 的形状**（前置注入，2026-12-08）：`callProvider({ ..., preInjection })` 收到卡上 `pre-inject` 那一块的正文；**非空（`trim()` 后）** ⇒ `messages = [{ role:'system', content: <正文> }, { role:'user', content: <提示词> }]`；**空串 / 纯空白 / 没给** ⇒ 只有 `[{ role:'user', content: <提示词> }]`（不发空 system 消息，老调用方不传它照旧）。引擎整回合只从卡上取一次正文，**只有当前节点 `reads` 含 `pre-inject` 时**才把它交给 provider（节点关掉 ⇒ 传空串，只发 user）；打开的节点**每次重试**都用同一段（重试只改 user 提示词末尾的失败块，§4.6）；正文逐字发出去，不做 trim。除了这一条前置注入，不发别的 system 消息。**AI SDK 7 默认拒绝 `messages` 里的 system 消息**（`AI_InvalidPromptError`）⇒ `generateText` / `streamText` 都显式传 `allowSystemInMessages: true`，请求体第一格才是 `{ role:'system' }`；不走 `instructions`（那条只是 SDK 自己的另一条拼装路径，`messages` 的字面形状就钉不住了）。
- **思考档位**：`preset.reasoning` 必须进请求，**主干形状只看端点、不看模型名**（按模型加的字段只有下面「非 Google 主机 + gemini-4」那一组）。DeepSeek（host = `api.deepseek.com`）：off ⇒ `thinking: {type:'disabled'}` 且删掉 `reasoning_effort`；low / medium / high ⇒ `thinking:{type:'enabled'}` + `reasoning_effort: low|medium|high`。**Google 直连**（baseUrl 的 hostname 精确等于 `generativelanguage.googleapis.com` / `aiplatform.googleapis.com`）：**不发**顶层 `reasoning_effort`、也不发 DeepSeek 的 `thinking`，发 `extra_body.google.thinking_config = { thinking_level, include_thoughts }` —— off ⇒ `low` + `false`（Gemini 4 关不掉思考，只能压低），low / medium / high ⇒ 同名档位 + `true`；流式与非流式是同一份形状。其他 OpenAI-compatible（**含跑 gemini-3 / 4 模型的中转站**，如 `llm.modelhub.online`）：`reasoning_effort: none|low|medium|high`，且**不发** `extra_body` —— 中转站是 OpenAI 形状，档位只认顶层这一格。**非 Google 主机 + model 匹配 `/gemini-4/i`**（`gemini-4-argon` 这类）时**再加**三样：① `extra_body.google.thinking_config = { thinking_level, include_thoughts }` —— off ⇒ `low` + `false`（Gemini 4 关不掉思考，只能压低），low / medium / high ⇒ 同名档位 + `true`；不带 `include_thoughts` 时中转**只回思考签名**（`extra_content.google.thought_signature`）、不回思考正文；② `thought_tag_marker: 'thought'` —— 中转据此把整段思考包成 `<thought>…</thought>` 回（解析见「思考增量」）；③ OpenRouter 的 `reasoning: { effort }` —— off ⇒ `low`（OpenRouter 没有 none 档），low / medium / high ⇒ 同名档位。顶层 `reasoning_effort`（off ⇒ `none`）**同时留着**做兼容，三处档位同源。gemini-2.5 的中转**不发** `extra_body` / `thought_tag_marker` / `reasoning` 对象（仍旧只有顶层 `reasoning_effort`）。找不到字段 / 档位时如实记 `trace.thinking=''`，不补、不猜。
- `apiKey` 为空 ⇒ **不发请求**，直接 `E_PROVIDER`（消息说明「没填 Key」+ 下一步指向设置页）。
- 4xx / 5xx / 断网 / DNS 失败 / 240 秒超时 ⇒ `E_PROVIDER`；玩家中止仍归 `E_ABORTED`；上游报文原样塞进 `detail.upstream`，界面**不许**只显示英文原文。
- 240 秒 deadline 在 import provider **之前**由 `deadline.ts` 起（玩家 signal 与 deadline 合流；到点先置 `expired` 再 abort）。
- **思考增量**：流式 `streamText({ includeRawChunks: true })` 从 `fullStream` 的 `raw` 分片取 `choices[0].delta.reasoning_details` 里**带非空 `text` 的项**（有这一格就用它，`reasoning.encrypted` 这类没有正文的项跳过），没有才退回 `delta.reasoning_content`（或 `reasoning`），并累加 `reasoning-delta`；非流式 `generateText` 取 `reasoningText`，取不到时取 fetch 层从回包里读到的思考：`choices[0].message.reasoning_details` 的带 text 项优先，其次 `reasoning_content`（或 `reasoning`；字符串或字符串数组，AI SDK 不解析这两格）—— `message.content` 是**分片数组**时按 `type` 拆开，`reasoning` / `thinking` / `reasoning_text` 进思考、`text` 与裸字符串进正文、其余分片丢掉。那一份是**克隆**出来读的，解析失败（不是 JSON）按没有思考处理；`content` 是数组时还要**改写回包**再交给 AI SDK（它的 chat schema 只认 `content` 是字符串）：`choices[0].message.content` 换成拆分后的正文串、其余字段（`tool_calls` / `usage` / …）逐字保留，用原状态 / 原头构造新 `Response`（删掉 `content-length` / `content-encoding` / `transfer-encoding`），原 body 不交给 SDK。两者都拼进 `ProviderReply.reasoning` → 该节点 `trace.thinking`；没有就是空串（不补、不猜）；mock 一律空串。**off 档不得把思考重新打开**（DeepSeek 必须同时删 `reasoning_effort`）。**`<thought>` 拆分只看模型名**（匹配 `/gemini-(3|4)(\.|-|$)/i`，与 host 无关 —— 中转站也可能这样回）：模型外面包 `wrapLanguageModel` + `extractReasoningMiddleware({ tagName: 'thought' })`，`<thought>…</thought>` 的标签内文进 `reasoning`、标签外的正文回 `text`（流式则逐段 `onChunk`）—— 标签可以跨分片，`</thought>` 与正文同片时后半段照旧留下；分隔符是空串，标签前后的正文逐字相接。`extra_content.google.thought` 只是可选标记，有它没它解析结果一样。**思考里的 `<thought>` 标签要剥掉**：中转按 `thought_tag_marker` 把整段思考包在 `<thought>…</thought>` 里（`reasoning_content` / `reasoning` 取到的就是带标签的一整段）⇒ 交给 `ProviderReply.reasoning` / `trace.thinking` **之前**把标签本身剥掉，大小写都认（`<THOUGHT>` 也算）、标签内的字一个不动；流式在**拼完之后**剥这一次（标签可能被分片边界劈开，逐片剥会漏）。只剥思考：`text` / `onChunk` 不经过它（`content` 本来就是最终回答）。DeepSeek 的原始分片取法不变。
- `usage` 全 0 / 缺 ⇒ `null`；`tps` 量不出 ⇒ `null`（不拿 0 冒充）。

### 4.6 节点重试（`retryCount`）

一个节点最多试 `1 + (node.retryCount ?? 0)` 次，**每次尝试是原子的**：

1. `basePrompt = buildPrompt({ card, save: { ...save, tree }, node, action, outputs, toolCalls: upstreamToolCalls })` 在节点开始时拼一次（tree = 本回合此刻的 tree；`upstreamToolCalls` = 已执行节点**最终成功**的调用，按节点 id 索引）。
2. 第 0 次尝试用 `basePrompt`；第 n 次尝试（n > 0）用 `basePrompt + '\n\n' + <工具执行失败>`，块里只写**上一次**那条错误，且必须是提示词最后一个块（`prompt.trimEnd()` 以 `</工具执行失败>` 结尾）。
3. 一次尝试 = 一次 provider 调用 + 依次执行回的 `toolCalls`（工作副本从**本次尝试开始前**的 tree 起）。任一调用抛错 ⇒ 这次尝试的写入与 `tool` / `write` 事件全部丢弃，`tree` 一个字不动。
4. 成功 ⇒ 只提交这次尝试的 `tree` / 事件 / `trace`；失败且还有剩余次数 ⇒ 带错误块重调；失败且已耗尽 ⇒ 抛出**最后一次**的错误，`runTurn` reject、不返回存档（无部分保存）。
5. `trace.attempts` 是每次尝试的读数：`{ index, toolCalls, error }` —— `index` 0 基、`toolCalls` 只含这次尝试里**成功执行**的调用（失败那条不在）、`error` 是 `{ tool, path, code, message }` 或 `null`。`trace.toolCalls` = 最终提交那次尝试的调用（与 `attempts.at(-1).toolCalls` 同值）；`trace.prompt` = 最后一次尝试的提示词；`durationMs` = 该节点全部尝试的模型调用耗时之和。没有工具可失败的节点（`toolsForNode` 为空，如 `output`）只调一次模型，`attempts` 长度恒为 1。
6. **`<工具执行失败>` 块**（中文逐字，标记是契约的一部分）：

   ```
   <工具执行失败>
   工具：{tool}
   路径：{path}
   错误码：{code}
   原因：{message}
   正确值形状：{guidance}
   </工具执行失败>
   ```

   `{path}`：`write_state` 用它实参里的 `path`；`advance_time` 用时间元素的值路径（通常是 `0`）；工具名不在节点工具表里 ⇒ `（无）`。`{code}` / `{message}` 是 `AppError` 的中文原文。`{guidance}` 由**目标元素与这次调用的形状**派生（不复述模型原文）：容器**按条写**（`op` 是 `add` / `update` / `delete`、带了 `parent_ids`，或旧的 `id` + `value` / `id` + `delete:true` —— 后两者折成 update / delete）⇒ 容器口径（三种 `op` 的语义 + `add` / `update` 的 `value` 是一条完整 item / 条目 + 嵌套容器给 `parent_ids`（外层在前）+ `2.4.2.2` / `["id_1"]` 的示例 + 每项字段），**指向容器的字段路径也一样**（它不是「一列」）；其余：`text` ⇒ `JSON 字符串`；`integer` ⇒ `JSON 整数` + 该元素生效的 `min..max` 与步幅；`enum` ⇒ `JSON 字符串` + 白名单；`array` / `dictionary` 整表写（`op` 省略 / `set`）⇒ `一份 JSON 数组` + 每项字段的中文名 / 类型 / 范围（整表替换）；**字段引用**（含容器字段的纯 `set`）⇒ 字段列口径（长度 = 当前条数、只改这一格、不增删条目）；时间 ⇒ 只能 `advance_time`、列该时间模式允许的单位；路径不存在 ⇒ 列节点可写的值路径；工具名不合法 ⇒ 列该节点允许的工具。

7. mock 与真 provider 收到的是**同一份** prompt：引擎把本次尝试最终拼出的 prompt 传给 `mockReply({ prompt })`，与 `callProvider({ prompt })` 一致（§7）。

## 5. 提示词拼装（`src/core/prompt.ts`）

```js
export function buildPrompt({ card, save, node, action, outputs, toolCalls }) -> string
```

`outputs` = 本回合**已执行节点**的输出，按节点 id 索引（`{ [nodeId]: text }`）；
`toolCalls` = 本回合**已执行节点**的最终成功调用，按节点 id 索引（`{ [nodeId]: TraceToolCall[] }`；缺省 `{}`）。
拼接顺序固定，**每段自带标记，空段连标记一起省略**（`<可写状态>` 例外：非 `output` 节点没有写权限也要出现，见第 3 段）：

1. **公共提示词**：`card.prompts` 顺序里 `id ∈ node.reads` 且 `body !== ''` 的，每块 `<公共提示词·{title}>`，下一行起 `body` **逐字**。**唯一的例外是 `pre-inject`**：它**无条件跳过**（不管节点开没开注入、`reads` 里有没有它都不算，正文与块标记都不进 user 提示词 —— 同一段再拼进 user 就等于发两遍），它的正文只在开关打开时走 provider 的 system 消息（§4.5）。
2. **状态树**：`<世界状态树>` + 读到的每个引用**一行**：`- <code>「<name>」：<JSON>`（`.0` 引用那一行的 `<code>` 写的是值路径，名字仍是元素的 `name`）。**读元素 code** ⇒ 时间输出 `formatTime` 那一行（按模式：`2024-02-10 08:30（周六）` / `2024-02-10（周六）` / `第 5 天 08:30`）；**array / dictionary 元素**输出「孩子 / item / 条目」的 JSON（有孩子的标量以元素 `name` 为键，数组是 item 列表，字典是**条目列表**；**标量元素只输出自己的值**；没有 `"0"` / `"1"` 这种 code 键）；**数组输出一份 JSON 数组**：每个 item 是一个对象，键是字段的 `name`（中文名）、值按字段类型递归（嵌套结构体 ⇒ 嵌套对象，嵌套 `array` ⇒ 数组）；**字典输出一份 JSON 数组（条目列表）**：每条是 `{ id, "<键元素中文名>": 键值, "<模板字段中文名>": 值, … }`（id 对模型可见，ref 值写的是 id；键值用中文名承载；顺序 = 键升序，投影自己排、不依赖存储顺序），嵌套字典也按条目列表递归；**字段引用并进容器这一行、不单独出行**：读容器 ⇒ 全字段；只读字段引用 ⇒ 每个 item / entry 只投影**选中的字段**（`reads` 里 `A.` 开头的引用取并集；只选后代时祖先对象仍出现来装它；没选的字段一个键都不出现；item 顺序与嵌套分组保留；空数组 / 空字典输出 `[]`）。读父 code 时数组 / 字典只在父那一行里出现一次。**时间那一行下面可以紧跟一行 `节日：…`**（`holidaysOf` 非空时；前缀 `节日：`、分隔符 `、`，只出现一次）；节日不是状态值，`tree` / 事件里都没有。**读 `<code>.0`** ⇒ 只输出这个元素自己的值，不出孩子、不出整棵树。读 **array / dictionary** 父 code 时子孙不再单独出行；**读标量父 code 不抑制孩子**（要读孩子就单独给孩子的 ref）；只读 `.0` 时孩子照旧可以单独读。不输出形状表 / 类型清单；一个引用都没读 ⇒ 连标记都不出现。
3. **可写状态**：`<可写状态>` + `node.writable` 的每个引用一行：`- <code>「<name>」：<约束>`。**所有行按 code 数字序排**（`2.0` / `2.1` / `2.2` / `2.4` / `2.4.1` / `3`，含数组字段引用行与派生写权限行），与 `writable` 的点击顺序无关，行内容不变、只换次序。约束同时说明**合法 JSON 值形状**：`text` ⇒ `文本；必须是 JSON 字符串`；`enum` ⇒ `下拉；必须是 JSON 字符串，只能是 <卡里 values 顺序、`、` 连接>`；`integer` ⇒ `整数 <min>..<max>，步幅 <stepMin>..<stepMax>；必须是 JSON 整数（不能是字符串或小数）`（缺省取生效值）；`time` ⇒ `只能通过 advance_time 推进，不能 write_state`；`array` 容器 ⇒ `数组；必须是 JSON 数组，每个元素是一个对象。op 是 set（默认，省略 op 就是它）时整表替换；add 追加一条、update / delete 按 id 换 / 删一条（见下）。每项的字段：<中文名> = <类型 / 范围>；…`（嵌套 `object` / `array` 字段递归列，**不出现字段 code**）；`dictionary` 容器 ⇒ `字典；必须是 JSON 数组，每个元素是一个条目对象（落盘按键值升序）。op 是 set（默认，省略 op 就是它）时整表替换；add 新增一条（要带键值，同表内唯一）、update / delete 按 id 换 / 删一条（见下）。每项的字段：…`；**数组字段引用** ⇒ `字段；必须是 JSON 数组，长度必须等于当前项目数，每项是 <该字段的类型 / 范围>（只改这一格，不能增删项目）`，穿过 `array` 字段的引用额外说明**值按数组层嵌套、每层长度各等于那一层的当前项目数**；**容器字段**（`2.4.2.2` 这类嵌套数组 / 字典的引用）⇒ 先说 `set` 是**整列替换**（长度 = 那一层的当前条数），再说**也能按条改这个容器**（`op` 的 `add` 新增一条、`update` / `delete` 用 `id` 改 / 删一条，嵌套容器再给 `parent_ids`）—— 那一行不许出现「不能增删项目」（它只对纯字段列成立）。容器与字段引用同时开 ⇒ **两行都在**（整表替换与整列替换是两种操作）。**块里出现容器值路径行**（`array` / `dictionary` 元素，或容器字段那一行）⇒ 在路径行之后、只读声明之前补一段 `prompt.writeOps`：四种 `op` 的语义（`set` = 整表 / 整列替换、`add` = 新增一条、`update` / `delete` = 用 `id` 改 / 删一条）+ 嵌套容器的 `parent_ids`（每一层祖先容器的 item / 条目 id，**外层在前**，顶层容器省略或给 `[]`）+ 一个 `{"path": "2.4.2.2", "parent_ids": ["id_1"], "op": "add", "value": {…}}` 的例子；没有容器行时这一段不出现（它只解释容器写，别的地方出现等于叫模型去用一个不存在的入口）。**约束一律从 `StateElement` 的 `type` / `values` / `min` / `max` / `stepMin` / `stepMax` 派生**（整数走 `integerRangeOf`，与校验同一份缺省），文案只有通用模板、**没有按某张卡或样例写死的字符串**。**时间绝不列成可写的 `write_state` 路径**；时间不在 `writable` 里就一个字符都不出现。`writable` 为空且节点不是 `output` ⇒ 块里没有一条写路径，正文说 `无可写状态`、不要调用写工具。**非 `output` 节点这一段永远出现**（空也要出现），末尾恒有一句「未列出的状态一律只读；只有上面列出的值路径可以写」——节点提示词里的说法不作数；**`output` 节点整段不出现**（它什么也不写，连 `无可写状态` 都不留）。
4. **历史**：`<游戏历史记录>` + 条目序列（一个条目 = 一行标记 + 正文）：`<开场·故事输出>` + 开场白正文；`<第{n}轮·玩家输入>` + 那一轮的玩家行动；`<第{n}轮·故事输出>` + 那一轮的叙事（**同一轮多条叙事合在同一块**，标题只出现一次）。轮号是事件流里 `action` 的**真实轮序号**（1 基），本回合的输入用 `第{save.turn + 1}轮·玩家输入`。选条预算不变：最近 `node.historyTurns` 条叙事 + 最近 `node.historyTurns − 1` 条历史行动；没有叙事的轮不出现；**不再用 `> ` 前缀、也不再按事件顺序把行动 / 叙事穿插成行**。
5. **上游输出 + 上游工具调用**：`node.readsUpstream` 点名的、排在它前面的节点，按**链顺序**，每段一个 `<上游输出·{nodeName}>`，下一行起正文逐字（空串跳过）；**紧跟**同一上游的 `<上游工具调用·{nodeName}>`，每行一次调用 `- <工具名>(<紧凑 JSON 参数>) 前：<快照> 后：<快照>`（快照 = `before` / `after`：`advance_time` 是格式化时间串、`write_state` 是目标值 / 字段引用取整个容器列表；字符串原样、其余按 JSON）。旧 trace 缺 `before` / `after` ⇒ 分别退回 `args` / `result`（`result` 也缺就只留「前」）。只取该上游本回合**最终成功**那次尝试的调用（`trace.toolCalls`，失败尝试里的调用与正文都不进来），按执行顺序、不排序不分组；没有调用 ⇒ 这一段连标记一起省略（上游输出为空时调用段照旧单独出现）。只认 `readsUpstream`，不因为 `reads` 有状态权限就带工具调用。
6. **本节点提示词**：`<节点提示词>`，下一行起 `node.prompt` 逐字（空则整段省略）；它永远是最后一段。

- 历史细节：**没有独立的「玩家行动」段**；`n = 0` ⇒ 只有本回合输入那一块（不取叙事 / 开场白）；`n = 1` ⇒ 最近 1 条叙事那一块 + 本回合输入块（不含上一个行动块）；没有叙事的轮整条不进块（**它那一轮的号码照样消耗**，后面回合的号码不前移）；历史只取 `action` / `narration`，忽略 `node` / `tool` / `write` 等。
- **开场白**：`opening` 的正文是**最早的一条叙事**，块标记固定是 `<开场·故事输出>`（**不参与轮号**），与事件里的叙事共用 `n` 预算（更近的优先；新存档 + `n=1` ⇒ 开场白 + 本回合输入）；`opening` 同时作为公共提示词块出现时两处独立，不合并、不删块。
- 🔴 **状态读的是「此刻的 tree」**：链上更早节点在同一回合写下的值必须出现在后面节点的状态段；判据 `v2/tests/engine.test.js` 的「同一回合内的写入立刻可见」。
- 历史条目是「**一行标记 + 正文**」；条目之间 / 段间的空行与缩进归实现（判据不钉）；块内正文逐字可见（不截断、不转义）、相对顺序可用 `indexOf` 判、本节点提示词最后；**玩家输入不再有 `> ` 前缀**，也不再与叙事逐行穿插。
- 关掉的块 / 元素 / 上游，对应正文与标记一个字符都不许出现；**行动只出现一次，且只在历史块里**（它自己的 `<第{n}轮·玩家输入>` 块）；判据 `v2/tests/prompt-markers.test.js` 与 `v2/e2e/prompt-history.spec.js`。
- 标记字面量（含历史块的 `·` 与轮号写法）是**契约的一部分**：作者只能从 trace 看见提示词结构，改字面量必须同批改判据。
- 眼睛语义：`reads` 里有它就读，没有就不读；`readsUpstream` 是读哪些上游节点的输出；`writable` 是写的开关，它的权威投影是 `<可写状态>` 段（**节点提示词里的说法不作数**）。
- **重试时的提示词**：第 2 次及以后的尝试在本段拼好的提示词末尾追加一个 `<工具执行失败>` 块（格式见 §4.6），它是**最后一块**；`trace.prompt` 记的是最后一次尝试的那一份。

## 6. 错误（`src/core/errors.ts`）

```js
export class AppError extends Error {
  constructor(code, { message = '', nextStep = '', detail, cause } = {})
  code: 'E_PROVIDER' | 'E_VALIDATION' | 'E_CHAIN' | 'E_UNKNOWN' | 'E_ABORTED'  // message / nextStep 为中文，缺省取 locales
  message: string; nextStep: string; detail?: unknown   // detail 可放上游英文原文，不进正文
}
export const CODES = ['E_PROVIDER', 'E_VALIDATION', 'E_CHAIN', 'E_UNKNOWN', 'E_ABORTED']
```

- 每个码都有**默认的**中文 `message` + `nextStep`（住 `locales/zh-CN.json`）；`new AppError('E_PROVIDER')` 不传文案也必须拿到中文；传了 `{ message, nextStep }` 就覆盖默认值。
- 所有面向玩家的错误都必须是 `AppError`（`instanceof Error` 且带 `code`）；`detail` 放上游原文，**正文不许只给英文**。

| 码             | 什么时候                                                                    | message 要说清什么           | nextStep 要指向              |
| -------------- | --------------------------------------------------------------------------- | ---------------------------- | ---------------------------- |
| `E_PROVIDER`   | 网络 / key / 额度 / 上游 4xx-5xx / 超时                                     | 哪一步连不上（不填英文原文） | 设置页检查 Key 与 Base URL   |
| `E_VALIDATION` | 卡或存档结构不合法、坏 JSON、schemaVersion 不认、id 不存在                  | 哪个字段 / 对象坏了          | 回首页重开或重建存档         |
| `E_CHAIN`      | 链不合法（输出数、时间数、上游只能往前、输出节点的写权限）、写非 `writable` | 哪一条链规则、哪个节点 id    | 回编辑器改链                 |
| `E_UNKNOWN`    | 兜底（不许用来吞掉已知错误）                                                | 发生了什么                   | 刷新 / 看控制台              |
| `E_ABORTED`    | 用户点「停止」                                                              | 你中止了本回合               | 无（界面按停止处理，不弹错） |

**判据**：五个码的 `message` 与 `nextStep` 都必须含中文（正则 `[\u4e00-\u9fff]`），且 `nextStep` 非空。

**存档写不进后端**（IndexedDB 配额 / 事务失败，§3.2）也落 `E_VALIDATION`：`message` 是「本地存档空间不足」或「存档写入失败」，`nextStep` 指向清掉不需要的存档 / 刷新重试 —— 不许用 `E_UNKNOWN` 的泛文案顶替（判据 `v2/tests/save-store.test.js`）。

### 6.1 链校验（`src/core/schema.ts` 的 `validateCard`）

命中就抛 `E_CHAIN`，`message` 里必须写出**节点 id** 或**规则名**：

- `chain` 至少 1 个节点；`type === 'output'` 恰好 1 个（0 个 / ≥2 个都错）；`type === 'time'` **恰好 1 个**（0 个 / ≥2 个都错）；**`output` 必须在数组最后一位**（它后面还有节点 ⇒ `E_CHAIN`），其余节点全部是 `normal`（0..n 个）。
- 节点 `type` 只能是 `'time' | 'normal' | 'output'`（别的值 ⇒ `E_VALIDATION`）；节点 `id` **非空**（空串 / 全空白 ⇒ `E_CHAIN`，`message` 点名第几个节点）且**全链唯一**（重复 ⇒ `E_CHAIN`）；`historyTurns` 是 ≥0 的整数；`retryCount` 缺省合法（按 0），给了就必须是 `0..10` 的整数（`-1` / `11` / `1.5` / `'1'` ⇒ `E_CHAIN`，`detail = { nodeId, retryCount }`，`message` 点名节点 id 与区间）。`time` / `output` 的 id **不强制**固定成 `time` / `output`（新建卡与新建节点用这两个名字，手写卡别的名字也合法）。
- `readsUpstream` 里的每个 id 都必须在链上，且**排在它前面**（首节点只能为空）。
- `reads` 引用必须存在（提示词 id、元素 code、合法的 `<code>.0` 自身值路径，或**数组字段引用** `2.4.1` / `2.4.2.2.1`）；`writable` 引用必须是元素 code、合法的 `<code>.0` 或数组字段引用；悬空 / 叶子 `.0` / 时间 `0.0` / `2.4.0` / 字段的 `.0`（`2.4.1.0`）⇒ `E_VALIDATION`（点名那个引用）。
- **写权限只由 `writable` 决定**：`time` / `normal` 都可以写任意 code（含 `'0'` 与数组容器 code），工具按 code 覆盖到的值路径派生；`output` 的必须是 `[]`。
- **状态树那半的规矩**由 `core/state-issues.ts` 的 `cardIssues(card, { initial })` 给出（`code` / `path` / 中文 `message`，外加 `validateCard` 抛第一条时用的 `errorCode`）：编号铁律（含顶层根 1..n）、深度 ≤ 5、字典的键元素（`<D>.0` 存在 / 只有文字 · 整数 · 下拉 / 不能有孩子）、`time` 的 `timeMode` / 节日格子 / 时间值、enum / integer 的格子、父 code 存在、孩子连续编号；**数组**另有四条：数组必须有 ≥1 个字段、`array` / `dictionary` 字段必须有孩子、**标量字段可以有孩子**（有孩子时 item 值是 `<code>.0` + 每个孩子，和普通节点同权）、数组字段不能是 `time`（嵌套子孙也拦）；**初始值这一族**只看根元素（子元素带 `initial` ⇒ 一条问题；根缺 `initial` / 少值路径 / 多键（含 `2.4.0` 与字段 code）/ 值不合类型与上下限或 item 形状 ⇒ 各一条，`path` 点名那一条）。`initial: false`（存档模式）⇒ 初始值这一族整块不判。保存按钮与 `validateCard` 共用这一份清单，不各判一套。
- **`prompts` 里必须有 `id === 'opening'` 的那一块**（缺 ⇒ `E_VALIDATION`，不补）。**`pre-inject` 不在这里要求**：缺它的卡是合法卡（旧卡），读入时由 `migrateCard` 补一块空正文并做一次默认开升级（§2.1；卡上连 `opening` 都没有 ⇒ 什么都不补）。`preInjectMigrated` 是可选标记，不校验；缺失按「未升级」处理。
- **`presetId` 不在这里校验**：卡可以带着空 / 已失效的 `presetId` 存着，到 `runTurn` 取预设那一步才报 `E_VALIDATION`。

`validateSave(save, card)`：`schemaVersion === 1`；`id` / `cardId` 非空；`turn` 是 ≥0 整数；`events` 是数组；`tree` 是记录、每个值只能是文字 / 安全整数 / 时间值（只住在 `0`，按卡的 `timeMode` 判；没给 `card` 时三种形状都收）**/ 数组 / item 对象**（没给 `card` 时按 JSON 形状收下）；给了 `card` 时 `cardId` 相等，`tree` **恰好覆盖** `pathsOf` 的全部值路径（不缺 `1.1.0` 这类自身值路径、不许多出 `object` 自身 code / 数组字段 code / `2.4.0` 这类键），且每个值符合它元素的类型（数组按 item 形状严格判，空数组合法）。

## 7. mock 提供方（`src/core/mock.ts`）—— 测试替身

`preset.provider === 'mock'` 时**不发任何网络请求**，回确定的响应（同一输入同一输出）；工具按 `writable` 覆盖到的值派生（§4.3），节点类型只决定它吐不吐正文：

| 节点              | 回什么                                                                                                                                                                                                                          |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `time` / `normal` | 覆盖到时间 ⇒ 一次 `advance_time({ amount: 1, unit: 'day' })`（`day` 在三种模式的单位表里都有）；覆盖到文字值 ⇒ 一次 `write_state({ path: <第一个文字值路径>, value: 'mock-t<turn>' })`（两样都覆盖就两个调用）；都没有 ⇒ 空响应 |
| `output`          | 文本 `[mock] turn <turn>: <action>`，**流式**：块长 `floor(len/6)` 夹到 1..8（每块 ≤8 字符），块数 ≥3；块间等 `mockChunkDelayMs`（缺省 0）                                                                                      |

- mock 走的**是同一套事件 / 流式代码路径**（`chunk` → `narration`），不是另一条捷径。
- 入参：`mockReply({ card, node, turn, action, prompt?, onChunk?, signal?, delayMs? })` —— `prompt` 是引擎本次尝试最终拼出的提示词（与 `callProvider` 收到的是同一份）；mock 的回复是确定性的、不读它，测试替身用它断言错误块。`retryCount` 对 mock 的回复没有影响：工具失败只可能因为回复里的调用不合法，而 mock 不发不合法的调用。
- `usage` / `tps` 为 `null`，`reasoning` 为空串；输出整串**逐字**可断言。

## 8. 页面与路由（`src/main.ts` + `src/pages/*.vue`）

- **hash 路由**，`index.html` 只有一个 `#app` 容器；`hashchange` + 首次 `load` 都渲染 ⇒ 刷新 / 深链不白屏；`vite.config.mjs` 不需要 SPA 回退。
- 路由表在 `src/router.ts`（原生 `hashchange`，页面组件按路由对象切换），**不引入 vue-router**；页面用 `ref` / `reactive` + `core` 模块管状态，**不引入 pinia**。
- 编辑器 / 对话页 / 设置页左上角有 `[data-back]`（设置页回 `#/`）；id 不存在 / 卡存档对不上 ⇒ 错误页 `[data-page="error"]` + 中文 `[data-error]`，不白屏。
- `?debug=1` **不再有任何语义**：对话页不读查询串、`debugEnabled` 与对应的设置项都不存在（2026-12-11）。
- 每一屏页栏正中 `[data-repo-url]` 仓库链接：`href` 与 `data-repo-url` 同地址、文字在视口正中、不压页栏其他控件、高度 ≤24px；错误页也有；判据 `v2/e2e/repo-url.spec.js`。

| hash                     | 页面         | 钩子                     |
| ------------------------ | ------------ | ------------------------ |
| `#/`                     | 首页         | `[data-page="home"]`     |
| `#/edit/:cardId`         | 游戏卡编辑器 | `[data-page="editor"]`   |
| `#/edit-save/:saveId`    | 存档编辑器   | `[data-page="editor"]`   |
| `#/play/:cardId/:saveId` | 对话页       | `[data-page="play"]`     |
| `#/settings`             | 设置         | `[data-page="settings"]` |

### 8.1 首页

- 两栏并排：左游戏卡列表 `[data-card-list]`，右存档列表 `[data-save-list]`；卡列表右上 `[data-new-card]`（点击立刻建卡、默认名 `card <n>`、落盘，无弹窗）、存档列表右上 `[data-new-save]`（基于当前选中卡；没有选中时 disabled）。
- 新建存档：默认名 `save <n>`，**追加到列表末尾、不跳转**，`tree = initialTreeOf(cardSnapshot)`（扁平完整 code，自身值在 `<code>.0`）、`cardSnapshot` 深拷贝、`nodeModels` 从卡级映射拷一份。
- 卡行：`[data-card-id="<id>"]`（点击只选中，不跳页）、`[data-card-name]`、`[data-card-edit]`（进 `#/edit/:cardId`）、`[data-card-rename]`、`[data-card-export]`（在改名与删除之间）、`[data-card-delete]`、`[data-card-count]`（存档数）。
- 单卡导出：`[data-card-export]` 只挂在**合法卡行**上；点它下载的是**这一张卡**（不是存档）的漂亮 JSON（`JSON.stringify(card, null, 2)`），文件名 = 卡名把 `[\\/:*?"<>|]` 换成 `_`（空名字回退 `card`）+ `.json`。
- 单卡导入：卡列表右上 `[data-import-card]` 紧挨在 `[data-restore-sample]` 右边；原生文件输入不上界面（`display:none` 的 `[data-import-file]`，`accept=".json,application/json"`）。选一个 `.json` ⇒ `JSON.parse` ⇒ 必须是**单个卡对象**（数组 / `null` 拒绝）⇒ `migrateCard`（老卡缺的 `pre-inject` 在这里补上，与编辑器读盘同一条路）⇒ `validateCard` 校验 ⇒ **一律换成新的运行时 id `c-<uuid>`** ⇒ 追加到 `tg2.cards` 末尾 ⇒ `writeCards()` ⇒ 选中它。坏 JSON / 坏卡 ⇒ `[data-import-error]` 显示一行中文原因，**盘上一个字节都不写**、不追加。导入不动存档与 `tg2.nodeModels`；**卡表是整表写回** ⇒ 别的旧卡也可能一起补上 `pre-inject`（§2.1「落盘的真话」，值不变）；同一份文件导两次 = 两张独立的卡（新 id，不覆盖任何已有 id）；文件输入每次选完（含失败）清空，取消对话框 = 什么也不做。整表读失败（`loadFailed`）时导入按钮与新建按钮一样不渲染 —— 那时写盘会覆盖盘上的整表。
- 恢复内置样例：卡列表右上 `[data-restore-sample]`（文案「恢复内置样例」）夹在 `[data-new-card]` 与 `[data-import-card]` 之间；点击 ⇒ `cloneCard` 深拷贝打包进来的 `src/data/sample-card.json` ⇒ `migrateCard` ⇒ 换成新的运行时 id `c-<uuid>` ⇒ `validateCard` ⇒ 追加到 `tg2.cards` 末尾 ⇒ `writeCards()` ⇒ 选中它。每点一次多一张独立的卡，绝不覆盖已有卡；不动存档与 `tg2.nodeModels`；校验失败 ⇒ `[data-import-error]` 一行中文原因、盘上一个字节都不写；整表读失败（`loadFailed`）时与新建 / 导入一起不渲染。
- 行内重命名：`[data-rename-input]` 回车提交 / Esc 取消 / blur 提交，提交后立即落盘；输入框与重命名按钮的 pointerdown / click 不许冒泡到行（点输入框不变选中、不跳对话页）。**改名中的行带 `.renaming`**（卡行 / 存档行都有）：撤掉选中态的深底 / accent 边框 / 浅字 / 600（行回到 `--panel` 底 + `--line` 边框 + `--ink` 字，`.muted` 回到 `--ink-soft`），只有聚焦的 `.rename` 输入框留 2px `--accent` 边框；提交 / Esc / 失焦后 `renaming` 摘掉，选中态回来。
- 存档行：`[data-save-id="<id>"]`（点击进对话页）、`[data-save-name]`、`[data-save-meta]`（含卡名与回合数数字）、`[data-save-edit]`（在改名 / 删除左边，进 `#/edit-save/:saveId`）、`[data-save-rename]`、`[data-save-delete]`。
- 删除确认：`[data-confirm]`，只有 `[data-confirm-ok]` 真删、`[data-confirm-cancel]` 取消；删卡只删 `tg2.cards` 这一张（存档全留、`tg2.nodeModels[cardId]` 保留，确认文案说存档保留）；删存档只删那一份（确认文案说不能撤销）。
- 空态：无卡 `[data-empty-cards]` 可见（「还没有游戏卡」），无存档 `[data-empty-saves]` 可见。
- 坏项逐行标记：非法行带 `[data-invalid-card]` / `[data-invalid-save]` + `[data-invalid-badge]` + `[data-invalid-name]` + `[data-invalid-reason]`（中文 `error.message`），**正常入口一个都不给**（不选中 / 不编辑 / 不改名 / 不删除 / 点了不跳页），只留一颗删除 `[data-invalid-card-delete]` / `[data-invalid-save-delete]`（与合法行的 `[data-card-delete]` / `[data-save-delete]` **不同名**）。删坏项走同一套 `[data-confirm]` 确认层，确认后**只从 entries 里删掉那一行**（坏项没有合法对象、`id` 可能缺失或不是字符串；`raw` 的值还可能重复——盘上就是 `[42, 42]` 时按 raw 值比会删掉两条 ⇒ 坏项按**行下标**认人，dialog 打开时记下目标，写回时只滤掉那一个下标）；删非法卡不级联存档、不动 `tg2.nodeModels`，删非法存档不动卡。合法行照旧。
- 写走宽松写：只替换合法项，坏项 **JSON 值**不变；存档卡名按「现存卡名 → 快照名 → 中性回退」；快照缺名字 / 快照本身不是合法卡 ⇒ 坏项；整表坏 JSON / 顶层不是数组 ⇒ 错误页，且不渲染列表与新建按钮。
- 列表三态（首页卡行 / 存档行 / 状态行 / 提示词块共用）：默认浅底（`--panel`）+ 深字（`--ink`）、悬停只把边框变深（不铺底色）、选中 = 深底浅字（浅色主题 `--active-bg` #927049 / `--active-ink` #fff，深色主题反过来用 `--accent` / `--accent-ink`）+ 字重 600，对比度 ≥4.5；坏项虚线 danger 边框。
- 判据：`lists.spec.js` / `empty.spec.js` / `snapshot.spec.js` / `invalid-items.spec.js` / `list-styles.spec.js`。

### 8.2 编辑器

- 四区一行排开：`[data-col="left"]` · `[data-workflow-strip]` · `[data-col="middle"]` · `[data-col="right"]`；左 / 右可拖，细条固定 **150px**（实测装得下「序号 + 5 个汉字的节点名 + 读 / ×」一整行、不出现省略号；判据只钉「拖左右栏时宽度不变」），中栏恒为余量。
- 四个面板标题共用 `.col-title` 同版式（41px = `--control-h` + 13px、`padding: 6px 8px`、1px 实线下边框），各带 `data-panel-title`；加号按钮在标题条外（绝对定位）；中栏标题：节点 / 元素 / 提示词 / 显示面板 → `编辑·<name>`（面板空名字回退「面板」），没选 → `编辑`；中栏字段表不自带标题。
- 分隔条：`[data-splitter="left"]` 在左栏右缘（往右拖 = 左栏变宽），`[data-splitter="right"]` 在右栏左缘（往左拖 = 右栏变宽）；双击恢复默认 280 / 320；夹取左 `[200, 480]`、右 `[240, 560]`，中栏不得小于 320；拖完落盘 `tg2.settings.editorColumns`（整数 px），刷新保留。
- 选中态互斥：S0 什么都没选 · S1 选中工作流节点 · S2 选中状态元素 · S3 选中公共提示词块 · S4 选中显示面板；四者互相清空，任一时刻最多一格（选面板 ⇒ 清掉节点 / 元素 / 提示词，左栏进面板勾选模式；选节点 / 元素 / 提示词 ⇒ 清掉面板）。
- 左栏：S0 只有 `[data-state-code]` + `[data-state-name]`；S1 每行 `[data-eyes="read"]` / `[data-eyes="write"]`（**文字按钮**「读」/「写」，带 `data-on` 与 `data-tri="all|none"`（显示只有开 / 关，没有半态；`C` 态另有 `data-covered-by`、三态视觉用 `data-perm-state`，见下一条），切换当前节点的 `reads` / `writable`），写眼睛只看 `node.writable`、`output` 没有写眼睛；S2 栏顶 `[data-add-state]`（裸 `+`）、每行 `[data-add-child="<code>"]`（第 5 层不渲染、时间没有；引用照旧能加 —— 一个引用恰好一个目标；**数组子树里的字段也有**（含 item 级引用：有孩子时它的自身值就住 `<code>.0`），与普通节点同权）与 `[data-delete-state]`（裸 `×`，时间没有），S2 不出现眼睛。**数组的分量与字段行都有眼睛**：`2.4`（容器）与 `2.4.1` / `2.4.2.1` / `2.4.2.2.1`（字段，含嵌套 / 穿 array 字段）都能点，点了往 `reads` / `writable` 写的是**那条权限引用**（不是值路径）。
- 状态树 `[data-state-tree]`：每行 `[data-state-item="<code>"]` + `data-depth="<显示层级>"`（普通行 = 可见深度：`0` ⇒ 1、`1.1` ⇒ 2；字典键行 `<D>.0` = 容器的显示层级 + 1，如 `1.1.0` ⇒ 3，缩进也随之多 12px），行内只有 `[data-state-code]` / `[data-state-name]` / 眼睛 / 加子元素 / 删除 —— **初始值与当前值都不显示**（`[data-state-value]` 不存在）；`.0` 永远不单独出行；数组的字段行照常出行（它们是 schema）。
- **选中行的整棵可见子树一起点亮（2026-11-30）**：后代行（code 前缀 `<选中 code>.`，**含字典的键行 `<D>.0`**）带 `data-subtree="true"`，底色 `color-mix(in srgb, var(--accent) 7%, var(--panel))`，并各带一条子元素 `.subtree-rail`（`aria-hidden`；`position:absolute; left:0; top:-3px; bottom:-3px; width:2px; border-radius:1px; background:var(--accent); pointer-events:none`）—— 竖线 `top/bottom: -3px` 量的是行的**内边距盒**（行的 1px 透明边框 ⇒ 在行边框盒外各伸 2px），正好铺满 4px 行距：相邻两行的线首尾相接，整块读成一个括号。**选中行自己不带 `data-subtree`、也没有 `.subtree-rail`**（仍是 `.selected` 的深底浅字），兄弟与祖先不点亮；选中一变当帧重算（旧标记立刻消失），清空选中 ⇒ 全页没有 `data-subtree` / `.subtree-rail`；没有后代的行不出现额外标记。不占布局、不改点击 / 拖拽行为（伪元素仍归落点插入线 `data-drop-caret`）。`structureLocked`（存档编辑器）同一套视觉。
- **左栏拖拽换序（2026-11-29，契约 `拖拽排序-契约.md`）**：可拖的行带 `[data-state-drag="<code>"]`；**`0 时间` 不是拖源**（没有这个钩子），别的行也**不能被插到它前面**。只允许**同父同级**兄弟换序（**其它根行彼此可以换序**：`0` 固定第一位，后面的根按新顺序重编号 `1..n`）：落点按**目标行中线**判 `before`（插在它前面）/ `after`（插在它后面）。**有可见后代的字典模板字段**：它自己那一行的**下半不接落点**（子树还往下伸），`after` 只认它**最后一条可见后代**的下半 —— 插入线画在那一行，落点 = 整个子树之后；上半（`before`）照旧落在这一行。**字典**里只有模板字段 `<D>.1..n` 可以彼此换序：键元素 `<D>.0` 不是拖源、**也不是落点**（上半 / 下半都不接；要插到模板字段最前面，落在第一条模板字段 `<D>.1` 的上半），模板字段按新顺序重编号从 `.1` 起、键元素恒为 `.0`，条目值里的字段键按同一张映射表改名。成功后同层**重编号 `1..n`**（根层 `0` 固定第一位、其余根从 `1` 起），**被拖子树的整段 code 一起改**（`2.4 → 2.1` ⇒ `2.4.1 → 2.1.1`），并同步重映射：每个根元素的 `initial` 表键（含数组 item 的字段键）、链的 `reads` / `writable`、ref 的 `refSource` / `refFields` / `refFilter.field`；**`readsUpstream` 存的是节点 id，不参与映射**。`save.tree` 一个字不动（编辑器只改草稿）。**被拒（不同父 —— 含不同根下的子行互换、根行拖进别的根的子树；自己拖自己；目标在自己子树里或不存在；拖 `0` 或插到它前面；拖字典键元素 `<D>.0` 或把模板字段插到它前面）⇒ 中文 `E_VALIDATION`、零写入**（不碰草稿、不弹错、不改选中）；合法性预判用 `canReorderState`（与 `reorderState` 同一份规则，供 UI 判 `dragover` / `dropEffect`）。选中项若在被重编号的那组兄弟（或其子树）里，跟着映射到新 code；别的选择不动。**存档模式结构锁死 ⇒ 左栏不渲染 `[data-state-drag]`、不能拖**。
- **权限三态 `N` / `C` / `E`（2026-11-29 口径；视觉见下）**：`reads` / `writable` 数组**只存 `E`**（自己的 code 显式在数组里）；`C`（被容器 / `refSource` 带出）**现算、不落盘**；优先级 `E > C > N`。判定：**父行只看自己的 code**（`2.4` 在 ⇒ `E`；子字段开着不算父 `E`）；**子行**：自己的 code 在 ⇒ `E`，否则 **array / dictionary 祖先**的 code 在 ⇒ `C`（ref 还可能被 `refSource` 带出），都没有 ⇒ `N`（标量祖先不覆盖子行：读 `1.1` 不读到 `1.1.1`）。**视觉（最终口径：三种都是纯填充，没有内边框 / `box-shadow` / 角标 / 链图标）**：`N` = `var(--panel-2)` 底 + `var(--ink)` 字；`C` = `color-mix(in srgb, var(--active-bg) 50%, var(--panel-2))` 底（50% `--active-bg` + 50% `--panel-2`，`E` 与浅底之间的一档）+ `var(--active-ink)` 字；`E` = `var(--active-bg)` 底 + `var(--active-ink)` 字（沿用原来的深底样式）。文字仍是「读」/「写」，按钮宽高与读写列对齐不变；`data-perm-state="N|C|E"` 给判据，`data-on` / `data-tri` / `data-covered-by` / `data-derived-write` 保留，`title` 继续说明来源。显示仍只有开 / 关（`data-tri` 只有 `all` / `none`，不出现 `some`）。**点击矩阵（读 / 写各自独立）**：`N` ⇒ `E`（把自己的 code 加进数组）；`C` ⇒ `E`（同样加自己的 code —— **权限不变**，只是从「被带出」变显式，视觉从「中棕填充」变成「整块深底」）；`E` ⇒ `C` 或 `N`（移除自己的 code：还有覆盖 ⇒ `C`，否则 `N`）。**没有 `C → N`**：被容器带出的子项不能单独关，要关就关整个容器；**也没有「拆开那个祖先」**（旧写法删掉）。**`refSource` 派生的写**（`data-derived-write`）那一档按钮显示 all（权限确实开着），但**点击是静默 no-op**（不改数组、不弹提示）—— 不论自己是否显式、是否有容器覆盖，派生权限都不能从这颗按钮上摘掉，也不往数组里补冗余的显式 code；要关掉它只能去关源数组。点**容器（array / dictionary）行**：`E` ⇒ 只摘掉自己；`N` ⇒ 只加自己 —— **开关容器都不动子项的显式 `E`**（开父不 `filter` 后代、关父不删后代；子项自己的 `E` 永远保留，父在 / 父走都不改写它）。所有行同一张矩阵；标量行不覆盖后代（开 / 关不动后代 ref）。所有点击只改草稿，`[data-save-card]` 才落盘。
- 中栏 S1：`[data-node-name]`（input，改 `node.name`；细条 / 中栏标题跟着变，卡与存档两种模式都可改）、`[data-node-preset]`（select）、`[data-node-retry]`（number，`min=0 max=10 step=1`，文案 `editor.nodeRetry`「调用重试次数」，显示值 `node.retryCount ?? 0`；`change` 只收 `0..10` 的整数，不合法不发 patch；卡模式与存档模式都可改，保存落 `chain[].retryCount` / `save.cardSnapshot.chain[].retryCount`）、`[data-node-history]`（number）、`[data-node-prompt]`（textarea）；**DOM 顺序就是 preset → retry → history**；**这一形态没有眼睛**。
- 中栏 S2：`[data-state-type]` **同一个元素上还带 `[data-field="type"]`**（一个 select 两个钩子）：时间元素 ⇒ 它的 value 是**模式 id**（`year-minute` / `year-date` / `days-minute`，恰好三项），卡模式可改、存档模式 `disabled`；非时间元素的**作者选项恰好是六档 `text|integer|enum|array|dictionary|ref`**（`array` 显示「数组」、`dictionary` 显示「字典」、`ref` 显示「引用」；**没有 `time`**：时间只住在根 `0`，它的类型行是模式选择器）；**有孩子的文本行**那一档也只显示「文字」（底层 value 仍是 `text`）。**字典**就是这六档里的 `dictionary`：普通行 / 数组行 / 容器字段行都能选它，形状按 §2.1 的 6 型矩阵走（新建字典 = 没有孩子的标量 → 一条只有键的 entry；字典 → 别的类型同样照矩阵搬）。**键元素 `<D>.0`** 那一条是键 schema，只列 `text|integer|enum`。**类型锁**：所有非时间行（普通行 / 数组行 / 字典行 / 容器字段行）都给全这六档 —— 「结构体」**不是可选类型**（它就是「有孩子」），所以没有 `object` 这一档；换过类型之后（例如数组 → 标量、标量 → 字典）仍是这六档，**不出现 `time`**；**存档模式整格 `disabled`**（所有元素，结构冻结）。另有 `[data-field="name"]`、`[data-field="note"]`；各类型的格子：enum 的 `[data-field="values"]`（textarea，一行一个；**草稿 / 提交两态**——打字只改本地草稿，回车 / 空行 / 只含空白的行 / 行首尾空白逐字保留、不写卡、不重置初始值；`blur` / 点保存才按行 `trim`、丢空行与只含空白的行、归一化 textarea，并按「旧值不在新列表 ⇒ 重置为第一项」处理初始值）、integer 的 `[data-field="min"]` / `max` / `step-min` / `step-max`、time 的三个节日勾选 `[data-holiday="international|china|traditional"]`（`days-minute` 一个都不渲染；三个都**永远可点**，不置灰）+ 传统节日旁常驻备注 `[data-holiday-note]`（`仅支持 1900–2100`）+ 时间格子 `[data-field="time-year|time-month|time-day|time-hour|time-minute"]` 按模式给 5 / 3 / 3 格（**没有 `time-second`**），每格右边紧邻单位 `[data-time-unit]`。**没有单独的 `[data-field="time-mode"]`，也没有任何 `[data-field="granularity-upper|lower"]`**（两者 count 恒为 0）。三个节日勾选在**同一水平行、左对齐**（中栏放不下时这一行自己横向滚动，**不换行**）：`[data-holiday]` 就是那个看得见的自定义方盒（`appearance: none`、14×14、颜色取自 `--ink` / `--accent` / `--line` 那一族，勾上是 `--accent` 底而不是浏览器原生蓝）；点按热区用 `::before` 扩到 24×24，视觉盒仍是 14×14。**初始值那一块住在中栏下半部分**（两行布局：上半 = 结构字段、至少占一半；下半从 ~50% 起 = `[data-initial-block]`，不贴底、不用 `margin-top: auto`；两块间 ≥16px，放不下就滚动）；**初始值块只在选中的是根元素时渲染**，每条值路径一行 `[data-initial-row="<存储路径>"]`（顺序 = `pathsOf`；数组路径那一段是下面那个数组编辑块）：行内从左到右是 `[data-initial-code]`（显示编号 = 存储路径去掉结尾 `.0`，所以容器本体 `1.1.0` 显示 `1.1`）→ `[data-initial-name="<存储路径>"]` → 值控件；行按显示编号的段数每层缩进 12px。值控件：根元素自己那一行带 `[data-field="initial"]`，后代带 `[data-initial-path="<存储路径>"]`；integer 行的输入框右边带 `[data-initial-range]` 小字 `min~max`（生效上下限）。选中的是子元素 ⇒ 整块不渲染。存档模式**不渲染**初始值整块，integer 改在上下限下方显示 `[data-current-value]`（读 `save.tree`），数组元素显示只读的 `[data-current-array="<code>"]`（见下），**根元素另有一块只读的 `[data-current-tree]`**（见下）。
- **中栏 S2 · 引用的定义块**（`RefForm.vue`，`element.type === 'ref'` 时出现）：`[data-ref-source]`（select；`option` 的 value = 容器 code，可见文字 = 「编号 名字」；**全部数组 / 字典都列，含嵌套容器** —— 数据层一直允许它当源，值是 `{ scope, id }`，逐层选实例在值编辑器那一块 `[data-ref-scope]`；只有**不包含自己**的 option 可点 —— 包含自己的容器会递归，一律 `disabled`；另有一个 `value=""` 的未选占位）。**ref 可以放在任何标量位置**（顶层、对象字段里、数组 item 里、嵌套数组 / 更深的对象字段里）；item 里的 `ref` 带子元素时，item 里的值是「自身值 + 孩子」对象：`{ "<code>.0": 指针, "<code>.N": 孩子值 }`（不是裸指针，也不在 item 顶层出现完整路径键）。**派生写权限只给「自身值」**：顶层 ref 给值路径；item 级 ref 只有**没有子元素**时才给字段列（有孩子时整列写会替换关系子元素，不派生）；子元素永远不派生。**显式可写**的带子元素 ref 字段，说明里写的是对象形状 `{ "<code>.0": 指针, "<code>.N": 孩子 }`，不是一列裸指针。
- **中栏 S2 · 字典块**（`DictionaryValue.vue`，字典元素 / 字典值路径那一行出现）：`[data-dictionary="<code>"]`（初始值）与 `[data-current-dictionary="<code>"]`（存档模式的只读当前值）；每条一张卡片 `[data-dictionary-entry]`，卡片里第一行是**键值** `[data-dictionary-key="<键元素 code>"]`（控件由键元素类型决定：text 输入框 / integer 数字框 + `[data-dictionary-key-range]` / enum 下拉），其后每个模板字段一行 `[data-dictionary-field="<字段 code>"]`（ref ⇒ `RefValueEditor`；**有孩子的标量字段按结构体展开**：自己的输入仍在这一行、读写 `<code>.0`，孩子的行紧跟在下面（`[data-array-object="<字段 code>"]` 里按孩子 code 递归，由 `ArrayValue` 渲染）；array ⇒ `ArrayValue`；dictionary ⇒ 本组件递归）；`[data-dictionary-add]` 加一条、`[data-dictionary-remove]` 删这一条（**被引用挡住的条目不删**，整块给出 `[data-dictionary-delete-error]`（同时带 `[data-delete-error]`）点名引用它的 code；编辑 / 加条目 / 外部换值后这条理由清掉）；键值违反规则（空 / 重复 / 超长 / 控制字符 / 类型 / 白名单）时中栏当场列 `[data-dictionary-error]`，报文来自 `core/state-values.dictionaryValueIssues`（与保存校验同一把尺）。左栏里字典的**键元素** `<D>.0` 是一条普通行（带 `data-dictionary-key`），**不能拖、不能删、不能加孩子**；它在字典里**固定在第一位**，模板字段 `<D>.1..n` 可以在左栏互相拖拽换序（键元素不是拖源、也不能被插到前面；见 §8.2 左栏拖拽那一条）。**新建字典 / 字典换类型**都走 §2.1 的 6 型矩阵：`setElementType` 一次算完元素表与初始值（没有孩子的标量 → 字典 = 一条只有键的 entry + 键元素 `<code>.0`）；模板字段用那一行的 `[data-add-child]` 加（`<code>.1 …`）。数组字段 / 模板字段这些**容器字段**也在同一个下拉里换（逐 item / 逐 entry 套矩阵）；只有键元素 `<D>.0` 仍只列三种键类型。

**一个 ref 恰好一个目标**：ref 没有 `min` / `max`、自身值不会是 `null`，所以关系子元素**永远可写**（不再有「先有目标」这一档）、`[data-ref-field="<字段 code>"]`（checkbox，只列源数组的**直接** `text` / `integer` / `enum` 子字段，勾选顺序 = `refFields` 的顺序；**原生蓝框换成项目自己的方框**：`appearance:none`、18px 见方、1.5px 描边、4px 圆角，选中整块 `var(--active-bg)`、勾 `var(--active-ink)`，键盘聚焦才画 2px `var(--accent)` 外环）、`[data-ref-filter-field]`（select，`value=""` = 不筛选）、`[data-ref-filter-value]`（只在选了筛选字段时存在：enum ⇒ select + 白名单选项、integer ⇒ `type="number"`、text ⇒ `type="text"`）。**没有 `[data-ref-min]` / `[data-ref-max]`**（一个引用恰好一个目标，这两个格子已从卡格式、校验、工具 schema、编辑器删除）。**没有搜索控件**（2026-11-29 补充契约 §1）：引用自与引用值选择器都只给列表 / 层级路径，`[data-ref-source-search]` / `[data-ref-picker-search]` 不存在，文案里也没有「搜索」。换源清空 `refFields` 与 `refFilter`。**没有预览面板**（`[data-ref-preview]` / `[data-preview]` 恒为 0）。

- **中栏 S2 · 引用的值编辑器**（`RefValueEditor.vue`；卡模式住在 `[data-initial-row="<自身值路径>"]` 里，存档模式住在 `[data-current-tree-row="<自身值路径>"]` 里，数组 item 的 `ref` 字段也用它）：**恰好一个目标**：没选时是 `[data-ref-choose]`「选择引用」，有值时是一行 `[data-ref-row="1"]`（行文字只有投影字段的值，**不出现裸 id**）+ 同一颗按钮「更改引用」。**没有「清空」（`[data-ref-row-remove]` 不存在）**：要换目标就选另一条，要删引用就删外层数组那一条 item；也没有多引用行构建器（`[data-ref-add]` / `[data-ref-count]` / `[data-ref-error]` 不存在）。选择器 `[data-ref-picker]`：`[data-ref-candidate="<item 的隐藏 id>"]` 列出满足 `refFilter` 的 item —— **当前目标也继续列在候选里**（不按「已选过」过滤；点同一条 = 合法 no-op：收起选择器、值不变），`[data-ref-picker-close]` 不开火地关掉（**没有搜索框**）；`[data-ref-empty]`（`editor.refNoCandidate`）只在**筛选后真的一个 item 都没有**时出现。带子元素的 ref：自身值住 `<code>.0`，孩子那几行照旧渲染（目标永远在）。**嵌套源**（`refSource` 是容器里的容器，层数 = `sourceLayersOf` 的长度 ≥ 2）的值是 `{ scope, id }`：值编辑器先画一块 `[data-ref-scope-block]`，逐层选实例 `[data-ref-scope="<层序>"]`（0 = 最外层，由外到内；`value=""` 是「未选」，层名用那一层的容器名，候选是**上一层选中实例里**的 item / entry，文字用那一层的键值（字典）/ 第一个标量字段（数组），**不出现裸 id**）；目标选择器只列选中的那份实例里的 item（`[data-ref-candidate]` 同前，**含当前目标**），scope 没走满时不开「选择引用」。**换任意一层 ⇒ 更深层与目标一律作废**（scope 只留真的走通的那一截、目标回到「没选」，保存被拦）—— 不许留一个指不到的旧 id 装作还选着。顶层源一个 `[data-ref-scope]` 都不渲染，值仍是**裸 id 字符串**。
- **删被引用 item**（引用契约 §8.3，`[data-array-remove]`）：一个引用恰好一个目标 ⇒ 只要有引用依赖这一条（嵌套源还包括 `scope` 链上每一层）就**整笔拒绝**，`[data-delete-error]` 点名受影响的引用元素，item 一个都不动；没有引用依赖 ⇒ 直接删。不再有「先清空引用再删」的确认档。
- **数组的初始值编辑块**（`ArrayValue.vue`，`[data-initial-block]` 里）：`[data-array="<数组值路径>"]` 是一个数组值（顶层 `2.4`，嵌套字段如 `2.4.3.2`）；每个 item 是 `[data-array-item]` + `data-array-index="<n>"`（**1 基**，删一项后剩下的重排为 1..n；这两个钩子只挂顶层 item 列表，嵌套数组不重复挂）；字段控件 `[data-array-field="<字段 code>"]`、字段中文名 `[data-array-field-name="<字段 code>"]`（显示 `物品` / `数量`，**不显示 code**）、整数格右边的 `[data-array-range]` 小字 `min~max`（`integerRangeOf` 的生效上下限）、`object` 字段块 `[data-array-object="<字段 code>"]`（里面按孩子 code 递归）；**有孩子的标量字段**：自己的输入仍在字段行（`[data-array-field="<code>"]` 读写 `<code>.0` 的裸值），孩子的行紧跟在下面（`[data-array-field-name]` / `[data-array-field="<child code>"]`，递归）；**删除按钮 `[data-array-remove]` 与第一个字段同一行**（卡片直接从第一行开始，没有空白首行；0 字段的坏卡单独一行）；`[data-array-add]` 追加一项（默认值来自 `arrayItemOf`）、`[data-array-remove]` 删掉这一项（**不弹确认**）、`[data-array-empty]` 空数组时可见（`[]` 合法，不是错误态）。编辑只改内存草稿，点 `[data-save-card]` 才写盘；落盘值 = 根元素 `initial['2.4']` 的整份数组（不写 `2.4.0`）。整数字段空输入不写草稿（恢复旧值），合法整数才更新。
- **当前值块（存档模式）**：当前值**只在选中根元素时**由 `[data-current-tree]` 显示；非根元素（标量 / 数组 / 数组字段）**不渲染**自己的当前值块 —— `[data-current-value]` 与 `[data-current-array]` 一个都不出现（值不在中栏重复）。卡模式没有当前值块。
- **根元素的当前值树（存档模式）**：选中**根元素**（code 不含 `.`）⇒ 一块 `[data-current-tree="<root>"]`，按 `pathsOf` 顺序把这一整棵子树的当前值一次列全：每行 `[data-current-tree-row="<存储路径>"]`，行内 `[data-current-tree-code]`（显示编号 = 路径去掉结尾 `.0`）/ `[data-current-tree-name="<路径>"]` / `[data-current-tree-value="<路径>"]`（只读文本；时间根按 `formatTime`）；数组路径那一行是只读的 `[data-current-array="<路径>"]`（同上复用 `ArrayValue`）；**`ref` 那一行例外：它用同一套值编辑器改，写 `save.tree`，卡快照一个字不动**。**只有根元素有这块**：子元素 / 数组元素 / 卡编辑器都不渲染；根元素是数组 / 数字时**不再重复**渲染单格的 `[data-current-array]` / `[data-current-value]`（当前值树里已经含它）；**非根元素也不许有** `[data-current-value]` / `[data-current-array]` 自己的当前值块；保存不动 `save.tree`。
- 改初始值 / 换类型都走 `core/statetree.ts`（数据层在 `state-data.ts`）：编辑器只发请求，`setInitial` 写进拥有那条值路径的根元素，`setElementType` 产出整份新卡并同步初始值 —— **6 型矩阵见 §2.1**（四种标量互转只清自身值；→ 数组 / 字典把自身值与孩子搬成一列；数组 / 字典 → 标量只留第一条记录；数组 ↔ 字典：数组 → 字典另插一个文本键元素 `.0`（原字段 code 一个字不动）、字典 → 数组键 `.0→.1` 且模板字段后移），容器子树里的字段逐 item / 逐 entry 走同一套；有损失时编辑器先弹确认。**数组换类型**（卡编辑器；元素可以同时有自己的标量值和子元素）：字段定义原样、引用逐字保留；**数组子树之外的容器** → text / integer / enum 时字段留成孩子、第 1 项的值铺进孩子路径、自己的默认值写 <code>.0（0 项写字段默认值 + 自己默认值）；`items.length > 1` 时**先弹 `[data-confirm]`**（文案说清「其余 N-1 项将被丢弃」；取消 ⇒ 草稿不动、下拉拨回 `array`；0 / 1 项不弹）；有孩子的元素 → 数组把当前孩子值收成**一个 item**（没有孩子值 ⇒ `[]`）。**数组 ⇄ 时间一律 `E_VALIDATION`**（时间元素也不能换成别的类型）；容器字段（数组字段 / 字典模板字段）能转任意一种类型（含 `array ⇄ dictionary`，逐 item / 逐 entry 套同一套矩阵）；**数组字段换 text / integer / enum**：对每个外层实例取第一个内层 item 摊平（字段值成孩子值、自己的默认值写 `<字段>.0`），其余内层 item 丢弃（确认数 = 各实例 `len − 1` 之和；有字段 / 没字段都一样）。数组子树里的字段增删由 `state-array.ts` 搬值：加字段把默认值补进**所有现存对应 item**（外层 / 内层都写）；删字段把键从所有 item 里摘掉，同层重排时 item 的键按同一张映射表改名。
- **换时间模式（只在卡模式）**：改 `[data-field="type"]`（时间元素的这一行就是模式选择器）⇒ 先弹 `[data-confirm]`（`editor.timeModeConfirm`），**草稿此刻不动**；取消 ⇒ 模式与时间初始值都不变（下拉拨回当前模式）；确定 ⇒ `setTimeMode` 把时间初始值重置成新模式的默认值、天数模式删掉 `holidays`（切回年份模式补一份三个都是 `false` 的）；底层 `state[0].type` 永远是 `time`。
- 中栏 S3：`[data-prompt-title]` + `[data-prompt-body]`（textarea）；没选：`[data-empty-middle]`（空壳，不写句子）。
- `[data-node-preset]`：选项 = `tg2.presets` 全部；当前值 = 这个节点解析出的预设 id（映射没有就是 `presets[0].id`）；改动写 `tg2.nodeModels[cardId][nodeId]`，**不动卡**；一个预设都没有时为空、`aria-disabled="true"`（不另挂提示）。
- 工作流细条 `[data-workflow-strip]`（阶段 6 契约 §4）：标题行是 `工作流` + 右侧 `[data-node-add]`（新增普通节点，`+`）；每行是**一只大盒子**，与右栏公共提示词块（`PromptList` 的 `.block`）同版式：`1px var(--line)` 边框、8px 圆角、`var(--row-h)` 高（36）、`padding: 3px 6px`、`var(--panel)` 底，行距 4px；选中 = `var(--active-bg)` 深棕底 + `var(--active-ink)` 浅字 + 字重 600。盒子里从左到右是 `[data-node-index]`（**自动序号**：链下标 + 1，显示成 `1 时间`／`2 判定`／`n 输出`，只显示、不写进 `node.name` 也不写进卡）· `[data-node-id="<id>"]`（节点名，点击选中，带 `data-selected`，`flex: 1 1 auto` 吃掉余量）· `[data-read-upstream]`（可能不存在）· `[data-node-remove="<id>"]`（只有所选的那一个是普通节点时才有，**最右**）。行容器带 `data-node-type`（`time|normal|output`）、`data-node-order`（数组下标，`"0"…"n"`）、可拖时 `data-node-drag="<id>"`（输出节点恒无）与拖拽插入线 `data-node-drop-caret="before|after"`。**读 / × 都在名字右边（× 最右）**；读只有排在**所选节点前面**的节点才有（自己与下游没有），点击只翻 `readsUpstream`、不改选中（`stopPropagation`，不触发选中）。**删除**只有 `normal` 能删（`time` / `output` 不渲染、数据层也拒 `E_CHAIN`）：先弹确认 `[data-node-remove-confirm]`（沿用 `[data-confirm]` 的 `[data-confirm-ok]` / `[data-confirm-cancel]`），确认后把该 id 从**每个节点**的 `readsUpstream` 里清掉，选中回退到前一个 `time` / `normal`（没有就 `time`，再没有就 `output`）；`reads` / `writable` 一个字不动。**新增**：id 取链上未用的最小编号 `node-1`…，字段逐字 `{ type:'normal', name:'新节点', reads:[], writable:[], readsUpstream:[], historyTurns:0, retryCount:0, prompt:'' }`，插在输出节点前一个位置并当场选中。**拖拽**只换 `chain` 数组顺序（节点字段一个不动）：时间 / 普通节点任意换序，落点按目标行中线判 `before` / `after`；**输出节点既不是拖源也不是落点**（非法落点没有插入线、`dropEffect='none'`、链不动）；合法性预判用 `canReorderChainNode`（与 `reorderChainNode` 同一份规则）。换序可能让「A 读的上游被甩到 A 后面」⇒ **自动清掉失效的 `readsUpstream`**、不拦拖拽，清掉的条数 >0 时页栏弹一条非阻塞提示 `[data-chain-note]`。存档编辑器结构锁死 ⇒ 细条不渲染 `+` / `×` / 拖拽。
- **细条下半区 · 两个显示面板列表**（阶段 7 契约 §4.1；`PanelLists.vue`，住在 `[data-workflow-strip]` 里、节点列表下方）：两张独立的表，各一块 `[data-panel-list="left|right"]`，标题是 `左面板` / `右面板` + 该表数量 `[data-panel-count="left|right"]`（**标题不带 `data-panel-title`**，那个钩子仍只属于四个栏标题）+ 自己的 `[data-panel-add="left|right"]`（`+`；该表已有 5 块 ⇒ `disabled`，另一张表不受影响）；最下面一行 `[data-panel-count="total"]` 是两张表的合计（带标签 `共 N 块`，不是一颗裸数字），细条**下半区与上半的节点列表各占一半高度**（两个都是 50% 基准再同比例收缩，内容超出各自内部滚动）。每块面板是一行大框 `[data-panel-id="<id>"]`（与工作流节点行同版式，选中 = 深底浅字 + `data-panel-selected="true"`），行内从左到右是 `[data-panel-index]`（**每表各自 1..n**，只显示、不写进 name）· 名字（空 name 显示「面板」，卡上的 name 原样不动）· `[data-panel-remove="<id>"]`（**每一行都有 ×**，不只所选行；点击先弹 `[data-panel-remove-confirm]`，取消 ⇒ 一块不少，确认 ⇒ 从所在表移除；删的是选中项 ⇒ 同表前一个，没有就后一个，再没有就清空选择）。没有 `←` / `→`；归属只由它在左表还是右表决定。**拖拽**：行带 `[data-panel-drag="<id>"]`，同表换序（落点按中线判 `before` / `after`，`[data-panel-drop-caret]` 2px，落下即清）与跨表换边（目标表满 5 块 ⇒ 没有插入线 / 没有落点、源表不动；目标表空 / 落在列表空白区 = 追加到末尾）；`id` / `name` / `items` 一个字不动。增删 / 换序 / 跨表都只改草稿，一次 `updateCard`（一次 `Ctrl+Z` 可回）。**存档编辑器结构锁死** ⇒ 不渲染 `[data-panel-add]` / `[data-panel-remove]` / `[data-panel-drag]`（行与选中照旧）。
- **中栏 · 选中面板**（`PanelForm.vue`，`[data-panel-form]`）：`[data-panel-name]`（名字输入框，输入即改草稿）+ `[data-panel-show-names]`（「显示元素名」checkbox）+ `[data-panel-filter]`（筛选区，见下）+ `[data-panel-preview]`（实时预览，框上方是「预览」标签，框里是 `[data-panel-preview] [data-panel-title]`，空 name 回退「面板」）。**没有左右归属控件**（`[data-panel-side]` 恒为 0；表单里的 `<select>` 只属于筛选区那三个下拉），也没有增删 / 改名控件（`[data-panel-add]` / `[data-panel-remove]` / `[data-panel-rename]` 在表单里恒为 0）。预览就是 §2.1 的面板渲染器真实输出（筛选也在那一份里求值），宽度跟着中栏走；值树：**卡编辑器 = `initialTreeOf(card)`，存档编辑器 = 当前 `save.tree`**。**预览里的块行拖拽**（卡编辑器与存档编辑器都开）：块行（`record` / `group`）带 `data-panel-row`（块键）、`data-panel-row-parent`（同级归属）与 `draggable`；`PanelBlock` 在 `[data-panel-body]` 上做事件委托（`dragstart` / `dragover` / `drop` / `dragend`），落点取指针下**最近**的 `[data-panel-row]`，只认**同一个 `data-panel-row-parent`、且不是自己**的行，按目标行中线判 `before` / `after`，合法落点才 `preventDefault` 并画 `[data-panel-drop-caret="before|after"]`（2px 内阴影）。放下只发 `reorder(source, target, placement)` ⇒ `PanelForm` 算出整份新顺序后发 `blockOrder`（`reorderedBlockOrder`：生效顺序打底 + 补上模型里新出现的键，没挪动 ⇒ 不发）⇒ 页面写一处：**卡编辑器写卡草稿的 `blockOrder`**（一次 `updateCard`，一次 `Ctrl+Z` 可回，保存前不落盘）、**存档编辑器写这一份存档的 `panelOrder`**（只动内存 + 标脏，【保存】时随 `writeSave` 落盘）。扁平容器（`[data-panel-record]` 的列 / 块）与标量行**没有**这三个属性，拖不动。
- **中栏 · 筛选区**（7.5 契约 §8.5；**有可筛来源，或卡上已经有一块 `filter`** 时渲染 —— 手写卡的悬空筛选也要点得到「清空筛选」；两者都不成立才整块不出现）：`[data-panel-filter-source]`（来源下拉：该面板渲染经过的数组 / 字典；没有可筛字段的选项置灰）、`[data-panel-filter-field]`（字段下拉：直接叶子，含字典键；ref 字段只在与某个单值目标同源时出现）、`[data-panel-filter-mode="literal|state"]`（手动输入 / 状态值 单选）、`[data-panel-filter-state]`（状态值下拉：只列类型兼容的单值状态元素）、`[data-panel-filter-literal]`（手输控件：text 文本 / integer 数字 / enum 下拉原始值）、`[data-panel-filter-clear]`（清空筛选 = 删掉 `filter` 这一格，不是置空对象）。三个下拉的 **option value 都是元素 code**、文案是中文名（不出现 `scope[...]` / 裸 id / 父字典键）；换来源 / 换字段 / 换模式都当场写成一条**能过校验**的完整筛选（右侧换成新模式的默认值，不留旧值），所以中途不会把卡弄成存不下去的状态。
- **左栏 · 面板勾选模式**（选中面板时）：每行一颗三态按钮 `[data-panel-include="<code>"]`，带 `data-state="N|C|E"`（视觉沿用读写三态的填充：`data-perm-state` 同一档），读写眼睛**整块不渲染**（`[data-eyes]` 为 0）；**行点击只选中元素**（面板模式下也一样 —— 中栏换回元素表单、退出面板模式），**勾选只归三态按钮**（按钮 `@click.stop`，点它不选中行）。没有选中面板 ⇒ 勾选按钮不存在、状态树照旧（S0 没有眼睛、S1 才有）。退出面板模式（选节点 / 元素 / 提示词）⇒ 勾选消失、眼睛按原来的 S0/S1 规则回来。勾选变化只改所选面板的 `items`（一次 `updateCard`）。
- **保存警告（阶段 6 契约 §5）**：硬校验清单空之后才看 `saveWarnings(card)` —— **没人读写的状态元素**（覆盖语义与权限同一把尺：容器 code 覆盖全部后代含字典键 `<D>.0`、容器只要任一后代被用也算用到、`<code>.0` 只覆盖自身值、字段引用只覆盖那一列、字典字段引用不覆盖键列、标量父不因孩子被读而算用到）、**没有读的节点**（`reads` 与 `readsUpstream` 都空，`time` / `normal` / `output` 都报，无豁免）、**没有写的节点**（`writable` 空，只有 `output` 豁免）。非空 ⇒ 弹 `[data-save-warning]`（草稿不动、盘上不写），分段 `[data-warning-kind="unused-state|node-no-reads|node-no-writes"]`，条目 `[data-warning-code="<code>"]` / `[data-warning-node="<id>"]`；`[data-warning-cancel]` 只关层，`[data-warning-save]` 走**与原来完全相同**的写盘路径。零警告 ⇒ 直接保存。警告**永远不进** `cardIssues`、**永远不阻止保存**，也不持久化（下次保存重算）；卡模式与存档模式同一套。
- 右栏 `[data-prompt-list]`：每块 `[data-prompt-block="<id>"]`（点击选中，带 `data-selected`）、`[data-prompt-name]`、`[data-delete-prompt]`（裸 `×`）；`[data-add-prompt]`（裸 `+`，新 id 由创建方生成并当场选中）；选中节点时普通块有 `[data-prompt-read][data-prompt-id="<id>"]`（带 `data-on`，切换 `reads`），`pre-inject` 块换成 `[data-prompt-inject]`（文案【注入】、同样带 `data-on`，点击发同一个 `toggle-read`）；没选节点时两个开关都不出现；右栏没有输入框。
- **固定块两块**（`isPinnedPrompt`：`opening` + `pre-inject`）：位置钉在 `prompts[0]` / `prompts[1]`，**不给 `[data-delete-prompt]`**，**不是拖源**（没有 `[data-prompt-drag]` / `draggable`），别的块也**不能被插到它们前面**。`pre-inject` 的开关是**每节点独立**的【注入】（`[data-prompt-inject]`，文案 `editor.inject` = 注入、`data-on` = 当前节点 `reads` 含不含 `pre-inject`；点击只翻当前节点的 `reads`），**不再渲染普通读眼睛**（`[data-prompt-read][data-prompt-id="pre-inject"]` 恒为 0）；`opening` 照旧有读眼睛（它同时还是历史块的开场白）。删按钮不渲染之外，编辑器的删除流程自己也挡一道（`isPinnedPrompt` ⇒ 不弹确认、不删）。
- **右栏拖拽换序（2026-11-29；2026-12-08 加 `pre-inject`）**：可拖的块带 `[data-prompt-drag="<id>"]`；`opening` / `pre-inject` **不是拖源**（没有钩子），别的块也**不能被插到它们前面**。整个 `prompts` 数组换序、落点按**目标块中线**判 `before` / `after`，**id 与正文一字不动**。**落到 `opening` 后面 = 落到两块固定块之后**（`pre-inject` 钉在开场后面，普通块不能落在两者中间；实现取两块里靠后那一块的下标 + 1）。卡模式与存档模式都可拖（提示词顺序不是结构）。**被拒（拖 `opening` / `pre-inject`、插到它们前面、自己拖自己、目标不存在）⇒ 中文 `E_VALIDATION`、零写入**；合法性预判用 `canReorderPrompt`（与 `reorderPrompt` 同一份规则，供 UI 判 `dragover` / `dropEffect`）。
- 每张卡都有一块 `id: 'opening'`（标题「开场」）与一块 `id: 'pre-inject'`（标题「前置注入」）：新建卡自带、示例卡也各有一份；右栏两块都不给 `[data-delete-prompt]`。
- **保存 / 撤销 / 重做**：编辑只改内存草稿，顶栏 `[data-save-card]` 才校验 + 落盘。校验不过 ⇒ **不写盘**、草稿保留、中文错误清单 `[data-save-errors]`（每条 `[data-save-error]` 带 `data-save-error-code`，点了选中那一格）；成功 ⇒ 写盘 + `[data-save-ok]` 提示，**提示 3 秒后自动消失**（再保存重新计时）。清单来自 `cardIssues`（状态树 + 链的规矩）。顶栏这一组**按文档顺序**是 `[data-save-ok]` → `[data-save-card]` → `[data-undo]` → `[data-redo]`（成功提示在保存左边，撤销 / 重做挨着保存右边）。**撤销 / 重做**：两摞有界的卡深拷贝栈；每次草稿改动前压入撤销栈，**任何新改动清空重做栈**；**保存不清空两摞栈**。点 `[data-undo]` 把当前卡压进重做栈、弹出撤销栈上一份；点 `[data-redo]` 反过来。没有历史时按钮 `disabled`（打开编辑器两个都 disabled）。撤销 / 重做都把草稿标记为脏（`dirty`）、**立刻收起** `[data-save-ok]` 与错误面板，但不写盘。**`Ctrl+Z`** = 撤销，**`Ctrl+Y` / `Ctrl+Shift+Z`** = 重做（焦点在 `input` / `textarea` / `select` / `contentEditable` 里时不抢浏览器自己的撤销，确认层开着时不响应）。**任何草稿改动**（名字 / 备注 / 类型 / 初始值 / 眼睛 / 提示词 / 节点字段）也**立刻收起** `[data-save-ok]`（不等 3 秒）。
- **确认**：删状态元素、删公共提示词都先弹 `[data-confirm]`（`[data-confirm-ok]` 才真删，`[data-confirm-cancel]` 取消 = 草稿一个字不动）；有未保存改动点 `[data-back]` 也先确认（取消 = 留在编辑器）。
- 不挂教程提示：中栏空态、没有预设时、设置页没有预设时、首页改名框上都没有 `.hint` / 教程文案。
- 只按 id 校验目标卡：`#/edit/:cardId` 用 `loadCardById()` 打开 —— 盘上别的坏卡不挡；目标自己坏了照样中文 `E_VALIDATION`；保存时只替换这一张（`saveCardsLoose()`），盘上别的卡（含坏卡）原样保留。
- 存档模式 `#/edit-save/:saveId`（同一份 `EditorPage`）：编辑目标是这一份存档的 `cardSnapshot`（深拷贝）与 `save.nodeModels`，写回只替换存档后端里那一行（`saveSavesLoose` 只交变化的记录）、`tg2.cards` 一个字节不动；**结构锁死** —— 没有 `[data-add-state]` / `[data-add-child]` / `[data-delete-state]`（不渲染，不是禁用）、没有节点增删排序（细条不渲染 `[data-node-add]` / `[data-node-remove]` / `[data-node-drag]`，`saveWarnings` 照常适用）、卡名不改，其余字段（名字 / 备注 / 提示词块 / 节点名字 / 节点提示词 / 历史轮数 / 眼睛 / 模型预设）照常可改；**初始值整块不渲染**（存档模式不显示也不判初始值，当前值住在 `save.tree`）。保存时校验**新的快照容得下这一份存档的当前树**（`saveTreeIssues`：每条值路径都还在、值仍合类型与上下限，**不判初始值**），再看 **ref 定义只许放宽**（2026-11-29 补充契约 §4，`refChangeIssues(save.cardSnapshot, draft, save)`）：改 `refSource` / `refFields` / ref 类型 / 子元素 schema ⇒ 拒绝；**移除 `refFilter` 永远允许**，新增或改筛选字段 / 值要当前每一条引用仍满足（ref 没有 `min` / `max`，所以没有「放宽 / 收紧数量」那一族）—— 拒绝消息点名**存档 id / 引用元素 / 当前值 / 新约束**，不写盘、草稿保留；卡模式（活卡）**不并入这份清单**（改活卡只影响新存档）。不兼容 ⇒ 不写盘、草稿保留、错误点名路径；卡模式仍按整卡（含初始值）校验。存档写盘是 Promise ⇒ 这里 await，写失败按硬错误显示、草稿不标干净。
- 存档模式打开时 `save.nodeModels` 缺省先按卡级映射显示，玩家真改了某一格才把整片写进存档（不迁移、不补写）；模型映射不属于卡草稿，所以它**即时写**（卡模式写 `tg2.nodeModels`，存档模式只换 `save.nodeModels`、快照不动）。
- 控件 / 行高：`--control-h: 28px` 用于 button / input / select / `.icon` / `.chip` / 工作流 `.node`；`--row-h: 36px` 用于 `[data-prompt-block]` / `[data-state-item]` / 首页卡行 / 存档行 / 设置页预设字段行；行内控件仍 28 且垂直居中；多行编辑器不在这一档（行动输入 44 / 节点提示词 120 / 提示词正文 160）。
- **输入框聚焦样式统一（阶段 7 小项）**：所有单行文本 / 数字输入框共用一条全局规则 —— 默认 `border: 1px solid var(--line-strong)`，聚焦时 `border: 2px solid var(--accent)`（`outline: none`；勾选框不参与）。`box-sizing: border-box` + 单行控件固定 28 ⇒ 加粗的边框吃进去，**聚焦不引起布局跳动**；首页改名输入框 / 节点「调用重试次数」/ 面板名字输入框三处同一条（改名中的行本身不带选中深底，只留输入框的聚焦边框）。
- 圆角只有 `--radius: 6px`（button 与 `.chip` 共用）；读 / 写 chip 三处（状态树、细条上游、右栏提示词）共用 `.chip`：关着也有底色（`--panel-2`）与边框，开着 = 深底浅字（浅色主题 `--active-bg` #927049 / `--active-ink` #fff、字重 600，深色主题反过来用 `--accent` / `--accent-ink`）、边框 `--accent`；悬停只换边框、不铺底色；高度 `--control-h`；文字「读 / 写」保留；按钮 / chip 里不再有 999px 或 3px 档。
- 判据：`panel-chrome.spec.js` / `editor-panels.spec.js` / `node-models.spec.js` / `node-name.spec.js` / `controls.spec.js` / `save-editor.spec.js` / `editor-columns.spec.js` / `active-styles.spec.js` / `panels.spec.js`。

### 8.3 对话页

- 结构：`[data-story]` → 输入区 `[data-action-input]`（textarea）+ `[data-send]`；**没有封面、没有开始按钮**（`[data-cover]` / `[data-start]` 不存在）；第一段是 `cardSnapshot.prompts` 里 `id === 'opening'` 那一块的正文，它后面才是历史回合与正在流的正文。
- 只按 id 校验目标存档：`#/play/:cardId/:saveId` 用 `loadSaveById()` 打开 —— 盘上别的坏存档不挡；目标自己坏了（或它的 `cardSnapshot` 坏了）照样中文 `E_VALIDATION`；回合结果写回时只替换这一份（`saveSavesLoose()`），盘上别的存档（含坏存档）原样保留。
- **跑的一律是 `save.cardSnapshot`**（不是 `tg2.cards` 里那张现卡）：改卡只影响之后新建的存档，旧存档按它冻结时的那张卡跑。
- 故事流：每条 `action` 一个 `[data-line="action"]`，每条 `narration` 一个 `[data-line="narration"]`；**只有 `output` 节点的文本进故事流**（`opening` 是卡上的静态正文，不是引擎事件）。
- **三栏布局 · 左右显示面板**（阶段 7 契约 §5；`PlayPage.vue` + `PanelBlock` / `PanelNodeView`）：页面主体是 `[data-panel-side-col="left"]` · `[data-player-center]`（中栏，原来那一整列：故事流 / 输入 / 发送 / 停止 / 每轮详情）· `[data-panel-side-col="right"]`，中间各一条 `[data-player-splitter="left|right"]`。左栏渲染 `cardSnapshot.panels.left`、右栏 `panels.right`，**各自按数组顺序从上到下**，每块一个 `[data-panel-block="<id>"]`（标题 `[data-panel-title]` = name，空 name 回退「面板」；内容在 `[data-panel-body]` 里滚）。**面板正文里的块行顺序 = 这一份存档的 `panelOrder[面板 id] ?? 卡的 blockOrder`**（§2.1 / §2.2），与 `items` / 状态树无关。**游戏页也能拖块行**：`PanelBlock` 传 `sortable`，块行带 `data-panel-row` / `data-panel-row-parent` / `draggable` 与同一个落点线；拖完只写这一份存档的 `panelOrder`（`persistSave` 一次落盘：卡快照 / `tree` / `events` / 回合数一个字不动），扁平列 / 标量行照旧拖不动。`[data-panel-block]` 在侧栏里**只表示面板本身**（一行一块）—— 块行用 `data-panel-row`，两个钩子不同名，宽选择器（`[data-panel-block]`）才不会被行混进来。**某一侧没有面板 ⇒ 那一侧与它的分隔条都不渲染**，中栏直接扩过去（两边都空 = 单栏）；面板是只读展示，不参与状态写入。值一律读 **`save.tree`**（玩家当前状态，不是 `initialTreeOf`），渲染模型与编辑器预览同一个（§2.1 的面板渲染模型）。**相邻的顶层块之间一条水平分隔线**（`border-top: 1px solid var(--line)` + 4px 上内边距，挂在 `PanelNodeView` 根元素的 `.panel-node` 上，选择器只认 `.panel-body` 的**直接孩子**）：第一块上方没有线，嵌套记录 / 分组（`.record-children` / `.group-body`）里没有第二条线；空面板的「无」照旧。
- **左右栏可拖宽**（`usePlayerColumns`）：默认左 300 / 右 300；拖左分隔条往右 = 左栏变宽、拖右分隔条往左 = 右栏变宽，另一侧一个字不动，中栏恒为余量。夹取：左右各最小 **180**，**中栏 ≥480**（视口真的不够时先压侧栏到 180，中栏才可能低于 480）；宽度存 `tg2.settings.playerColumns`（本机设置，不进卡 / 不进存档），松手落盘、刷新保留。拖动过程中实时改宽度（扁平容器的宽 / 窄形态、面板高度夹取都跟着变，不等松手）。
- **侧栏高度水填**（`[data-panel-body]` 为滚动区）：每侧按自然高从上到下排；总和 ≤ 可用高度 ⇒ 全部自然高；超了 ⇒ **按需要夹**，保证**总和 ≤ 可用高度**且**每块 ≤ 自己的自然高**（从最高的一块开始：前 n 块夹到同一高度 `(可用 − 其余自然高之和) / n`，取刚好放得下的最小 n；例：`[300, 200, 100]`、可用 420 ⇒ 160 / 160 / 100，`[300, 100, 100]`、可用 420 ⇒ 220 / 100 / 100 —— 夹的是「放得下」所需的那些，不为了等高去浪费可用高度）；被夹的块**在面板内部滚动、标题始终可见**；全部都要夹到低于最小可读高度（80px）⇒ 每块 80px、侧栏整体滚动。窗口 resize / 拖栏宽 / 面板增删 / 内容变化都重算，左右各自独立。实现把水填结果换算成每块的 **flex-shrink 系数**（缩多少由浏览器排版执行，容器一长高就自动回到自然高）；脚本量到自然高之前，首帧由 CSS 默认的 `flex-shrink` 先挡住溢出。
- **扁平容器的响应式**：宽态每条记录一列（列内键值 / 自身值 + 字段同排、`white-space: nowrap`；结构体记录在自身值前显示 `ownName`，字典记录显示 `keyName`+键值）；整行放不下时**列换行成多行**（`.flat.columns { flex-wrap: wrap }`），不是每条记录一行的 `stacked`；只有可用宽度窄于 `recordWidth`（最宽的一条记录都放不下）才切成 `stacked`（每条记录一块、记录纵排，块内正常折行）。`[data-panel-layout="columns|stacked"]`、`[data-panel-record]`、`[data-panel-field]` 给判据；不截断、不横向滚动。切换在拖动过程中实时发生。
- 判据：`play.spec.js` / `prompt-history.spec.js` / `stream-abort.spec.js` / `errors.spec.js` / `reasoning.spec.js` / `snapshot.spec.js` / `node-tools.spec.js` / `panel-display.spec.js`。
- 版式：行动与叙事左对齐、同一字号、没有气泡底；每个块之间（含 trace 卡片）`border-top: 1px dashed`。
- 顶部：`[data-turn]`（**测试钩子**：`textContent` 恰好是回合数，纯阿拉伯数字；**视觉隐藏**，不占页栏位置）、`[data-status]`（**唯一可见的回合显示**：存档 `turn > 0` 时可见，文字同时含 `已保存` 与 `第 N 回合`；`turn === 0` 可以为空）、`[data-back]`。页栏里不许再有第二处可见回合文字（可见的裸回合数字也算）。
- 发送：`[data-send]` / 回车 ⇒ **立刻**把这一句行动当 `[data-line="action"][data-pending-action]` 挂到故事流末尾（乐观副本，排在本回合 trace 之前）；同一时刻清空输入框、禁用输入、显示 `[data-stop]`、清掉上一回合的流式正文。
- **生成行整回合都在**（`generating = running`，不再首字到达就消失）：行动下面一行 `[data-generating]`，行内是「生成中……」文案（`play.generating`）、`[data-generating-elapsed]`（`play.generatingElapsed`「已用 {seconds} 秒」）与 `[data-progress-ring]`。计时从发送 / 重发起每 **250ms** 更新一次、回合结束（成功 / 停止 / 出错）与离开页面清掉并归零。进度圈：`role="progressbar"` + `aria-valuemin="0"` / `aria-valuemax="100"` / `aria-valuenow`，`aria-label` = `play.generatingProgress`「节点进度 {percent}%」，`data-progress` = **0..100 的整数**；圆环直径 **16px**，扇形由 `conic-gradient` 按 `data-progress` 画（0% 只有轨道、100% 整圈 accent）。进度 = 引擎已发出 `trace` 的节点数 / `save.cardSnapshot.chain.length`（节点完成只认 `trace`，**与详情展开状态无关**），起点 0、封顶 100。首字到达后行仍挂着，流式正文 `[data-line="narration"]` 长在它**下面**（两者同时出现），行动气泡留着；那一轮展开着详情时 trace 卡片照常按节点顺序出现，`[data-generating]` 只有一行，`running` 一结束整行撤掉。
- 回合成功 ⇒ **先校验 `result.save`、再写回存档后端（并 await 它），写盘成功之后才更新内存与界面**：撤掉乐观副本（`save.events` 里已有这条 `action`，不许出现两个气泡）、隐藏 `[data-stop]`、恢复输入、更新 `[data-turn]` 与 `[data-status]`；校验不过 / 写盘失败 ⇒ 整回合按出错处理，`[data-turn]`、故事流与内存 `save` 都停在上一回合。
- 停止：点 `[data-stop]` ⇒ 中止本轮、丢弃本轮半截文本与乐观行动（故事流回到本轮开始前）、恢复输入、把刚才那句放回 `[data-action-input]`（输入框仍为空时才放）、存档不变。
- 出错：`[data-error]` 出现，`[data-error-code]` = 错误码字符串、`[data-error-next]` = 下一步中文；乐观气泡撤掉、刚才那句放回输入框（仍为空时才放）、**存档只多一格 `failedTurn`**（`turn` / `tree` / `events` 不动）、界面不白屏、不丢卡。
- 失败回合槽：失败时把 `{ action, at, error: { code, message, nextStep }, events: 这次收到的 trace / turnStats, text: 已收到的半截正文 }` 写回存档后端；刷新 / 重开 ⇒ 输入框从 `failedTurn.action` 回填。失败回合有自己的 `[data-failed-details-toggle]`（`data-on` / `aria-expanded`，文案「展开详情 / 收起详情」，**默认收起**）：默认 `[data-failed-turn]` 不渲染，点开才有 `[data-failed-action]` / `[data-failed-error]` / `[data-failed-next]` / `[data-failed-text]`（逐节点读数复用 `[data-trace]` / `[data-turn-stats]`）；它与故事流里每一轮的详情各管各的，也不读任何全局开关。重发前先摘掉旧槽：成功回合不带 `failedTurn`，再失败就替换这一格（新槽重新收起）。
- **编辑中间行动 / 回退重发（2026-11-29）**：时间轴上每条 `action` 气泡带一颗 `[data-action-edit]`。点它 ⇒ **该条 action 气泡原位变成编辑态**：那一行仍是 `[data-line="action"]`，里面换成 `[data-action-edit-input]`（textarea：**全宽 `width:100%`、`min-height:120px`、不加左右外边距**，可纵向拉伸）与 `[data-action-resend]`「重发」/ `[data-action-cancel]`「取消」；**不使用屏幕底部输入框**。「取消」⇒ 该条恢复为原 action，会话历史与存档**一个字节不动**。「重发」⇒ 先弹警告窗 `[data-edit-warning]`，文案**逐字** = `play.editWarning`「此轮之后的所有游戏记录都会被清除」；警告窗取消 ⇒ 保持编辑态（刚改的字还在）、什么都不写；确认 ⇒ **覆盖式重来**：取 `save.snapshots` 里 `turn === N` 的那一条，按 `turn = N − 1`、`tree = 深拷贝(snapshot.tree)`、`events = events.slice(0, snapshot.eventCount)`、清 `failedTurn`、删除该快照及之后所有快照还原（先写盘），然后用新行动重跑第 N 轮；成功后把新的第 N 轮快照重新推入。`cardSnapshot` / `nodeModels` / 存档设置不动；不保留分支。
- **没有快照就不能回退**：第 1 轮的快照 = 开场后、第一次行动前的树；**旧存档**（没有 `snapshots`）或已被 50 条上限挤掉的轮次 ⇒ `[data-action-edit]` 禁用（`disabled`）并把 `title` / `aria-label` 指到 `play.editUnavailable`（说明「旧存档，或快照已被最近 50 轮的记录挤出」）。
- 每轮详情（**没有全局调试开关、没有右侧调试面板**，`[data-debug-toggle]` / `?debug=1` / `debugEnabled` / `[data-debug]` / `[data-debug-node]` / `[data-debug-prompt]` / 旧表头 `[data-turn-ms]` 都不存在）：故事流按 `save.events` 顺序排成时间轴；`action` / `narration` **永远在**；`trace` 卡片**只属于展开详情的那些回合**（收起 = 不进 `items` / 不在 DOM，不是 `display:none`）；`turnStats` **永远在**（紧凑一行：回合 / 总 token / 总耗时 / t/s，另挂这一轮自己的详情按钮）。**一回合的 DOM 行序固定为 `action` → `turnStats` → `trace` 卡片（展开时）→ `narration`**：事件流里 `turnStats` 本来排在回合最后，页面按最近那条 `action` 定位，把它插到行动之后（没有行动 ⇒ 追加）。
- 开关：`[data-turn-details-toggle][data-details-turn="<n>"]`（带 `data-on` 与 `aria-expanded`，文案「展开详情 / 收起详情」）挂在**那一轮的 `[data-turn-stats]` 行里**，只有这一轮真有 `trace` 才出现；**回合号走独立的 `data-details-turn`，页栏那颗 `[data-turn]` 仍是全页唯一的回合数读数**。点它只翻这一轮的回合号（页面内 `Set<number>`，不写盘、刷新回到全部收起；**倒回第 N 轮重发 / 重跑时只保留 `<= N` 的展开状态** —— 之后重跑出来的回合默认收起）。正在生成的那一轮按钮挂在 `[data-generating]` 行里，`data-details-turn` = `save.turn + 1`，**第一张 trace 之前就可见**，展开后新到的 trace 实时进 DOM；回合完成时这颗按钮回到那一轮的合计行、展开状态保持，下一回合默认收起。没有「全部展开 / 全部收起」。加载旧存档后点开某一轮也要显示历史回合的 trace（读数来自 `save.events`，不是内存里那一回合）。
- trace 卡片：`[data-trace][data-trace-node="<id>"][data-trace-turn="<n>"]`，内含 `[data-trace-name]` / `[data-trace-type]` / `[data-trace-prompt]`；有思考时 `[data-trace-thinking]`；有工具调用时 `[data-trace-tools]`（每条 `[data-trace-tool]`，带执行结果的那条还有 `[data-trace-tool-result]`）；有正文时 `[data-trace-output]`；脚注 `[data-trace-tokens]` / `[data-trace-tps]` / `[data-trace-ms]` / `[data-trace-retry]` / `[data-trace-preset]`（`data-trace-retry` = `attempts.length - 1` 的「重试 N 次」）；**空段不画空框**。
- 合计行：`[data-turn-stats][data-turn-stats-turn="<n>"]`，内含 `[data-turn-stats-turn]` / `[data-turn-stats-tokens]` / `[data-turn-stats-ms]` / `[data-turn-stats-tps]`；没有用量 / 速率时写「没有用量 / 没有速率」，不拿 0 冒充。

### 8.4 设置

- 主题选项按钮 `button[data-theme="light"]` / `button[data-theme="dark"]`（带 `aria-pressed`）：点击切换，写 `tg2.settings.theme`，刷新保留；`document.documentElement` 上也要有 `data-theme`（**所以选按钮必须带 `button`**，否则撞 `<html>`）；开着 = 深底浅字（`--active-bg` / `--active-ink`）+ 字重 600、边框 `--active-ink` 悬停压到 `--accent`，关着 = `--panel` / `--ink`；判据 `v2/e2e/settings-options.spec.js`。
- 流式开关**在每条预设自己那一行**（见下一条），设置页没有全局的 `[data-setting-streaming]`。
- 预设列表 `[data-preset-list]`，每条 `[data-preset="<id>"]`：`[data-preset-name]` / `[data-preset-baseurl]` / `[data-preset-model]` / `[data-preset-key]` / `[data-preset-reasoning]` / `[data-preset-streaming]` / `[data-delete-preset]`；`[data-add-preset]` 新增；改动即时落盘 `tg2.presets`。
- `[data-preset-streaming]`：`input[type=checkbox]`，在**第三行、`[data-preset-reasoning]` 紧右边**，带可读 label（`label` 里包着它 + 文案 `settings.streaming`）；`:checked` = **生效值** `preset.streaming ?? legacyStreaming ?? false`（`legacyStreaming` = 设置页读到的旧全局 `Settings.streaming`；预设显式 `false` 仍然不勾）；`change` 只写**这一条**预设的 `streaming`（布尔，显式 `true` / `false`），不写 `tg2.settings`；默认不勾；判据 `v2/e2e/settings.spec.js`。
- 默认两条**本地**预设，只在新装（`tg2.presets` 这个键不存在）时由 `main.ts` 写一次，顺序固定（两条都 `streaming: false`）：

| #   | id                  | name              | model             | baseUrl                       | apiKey | reasoning | streaming |
| --- | ------------------- | ----------------- | ----------------- | ----------------------------- | ------ | --------- | --------- |
| 1   | `p-deepseek-flash`  | `deepseek-flash`  | `deepseek-flash`  | `https://api.deepseek.com/v1` | `''`   | `medium`  | `false`   |
| 2   | `p-deepseek-v4-pro` | `deepseek-v4-pro` | `deepseek-v4-pro` | `https://api.deepseek.com/v1` | `''`   | `off`     | `false`   |

- `name === model`；Key 必须是空串（不许预置任何 Key）；`[data-preset-key]` 是 `password` 输入框。
- 两条都可改可删、只住本机；**删光了就是 `[]`**（不是「没有键」）⇒ 不许每次打开又长回来；判据 `v2/e2e/settings.spec.js`。

### 8.5 响应式与横屏

- 桌面最小 1280×720，兼容 16:9 / 16:10 / 4:3 / 21:9，最大 4K；**任何档位不许横向溢出**。
- 手机竖屏（`(max-width: 767px) and (orientation: portrait)`）⇒ `[data-landscape-overlay]` 可见，含中文「请横屏使用」与 `[data-landscape-retry]`（点击尝试 `screen.orientation.lock('landscape')`，失败后显示 `[data-landscape-hint]` 中文提示手动旋转）。
- 横屏（如 844×390）⇒ 遮罩不可见，页面可交互（同一套布局，不是「手机档布局」）。

## 9. 测试与钩子

### 9.1 命令

| 命令                    | 作用                                                                          |
| ----------------------- | ----------------------------------------------------------------------------- |
| `npm run v2:test`       | vitest 跑 `v2/tests/**/*.test.js`（node 环境，被测模块是 `src/core/**/*.ts`） |
| `npm run v2:test:watch` | 同上，watch                                                                   |
| `npm run v2:typecheck`  | `vue-tsc --noEmit -p v2/tsconfig.json`                                        |
| `npm run v2:build`      | `v2:lines` 后 `vite build --config v2/vite.config.mjs`，产物进根 `dist/`      |
| `npm run v2:e2e`        | Playwright 跑 `v2/e2e/**/*.spec.js`（构建根 `dist/` + `vite preview`）        |
| `npm run v2:dev`        | `vite --config v2/vite.config.mjs`                                            |
| `npm run v2:lines`      | `v2/` 手写文件 800 行闸（按 LF 数；`scripts/check-lines.mjs`）                |
| `npm run v2:stories`    | 构建 Storybook 后跑组件故事巡检                                               |
| `npm run v2:visual`     | 整页像素基线（chromium，`maxDiffPixelRatio` 见配置）                          |

- 配置在 `v2/vitest.config.mjs` / `v2/playwright.config.mjs` / `v2/playwright.stories.config.mjs` / `v2/playwright.visual.config.mjs` / `v2/tsconfig.json` / `v2/vite.config.mjs`。
- `v2/vite.config.mjs` 里的 `root` 必须显式写成 `v2/`；`build.outDir` 相对 `root` 解析：`root: v2/` + `outDir: '../dist'` 落在仓库根的 `dist/`。

### 9.2 测试用的数据与状态

- 单测**不许发真网络请求**（`E_PROVIDER` 那条用 `http://127.0.0.1:1` 立刻拒连）；单测文件写成 `.js`（vitest 直接跑，**不进 `vue-tsc`**），类型由 `v2:typecheck` 收口。
- e2e 用 `provider: 'mock'` 的预设（§7）；真 provider 路径用 `page.route` 拦接口，种子数据走 `addInitScript` 写 `tg2.*`，不 import 产品模块、不联外网、不往仓库塞卡文件。
- 组件行为由 e2e 的 `data-*` 钩子钉（§8）；真需要组件级单测时在 `v2/tests/` 里加 `// @vitest-environment jsdom` 的文件；夹具自检 `fixtures.selfcheck.test.js` 是正控。

### 9.3 中文文案住在 `.json`（提交钩子的硬约束）

- `.githooks/checks/ascii.mjs` 对 `\.(ts|tsx|vue|css|html|js|mjs|cjs)$` 查非 ASCII（注释除外）；`^src/locales/` 只匹配旧站根目录，照不到 `v2/src/locales/`；`.json` 不在被查扩展名里。
- **所有中文文案**（界面、错误 `message` / `nextStep`、默认名）写在 `v2/src/locales/zh-CN.json`，形如 `{ "home.empty": "还没有游戏卡" }`；代码里只出现 key（`t('home.empty')`），`.vue` 模板也用 `{{ t('key') }}`。
- `.ts` / `.vue` / `.html` / `.css` / `.js` 里不许出现中文字面量（含 `index.html` 的 `<title>`），注释除外；测试源码 `v2/tests` / `v2/e2e` / `v2/stories` 已豁免，中文断言用 `[\u4e00-\u9fff]` 判有中文、不抄文案。

### 9.4 判据清单

| 验收 / 行为                                                                                                                         | 判据                                                                                                                                 |
| ----------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| 空态 / 删空后仍可用                                                                                                                 | `v2/e2e/empty.spec.js`                                                                                                               |
| 首次打开种「晨风镇」/ 删了不复种                                                                                                    | `v2/e2e/sample.spec.js`                                                                                                              |
| 新装默认两条预设（顺序 / name=model / Key 空 / streaming:false / 每条预设自己的流式开关）                                           | `v2/e2e/settings.spec.js`                                                                                                            |
| 建卡 → 编 2 元素 + 初值 + 2 提示词 → 存档 → 3 回合 → 刷新还在                                                                       | `v2/e2e/loop.spec.js`                                                                                                                |
| 眼睛控制提示词拼装                                                                                                                  | `v2/e2e/eyes.spec.js` + `v2/tests/prompt.test.js`                                                                                    |
| 前置注入：新卡默认三个节点都开 / 1.1.0 卡一次性升级（有块、reads 空、无标记 ⇒ 补 reads + 标记）/ 标记 true 的关状态不再打开（幂等） | `v2/tests/pre-inject-toggle.test.js` + `v2/tests/pre-inject.test.js`                                                                 |
| 前置注入：按节点开关的请求体 `messages`（开的节点 system + user、关的只有 user；正文为空只有 user）/ 重试与流式同一条件             | `v2/tests/provider-pre-inject.test.js` + `v2/e2e/pre-inject.spec.js`                                                                 |
| 前置注入：右栏固定块（无 ×、不可拖、【注入】开关默认开、可关可再开、别的节点不受影响）、正文可编辑保存、旧卡打开即出现              | `v2/e2e/pre-inject.spec.js`                                                                                                          |
| 改卡后旧存档仍能跑                                                                                                                  | `v2/e2e/snapshot.spec.js`                                                                                                            |
| 四类比例 + 4K 不溢出 / 手机竖屏遮罩                                                                                                 | `v2/e2e/responsive.spec.js`                                                                                                          |
| 三栏可拖 / 细条固定 / 双击恢复 / 刷新保留                                                                                           | `v2/e2e/editor-columns.spec.js`                                                                                                      |
| 编辑器面板标题 / 无教程提示 / S0–S3                                                                                                 | `v2/e2e/editor-panels.spec.js` + `v2/e2e/panel-chrome.spec.js`                                                                       |
| 控件 / 行容器两档高度                                                                                                               | `v2/e2e/controls.spec.js`                                                                                                            |
| 读 / 写 chip 与选中态 token                                                                                                         | `v2/e2e/active-styles.spec.js` + `v2/e2e/list-styles.spec.js`                                                                        |
| 首页列表 / 改名 / 删除确认 / 三态                                                                                                   | `v2/e2e/lists.spec.js` + `v2/e2e/list-styles.spec.js`                                                                                |
| 存档编辑器（快照 / 结构锁死 / 节点改名）                                                                                            | `v2/e2e/save-editor.spec.js` + `v2/e2e/node-name.spec.js`                                                                            |
| 非法卡 / 非法存档逐项标记、按 id 只校验目标                                                                                         | `v2/tests/invalid-items.test.js` + `v2/e2e/invalid-items.spec.js` + `v2/e2e/invalid-snapshot.spec.js` + `v2/e2e/orphan-save.spec.js` |
| 存档迁 IndexedDB：迁移 / 只写变化的记录 / 100 回合 / 写失败报中文                                                                   | `v2/tests/save-store.test.js` + `v2/tests/storage.test.js`                                                                           |
| 旧格式卡 / 不迁移                                                                                                                   | `v2/tests/chain.test.js` + `v2/e2e/old-data.spec.js`                                                                                 |
| 流式可停止 / 错误中文 / 思考                                                                                                        | `v2/e2e/stream-abort.spec.js` + `v2/e2e/errors.spec.js` + `v2/e2e/reasoning.spec.js`                                                 |
| 每轮详情：trace / turnStats 落盘、按轮展开 / 收起（不写盘、刷新全收起）、生成中回合的按钮与实时 trace、失败回合自己的详情           | `v2/e2e/turn-details.spec.js` + `v2/e2e/play.spec.js` + `v2/e2e/failed-turn.spec.js` + `v2/tests/engine.test.js`                     |
| 生成中计时 + 节点进度圈：整回合都在 / 计时从 0 起并增长 / 进度按 `trace` 计数（与详情展开状态无关）/ 成功·停止·出错后撤掉           | `v2/e2e/play.spec.js` + `v2/e2e/generating-progress.spec.js`                                                                         |
| 模型不进卡 / 逐节点解析 / 缺预设即报错 / 删卡不删映射                                                                               | `v2/tests/engine.test.js` + `v2/e2e/node-models.spec.js`                                                                             |
| 错误码五条都有中文 + 下一步                                                                                                         | `v2/tests/errors.test.js`                                                                                                            |
| 夹具自身合法性（正控：夹具坏了下面每条红都不可信）                                                                                  | `v2/tests/fixtures.selfcheck.test.js`                                                                                                |
| 库址条六屏                                                                                                                          | `v2/e2e/repo-url.spec.js`                                                                                                            |
| 状态树 v5：形状 / 编号 / 深度 / 五类型 / 时间 / 扁平值 / 增删重排                                                                   | `v2/tests/state-shape.test.js` + `state-tree.test.js` + `state-time.test.js` + `state-fixtures.selfcheck.test.js`                    |
| 初始值归根：根 initial 的形状 / 派生 / 增删换类型同步 / 校验                                                                        | `v2/tests/root-initial.test.js` + `v2/e2e/root-initial.spec.js`                                                                      |
| 公历三模式：格子 / 单位 / 年份规则 / 显示 / 推进 / 换模式 / 校验                                                                    | `v2/tests/time-modes.test.js` + `v2/e2e/time-modes.spec.js`                                                                          |
| 时间推进单位只由模式决定（无颗粒度字段）                                                                                            | `v2/tests/time-units-by-mode.test.js` + `v2/e2e/advance-time-negative.spec.js`                                                       |
| 时间编辑页：类型行 = 模式、节日勾选单行 / 自定义外观                                                                                | `v2/e2e/time-editor.spec.js`                                                                                                         |
| 根初始值子树：编号 / 名字 / 值 / 缩进 / 容器本体 `1.1` / `min~max`                                                                  | `v2/e2e/initial-subtree.spec.js`                                                                                                     |
| 现代节日（国际 / 现代中国）+ 提示词里的 `节日：` 行                                                                                 | `v2/tests/holidays.test.js`                                                                                                          |
| 中国传统节日（1900–2100 有界表 / 闰月不算 / 表外静默）                                                                              | `v2/tests/traditional-holidays.test.js`                                                                                              |
| 节日进提示词（勾选 ⇒ 一行；天数模式没有节日）                                                                                       | `v2/e2e/holidays.spec.js`                                                                                                            |
| 状态段的提示词投影（父 JSON / 叶子 / 时间 / 不输出形状表）                                                                          | `v2/tests/prompt-state.test.js`                                                                                                      |
| 节点重试次数：校验 0..10 / 原子尝试 / 错误块 / trace.attempts / 编辑器落盘 / 调试卡「重试 N 次」                                    | `v2/tests/retry.test.js` + `v2/tests/retry-schema.test.js` + `v2/e2e/node-retry.spec.js` + `v2/e2e/trace-retry.spec.js`              |
| 晨风镇 v5 资产 + 初始值展开                                                                                                         | `v2/tests/sample-card-v5.test.js`                                                                                                    |
| 编辑器状态树（`.0` 不出行 / 三态 / 第 5 层 / 加孩子 / 保存与 5 类拦截）                                                             | `v2/e2e/state-tree.spec.js`                                                                                                          |
| 数组：容器 / 字段引用权限、整表 / 整列写、读投影、可写两行                                                                          | `v2/tests/array-*.test.js` + `v2/e2e/array-field-eyes.spec.js`                                                                       |
| 数组换类型：→ 文字 / 数字 / 下拉（首项铺进孩子 + 自己的 `.0` + 确认）· 不做 array⇄time · array→array no-op                          | `v2/tests/array-conversion.test.js` + `v2/e2e/array-conversion.spec.js`                                                              |
| 数组 item 卡：删除按钮与第一字段同一行（无空白首行）· 整数格 `min~max`                                                              | `v2/e2e/array-conversion.spec.js`                                                                                                    |
| 数组字段换类型：逐 item 套 6 型矩阵（0 项 ⇒ 只改 schema）；有损失时确认层                                                           | `v2/tests/array-field-scalar-conversion.test.js` + `v2/e2e/array-field-conversion.spec.js`                                           |
| 非时间元素类型下拉六档（无 time / 无 object）· 键元素只列三档 · 时间行模式选择器                                                    | `v2/e2e/type-options.spec.js`                                                                                                        |
| 撤销 / 重做：顶栏顺序 / 无历史禁用 / Ctrl+Z / Ctrl+Y / Ctrl+Shift+Z / 新改动清重做 / 保存不清洁 / 脏与提示                          | `v2/e2e/undo-redo.spec.js`                                                                                                           |
| 工作流节点：增删 / id 与默认字段 / 换序（输出固定最后）/ 失效上游自动清理 / 保存警告层                                              | `v2/tests/chain-edit.test.js` + `v2/tests/save-warnings.test.js` + `v2/e2e/workflow-nodes.spec.js`                                   |
| 显示面板数据：卡格式 / 上限 / id / 增删换序 / 跨表 / N·C·E 与祖先键链 / `remapPanels` / 样例卡种子                                  | `v2/tests/panels.test.js`                                                                                                            |
| 显示面板渲染模型：标量 / 嵌套 / 扁平宽窄 / 祖先分组 / showNames / 空值 / 纯函数                                                     | `v2/tests/panel-render.test.js`                                                                                                      |
| 显示面板扁平容器：选容器 / 选叶子 / 只勾键同形（多字段 / 单字段 / 键根只留记录头 / 嵌套容器不压平）                                 | `v2/tests/panel-flat-leaves.test.js` + `v2/e2e/panel-flat-leaves.spec.js`                                                            |
| 扁平结构体父名：ownName / showNames / 宽度 / 字典数组对照 / 嵌套不变                                                                | `v2/tests/panel-flat-struct-name.test.js` + `v2/e2e/panel-flat-struct-name.spec.js`                                                  |
| 显示面板扁平容器换行：整行溢出仍 columns 多行 / 窄于 recordWidth 才 stacked                                                         | `v2/tests/panel-flat-wrap.test.js` + `v2/e2e/panel-flat-wrap.spec.js`                                                                |
| 思考档位请求：DeepSeek off/低/中/高、非流式与流式、trace 空思考                                                                     | `v2/tests/provider-call.test.js`                                                                                                     |
| Gemini 思考：Google host 与 gemini-4 中转都发 `thinking_config`；OpenRouter 形状与分片解析；思考里的 `<thought>` 标签剥掉           | `v2/tests/provider-gemini-thinking.test.js`                                                                                          |
| 流式按预设：预设 `streaming` 决定 chunk 与每跳请求体 / 缺字段回退旧全局设置 / 旧全局 true 被新预设 false 压过                       | `v2/tests/preset-streaming.test.js` + `v2/e2e/preset-streaming.spec.js` + `v2/e2e/stream-setting.spec.js`                            |
| 设置存储：`streaming` 缺省 false / 持久化（无 UI，只作旧预设回退）                                                                  | `v2/tests/storage.test.js`                                                                                                           |
| 编辑器面板：双列表 / 增删拖拽 / 表单与预览 / 面板勾选 / 状态联动 / 输入框聚焦统一                                                   | `v2/e2e/panels.spec.js`                                                                                                              |
| 游戏页三栏：侧栏 / 拖宽与持久化 / 水填高度 / 扁平响应式 / 中栏回归                                                                  | `v2/e2e/panel-display.spec.js`                                                                                                       |
| 显示面板筛选：形状 / 来源·字段·目标白名单 / 类型兼容 / 引用按身份 / 样例卡筛选                                                      | `v2/tests/panels-filter.test.js` + `v2/tests/panel-filter-render.test.js` + `v2/tests/sample-card-filter.test.js`                    |
| 编辑器面板筛选区：来源 / 字段 / 目标下拉、两种模式切换清值、清空筛选、0 命中「无」                                                  | `v2/e2e/panel-filter.spec.js`                                                                                                        |
| 游戏页筛选：样例面板只显示同场景角色、读 `save.tree` 翻面、0 命中 / 空容器「无」                                                    | `v2/e2e/panel-filter-play.spec.js`                                                                                                   |
| 引用候选含当前目标：同一条 no-op / 只在筛选后真空时提示                                                                             | `v2/e2e/ref-picker.spec.js` + `v2/e2e/ref-value.spec.js`                                                                             |
| 组件故事 / 像素基线（另两层，不属本文行为判据）                                                                                     | `npm run v2:stories` / `npm run v2:visual`                                                                                           |

### 9.5 历史决定

- 历史决定见 `.team/dev/2026-11-26/CONTRACT-9.5-决定存档.md`（仅存档，不构成本文规则）。

### 9.6 本契约不覆盖

- 组件故事 / 像素基线（`v2:stories` / `v2:visual` 是另外两层）· 导入导出 · 节点类型切换 / 节点复制 / 每节点自定义工具 · **字典 / 键字段 / item 排序拖动 / 每项不同字段 / ref 的写穿与嵌套投影**（已做：数组容器值与整表 / 整列替换、编辑器增删 item 与字段、类型转换、**所有 item 的隐藏 id**、**`ref` 引用类型及其读写 / 删除 / 转换**）· **数组 ⇄ 时间 / 数组 → 结构体 / 数组子树里的对象字段换类型**· **未使用状态元素按语义判断（只看有没有读写覆盖）** · 存档编辑器的结构修改 · 重生成 · 连接测试 · token 费用 · 多语言 · 自定义主题色 · **显示面板的自定义模板 / 任意布局 DSL / 每面板 CSS · 面板内搜索 · 多条件筛选 / `!=`·`>`·`contains`·正则 / 容器整体相等 / 数组按元素包含 / 筛选结果排序与二次筛选 · 图表 / 图片 / 富文本 · 首页与存档列表的面板展示 · 面板级权限**（已做：卡上的左右面板表、三态勾选、渲染模型、编辑器列表 / 表单 / 预览、游戏页三栏与高度水填、**一块面板一个取等筛选**、**嵌套 / 块容器记录的显示顺序拖拽**）。
- 线上 `https://me-aqua.github.io/TavernGame/` 可打开：人工 + 发布流程，不属本文行为判据。
