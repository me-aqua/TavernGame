/**
 * 编辑器拖拽排序（契约 `.team/leader/2026-11-29/拖拽排序-契约.md`）。
 *
 * 左栏状态树只允许**同父同级**换序：按新顺序重编号 `1..n`，被拖子树的整段 code 一起改；
 * 初始值键、`reads` / `writable`、ref 的源 / 投影 / 筛选字段走同一张映射表。
 * `readsUpstream` 存的是节点 id，不是状态 code，不参与映射。时间 `0` 固定第一位。
 * 字典只有**模板字段** `<D>.1..n` 互相换序：键元素 `<D>.0` 钉在第一位（不能拖、也不能把字段插到它前面）。
 *
 * 右栏提示词只换 `prompts` 数组顺序：`opening` 钉在第一位、`pre-inject` 钉在第二位
 * （两块都不能当拖源，别的块也插不到它们前面；「落到开场后面」= 落到两块之后），id 与正文一字不动。
 *
 * 两个函数都返回新卡、不改入参；被拒 ⇒ 中文 `E_VALIDATION`，一个字节都不写。
 */
import { t } from '../i18n'
import { AppError } from './errors'
import {
  childrenOf,
  elementAt,
  isDictionaryKeyElement,
  isRecord,
  parentOfCode,
  subtreeCodes,
} from './state-codes'
import { cloneValue, remapArrayValue } from './state-array'
import { OPENING_PROMPT_ID, PRE_INJECT_PROMPT_ID } from './schema'
import type { ArrayValue, Card, InitialTable, StateElement, TreeValue } from './types'

/** `before` = 插到目标前面，`after` = 插到目标后面 */
export type Placement = 'before' | 'after'

/** 排序被拒（中文 `E_VALIDATION`；草稿一个字都不动） */
function invalid(message: string): AppError {
  return new AppError('E_VALIDATION', { message, nextStep: t('next.editor') })
}

/** code 的数字段比较：`2` < `2.1` < `2.1.1` < `2.2` */
function compareCodes(left: string, right: string): number {
  const a = left.split('.').map(Number)
  const b = right.split('.').map(Number)
  for (let at = 0; at < Math.min(a.length, b.length); at += 1) {
    if (a[at] !== b[at]) return a[at] - b[at]
  }
  return a.length - b.length
}

/** 把 `source` 从兄弟里拿出来，插到 `target` 的前 / 后（返回新数组） */
function orderedSiblings(
  siblings: StateElement[],
  sourceCode: string,
  targetCode: string,
  placement: Placement,
): StateElement[] {
  const moved = siblings.find((item) => item.code === sourceCode) as StateElement
  const rest = siblings.filter((item) => item.code !== sourceCode)
  const at = rest.findIndex((item) => item.code === targetCode)
  const insertAt = placement === 'before' ? at : at + 1
  return [...rest.slice(0, insertAt), moved, ...rest.slice(insertAt)]
}

/**
 * 左栏换序（只要新卡）：`reorderStateWithMapping` 的薄壳，换序规则全在那边。
 */
export function reorderState(card: Card, sourceCode: string, targetCode: string, placement: Placement): Card {
  return reorderStateWithMapping(card, sourceCode, targetCode, placement).card
}

/**
 * 左栏：把 `sourceCode` 拖到同父兄弟 `targetCode` 的前 / 后，并返回**旧 code → 新 code** 的映射。
 *
 * 只许同父同级；时间 `0` 不能动、也不能被别的行插到前面；目标不能在自己的子树里。
 * 字典里键元素 `<D>.0` 不动、模板字段 `<D>.1..n` 重编号（落到键元素后面 = 插到模板字段最前）。
 * 换序后同层兄弟重编号 `1..n`（根层是 `1..n`、时间仍是 `0`），整棵子树的 code 一起改；
 * 初始值表（含数组 item 的字段键）、链的 `reads` / `writable`、ref 的三个 code 格跟着映射。
 * 映射覆盖**全部**状态元素（未动的 code 是恒等项，被重编号的含整棵子树与 `<code>.0`），
 * UI 直接查它，不再自己推顺序。
 */
export function reorderStateWithMapping(
  card: Card,
  sourceCode: string,
  targetCode: string,
  placement: Placement,
): { card: Card; mapping: Map<string, string> } {
  if (sourceCode === targetCode) throw invalid(t('error.reorderSelf', { code: sourceCode }))
  const source = elementAt(card.state, sourceCode)
  elementAt(card.state, targetCode)
  if (source.type === 'time') throw invalid(t('error.reorderPinned'))
  if (targetCode.startsWith(`${sourceCode}.`)) {
    throw invalid(t('error.reorderLevel', { source: sourceCode, target: targetCode }))
  }
  const parent = parentOfCode(sourceCode)
  if (parentOfCode(targetCode) !== parent) {
    throw invalid(t('error.reorderLevel', { source: sourceCode, target: targetCode }))
  }
  // 字典：键元素 `<D>.0` 是键 schema 的固定位（模板字段从 `.1` 起），只有模板字段 `<D>.1..n` 互相换序
  const parentElement = parent === undefined ? undefined : card.state.find((item) => item.code === parent)
  if (parentElement?.type === 'dictionary') {
    if (isDictionaryKeyElement(card.state, source)) {
      throw invalid(t('error.reorderDictionaryKey', { code: sourceCode }))
    }
    // 插到键元素前面 = 模板字段跑到第一位：键元素必须打头
    if (targetCode === `${parentElement.code}.0` && placement === 'before') {
      throw invalid(t('error.reorderDictionaryKey', { code: targetCode }))
    }
  }
  // 时间 0 占根层第一位：其它根可以落在它后面，不能落到它前面
  if (targetCode === '0' && placement === 'before') throw invalid(t('error.reorderPinned'))

  // 旧 code → 新 code：整棵兄弟子树（元素 + 隐式 `.0` 值路径）
  const mapping = new Map<string, string>()
  /** 一棵兄弟子树的整段 code 映射到新前缀（含每个元素的 `.0` 值路径） */
  const mapSubtree = (oldCode: string, newCode: string): void => {
    for (const at of subtreeCodes(card.state, oldCode)) {
      const renamed = newCode + at.slice(oldCode.length)
      mapping.set(at, renamed)
      mapping.set(`${at}.0`, `${renamed}.0`)
    }
  }

  if (parent === undefined) {
    const roots = card.state
      .filter((item) => parentOfCode(item.code) === undefined)
      .sort((left, right) => compareCodes(left.code, right.code))
    const others = roots.filter((item) => item.code !== '0')
    const ordered =
      targetCode === '0'
        ? [source, ...others.filter((item) => item.code !== sourceCode)]
        : orderedSiblings(others, sourceCode, targetCode, placement)
    mapping.set('0', '0')
    ordered.forEach((item, index) => mapSubtree(item.code, String(index + 1)))
  } else if (parentElement?.type === 'dictionary') {
    // 键元素不参加重编号（`<D>.0` 恒等）：模板字段按新顺序拿 `<D>.1..n`；
    // 落到键元素后面（`after`）就是「插到模板字段最前面」
    const fields = childrenOf(card.state, parentElement.code).filter(
      (item) => !isDictionaryKeyElement(card.state, item),
    )
    const ordered =
      targetCode === `${parentElement.code}.0`
        ? [source, ...fields.filter((item) => item.code !== sourceCode)]
        : orderedSiblings(fields, sourceCode, targetCode, placement)
    mapping.set(`${parentElement.code}.0`, `${parentElement.code}.0`)
    ordered.forEach((item, index) => mapSubtree(item.code, `${parentElement.code}.${index + 1}`))
  } else {
    const ordered = orderedSiblings(childrenOf(card.state, parent), sourceCode, targetCode, placement)
    ordered.forEach((item, index) => mapSubtree(item.code, `${parent}.${index + 1}`))
  }

  // 未动的 code 也留一条恒等项：UI 的选择迁移只查这张表，不再自己推顺序
  for (const item of card.state) {
    if (!mapping.has(item.code)) mapping.set(item.code, item.code)
    if (!mapping.has(`${item.code}.0`)) mapping.set(`${item.code}.0`, `${item.code}.0`)
  }

  // 每个根元素的初始值表按同一张映射表重建（数组 item 里的字段键也一起改）
  const tables = new Map<string, InitialTable>()
  for (const root of card.state) {
    if (root.code.includes('.') || root.type === 'time' || !isRecord(root.initial)) continue
    const table: InitialTable = {}
    for (const [path, value] of Object.entries(root.initial)) {
      const owner = card.state.find((item) => item.code === path)
      table[mapping.get(path) ?? path] =
        owner?.type === 'array' || owner?.type === 'dictionary'
          ? (remapArrayValue(card.state, path, value as ArrayValue, mapping, new Set()) as TreeValue)
          : (cloneValue(value) as TreeValue)
    }
    tables.set(mapping.get(root.code) ?? root.code, table)
  }

  const state = card.state
    .map((item) => {
      const code = mapping.get(item.code) ?? item.code
      const next: StateElement =
        item.type === 'ref'
          ? {
              ...item,
              code,
              ...(item.refSource === undefined
                ? {}
                : { refSource: mapping.get(item.refSource) ?? item.refSource }),
              ...(item.refFields === undefined
                ? {}
                : { refFields: item.refFields.map((field) => mapping.get(field) ?? field) }),
              ...(item.refFilter === undefined
                ? {}
                : {
                    refFilter: {
                      ...item.refFilter,
                      field: mapping.get(item.refFilter.field) ?? item.refFilter.field,
                    },
                  }),
            }
          : { ...item, code }
      const table = tables.get(code)
      return table === undefined ? next : { ...next, initial: table }
    })
    .sort((left, right) => compareCodes(left.code, right.code))

  const chain = card.chain.map((node) => ({
    ...node,
    reads: node.reads.map((ref) => mapping.get(ref) ?? ref),
    writable: node.writable.map((ref) => mapping.get(ref) ?? ref),
  }))
  const imageNode =
    card.imageNode === undefined
      ? undefined
      : {
          ...card.imageNode,
          reads: card.imageNode.reads.map((ref) => mapping.get(ref) ?? ref),
        }
  return {
    card: { ...card, state, chain, ...(imageNode === undefined ? {} : { imageNode }) },
    mapping,
  }
}

/**
 * 右栏：把 `sourceId` 这块提示词拖到 `targetId` 的前 / 后。
 * `opening` / `pre-inject` 这两块位置固定（不能拖、也不能被别的块插到前面）；id 与正文一字不动。
 * **落到开场后面 = 落到两块固定块之后**（不是开场与 `pre-inject` 中间）：`pre-inject` 钉在开场后面，
 * 它前面没有普通块的位子。
 */
export function reorderPrompt(card: Card, sourceId: string, targetId: string, placement: Placement): Card {
  if (sourceId === targetId) throw invalid(t('error.reorderSelf', { code: sourceId }))
  const source = card.prompts.find((prompt) => prompt.id === sourceId)
  const target = card.prompts.find((prompt) => prompt.id === targetId)
  if (source === undefined || target === undefined) {
    throw invalid(t('error.reorderMissing', { code: source === undefined ? sourceId : targetId }))
  }
  if (sourceId === OPENING_PROMPT_ID) throw invalid(t('error.reorderOpening'))
  if (sourceId === PRE_INJECT_PROMPT_ID) throw invalid(t('error.reorderPreInject'))
  if (targetId === OPENING_PROMPT_ID && placement === 'before') throw invalid(t('error.reorderOpening'))
  if (targetId === PRE_INJECT_PROMPT_ID && placement === 'before') {
    throw invalid(t('error.reorderPreInject'))
  }

  const rest = card.prompts.filter((prompt) => prompt.id !== sourceId)
  const targetAt = rest.findIndex((prompt) => prompt.id === targetId)
  /** 两块固定块里靠后那一块的下标（正常卡 = `pre-inject` 的位置）：落到开场后面时排在它之后 */
  const pinnedAt = Math.max(
    rest.findIndex((prompt) => prompt.id === OPENING_PROMPT_ID),
    rest.findIndex((prompt) => prompt.id === PRE_INJECT_PROMPT_ID),
  )
  const insertAt =
    targetId === OPENING_PROMPT_ID && placement === 'after'
      ? pinnedAt + 1
      : targetAt + (placement === 'before' ? 0 : 1)
  const prompts = [...rest.slice(0, insertAt), source, ...rest.slice(insertAt)]
  return { ...card, prompts }
}

/** 试跑一次换序：核心拒绝（`E_VALIDATION`）⇒ false；别的错误照原样冒出去（不吞） */
function canReorder(run: () => void): boolean {
  try {
    run()
    return true
  } catch (cause) {
    if (cause instanceof AppError && cause.code === 'E_VALIDATION') return false
    throw cause
  }
}

/** 这次状态拖拽合法吗（UI 的 dragover / dropEffect 用）：规则与 `reorderState` 同一份 */
export function canReorderState(
  card: Card,
  sourceCode: string,
  targetCode: string,
  placement: Placement,
): boolean {
  return canReorder(() => reorderState(card, sourceCode, targetCode, placement))
}

/** 这次提示词拖拽合法吗（UI 的 dragover / dropEffect 用）：规则与 `reorderPrompt` 同一份 */
export function canReorderPrompt(
  card: Card,
  sourceId: string,
  targetId: string,
  placement: Placement,
): boolean {
  return canReorder(() => reorderPrompt(card, sourceId, targetId, placement))
}
