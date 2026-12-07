/**
 * 引用（阶段 4 / 阶段 5）的**定义与值**这一层：定义怎么算合法、值怎么算合法、读出来投影成什么。
 *
 * 这里只放与「引用」有关的那一小块；数组 item / 字典 entry 隐藏 id 的生成 / 校验也在这里（同票）。
 * 值的口径：**一个 ref 恰好一个目标**。源在顶层（根到源容器之间没有 item / entry）⇒ 值是一个 id 字符串；
 * 源在嵌套实例里 ⇒ 值是 `{ scope: string[], id: string }`，`scope` 逐层选出实例，长度 = 外层 item / entry 层数。
 * 没有 `min` / `max`、没有 `null`、没有 id 数组（「暂时没有」用外层数组为空表达）。
 * 定义的口径：源必须是数组或字典（可以嵌在别的容器里）、投影字段是源 item / entry 的直接字段
 * （text / integer / enum）、可选单字段等值筛选。**源是字典时投影必须先带键值**（`x.0` 是条目的业务身份）：
 * `refFields` 为空 ⇒ 只投影键值；非空 ⇒ 键值 + 选中字段；嵌套源还要逐层带出祖先层的键值。
 */
import { t } from '../i18n'
import { AppError } from './errors'
import { childrenOf, dictionaryKeyOf, isRecord, isListItemType } from './state-codes'
import type { CardIssue } from './state-issues'
import type { ItemValue, StateElement, Tree } from './types'

/** 源容器（不存在 / 不是数组也不是字典 ⇒ undefined） */
export function refSourceOf(state: StateElement[], element: StateElement): StateElement | undefined {
  const source = state.find((item) => item.code === element.refSource)
  return source !== undefined && isListItemType(source.type) ? source : undefined
}

/** 引用投影字段（只保留源 item 的直接子字段） */
export function refFieldsOf(state: StateElement[], element: StateElement): StateElement[] {
  const source = refSourceOf(state, element)
  if (source === undefined) return []
  const fields = childrenOf(state, source.code)
  return (element.refFields ?? []).flatMap((code) => {
    const field = fields.find((item) => item.code === code)
    return field === undefined ? [] : [field]
  })
}

/** 引用值里的那个 id（嵌套源取 `{ scope, id }` 的 `id`；坏形状 ⇒ undefined） */
export function refIdOf(value: unknown): string | undefined {
  if (isItemId(value)) return value
  return isRecord(value) && isItemId(value.id) ? value.id : undefined
}

/** 一个值是不是数组 item 的隐藏 id（`id_N`） */
export function isItemId(value: unknown): value is string {
  return typeof value === 'string' && /^id_\d+$/.test(value)
}

/** 一个数组值里现有的 id 列表（只收合法 id） */
export function itemIdsOf(items: unknown): string[] {
  if (!Array.isArray(items)) return []
  return items.flatMap((item) => (isRecord(item) && isItemId(item.id) ? [item.id] : []))
}

/** 下一个 id：这份列表当前**最大编号 + 1**（每个数组各自从 `id_1` 起；删掉末尾那条之后编号会被复用） */
export function nextItemIdOf(items: unknown): string {
  const numbers = itemIdsOf(items).map((id) => Number(id.slice(3)))
  const max = numbers.length === 0 ? 0 : Math.max(...numbers)
  return `id_${max + 1}`
}

/**
 * 给一份数组值补 id：已有 id 原样保留，缺 id 的按下标顺序补（新 id 从当前最大编号 + 1 起）。
 * `known` 是导入时已经用掉的 id（默认就是这份值里已有的）；重复 / 未知 id 的拒绝留给
 * 写入那一条校验，这里只做「生成」。
 */
export function withItemIds(items: unknown, known: string[] = []): unknown[] {
  if (!Array.isArray(items)) return []
  const used = new Set([...itemIdsOf(items), ...known])
  let next = Number(nextItemIdOf([...used].map((id) => ({ id }))).slice(3))
  return items.map((item) => {
    if (!isRecord(item)) return item
    if (isItemId(item.id)) return item
    const id = `id_${next}`
    next += 1
    return { id, ...item }
  })
}

/**
 * `code` 的祖先里的容器（从根到近）：它们是引用值的**实例层**，一层一个 `scope` 格。
 * 编辑器**逐层选实例**的取数也从这里走（`components/ref-support.ts`）—— 解析与画界面用同一把尺。
 */
export function instanceLayersOf(state: StateElement[], code: string): string[] {
  const segments = code.split('.')
  const layers: string[] = []
  for (let at = 1; at < segments.length; at += 1) {
    const prefix = segments.slice(0, at).join('.')
    const type = state.find((item) => item.code === prefix)?.type
    if (type === 'array' || type === 'dictionary') layers.push(prefix)
  }
  return layers
}

/**
 * 源容器的**实例层数**（根到 `refSource` 之间经过的 item / entry 层数）：
 * 顶层源 0（值用 id 字符串）；`2.4` 的 item 里的 `2.4.4` ⇒ 1（值用 `{ scope: [外层 item id], id }`）；
 * 字典同理（区域 → 地点 = 1 层，区域 → 地点 → 场景 = 2 层）。
 */
export function refScopeLengthOf(state: StateElement[], element: StateElement): number {
  if (element.refSource === undefined) return 0
  return instanceLayersOf(state, element.refSource).length
}

/** 引用值的**指针那一格**：有子元素时在 `<code>.0`，否则就是值本身 */
export function refPointerOf(state: StateElement[], element: StateElement, value: unknown): unknown {
  if (childrenOf(state, element.code).length === 0) return value
  return isRecord(value) ? value[`${element.code}.0`] : value
}

/** 嵌套源的值是一个 `{ scope, id }` 对象（不查长度 / 是否合法 id：那是 `refShapeFits` 的事） */
function refScopeRecord(value: unknown): value is { scope: string[]; id: string } {
  if (!isRecord(value)) return false
  const keys = Object.keys(value)
  return (
    keys.length === 2 &&
    Array.isArray(value.scope) &&
    value.scope.every((id) => typeof id === 'string') &&
    typeof value.id === 'string'
  )
}

/** 值的**形状**：顶层源 = id 字符串；嵌套源 = `{ scope, id }` 且 `scope` 长度等于层数（不查源 item） */
export function refShapeFits(state: StateElement[], element: StateElement, value: unknown): boolean {
  const depth = refScopeLengthOf(state, element)
  if (depth === 0) return isItemId(value)
  return (
    refScopeRecord(value) && value.scope.length === depth && value.scope.every(isItemId) && isItemId(value.id)
  )
}

/** 按 id 在 item 列表里找一条（找不到 ⇒ undefined） */
function itemById(items: unknown, id: string): Record<string, unknown> | undefined {
  if (!Array.isArray(items)) return undefined
  return items.find((item) => isRecord(item) && item.id === id) as Record<string, unknown> | undefined
}

/** 从数组容器 `from` 的某个 item 往下走到 `to` 那一格（路径段逐层取 code 键）；编辑器的取数同用 */
export function descendInItem(from: string, to: string, item: Record<string, unknown>): unknown {
  let current: unknown = item
  let at = from
  for (const segment of to.slice(from.length + 1).split('.')) {
    at = `${at}.${segment}`
    if (!isRecord(current)) return undefined
    current = current[at]
  }
  return current
}

/** 引用值解析失败的原因（消息由 `refValueIssues` 拼，投影侧只关心成没成） */
type RefFailure =
  | { kind: 'source' }
  | { kind: 'shape'; depth: number }
  | { kind: 'scopeLength'; expected: number; actual: number }
  | { kind: 'scopeMissing'; layer: number; id: string; container: string }
  | { kind: 'layerMissing'; layer: number; path: string }
  | { kind: 'targetMissing'; id: string; container: string }

/** 解析成功：目标条目 + 逐层选中的祖先条目（字典层的祖先要带出键值，见 `refProjectionOf`） */
interface RefHit {
  item: Record<string, unknown>
  ancestors: { element: StateElement; item: Record<string, unknown> }[]
}

type RefResolved = RefHit | { failure: RefFailure }

/**
 * 一个容器 code 的当前值：正常传整棵树（`tree[code]`）；也接受**直接给源容器的值**
 * （第四个实参本身是列表时，判据与投影都按它解析 —— 值形状那一格只认列表）。
 */
function containerItemsOf(tree: Tree, code: string): unknown {
  return isRecord(tree) ? tree[code] : tree
}

/**
 * 逐层解析一个引用值（R2.5）：顶层源直接查源容器；嵌套源按 `scope` 一层层选实例，最后在选中的
 * 容器里查 `id`。**逐层**是关键 —— 同名 id 在每个实例里各自存在，不跨实例串号。
 */
function refResolveOf(state: StateElement[], element: StateElement, value: unknown, tree: Tree): RefResolved {
  const source = refSourceOf(state, element)
  if (source === undefined) return { failure: { kind: 'source' } }
  const depth = refScopeLengthOf(state, element)
  if (depth === 0) {
    if (!isItemId(value)) return { failure: { kind: 'shape', depth } }
    const item = itemById(containerItemsOf(tree, source.code), value)
    return item === undefined
      ? { failure: { kind: 'targetMissing', id: value, container: source.code } }
      : { item, ancestors: [] }
  }
  if (!refScopeRecord(value) || !value.scope.every(isItemId) || !isItemId(value.id)) {
    return { failure: { kind: 'shape', depth } }
  }
  if (value.scope.length !== depth) {
    return { failure: { kind: 'scopeLength', expected: depth, actual: value.scope.length } }
  }
  const layers = instanceLayersOf(state, source.code)
  let container = layers[0]
  let items: unknown = containerItemsOf(tree, container)
  const ancestors: { element: StateElement; item: Record<string, unknown> }[] = []
  for (let index = 0; index < layers.length; index += 1) {
    const id = value.scope[index]
    const item = itemById(items, id)
    if (item === undefined) {
      return { failure: { kind: 'scopeMissing', layer: index + 1, id, container } }
    }
    const layerElement = state.find((entry) => entry.code === container)
    if (layerElement !== undefined && layerElement.type === 'dictionary') {
      ancestors.push({ element: layerElement, item })
    }
    const nextCode = index + 1 < layers.length ? layers[index + 1] : source.code
    const next = descendInItem(container, nextCode, item)
    if (next === undefined) {
      return { failure: { kind: 'layerMissing', layer: index + 1, path: nextCode } }
    }
    container = nextCode
    items = next
  }
  const item = itemById(items, value.id)
  return item === undefined
    ? { failure: { kind: 'targetMissing', id: value.id, container: source.code } }
    : { item, ancestors }
}

/** 卡里有没有引用元素（id 校验、提示词带 id 只在含引用的卡里生效） */
export function hasRefs(state: StateElement[]): boolean {
  return state.some((element) => element.type === 'ref')
}

/** 引用投影出来的对象：字段名 ⇒ 目标 item 的那一格（投影字段顺序 = `refFields` 顺序） */
function refProjectionOf(
  state: StateElement[],
  element: StateElement,
  resolved: RefHit,
): Record<string, unknown> {
  const out = new Map<string, unknown>()
  // 字典源的投影**必然带键值**：先逐层带出祖先条目的键值（区域名 / 地点名 …），再带目标条目的键值，
  // 最后才是 `refFields` 选中的字段（`refFields` 为空时至少剩键值那一条）
  for (const ancestor of resolved.ancestors) addEntryKey(out, state, ancestor.element, ancestor.item)
  const source = refSourceOf(state, element)
  if (source !== undefined) addEntryKey(out, state, source, resolved.item)
  for (const field of refFieldsOf(state, element)) out.set(field.name, resolved.item[field.code])
  return Object.fromEntries(out)
}

/** 一个字典条目的键值按**键元素的中文名**放进投影（不是字典源就没有这一格） */
function addEntryKey(
  out: Map<string, unknown>,
  state: StateElement[],
  dictionary: StateElement,
  item: Record<string, unknown>,
): void {
  const key = dictionaryKeyOf(state, dictionary)
  if (key === undefined || !(key.code in item)) return
  out.set(key.name, item[key.code])
}

/**
 * 一个引用值的投影：**一个对象**（字典源先带键值与祖先层键值，再带 `refFields`）；解析不了 ⇒ `null`
 * （值不合法时校验那一条会先拦住；这里只做投影）。
 */
export function refValueOf(
  state: StateElement[],
  element: StateElement,
  value: unknown,
  tree: Tree,
): unknown {
  const resolved = refResolveOf(state, element, refPointerOf(state, element, value), tree)
  return 'failure' in resolved ? null : refProjectionOf(state, element, resolved)
}

/** 解析失败 ⇒ 中文消息（点名 ref 与失败的那一层） */
function refFailureMessage(element: StateElement, failure: RefFailure): string {
  switch (failure.kind) {
    case 'source':
      return t('issue.refMsg21', { p1: element.code })
    case 'shape':
      return failure.depth === 0
        ? t('issue.refValueShape', { code: element.code })
        : t('issue.refScopedShape', { code: element.code })
    case 'scopeLength':
      return t('issue.refScopeLength', {
        code: element.code,
        expected: failure.expected,
        actual: failure.actual,
      })
    case 'scopeMissing':
      return t('issue.refScopeMissing', {
        code: element.code,
        layer: failure.layer,
        id: failure.id,
        container: failure.container,
      })
    case 'layerMissing':
      return t('issue.refLayerMissing', { code: element.code, layer: failure.layer, path: failure.path })
    case 'targetMissing':
      return t('issue.refMsg23', { p1: element.code, p2: failure.id, p3: failure.container })
  }
}

/**
 * 一个引用值要报的问题（卡初始值 / 存档树 / 写入三处共用；`tree` 是解析 scope 要用的整棵树）。
 * `value` 是**指针那一格**（有孩子时是 `<code>.0` 的值）；形状 / `scope` 长度 / 逐层存在性 /
 * 最终 id / 筛选各判一条。
 */
export function refValueIssues(
  state: StateElement[],
  element: StateElement,
  value: unknown,
  tree: Tree,
): string[] {
  const source = refSourceOf(state, element)
  if (source === undefined) return [t('issue.refMsg21', { p1: element.code })]
  const resolved = refResolveOf(state, element, value, tree)
  if ('failure' in resolved) return [refFailureMessage(element, resolved.failure)]
  const filter = element.refFilter
  if (filter === undefined) return []
  const field = childrenOf(state, source.code).find((item) => item.code === filter.field)
  // 筛选字段本身坏了是定义层的问题（`refDefinitionIssues` 报），这里只判目标 item 满不满足
  if (field === undefined) return []
  if (resolved.item[field.code] === filter.value) return []
  return [
    t('issue.refMsg24', {
      p1: element.code,
      p2: String(resolved.item.id),
      p3: filter.field,
      p4: JSON.stringify(filter.value),
    }),
  ]
}

/** 筛选值是否与字段类型一致（enum 还要在白名单里） */
function filterValueFits(field: StateElement, value: unknown): boolean {
  if (field.type === 'text') return typeof value === 'string'
  if (field.type === 'integer') return typeof value === 'number' && Number.isSafeInteger(value)
  if (field.type === 'enum') return typeof value === 'string' && (field.values ?? []).includes(value)
  return false
}

/** 定义层要报的问题（`cardIssues` 用；每条 message 都是中文） */
export function refDefinitionIssues(state: StateElement[], element: StateElement): CardIssue[] {
  const issues: CardIssue[] = []
  const push = (message: string): void => {
    issues.push({ code: element.code, path: element.code, message, errorCode: 'E_VALIDATION' })
  }
  // 一个 ref 恰好一个目标：`min` / `max` 不再是 ref 的格子，出现即坏卡（旧卡不迁移）
  if ('min' in element || 'max' in element) push(t('issue.refBoundsRemoved', { code: element.code }))
  if (element.refSource === undefined) {
    push(t('issue.refMsg3', { p1: element.code }))
    return issues
  }
  const source = state.find((item) => item.code === element.refSource)
  if (source === undefined) {
    push(t('issue.refMsg4', { p1: element.code, p2: element.refSource }))
    return issues
  }
  if (!isListItemType(source.type)) {
    push(t('issue.refMsg5', { p1: element.code, p2: element.refSource }))
    return issues
  }
  if (element.refSource === element.code) push(t('issue.refMsg6', { p1: element.code }))
  const sourceRoot = element.refSource.split('.')[0]
  const ownRoot = element.code.split('.')[0]
  if (element.code.includes('.') && element.refSource.startsWith(`${ownRoot}.`) && ownRoot === sourceRoot) {
    // 源是它所在数组（或其子树）⇒ 递归
    if (childrenOf(state, element.refSource).some((field) => field.code === element.code)) {
      push(t('issue.refMsg7', { p1: element.code, p2: element.refSource }))
    }
  }
  const fields = childrenOf(state, element.refSource)
  const projection = element.refFields
  if (!Array.isArray(projection)) {
    push(t('issue.refMsg8', { p1: element.code }))
  } else if (projection.length === 0 && source.type !== 'dictionary') {
    // 字典源的键值本身就是要投影的那一列：`refFields: []` 合法（投影至少输出键值，D12.5）
    push(t('issue.refMsg8', { p1: element.code }))
  } else {
    for (const code of projection) {
      const field = fields.find((item) => item.code === code)
      if (field === undefined) {
        push(t('issue.refMsg9', { p1: element.code, p2: code, p3: element.refSource }))
        continue
      }
      if (field.type !== 'text' && field.type !== 'integer' && field.type !== 'enum') {
        push(t('issue.refMsg10', { p1: element.code, p2: code }))
      }
    }
  }
  if (element.refFilter !== undefined) {
    const filter = element.refFilter
    if (!isRecord(filter) || typeof filter.field !== 'string' || !('value' in filter)) {
      push(t('issue.refMsg11', { p1: element.code }))
    } else {
      const field = fields.find((item) => item.code === filter.field)
      if (field === undefined) {
        push(t('issue.refMsg12', { p1: element.code, p2: String(filter.field), p3: element.refSource }))
      } else if (field.type !== 'text' && field.type !== 'integer' && field.type !== 'enum') {
        push(t('issue.refMsg13', { p1: element.code, p2: field.code }))
      } else if (!filterValueFits(field, filter.value)) {
        push(t('issue.refMsg14', { p1: element.code, p2: JSON.stringify(filter.value), p3: field.code }))
      }
    }
  }
  return issues
}

/**
 * 一个字段的入参补 id：数组 / 字典按旧值 max+1 生成，嵌套对象 / 数组 / 字典递归（旧值只用来定编号）。
 * 字典与数组共用这一份：两者都是「子元素列表」，条目身份都靠隐藏 id。
 */
export function assignIdsDeep(
  state: StateElement[],
  field: StateElement,
  value: unknown,
  oldValue: unknown,
): unknown {
  if (field.type === 'array' || field.type === 'dictionary') {
    if (!Array.isArray(value)) return value
    const oldItems = Array.isArray(oldValue) ? oldValue : []
    const oldIds = new Set(itemIdsOf(oldItems))
    const supplied = itemIdsOf(value)
    if (new Set(supplied).size !== supplied.length) {
      throw new AppError('E_VALIDATION', {
        message:
          field.type === 'dictionary'
            ? t('issue.dictionaryEntryIdDuplicate', { code: field.code, id: supplied.join(', ') })
            : t('issue.itemIdDuplicate', { code: field.code, id: supplied.join(', ') }),
        nextStep: t('next.editor'),
        detail: { code: field.code, id: supplied },
      })
    }

    let next = Number(nextItemIdOf([...oldIds, ...supplied].map((id) => ({ id }))).slice(3))
    // 数组：新 item 接着**新值**的最大编号（删掉末尾那条之后编号会被复用）；
    // 字典：新条目恒取**当前表**最大 + 1（D9.1「id_<当前最大 + 1>」），不跟着新值跳号
    if (supplied.length > 0 && field.type !== 'dictionary') {
      next = Number(nextItemIdOf(supplied.map((id) => ({ id }))).slice(3))
    }
    const fixed = value.map((item, index) => {
      if (!isRecord(item)) return item
      if ('id' in item && !isItemId(item.id)) {
        throw new AppError('E_VALIDATION', {
          message:
            field.type === 'dictionary'
              ? t('issue.dictionaryEntryIdBad', { code: field.code, id: String(item.id) })
              : t('issue.itemIdInvalid', { code: field.code, id: String(item.id) }),
          nextStep: t('next.editor'),
          detail: { code: field.code, id: item.id },
        })
      }
      const oldItem = Array.isArray(oldValue) && isRecord(oldValue[index]) ? oldValue[index] : {}
      const withId = isItemId(item.id) ? item : { ...item, id: `id_${next++}` }
      for (const child of childrenOf(state, field.code)) {
        if (child.code in withId) {
          withId[child.code] = assignIdsDeep(
            state,
            child,
            withId[child.code],
            oldItem[child.code],
          ) as ItemValue
        }
      }
      return withId
    })
    return fixed
  }
  if (childrenOf(state, field.code).length > 0) {
    if (!isRecord(value)) return value
    const out = { ...value }
    const old = isRecord(oldValue) ? oldValue : {}
    for (const child of childrenOf(state, field.code)) {
      if (child.code in out)
        out[child.code] = assignIdsDeep(state, child, out[child.code], old[child.code]) as ItemValue
    }
    return out
  }
  return value
}
