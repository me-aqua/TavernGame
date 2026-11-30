/**
 * 引用（ref）在界面这一层的取数：谁能当源、源数组 / 字典现在有哪些条目、一行引用显示什么、
 * 删掉一个条目会让哪些引用失效。
 *
 * 只做「读」与纯计算：写回卡 / 存档的活仍归 `setInitial` / `save.tree` 的调用方。
 * 口径来自 `core/state-ref-type.ts`：**一个 ref 恰好一个目标**（值 = 一个 id，或嵌套源的 `{ scope, id }`）、
 * 投影只认直接标量字段；这里不重复判一遍合法性 —— 那是 `refDefinitionIssues` / `refValueIssues` 的事。
 *
 * 源可以是**任意层级的容器**：顶层源的值是裸 id，嵌套源的值是 `{ scope, id }`，`scope` 逐层选外层
 * item / entry。层怎么数、每层从哪取 item 与解析引用值**同一把尺**（`instanceLayersOf` / `descendInItem`），
 * 界面这一侧只在它上面加「给人看的文字」。
 */
import {
  arrayRootOf,
  childrenOf,
  descendInItem,
  dictionaryKeyOf,
  instanceLayersOf,
  isInsideContainer,
  isItemId,
  isListItemType,
  isRecord,
  pathsOf,
  refFieldsOf,
  refIdOf,
  refPointerOf,
  rootCodeOf,
} from '../core/statetree'
import type { StateElement } from '../core/types'

/** 一处指向某个容器的引用：元素 + 它当前依赖的 id（判「删这一条会不会弄坏它」） */
export interface RefUse {
  element: StateElement
  /** 这一处的引用值依赖的 id：嵌套源是 `scope` 链 + 目标 id；坏值 ⇒ 空 */
  ids: string[]
}

/** 引用源的一档：`selectable = false` 的是**包含自己的容器**（引用它会递归） */
export interface SourceOption {
  element: StateElement
  selectable: boolean
}

/**
 * 能当引用源的容器（数组 / 字典），按状态树顺序。**嵌套容器也列**：数据层一直允许它当源
 * （值是 `{ scope, id }`），逐层选实例由 `RefValueEditor` 按 `sourceLayersOf` 画。
 * 包含自己的容器（引用会递归）⇒ 列出来但 `selectable = false`，让作者看得见它、也知道为什么不能选。
 */
export function sourceOptionsOf(state: StateElement[], own: StateElement): SourceOption[] {
  return state
    .filter((item) => isListItemType(item.type))
    .map((element) => ({ element, selectable: !containsCode(element.code, own.code) }))
}

/**
 * 一个引用源的**实例层**：从最外层容器到 `refSource` 自己（每层都是数组 / 字典）。
 * 顶层源 ⇒ 长度 1（值是裸 id）；嵌套源 ⇒ 长度 ≥ 2，`scope` 的格数 = 长度 − 1。
 */
export function sourceLayersOf(state: StateElement[], element: StateElement): string[] {
  const source = element.refSource
  const type = state.find((item) => item.code === source)?.type
  if (source === undefined || type === undefined || !isListItemType(type)) return []
  return [...instanceLayersOf(state, source), source]
}

/**
 * 按 `scope` 逐层走下去，返回**真的走通的那一截**与它那一层的 item 列表。
 * 作者换外层实例时，走不通的深层与目标必须当场失效（不能留着旧 id 装作还选着）。
 */
export function instanceWalkOf(
  layers: string[],
  rootItems: unknown,
  scope: string[],
): { scope: string[]; items: unknown } {
  const walked: string[] = []
  let items = rootItems
  for (let at = 0; at < layers.length - 1; at += 1) {
    const id = scope[at]
    if (id === undefined) break
    const item = itemOf(items, id)
    if (item === undefined) break
    walked.push(id)
    items = descendInItem(layers[at], layers[at + 1], item)
  }
  return { scope: walked, items }
}

/**
 * 一层实例的显示文字：字典层给键值（条目的业务身份），数组层给第一个标量字段的值。
 * 界面上**永远不出现裸 id** —— 没填就是空串。
 */
export function instanceLabelOf(
  state: StateElement[],
  layerCode: string,
  item: Record<string, unknown>,
): string {
  const element = state.find((candidate) => candidate.code === layerCode)
  if (element === undefined) return ''
  const field = dictionaryKeyOf(state, element) ?? scalarFieldsOf(state, layerCode)[0]
  return field === undefined ? '' : String(item[field.code] ?? '')
}

/** `code` 是不是 `own` 自己或它的祖先（引用它会引到自己身上） */
function containsCode(code: string, own: string): boolean {
  return own === code || own.startsWith(`${code}.`)
}

/** 源容器的直接标量字段：投影与筛选都只认文字 / 数字 / 下拉 */
export function scalarFieldsOf(state: StateElement[], sourceCode: string | undefined): StateElement[] {
  if (sourceCode === undefined) return []
  return childrenOf(state, sourceCode).filter(
    (field) => field.type === 'text' || field.type === 'integer' || field.type === 'enum',
  )
}

/** 卡里某个顶层容器现在的 item / entry 列表：按 code 找它所属根那张初始值表；找不到 ⇒ undefined */
export function initialItemsOf(state: StateElement[], sourceCode: string | undefined): unknown {
  if (sourceCode === undefined) return undefined
  const root = state.find((item) => item.code === rootCodeOf(sourceCode))
  const initial = root?.initial
  if (!isRecord(initial)) return undefined
  return initial[sourceCode]
}

/** 一条 item 满足筛选条件吗（没筛选取恒真；筛选只做单字段等值） */
export function passesFilter(item: Record<string, unknown>, filter: StateElement['refFilter']): boolean {
  if (filter === undefined) return true
  return item[filter.field] === filter.value
}

/** 源数组里能当候选的 item：有隐藏 id、满足筛选、不在 `taken` 里 */
export function candidatesOf(
  element: StateElement,
  items: unknown,
  taken: string[],
): Record<string, unknown>[] {
  if (!Array.isArray(items)) return []
  return items.filter(
    (item): item is Record<string, unknown> =>
      isRecord(item) &&
      isItemId(item.id) &&
      !taken.includes(item.id) &&
      passesFilter(item, element.refFilter),
  )
}

/** 按隐藏 id 找源 item（找不到 ⇒ undefined：那张卡的值已经悬空） */
export function itemOf(items: unknown, id: string): Record<string, unknown> | undefined {
  if (!Array.isArray(items)) return undefined
  return items.find((item) => isRecord(item) && item.id === id) as Record<string, unknown> | undefined
}

/**
 * 一行引用的文字：**字典源先给键值**（它是条目的业务身份，D12.5），再按 `refFields` 顺序拼投影字段的值
 * （界面上永远不出现裸 id）。
 */
export function rowTextOf(
  state: StateElement[],
  element: StateElement,
  item: Record<string, unknown>,
): string {
  const source = state.find((candidate) => candidate.code === element.refSource)
  const key = source === undefined ? undefined : dictionaryKeyOf(state, source)
  const parts = key !== undefined && key.code in item ? [String(item[key.code] ?? '')] : []
  parts.push(...refFieldsOf(state, element).map((field) => String(item[field.code] ?? '')))
  return parts.filter((text) => text !== '').join(' / ')
}

/** 一个引用值依赖的全部 id：顶层源 = 目标 id；嵌套源 = `scope` 链 + 目标 id（坏形状 ⇒ 空） */
function dependsOnOf(value: unknown): string[] {
  if (typeof value === 'string') return isItemId(value) ? [value] : []
  if (!isRecord(value)) return []
  const scope = Array.isArray(value.scope) ? value.scope.filter(isItemId) : []
  const id = refIdOf(value)
  return id === undefined ? scope : [...scope, id]
}

/** 所有**直接**指向 `code` 这个容器的引用（`valueOf` 读当前值） */
export function refUsesOf(state: StateElement[], code: string, valueOf: (path: string) => unknown): RefUse[] {
  const uses: RefUse[] = []
  /** 递归穿过条目里的对象字段 / 嵌套数组 / 嵌套字典，找到目标 ref 字段并记下它依赖的 id */
  const findIn = (struct: Record<string, unknown>, container: string, element: StateElement) => {
    for (const child of childrenOf(state, container)) {
      if (!(child.code in struct)) continue
      const value = struct[child.code]
      if (child.code === element.code) {
        uses.push({ element, ids: dependsOnOf(refPointerOf(state, element, value)) })
        continue
      }
      if ((child.type === 'array' || child.type === 'dictionary') && Array.isArray(value)) {
        for (const nested of value) if (isRecord(nested)) findIn(nested, child.code, element)
        continue
      }
      if (isRecord(value) && childrenOf(state, child.code).length > 0) {
        findIn(value, child.code, element)
      }
    }
  }
  for (const element of state) {
    if (element.type !== 'ref' || element.refSource !== code) continue
    if (!isInsideContainer(state, element.code)) {
      const [path] = pathsOf(state, element.code)
      if (path === undefined) continue
      uses.push({ element, ids: dependsOnOf(refPointerOf(state, element, valueOf(path))) })
      continue
    }
    const root = arrayRootOf(state, element.code)
    const items = root === undefined ? undefined : valueOf(root)
    if (!Array.isArray(items)) continue
    for (const item of items) if (isRecord(item)) findIn(item, root as string, element)
  }
  return uses
}

/**
 * 删 `id` 这一条会弄坏哪些引用：**一个 ref 恰好一个目标**，所以只要它的值依赖这个 id，
 * 删除就必须被拒绝（先改引用再删）。依赖它的引用原样列出来点名。
 */
export function referencesTo(uses: RefUse[], id: string): RefUse[] {
  return uses.filter((use) => use.ids.includes(id))
}
