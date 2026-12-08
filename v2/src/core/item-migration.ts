/**
 * 旧数据迁移（阶段 3 → 阶段 4，以及 2026-12-08 的「前置注入」）：给数组 item 补隐藏 id、
 * 给缺 `pre-inject` 这一块的卡补一块空正文（插在开场之后）并把这块开进每个节点的 `reads`，
 * **不改任何用户可见的值**。
 *
 * 只做「缺什么补什么」：已有合法 id 原样保留；缺 id 的 item 按**本数组当前最大编号 + 1** 顺序补。
 * 嵌套数组各自独立编号。迁移是幂等的（跑两次结果一样），而且**只在内存里**做 ——
 * 盘上的旧数据要等下一次保存才带上 id / 那一块提示词。
 *
 * 「已有 `pre-inject` 块但节点没读」= 玩家自己关掉的开关：迁移不再把它加回去（块在就是迁移过），
 * 所以「补开关」只在**真的补出这一块**的那一次发生。
 *
 * 入口都在 `core/storage.ts` 的读函数里（loadCardById / loadCardEntries / loadCards /
 * loadSaveById / loadSaveEntries / loadSaves），所以编辑器 / 游玩 / 首页拿到的都是迁移后的数据。
 */
import { preInjectBlock } from '../cards'
import { OPENING_PROMPT_ID, PRE_INJECT_PROMPT_ID } from './schema'
import { childrenOf, isRecord } from './state-codes'
import { isItemId, itemIdsOf, withItemIds } from './state-ref-type'
import type { Card, Save, StateElement, Tree } from './types'

/** 一个结构体里的字段递归（数组字段补 id，对象 / 有孩子的字段继续下钻） */
function normalizeNode(state: StateElement[], code: string, value: unknown, prefer?: unknown): unknown {
  if (!isRecord(value)) return value
  const old = isRecord(prefer) ? prefer : {}
  const out: Record<string, unknown> = { ...value }
  for (const child of childrenOf(state, code)) {
    if (!(child.code in out)) continue
    out[child.code] =
      child.type === 'array'
        ? normalizeItems(state, child.code, out[child.code], old[child.code])
        : normalizeNode(state, child.code, out[child.code], old[child.code])
  }
  return out
}

/** 一个数组值补 id（嵌套数组递归）；`prefer` = 快照里同位置 item 的 id（存档树优先对齐快照） */
function normalizeItems(state: StateElement[], code: string, value: unknown, prefer?: unknown): unknown {
  if (!Array.isArray(value)) return value
  const preferred = Array.isArray(prefer) ? prefer : []
  const known = itemIdsOf(preferred)
  const prepared = value.map((item, index) => {
    if (!isRecord(item)) return item
    const at = isRecord(preferred[index]) ? preferred[index] : {}
    const id = isItemId(item.id) ? item.id : isItemId(at.id) ? at.id : undefined
    return id === undefined ? item : { ...item, id }
  })
  const filled = withItemIds(prepared, known)
  return filled.map((item, index) => {
    if (!isRecord(item)) return item
    const oldItem = isRecord(preferred[index]) ? preferred[index] : {}
    return normalizeNode(state, code, item, oldItem)
  })
}

/** 一张扁平值表里的所有数组值补 id（初始值表 / 存档树共用） */
function normalizeTree(state: StateElement[], tree: Tree, prefer?: Tree): Tree {
  const out: Tree = { ...tree }
  for (const element of state) {
    if (element.type !== 'array' || !(element.code in out)) continue
    out[element.code] = normalizeItems(
      state,
      element.code,
      out[element.code],
      prefer?.[element.code],
    ) as Tree[string]
  }
  return out
}

/**
 * 缺「前置注入」这一块 ⇒ 在开场之后补一块空正文（已在 ⇒ 一个字都不动，所以是幂等的）。
 * 返回**这一次真的补了块**没有 —— 只有真补了块，调用方才把这块开进每个节点的 `reads`。
 * **卡上没有开场 ⇒ 一个字都不动**（这块只跟在开场后面；缺开场本身就是坏卡，交给校验器报，`§6.1`）。
 * `prompts` 不是一块块对象 ⇒ 同样原样跳过 —— 坏卡不该在这里炸成 TypeError，那会让一条坏数据拖垮整页。
 */
function addPreInject(card: Card): boolean {
  if (!Array.isArray(card.prompts)) return false
  const blocks: unknown[] = card.prompts
  if (!blocks.every((prompt) => isRecord(prompt))) return false
  if (card.prompts.some((prompt) => prompt.id === PRE_INJECT_PROMPT_ID)) return false
  const at = card.prompts.findIndex((prompt) => prompt.id === OPENING_PROMPT_ID)
  if (at === -1) return false
  card.prompts.splice(at + 1, 0, preInjectBlock())
  return true
}

/**
 * 补出来的这一块默认对每个节点打开：迁移补块的卡保持「整张卡都注入」。
 * 只在**真的补了块**时跑；节点没有 `reads` 数组就跳过（坏卡交给校验器报）。
 */
function openPreInject(card: Card): void {
  if (!Array.isArray(card.chain)) return
  for (const node of card.chain) {
    if (!Array.isArray(node.reads) || node.reads.includes(PRE_INJECT_PROMPT_ID)) continue
    node.reads.push(PRE_INJECT_PROMPT_ID)
  }
}

/** 卡的初始值表补 id（每个根一张表）；卡里没有 initial / 形状坏了就原样跳过，交给校验器报 */
export function migrateCard(card: Card): Card {
  const next = structuredClone(card) as Card
  if (addPreInject(next)) openPreInject(next)
  if (!Array.isArray(next.state)) return next
  for (const element of next.state) {
    if (element.code.includes('.') || !isRecord(element.initial)) continue
    element.initial = normalizeTree(next.state, element.initial as Tree) as typeof element.initial
  }
  return next
}

/** 存档：快照与当前树都补 id；当前树优先沿用快照同位置 item 的 id（引用值不变） */
export function migrateSave(save: Save): Save {
  const next = structuredClone(save) as Save
  if (!isRecord(next.cardSnapshot)) return next
  next.cardSnapshot = migrateCard(next.cardSnapshot)
  if (!isRecord(next.tree)) return next
  const state = Array.isArray(next.cardSnapshot.state) ? next.cardSnapshot.state : []
  next.tree = normalizeTree(state, next.tree as Tree, snapshotTreeOf(next.cardSnapshot))
  return next
}

/** 快照的初始值摊平成树（容错版：坏卡给空表，不在这里抛） */
function snapshotTreeOf(card: Card): Tree {
  const tree: Tree = {}
  if (!Array.isArray(card.state)) return tree
  for (const root of card.state) {
    if (root.code.includes('.') || !isRecord(root.initial)) continue
    Object.assign(tree, root.initial)
  }
  return tree
}
