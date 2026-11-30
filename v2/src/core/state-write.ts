/**
 * 一次写**落进容器值的哪一格**：字段列（`2.4.1` / `3.0` 这一列）、按 id（容器 `2.4` / `3` + 一条 item /
 * entry 的 id）两种落点的搬运。权限与「写的是什么」的判定住在 `engine.applyWrite`；这里只做值树的手术。
 *
 * 两个口径与整表写共用同一份真源，不许在这里重写：
 *   · 字段名 / `自身` ⇒ 字段 code 的归一走 `normalizeWriteValue`；
 *   · item / entry 的形状（字段全集 / 类型 / 范围）走 `arrayValueFits` / `dictionaryValueIssues`，
 *     嵌套数组的 id 生成走 `assignIdsDeep`。
 *
 * 所有函数都返回**新值**，不改入参；形状不对返回 `undefined`（调用方转 `E_VALIDATION`，tree 一个字不动）。
 */
import { t } from '../i18n'
import { childrenOf, elementAt, isRecord } from './state-codes'
import { assignIdsDeep } from './state-ref-type'
import { dictionaryValueIssues, fieldValueFits, sortedEntriesOf } from './state-values'
import type { ItemObject, ItemValue, StateElement } from './types'

/** 一条条目补上地址给的 id，并让 `id` 排在最前（整表写 / 按 id 写落出的键序一致） */
export function entryWithId(entry: ItemObject, id: string): ItemObject {
  const rest: ItemObject = { ...entry }
  delete rest.id
  return { id, ...rest }
}

/** 字典整表写 / 按 id 写的结果：成功给新条目列表（或那一条），失败给值层的具体报文 */
export type DictionaryWrite = { entries: ItemObject[] } | { entry: ItemObject } | { message: string }

/** 第一条值层报文（键规则 / 条目形状；没有就是干净） */
function firstIssue(state: StateElement[], element: StateElement, value: unknown): string | undefined {
  return dictionaryValueIssues(state, element, value)[0]
}

/**
 * 字典**整表替换**的落点：旧 id 必须都在（不能借带 id 新增）、新条目由机器编号、按键值升序，
 * 最后过一遍值层规则。`incoming` 已归一过（中文名 ⇒ code）。
 */
export function dictionaryTableWrite(
  state: StateElement[],
  element: StateElement,
  incoming: ItemObject[],
  oldValue: unknown,
): DictionaryWrite {
  const oldIds = new Set(
    (Array.isArray(oldValue) ? oldValue : []).flatMap((entry) =>
      isRecord(entry) && typeof entry.id === 'string' ? [entry.id] : [],
    ),
  )
  for (const entry of incoming) {
    if (!isRecord(entry) || typeof entry.id !== 'string' || oldIds.has(entry.id)) continue
    return { message: t('issue.dictionaryEntryIdUnknown', { code: element.code, id: entry.id }) }
  }
  const withIds = assignIdsDeep(state, element, incoming, oldValue) as ItemObject[]
  const entries = sortedEntriesOf(state, element, withIds)
  const message = firstIssue(state, element, entries)
  return message === undefined ? { entries } : { message }
}

/**
 * 字典**按 id 写**的落点：只换那一条（id 由地址给、嵌套数组的 id 接着这一条旧值生成）。
 *
 * 换完之后把**整份条目列表**排一遍并按值层规则再判一次 —— 与整表写 / 字段列写同一把尺：
 * 只查替换的那一条永远看不出「和别的条目撞键」（D9.5：按 id 写与整表写落出逐字相同的树）。
 */
export function dictionaryByIdWrite(
  state: StateElement[],
  element: StateElement,
  value: ItemObject,
  id: string,
  entries: ItemObject[],
  at: number,
): DictionaryWrite {
  const item = entryWithId(value, id)
  const [fixed] = assignIdsDeep(state, element, [item], [entries[at]]) as ItemObject[]
  const next = entries.map((entry, index) => (index === at ? fixed : entry))
  const message = firstIssue(state, element, sortedEntriesOf(state, element, next))
  return message === undefined ? { entry: fixed } : { message }
}

/** 字典字段列写 / 按 id 写之后重建整份列表：按键值升序排好（数组保持 item 顺序） */
export function reorderDictionary(
  state: StateElement[],
  element: StateElement,
  entries: ItemObject[],
): ItemObject[] {
  return sortedEntriesOf(state, element, entries)
}

/** 字典**字段列写**的落点：改完按键值重排，再过一遍值层规则 */
export function dictionaryColumnWrite(
  state: StateElement[],
  element: StateElement,
  patched: ItemObject[],
): DictionaryWrite {
  const entries = sortedEntriesOf(state, element, patched)
  const message = firstIssue(state, element, entries)
  return message === undefined ? { entries } : { message }
}

/**
 * 按数组层写字段：`container` 是当前这一层数组的 code（最外层容器 / 中间的 array 字段），
 * `current` 是它现在的 item 列表，`incoming` 是「这一层每个 item 的值」（长度必须相等）。
 */
export function patchFieldLayer(
  state: StateElement[],
  container: string,
  current: unknown,
  ref: string,
  incoming: unknown,
): unknown[] | undefined {
  if (!Array.isArray(current) || !Array.isArray(incoming) || current.length !== incoming.length) {
    return undefined
  }
  const next = [...current]
  for (let at = 0; at < next.length; at += 1) {
    const item = next[at]
    if (!isRecord(item)) return undefined
    const patched = patchFieldInItem(state, container, item, ref, incoming[at])
    if (patched === undefined) return undefined
    next[at] = patched
  }
  return next
}

/**
 * 在一层 item 对象里沿字段 code 下钻：**有孩子的字段**（对象字段、或「自身值 + 孩子」的标量字段）
 * 继续往里走，**array 字段多一层数组**（值继续按层嵌套），到 `ref` 自己那一格就按字段类型判值并写入。
 */
function patchFieldInItem(
  state: StateElement[],
  container: string,
  item: Record<string, unknown>,
  ref: string,
  incoming: unknown,
): ItemObject | undefined {
  const nextCode = `${container}.${ref.slice(container.length + 1).split('.')[0]}`
  const next = { ...item } as ItemObject
  if (nextCode === ref) {
    const field = elementAt(state, ref)
    const fixed = assignIdsDeep(state, field, incoming, item[ref])
    if (!fieldValueFits(state, field, fixed)) return undefined
    next[ref] = fixed as ItemValue
    return next
  }
  const field = elementAt(state, nextCode)
  if (field.type === 'array') {
    const patched = patchFieldLayer(state, nextCode, item[nextCode], ref, incoming)
    if (patched === undefined) return undefined
    next[nextCode] = patched as ItemValue
    return next
  }
  if (childrenOf(state, nextCode).length === 0 || !isRecord(item[nextCode])) return undefined
  const patched = patchFieldInItem(state, nextCode, item[nextCode], ref, incoming)
  if (patched === undefined) return undefined
  next[nextCode] = patched
  return next
}
