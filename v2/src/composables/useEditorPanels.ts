/**
 * 编辑器的显示面板接线（阶段 7 契约 §2.4 / §2.5 / §4）：规则住 `core/panels`，
 * 这里只接三件事 —— 换草稿、挪选中、把状态 code 变化后的面板表一起重挂。
 *
 * 撤销栈仍由页面的 `updateCard` 管：每次动作只调一次 `update`，所以一次 `Ctrl+Z` 状态与面板一起回。
 * 被 core 拒的中文 `E_VALIDATION`（表满 / 跨表换序）在这里静默忽略 —— 拖拽侧本来就不画落点。
 */
import { computed } from 'vue'
import type { Ref } from 'vue'
import { AppError } from '../core/errors'
import {
  addPanel,
  movePanel,
  panelFilterFits,
  panelStateOf,
  panelTablesOf,
  remapPanels,
  removePanel,
  reorderPanel,
  togglePanelItem,
} from '../core/panels'
import type { PanelTri } from '../core/panels'
import type { Card, DisplayPanel, PanelList, PanelTables } from '../core/types'

export interface EditorPanelsOptions {
  /** 正在编辑的卡草稿（没有 ⇒ 什么都不做） */
  current: () => Card | null
  /** 换草稿：页面的 `updateCard`（压撤销快照 + 标脏） */
  update: (next: Card) => void
  /** 当前选中的面板 id（页面持有，选中节点 / 元素 / 提示词时清空） */
  selected: Ref<string | null>
  /** 选中一块面板：清空工作流节点 / 元素 / 提示词的选择 */
  clearOthers: () => void
  /** 非预期错误交回页面显示（不吞） */
  fail: (cause: unknown) => void
  /**
   * 存档模式才有：块行顺序属于**这一份存档**（`panelOrder`），不属于卡草稿。
   * 给了 ⇒ 预览的生效顺序与拖完写回都走它；不给（卡编辑器）⇒ 用卡上的 `blockOrder`、写进卡草稿。
   */
  saveOrder?: {
    read: () => Record<string, string[]> | undefined
    /** 换整份 `panelOrder`（页面负责换成新存档 + 标脏） */
    update: (panelOrder: Record<string, string[]>) => void
  }
}

/** 编辑器的面板表、选中项与全部面板动作 */
export function useEditorPanels(options: EditorPanelsOptions): {
  tables: Ref<PanelTables>
  selectedPanel: Ref<DisplayPanel | null>
  selectedPanelId: Ref<string | null>
  selectPanel: (id: string) => void
  addPanelOf: (list: PanelList) => void
  removePanelOf: (id: string) => void
  reorderPanelOf: (source: string, target: string, placement: 'before' | 'after') => void
  movePanelOf: (id: string, to: PanelList, index: number) => void
  canReorderPanel: (source: string, target: string, placement: 'before' | 'after') => boolean
  canMovePanel: (id: string, to: PanelList) => boolean
  toggleInclude: (code: string) => void
  panelTriOf: (code: string) => PanelTri
  patchPanelOf: (patch: Partial<DisplayPanel>) => void
  remapForState: (next: Card, mapping: Map<string, string | undefined>) => Card
  panelBlockOrderOf: (panel: DisplayPanel) => string[] | undefined
  reorderPanelBlocks: (order: string[]) => void
} {
  const selectedPanelId = options.selected

  /** 两张表（每次从草稿现读；面板对象本身是拷贝） */
  const tables = computed<PanelTables>(() => {
    const current = options.current()
    return current === null ? { left: [], right: [] } : panelTablesOf(current)
  })

  /** 当前选中的面板（草稿里找不到 ⇒ null） */
  const selectedPanel = computed<DisplayPanel | null>(() => {
    const id = selectedPanelId.value
    if (id === null) return null
    return [...tables.value.left, ...tables.value.right].find((panel) => panel.id === id) ?? null
  })

  /** 选中一块面板：清掉另外三种选中（中栏换成 PanelForm、左栏进面板勾选模式） */
  function selectPanel(id: string): void {
    options.clearOthers()
    selectedPanelId.value = id
  }

  /** 试跑一次动作：被 core 拒（`E_VALIDATION`）⇒ false；别的错误照原样交回页面 */
  function attempt(run: () => void): boolean {
    try {
      run()
      return true
    } catch (cause) {
      if (cause instanceof AppError && cause.code === 'E_VALIDATION') return false
      options.fail(cause)
      return false
    }
  }

  /** 该表末尾新增一块：插到末尾、自动选中；满 5 块 ⇒ 什么都不做 */
  function addPanelOf(list: PanelList): void {
    const current = options.current()
    if (current === null) return
    let added: { card: Card; panel: DisplayPanel }
    try {
      added = addPanel(current, list)
    } catch (cause) {
      if (cause instanceof AppError && cause.code === 'E_VALIDATION') return
      options.fail(cause)
      return
    }
    options.update(added.card)
    selectPanel(added.panel.id)
  }

  /** 删一块面板：删的正好是选中项 ⇒ 同表前一个，没有就后一个，再没有就清空 */
  function removePanelOf(id: string): void {
    const current = options.current()
    if (current === null) return
    const tables = panelTablesOf(current)
    const list = (['left', 'right'] as const).find((side) => tables[side].some((panel) => panel.id === id))
    if (list === undefined) return
    const index = tables[list].findIndex((panel) => panel.id === id)
    const next = removePanel(current, id)
    if (selectedPanelId.value === id) {
      const fallback = tables[list][index - 1] ?? tables[list][index + 1]
      selectedPanelId.value = fallback?.id ?? null
    }
    options.update(next)
  }

  /** 同一张表内换序（core 判合法性；被拒 ⇒ 零写入） */
  function reorderPanelOf(source: string, target: string, placement: 'before' | 'after'): void {
    const current = options.current()
    if (current === null) return
    let next: Card
    try {
      next = reorderPanel(current, source, target, placement)
    } catch (cause) {
      if (cause instanceof AppError && cause.code === 'E_VALIDATION') return
      options.fail(cause)
      return
    }
    options.update(next)
  }

  /** 跨表拖拽（目标表满 5 块 ⇒ 被 core 拒，源表不动） */
  function movePanelOf(id: string, to: PanelList, index: number): void {
    const current = options.current()
    if (current === null) return
    let next: Card
    try {
      next = movePanel(current, id, to, index)
    } catch (cause) {
      if (cause instanceof AppError && cause.code === 'E_VALIDATION') return
      options.fail(cause)
      return
    }
    options.update(next)
  }

  /** 这次同表拖拽合不合法（与 `reorderPanelOf` 同一份 core 规则，只算不写） */
  function canReorderPanel(source: string, target: string, placement: 'before' | 'after'): boolean {
    const current = options.current()
    if (current === null) return false
    return attempt(() => {
      reorderPanel(current, source, target, placement)
    })
  }

  /** 这次跨表落点合不合法（目标表满 ⇒ false；只算不写） */
  function canMovePanel(id: string, to: PanelList): boolean {
    const current = options.current()
    if (current === null) return false
    return attempt(() => {
      movePanel(current, id, to, 0)
    })
  }

  /** 左栏三态勾选：只改所选面板的 `items`（一次 updateCard） */
  function toggleInclude(code: string): void {
    const current = options.current()
    const panel = selectedPanel.value
    if (current === null || panel === null) return
    try {
      options.update(togglePanelItem(current, panel.id, code))
    } catch (cause) {
      options.fail(cause)
    }
  }

  /** 某个元素在所选面板里的三态（没有选中面板时不渲染勾选按钮） */
  function panelTriOf(code: string): PanelTri {
    const current = options.current()
    const panel = selectedPanel.value
    if (current === null || panel === null) return 'N'
    return panelStateOf(current, panel, code)
  }

  /** 中栏面板表单改的就是草稿里那块面板（名字 / 显示元素名 / 筛选） */
  function patchPanelOf(patch: Partial<DisplayPanel>): void {
    const current = options.current()
    const panel = selectedPanel.value
    if (current === null || panel === null) return
    const tables = panelTablesOf(current)
    /** 只换选中那一块，另一张表一个字不动；`filter: undefined` = 清空筛选（整格不留） */
    const apply = (item: DisplayPanel): DisplayPanel => {
      if (item.id !== panel.id) return item
      const next: DisplayPanel = { ...item, ...patch }
      if (next.filter === undefined) delete next.filter
      return next
    }
    options.update({ ...current, panels: { left: tables.left.map(apply), right: tables.right.map(apply) } })
  }

  /**
   * 状态 code 变化的同一个 `updateCard` 里重挂两张面板表（§2.5）：映射不到就清掉该项，
   * 面板本身保留。调用方把状态变更算完的新卡交进来，这里只补 `panels`。
   * 重挂之后每块筛选再按**新卡**复检一次（类型 / 来源 / 字段 / 目标都可能已不成立）——
   * 不成立就同一次更新里摘掉 `filter`，否则作者改一次类型就会留下一张存不下去的卡。
   * 旧卡（没有 `panels`）保持没有 —— 面板不是迁移，别因为改一次状态就多出这一格。
   */
  function remapForState(next: Card, mapping: Map<string, string | undefined>): Card {
    if (next.panels === undefined) return next
    const tables = remapPanels(panelTablesOf(next), mapping)
    /** 筛选还在新卡上成立就留着，否则整格摘掉（面板本身不动） */
    const keep = (panel: DisplayPanel): DisplayPanel => {
      if (panel.filter === undefined || panelFilterFits(next, panel)) return panel
      const kept = { ...panel }
      delete kept.filter
      return kept
    }
    return { ...next, panels: { left: tables.left.map(keep), right: tables.right.map(keep) } }
  }

  /** 这块面板**生效的**块行顺序：存档模式优先这一局存档的 `panelOrder`，其余用卡上的 `blockOrder` */
  function panelBlockOrderOf(panel: DisplayPanel): string[] | undefined {
    return options.saveOrder?.read()?.[panel.id] ?? panel.blockOrder
  }

  /** 预览里拖完块行：存档模式写这一份存档的 `panelOrder`，卡模式写卡草稿的 `blockOrder` */
  function reorderPanelBlocks(order: string[]): void {
    const panel = selectedPanel.value
    if (panel === null) return
    const saveOrder = options.saveOrder
    if (saveOrder !== undefined) {
      saveOrder.update({ ...saveOrder.read(), [panel.id]: order })
      return
    }
    patchPanelOf({ blockOrder: order })
  }

  return {
    tables,
    selectedPanel,
    selectedPanelId,
    selectPanel,
    addPanelOf,
    removePanelOf,
    reorderPanelOf,
    movePanelOf,
    canReorderPanel,
    canMovePanel,
    toggleInclude,
    panelTriOf,
    patchPanelOf,
    remapForState,
    panelBlockOrderOf,
    reorderPanelBlocks,
  }
}
