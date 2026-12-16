/**
 * 换类型（阶段 5 · 第二批）：**6 型矩阵**。数据层唯一的换类型入口 `setElementType` 住在这里，
 * 外加编辑器确认框要用的 `conversionWarningsOf`（纯函数：同一份推导，不另写一套判断）。
 *
 * 合法类型六种：`text` / `integer` / `enum` / `array` / `dictionary` / `ref`（`time` 只住根 `0`，
 * 不在矩阵里）。**没有任何类型组合会被拒绝** —— 唯一拒绝的是「位置上不可能」的那几条：
 * 时间两个方向、字典键元素 `<D>.0` 换成容器 / 引用（键 schema 约束）。
 *
 * 矩阵（行 = 源，列 = 目标；对角线 = 恒等）：
 *
 * ```text
 * 四标量 → 四标量     只清空自身值（目标空值）；孩子与孩子值一个字不动
 * 四标量 → 数组       自身值 → 新首字段 .1；原孩子整体后移成 .2…；值 = 一条 item
 * 四标量 → 字典       自身值 → 键元素 .0；孩子留成同 code 的模板字段；值 = 一条 entry
 * 数组 → 四标量       自身值恒空；字段原 code 留成孩子；只取第 1 项
 * 字典 → 四标量       自身值恒空；键 .0 → 孩子 .1、模板 .k → 孩子 .(k+1)；只取键序第 1 条
 * 数组 → 字典        原字段 code / 值一个字不动，另插新文本键 .0（条目N）；id 原样；按键序落
 * 字典 → 数组         .0 → 首字段 .1、模板 .k (k≥1) → .(k+1)；id 原样；按键序展开
 * ```
 *
 * 三条口径钉死在这里：
 *   · **一次算完**：先在内存里算出完整新卡（元素表 + 初始值 + 引用重挂 + 警告），入参一个字节不动；
 *   · **容器子树里的字段也是可换类型的行**（C10）：schema 只改一次，值逐 item / 逐 entry 套同一套矩阵；
 *     0 项 / 0 条 ⇒ 只改 schema。字典的**键元素**是键 schema（只有文字 / 整数 / 下拉），走另一条窄路；
 *   · **键值空 / 重复 / 超长 / 非标量一律自动生成**（`条目N` / 最小未用整数 / 白名单未用值），
 *     一条记录都不丢，也不拒绝整次转换。
 */
import { t } from '../i18n'
import { AppError } from './errors'
import { remapImageNodeReads } from './image'
import {
  childrenOf,
  dictionaryKeyOf,
  elementAt,
  isDictionaryKeyElement,
  isInsideContainer,
  isRecord,
  parentOfCode,
  rootCodeOf,
  subtreeCodes,
} from './state-codes'
import { arrayRootOf, cloneValue, structsAt } from './state-array'
import { keyMakerOf } from './state-convert-key'
import { initialTableOf, withInitialTable } from './state-data'
import { isItemId, refScopeLengthOf, refSourceOf } from './state-ref-type'
import {
  compareKeys,
  fieldDefaultOf,
  refPlaceholderOf,
  scalarDefaultOf,
  sortedEntriesOf,
} from './state-values'
import type {
  Card,
  ChainNode,
  InitialTable,
  ItemObject,
  StateElement,
  StateType,
  StateValue,
  TreeValue,
} from './types'

/** 四个「自身值 + 孩子」的标量型（矩阵上半 / 左半） */
const SCALARS: StateType[] = ['text', 'integer', 'enum', 'ref']

/** 字典键元素能住的三种类型（键值只能是非空标量） */
const KEY_TYPES: StateType[] = ['text', 'integer', 'enum']

function isScalar(type: StateType): boolean {
  return SCALARS.includes(type)
}

function isList(type: StateType): boolean {
  return type === 'array' || type === 'dictionary'
}

/** 换类型那一刻的「空自身值」：四种标量各自的目标空值（引用的空指针可能是 `{ scope, id }`） */
function blankOf(state: StateElement[], element: StateElement): StateValue {
  if (element.type === 'ref') return refPlaceholderOf(state, element) as StateValue
  // 标量默认值只有三种：文字 / 整数 / 下拉 —— 都落在 `StateValue` 里
  return scalarDefaultOf(element) as StateValue
}

/** 换类型后的元素：`type` 换掉，旧类型的专属格子整批退场（新类型要的那几格再补） */
function retypedOf(element: StateElement, type: StateType): StateElement {
  const next: StateElement = { ...element, type }
  delete next.values
  delete next.min
  delete next.max
  delete next.stepMin
  delete next.stepMax
  delete next.timeMode
  delete next.holidays
  delete next.refSource
  delete next.refFields
  delete next.refFilter
  // 目标 enum 的白名单不从源抄（源不是 enum 就没有）—— 草稿态，作者保存前补
  if (type === 'enum') next.values = Array.isArray(element.values) ? [...element.values] : []
  return next
}

/**
 * 元素声明的副本换到另一个 code（新首字段 / 键元素承接源的声明用）：
 * `name` / `note` / 类型专属格子照抄，`code` 与 `type` 由调用方给。
 */
function declaredAs(source: StateElement, code: string, type: StateType): StateElement {
  const next: StateElement = { code, name: source.name, note: source.note, type }
  if (type === 'enum') next.values = Array.isArray(source.values) ? [...source.values] : []
  if (type === 'integer') {
    if (source.min !== undefined) next.min = source.min
    if (source.max !== undefined) next.max = source.max
    if (source.stepMin !== undefined) next.stepMin = source.stepMin
    if (source.stepMax !== undefined) next.stepMax = source.stepMax
  }
  if (type === 'ref') {
    if (source.refSource !== undefined) next.refSource = source.refSource
    if (source.refFields !== undefined) next.refFields = [...source.refFields]
    if (source.refFilter !== undefined) next.refFilter = { ...source.refFilter }
  }
  return next
}

/**
 * `oldCode` 的整棵子树按 `oldCode → newCode` 记进映射（含子孙的 code）。
 *
 * **`<code>.0` 那一格也要一起搬**：它是「有孩子的标量」的**自身值路径**（不进 `state[]`，所以
 * `subtreeCodes` 抓不到它），却真实出现在 `reads` / `writable` / `refFields` 与 item 值里。
 * 漏掉它就会出现「孩子 code 移位了、自己的 `.0` 还停在旧编号」的坏卡。
 */
function mapSubtree(
  state: StateElement[],
  mapping: Map<string, string>,
  oldCode: string,
  newCode: string,
): void {
  for (const code of subtreeCodes(state, oldCode)) {
    const shifted = newCode + code.slice(oldCode.length)
    mapping.set(code, shifted)
    mapping.set(`${code}.0`, `${shifted}.0`)
  }
}

/**
 * 把一份 item / entry 值里的**键**按映射改名（每一层都走）。
 * 只认 code 形状的键：`id` / `scope` 这类不是 code，永远不在映射里，原样留着。
 */
function renameCodesDeep(value: unknown, mapping: Map<string, string>): unknown {
  if (mapping.size === 0) return cloneValue(value)
  if (Array.isArray(value)) return value.map((item) => renameCodesDeep(item, mapping))
  if (!isRecord(value)) return value
  const out: Record<string, unknown> = {}
  for (const [key, item] of Object.entries(value))
    out[mapping.get(key) ?? key] = renameCodesDeep(item, mapping)
  return out
}

// —— 键值的可用性判断与自动生成（C6）住在 `state-convert-key.ts` ——

// —— 值树：扁平初始值表 ↔ 嵌套值（与 item / entry 对象里的同一形状） ——

/**
 * 从根元素的初始值表里取出 `code` 这棵子树的**整棵值**（嵌套形）：
 * 容器 ⇒ 整份列表；没孩子的标量 ⇒ 裸值；有孩子的标量 ⇒ `{ '<code>.0': 自身值, '<孩子 code>': 孩子值, … }`。
 */
function valueFromTable(state: StateElement[], code: string, table: InitialTable): unknown {
  const element = elementAt(state, code)
  if (isList(element.type)) return cloneValue(table[code])
  const children = childrenOf(state, code)
  if (children.length === 0) return cloneValue(table[code])
  const out: Record<string, unknown> = { [`${code}.0`]: cloneValue(table[`${code}.0`]) }
  for (const child of children) out[child.code] = valueFromTable(state, child.code, table)
  return out
}

/** 把 `code` 这棵子树的整棵值摊回初始值表（先清掉这棵子树的键，再按新 schema 重铺） */
function writeValueToTable(state: StateElement[], code: string, value: unknown, table: InitialTable): void {
  for (const key of Object.keys(table)) {
    if (key === code || key.startsWith(`${code}.`)) delete table[key]
  }
  writeNodeToTable(state, code, value, table)
}

function writeNodeToTable(state: StateElement[], code: string, value: unknown, table: InitialTable): void {
  const element = elementAt(state, code)
  if (isList(element.type)) {
    table[code] = cloneValue(value ?? []) as TreeValue
    return
  }
  const children = childrenOf(state, code)
  if (children.length === 0) {
    table[code] = cloneValue(value ?? blankOf(state, element)) as TreeValue
    return
  }
  const source = isRecord(value) ? value : {}
  table[`${code}.0`] = cloneValue(source[`${code}.0`] ?? blankOf(state, element)) as TreeValue
  for (const child of children) writeNodeToTable(state, child.code, source[child.code], table)
}

/** 一个标量的自身值：有孩子时住 `<code>.0`，没孩子就是值本身 */
function ownOf(value: unknown, code: string, kids: StateElement[]): unknown {
  if (kids.length === 0) return value
  return isRecord(value) ? value[`${code}.0`] : undefined
}

/** 一份列表值里的记录数（坏值 ⇒ 0） */
function recordCountOf(value: unknown): number {
  return Array.isArray(value) ? value.filter((item) => isRecord(item)).length : 0
}

// —— 布局：schema 那一半（只改一次，容器子树里的所有实例共用） ——

interface Layout {
  /** 换完类型的完整元素表 */
  state: StateElement[]
  /** 旧 code → 新 code（只含被移位的子树；元素自己的 code 不变） */
  mapping: Map<string, string>
  /** 这次新长出来的孩子（四标量 → 数组的首字段、四标量 / 数组 → 字典的键元素） */
  created: StateElement[]
}

function layoutOf(card: Card, code: string, type: StateType): Layout {
  const element = elementAt(card.state, code)
  const from = element.type
  const oldKids = childrenOf(card.state, code)
  const mapping = new Map<string, string>()
  const created: StateElement[] = []

  if (isScalar(from) && type === 'array') {
    // C2：新首字段 .1 承接源声明，原孩子整体后移一位（含子树）。
    // 源自己的**自身值路径** `<code>.0` 也搬过去 —— 新首字段就是它那一列（引用跟着走）
    created.push(declaredAs(element, `${code}.1`, from))
    mapping.set(`${code}.0`, `${code}.1`)
    oldKids.forEach((kid, index) => mapSubtree(card.state, mapping, kid.code, `${code}.${index + 2}`))
  } else if (isScalar(from) && type === 'dictionary') {
    // C3：键元素 .0 承接源声明（引用源 ⇒ 文字键），孩子留成同 code 的模板字段；一条 entry ⇒ 白名单够用
    created.push(declaredAs(element, `${code}.0`, KEY_TYPES.includes(from) ? from : 'text'))
  } else if (from === 'array' && type === 'dictionary') {
    // C5：原字段 code / 声明 / 值一个字不动，只在最前面插一个新键元素 `.0`（文本）。
    // 生成出来的键元素沿用作者看惯的那一格名字（与 addChild 给新孩子默认名同一个做法）
    created.push(
      declaredAs({ code, name: t('editor.dictionaryKey'), note: '', type: 'text' }, `${code}.0`, 'text'),
    )
  } else if (from === 'dictionary' && (type === 'array' || isScalar(type))) {
    // C5（字典 → 数组）/ C4（字典 → 四标量）：键 .0 → 首字段 .1、模板 .k → .(k+1)
    mapping.set(`${code}.0`, `${code}.1`)
    oldKids
      .filter((kid) => kid.code !== `${code}.0`)
      .forEach((kid) =>
        mapSubtree(card.state, mapping, kid.code, `${code}.${Number(kid.code.split('.').at(-1)) + 1}`),
      )
  }
  // 剩下两条不动孩子：四标量 → 四标量（C1）、数组 → 四标量（字段原 code 留成孩子）

  const state = card.state.map((item) => {
    if (item.code === code) return retypedOf(element, type)
    const mapped = mapping.get(item.code)
    return mapped === undefined ? item : { ...item, code: mapped }
  })
  const at = state.findIndex((item) => item.code === code) + 1
  state.splice(at, 0, ...created)
  return { state, mapping, created }
}

// —— 值那一半：把一棵子树的嵌套值按矩阵变成新值 ——

interface ValueInput {
  /** 新 schema */
  state: StateElement[]
  /** 旧 schema */
  oldState: StateElement[]
  code: string
  from: StateType
  to: StateType
  oldKids: StateElement[]
  newKids: StateElement[]
  mapping: Map<string, string>
  /** 自动生成出来的键（警告要点名） */
  generated: (string | number)[]
  /** 旧嵌套值 */
  value: unknown
}

/** 孩子 `oldCode → newCode` 的反查：新孩子对应的旧孩子 */
function oldKidOf(oldKids: StateElement[], newKid: StateElement, mapping: Map<string, string>): StateElement {
  return oldKids.find((kid) => (mapping.get(kid.code) ?? kid.code) === newKid.code) as StateElement
}

/** 一条记录里某个孩子的值：值在就用（键按映射改名），缺了就用这个孩子的默认值 */
function kidValueIn(
  record: unknown,
  oldKid: StateElement,
  newKid: StateElement,
  state: StateElement[],
  mapping: Map<string, string>,
): unknown {
  const raw = isRecord(record) ? record[oldKid.code] : undefined
  return raw === undefined ? fieldDefaultOf(state, newKid) : renameCodesDeep(raw, mapping)
}

/** 一条记录里的 id（有就原样保留，没有就发 id_1 —— 只有单条记录的那种形态会走到） */
function itemIdOf(record: Record<string, unknown>): string {
  return isItemId(record.id) ? record.id : 'id_1'
}

/** 字典值按**键序**排好的记录（坏值 ⇒ `[]`） */
function sortedEntries(state: StateElement[], code: string, value: unknown): Record<string, unknown>[] {
  if (!Array.isArray(value)) return []
  const element = state.find((item) => item.code === code) as StateElement
  return sortedEntriesOf(state, element, value) as Record<string, unknown>[]
}

/** 列表值的第一条记录（数组 = 存储顺序；字典 = 键序） */
function firstRecordOf(oldState: StateElement[], code: string, from: StateType, value: unknown): unknown {
  if (from === 'array') return Array.isArray(value) ? value[0] : undefined
  return sortedEntries(oldState, code, value)[0]
}

/** 值那一半的总入口：返回这个 code 的新嵌套值 */
function convertValue(input: ValueInput): unknown {
  const { state, oldState, code, from, to, oldKids, newKids, mapping } = input
  const element = elementAt(state, code)
  const blank = blankOf(state, element)

  // —— 目标是标量（C1 / C4）：自身值恒空（四标量互转同样走这一条），孩子值按记录或按原值搬 ——
  if (isScalar(to)) {
    if (oldKids.length === 0) return blank
    const record = isScalar(from) ? input.value : firstRecordOf(oldState, code, from, input.value)
    const out: Record<string, unknown> = { [`${code}.0`]: blank }
    for (const kid of newKids) {
      out[kid.code] = kidValueIn(record, oldKidOf(oldKids, kid, mapping), kid, state, mapping)
    }
    return out
  }

  // —— 目标是数组（C2 / C5）：一条或多条 item ——
  if (to === 'array') {
    if (isScalar(from)) {
      const item: ItemObject = {
        id: 'id_1',
        [`${code}.1`]: cloneValue(ownOf(input.value, code, oldKids)) as never,
      }
      for (const kid of newKids) {
        if (kid.code === `${code}.1`) continue
        item[kid.code] = kidValueIn(
          input.value,
          oldKidOf(oldKids, kid, mapping),
          kid,
          state,
          mapping,
        ) as never
      }
      return [item]
    }
    // 字典 → 数组：每条 entry 一个 item，id 原样，按键序展开
    return sortedEntries(oldState, code, input.value).map((entry) => {
      const item: ItemObject = { id: itemIdOf(entry) }
      for (const kid of newKids) {
        const old = oldKidOf(oldKids, kid, mapping)
        item[kid.code] = renameCodesDeep(entry[old.code], mapping) as never
      }
      return item
    })
  }

  // —— 目标是字典（C3 / C5） ——
  const keyElement = dictionaryKeyOf(state, elementAt(state, code)) as StateElement
  const maker = keyMakerOf(keyElement, input.generated)
  if (isScalar(from)) {
    const entry: ItemObject = {
      id: 'id_1',
      [`${code}.0`]: maker.take(ownOf(input.value, code, oldKids)) as never,
    }
    for (const kid of newKids) {
      if (kid.code === `${code}.0`) continue
      entry[kid.code] = kidValueIn(input.value, kid, kid, state, mapping) as never
    }
    return [entry]
  }
  // 数组 → 字典：原字段 code / 值一个字不动，每个 item 生成一个键（`条目1`、`条目2`……）
  const items = Array.isArray(input.value) ? input.value.filter((item) => isRecord(item)) : []
  const entries = items.map((item) => {
    const entry: ItemObject = { id: itemIdOf(item), [`${code}.0`]: maker.take(undefined) as never }
    for (const kid of oldKids) entry[kid.code] = renameCodesDeep(item[kid.code], mapping) as never
    return entry
  })
  return entries
}

// —— 权限与引用：code 移位之后整体重挂（规则 8） ——

/**
 * 读 / 写权限跟着 code 移位（单次映射，不许「`2.2→2.1` 之后又被 `2.1→2.0` 吃一遍」）。
 *
 * 两条落法：
 *   · 被移位的引用 ⇒ 改成新 code；
 *   · **读**里那个旧 code 现在住着这次新长出来的那一列（四标量 → 数组 / 字典的首字段 / 键元素
 *     沿用了旧编号）⇒ 旧引用留着：作者读的「第 `.1` 列」在转换后仍然是一个存在的、可读的列
 *     （判据钉着这一条：`stage5-conv-remap.test.js` / `stage5-conv-field.test.js`）。
 *     **写**不这么办：同一个旧 code 在转换后指向的是元素自己的值，留着等于凭空多给一格写权限（C7 没有这一条）。
 * 两种情况合成之后按首次出现去重（同一个 code 不重复列）。
 */
function remapCodes(
  codes: string[],
  mapping: Map<string, string>,
  createdCodes: Set<string>,
  keepCreated: boolean,
): string[] {
  const out: string[] = []
  const push = (code: string): void => {
    if (!out.includes(code)) out.push(code)
  }
  for (const code of codes) {
    const mapped = mapping.get(code)
    if (mapped === undefined) {
      push(code)
      continue
    }
    push(mapped)
    if (keepCreated && createdCodes.has(code)) push(code)
  }
  return out
}

function remapChain(chain: ChainNode[], mapping: Map<string, string>, created: StateElement[]): ChainNode[] {
  if (mapping.size === 0) return chain
  const createdCodes = new Set(created.map((element) => element.code))
  return chain.map((node) => ({
    ...node,
    reads: remapCodes(node.reads, mapping, createdCodes, true),
    writable: remapCodes(node.writable, mapping, createdCodes, false),
  }))
}

/**
 * 引用定义重挂（`refSource` / `refFields` / `refFilter.field`），再把**解析不了**的值清成空指针：
 * 源不再是容器、源所在的实例层数变了、投影字段挂不上 —— 三条都只清值 + 出警告，**绝不拒绝转换**。
 *
 * 只处理**受影响**的引用：它自己（或它的源 / 投影 / 筛选）就在这次转换的移位面上。
 * 被转换的那个元素自己跳过 —— 它的值刚由值那一半写进去（目标 `ref` 的草稿态就是那一步定的）。
 */
function remapRefs(
  card: Card,
  oldState: StateElement[],
  mapping: Map<string, string>,
  convertedCode: string,
): { card: Card; cleared: string[] } {
  const state = card.state.map((item) => {
    if (item.type !== 'ref') return item
    const filter = item.refFilter
    return {
      ...item,
      ...(item.refSource === undefined ? {} : { refSource: mapping.get(item.refSource) ?? item.refSource }),
      ...(item.refFields === undefined
        ? {}
        : { refFields: item.refFields.map((field) => mapping.get(field) ?? field) }),
      ...(filter === undefined
        ? {}
        : { refFilter: { ...filter, field: mapping.get(filter.field) ?? filter.field } }),
    }
  })
  const broken: string[] = []
  for (const oldRef of oldState) {
    if (oldRef.type !== 'ref' || oldRef.code === convertedCode) continue
    const touched = [
      oldRef.code,
      oldRef.refSource,
      ...(oldRef.refFields ?? []),
      oldRef.refFilter?.field,
    ].some((code) => code !== undefined && (code === convertedCode || mapping.has(code)))
    if (!touched) continue
    const code = mapping.get(oldRef.code) ?? oldRef.code
    const ref = state.find((item) => item.code === code)
    if (ref === undefined || ref.type !== 'ref') continue
    const source = refSourceOf(state, ref)
    const brokenNow =
      source === undefined ||
      refScopeLengthOf(state, ref) !== refScopeLengthOf(oldState, oldRef) ||
      !(ref.refFields ?? []).every((field) =>
        childrenOf(state, source.code).some((child) => child.code === field),
      )
    if (brokenNow) broken.push(code)
  }
  return { card: { ...card, state }, cleared: broken }
}

/** 把一条引用值里的**指针那一格**换成空指针（有孩子的引用值是 `{ '<code>.0': 指针, …孩子 }`） */
function clearedNodeValue(
  value: unknown,
  code: string,
  hasChildren: boolean,
  placeholder: StateValue,
): unknown {
  if (!hasChildren) return placeholder
  return { ...(isRecord(value) ? value : {}), [`${code}.0`]: placeholder }
}

/** 把 `codes` 里的引用值逐处清成空指针（元素级走根表，容器字段走每个 item / entry 的那一格） */
function withClearedPointers(card: Card, codes: string[]): Card {
  let next = card
  for (const code of codes) {
    const ref = next.state.find((item) => item.code === code) as StateElement
    const hasChildren = childrenOf(next.state, code).length > 0
    const placeholder = refPlaceholderOf(next.state, ref) as StateValue
    if (!isInsideContainer(next.state, code)) {
      const table = initialTableOf(next.state, code)
      const [path] = pathsOfOwn(next.state, code)
      table[path] = placeholder
      next = withInitialTable(next, rootCodeOf(code), table)
      continue
    }
    const root = arrayRootOf(next.state, code) as string
    const table = initialTableOf(next.state, code)
    const outer = cloneValue(table[root])
    for (const holder of structsAt(next.state, root, outer, parentOfCode(code) as string)) {
      holder[code] = clearedNodeValue(holder[code], code, hasChildren, placeholder) as never
    }
    table[root] = outer as TreeValue
    next = withInitialTable(next, rootCodeOf(code), table)
  }
  return next
}

/** 一条引用的自身值路径：有孩子 ⇒ `<code>.0`，叶子 ⇒ `<code>`（与 `pathsOf` 的第一条同一口径） */
function pathsOfOwn(state: StateElement[], code: string): string[] {
  return [childrenOf(state, code).length > 0 ? `${code}.0` : code]
}

// —— 警告（C7.3）：编辑器确认框的内容来源 ——

interface WarningInput {
  from: StateType
  to: StateType
  /** 源记录数（容器字段取各实例的最大值） */
  records: number
  /** 这次自动生成出来的键 */
  generated: (string | number)[]
  /** 被清成空指针的引用 code */
  cleared: string[]
  /** 被清空的非空自身值（四标量互转） */
  ownCleared: boolean
  /** 目标 enum 的键白名单不够用、键元素退回文字 */
  enumFellBack: boolean
}

/** 这次转换会造成的损失（中文清单；无损 ⇒ `[]`） */
function warningsOf(input: WarningInput): string[] {
  const warnings: string[] = []
  if (isList(input.from) && isScalar(input.to) && input.records >= 2) {
    warnings.push(t('convert.drop', { count: input.records - 1 }))
  }
  if (input.enumFellBack) warnings.push(t('convert.enumFallback'))
  // 键是「新加的一列」（数组 → 字典）或本来就要重发的（键元素换类型 / 自身值不可用）：
  // 只有后者是损失。数组 → 字典不进警告 —— 字段值一个字都没丢。
  if (input.generated.length > 0 && isScalar(input.from)) {
    warnings.push(t('convert.autoKeys', { keys: input.generated.join(t('prompt.fieldSeparator')) }))
  }
  if (input.cleared.length > 0) {
    warnings.push(t('convert.clearedRef', { refs: input.cleared.join(t('prompt.fieldSeparator')) }))
  }
  if (input.to === 'ref') warnings.push(t('convert.refPending'))
  if (input.ownCleared) warnings.push(t('convert.ownCleared'))
  return warnings
}

// —— 入口 ——

/** 一次转换的结果：新卡 + 会造成的损失清单（中文，编辑器确认框的内容来源） */
export interface Conversion {
  card: Card
  warnings: string[]
}

/** 转换的内部结果：单次映射（旧 code → 新 code，只含被移位的子树）也一并交出去 */
interface ConversionPlan extends Conversion {
  mapping: Map<string, string>
}

/** 拒绝的理由（只有位置约束这几条；类型组合一条都不拒） */
function refusalOf(state: StateElement[], element: StateElement, type: StateType): AppError | undefined {
  if (type === 'time' && element.type !== 'time') {
    return new AppError('E_VALIDATION', {
      message: t('issue.typeToTime', { code: element.code }),
      nextStep: t('next.editor'),
      detail: { code: element.code, type },
    })
  }
  if (element.type === 'time' && type !== 'time') {
    return new AppError('E_VALIDATION', {
      message: t('issue.typeFromTime', { code: element.code }),
      nextStep: t('next.editor'),
      detail: { code: element.code, type },
    })
  }
  // 字典的键元素是**键 schema**，不是普通字段：只许文字 / 整数 / 下拉，不能变成容器或引用
  if (isDictionaryKeyElement(state, element) && !KEY_TYPES.includes(type)) {
    return new AppError('E_VALIDATION', {
      message: t('issue.dictionaryKeyElementType', {
        code: parentOfCode(element.code) as string,
        key: element.code,
        type,
      }),
      nextStep: t('next.editor'),
      detail: { code: element.code, type },
    })
  }
  return undefined
}

/**
 * 字典**键元素**换类型（只有文字 / 整数 / 下拉）：schema 只改一次，键值逐条清成目标空值，
 * 再在**每个字典实例内部**去重（重复 / 不可用的自动生成，一条 entry 都不丢），最后按键序落。
 *
 * 条目列表先**深拷贝**再改：入参卡是编辑器草稿，探针（`conversionWarningsOf`）与确认框都跑在这条路上，
 * 就地写会让「取消确认」留下改坏的草稿（C8：入参 `card` 一个字节不动）。
 */
function convertKeyColumn(card: Card, code: string, type: StateType): ConversionPlan {
  const element = elementAt(card.state, code)
  const dictCode = parentOfCode(code) as string
  const table = initialTableOf(card.state, code)
  const root = arrayRootOf(card.state, code)
  /**
   * 逐条 entry 清键用的列表（**拷贝**，改动只落在拷贝上）。
   * 顶层字典 = `table[dictCode]` 整份列表；嵌套字典 = **持有这个字典字段的对象**（数组 item / 外来条目 /
   * 带孩子的标量字段值），`holder[dictCode]` 才是那一份条目列表 —— 不能直接拿 `structsAt(..., dictCode)`：
   * 它命中的是**条目本身**（`structsOf` 对容器返回 item / entry），拿不到列表。
   */
  const outer = root === undefined || root === dictCode ? undefined : cloneValue(table[root])
  const holders =
    outer === undefined ? [] : structsAt(card.state, root as string, outer, parentOfCode(dictCode) as string)
  const lists =
    outer === undefined
      ? [entriesOf(cloneValue(table[dictCode]))]
      : holders.map((holder) => entriesOf(cloneValue(holder[dictCode])))
  // 白名单装不下这些条目 ⇒ 键元素退回文字（C6 的回落；空白的 enum 白名单也算装不下）
  const most = Math.max(0, ...lists.map((list) => list.length))
  const fellBack = type === 'enum' && (element.values ?? []).length < most
  const retyped = fellBack ? declaredAs(element, code, 'text') : retypedOf(element, type)
  const state = card.state.map((item) => (item.code === code ? retyped : item))
  const nextTable = { ...table }
  const generated: (string | number)[] = []
  const key = elementAt(state, code)
  const blank = blankOf(state, key)
  for (const list of lists) {
    const maker = keyMakerOf(key, generated)
    // 先按矩阵把每个键清成目标空值（`text → integer` ⇒ 每个都是 0），再整列去重
    for (const entry of list) entry[code] = maker.take(blank) as never
    list.sort((left, right) => compareKeys(left[code], right[code]))
  }
  if (outer === undefined) {
    nextTable[dictCode] = lists[0] as TreeValue
  } else {
    holders.forEach((holder, index) => {
      holder[dictCode] = lists[index] as never
    })
    nextTable[root as string] = outer as TreeValue
  }
  const warnings = warningsOf({
    from: element.type,
    to: type,
    records: most,
    generated,
    cleared: [],
    ownCleared: false,
    enumFellBack: fellBack,
  })
  return {
    card: withInitialTable({ ...card, state }, rootCodeOf(code), nextTable),
    warnings,
    mapping: new Map(),
  }
}

/** 一份条目列表值（坏值 ⇒ `[]`） */
function entriesOf(value: unknown): Record<string, unknown>[] {
  return Array.isArray(value) ? (value.filter((entry) => isRecord(entry)) as Record<string, unknown>[]) : []
}

/**
 * 算一次转换（纯函数：入参 `card` 一个字节都不动）。
 *
 * 分两半走：**schema 那一半**（`layoutOf`）换类型、给新首字段 / 键元素排队、把孩子 code（含子树）记进映射；
 * **值那一半**把 `code` 这棵子树的整棵值读出来、按矩阵变成新值、摊回新 schema。
 * 容器子树里的字段走同一套值转换，只是**每个 item / entry 各转一份**（0 条 ⇒ 只有 schema）。
 */
function planOf(card: Card, code: string, type: StateType): ConversionPlan {
  const element = elementAt(card.state, code)
  if (isDictionaryKeyElement(card.state, element)) return convertKeyColumn(card, code, type)
  const from = element.type
  const oldKids = childrenOf(card.state, code)
  const inContainer = isInsideContainer(card.state, code)

  // 值槽：元素级一个（根表里的子树值）；容器字段每个 item / entry 一份
  const table = initialTableOf(card.state, code)
  const root = inContainer ? (arrayRootOf(card.state, code) as string) : ''
  const outer = inContainer ? cloneValue(table[root]) : undefined
  const holders = inContainer ? structsAt(card.state, root, outer, parentOfCode(code) as string) : []
  const oldValues = inContainer
    ? holders.map((holder) => cloneValue(holder[code]))
    : [valueFromTable(card.state, code, table)]
  const records = Math.max(0, ...oldValues.map((value) => (isScalar(from) ? 1 : recordCountOf(value))))

  const layout = layoutOf(card, code, type)
  const newKids = childrenOf(layout.state, code)
  const generated: (string | number)[] = []
  const newValues = oldValues.map((value) =>
    convertValue({
      state: layout.state,
      oldState: card.state,
      code,
      from,
      to: type,
      oldKids,
      newKids,
      mapping: layout.mapping,
      generated,
      value,
    }),
  )

  const nextTable = { ...table }
  if (inContainer) {
    holders.forEach((holder, index) => {
      holder[code] = newValues[index] as never
    })
    nextTable[root] = outer as TreeValue
  } else {
    writeValueToTable(layout.state, code, newValues[0], nextTable)
  }

  const base: Card = {
    ...card,
    state: layout.state.map((item) =>
      item.code === rootCodeOf(code) ? { ...item, initial: nextTable } : item,
    ),
    chain: remapChain(card.chain, layout.mapping, layout.created),
    imageNode: remapImageNodeReads(card.imageNode, layout.mapping, layout.created),
  }
  // 顶层 / 中间元素：初始值只在根元素身上；容器字段不动根的其它路径
  const remapped = remapRefs(base, card.state, layout.mapping, code)
  const cleared = remapped.cleared
  const finalCard = withClearedPointers(remapped.card, cleared)

  const own = isScalar(from) && isScalar(type) ? ownOf(oldValues[0], code, oldKids) : undefined
  const warnings = warningsOf({
    from,
    to: type,
    records,
    generated,
    cleared,
    ownCleared:
      isScalar(from) && isScalar(type) && own !== blankOf(layout.state, elementAt(layout.state, code)),
    enumFellBack: false,
  })
  return { card: finalCard, warnings, mapping: layout.mapping }
}

/**
 * 换一个元素的类型（**唯一入口**）。同类型 ⇒ 原样返回入参（不产生新卡、无警告）。
 * 位置不允许的组合（时间、字典键元素 → 容器 / 引用）⇒ `E_VALIDATION`，入参一个字节不动。
 */
export function setElementType(card: Card, code: string, type: StateType): Card {
  return setElementTypeWithMapping(card, code, type).card
}

/**
 * 换一个元素的类型，并交出**全量**映射（面板表要跟着重挂）：键 = 换之前的每个状态元素 code，
 * 值 = 它的新 code（映射不到 / 已不存在 ⇒ `undefined`）。
 */
export function setElementTypeWithMapping(
  card: Card,
  code: string,
  type: StateType,
): { card: Card; mapping: Map<string, string | undefined> } {
  const element = elementAt(card.state, code)
  const identity = new Map<string, string | undefined>(card.state.map((item) => [item.code, item.code]))
  if (element.type === type) return { card, mapping: identity }
  const refusal = refusalOf(card.state, element, type)
  if (refusal !== undefined) throw refusal
  const plan = planOf(card, code, type)
  const live = new Set(plan.card.state.map((item) => item.code))
  const mapping = new Map<string, string | undefined>()
  for (const old of card.state) {
    const mapped = plan.mapping.get(old.code) ?? old.code
    mapping.set(old.code, live.has(mapped) ? mapped : undefined)
  }
  return { card: plan.card, mapping }
}

/**
 * 这次转换会造成的损失（中文清单）：编辑器**转换前**拿它弹确认框，列出清空的值、丢弃的记录数、
 * 待选引用数（组长定稿 §6）。**无损转换返回 `[]`**；同类型、以及位置不允许的组合也都返回 `[]`
 * （后者由 `setElementType` 抛错，这里只负责「会发生什么」）。
 */
export function conversionWarningsOf(card: Card, code: string, type: StateType): string[] {
  const element = elementAt(card.state, code)
  if (element.type === type) return []
  if (refusalOf(card.state, element, type) !== undefined) return []
  return planOf(card, code, type).warnings
}
