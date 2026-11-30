/**
 * 工作流节点的增删与换序（`.team/leader/2026-11-30/阶段6-工作流节点-契约.md` §3 / §4），
 * 外加保存前的**非阻塞警告**（§5）。
 *
 * 三个动作都是纯函数：**入参卡一个字都不改**，成功返回新卡；非法动链抛中文 `AppError`。
 * 链的硬规矩（恰好一个时间 / 一个输出、输出固定最后、id 唯一、上游只能往前读）不在这里重写 ——
 * 它们归 `state-issues.chainIssues`，保存与引擎共用那一份。
 *
 * 警告与硬校验分得很清：`saveWarnings` 只算「提醒」，**永远不进 `cardIssues`、永远不阻止保存**。
 */
import { t } from '../i18n'
import { AppError } from './errors'
import { childrenOf, parentOfCode } from './state-codes'
import { refCoveredBy } from './state-refs'
import type { Placement } from './reorder'
import type { Card, ChainNode, StateElement } from './types'

/** 一条保存警告：`unused-state` 点名元素，另外两类点名节点（§5.1） */
export type SaveWarning =
  | { kind: 'unused-state'; code: string; name: string }
  | { kind: 'node-no-reads'; nodeId: string; nodeName: string }
  | { kind: 'node-no-writes'; nodeId: string; nodeName: string }

/** 链上的一处规矩被破坏（中文 `E_CHAIN`，下一步回编辑器） */
function chainError(message: string): AppError {
  return new AppError('E_CHAIN', { message, nextStep: t('next.editor') })
}

/** 按 id 找节点；找不到就是链坏了（调用方给的 id 都来自链） */
function nodeOf(chain: ChainNode[], id: string): ChainNode {
  const node = chain.find((item) => item.id === id)
  if (node === undefined) throw chainError(t('error.chainNodeMissing', { node: id }))
  return node
}

/** 新普通节点的 id：`node-N` 里当前链上**未用的最小编号**（§2.2） */
function unusedNodeId(chain: ChainNode[]): string {
  const taken = new Set(chain.map((node) => node.id))
  let ordinal = 0
  while (taken.has(`node-${ordinal + 1}`)) ordinal += 1
  return `node-${ordinal + 1}`
}

/** 新增一个普通节点：插在输出节点前一个位置，默认字段见 §3.1；返回新卡与新节点 */
export function addNormalNode(card: Card): { card: Card; node: ChainNode } {
  const node: ChainNode = {
    id: unusedNodeId(card.chain),
    type: 'normal',
    name: t('editor.newNodeName'),
    reads: [],
    writable: [],
    readsUpstream: [],
    historyTurns: 0,
    retryCount: 0,
    prompt: '',
  }
  const chain = [...card.chain]
  const outputAt = chain.findIndex((item) => item.type === 'output')
  chain.splice(outputAt < 0 ? chain.length : outputAt, 0, node)
  return { card: { ...card, chain }, node }
}

/**
 * 删一个**普通**节点（§3.2）：链上少一个，并且把这个 id 从**每个节点**的 `readsUpstream` 里清掉。
 * 时间 / 输出节点不能删（`E_CHAIN`）；`reads` / `writable` 是状态权限、不是节点身份，一个字节不动。
 */
export function removeChainNode(card: Card, nodeId: string): Card {
  const node = nodeOf(card.chain, nodeId)
  if (node.type !== 'normal') throw chainError(t('error.chainNodeFixed', { node: nodeId }))
  const chain = card.chain
    .filter((item) => item.id !== nodeId)
    .map((item) =>
      item.readsUpstream.includes(nodeId)
        ? { ...item, readsUpstream: item.readsUpstream.filter((id) => id !== nodeId) }
        : item,
    )
  return { ...card, chain }
}

/**
 * 换序的拒绝理由（`null` = 可以换）：输出节点**既不是拖源、也不是落点**（它固定最后）；
 * 自己拖自己也不行。时间 / 普通节点之间任意换序。
 */
function reorderRejectionOf(chain: ChainNode[], sourceId: string, targetId: string): string | null {
  if (sourceId === targetId) return t('error.chainReorderSelf', { node: sourceId })
  const source = nodeOf(chain, sourceId)
  const target = nodeOf(chain, targetId)
  if (source.type === 'output' || target.type === 'output') return t('error.chainReorderFixed')
  return null
}

/** 这次换序合法吗（UI 的 `dragover` / `dropEffect` 用）：规则与 `reorderChainNode` 同一份 */
export function canReorderChainNode(
  card: Card,
  sourceId: string,
  targetId: string,
  _placement: Placement,
): boolean {
  return reorderRejectionOf(card.chain, sourceId, targetId) === null
}

/**
 * 把 `sourceId` 拖到 `targetId` 的前 / 后（§4.1）：只改 `chain` 的数组顺序，节点字段一个都不动。
 *
 * 换序后可能出现「A 读的上游被甩到 A 后面」⇒ **自动清掉失效的 `readsUpstream`**（不拦拖拽，§4.2），
 * 返回清掉的条数，由界面弹一条非阻塞提示。
 */
export function reorderChainNode(
  card: Card,
  sourceId: string,
  targetId: string,
  placement: Placement,
): { card: Card; removedUpstream: number } {
  const rejection = reorderRejectionOf(card.chain, sourceId, targetId)
  if (rejection !== null) throw chainError(rejection)
  const moved = nodeOf(card.chain, sourceId)
  const rest = card.chain.filter((node) => node.id !== sourceId)
  const targetAt = rest.findIndex((node) => node.id === targetId)
  const insertAt = placement === 'before' ? targetAt : targetAt + 1
  const ordered = [...rest.slice(0, insertAt), moved, ...rest.slice(insertAt)]
  const positions = new Map(ordered.map((node, index) => [node.id, index]))
  let removedUpstream = 0
  const chain = ordered.map((node, index) => {
    const kept = node.readsUpstream.filter((id) => (positions.get(id) ?? index) < index)
    removedUpstream += node.readsUpstream.length - kept.length
    return kept.length === node.readsUpstream.length ? node : { ...node, readsUpstream: kept }
  })
  return { card: { ...card, chain }, removedUpstream }
}

/** 一个有孩子的标量元素：它的自身值住在 `<code>.0`（数组 / 字典没有这一格） */
function ownValueRefOf(state: StateElement[], code: string): string | undefined {
  const element = state.find((item) => item.code === code)
  if (element === undefined || element.type === 'array' || element.type === 'dictionary') return undefined
  return childrenOf(state, code).length > 0 ? `${code}.0` : undefined
}

/**
 * 一条权限引用覆盖不覆盖这个状态元素（§5.1 · A，覆盖语义沿用现有权限口径）：
 * 自己的 code 在清单里、或**容器祖先**的 code 在清单里（`refCoveredBy` 那一把尺）、
 * 或者清单里有它自己的 `<code>.0`（只覆盖自身值，不覆盖孩子）。
 */
function refCoversElement(state: StateElement[], refs: string[], code: string): boolean {
  if (refCoveredBy(state, refs, code)) return true
  const own = ownValueRefOf(state, code)
  return own !== undefined && refs.includes(own)
}

/**
 * 保存前要提醒的东西（§5.1）：没人读写的状态元素、没有读的节点、没有写的节点。
 *
 * 三类都只是提醒 —— 硬校验（`cardIssues`）一条都不能有才轮到这里，而且这里的结果**不进**那份清单。
 */
export function saveWarnings(card: Card): SaveWarning[] {
  const state = card.state
  const refs = card.chain.flatMap((node) => [...node.reads, ...node.writable])
  const used = new Set(
    state.filter((element) => refCoversElement(state, refs, element.code)).map((element) => element.code),
  )
  // 反向也算：数组 / 字典容器只要有任一后代被读 / 写，容器自己那条就算用到了（它没有自身值）
  for (const code of [...used]) {
    for (let at = parentOfCode(code); at !== undefined; at = parentOfCode(at)) {
      const ancestor = state.find((element) => element.code === at)
      if (ancestor?.type === 'array' || ancestor?.type === 'dictionary') used.add(at)
    }
  }
  const warnings: SaveWarning[] = state
    .filter((element) => !used.has(element.code))
    .map((element) => ({ kind: 'unused-state', code: element.code, name: element.name }))
  for (const node of card.chain) {
    if (node.reads.length > 0 || node.readsUpstream.length > 0) continue
    warnings.push({ kind: 'node-no-reads', nodeId: node.id, nodeName: node.name })
  }
  for (const node of card.chain) {
    // 输出节点按 C8 恒不写 ⇒ 只有它豁免「没有写」
    if (node.type === 'output' || node.writable.length > 0) continue
    warnings.push({ kind: 'node-no-writes', nodeId: node.id, nodeName: node.name })
  }
  return warnings
}
