/**
 * 编辑器的「选中哪一个」：链节点 / 独立生图节点 / 状态元素 / 公共提示词 / 显示面板共用五个选择位，
 * 同一时刻只亮一个。独立生图节点不在 `chain` 里，单独一个选择位（`selectedImage`）。
 *
 * 生图节点的草稿改动（`patchImage`）与只读状态树的眼睛（`toggleStateRead` / `stateNode`）也住在这里：
 * 选中它时左栏只画读眼睛（合成节点 `type: 'output'` 不画写眼睛），读眼睛写 `imageNode.reads`；
 * 右栏公共提示词的眼睛 / 注入开关（`togglePromptRead`）也写这一格。
 * 旧卡没有 `imageNode`：作者点开生图节点时才在草稿里补默认配置，保存才落盘。
 */
import { computed, ref } from 'vue'
import { IMAGE_NODE_ID } from '../core/image'
import type { Card, CardImageNode, ChainNode } from '../core/types'
import { t } from '../i18n'

export interface EditorSelectionOptions {
  current: () => Card | null
  update: (mutate: (current: Card) => Card) => void
  /** 改链节点的 reads / writable / readsUpstream（生图节点只借读这一条路） */
  toggleRef: (field: 'reads' | 'writable' | 'readsUpstream', ref: string, tri?: 'all' | 'none') => void
}

/** 一张旧卡没有 imageNode 时的默认配置（只在草稿里，保存才写盘） */
function defaultImageNode(): CardImageNode {
  return { reads: [], historyTurns: 0, retryCount: 0, prompt: '' }
}

/** 编辑器的五个选择位与生图节点的草稿编辑（页面只接线） */
export function useEditorSelection(options: EditorSelectionOptions) {
  const selectedNodeId = ref<string | null>(null)
  /** 选中的是不是独立「生图节点」（它不在 chain 里，单独一个选择位） */
  const selectedImage = ref(false)
  const selectedCode = ref<string | null>(null)
  const selectedPromptId = ref<string | null>(null)
  const selectedPanelId = ref<string | null>(null)

  const selectedNode = computed(
    () => options.current()?.chain.find((node) => node.id === selectedNodeId.value) ?? null,
  )
  const selectedImageNode = computed(() => options.current()?.imageNode ?? null)
  const selectedElement = computed(
    () => options.current()?.state.find((element) => element.code === selectedCode.value) ?? null,
  )
  const selectedPrompt = computed(
    () => options.current()?.prompts.find((prompt) => prompt.id === selectedPromptId.value) ?? null,
  )

  /** 清掉五个选择位（选中面板 / 换到另一类对象前都用它） */
  function clearOthers(): void {
    selectedNodeId.value = null
    selectedImage.value = false
    selectedCode.value = null
    selectedPromptId.value = null
    selectedPanelId.value = null
  }

  /** 选中一个链节点 */
  function selectNode(nodeId: string): void {
    clearOthers()
    selectedNodeId.value = nodeId
  }

  /** 选中一个状态元素 */
  function selectElement(code: string): void {
    clearOthers()
    selectedCode.value = code
  }

  /** 选中一块公共提示词 */
  function selectPrompt(id: string): void {
    clearOthers()
    selectedPromptId.value = id
  }

  /** 选中独立生图节点：旧卡在草稿里补默认配置（不打开就不补、保存才写盘） */
  function selectImageNode(): void {
    const current = options.current()
    if (!current) return
    if (current.imageNode === undefined) {
      options.update((card) => ({ ...card, imageNode: defaultImageNode() }))
    }
    clearOthers()
    selectedImage.value = true
  }

  /** 生图节点草稿改动：只动这一格，`chain` 一个字节不动 */
  function patchImage(patch: Partial<CardImageNode>): void {
    options.update((current) => ({
      ...current,
      imageNode: { ...(current.imageNode ?? defaultImageNode()), ...patch },
    }))
  }

  /** 生图节点的只读状态树：写进 `imageNode.reads`（它不写状态，没有 writable） */
  function toggleImageRead(code: string): void {
    options.update((current) => {
      const image = current.imageNode ?? defaultImageNode()
      const reads = image.reads.includes(code)
        ? image.reads.filter((item) => item !== code)
        : [...image.reads, code]
      return { ...current, imageNode: { ...image, reads } }
    })
  }

  /** 左栏读眼睛：选中生图节点时改 `imageNode.reads`，否则照旧改链节点 */
  function toggleStateRead(code: string, tri: 'all' | 'none'): void {
    if (selectedImage.value) toggleImageRead(code)
    else options.toggleRef('reads', code, tri)
  }

  /** 右栏公共提示词的眼睛 / 注入开关：选中生图节点时改 `imageNode.reads`，否则照旧改链节点 */
  function togglePromptRead(id: string): void {
    if (selectedImage.value) toggleImageRead(id)
    else options.toggleRef('reads', id)
  }

  /**
   * 左栏眼睛读的节点：选中生图节点时给它一个**只读**的合成节点（`output` 不画写眼睛），
   * `reads` 读 `imageNode.reads`；其余时候照旧是所选链节点。
   */
  const stateNode = computed<ChainNode | null>(() => {
    if (!selectedImage.value) return selectedNode.value
    return {
      id: IMAGE_NODE_ID,
      type: 'output',
      name: t('editor.imageNodeTitle'),
      reads: options.current()?.imageNode?.reads ?? [],
      writable: [],
      readsUpstream: [],
      historyTurns: 0,
      prompt: '',
    }
  })

  return {
    selectedNodeId,
    selectedImage,
    selectedCode,
    selectedPromptId,
    selectedPanelId,
    selectedNode,
    selectedImageNode,
    selectedElement,
    selectedPrompt,
    clearOthers,
    selectNode,
    selectElement,
    selectPrompt,
    selectImageNode,
    patchImage,
    toggleStateRead,
    togglePromptRead,
    stateNode,
  }
}
