/**
 * 显示面板（阶段 7 契约 §2–§3 + 7.5 契约 §8）：卡上的两张面板表、三态勾选、状态 code 变化时的重挂、
 * 取等筛选，以及**纯数据**的渲染模型（行 / 块 / 列 / 分组，不碰 DOM）。
 *
 * 四条口径：
 *   · `items` 只存**显式 E**；C（被祖先带出 / 祖先键链）与 N 都是现算的，不落盘；
 *   · `filter` 只作用于它自己那个集合根的条目，渲染前求值（`panel-filter.ts`），不写状态；
 *   · `renderPanelModel` 只产模型 —— 编辑器预览与游戏页用同一份，宽度由调用方给；
 *   · 面板引用与 `reads` / `writable` 是两套独立数据，互不影响。
 *
 * 块行的显示顺序（`panel.blockOrder`）只在这里落地：模型给每个记录 / 分组节点带 `orderKey` / `parentKey`，
 * 收尾时逐层按卡上的顺序重排（`core/panel-order.ts`）；它不改状态、不进存档树、不改 `items`。
 */
import { t } from '../i18n'
import { AppError } from './errors'
import {
  childrenOf,
  elementAt,
  isDictionaryKeyElement,
  isListItemType,
  isRecord,
  parentOfCode,
} from './state-codes'
import { copyPanelFilter, matchesPanelFilter, panelFilterIssues, remapPanelFilter } from './panel-filter'
import { contentKidsOf, flatNodeOf, hasNestedKid, promotedFlatNodeOf } from './panel-flat'
import { blockPathOf, isBlockOrder, orderPanelNodes, structPathOf } from './panel-order'
import { keyOf, ownTextOf, valueTextOf } from './panel-values'
import { sortedEntriesOf } from './state-values'
import type { CardIssue } from './state-issues'
import type { Card, DisplayPanel, PanelFilter, PanelList, PanelTables, StateElement, Tree } from './types'

/** 每张表最多 5 块面板（两侧各 5 ⇒ 合计 ≤10 是推导出来的，不再单列一条校验） */
export const MAX_PANELS_PER_SIDE = 5

/** 三态：N 未选 / C 被祖先带出 / E 显式勾选 */
export type PanelTri = 'N' | 'C' | 'E'

/** 扁平容器里的一格字段（宽态同排、窄态换行） */
export interface PanelFlatField {
  code: string
  name: string
  value: string
}

/** 扁平容器的一条记录：宽态一列、窄态一块 */
export interface PanelFlatRecord {
  key?: string
  keyName?: string
  own?: string
  /** 结构体自己的名字（只有结构体记录带：字典的键名是 `keyName`，数组没有自己的值） */
  ownName?: string
  fields: PanelFlatField[]
}

export interface PanelFieldNode {
  kind: 'field'
  code: string
  name: string
  value: string
}

export interface PanelRecordNode {
  kind: 'record'
  code: string
  name: string
  key?: string
  keyName?: string
  own?: string
  /** 这一行在面板里的块键（多层路径）；平级比较靠它排位 */
  orderKey: string
  /** 同级的归属块键（顶层 = 空串）—— 只有同一个父块的相邻行才能互相换序 */
  parentKey: string
  children: PanelNode[]
}

export interface PanelFlatNode {
  kind: 'columns' | 'stacked'
  code: string
  name: string
  /** 整行并排所需的最小宽度（估算，含容器内边距） */
  minWidth: number
  /** 最宽一条记录单独成行所需的宽度（与 `minWidth` 同一把尺） */
  recordWidth: number
  records: PanelFlatRecord[]
}

export interface PanelGroupNode {
  kind: 'group'
  keyName: string
  keyValue: string
  /** 这一组在面板里的块键（多层路径）；平级比较靠它排位 */
  orderKey: string
  /** 同级的归属块键（顶层 = 空串） */
  parentKey: string
  children: PanelNode[]
}

export interface PanelEmptyNode {
  kind: 'empty'
  code: string
  name: string
}

export type PanelNode = PanelFieldNode | PanelRecordNode | PanelFlatNode | PanelGroupNode | PanelEmptyNode

export interface PanelModel {
  panelId: string
  name: string
  showNames: boolean
  empty: boolean
  nodes: PanelNode[]
}

/** 渲染选项：可用内容宽度（不传 = 宽态）、showNames（只影响最小宽度的估算）与这块面板的筛选 */
export interface RenderOptions {
  width?: number
  showNames: boolean
  filter?: PanelFilter
  /** 被压平的扁平容器 ⇒ 这一层只显示的内容孩子 code（键元素不进表，键值仍是记录头） */
  flatFields?: Map<string, string[]>
}

/** 把一块面板抄一份（面板对象是卡里的数据，编辑器不许就地改） */
function copyPanel(panel: DisplayPanel): DisplayPanel {
  return {
    id: panel.id,
    name: panel.name,
    showNames: panel.showNames,
    items: [...panel.items],
    ...(panel.filter === undefined ? {} : { filter: copyPanelFilter(panel.filter) }),
    ...(panel.blockOrder === undefined ? {} : { blockOrder: [...panel.blockOrder] }),
  }
}

/** 卡上的两张面板表；缺 `panels` ⇒ 两张新空表（旧卡 / 手写卡） */
export function panelTablesOf(card: Card): PanelTables {
  const panels = card.panels
  if (panels === undefined) return { left: [], right: [] }
  return { left: panels.left.map(copyPanel), right: panels.right.map(copyPanel) }
}

/** 两张表里未用的最小编号（`panel-1`…） */
export function nextPanelId(tables: PanelTables): string {
  const used = new Set([...tables.left, ...tables.right].map((panel) => panel.id))
  for (let number = 1; ; number += 1) {
    const id = `panel-${number}`
    if (!used.has(id)) return id
  }
}

/** 列表名（错误消息里点名用） */
function listName(list: PanelList): string {
  return list === 'left' ? t('editor.panelLeft') : t('editor.panelRight')
}

/** 一块面板在哪张表、第几位；找不到 ⇒ `undefined` */
function panelPlaceOf(tables: PanelTables, panelId: string): { list: PanelList; index: number } | undefined {
  for (const list of ['left', 'right'] as const) {
    const index = tables[list].findIndex((panel) => panel.id === panelId)
    if (index >= 0) return { list, index }
  }
  return undefined
}

/** 追加一块空面板到该表末尾；该表已有 5 块 ⇒ 中文 `E_VALIDATION`（入参卡不动） */
export function addPanel(card: Card, list: PanelList): { card: Card; panel: DisplayPanel } {
  const tables = panelTablesOf(card)
  if (tables[list].length >= MAX_PANELS_PER_SIDE) {
    throw new AppError('E_VALIDATION', {
      message: t('error.panelListFull', { side: listName(list), max: MAX_PANELS_PER_SIDE }),
      nextStep: t('next.editor'),
      detail: { side: list },
    })
  }
  const id = nextPanelId(tables)
  const panel: DisplayPanel = {
    id,
    name: t('editor.panelDefaultName', { index: id.slice('panel-'.length) }),
    showNames: true,
    items: [],
  }
  tables[list] = [...tables[list], panel]
  return { card: { ...card, panels: tables }, panel }
}

/** 从它所在的那张表移除；两张表都找（面板本身是卡设计，不连带别的数据） */
export function removePanel(card: Card, panelId: string): Card {
  const tables = panelTablesOf(card)
  return {
    ...card,
    panels: {
      left: tables.left.filter((panel) => panel.id !== panelId),
      right: tables.right.filter((panel) => panel.id !== panelId),
    },
  }
}

/** 同一张表内把 `sourceId` 拖到 `targetId` 的前 / 后；跨表 / 找不到 ⇒ 中文 `E_VALIDATION` */
export function reorderPanel(
  card: Card,
  sourceId: string,
  targetId: string,
  placement: 'before' | 'after',
): Card {
  const tables = panelTablesOf(card)
  const source = panelPlaceOf(tables, sourceId)
  const target = panelPlaceOf(tables, targetId)
  if (source === undefined || target === undefined || source.list !== target.list) {
    throw new AppError('E_VALIDATION', {
      message: t('error.panelReorder', { source: sourceId, target: targetId }),
      nextStep: t('next.editor'),
      detail: { source: sourceId, target: targetId },
    })
  }
  if (sourceId === targetId) return card
  const list = source.list
  const moved = tables[list][source.index]
  const rest = tables[list].filter((panel) => panel.id !== sourceId)
  const at = rest.findIndex((panel) => panel.id === targetId)
  const insertAt = placement === 'before' ? at : at + 1
  tables[list] = [...rest.slice(0, insertAt), moved, ...rest.slice(insertAt)]
  return { ...card, panels: tables }
}

/** 跨表把一块面板插到目标表的 `index` 位（id / name / items 一个字不动）；目标表满 5 ⇒ 拒绝 */
export function movePanel(card: Card, panelId: string, to: PanelList, index: number): Card {
  const tables = panelTablesOf(card)
  const source = panelPlaceOf(tables, panelId)
  if (source === undefined) {
    throw new AppError('E_VALIDATION', {
      message: t('error.panelMissing', { id: panelId }),
      nextStep: t('next.editor'),
      detail: { id: panelId },
    })
  }
  if (source.list !== to && tables[to].length >= MAX_PANELS_PER_SIDE) {
    throw new AppError('E_VALIDATION', {
      message: t('error.panelListFull', { side: listName(to), max: MAX_PANELS_PER_SIDE }),
      nextStep: t('next.editor'),
      detail: { side: to },
    })
  }
  const moved = tables[source.list][source.index]
  tables[source.list] = tables[source.list].filter((panel) => panel.id !== panelId)
  const insertAt = Math.max(0, Math.min(index, tables[to].length))
  tables[to] = [...tables[to].slice(0, insertAt), moved, ...tables[to].slice(insertAt)]
  return { ...card, panels: tables }
}

/** 一个 code 的祖先元素 code（由近到远；顶层 ⇒ 空） */
function ancestorCodesOf(card: Card, code: string): string[] {
  const known = new Set(card.state.map((element) => element.code))
  const out: string[] = []
  for (let at = parentOfCode(code); at !== undefined; at = parentOfCode(at)) {
    if (known.has(at)) out.push(at)
  }
  return out
}

/**
 * 一个元素在面板里的三态（契约 §2.3 + §2.3.1）：
 *   · E：自己的 code 在 `items` 里；
 *   · C：不在，但**任一祖先元素**（不只容器）在 `items` 里；或自己是字典键 `<D>.0` 且
 *     `items` 里有它所属字典 D 的后代（深层选择带出整条祖先键链，容器本身仍是 N）；
 *   · N：其余。
 */
export function panelStateOf(card: Card, panel: DisplayPanel, code: string): PanelTri {
  const items = panel.items
  if (items.includes(code)) return 'E'
  if (ancestorCodesOf(card, code).some((ancestor) => items.includes(ancestor))) return 'C'
  if (code.endsWith('.0')) {
    const dictionary = card.state.find((element) => element.code === code.slice(0, -2))
    if (dictionary?.type === 'dictionary' && items.some((item) => item.startsWith(`${dictionary.code}.`))) {
      return 'C'
    }
  }
  return 'N'
}

/** 按 code 的数字段排序（`2` < `2.1` < `10`） */
function compareCodes(left: string, right: string): number {
  const a = left.split('.').map(Number)
  const b = right.split('.').map(Number)
  for (let at = 0; at < Math.min(a.length, b.length); at += 1) {
    if (a[at] !== b[at]) return a[at] - b[at]
  }
  return a.length - b.length
}

/**
 * 一条面板的**有效渲染根**（契约 §3.1 / §3.3）：`items` 里存在于状态树的显式 E，
 * 去掉被另一个 E 祖先覆盖的项，按 code 数字序（被祖先覆盖的子项不重复渲染）。
 */
export function effectivePanelRoots(card: Card, panel: DisplayPanel): string[] {
  const known = new Set(card.state.map((element) => element.code))
  const items = panel.items.filter((code) => known.has(code))
  const roots = items.filter((code) => !items.some((other) => other !== code && code.startsWith(`${other}.`)))
  return roots.sort(compareCodes)
}

/**
 * 一块面板能拿来当筛选来源的集合：该面板**渲染时会经过**的数组 / 字典 ——
 * 选中的集合根本身，或选中项所在的祖先集合（`3.1` ⇒ 字典 `3`；`1.1.1.2.1` ⇒ `1.1` / `1.1.1` / `1.1.1.2`）。
 * 界面的来源下拉、筛选校验、勾选变化后的清理都走这一把尺。
 */
export function panelFilterSources(card: Card, panel: DisplayPanel): StateElement[] {
  const codes = new Set<string>()
  for (const code of effectivePanelRoots(card, panel)) {
    const element = card.state.find((item) => item.code === code)
    if (element !== undefined && isListItemType(element.type)) codes.add(code)
    for (const container of ancestorContainersOf(card, code)) codes.add(container.code)
  }
  return [...codes].sort(compareCodes).flatMap((code) => {
    const element = card.state.find((item) => item.code === code)
    return element === undefined ? [] : [element]
  })
}

/** 这块筛选在当前面板里还成立吗（`items` / 状态变了之后判；不成立的当次更新里就要摘掉，别留给保存） */
export function panelFilterFits(card: Card, panel: DisplayPanel): boolean {
  return panelFilterIssues(card, panel, panelFilterSources(card, panel), panel.filter).length === 0
}

/** 点一下面板里的三态按钮（契约 §2.3 的点击矩阵）：E ⇒ 摘自己；N / C ⇒ 加自己（不拆祖先） */
export function togglePanelItem(card: Card, panelId: string, code: string): Card {
  const tables = panelTablesOf(card)
  const place = panelPlaceOf(tables, panelId)
  if (place === undefined) {
    throw new AppError('E_VALIDATION', {
      message: t('error.panelMissing', { id: panelId }),
      nextStep: t('next.editor'),
      detail: { id: panelId },
    })
  }
  const panel = tables[place.list][place.index]
  const items = panel.items.includes(code)
    ? panel.items.filter((item) => item !== code)
    : [...panel.items, code]
  const next: DisplayPanel = { ...panel, items }
  // 勾选变化可能让筛选的来源不再是已选集合根：那次更新里一起摘掉筛选，否则下一次保存会被拦
  if (!panelFilterFits(card, next)) delete next.filter
  tables[place.list][place.index] = next
  return { ...card, panels: tables }
}

/**
 * 状态 code 变化时统一重挂两张表（契约 §2.5）：**全量映射**，键 = 旧 code，值 = 新 code；
 * 值是 `undefined`、或键缺失 ⇒ 从 `items` 移除。面板本身保留（清空后显示「未选择显示内容」）。
 * 筛选里的来源 / 字段 / 目标走同一张映射；任一段映射不到 ⇒ 整块筛选摘掉。
 */
export function remapPanels(tables: PanelTables, mapping: Map<string, string | undefined>): PanelTables {
  /** 一块面板的 items 逐项重挂（映射不到 ⇒ 移除这一项） */
  const remap = (panel: DisplayPanel): DisplayPanel => {
    const { filter, ...rest } = panel
    const next: DisplayPanel = {
      ...rest,
      items: panel.items.flatMap((code) => {
        const mapped = mapping.get(code)
        return mapped === undefined ? [] : [mapped]
      }),
    }
    const remapped = filter === undefined ? undefined : remapPanelFilter(filter, mapping)
    if (remapped !== undefined) next.filter = remapped
    return next
  }
  return { left: tables.left.map(remap), right: tables.right.map(remap) }
}

/** 卡里有没有这个元素（items 校验与渲染前的过滤共用这一把尺） */
function stateHas(card: Card, code: string): boolean {
  return card.state.some((element) => element.code === code)
}

/** 渲染一个元素（它拿到的是整棵值）：标量一行；容器每条记录一块；扁平容器一个 columns / stacked 节点 */
function nodesOfElement(
  card: Card,
  element: StateElement,
  value: unknown,
  tree: Tree,
  options: RenderOptions,
  parentKey = '',
): PanelNode[] {
  const kids = contentKidsOf(card.state, element)
  if (isListItemType(element.type)) {
    const records = Array.isArray(value)
      ? value.filter((record): record is Record<string, unknown> => isRecord(record))
      : []
    // 筛选只在它自己那个集合根上求值：别的根（以及同一个根的别的层）照旧渲染
    const filter = options.filter
    const kept =
      filter !== undefined && filter.source === element.code
        ? records.filter((record) => matchesPanelFilter(card, filter, record, tree))
        : records
    if (kept.length === 0) return [{ kind: 'empty', code: element.code, name: element.name }]
    const ordered = element.type === 'dictionary' ? sortedEntriesOf(card.state, element, kept) : kept
    if (!hasNestedKid(card.state, element)) return [flatNodeOf(card, element, ordered, tree, options)]
    return ordered.map((record) => {
      const path = blockPathOf(element, record, parentKey)
      return {
        kind: 'record' as const,
        code: element.code,
        name: element.name,
        ...(element.type === 'dictionary' ? { key: keyOf(element, record), keyName: element.name } : {}),
        ...path,
        children: kids.flatMap((kid) =>
          nodesOfElement(card, kid, record[kid.code], tree, options, path.orderKey),
        ),
      }
    })
  }
  if (kids.length === 0) {
    return [
      {
        kind: 'field',
        code: element.code,
        name: element.name,
        value: valueTextOf(card, element, value, tree),
      },
    ]
  }
  if (!hasNestedKid(card.state, element)) {
    return [flatNodeOf(card, element, [isRecord(value) ? value : {}], tree, options)]
  }
  const path = structPathOf(element, parentKey)
  return [
    {
      kind: 'record',
      code: element.code,
      name: element.name,
      own: ownTextOf(card, element, value, tree),
      ...path,
      children: kids.flatMap((kid) =>
        nodesOfElement(
          card,
          kid,
          isRecord(value) ? value[kid.code] : undefined,
          tree,
          options,
          path.orderKey,
        ),
      ),
    },
  ]
}

/** 顶层扁平树里某个元素的整棵值（容器 = 那一格列表；有孩子的标量 = 自己 + 各孩子） */
function flatValueOf(card: Card, code: string, tree: Tree): unknown {
  const element = elementAt(card.state, code)
  if (isListItemType(element.type)) return tree[code]
  const kids = childrenOf(card.state, code)
  if (kids.length === 0) return tree[code]
  const value: Record<string, unknown> = { [`${code}.0`]: tree[`${code}.0`] }
  for (const kid of kids) value[kid.code] = flatValueOf(card, kid.code, tree)
  return value
}

/** 一个 code 的数组 / 字典祖先（由外到内；它们是面板的实例层） */
function ancestorContainersOf(card: Card, code: string): StateElement[] {
  const layers: StateElement[] = []
  for (let at = parentOfCode(code); at !== undefined; at = parentOfCode(at)) {
    const element = card.state.find((item) => item.code === at)
    if (element !== undefined && isListItemType(element.type)) layers.push(element)
  }
  return layers.reverse()
}

/** 容器与根之间夹着的结构体（有孩子、不是容器；取根值时要一层层往下走） */
function structuresBetween(card: Card, containerCode: string, rootCode: string): StateElement[] {
  const layers: StateElement[] = []
  for (let at = parentOfCode(rootCode); at !== undefined && at !== containerCode; at = parentOfCode(at)) {
    const element = card.state.find((item) => item.code === at)
    if (element !== undefined && !isListItemType(element.type) && childrenOf(card.state, at).length > 0) {
      layers.push(element)
    }
  }
  return layers.reverse()
}

/** 分组草稿：一条记录（字典条目 / 数组 item）在展开过程中攒下的子节点 */
interface GroupDraft {
  shape: 'dict' | 'array'
  id: string
  code: string
  name: string
  keyName: string
  keyValue: string
  /** 这一层的块键（外层集合的桶草稿是空串：它不是一行） */
  path: string
  /** 同级的归属块键（顶层 = 空串） */
  parentPath: string
  items: (PanelNode | GroupDraft)[]
  /** 这一层是显式勾出的字典键（`<D>.0`）⇒ 没有孩子也要留分组头 */
  keySelected?: boolean
}

/** 这个草稿项是不是分组草稿（渲染节点都带 `kind`，草稿没有） */
function isDraft(item: PanelNode | GroupDraft): item is GroupDraft {
  return !('kind' in item)
}

/** 在草稿里找同一个记录身份的孩子（没有就按当前顺序追加一个） */
function ensureDraft(
  draft: GroupDraft,
  container: StateElement,
  record: Record<string, unknown>,
): GroupDraft {
  const id = typeof record.id === 'string' ? record.id : JSON.stringify(record)
  const existing = draft.items.find((item): item is GroupDraft => isDraft(item) && item.id === id)
  if (existing !== undefined) return existing
  // 桶草稿的 `path` 是空串 ⇒ 它的孩子就是顶层块行（没有父键）
  const path = blockPathOf(container, record, draft.path)
  const created: GroupDraft = {
    shape: container.type === 'dictionary' ? 'dict' : 'array',
    id,
    code: container.code,
    name: container.name,
    keyName: container.name,
    keyValue: keyOf(container, record) ?? '',
    path: path.orderKey,
    parentPath: path.parentKey,
    items: [],
  }
  draft.items.push(created)
  return created
}

/** 草稿树 → 渲染节点：字典记录是 `group`（祖先键值分组），数组记录是 `record`（每条记录一块） */
function nodesOfDraft(draft: GroupDraft): PanelNode[] {
  return draft.items.flatMap((item): PanelNode[] => {
    if (!isDraft(item)) return [item]
    // 被筛选 / 没勾键而一个孩子都没有的记录整块剪掉：不留空标题，外层收敛成一个「无」；
    // 显式勾了键的记录例外 —— 键值本身就是这一组的内容
    const children = nodesOfDraft(item)
    const keyOnly = item.shape === 'dict' && item.keySelected === true
    if (children.length === 0 && !keyOnly) return []
    return item.shape === 'dict'
      ? [
          {
            kind: 'group',
            keyName: item.keyName,
            keyValue: item.keyValue,
            orderKey: item.path,
            parentKey: item.parentPath,
            children,
          },
        ]
      : [
          {
            kind: 'record',
            code: item.code,
            name: item.name,
            orderKey: item.path,
            parentKey: item.parentPath,
            children,
          },
        ]
  })
}

/**
 * 选中的根按「最近的扁平容器」归并：容器 code ⇒ 这一层要显示的内容孩子 code。
 * 字典键 `<D>.0` 不是内容字段（键值已经是记录头）：它只让这一层落扁平节点，字段表留空。
 */
function promotedFlatFieldsOf(card: Card, roots: string[]): Map<string, string[]> {
  const out = new Map<string, string[]>()
  for (const code of roots) {
    const containers = ancestorContainersOf(card, code)
    if (containers.length === 0) continue
    const inner = containers[containers.length - 1]
    // 最近的那一层就是最内层祖先；它自己有嵌套孩子 ⇒ 外层祖先也一定算嵌套（它就是这个孩子）⇒ 都不压平
    if (hasNestedKid(card.state, inner)) continue
    const fields = out.get(inner.code) ?? []
    const isKey = isDictionaryKeyElement(card.state, elementAt(card.state, code))
    if (!isKey && !fields.includes(code)) fields.push(code)
    out.set(inner.code, fields)
  }
  return out
}

/** 这一层草稿里是不是已经有这个扁平容器的节点（同一个容器的多个选中叶子共享一个节点） */
function hasFlatNode(items: (PanelNode | GroupDraft)[], code: string): boolean {
  return items.some(
    (item) =>
      !isDraft(item) &&
      (item.kind === 'columns' || item.kind === 'stacked' || item.kind === 'empty') &&
      item.code === code,
  )
}

/** 把根沿着「祖先记录」展开：每个实例一层分组草稿，叶子节点按记录身份合并进同一棵草稿树 */
function expandRootAcross(
  card: Card,
  containers: StateElement[],
  depth: number,
  holder: Record<string, unknown>,
  rootCode: string,
  draft: GroupDraft,
  tree: Tree,
  options: RenderOptions,
): void {
  const container = containers[depth]
  const list = holder[container.code]
  const records = Array.isArray(list)
    ? list.filter((record): record is Record<string, unknown> => isRecord(record))
    : []
  // 筛选作用在这一层的条目上（来源可能就是这层集合；深层选择时渲染按祖先记录展开）
  const filter = options.filter
  const kept =
    filter !== undefined && filter.source === container.code
      ? records.filter((record) => matchesPanelFilter(card, filter, record, tree))
      : records
  const ordered = container.type === 'dictionary' ? sortedEntriesOf(card.state, container, kept) : kept
  // 最内层是扁平容器、且勾了它的内容孩子 ⇒ 这一层收成同一个扁平节点，不再按记录建分组草稿
  if (depth === containers.length - 1 && options.flatFields?.has(container.code) === true) {
    const node = promotedFlatNodeOf(card, container, ordered, tree, options)
    if (node !== undefined && !hasFlatNode(draft.items, container.code)) draft.items.push(node)
    return
  }
  const root = elementAt(card.state, rootCode)
  const structures = structuresBetween(card, container.code, rootCode)
  for (const record of ordered) {
    const child = ensureDraft(draft, container, record)
    if (depth < containers.length - 1) {
      expandRootAcross(card, containers, depth + 1, record, rootCode, child, tree, options)
      continue
    }
    let at: unknown = record
    for (const structure of structures) at = isRecord(at) ? at[structure.code] : undefined
    // 选中的正好是这一层的键元素：键值已经是分组头，别在组里再写一遍；记下这一组只有键也算内容
    const innermostKey = isDictionaryKeyElement(card.state, root) && parentOfCode(rootCode) === container.code
    if (innermostKey) {
      child.keySelected = true
      continue
    }
    child.items.push(...nodesOfElement(card, root, isRecord(at) ? at[rootCode] : undefined, tree, options))
  }
}

/**
 * 一块面板的渲染模型（契约 §3 / §6）：有效根按 code 数字序，逐个变成行 / 块 / 列 / 分组。
 * 同一个最外层容器的多个根合并进同一棵键树（同一区域 / 地点只写一次祖先键）；
 * 选中的叶子落在扁平容器里时，这一层仍渲染同一个扁平容器（只列选中的内容字段）。
 * `options.width` 是可用内容宽度（px）；不传 = 宽态（扁平容器的记录列并排），
 * 窄于 `recordWidth`（一条记录都放不下）⇒ `stacked`；整行放不下只是换行（仍是 `columns`）。
 * 卡上带了 `blockOrder` ⇒ 收尾时按它**逐层**重排块行（认不出的键保持自然顺序，见 `panel-order.ts`）。
 */
export function renderPanelModel(
  card: Card,
  panel: DisplayPanel,
  tree: Tree,
  options: { width?: number } = {},
): PanelModel {
  const roots = effectivePanelRoots(card, panel)
  const renderOptions: RenderOptions = {
    width: options.width,
    showNames: panel.showNames,
    filter: panel.filter,
    flatFields: promotedFlatFieldsOf(card, roots),
  }
  const buckets: (PanelNode | GroupDraft)[] = []
  const outers = new Map<string, GroupDraft>()
  for (const code of roots) {
    const root = elementAt(card.state, code)
    const containers = ancestorContainersOf(card, code)
    if (containers.length === 0) {
      buckets.push(...nodesOfElement(card, root, flatValueOf(card, code, tree), tree, renderOptions))
      continue
    }
    const outerCode = containers[0].code
    let outer = outers.get(outerCode)
    if (outer === undefined) {
      outer = {
        shape: containers[0].type === 'dictionary' ? 'dict' : 'array',
        id: '',
        code: outerCode,
        name: containers[0].name,
        keyName: '',
        keyValue: '',
        path: '',
        parentPath: '',
        items: [],
      }
      outers.set(outerCode, outer)
      buckets.push(outer)
    }
    expandRootAcross(card, containers, 0, tree, code, outer, tree, renderOptions)
  }
  const nodes: PanelNode[] = buckets.flatMap((item): PanelNode[] => {
    if (!isDraft(item)) return [item]
    const inner = nodesOfDraft(item)
    return inner.length > 0 ? inner : [{ kind: 'empty', code: item.code, name: item.name }]
  })
  return {
    panelId: panel.id,
    name: panel.name,
    showNames: panel.showNames,
    empty: roots.length === 0,
    nodes: orderPanelNodes(nodes, panel.blockOrder),
  }
}

/**
 * 面板表的形状校验（`cardIssues` 与 `validateCard` 共用）：缺失合法；出现则必须是
 * `{ left: DisplayPanel[], right: DisplayPanel[] }`，id 非空且两张表唯一、showNames 布尔、
 * items 是字符串数组且每个 code 都在当前 `state` 里、`blockOrder` 是非空字符串数组、每表 ≤5 且合计 ≤10；
 * `filter` 缺省合法，出现则来源 / 字段 / 目标 / 字面量都得成立（`panelFilterIssues`）。
 */
export function panelIssues(card: Card): CardIssue[] {
  const issues: CardIssue[] = []
  const add = (message: string): void => {
    issues.push({ code: '', path: 'card.panels', message, errorCode: 'E_VALIDATION' })
  }
  const panels: unknown = card.panels
  if (panels === undefined) return issues
  if (!isRecord(panels)) {
    add(t('issue.panelShape'))
    return issues
  }
  const left = panels.left
  const right = panels.right
  if (!Array.isArray(left) || !Array.isArray(right)) {
    add(t('issue.panelShape'))
    return issues
  }
  const seen = new Set<string>()
  for (const list of [left, right] as unknown[][]) {
    for (const raw of list) {
      if (!isRecord(raw)) {
        add(t('issue.panelItemShape'))
        continue
      }
      const id = raw.id
      if (typeof id !== 'string' || id === '') {
        add(t('issue.panelId'))
      } else if (seen.has(id)) {
        add(t('issue.panelIdDuplicate', { id }))
      } else {
        seen.add(id)
      }
      const label = typeof id === 'string' ? id : ''
      if (typeof raw.name !== 'string') add(t('issue.panelName', { id: label }))
      if (typeof raw.showNames !== 'boolean') add(t('issue.panelShowNames', { id: label }))
      // 块行顺序（§4）：缺省合法；给了就必须是非空字符串数组（认不出的键由渲染层忽略，不算错）
      if (raw.blockOrder !== undefined && !isBlockOrder(raw.blockOrder)) {
        add(t('issue.panelBlockOrder', { id: label }))
      }
      if (!Array.isArray(raw.items) || !raw.items.every((item) => typeof item === 'string')) {
        add(t('issue.panelItems', { id: label }))
        continue
      }
      for (const code of raw.items as string[]) {
        if (!stateHas(card, code)) add(t('issue.panelItemMissing', { id: label, code }))
      }
      // 筛选（7.5 契约 §8.6）：缺省合法；来源 / 字段 / 目标 / 字面量任何一格不成立都是 E_VALIDATION
      if (raw.filter !== undefined) {
        const panel: DisplayPanel = { id: label, name: '', showNames: true, items: raw.items as string[] }
        for (const message of panelFilterIssues(card, panel, panelFilterSources(card, panel), raw.filter)) {
          add(message)
        }
      }
    }
  }
  if (left.length > MAX_PANELS_PER_SIDE) add(t('issue.panelSideLimit', { side: t('editor.panelLeft') }))
  if (right.length > MAX_PANELS_PER_SIDE) add(t('issue.panelSideLimit', { side: t('editor.panelRight') }))
  return issues
}
