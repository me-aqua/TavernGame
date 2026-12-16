/**
 * 提示词拼装（CONTRACT §5）。一个节点拼一次，六段按固定顺序进来，每段自带标记：
 *
 *   1. `<公共提示词·{title}>` + 正文（`prompts[].id ∈ node.reads` 的那些，`body` 逐字，**一块一个标记**）；
 *      唯一的例外是「前置注入」`pre-inject`：它永远不进这一段，正文由 provider 当 system 消息发出去。
 *   2. `<世界状态树>` + 读到的每个状态元素一行 `- <code>「<name>」：<JSON>`（`state[].code ∈ node.reads`）；
 *      JSON 的键是**中文名**：自身值 `"自身"`、子字段是元素 `name`（没有 `"0"` / `"1"` 这种 code 键）；
 *      数组 = item 列表、**字典 = 条目列表**（每条带 `id` + 键值中文名 + 模板字段中文名）；
 *   3. `<可写状态>` + `node.writable` 按 `pathsOf` 展开的**真实值路径**一行一条：编号、中文名与
 *      **合法 JSON 值形状**（文本 = JSON 字符串 / 下拉 = JSON 字符串且只能是白名单 /
 *      整数 = JSON 整数、范围与步幅）；时间只写 `advance_time`，空写权限明说没有。
 *      **全部行按 code 数字序排**（含数组字段行与派生行），与 `writable` 的点击顺序无关。
 *      末尾恒有一句「未列出的状态只读」。**非 `output` 节点永远出现**（空也要出现）；
 *      `output` 节点整段不出现（它什么也不写）。
 *   4. `<游戏历史记录>` + 历史条目：开场白（非空时）带 `<开场·故事输出>`；之后每个已完成的回合
 *      带 `<第n轮·玩家输入>`（行动）与 `<第n轮·故事输出>`（那一轮的全部叙事，一条标记正文连着排）；
 *      本回合行动恒在最后，带 `<第{save.turn + 1}轮·玩家输入>`。取最近 `historyTurns` 条叙事 +
 *      `historyTurns - 1` 条历史行动，轮号取整条事件流里的实际次序。
 *   5. `<上游输出·{nodeName}>` + 正文（`node.readsUpstream` 点名的那些节点，按**链顺序**取输出，逐字）；
 *      紧跟一段 `<上游工具调用·{nodeName}>`（同一上游本回合**最终成功**的调用，一行一条，没有就不出段）：
 *      `- 工具(参数) 前：<快照> 后：<快照>`；旧 trace 缺 `before` / `after` 时退回 `args` / `result`
 *   6. `<节点提示词>` + 正文（逐字）
 *
 * 空段连标记一起省略：那一段没有正文，就不留一行光秃秃的标题（`<可写状态>` 例外：非 `output` 节点
 * 没有写权限也要说清楚）。
 * 眼睛语义一句话：`reads` 里有它就读，没有就一个字符都不出现；`writable` 只进 `<可写状态>`。
 */
import type {
  Card,
  ChainNode,
  ItemObject,
  Save,
  SaveEvent,
  TimeMode,
  TimeValue,
  TraceToolCall,
  Tree,
} from './types'
import { OPENING_PROMPT_ID, PRE_INJECT_PROMPT_ID } from './schema'
import {
  arrayRootOf,
  childrenOf,
  dictionaryKeyOf,
  elementAt,
  elementOfPath,
  formatTime,
  integerRangeOf,
  isFieldRef,
  isInsideContainer,
  isRecord,
  parentOfCode,
  pathsOf,
  refElementOf,
  refPathsOf,
  refScopeLengthOf,
  refValueOf,
  sortedEntriesOf,
} from './statetree'
import { holidaysOf } from './holidays'
import { t } from '../i18n'
interface BuildPromptArgs {
  card: Card
  save: Save
  node: ChainNode
  /** 本回合玩家的行动（它会作为历史块的最后一条出现） */
  action: string
  /** 本回合已执行节点的输出，按节点 id 索引；只有排在当前节点前面的那些有值 */
  outputs: Record<string, string>
  /** 本回合已执行节点的**最终成功**调用，按节点 id 索引（与 `outputs` 同构；失败尝试不在里面） */
  toolCalls?: Record<string, TraceToolCall[]>
}

/** 一份「引用已经解析成投影」的树副本：状态段按它投影（源 item 改了，引用自然看到新值） */
export function resolveRefTree(card: Card, tree: Tree): Tree {
  const out: Tree = { ...tree }
  for (const element of card.state) {
    if (element.type === 'ref') {
      const [path] = pathsOf(card.state, element.code)
      if (path === undefined) continue
      out[path] = refValueOf(card.state, element, tree[path], tree) as Tree[string]
    }
    if (element.type === 'array' && Array.isArray(tree[element.code])) {
      out[element.code] = (tree[element.code] as unknown[]).map((item) =>
        isRecord(item) ? resolveRefItem(card, element.code, item, tree) : item,
      ) as Tree[string]
    }
    if (element.type === 'dictionary' && Array.isArray(tree[element.code])) {
      out[element.code] = (tree[element.code] as unknown[]).map((entry) =>
        isRecord(entry) ? resolveRefItem(card, element.code, entry, tree) : entry,
      ) as Tree[string]
    }
  }
  return out
}

/** 一个容器条目（数组 item / 字典 entry）里的引用字段（含嵌套数组 / 对象 / 字典）递归解析成投影对象 */
function resolveRefItem(
  card: Card,
  container: string,
  item: Record<string, unknown>,
  tree: Tree,
): ItemObject {
  const out: ItemObject = { ...(item as ItemObject) }
  for (const field of childrenOf(card.state, container)) {
    if (!(field.code in out)) continue
    out[field.code] = resolveFieldValue(card, field, out[field.code], tree) as ItemObject[string]
  }
  return out
}

/** 一个字段值按定义递归解析：ref 投影成对象（孩子继续递归）、数组 / 字典逐项、对象 / 标量+孩子再下钻 */
function resolveFieldValue(card: Card, field: Card['state'][number], value: unknown, tree: Tree): unknown {
  if (field.type === 'ref') {
    const children = childrenOf(card.state, field.code)
    const pointer = children.length === 0 ? value : isRecord(value) ? value[`${field.code}.0`] : value
    const projected = refValueOf(card.state, field, pointer, tree)
    if (children.length === 0 || projected === null) return projected
    const merged = { ...(projected as Record<string, unknown>) }
    for (const child of children) {
      merged[child.name] = resolveFieldValue(
        card,
        child,
        isRecord(value) ? value[child.code] : undefined,
        tree,
      )
    }
    return merged
  }
  if (field.type === 'array' && Array.isArray(value)) {
    return value.map((nested) => (isRecord(nested) ? resolveRefItem(card, field.code, nested, tree) : nested))
  }
  if (field.type === 'dictionary' && Array.isArray(value)) {
    return value.map((entry) => (isRecord(entry) ? resolveRefItem(card, field.code, entry, tree) : entry))
  }
  if (isRecord(value)) return resolveRefItem(card, field.code, value, tree)
  return value
}

/**
 * 一个字段在这份**选择**里要投影到什么程度（读权限可以只开某个字段引用）：
 *   · `full` —— 整格都投影（容器读全 / 正好选中这个字段 / 选中了它的祖先）；
 *   · `partial` —— 只投影选中的后代（如只选 `2.4.2.1` 时，`2.4.2` 这层还要出现来装它）；
 *   · `none` —— 这一格不出现。
 * `selected === undefined` 表示读整个容器（全字段）。
 */
function selectionOf(fieldCode: string, selected?: string[]): 'full' | 'partial' | 'none' {
  if (selected === undefined) return 'full'
  if (selected.some((ref) => ref === fieldCode || fieldCode.startsWith(`${ref}.`))) return 'full'
  if (selected.some((ref) => ref.startsWith(`${fieldCode}.`))) return 'partial'
  return 'none'
}

/**
 * 一个结构体容器（数组元素 / 数组字段 / 字典）**按中文名**投影成一个普通值：
 * 键是字段的 `name`（不是 code），值按字段类型递归（数组 / 字典字段 ⇒ 列表）。
 * 给了 `selected`（字段引用清单）就只投影选中的那些字段，顺序仍是 item 顺序、字段编号顺序。
 */
function structOf(state: Card['state'], containerCode: string, value: unknown, selected?: string[]): unknown {
  const source = (value ?? {}) as Record<string, unknown>
  const entries: [string, unknown][] = []
  for (const field of childrenOf(state, containerCode)) {
    const level = selectionOf(field.code, selected)
    if (level === 'none') continue
    const scalar = field.type !== 'array'
    // 直接读标量字段时只把「它下面的」选中引用传下去（不能把字段自身的 ref 当成孩子的选择）
    const below = selected?.filter((ref) => ref.startsWith(`${field.code}.`)) ?? []
    const lower =
      level === 'partial' || (level === 'full' && scalar && below.length > 0) ? selected : undefined
    entries.push([
      field.name,
      projectField(state, field, source[field.code], lower, level === 'full', selected !== undefined),
    ])
  }
  return Object.fromEntries(entries)
}

/**
 * 一个 **item 里字段**的投影：
 *   · 数组 / 字典字段 ⇒ 列表（这两类「直接读」也是整段）；
 *   · 标量字段没有孩子 ⇒ 值本身；
 *   · 标量字段**有孩子**：`selected === undefined`（整表 / 容器读）⇒ 自己的值 + 孩子；
 *     `selected` 有值且这一格是**直接读**（`full` 且没有选中后代）⇒ **只投影 `<code>.0` 自己的值**；
 *     `partial`（选中了后代）⇒ 只投影那些后代，不投影自己的值。
 * `fromSelection` = 这次投影处在「字段引用选择」里（不是整表 / 容器读）。
 */
function projectField(
  state: Card['state'],
  field: Card['state'][number],
  value: unknown,
  selected?: string[],
  full = true,
  fromSelection = false,
): unknown {
  if (field.type === 'ref') return value
  if (field.type === 'array') return arrayOf(state, field.code, value, selected)
  if (field.type === 'dictionary') return dictionaryOf(state, field.code, value, selected)
  const children = childrenOf(state, field.code)
  if (children.length === 0) return value
  const source = (value ?? {}) as Record<string, unknown>
  if (fromSelection && full) {
    // 直接读这一格：没有单独选中孩子 ⇒ 只给自己的值；有 ⇒ 自己的值 + 那些孩子
    const picked =
      selected === undefined ? [] : children.filter((child) => selectionOf(child.code, selected) !== 'none')
    if (picked.length === 0) return source[`${field.code}.0`]
    const selectedOut: Record<string, unknown> = { [t('prompt.ownKey')]: source[`${field.code}.0`] }
    for (const child of picked) {
      const level = selectionOf(child.code, selected)
      selectedOut[child.name] = projectField(
        state,
        child,
        source[child.code],
        level === 'partial' ? selected : undefined,
        level === 'full',
        fromSelection,
      )
    }
    return selectedOut
  }
  const out: Record<string, unknown> = {}
  if (!fromSelection) out[t('prompt.ownKey')] = source[`${field.code}.0`]
  for (const child of children) {
    const level = selectionOf(child.code, selected)
    if (level === 'none') continue
    out[child.name] = projectField(
      state,
      child,
      source[child.code],
      level === 'partial' ? selected : undefined,
      level === 'full',
      fromSelection,
    )
  }
  return out
}

/** 一个数组值按中文名投影：每个 item 是一个结构体（`[]` 就是空数组；`selected` 只挑字段） */
function arrayOf(state: Card['state'], code: string, value: unknown, selected?: string[]): unknown[] {
  if (!Array.isArray(value)) return []
  return value.map((item) => {
    const projected = structOf(state, code, item, selected) as Record<string, unknown>
    // 模型提示词里数组 item 带隐藏 id（整表写入时用来保留身份）；玩家 / 编辑器看不到
    const id = isRecord(item) && typeof item.id === 'string' ? item.id : undefined
    return id !== undefined ? { id, ...projected } : projected
  })
}

/**
 * 一个字典值按中文名投影成**条目列表**（D12.1 / DC7）：每条 = `{ id, "<键元素中文名>": 键值, "<模板字段名>": 值 }`。
 * 顺序 = **键升序**（D12.1；存储顺序不是语义 —— 读入的乱序存档也按同一口径投影，D8.3）。
 * id 对模型可见（ref 值写的是 id），键值用中文名承载（模型读的是人话）。
 */
function dictionaryOf(state: Card['state'], code: string, value: unknown, selected?: string[]): unknown[] {
  if (!Array.isArray(value)) return []
  const element = state.find((item) => item.code === code)
  const key = element === undefined ? undefined : dictionaryKeyOf(state, element)
  const entries = element === undefined ? value : sortedEntriesOf(state, element, value)
  return entries.map((entry) => {
    const projected = structOf(state, code, entry, selected) as Record<string, unknown>
    // 键值是条目的业务身份：即使只读某几个字段（`selected`），这一格也必须出现（D5.3 / D12.2）
    if (key !== undefined && isRecord(entry) && key.code in entry && !(key.name in projected)) {
      projected[key.name] = entry[key.code]
    }
    const id = isRecord(entry) && typeof entry.id === 'string' ? entry.id : undefined
    return id !== undefined ? { id, ...projected } : projected
  })
}

/**
 * 一个节点读出来是什么（**按中文名**拼）：
 *   · `array` ⇒ item 列表；`dictionary` ⇒ 条目列表；
 *   · **标量元素（有孩子也一样）只输出它自己的值** —— 读 `1.1` 不会把 `1.1.1` 也带出来；
 *     要读孩子就得单独给孩子的 ref。
 *
 * 键**不是** code（`"0"` / `"1"` 这种）：模型读的是人话，不是编号（契约 §5）。
 */
function subtreeOf(
  state: Card['state'],
  tree: Tree,
  element: Card['state'][number],
  insideContainer = false,
): unknown {
  if (element.type === 'ref') {
    const children = childrenOf(state, element.code)
    const ownPath = children.length > 0 ? `${element.code}.0` : element.code
    const own = tree[ownPath] ?? null
    if (children.length === 0 || own === null) return own
    return {
      [t('prompt.ownKey')]: own,
      ...Object.fromEntries(children.map((child) => [child.name, subtreeOf(state, tree, child, true)])),
    }
  }
  if (element.type === 'array') return arrayOf(state, element.code, tree[element.code])
  if (element.type === 'dictionary') return dictionaryOf(state, element.code, tree[element.code])
  const children = childrenOf(state, element.code)
  const own = tree[children.length > 0 ? `${element.code}.0` : element.code]
  // 直接读标量元素只给自己的值；只有作为容器子树里的孩子出现时才带整棵子树
  if (children.length === 0 || !insideContainer) return own
  const subtree: Record<string, unknown> = { [t('prompt.ownKey')]: own }
  for (const child of children) subtree[child.name] = subtreeOf(state, tree, child, true)
  return subtree
}

/**
 * 一个元素投影成提示词里的那一段：时间是按模式格式化的那一行（`2024-02-10 08:30（周六）` /
 * `2024-02-10（周六）` / `第 5 天 08:30`）；**array / dictionary 容器**输出 item / 条目
 * 的 JSON，**标量元素只输出自己的值**（哪怕有孩子）；叶子就是自己的值（JSON 形态）。
 * 数组给了 `selected`（字段引用）就只投影那些字段。
 */
function projectOf(card: Card, tree: Tree, element: Card['state'][number], selected?: string[]): string {
  if (element.type === 'time') {
    // 模式必填由 `cardIssues` 兜住：能走到提示词这一步的卡，时间元素一定带着合法模式
    return formatTime(tree[pathsOf(card.state, element.code)[0]] as TimeValue, element.timeMode as TimeMode)
  }
  if (element.type === 'array') {
    return JSON.stringify(arrayOf(card.state, element.code, tree[element.code], selected))
  }
  if (element.type === 'dictionary') {
    return JSON.stringify(dictionaryOf(card.state, element.code, tree[element.code], selected))
  }
  return JSON.stringify(subtreeOf(card.state, tree, element))
}

/**
 * 时间元素那一行下面紧跟的节日行：节日是**派生只读**的（由时间值 + 三个勾选当场算出来），
 * 所以它不进 `state[]` / `tree`，只在这里出现；一个节日都没有 ⇒ 连这一行都不出现。
 */
function holidayLineOf(element: Card['state'][number], value: TimeValue): string | undefined {
  const names = holidaysOf(value, element.timeMode as TimeMode, element.holidays)
  if (names.length === 0) return undefined
  return t('prompt.holidayLine', { names: names.join(t('prompt.holidaySeparator')) })
}

/** 历史里的一个回合：轮号（整条事件流里的实际次序）+ 一条行动 + 它的全部叙事 */
interface HistoryTurn {
  turn: number
  action: string
  narrations: string[]
}

/**
 * 把事件流切成回合：一个 `action` 开一个新回合，其后的 `narration` 归它。
 * 只认这两类 —— `node` / `tool` / `write` 之类是过程记录，不进提示词。
 * 轮号按**整条事件流**里第几个行动算；**没有叙事的回合整条丢掉**（不占历史预算），
 * 但轮号照旧消耗 —— 后面回合的号码不因此前移。
 */
function turnsOf(events: SaveEvent[]): HistoryTurn[] {
  const turns: HistoryTurn[] = []
  let turn = 0
  for (const event of events) {
    if (event.type === 'action') {
      turn += 1
      turns.push({ turn, action: event.text, narrations: [] })
    } else if (event.type === 'narration' && event.text !== '' && turns.length > 0) {
      turns[turns.length - 1].narrations.push(event.text)
    }
  }
  return turns.filter((entry) => entry.narrations.length > 0)
}

/**
 * 历史块的行：**开场白**（非空时）排最前，然后是最近 `turns` 条叙事 + 最近 `turns - 1` 条历史行动，
 * **按事件原有的先后穿插**，本回合这一条行动由调用方传进来、**恒排最后**（第 `turns` 条行动就是它，
 * 所以事件流里的只取 `turns - 1` 条）。
 *
 * 每一格都带自己的标记：开场 `<开场·故事输出>`；第 N 轮的行动 / 叙事分别用
 * `<第N轮·玩家输入>` / `<第N轮·故事输出>`，同一轮的多条叙事只出一个故事标记、正文连着排；
 * 行动 / 叙事只用标记区分，正文不带前缀。本回合用调用方给的 `currentTurn`（`save.turn + 1`）。
 *
 * 开场白是**最早的一条叙事**，与事件流里的叙事共用同一个预算 —— 预算满了就让位给更近的那些：
 *   · 新存档（没有事件）+ `turns = 1` ⇒ `开场白 · 本回合行动`（没有上一个行动可带）；
 *   · 一个已完成回合 `a1 n1` + `turns = 1` ⇒ `n1 · 本回合行动`（开场白不进来）；
 *   · 同样一条事件流、`turns = 2` ⇒ `开场白 · a1 · n1 · 本回合行动`；
 *   · `turns = 0` ⇒ 一条叙事都不取（开场白也不取），只剩本回合行动。
 *
 * 例（`turns = 2`，三个已完成回合 `a1 n1 a2 n2 a3 n3`）：`n2 · a3 · n3 · 本回合行动`。
 */
function historyLines(
  opening: string,
  events: SaveEvent[],
  turns: number,
  action: string,
  currentTurn: number,
): string[] {
  const entries: { tag: string; isAction: boolean; text: string }[] = []
  if (opening !== '') entries.push({ tag: t('prompt.historyOpening'), isAction: false, text: opening })
  for (const turn of turnsOf(events)) {
    entries.push({ tag: t('prompt.historyAction', { turn: turn.turn }), isAction: true, text: turn.action })
    for (const narration of turn.narrations) {
      entries.push({
        tag: t('prompt.historyNarration', { turn: turn.turn }),
        isAction: false,
        text: narration,
      })
    }
  }

  // 从尾往前各数各的：叙事最多 `turns` 条，历史行动最多 `turns - 1` 条
  const picked = new Set<number>()
  let narrations = 0
  let actions = 0
  for (let at = entries.length - 1; at >= 0; at -= 1) {
    if (entries[at].isAction) {
      if (actions < turns - 1) {
        picked.add(at)
        actions += 1
      }
    } else if (narrations < turns) {
      picked.add(at)
      narrations += 1
    }
  }

  const lines: string[] = []
  let tag = ''
  for (const [at, entry] of entries.entries()) {
    if (!picked.has(at)) continue
    if (entry.tag !== tag) {
      lines.push(`<${entry.tag}>`)
      tag = entry.tag
    }
    lines.push(entry.text)
  }
  lines.push(`<${t('prompt.historyAction', { turn: currentTurn })}>`)
  lines.push(action)
  return lines
}

/**
 * 这个元素的**容器祖先**（array / dictionary）里有没有被读到的：有的话，子孙不再单独出行
 * （父那一行已经把它们包进去了）。**标量祖先不抑制子行** —— 读 `1.1` 只读它自己的值，
 * `1.1.1` 照旧要单独出行（要读它就得单独给它的 ref）。
 */
function underReadParent(state: Card['state'], code: string, reads: string[]): boolean {
  const segments = code.split('.')
  for (let at = segments.length - 1; at > 0; at -= 1) {
    const parent = segments.slice(0, at).join('.')
    const element = state.find((item) => item.code === parent)
    if (element && (element.type === 'array' || element.type === 'dictionary') && reads.includes(parent)) {
      return true
    }
  }
  return false
}

/**
 * 状态段的几行。几类读法各出各的：
 *   · 读**元素 code** ⇒ 一行：**array / dictionary 容器**输出 item / 条目的 JSON；
 *     **标量元素只输出自己的值**（哪怕有孩子）；
 *   · 读 **`<code>.0`** ⇒ 一行：只输出这个元素自己的值（`code` 那一格写的是值路径）；
 *   · 读**叶子 code** ⇒ 一行：就是它自己的值。
 * 读 **array / dictionary** 父 code 时子孙不再单独出行；**读标量父 code 不抑制孩子**（要读孩子就单独给 ref）；
 * 只读了 `.0` 时孩子照旧可以单独读。时间那一行下面可以多一行 `节日：…`（见 `holidayLineOf`）。
 */
export function stateLinesOf(card: Card, tree: Tree, reads: string[]): string[] {
  const lines: string[] = []
  for (const element of card.state) {
    // 容器的字段定义 / 条目模板是 schema：它们并进容器那一行，不出自己的行（与 `.0` 不出行同族）
    if (isInsideContainer(card.state, element.code)) continue
    if (underReadParent(card.state, element.code, reads)) continue
    if (element.type === 'array' || element.type === 'dictionary') {
      // 读容器 ⇒ 全字段；只读字段引用 ⇒ 每个 item / entry 只投影选中的那些字段
      const selected = reads.filter((ref) => ref === element.code || ref.startsWith(`${element.code}.`))
      if (selected.length === 0) continue
      const only = selected.includes(element.code) ? undefined : selected
      lines.push(
        `${t('prompt.stateLine', { code: element.code, name: element.name })}${projectOf(card, tree, element, only)}`,
      )
      continue
    }
    if (reads.includes(element.code)) {
      lines.push(
        `${t('prompt.stateLine', { code: element.code, name: element.name })}${projectOf(card, tree, element)}`,
      )
      if (element.type === 'time') {
        const line = holidayLineOf(element, tree[pathsOf(card.state, element.code)[0]] as TimeValue)
        if (line !== undefined) lines.push(line)
      }
      continue
    }
    // 有孩子的标量：`.0` 那一支是它自己的值（单独读 `.0` 时出行）
    const [ownPath] = pathsOf(card.state, element.code)
    if (ownPath !== undefined && ownPath !== element.code && reads.includes(ownPath)) {
      lines.push(
        `${t('prompt.stateLine', { code: ownPath, name: element.name })}${JSON.stringify(tree[ownPath])}`,
      )
    }
  }
  return lines
}

/**
 * 一条可写路径的类型约束（时间不走这一支：它只能 `advance_time`）。
 * 数组 / 字典（容器）说清「整表替换 + 每项的字段」，字段用中文名、不出现 code。
 */
function writeRuleOf(state: Card['state'], element: Card['state'][number]): string {
  if (element.type === 'ref') return refWriteRuleOf(state, element)
  if (element.type === 'array') {
    return t('prompt.writableArray', { fields: arrayFieldRulesOf(state, element.code) })
  }
  if (element.type === 'dictionary') {
    return t('prompt.writableDictionary', { fields: arrayFieldRulesOf(state, element.code) })
  }
  if (element.type === 'enum') {
    return t('prompt.writableEnum', { values: (element.values ?? []).join(t('prompt.enumSeparator')) })
  }
  if (element.type === 'integer') {
    const { min, max, stepMin, stepMax } = integerRangeOf(element)
    return t('prompt.writableInteger', { min, max, stepMin, stepMax })
  }
  return t('prompt.writableText')
}

/** 带子元素的引用在字段列里的值形状：{ "<code>.0": 引用值, "<code>.N": 孩子 }（不能只写裸指针） */
function refStructRuleOf(state: Card['state'], element: Card['state'][number]): string {
  const own = t('prompt.refStructOwn', { key: `${element.code}.0`, target: refTargetRuleOf(state, element) })
  const children = childrenOf(state, element.code).map((child) => {
    const rule =
      child.type === 'ref'
        ? t('prompt.refStructChild', {
            source: child.refSource ?? '',
            target: refTargetRuleOf(state, child),
          })
        : fieldRuleOf(state, child)
    return `"${child.code}": ${rule}`
  })
  return t('prompt.refStructShape', {
    fields: [own, ...children].join(t('prompt.refStructSeparator')),
  })
}

/**
 * 引用值的合法形状（模型要写什么）：源在顶层 ⇒ 一个 item id 字符串；
 * 源在嵌套实例里 ⇒ `{ scope: [外层 item id…], id }`，`scope` 层数 = 根到源容器经过的 item 层数。
 */
function refTargetRuleOf(state: Card['state'], element: Card['state'][number]): string {
  const depth = refScopeLengthOf(state, element)
  return depth === 0 ? t('prompt.refTarget') : t('prompt.refScopedTarget', { depth })
}

/** 引用在可写段里的说明：源容器 / 筛选 / 值形状（投影字段是只读视图） */
function refWriteRuleOf(state: Card['state'], element: Card['state'][number]): string {
  const source = element.refSource ?? ''
  const sourceName = state.find((item) => item.code === source)?.name ?? source
  const filter =
    element.refFilter === undefined
      ? ''
      : t('prompt.refFilterPart', {
          field: element.refFilter.field,
          value: JSON.stringify(element.refFilter.value),
        })
  return t('prompt.writableRef', {
    source,
    name: sourceName,
    target: refTargetRuleOf(state, element),
    filter,
  })
}
/** 数组字段的清单文案：`物品 = 文本；数量 = 整数 0..999`（中文名打头，嵌套字段递归） */
export function arrayFieldRulesOf(state: Card['state'], code: string): string {
  return childrenOf(state, code)
    .map((field) => `${field.name} = ${fieldRuleOf(state, field)}`)
    .join(t('prompt.fieldSeparator'))
}

/** 一个数组字段的类型说明：标量给类型与范围，数组 / 字典字段把子字段套在括号里 */
export function fieldRuleOf(state: Card['state'], field: Card['state'][number]): string {
  if (field.type === 'ref') {
    return childrenOf(state, field.code).length === 0
      ? refWriteRuleOf(state, field)
      : refStructRuleOf(state, field)
  }
  if (field.type === 'array') return t('prompt.arrayNested', { fields: arrayFieldRulesOf(state, field.code) })
  if (field.type === 'dictionary') {
    return t('prompt.dictionaryNested', { fields: arrayFieldRulesOf(state, field.code) })
  }
  if (childrenOf(state, field.code).length > 0) {
    return t('prompt.arrayOwnChildren', { fields: arrayFieldRulesOf(state, field.code) })
  }
  if (field.type === 'integer') {
    const { min, max } = integerRangeOf(field)
    return t('prompt.writableIntegerShort', { min, max })
  }
  if (field.type === 'enum') {
    return t('prompt.writableEnumShort', { values: (field.values ?? []).join(t('prompt.enumSeparator')) })
  }
  return t('prompt.writableTextShort')
}

/** 字段引用的值要套几层数组：最外层 item 一层；路上每遇到一个 array 字段（含字段自己）再加一层 */
function fieldArrayLevels(state: Card['state'], ref: string): number {
  const root = arrayRootOf(state, ref)
  let levels = 1
  for (let at = parentOfCode(ref); at !== undefined && at !== root; at = parentOfCode(at)) {
    if (elementAt(state, at).type === 'array') levels += 1
  }
  return levels
}

/**
 * 一条**字段引用**的写约束（`- 2.4.1「物品」：…`）：一个按数组层嵌套的 JSON 数组，
 * 每层长度等于那一层的当前 item 数，最内层按字段类型收；只改这一格、不增删外层 item。
 */
export function fieldWriteRuleOf(state: Card['state'], ref: string): string {
  const field = refElementOf(state, ref) as Card['state'][number]
  const rule = fieldRuleOf(state, field)
  const levels = fieldArrayLevels(state, ref)
  if (levels === 1) return t('prompt.writableArrayField', { rule })
  return t('prompt.writableArrayFieldNested', { levels, rule })
}

/**
 * 一条**容器字段**引用（`2.4.2.2` / `2.4.1.1` 这类嵌套数组、字典）的写约束：`set` 是整列替换
 * （长度 = 那一层的当前条数），**也能按条改这个容器**（`op` 的 add / update / delete，嵌套容器再给
 * `parent_ids`）—— 只说字段列会骗模型不去用按条写。
 */
export function containerFieldRuleOf(state: Card['state'], ref: string): string {
  const rule = fieldRuleOf(state, refElementOf(state, ref) as Card['state'][number])
  const levels = fieldArrayLevels(state, ref)
  if (levels === 1) return t('prompt.writableContainerField', { rule })
  return t('prompt.writableContainerFieldNested', { levels, rule })
}

/** code 的数字段比较：`2` < `2.1` < `2.1.1` < `2.2` < `3`（与 `reorder.ts` 同一把尺，各自留一份） */
function compareCodeOrder(left: string, right: string): number {
  const a = left.split('.').map(Number)
  const b = right.split('.').map(Number)
  for (let at = 0; at < Math.min(a.length, b.length); at += 1) {
    if (a[at] !== b[at]) return a[at] - b[at]
  }
  return a.length - b.length
}

/**
 * `<可写状态>` 的几行：`node.writable` 的每个引用一行（`- <code>「<name>」：<约束>`）。
 *   · 元素 / `.0` 引用 ⇒ 按 `pathsOf` 展开成真实值路径；
 *   · **数组 / 字典容器** `2.4` ⇒ 整表替换（可增删条目），并按条写（`op`）见下面那一段说明；
 *   · **数组字段** `2.4.1` ⇒ 一个按数组层嵌套、每层长度 = 那一层当前项目数的数组，只改这一格；
 *     **容器字段**（`2.4.2.2` 这类嵌套数组 / 字典）另说「set 是整列替换，也能按条改这个容器」；
 *   · 时间路径 ⇒ 只写「只能 `advance_time` 推进，不能 `write_state`」；一条都没有 ⇒ `无可写状态`。
 * 容器与字段引用同时开 ⇒ **两行都在**（整表替换与整列替换是两种不同的写操作，增补 §四）。
 * 全部行按 **code 数字序**排（`2.0` / `2.1` / `2.2` / `2.4` / `2.4.1` / `3`）：与 `writable` 的
 * 点击顺序、派生顺位都无关；行内容一个字不动，只换次序。
 * 有容器行时补一段 `prompt.writeOps`（四种 `op` + 嵌套容器的 `parent_ids`，`可写状态` 这一段里唯一的
 * 用法说明）—— 没有容器可写时它只会误导模型去叫不存在的工具。
 * 末尾恒有一句「未列出的状态只读」——这是写权限的权威说明，节点提示词里的说法不作数。
 * `output` 节点整段不出现（见 `buildPrompt`）。
 */
function writableLinesOf(card: Card, node: ChainNode): string[] {
  const refs = [...new Set(node.writable)]
  const entries: { code: string; line: string }[] = []
  const emitted = new Set<string>()
  /** 有没有容器值路径行（只有它会用到 `op` / `parent_ids`） */
  let withContainer = false
  for (const ref of refs) {
    const field = isFieldRef(card.state, ref) ? refElementOf(card.state, ref) : undefined
    if (field) {
      const name = field.name
      // 容器字段（嵌套数组 / 字典）既能整列替换、也能按条写：它的行同样要那段 `op` 说明
      const container = field.type === 'array' || field.type === 'dictionary'
      if (container) withContainer = true
      entries.push({
        code: ref,
        line: `${t('prompt.stateLine', { code: ref, name })}${
          container ? containerFieldRuleOf(card.state, ref) : fieldWriteRuleOf(card.state, ref)
        }`,
      })
      continue
    }
    for (const path of refPathsOf(card.state, ref)) {
      if (emitted.has(path)) continue
      emitted.add(path)
      // `pathsOf` 产出的路径一定属于某个元素（`chainIssues` 已把悬空引用拦在保存之前）
      const element = elementOfPath(card.state, path) as Card['state'][number]
      const rule = element.type === 'time' ? t('prompt.writableTime') : writeRuleOf(card.state, element)
      if (element.type === 'array' || element.type === 'dictionary') withContainer = true
      entries.push({
        code: path,
        line: `${t('prompt.stateLine', { code: path, name: element.name })}${rule}`,
      })
    }
  }
  // 派生写权限：写源数组容器 ⇒ 直接引用者的**自身值**也可写（与引擎 applyWrite 同一口径，只一跳）
  const coveredRefs = new Set(refs.flatMap((ref) => refPathsOf(card.state, ref)))
  for (const element of card.state) {
    if (element.type !== 'ref' || element.refSource === undefined) continue
    if (!coveredRefs.has(element.refSource)) continue
    if (isInsideContainer(card.state, element.code)) {
      // 带孩子的容器内部 ref 不派生：字段列写会连关系子元素一起替换
      if (childrenOf(card.state, element.code).length > 0) continue
      const root = arrayRootOf(card.state, element.code)
      if (root === undefined || coveredRefs.has(root) || emitted.has(element.code)) continue
      emitted.add(element.code)
      entries.push({
        code: element.code,
        line: `${t('prompt.stateLine', { code: element.code, name: element.name })}${fieldWriteRuleOf(card.state, element.code)}`,
      })
      continue
    }
    const [ownPath] = pathsOf(card.state, element.code)
    if (ownPath === undefined || emitted.has(ownPath)) continue
    emitted.add(ownPath)
    entries.push({
      code: ownPath,
      line: `${t('prompt.stateLine', { code: ownPath, name: element.name })}${writeRuleOf(card.state, element)}`,
    })
  }
  entries.sort((left, right) => compareCodeOrder(left.code, right.code))
  const lines = entries.map((entry) => entry.line)
  if (lines.length === 0) lines.push(t('prompt.writableEmpty'))
  else if (withContainer) lines.push(t('prompt.writeOps'))
  lines.push(t('prompt.writableReadOnly'))
  return lines
}

/**
 * 一次上游工具调用写成一行：`- <工具名>(<紧凑 JSON 参数>) 前：<快照> 后：<快照>`。
 * 快照是引擎落进 `TraceToolCall.before` / `after` 的**状态值**（时间 = 格式化后的时间串）；
 * 字符串原样、其余按 JSON 写（与老的 `result` 同一口径，不重复套一层引号）。
 * 旧存档 / 旧调用没有前 / 后两格时退回 `args` / `result`；`result` 也缺就只留「前」。
 */
function toolCallLineOf(call: TraceToolCall): string {
  const before = call.before === undefined ? call.args : call.before
  const after = call.after === undefined ? call.result : call.after
  const snapshot = (value: unknown) => (typeof value === 'string' ? value : JSON.stringify(value))
  const line = `- ${call.name}(${JSON.stringify(call.args)}) ${t('prompt.toolBefore')}${snapshot(before)}`
  return after === undefined ? line : `${line} ${t('prompt.toolAfter')}${snapshot(after)}`
}

// 拼一个节点的提示词：六段按契约顺序接起来，眼睛没打开的段一个字都不放
export function buildPrompt({ card, save, node, action, outputs, toolCalls = {} }: BuildPromptArgs): string {
  const blocks: string[] = []

  // 公共提示词：一块一个标记；正文为空的那一块没有东西可读，标记也不留。
  // 「前置注入」不算公共提示词（它在 `reads` 里也没有开关）：正文由 provider 当 system 消息发在最前面，
  // 拼进 user 文本就会发两遍 —— 所以这里**无条件跳过**（点了 `reads` 也一样）。
  for (const prompt of card.prompts) {
    if (prompt.id === PRE_INJECT_PROMPT_ID) continue
    if (node.reads.includes(prompt.id) && prompt.body !== '') {
      blocks.push(`<${t('prompt.publicBlock', { title: prompt.title })}>\n${prompt.body}`)
    }
  }

  // 状态段：读到的每个引用一行；**正文逐字接在格式后面**（不经过插值，JSON 里的花括号不会被吃掉）
  const stateLines = stateLinesOf(card, resolveRefTree(card, save.tree), node.reads)
  if (stateLines.length > 0) blocks.push(`<${t('prompt.stateBlock')}>\n${stateLines.join('\n')}`)

  // 可写状态段：`writable` 按 `pathsOf` 展开；**输出节点整段不出现**（它什么也不写，
  // 连「无可写状态」都不留）；其它节点（含空 writable）永远出现，末尾的只读声明是权威说明。
  if (node.type !== 'output') {
    blocks.push(`<${t('prompt.writableBlock')}>\n${writableLinesOf(card, node).join('\n')}`)
  }

  // 历史块恒有正文（本回合行动总在里面），所以它没有「空段」这一档。
  // 开场白读卡上 `opening` 那一块（§6.1 保证每张卡都有），正文为空就是这张卡没有开场白。
  const opening = card.prompts.find((prompt) => prompt.id === OPENING_PROMPT_ID)?.body ?? ''
  blocks.push(
    `<${t('prompt.historyBlock')}>\n${historyLines(
      opening,
      save.events,
      node.historyTurns,
      action,
      save.turn + 1,
    ).join('\n')}`,
  )

  // 上游按**链顺序**拼（不是按点击/存储顺序）：谁先跑完，谁的话在前；一段一个标记。
  // 每个上游的输出段后面紧跟它自己的工具调用段（同一份名单决定谁能出现 —— 只有 readsUpstream）
  for (const other of card.chain) {
    if (!node.readsUpstream.includes(other.id)) continue
    const text = outputs[other.id]
    if (text !== undefined && text !== '') {
      blocks.push(`<${t('prompt.upstreamBlock', { name: other.name })}>\n${text}`)
    }
    const calls = toolCalls[other.id] ?? []
    if (calls.length > 0) {
      const lines = calls.map((call) => toolCallLineOf(call))
      blocks.push(`<${t('prompt.upstreamToolsBlock', { name: other.name })}>\n${lines.join('\n')}`)
    }
  }

  if (node.prompt !== '') blocks.push(`<${t('prompt.nodeBlock')}>\n${node.prompt}`)

  return blocks.join('\n\n')
}
