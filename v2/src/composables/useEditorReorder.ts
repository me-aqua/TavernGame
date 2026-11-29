/**
 * 编辑器拖拽换序（阶段 4 补充契约）：左栏同父兄弟 / 右栏提示词都走 `core/reorder` 的纯函数。
 *
 * 被拒（跨父 / 跨根 / 置顶 / 自己拖自己 / 开场相关）⇒ **零写入**：不碰草稿、不弹错、也不动选择。
 * 换序成功后同层重编号、被拖子树整段改名 —— 选中的 code 若落在被重编号的那组兄弟里（或住在某个
 * 兄弟的子树里），跟着映射到新 code；别的选择不动。
 *
 * 这里只接四个回调（当前卡 / 改草稿 / 当前选中 / 改选中）：撤销栈仍由页面的 `updateCard` 管。
 */
import { AppError } from '../core/errors'
import { reorderPrompt, reorderState } from '../core/reorder'
import { childrenOf, parentOfCode } from '../core/statetree'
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
}

/** 编辑器的拖拽换序：返回左栏状态树 / 右栏提示词两个 `@reorder` 处理器 */
export function useEditorReorder(options: EditorReorderOptions): {
  reorderStateRow: (source: string, target: string, placement: 'before' | 'after') => void
  reorderPromptBlock: (source: string, target: string, placement: 'before' | 'after') => void
} {
  /**
   * 换序后把选中的 code 映射到新 code：只动被重编号的那组兄弟 ——
   * 选中的若正好是其中一个（或住在它的子树里，`<old>.…`），整段前缀一起换；别的选择不动。
   */
  function remappedSelection(
    current: Card,
    source: string,
    target: string,
    placement: 'before' | 'after',
  ): string | null {
    const code = options.selected()
    if (code === null) return null
    const parent = parentOfCode(source)
    const siblings =
      parent === undefined
        ? current.state.map((item) => item.code).filter((item) => !item.includes('.'))
        : childrenOf(current.state, parent).map((item) => item.code)
    const rest = siblings.filter((item) => item !== source)
    const at = rest.indexOf(target)
    if (at < 0) return null
    const cut = placement === 'before' ? at : at + 1
    const order = [...rest.slice(0, cut), source, ...rest.slice(cut)]
    for (let index = 0; index < order.length; index += 1) {
      const old = order[index]
      // 根：`0 时间` 固定占 0，其余根按位置 1..n（不是 index + 1）；子行：按位置 1..n
      const fresh = parent === undefined ? String(index) : `${parent}.${index + 1}`
      if (code === old) return fresh
      if (code.startsWith(`${old}.`)) return `${fresh}${code.slice(old.length)}`
    }
    return null
  }

  /**
   * 左栏拖拽换序：只在**同一父**的兄弟之间换（跨父 / 跨根 / 置顶 / 自己拖自己都由 core 拒）。
   * 成功 ⇒ 换草稿并（必要时）把选中行带到新 code；被拒 ⇒ **零写入**（不弹错、不改选择）。
   */
  function reorderStateRow(source: string, target: string, placement: 'before' | 'after'): void {
    const current = options.current()
    if (!current) return
    let next: Card
    try {
      next = reorderState(current, source, target, placement)
    } catch (cause) {
      if (cause instanceof AppError && cause.code === 'E_VALIDATION') return
      throw cause
    }
    const moved = remappedSelection(current, source, target, placement)
    options.update(next)
    if (moved !== null) options.select(moved)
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

  return { reorderStateRow, reorderPromptBlock }
}
