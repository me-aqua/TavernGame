/**
 * 一次写**落进容器值的哪一格**：字段列（`2.4.1` / `3.0` 这一列）、按条（容器 `2.4` / `3` + 一条 item /
 * entry 的 id，嵌套容器也走这一条）两种落点的搬运。权限与「写的是什么」的判定住在 `engine.applyWrite`；
 * 这里只做值树的手术。
 *
 * 两个口径与整表写共用同一份真源，不许在这里重写：
 *   · 字段名 / `自身` ⇒ 字段 code 的归一走 `normalizeWriteValue`；
 *   · item / entry 的形状（字段全集 / 类型 / 范围）走 `arrayValueFits` / `dictionaryValueIssues`，
 *     嵌套数组的 id 生成走 `assignIdsDeep`。
 *
 * 所有函数都返回**新值**，不改入参；形状不对返回 `undefined`（调用方转 `E_VALIDATION`，tree 一个字不动）。
 */
import { t } from '../i18n'
import { arrayRootOf } from './state-array'
import { childrenOf, elementAt, isRecord } from './state-codes'
import { isFieldRef, refElementOf } from './state-refs'
import { assignIdsDeep, descendInItem, instanceLayersOf, nextItemIdOf } from './state-ref-type'
import {
  arrayValueFits,
  dictionaryValueIssues,
  fieldValueFits,
  normalizeItemValue,
  sortedEntriesOf,
  WriteValueError,
  type WriteValueProblem,
} from './state-values'
import type { ItemObject, ItemValue, StateElement, Tree } from './types'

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

/**
 * 字典**新增一条**的落点：插进去之后按整份列表重排（键值升序），再过一遍值层规则
 * （键必须给、同字典内唯一）。`entry` 已归一过、已带机器生成的 id。
 */
export function dictionaryAddWrite(
  state: StateElement[],
  element: StateElement,
  entry: ItemObject,
  entries: ItemObject[],
): DictionaryWrite {
  const next = sortedEntriesOf(state, element, [...entries, entry])
  const message = firstIssue(state, element, next)
  return message === undefined ? { entries: next } : { message }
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

// —— 按条写（add / update / delete，含嵌套容器） ——

/** 按条写失败时要点名的那一条（中文报文由 `engine.applyWrite` 拼） */
export type ContainerWriteProblem =
  /** 值类型 / 范围 / 形状不对 ⇒ 通用的「写进去的值对不上」 */
  | { kind: 'value' }
  /** 值层已给出具体报文（键规则 / 条目形状）⇒ 原样用 */
  | { kind: 'message'; message: string }
  /** 地址 / id 不合 ⇒ 点名路径与 id */
  | { kind: 'item'; key: string; extra?: Record<string, unknown> }
  /** 中文名 / code 归一失败（未知键 / 同字段写两次 / 同名歧义）⇒ 点名路径与字段 */
  | { kind: 'normalize'; problem: WriteValueProblem }

/** 按条写的结果：新 tree，或者一条「为什么写不成」 */
export type ContainerWrite = { tree: Tree } | { problem: ContainerWriteProblem }

/** 一次按条写是哪一个 op */
type WriteOp = 'set' | 'add' | 'update' | 'delete'

/** 这次写是哪一个 op：显式 `op` 优先，`id` / `delete` 两格按老语义折成 update / delete；认不出 ⇒ `undefined` */
function opOf(op: unknown, id: unknown, deleting: unknown): WriteOp | undefined {
  if (op === undefined) return deleting === true ? 'delete' : id !== undefined ? 'update' : 'set'
  return op === 'set' || op === 'add' || op === 'update' || op === 'delete' ? op : undefined
}

/** `parent_ids`：没给 ⇒ `[]`；不是字符串数组 ⇒ `undefined`（调用方转 `E_VALIDATION`） */
function parentIdsOf(value: unknown): string[] | undefined {
  if (value === undefined) return []
  if (!Array.isArray(value) || value.some((entry) => typeof entry !== 'string')) return undefined
  return value as string[]
}

/**
 * 目标容器当前的列表：`parentIds` 从最外层容器逐层指名祖先 item / entry 的 id（**外层在前**），
 * 一直下钻到 `path` 那一格。层数对不上 / 某一层没有那个 id / 那一格不是列表 ⇒ `undefined`。
 */
export function containerItemsAt(
  state: StateElement[],
  tree: Tree,
  path: string,
  parentIds: unknown,
): ItemObject[] | undefined {
  const parents = parentIdsOf(parentIds)
  if (parents === undefined) return undefined
  const layers = instanceLayersOf(state, path)
  if (parents.length !== layers.length) return undefined
  let items: unknown = tree[layers[0] ?? path]
  for (const [at, parentId] of parents.entries()) {
    if (!Array.isArray(items)) return undefined
    const item = items.find((row) => isRecord(row) && row.id === parentId)
    if (!isRecord(item)) return undefined
    items = descendInItem(layers[at], layers[at + 1] ?? path, item)
  }
  return Array.isArray(items) ? (items as ItemObject[]) : undefined
}

/** item 里 `to` 那一格换成 value：沿 `from` → `to` 的路径段逐层复制对象，别的键原样 */
function withFieldValue(item: ItemObject, from: string, to: string, value: unknown): ItemObject {
  const [segment, ...rest] = to.slice(from.length + 1).split('.')
  const code = `${from}.${segment}`
  if (rest.length === 0) return { ...item, [code]: value as ItemObject[string] }
  return { ...item, [code]: withFieldValue(item[code] as ItemObject, code, to, value) }
}

/**
 * 把目标容器的新列表写回树：沿 `parentIds` 逐层重建那一串 item（别的 item、别的字段逐字照抄）。
 * `parentIds` 已经过 `containerItemsAt` 那一关（层数 / id 都对得上）。
 */
export function withContainerItems(
  state: StateElement[],
  tree: Tree,
  path: string,
  parentIds: string[],
  next: ItemObject[],
): Tree {
  const layers = instanceLayersOf(state, path)
  if (layers.length === 0) return { ...tree, [path]: next }
  /** 第 `level` 层：只重建 `parentIds[level]` 那一条，其余原样 */
  const at = (items: ItemObject[], level: number): ItemObject[] => {
    const from = layers[level]
    const to = layers[level + 1] ?? path
    return items.map((item) => {
      if (item.id !== parentIds[level]) return item
      const nested =
        level + 1 === parentIds.length ? next : at(descendInItem(from, to, item) as ItemObject[], level + 1)
      return withFieldValue(item, from, to, nested)
    })
  }
  return { ...tree, [layers[0]]: at(tree[layers[0]] as ItemObject[], 0) }
}

/**
 * 容器**按条写**：`op` 是 `add` / `update` / `delete`（`id` + `value` / `id` + `delete:true` 折成后两个）。
 *
 * 目标容器可以是顶层容器（`2.4`），也可以是外层 item 里的容器（`2.4.2.2`，用 `parentIds` 逐层指名祖先，
 * 外层在前；层数必须等于 `path` 的祖先容器层数）。
 *   · `add` —— 数组追加一条、字典插一条（`value` 是一条完整 item / entry，键必须给且唯一）；
 *     id 取**那个容器当前最大 + 1**，`add` 不许自带 id；
 *   · `update` —— 按 `id` 换掉完整一条（id 不变，别的条目一个字不动）；
 *   · `delete` —— 按 `id` 删一条（带 `value` ⇒ 说不清要做什么）。
 *
 * 权限不在这里判（`engine.applyWrite` 先判 `E_CHAIN`）；返回 `undefined` 表示这次不是按条写（`set`），
 * 由调用方走整表 / 字段列那两条路。
 */
export function containerWrite({
  state,
  tree,
  path,
  op,
  parentIds,
  value,
  id,
  deleting,
}: {
  state: StateElement[]
  tree: Tree
  path: string
  op: unknown
  parentIds: unknown
  value: unknown
  id: unknown
  deleting: unknown
}): ContainerWrite | undefined {
  const writeOp = opOf(op, id, deleting)
  if (writeOp === undefined) {
    return { problem: { kind: 'item', key: 'error.writeOpUnknown', extra: { op } } }
  }
  const parents = parentIdsOf(parentIds)
  if (writeOp === 'set') {
    // 整表 / 字段列写不吃这三格：给了就是「说不清要做什么」，不静默挑一个
    const unused =
      id !== undefined
        ? 'id'
        : deleting !== undefined
          ? 'delete'
          : parentIds !== undefined && (parents === undefined || parents.length > 0)
            ? 'parent_ids'
            : undefined
    return unused === undefined
      ? undefined
      : { problem: { kind: 'item', key: 'error.writeOpUnused', extra: { op: writeOp, field: unused } } }
  }
  const container = refElementOf(state, path)
  if (container === undefined || (container.type !== 'array' && container.type !== 'dictionary')) {
    return { problem: { kind: 'item', key: 'error.writeOpContainer', extra: { op: writeOp } } }
  }
  if (parents === undefined) return { problem: { kind: 'item', key: 'error.writeParentIdsShape' } }
  const items = containerItemsAt(state, tree, path, parents)
  if (items === undefined) {
    return { problem: { kind: 'item', key: 'error.writeAddress', extra: { parentIds } } }
  }
  const dictionary = container.type === 'dictionary'
  /** 值 ⇒ 一条完整 item / entry（中文名换成 code）；归一失败 / 形状不对 ⇒ 那一条「写不成」 */
  const itemOf = (incoming: unknown): { item: ItemObject } | { problem: ContainerWriteProblem } => {
    try {
      const item = normalizeItemValue(state, path, incoming)
      if (item !== undefined) return { item }
    } catch (cause) {
      if (!(cause instanceof WriteValueError)) throw cause
      return { problem: { kind: 'normalize', problem: cause.problem } }
    }
    // 值层那把尺能点名「字典条目缺哪个键」，比一句「值对不上」有用
    const message = dictionary ? firstIssue(state, container, [incoming]) : undefined
    return { problem: message === undefined ? { kind: 'value' } : { kind: 'message', message } }
  }
  if (writeOp === 'add') {
    if (id !== undefined) return { problem: { kind: 'item', key: 'error.writeAddWithId' } }
    if (deleting !== undefined) {
      return {
        problem: { kind: 'item', key: 'error.writeOpUnused', extra: { op: writeOp, field: 'delete' } },
      }
    }
    const read = itemOf(value)
    if ('problem' in read) return read
    if (read.item.id !== undefined) return { problem: { kind: 'item', key: 'error.writeAddWithId' } }
    // 新的一条里嵌套数组 / 字典的 item id 也由机器生成（它没有旧值可比，每层各自从头编号）
    const [entry] = assignIdsDeep(
      state,
      container,
      [entryWithId(read.item, nextItemIdOf(items))],
      [],
    ) as ItemObject[]
    if (dictionary) {
      const written = dictionaryAddWrite(state, container, entry, items)
      if ('message' in written) return { problem: { kind: 'message', message: written.message } }
      if (!('entries' in written)) return { problem: { kind: 'value' } }
      return { tree: withContainerItems(state, tree, path, parents, written.entries) }
    }
    if (!arrayValueFits(state, path, [entry])) return { problem: { kind: 'value' } }
    return { tree: withContainerItems(state, tree, path, parents, [...items, entry]) }
  }
  if (typeof id !== 'string') return { problem: { kind: 'item', key: 'error.writeByIdIdMissing' } }
  const at = items.findIndex((item) => isRecord(item) && item.id === id)
  if (at < 0) return { problem: { kind: 'item', key: 'error.writeByIdUnknown' } }
  if (writeOp === 'delete') {
    if (value !== undefined) return { problem: { kind: 'item', key: 'error.writeByIdAmbiguous' } }
    return {
      tree: withContainerItems(
        state,
        tree,
        path,
        parents,
        items.filter((_, index) => index !== at),
      ),
    }
  }
  if (deleting === true) return { problem: { kind: 'item', key: 'error.writeByIdAmbiguous' } }
  if (value === undefined) return { problem: { kind: 'item', key: 'error.writeByIdPayload' } }
  const read = itemOf(value)
  if ('problem' in read) return read
  if (read.item.id !== undefined && read.item.id !== id) {
    return { problem: { kind: 'item', key: 'error.writeByIdIdMismatch', extra: { valueId: read.item.id } } }
  }
  let fixed: ItemObject
  if (dictionary) {
    const written = dictionaryByIdWrite(state, container, read.item, id, items, at)
    if ('message' in written) return { problem: { kind: 'message', message: written.message } }
    if (!('entry' in written)) return { problem: { kind: 'value' } }
    fixed = written.entry
  } else {
    // 与整表写同一套：id 由地址给（键序也照整表写的条目 —— id 在前）、嵌套数组的 id 接着这一条旧值生成
    const item: ItemObject = { id, ...read.item }
    const [next] = assignIdsDeep(state, container, [item], [items[at]]) as ItemObject[]
    if (!arrayValueFits(state, path, [next])) return { problem: { kind: 'value' } }
    fixed = next
  }
  const nextItems = items.map((entry, index) => (index === at ? fixed : entry))
  // 字典按键值升序落盘（数组保持 item 顺序：顺序是作者 / 模型的语义）
  const entries = dictionary ? reorderDictionary(state, container, nextItems) : nextItems
  return { tree: withContainerItems(state, tree, path, parents, entries) }
}

/** 一次 `write_state` 落进树里的那一格 */
export interface WrittenSlot {
  value: unknown
  /** true = 按条写（add / update / delete），`value` 是**目标容器自己的列表** */
  containerOp: boolean
}

/**
 * 一次 `write_state` 落进树里的那一格（trace 的 `before` / `after` 与 `write` 事件取值）：
 *   · 按条写 ⇒ **目标容器自己的列表**（嵌套也按 `parentIds` 下钻，不是 `tree[path]`）；
 *   · 字段列 ⇒ 它所属容器的整个列表（`tree` 里没有单独一格）；
 *   · 别的 ⇒ `tree[path]`。
 */
export function writtenSlotOf({
  state,
  tree,
  path,
  op,
  parentIds,
  id,
  deleting,
}: {
  state: StateElement[]
  tree: Tree
  path: string
  op: unknown
  parentIds: unknown
  id: unknown
  deleting: unknown
}): WrittenSlot {
  const writeOp = opOf(op, id, deleting)
  if (writeOp === undefined || writeOp === 'set') {
    const container = isFieldRef(state, path) ? arrayRootOf(state, path) : undefined
    return { value: container === undefined ? tree[path] : tree[container], containerOp: false }
  }
  return { value: containerItemsAt(state, tree, path, parentIds), containerOp: true }
}
