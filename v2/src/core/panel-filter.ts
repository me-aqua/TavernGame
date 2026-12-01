/**
 * 面板取等筛选（阶段 7.5 契约 §8）：**哪些字段能筛 / 怎么比 / 什么时候不命中**。
 *
 * 三条口径：
 *   · 筛选只作用于一个**集合根**（该面板已选中的数组 / 字典）的**条目**，别的根照旧渲染；
 *   · 字段必须是条目的**直接叶子**（text / integer / enum / 无孩子的 ref，字典键 `<D>.0` 也算），
 *     `time` 与任何容器都不参与；
 *   · 求值**绝不抛**：缺失 / 悬空 / 类型不匹配一律「不命中」，卡本身坏没坏由 `panelFilterIssues` 报。
 *
 * 这里不做「这块筛选还成不成立」的裁决 —— 那需要面板已选的根（`effectivePanelRoots`，住在
 * `panels.ts`），调用方把候选根交进来。
 */
import { t } from '../i18n'
import { childrenOf, isInsideContainer, isListItemType, isRecord } from './state-codes'
import { isItemId, refShapeFits } from './state-ref-type'
import { scalarDefaultOf } from './state-values'
import type { Card, DisplayPanel, PanelFilter, StateElement, Tree } from './types'

/** 能参与取等的叶子类型（`time` 明确排除；容器 / 结构体不是叶子） */
type FilterLeafType = 'text' | 'integer' | 'enum' | 'ref'

/** 一个元素的**叶子类型**：有孩子或是容器 / 时间 ⇒ `undefined`（不能当筛选字段 / 目标） */
function leafTypeOf(state: StateElement[], element: StateElement): FilterLeafType | undefined {
  if (childrenOf(state, element.code).length > 0) return undefined
  if (
    element.type === 'text' ||
    element.type === 'integer' ||
    element.type === 'enum' ||
    element.type === 'ref'
  ) {
    return element.type
  }
  return undefined
}

/**
 * 能当「右侧目标」的单值状态元素：叶子，且不在任何数组 / 字典里
 * （顶层叶子标量 / 无孩子的顶层引用 / 单值结构体里的直接标量字段）。
 */
function singleValuedTargetsOf(state: StateElement[]): StateElement[] {
  return state.filter(
    (element) => leafTypeOf(state, element) !== undefined && !isInsideContainer(state, element.code),
  )
}

/** 左右两边能不能比：ref 只能比同源 ref，其余同类型（text / enum / integer） */
function compatible(state: StateElement[], field: StateElement, target: StateElement): boolean {
  const left = leafTypeOf(state, field)
  const right = leafTypeOf(state, target)
  if (left === undefined || right === undefined) return false
  if (left === 'ref' || right === 'ref') {
    return left === 'ref' && right === 'ref' && field.refSource === target.refSource
  }
  return left === right
}

/** 字面量只收与字段同类型的原始值（enum 比原始值，不比显示名） */
function literalFits(type: FilterLeafType, value: unknown): boolean {
  if (type === 'integer') return typeof value === 'number' && Number.isSafeInteger(value)
  if (type === 'text' || type === 'enum') return typeof value === 'string'
  return false
}

/** 一组候选里第一个能与这个字段比的状态元素 */
function firstTargetOf(card: Card, field: StateElement): StateElement | undefined {
  return singleValuedTargetsOf(card.state).find((target) => compatible(card.state, field, target))
}

/**
 * 能被筛选的字段：集合条目的直接叶子，且**能配出一个完整的等值**（ref 找不到同源单值目标
 * 就不列 —— 否则界面上刚建出来的筛选就是坏卡）。候选来源由 `panels.ts` 算（要 `effectivePanelRoots`）。
 */
export function panelFilterFields(card: Card, source: StateElement): StateElement[] {
  return childrenOf(card.state, source.code).filter(
    (field) => panelFilterDefaultEquals(card, field) !== undefined,
  )
}

/** 这个字段能与哪些单值状态元素比（类型兼容的那些，按状态树顺序） */
export function panelFilterTargets(card: Card, field: StateElement): StateElement[] {
  return singleValuedTargetsOf(card.state).filter((target) => compatible(card.state, field, target))
}

/** 字段换掉时给一个**合法**的默认等值：ref ⇒ 第一个同源目标；标量 ⇒ 该类型的默认值 */
export function panelFilterDefaultEquals(card: Card, field: StateElement): PanelFilter['equals'] | undefined {
  const type = leafTypeOf(card.state, field)
  if (type === undefined) return undefined
  if (type === 'ref') {
    const target = firstTargetOf(card, field)
    return target === undefined ? undefined : { kind: 'state', code: target.code }
  }
  const value = scalarDefaultOf(field)
  return typeof value === 'string' || typeof value === 'number' ? { kind: 'literal', value } : undefined
}

/** 面板选中的根变化（换序 / 删除 / 取消勾选）时跟着换码；有一段映射不到 ⇒ 整块筛选摘掉 */
export function remapPanelFilter(
  filter: PanelFilter,
  mapping: Map<string, string | undefined>,
): PanelFilter | undefined {
  const source = mapping.get(filter.source)
  const field = mapping.get(filter.field)
  if (source === undefined || field === undefined) return undefined
  if (filter.equals.kind === 'literal') {
    return { source, field, equals: { kind: 'literal', value: filter.equals.value } }
  }
  const code = mapping.get(filter.equals.code)
  return code === undefined ? undefined : { source, field, equals: { kind: 'state', code } }
}

/** 抄一份（面板对象是卡里的数据，编辑器不许就地改它的嵌套格） */
export function copyPanelFilter(filter: PanelFilter): PanelFilter {
  return filter.equals.kind === 'state'
    ? { source: filter.source, field: filter.field, equals: { kind: 'state', code: filter.equals.code } }
    : { source: filter.source, field: filter.field, equals: { kind: 'literal', value: filter.equals.value } }
}

/** 标量取等：类型必须一致（integer 比数字，text / enum 比原始字符串） */
function scalarEquals(type: FilterLeafType, left: unknown, right: unknown): boolean {
  if (type === 'integer') return typeof left === 'number' && typeof right === 'number' && left === right
  if (type === 'text' || type === 'enum') {
    return typeof left === 'string' && typeof right === 'string' && left === right
  }
  return false
}

/** 引用值的**目标身份**：`scope` 逐层 + `id`（不按投影文字）；形状不对 ⇒ `undefined` */
function refIdentityOf(state: StateElement[], element: StateElement, value: unknown): string | undefined {
  if (!refShapeFits(state, element, value)) return undefined
  if (isItemId(value)) return `\u0000${value}`
  if (!isRecord(value) || !Array.isArray(value.scope) || typeof value.id !== 'string') return undefined
  return `${value.scope.join('\u0000')}\u0001${value.id}`
}

/**
 * 一条记录满不满足这块筛选（纯函数；**永不抛**）。
 * 缺值 / 悬空引用 / 形状不对 / 类型不匹配 ⇒ `false`。
 */
export function matchesPanelFilter(
  card: Card,
  filter: PanelFilter,
  record: Record<string, unknown>,
  tree: Tree,
): boolean {
  const source = card.state.find((item) => item.code === filter.source)
  if (source === undefined || !isListItemType(source.type)) return false
  const field = childrenOf(card.state, source.code).find((item) => item.code === filter.field)
  if (field === undefined) return false
  const type = leafTypeOf(card.state, field)
  if (type === undefined) return false
  const left = record[field.code]
  if (left === undefined || left === null) return false

  const equals: unknown = filter.equals
  if (!isRecord(equals)) return false
  if (equals.kind === 'literal')
    return literalFits(type, equals.value) && scalarEquals(type, left, equals.value)
  if (equals.kind !== 'state' || typeof equals.code !== 'string') return false

  const target = card.state.find((item) => item.code === equals.code)
  if (target === undefined || !compatible(card.state, field, target)) return false
  const right = tree[target.code]
  if (right === undefined || right === null) return false
  if (type === 'ref') {
    const identity = refIdentityOf(card.state, field, left)
    return identity !== undefined && identity === refIdentityOf(card.state, target, right)
  }
  return scalarEquals(type, left, right)
}

/**
 * 一块面板的筛选要报的问题（中文，`panelIssues` 往清单里加）：来源必须是该面板已选中的集合根，
 * 字段必须是条目的直接叶子，目标必须是能比类型兼容的单值状态元素，字面量必须同类型。
 * `raw` 是卡上那一格（形状未知，全部在这里收窄）。
 */
export function panelFilterIssues(
  card: Card,
  panel: DisplayPanel,
  sources: StateElement[],
  raw: unknown,
): string[] {
  if (raw === undefined) return []
  if (
    !isRecord(raw) ||
    typeof raw.source !== 'string' ||
    typeof raw.field !== 'string' ||
    !isRecord(raw.equals)
  ) {
    return [t('issue.panelFilterShape', { id: panel.id })]
  }
  const source = sources.find((element) => element.code === raw.source)
  if (source === undefined) {
    return [t('issue.panelFilterSource', { id: panel.id, code: raw.source })]
  }
  const field = childrenOf(card.state, source.code).find((element) => element.code === raw.field)
  const type = field === undefined ? undefined : leafTypeOf(card.state, field)
  if (field === undefined || type === undefined) {
    return [t('issue.panelFilterField', { id: panel.id, code: raw.field, source: raw.source })]
  }
  const equals = raw.equals
  if (equals.kind === 'literal') {
    return literalFits(type, equals.value)
      ? []
      : [t('issue.panelFilterLiteral', { id: panel.id, field: raw.field })]
  }
  if (equals.kind !== 'state' || typeof equals.code !== 'string') {
    return [t('issue.panelFilterShape', { id: panel.id })]
  }
  const target = card.state.find((element) => element.code === equals.code)
  if (
    target === undefined ||
    leafTypeOf(card.state, target) === undefined ||
    isInsideContainer(card.state, target.code)
  ) {
    return [t('issue.panelFilterTarget', { id: panel.id, code: equals.code })]
  }
  return compatible(card.state, field, target)
    ? []
    : [t('issue.panelFilterType', { id: panel.id, field: raw.field, target: target.code })]
}
