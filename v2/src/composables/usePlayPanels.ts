/**
 * 游戏页左右面板的取数与排版（阶段 7 契约 §5.1 / §5.1.2 / §5.1.3）：面板表 → 渲染模型、
 * 正文宽度（扁平容器宽 / 窄切换）与侧栏高度水填（把目标高度换算成 flex-shrink 系数）。
 *
 * 单独一份的原因：三个 ResizeObserver / 水填 / 模型派生与「故事流、发送、每轮详情」无关，
 * 而 `PlayPage` 已经贴着文件长度闸。这里只读 `save`（卡快照 + 当前树），不写任何状态。
 */
import { computed, reactive, watch } from 'vue'
import type { ComputedRef } from 'vue'
import { panelTablesOf, renderPanelModel } from '../core/panels'
import type { PanelModel } from '../core/panels'
import type { Card, DisplayPanel, PanelList, PanelTables, Tree } from '../core/types'

/** 水填后一块面板的高度都压到这个值仍放不下 ⇒ 侧栏整体滚动（契约 §5.1.2 的建议下界） */
const MIN_READABLE = 80

/** 面板之间的间距（与 `.play-side` 的 gap 同一档） */
const GAP = 4

export interface PlayPanelsOptions {
  /** 这一局卡快照（面板表的来源）；还没读出来 ⇒ `null` */
  card: () => Card | null
  /** 这一局的当前值树（面板内容读它，不是卡初始值） */
  tree: () => Tree | null
  /** 玩家拖出来的块行顺序（`save.panelOrder`；没有 ⇒ 用卡上的 `blockOrder`） */
  panelOrder: () => Record<string, string[]> | undefined
  /** 左右栏宽（拖分隔条改它；面板形态跟着宽度实时切） */
  widths: { left: number; right: number }
}

/** 一栏要显示的块：面板 + 它的渲染模型 */
export interface PlayBlock {
  panel: DisplayPanel
  model: PanelModel
}

/** 游戏页左右栏的显示数据与排版接线 */
export function usePlayPanels(options: PlayPanelsOptions): {
  leftBlocks: ComputedRef<PlayBlock[]>
  rightBlocks: ComputedRef<PlayBlock[]>
  sideScroll: Record<PanelList, boolean>
  panelShrink: Record<string, number>
  panelHeights: Record<string, number>
  registerBlock: (id: string, element: unknown) => void
  registerSide: (side: PanelList, element: unknown) => void
  relayout: () => void
  disconnect: () => void
} {
  /** 卡快照上的两张面板表（缺 `panels` ⇒ 空表，该侧不占列） */
  const panelTables = computed<PanelTables>(() => {
    const card = options.card()
    return card === null ? { left: [], right: [] } : panelTablesOf(card)
  })
  /** 每块面板正文的可用宽度（响应式布局据此实时切宽 / 窄） */
  const panelWidths = reactive<Record<string, number>>({})
  /** 每块面板的收缩系数（水填把「该缩多少」换算成 flex-shrink；容器长高就自动回自然高） */
  const panelShrink = reactive<Record<string, number>>({})
  /** 「每块 80、侧栏整体滚」那一档的固定高度（只有这一档用） */
  const panelHeights = reactive<Record<string, number>>({})
  /** 夹到最矮仍放不下 ⇒ 这一侧整体滚动 */
  const sideScroll = reactive<Record<PanelList, boolean>>({ left: false, right: false })
  const sideElements: Record<PanelList, HTMLElement | null> = { left: null, right: null }
  const blockElements = new Map<string, HTMLElement>()
  /** 正文元素 → 面板 id（ResizeObserver 回调里要按 id 回写宽度） */
  const bodyOwners = new WeakMap<HTMLElement, string>()
  let layoutFrame = 0

  /** 把 ref 回调拿到的值收成元素（组件 ref 取 `$el`，普通元素直接用） */
  function elementOf(value: unknown): HTMLElement | null {
    if (value instanceof HTMLElement) return value
    if (value === null || typeof value !== 'object') return null
    const inner = (value as { $el?: unknown }).$el
    return inner instanceof HTMLElement ? inner : null
  }

  /** 正文变宽 / 变窄 ⇒ 更新读数并重算（拖栏宽时实时切换扁平容器形态） */
  function syncWidth(id: string, body: HTMLElement): boolean {
    const width = body.clientWidth
    if (panelWidths[id] === width) return false
    panelWidths[id] = width
    return true
  }

  /** 一块面板的自然高度：框高 − 正文可视高 + 正文内容高（被 shrink 过也量得准） */
  function naturalHeightOf(block: HTMLElement, body: HTMLElement): number {
    return block.offsetHeight - body.clientHeight + body.scrollHeight
  }

  /** 每一次绘制之后再量（Vue 先把新模型画进 DOM，再谈高度） */
  function scheduleLayout(): void {
    if (layoutFrame !== 0) return
    layoutFrame = requestAnimationFrame(() => {
      layoutFrame = requestAnimationFrame(() => {
        layoutFrame = 0
        relayout()
      })
    })
  }

  /** 这一栏要量哪些面板（缺正文的跳过；面板还没画出来时数组可能短） */
  function measurableBlocks(side: PanelList): { id: string; block: HTMLElement; body: HTMLElement }[] {
    return panelTables.value[side].flatMap((panel) => {
      const block = blockElements.get(panel.id)
      const body = block?.querySelector('[data-panel-body]')
      return block !== undefined && body instanceof HTMLElement ? [{ id: panel.id, block, body }] : []
    })
  }

  /**
   * 水填（契约 §5.1.2）：总和放得下就按自然高；超了就从最高一块开始往下夹 ——
   * 先夹到次高，仍超就把前两块一起压到「总和正好放得下」的高度，以此类推。
   * 压到所有面板等高仍超 ⇒ 每块 80px、侧栏整体滚动。
   */
  function waterFill(naturals: number[], available: number): { heights: number[]; scroll: boolean } {
    const total = naturals.reduce((sum, height) => sum + height, 0)
    if (total <= available) return { heights: naturals, scroll: false }
    const order = naturals
      .map((height, index) => ({ height, index }))
      .sort((left, right) => right.height - left.height)
    for (let count = 1; count <= order.length; count += 1) {
      const kept = order.slice(count).reduce((sum, item) => sum + item.height, 0)
      const each = (available - kept) / count
      const next = order[count]
      if (count < order.length && each < next.height) continue
      const capped = Math.max(0, each)
      if (count === order.length && capped < MIN_READABLE) {
        return { heights: naturals, scroll: true }
      }
      const heights = [...naturals]
      for (const item of order.slice(0, count)) heights[item.index] = capped
      return { heights, scroll: false }
    }
    return { heights: naturals, scroll: true }
  }

  /**
   * 一栏的高度夹取（左右各自独立算）：总和放得下 ⇒ 全部自然高；
   * 超了 ⇒ 水填算出每块目标高度，再换算成 flex-shrink 系数 —— 缩多少由浏览器排版执行，
   * 于是窗口长高时它们自己回到自然高，不需要脚本再把高度改回去。
   */
  function layoutSide(side: PanelList): void {
    const column = sideElements[side]
    const blocks = measurableBlocks(side)
    if (column === null || blocks.length === 0) return
    const available = column.clientHeight - GAP * Math.max(0, blocks.length - 1)
    const naturals = blocks.map((item) => naturalHeightOf(item.block, item.body))
    const filled = waterFill(naturals, available)
    sideScroll[side] = filled.scroll
    if (filled.scroll) {
      for (const item of blocks) {
        panelShrink[item.id] = 0
        panelHeights[item.id] = MIN_READABLE
      }
      return
    }
    const factors = naturals.map((natural, index) => {
      const target = filled.heights[index]
      // 放得下（或高度量不出来）的块不缩：写 0 让浏览器把它们留在自然高
      return natural <= 0 || target >= natural ? 0 : (natural - target) / natural
    })
    if (factors.every((factor) => factor === 0)) {
      // 全部放得下 ⇒ 交回 CSS 默认的 flex-shrink（容器一长高就自动回自然高）
      for (const item of blocks) {
        delete panelShrink[item.id]
        delete panelHeights[item.id]
      }
      return
    }
    /*
     * flex-shrink 的系数和小于 1 时，浏览器只缩掉「负余量 × 系数和」那么多（CSS Flexbox §9.7），
     * 被夹的块仍比目标高、侧栏（`overflow: hidden`）就会把底部裁掉。放大到和为 1，负余量才全部缩掉。
     */
    const total = factors.reduce((sum, factor) => sum + factor, 0)
    const scale = total < 1 ? 1 / total : 1
    blocks.forEach((item, index) => {
      panelShrink[item.id] = factors[index] * scale
      delete panelHeights[item.id]
    })
  }

  /** 两侧一起重算（窗口 resize / 拖栏宽 / 面板增删 / 内容变化都走这一条） */
  function relayout(): void {
    layoutSide('left')
    layoutSide('right')
  }

  /**
   * 观察正文与栏宽 / 栏高：尺寸一变就重算。
   * 栏本身（viewport / 拖宽）的结果当场算 —— 不等下一帧，拖拽与窗口 resize 的读数才是实时的；
   * 宽度变了再排一次下一帧（那一次要等 Vue 把新的扁平容器形态画进 DOM）。
   */
  const resizeObserver = new ResizeObserver((entries) => {
    let widthChanged = false
    for (const entry of entries) {
      const target = entry.target
      if (!(target instanceof HTMLElement)) continue
      const id = bodyOwners.get(target)
      if (id !== undefined && syncWidth(id, target)) widthChanged = true
    }
    relayout()
    if (widthChanged) scheduleLayout()
  })

  /** 记下一块面板的大框（量高度 / 量宽度都从这里走） */
  function registerBlock(id: string, value: unknown): void {
    const element = elementOf(value)
    if (element === null) {
      blockElements.delete(id)
      return
    }
    blockElements.set(id, element)
    const body = element.querySelector('[data-panel-body]')
    if (!(body instanceof HTMLElement)) return
    bodyOwners.set(body, id)
    resizeObserver.observe(body)
    if (syncWidth(id, body)) scheduleLayout()
  }

  /** 记下一侧的栏（窗口 / 视口高度变化时由 ResizeObserver 重算） */
  function registerSide(side: PanelList, value: unknown): void {
    const element = elementOf(value)
    sideElements[side] = element
    if (element !== null) resizeObserver.observe(element)
  }

  /** 一栏的显示数据：面板 + 渲染模型（值来自当前树，块行顺序 = 存档的 `panelOrder` 优先） */
  function blocksOf(side: PanelList): PlayBlock[] {
    const card = options.card()
    const tree = options.tree()
    if (card === null || tree === null) return []
    const panelOrder = options.panelOrder()
    return panelTables.value[side].map((panel) => {
      const width = panelWidths[panel.id]
      // 生效顺序：这一局拖过的顺序优先，没有就回落到卡上的默认顺序（旧存档没有 panelOrder 这一格）
      const order = panelOrder?.[panel.id] ?? panel.blockOrder
      return {
        panel,
        model: renderPanelModel(
          card,
          { ...panel, blockOrder: order },
          tree,
          width === undefined ? {} : { width },
        ),
      }
    })
  }

  /** 左右两栏的显示数据（空表 ⇒ 空数组，那一侧不占列） */
  const leftBlocks = computed(() => blocksOf('left'))
  const rightBlocks = computed(() => blocksOf('right'))

  // 内容 / 面板数量 / 栏宽变化 ⇒ 重新量高度（响应式布局与拖拽都不等松手）
  watch(
    () => options.tree(),
    () => scheduleLayout(),
  )
  watch(
    () => [options.widths.left, options.widths.right],
    () => scheduleLayout(),
  )
  watch([() => panelTables.value.left.length, () => panelTables.value.right.length], () => scheduleLayout())

  /** 收尾：断开观察、取消排队的帧 */
  function disconnect(): void {
    resizeObserver.disconnect()
    if (layoutFrame !== 0) cancelAnimationFrame(layoutFrame)
  }

  return {
    leftBlocks,
    rightBlocks,
    sideScroll,
    panelShrink,
    panelHeights,
    registerBlock,
    registerSide,
    relayout,
    disconnect,
  }
}
