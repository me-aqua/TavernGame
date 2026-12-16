/**
 * 状态树的数据层（阶段 2.2 + 阶段 3 数组）：值路径、初始值展开、增删改时同步每个根元素的初始值表。
 *
 * 形状一句话（`CONTRACT §2.1`）：**键是完整 code 的扁平表**。一个节点可以同时有自己的值和孩子 ——
 * 自身值住在**隐式**的 `<code>.0`（不进 `state[]`），可见孩子从 `<code>.1` 起连续编号；
 * 深度（`.0` 不计）最大 5。`type` 描述的是自身值，所以标量节点可以有孩子 ——
 * 有孩子的 `text` 在编辑器里也只显示「文字」。
 *
 * 数组是唯一另一种「值不住在 `.0`」的形态（`CONTRACT §2.6`）：`type: 'array'` 的节点，**值就住在
 * 节点自己的 code**（`2.4`），是一个 item 结构体列表；子元素是 item 的**字段定义**（schema），
 * 不是值路径。`.0` 与数组无关（没有「自身值」这一格）。**字典**（阶段 5）同形：值住在自己的 code，
 * 是 entry 列表；子元素是键元素 `<D>.0` + 模板字段（schema），也不是值路径。
 *
 * 初始值一句话（`CONTRACT §2.2` · A）：**只有根元素（`code` 不含 `.`）存初始值**，而且它不是
 * 「元素自己的值」，是**整棵子树的扁平值表**（键是完整 code，与存档 `tree` 同一套口径）。
 * 时间根是唯一例外：它就是时间值本身。子元素存 `initial` 就是坏卡（`E_VALIDATION`）。
 *
 * **换类型**（6 型矩阵）住在 `core/state-convert.ts` —— 那份要同时挪孩子 code、搬值、重挂引用，
 * 篇幅比这里剩下的活大得多。
 */
import { t } from '../i18n'
import { AppError } from './errors'
import {
  CODE,
  childrenOf,
  elementAt,
  isDictionaryKeyElement,
  isInsideContainer,
  isRecord,
  parentOfCode,
  rootCodeOf,
  subtreeCodes,
} from './state-codes'
import { addChildValue, arrayRootOf, cloneValue, remapArrayValue, structsAt } from './state-array'
import { fieldDefaultOf } from './state-values'
import { NO_HOLIDAYS } from './holidays'
import { defaultTimeOf } from './timevalue'
import type {
  ArrayValue,
  Card,
  InitialTable,
  StateElement,
  StateValue,
  TimeMode,
  Tree,
  TreeValue,
} from './types'

function invalid(message: string, detail: unknown): AppError {
  return new AppError('E_VALIDATION', { message, nextStep: t('next.editor'), detail })
}

/**
 * 一个**引用**覆盖的所有值路径（引用 = 元素 code 或 `<code>.0` 自身值路径）：
 * 深度优先、自身值在前、同级按 code 升序。
 * 元素 code：叶子 ⇒ `[code]`；有孩子的标量 ⇒ `[code.0, …子树…]`；
 * **数组 / 字典 ⇒ 只有 `[code]`**（字段定义 / 条目模板不是值路径，不下钻）。
 * `<code>.0`：只覆盖**这一个**自身值（它只对「有孩子的标量」成立；叶子 / 容器 / 不存在的父 ⇒ `[]`）。
 * 认不出来 ⇒ `[]`（`reads` / `writable` 里手写的悬空引用靠这一条判，不抛异常）。
 */
export function pathsOf(state: StateElement[], ref: string): string[] {
  const element = state.find((item) => item.code === ref)
  if (!element) {
    // `<code>.0` 是自身值的路径：只有「有孩子的标量」才有这一格
    if (!ref.endsWith('.0')) return []
    const base = state.find((item) => item.code === ref.slice(0, -2))
    if (!base || base.type === 'array' || base.type === 'dictionary') return []
    return pathsOf(state, base.code)[0] === ref ? [ref] : []
  }
  // 容器的字段定义 / 条目模板是 schema：它自己不产出值路径
  if (isInsideContainer(state, ref)) return []
  if (element.type === 'array' || element.type === 'dictionary') return [ref]
  const children = childrenOf(state, ref)
  const paths: string[] = []
  paths.push(children.length > 0 ? `${ref}.0` : ref)
  for (const child of children) paths.push(...pathsOf(state, child.code))
  return paths
}

/**
 * 一条**值路径**属于哪个元素：叶子就是自己的 code，有孩子的节点是 `<code>.0`，数组 / 字典是它自己的 code。
 * 容器的字段定义不返回值路径 —— 这里返回 `undefined`（引擎据此把「写容器字段」与「路径不存在」都判成链的错）。
 */
export function elementOfPath(state: StateElement[], path: string): StateElement | undefined {
  const own = state.find((element) => element.code === path)
  if (own) return isInsideContainer(state, path) ? undefined : own
  if (!path.endsWith('.0')) return undefined
  const base = state.find((element) => element.code === path.slice(0, -2))
  if (!base) return undefined
  return pathsOf(state, base.code).includes(path) ? base : undefined
}

/**
 * 某个 code 所属根元素的 `initial` 表（**拷贝**，调用方拿它算新卡）。
 * 时间根不走这里（它的 `initial` 就是时间值）；表坏了 ⇒ `E_VALIDATION`。
 */
export function initialTableOf(state: StateElement[], code: string): InitialTable {
  const root = elementAt(state, rootCodeOf(code))
  if (!isRecord(root.initial))
    throw invalid(t('issue.initialTable', { code: root.code }), { code: root.code })
  return { ...root.initial }
}

/** 把一个根元素的初始值换成新的那张表（只换这一格，别的元素原样） */
export function withInitialTable(card: Card, rootCode: string, table: InitialTable): Card {
  return {
    ...card,
    state: card.state.map((item) => (item.code === rootCode ? { ...item, initial: table } : item)),
  }
}

/**
 * 把**根元素的初始值**摊平成扁平树：非时间根摊平它那张表，时间根就是时间值本身
 * （深拷贝，不与卡共享引用：数组 / item 对象 / 嵌套数组也逐层复制）。根元素缺 `initial` ⇒ `E_VALIDATION`。
 *
 * 覆盖不全 / 多键 / 类型不符**不在这里判** —— 那是 `cardIssues` 的清单。
 */
export function initialTreeOf(card: Card): Tree {
  const tree: Tree = {}
  for (const element of card.state) {
    if (element.code.includes('.')) continue
    const value = element.initial
    if (value === undefined || value === null) {
      throw invalid(t('issue.missingInitial', { code: element.code }), { code: element.code })
    }
    if (element.type === 'time') {
      // 时间根的 initial 就是时间值本身（深拷贝，不与卡共享引用）
      tree[element.code] = cloneValue(value) as TreeValue
      continue
    }
    for (const [path, item] of Object.entries(value as InitialTable)) {
      tree[path] = cloneValue(item)
    }
  }
  return tree
}

/**
 * 给一个元素加孩子：孩子是文字、没有 `initial`，编号取下一个空位。
 * 标量元素**不转换类型**：它原来的自身值在所属根的初始值表里从 `<code>` 搬到 `<code>.0`，
 * 新孩子的值路径补一条空串。
 *
 * 容器子树下面是「每个实例都补这个键」：数组的每个 item、字典的每条 entry 都补（`addChildValue`），
 * 值路径仍是**最外层容器**那一条。**标量字段也能加孩子**（与普通节点同权）。
 * 时间不能有孩子；不存在的 code 也是错（都 `E_VALIDATION`）。字典的键元素不能有孩子（`E_VALIDATION`）。
 */
export function addChild(card: Card, code: string): Card {
  const element = elementAt(card.state, code)
  if (element.type === 'time') throw invalid(t('issue.timeChild', { code }), { code })
  if (isDictionaryKeyElement(card.state, element))
    throw invalid(t('issue.dictionaryKeyChild', { code }), { code })

  const children = childrenOf(card.state, code)
  const lastSegment = children.length === 0 ? 0 : Number(children[children.length - 1].code.split('.').at(-1))
  const childCode = `${code}.${lastSegment + 1}`
  const child: StateElement = {
    code: childCode,
    name: t('editor.newChildName', { code: childCode }),
    note: '',
    type: 'text',
  }
  const table = initialTableOf(card.state, code)
  const arrayRoot = arrayRootOf(card.state, code)
  if (arrayRoot !== undefined) {
    // 容器子树里：新字段的默认值写进每一层的每个 item / entry，值路径仍是**最外层容器**那一条
    table[arrayRoot] = addChildValue(
      card.state,
      arrayRoot,
      table[arrayRoot] as ArrayValue,
      code,
      childCode,
      fieldDefaultOf(card.state, child),
    )
  } else {
    if (children.length === 0) {
      table[`${code}.0`] = table[code]
      delete table[code]
    }
    table[childCode] = ''
  }
  // 新孩子插在父的整棵子树之后（左栏按 `state[]` 顺序渲染，追加到末尾就会掉到整棵树最底下）
  const state = [...card.state]
  const subtree = new Set(subtreeCodes(card.state, code))
  let insertAt = state.findIndex((item) => item.code === code) + 1
  state.forEach((item, index) => {
    if (subtree.has(item.code)) insertAt = index + 1
  })
  state.splice(insertAt, 0, child)
  return withInitialTable({ ...card, state }, rootCodeOf(code), table)
}

/**
 * 删一个元素（连同子树）并返回**全量**映射（面板表要跟着重挂）：键 = 删之前的每个状态元素 code，
 * 值 = 它的新 code（被删的给 `undefined`）。
 */
export function removeNodeWithMapping(
  card: Card,
  code: string,
): { card: Card; mapping: Map<string, string | undefined> } {
  return removeNodePlan(card, code)
}

/**
 * 删一个元素：自身值 + 整棵子树一起走；同层兄弟按顺序重排为 `1..n`（`.0` 自身值不动），
 * 链上的 `reads` / `writable` 跟着映射；**每个根元素的初始值表也按同一张映射表搬** ——
 * 被删子树的键整批消失、重排的兄弟（含 `<code>.0`）改名、删光孩子的标量把 `parent.0` 搬回 `parent`。
 * 数组 / 字典值里的字段键跟着同一张映射表改名 / 消失（`remapArrayValue`）。
 * 时间元素与字典的**键元素**删不得（`E_VALIDATION`）。
 */
export function removeNode(card: Card, code: string): Card {
  return removeNodePlan(card, code).card
}

/** `removeNode` 的实现：算完新卡之后顺手把「旧 code → 新 code」的全量映射交出去 */
function removeNodePlan(card: Card, code: string): { card: Card; mapping: Map<string, string | undefined> } {
  const element = elementAt(card.state, code)
  if (element.type === 'time') throw invalid(t('error.timeNotRemovable'), { code })
  if (isDictionaryKeyElement(card.state, element)) {
    throw invalid(t('issue.dictionaryKeyRemove', { code }), { code })
  }

  // 删源数组 / 被投影或筛选的字段：引用会悬空 ⇒ 一律拒绝（item 删除才走条件级联）
  const refs = card.state.filter((item) => item.type === 'ref')
  const inside = (path: string) => path === code || path.startsWith(`${code}.`)
  const sourceRef = refs.find((ref) => ref.refSource !== undefined && inside(ref.refSource))
  const fieldRef = refs.find(
    (ref) =>
      (ref.refFields ?? []).some(inside) || (ref.refFilter !== undefined && inside(ref.refFilter.field)),
  )
  if (sourceRef !== undefined) {
    throw invalid(t('issue.removeRefSource', { code, ref: sourceRef.code }), { code, ref: sourceRef.code })
  }
  if (fieldRef !== undefined) {
    throw invalid(t('issue.removeRefField', { code, ref: fieldRef.code }), {
      code,
      ref: fieldRef.code,
    })
  }
  const removed = new Set(subtreeCodes(card.state, code))
  const parent = parentOfCode(code)
  // 根 = `parentOfCode` 返回 undefined（全模块唯一的根判据）
  const siblings =
    parent === undefined
      ? card.state.filter((item) => parentOfCode(item.code) === undefined)
      : childrenOf(card.state, parent)

  // 旧 code → 新 code：剩下的非时间兄弟**按顺序**重排成 1..n（连同整棵子树）。
  // 不按「原编号 - 1」推：列表本来有洞（删掉中间一格是合法卡）时那样会留下洞，
  // 删掉第一个孩子后第一个孩子就不是 1 了。顶层（`parent === undefined`）没有前缀点，
  // 新 code 就是纯数字：`2` 重排成 `1`，不是 `.1`。
  const mapping = new Map<string, string>()
  // 按编号（最后一段）排序：`state[]` 的顺序是显示顺序，重排依据是 code 的大小。
  // 坏 code 不参与重排；时间 `0` 永远不改名（否则会拼出 `-1` 或撞掉 `0`）。
  // 字典的**键元素** `<D>.0` 也不参与：它的编号是键 schema 的固定位（模板字段从 `.1` 起），
  // 让它跟着重排会把 `.0` 挪成 `.1`，字典当场没有键元素。
  const remaining = siblings
    .filter((sibling) => !removed.has(sibling.code) && CODE.test(sibling.code) && sibling.type !== 'time')
    .filter((sibling) => !isDictionaryKeyElement(card.state, sibling))
    .sort((left, right) => Number(left.code.split('.').at(-1)) - Number(right.code.split('.').at(-1)))
  let ordinal = 0
  for (const sibling of remaining) {
    ordinal += 1
    const renamed = parent === undefined ? String(ordinal) : `${parent}.${ordinal}`
    for (const oldCode of subtreeCodes(card.state, sibling.code)) {
      const newCode = renamed + oldCode.slice(sibling.code.length)
      mapping.set(oldCode, newCode)
      // 元素自己的值住在隐式 `.0`：它也是值路径，初始值表与链引用要一起搬
      mapping.set(`${oldCode}.0`, `${newCode}.0`)
    }
  }

  const state = card.state
    .filter((item) => !removed.has(item.code))
    .map((item) => (mapping.has(item.code) ? { ...item, code: mapping.get(item.code) as string } : item))

  // 删光了孩子：自身值从 `.0` 搬回父 code（与 addChild 的搬运对称）；
  // 初始值表的键与链引用的 `<parent>.0` 也一起收成父 code —— 那个值路径已经不存在了。
  const parentElement = parent === undefined ? undefined : state.find((item) => item.code === parent)
  if (
    parent !== undefined &&
    parentElement &&
    parentElement.type !== 'array' &&
    parentElement.type !== 'dictionary' &&
    childrenOf(state, parent).length === 0
  ) {
    mapping.set(`${parent}.0`, parent)
  }

  // 值路径 = 元素 code（`.0` 那一格也在 mapping 里），所以初始值表键与链引用走同一张表
  const mapCode = (path: string): string | undefined => {
    if (removed.has(path) || [...removed].some((gone) => path.startsWith(`${gone}.`))) return undefined
    return mapping.get(path) ?? path
  }

  // 根元素的旧表按「新 code」索引：删完后元素可能已经改名，先记下来再套用
  const tables = new Map<string, InitialTable>()
  for (const old of card.state) {
    if (old.code.includes('.') || old.type === 'time' || removed.has(old.code)) continue
    if (!isRecord(old.initial)) continue
    tables.set(mapping.get(old.code) ?? old.code, old.initial)
  }

  const nextState = state.map((item) => {
    if (item.code.includes('.') || item.type === 'time') return item
    const old = tables.get(item.code)
    if (old === undefined) return item
    const table: InitialTable = {}
    for (const [path, value] of Object.entries(old)) {
      const moved = mapCode(path)
      if (moved === undefined) continue
      // 数组 / 字典值里的字段键也跟着重排（`2.4.2` ⇒ `2.4.1`）；非容器值原样搬
      table[moved] =
        elementOfPath(card.state, path)?.type === 'array' ||
        elementOfPath(card.state, path)?.type === 'dictionary'
          ? remapArrayValue(card.state, path, value as ArrayValue, mapping, removed)
          : value
    }
    return { ...item, initial: table }
  })

  const chain = card.chain.map((node) => ({
    ...node,
    reads: node.reads.flatMap((ref) => {
      const mapped = mapCode(ref)
      return mapped === undefined ? [] : [mapped]
    }),
    writable: node.writable.flatMap((ref) => {
      const mapped = mapCode(ref)
      return mapped === undefined ? [] : [mapped]
    }),
  }))
  const imageNode =
    card.imageNode === undefined
      ? undefined
      : {
          ...card.imageNode,
          reads: card.imageNode.reads.flatMap((ref) => {
            const mapped = mapCode(ref)
            return mapped === undefined ? [] : [mapped]
          }),
        }

  // ref 定义里的 code 也要跟着重排（源数组 / 投影字段 / 筛选字段）；指向已删的 ⇒ 拒绝
  const remapRefCode = (path: string, refCode: string): string => {
    const mapped = mapCode(path)
    if (mapped === undefined) {
      throw invalid(t('issue.removeRefDangling', { code, ref: refCode, target: path }), {
        code,
        ref: refCode,
        target: path,
      })
    }
    return mapped
  }
  const remappedState = nextState.map((item) => {
    if (item.type !== 'ref') return item
    const filter = item.refFilter
    return {
      ...item,
      ...(item.refSource === undefined ? {} : { refSource: remapRefCode(item.refSource, item.code) }),
      ...(item.refFields === undefined
        ? {}
        : { refFields: item.refFields.map((field) => remapRefCode(field, item.code)) }),
      ...(filter === undefined
        ? {}
        : { refFilter: { ...filter, field: remapRefCode(filter.field, item.code) } }),
    }
  })

  // 面板表要的不是「谁被改名」，而是**旧 code → 新 code 的全量映射**（没动的给恒等项）
  const full = new Map<string, string | undefined>()
  for (const old of card.state) {
    const mapped = mapCode(old.code)
    full.set(old.code, mapped === undefined ? undefined : mapped)
  }

  return {
    card: { ...card, state: remappedState, chain, ...(imageNode === undefined ? {} : { imageNode }) },
    mapping: full,
  }
}

/**
 * 编辑器换类型前的提示用：这个数组元素 / 数组字段一共会丢掉多少个 item
 * （每个实例 `len - 1` 之和；嵌套字段按每个外层 item 各算一次）。
 */
export function arrayDiscardedCount(card: Card, code: string): number {
  const root = arrayRootOf(card.state, code)
  if (root === undefined) return 0
  const table = initialTableOf(card.state, code)
  if (root === code) return countDiscarded(table[code])
  return structsAt(card.state, root, table[root], parentOfCode(code) as string).reduce(
    (sum, object) => sum + countDiscarded(object[code]),
    0,
  )
}

/** 一份数组值里会丢掉的 item 数（`[]` / 单元素都是 0） */
function countDiscarded(value: unknown): number {
  return Array.isArray(value) ? Math.max(0, value.length - 1) : 0
}

/**
 * 编辑器改初始值走这一条：把 `value` 写进「拥有这条值路径的根元素的初始值表」。
 * 时间根的路径就是它自己的 code（值就是时间值本身）。数组路径写的就是整份数组。
 * `path` 不属于任何根的初始值 ⇒ `E_VALIDATION`（点名 path）。不校验值得类型（那是 `cardIssues`）。
 */
export function setInitial(card: Card, path: string, value: TreeValue): Card {
  const rootCode = rootCodeOf(path)
  const root = elementAt(card.state, rootCode)
  if (root.type === 'time') {
    if (path !== rootCode) throw invalid(t('issue.initialPath', { path }), { path })
    return {
      ...card,
      state: card.state.map((item) =>
        item.code === rootCode ? { ...item, initial: value as StateValue } : item,
      ),
    }
  }
  const table = initialTableOf(card.state, path)
  if (!(path in table)) throw invalid(t('issue.initialPath', { path }), { path })
  table[path] = value
  return withInitialTable(card, rootCode, table)
}

/**
 * 换时间模式：时间初始值重置成新模式的默认值；`days-minute` 删掉节日那一格，
 * 从天数模式切回年份模式则补一份三个都是 `false` 的节日勾选。
 * 卡上多出来的字段（如 `granularityUpper`）原样留着 —— 不读、不改。
 */
export function setTimeMode(card: Card, mode: TimeMode): Card {
  const state = card.state.map((element) => {
    if (element.type !== 'time') return element
    const next: StateElement = { ...element, timeMode: mode, initial: defaultTimeOf(mode) }
    if (mode === 'days-minute') {
      delete next.holidays
      return next
    }
    next.holidays = { ...NO_HOLIDAYS, ...element.holidays }
    return next
  })
  return { ...card, state }
}
