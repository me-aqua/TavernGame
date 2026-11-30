/**
 * 工作流节点的增删与换序接线（阶段 6 契约 §3 / §4）：规则住 `core/chain-edit`，这里只接三件事 ——
 * 换草稿、挪选中、把「换序清掉了几条失效上游」告诉用户。
 *
 * 撤销栈仍由页面的 `updateCard` 管；被拒（core 抛中文 `AppError`）交回 `fail` 由页面显示，
 * 不吞错、不静默回退。
 */
import { ref } from 'vue'
import type { Ref } from 'vue'
import { addNormalNode, canReorderChainNode, removeChainNode, reorderChainNode } from '../core/chain-edit'
import type { Placement } from '../core/reorder'
import type { Card, ChainNode } from '../core/types'
import { t } from '../i18n'
import { useFlashMessage } from './useFlashMessage'

export interface EditorChainOptions {
  /** 正在编辑的卡草稿（没有 ⇒ 什么都不做） */
  current: () => Card | null
  /** 换草稿：页面的 `updateCard`（压撤销快照 + 标脏） */
  update: (next: Card) => void
  /** 当前选中的节点 id */
  selected: () => string | null
  /** 把选中挪到某个节点 */
  select: (id: string) => void
  /** 动作被 core 拒了：交回页面显示（不吞错） */
  fail: (cause: unknown) => void
}

/**
 * 删掉当前选中节点后该选谁（§3.2）：往前找最近的 time / normal；没有就时间节点；
 * 再没有就输出节点。链上一定有时间和输出（硬约束），所以最后两档兜得住。
 */
function fallbackSelectionOf(chain: ChainNode[], nodeId: string): string | null {
  const at = chain.findIndex((node) => node.id === nodeId)
  for (let index = at - 1; index >= 0; index -= 1) {
    if (chain[index].type !== 'output') return chain[index].id
  }
  const time = chain.find((node) => node.type === 'time')
  if (time !== undefined) return time.id
  return chain.find((node) => node.type === 'output')?.id ?? null
}

/** 编辑器的节点增删 / 换序处理器，外加「换序清了几条失效上游」那条非阻塞提示 */
export function useEditorChain(options: EditorChainOptions): {
  addNode: () => void
  removeNode: (id: string) => void
  reorderNode: (source: string, target: string, placement: Placement) => void
  canReorderNode: (source: string, target: string, placement: Placement) => boolean
  cleanedVisible: Ref<boolean>
  cleanedText: Ref<string>
} {
  const { visible: cleanedVisible, flash: flashCleaned } = useFlashMessage()
  const cleanedText = ref('')

  /** 新增普通节点：core 产出新卡与新节点，插在输出前面并当场选中它 */
  function addNode(): void {
    const current = options.current()
    if (!current) return
    const { card, node } = addNormalNode(current)
    options.update(card)
    options.select(node.id)
  }

  /** 真删（已确认过）：core 清 `readsUpstream`，选中按 `fallbackSelectionOf` 回退 */
  function removeNode(id: string): void {
    const current = options.current()
    if (!current) return
    const fallback = fallbackSelectionOf(current.chain, id)
    try {
      options.update(removeChainNode(current, id))
    } catch (cause) {
      options.fail(cause)
      return
    }
    if (options.selected() === id && fallback !== null) options.select(fallback)
  }

  /** 换序：只改数组顺序；core 顺手清掉失效的 `readsUpstream` 并把条数报回来 */
  function reorderNode(source: string, target: string, placement: Placement): void {
    const current = options.current()
    if (!current) return
    let result: { card: Card; removedUpstream: number }
    try {
      result = reorderChainNode(current, source, target, placement)
    } catch (cause) {
      options.fail(cause)
      return
    }
    // 落点就是它原来的位置（例如「拖到前一个兄弟的后面」）：零写入 —— 不压撤销栈、不标脏
    const before = current.chain.map((node) => node.id).join('\n')
    const after = result.card.chain.map((node) => node.id).join('\n')
    if (before === after) return
    options.update(result.card)
    if (result.removedUpstream > 0) {
      cleanedText.value = t('editor.chainCleaned', { count: result.removedUpstream })
      flashCleaned()
    }
  }

  /** 这次拖拽合法吗（`dragover` 的 dropEffect 用）：与 `reorderNode` 同一份 core 规则，只算不写 */
  function canReorderNode(source: string, target: string, placement: Placement): boolean {
    const current = options.current()
    return current !== null && canReorderChainNode(current, source, target, placement)
  }

  return { addNode, removeNode, reorderNode, canReorderNode, cleanedVisible, cleanedText }
}
