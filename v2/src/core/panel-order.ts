/**
 * 面板里**块行**（嵌套 / 块容器的一条记录）的显示顺序（阶段 7 契约 §4 / §6）。
 *
 * 三条口径：
 *   · 键是不透明字符串：`<容器 code>:<记录身份>`，多层用 `/` 连、身份做 URI 编码 ——
 *     键文本因此撞不进分隔符，同一个键在整块面板里唯一（顶层与深层不会互相冒充）；
 *   · 顺序**只管显示**：`panel.blockOrder` 是卡上的显示顺序，不写状态、不进存档树、不改 `items`；
 *   · 认不出的键（记录没了 / 手改过）**保持自然顺序**排在该级认得的键之后 —— 不迁移、不报错。
 *
 * 记录身份：字典 = 键值；数组 = 隐藏 id 的编号（`id_7` ⇒ `7`，运行时 id 不进模型 / 卡）；
 * 单记录容器（结构体）= 恒定身份（只有一条记录，容器 code 就够）。
 */
import { isItemId } from './state-ref-type'
import type { PanelGroupNode, PanelNode, PanelRecordNode } from './panels'
import type { StateElement } from './types'

/** 一次块行的两个键：`orderKey` 是本行自己的路径，`parentKey` 是同级归属（顶层 = 空串） */
export interface BlockPath {
  orderKey: string
  parentKey: string
}

/** 一条记录的身份：字典取键值，数组取隐藏 id 的编号；都没有（手写卡）⇒ 整条记录的 JSON */
function identityOf(container: StateElement, record: Record<string, unknown>): string {
  if (container.type === 'dictionary') return String(record[`${container.code}.0`] ?? '')
  const id = record.id
  return isItemId(id) ? id.slice('id_'.length) : JSON.stringify(record)
}

/** 一个记录实例的块键（`parentKey` 空串 = 顶层块行） */
export function blockPathOf(
  container: StateElement,
  record: Record<string, unknown>,
  parentKey: string,
): BlockPath {
  const segment = `${container.code}:${encodeURIComponent(identityOf(container, record))}`
  return { orderKey: parentKey === '' ? segment : `${parentKey}/${segment}`, parentKey }
}

/** 单记录容器（结构体）的块键：一条记录没有别的身份可用，容器 code 就是它 */
export function structPathOf(element: StateElement, parentKey: string): BlockPath {
  const segment = `${element.code}:`
  return { orderKey: parentKey === '' ? segment : `${parentKey}/${segment}`, parentKey }
}

/** `blockOrder` 的形状：缺省合法；给了就必须是**非空字符串**数组 */
export function isBlockOrder(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((key) => typeof key === 'string' && key !== '')
}

/** 这一级里带顺序键的节点（`record` / `group`）；field / flat / empty 不是块行 */
function isBlockRow(node: PanelNode): node is PanelGroupNode | PanelRecordNode {
  return node.kind === 'record' || node.kind === 'group'
}

/**
 * 同一级块行按 `blockOrder` 排位：认得的按键序，认不得的保持自然顺序排在后面。
 * 只挪块行自己的位置 —— 标量行 / 扁平容器 / 「无」留在原位，不会被挤到末尾。
 */
export function orderBlockNodes(nodes: PanelNode[], blockOrder: string[]): PanelNode[] {
  const rank = new Map(blockOrder.map((key, at) => [key, at]))
  const rankOf = (node: PanelGroupNode | PanelRecordNode): number =>
    rank.get(node.orderKey) ?? Number.MAX_SAFE_INTEGER
  const slots = nodes.flatMap((node, at) => (isBlockRow(node) ? [at] : []))
  const rows = slots
    .map((at) => nodes[at] as PanelGroupNode | PanelRecordNode)
    .sort((a, b) => rankOf(a) - rankOf(b))
  const ordered = [...nodes]
  slots.forEach((at, index) => {
    ordered[at] = rows[index]
  })
  return ordered
}

/** 整棵模型树逐层排序（不只顶层）：每个 record / group 的 children 各排一次 */
export function orderPanelNodes(nodes: PanelNode[], blockOrder?: string[]): PanelNode[] {
  if (blockOrder === undefined || blockOrder.length === 0) return nodes
  return orderBlockNodes(nodes, blockOrder).map((node): PanelNode => {
    if (node.kind === 'record') return { ...node, children: orderPanelNodes(node.children, blockOrder) }
    if (node.kind === 'group') return { ...node, children: orderPanelNodes(node.children, blockOrder) }
    return node
  })
}

/** 一棵模型树里全部块行的键（深度优先 = 自然顺序）：编辑器第一次排序时拿它当种子 */
export function blockOrderOf(nodes: PanelNode[]): string[] {
  return nodes.flatMap((node) => {
    if (node.kind === 'record' || node.kind === 'group')
      return [node.orderKey, ...blockOrderOf(node.children)]
    return []
  })
}

/** 把一个键挪到另一个键的前 / 后；`source` / `target` 不在表里 ⇒ 原表原样返回 */
export function moveBlockKey(
  order: string[],
  source: string,
  target: string,
  placement: 'before' | 'after',
): string[] {
  if (source === target) return order
  const rest = order.filter((key) => key !== source)
  const at = rest.indexOf(target)
  if (at < 0 || !order.includes(source)) return order
  rest.splice(placement === 'before' ? at : at + 1, 0, source)
  return rest
}

/**
 * 一次拖拽之后要**存下来**的整份顺序（编辑器与游戏页共用）：现有顺序打底，再把模型里出现、
 * 表里还没有的块键按自然顺序补在后面（记录变过之后新出现的行也要能拖）。
 * 没挪动（自己拖自己 / 目标不在表里 / 同一位置）⇒ 返回 `undefined`（调用方不写盘）。
 */
export function reorderedBlockOrder(
  current: string[] | undefined,
  nodes: PanelNode[],
  source: string,
  target: string,
  placement: 'before' | 'after',
): string[] | undefined {
  const order = [...(current ?? [])]
  for (const key of blockOrderOf(nodes)) if (!order.includes(key)) order.push(key)
  const next = moveBlockKey(order, source, target, placement)
  return next === order ? undefined : next
}
