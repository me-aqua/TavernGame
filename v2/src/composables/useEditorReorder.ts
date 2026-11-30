/**
 * 编辑器拖拽换序（阶段 4 补充契约）：左栏同父兄弟 / 右栏提示词都走 `core/reorder` 的纯函数。
 *
 * 被拒（跨父 / 跨根 / 置顶 / 自己拖自己 / 开场相关）⇒ **零写入**：不碰草稿、不弹错、也不动选择。
 * 左栏换序的「旧 code → 新 code」全由 `reorderStateWithMapping` 给出（含整棵子树与 `<code>.0`），
 * 这里**不再自己推兄弟顺序**：选中的 code 直接查映射（查不到就保持原值）。
 *
 * 这里只接四个回调（当前卡 / 改草稿 / 当前选中 / 改选中）：撤销栈仍由页面的 `updateCard` 管。
 */
import { AppError } from '../core/errors'
import { canReorderPrompt, canReorderState, reorderPrompt, reorderStateWithMapping } from '../core/reorder'
import type { Card } from '../core/types'

export interface EditorReorderOptions {
  /** 正在编辑的卡草稿（没有 ⇒ 什么都不做） */
  current: () => Card | null
  /** 换草稿：页面的 `updateCard`（压撤销快照 + 标脏） */
  update: (next: Card) => void
  /** 当前选中的状态元素 code */
  selected: () => string | null
  /** 把选中挪到新 code */
  select: (code: string) => void
  /** 状态换序后的重挂（面板表要跟着同一张映射表走）；没给就只换状态树 */
  remap?: (next: Card, mapping: Map<string, string>) => Card
}

/** 编辑器的拖拽换序：返回左栏状态树 / 右栏提示词两个 `@reorder` 处理器与各自的「能不能落」判据 */
export function useEditorReorder(options: EditorReorderOptions): {
  reorderStateRow: (source: string, target: string, placement: 'before' | 'after') => void
  reorderPromptBlock: (source: string, target: string, placement: 'before' | 'after') => void
  canReorderStateRow: (source: string, target: string, placement: 'before' | 'after') => boolean
  canReorderPromptBlock: (source: string, target: string, placement: 'before' | 'after') => boolean
} {
  /**
   * 左栏拖拽换序：只在**同一父**的兄弟之间换（跨父 / 跨根 / 置顶 / 自己拖自己都由 core 拒）。
   * 成功 ⇒ 换草稿，选中的 code 按 core 给的映射落到新 code；被拒 ⇒ **零写入**（不弹错、不改选择）。
   */
  function reorderStateRow(source: string, target: string, placement: 'before' | 'after'): void {
    const current = options.current()
    if (!current) return
    let result: { card: Card; mapping: Map<string, string> }
    try {
      result = reorderStateWithMapping(current, source, target, placement)
    } catch (cause) {
      if (cause instanceof AppError && cause.code === 'E_VALIDATION') return
      throw cause
    }
    const selected = options.selected()
    options.update(options.remap === undefined ? result.card : options.remap(result.card, result.mapping))
    if (selected !== null) options.select(result.mapping.get(selected) ?? selected)
  }

  /** 右栏提示词拖拽换序：id 不变、`开场` 固定第一（core 拒掉开场当拖源 / 插到它前面） */
  function reorderPromptBlock(source: string, target: string, placement: 'before' | 'after'): void {
    const current = options.current()
    if (!current) return
    let next: Card
    try {
      next = reorderPrompt(current, source, target, placement)
    } catch (cause) {
      if (cause instanceof AppError && cause.code === 'E_VALIDATION') return
      throw cause
    }
    options.update(next)
  }

  /** 这次左栏拖拽合法吗（`dragover` 的 dropEffect 用）：与 `reorderStateRow` 同一份 core 规则，只算不写 */
  function canReorderStateRow(source: string, target: string, placement: 'before' | 'after'): boolean {
    const current = options.current()
    return current !== null && canReorderState(current, source, target, placement)
  }

  /** 这次右栏拖拽合法吗（`dragover` 的 dropEffect 用）：只算不写 */
  function canReorderPromptBlock(source: string, target: string, placement: 'before' | 'after'): boolean {
    const current = options.current()
    return current !== null && canReorderPrompt(current, source, target, placement)
  }

  return { reorderStateRow, reorderPromptBlock, canReorderStateRow, canReorderPromptBlock }
}
