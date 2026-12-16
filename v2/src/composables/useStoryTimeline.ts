/**
 * 对话页的故事流时间轴（SPEC §5 / CONTRACT §8.3）：把 `save.events`（外加本回合还在路上的那几条）
 * 排成时间轴上的项，并持有「哪几轮展开了详情」这一份页面内状态。
 *
 * 为什么单独一份：时间轴的拼装（action 轮次 / trace 按展开过滤 / turnStats 的按钮两格）与
 * `PlayPage` 的读盘、发送、面板排版无关，而页面文件贴着 800 行闸。这里只读调用方给的 ref 与取值函数，
 * 除 `expandedTurns`（看板状态，不写盘）外不持有任何东西。
 *
 * trace 的展开状态**按回合号**记：一轮有 trace 才在合计行挂「展开详情」，收起 = 那一轮的 trace
 * 根本不进 `items`（不是 `display:none`）。倒回某一轮重跑时，这一轮**之后**的展开状态要一起剪掉，
 * 否则重跑出来的同一回合号会继承旧回合的展开。
 */
import { computed, ref } from 'vue'
import type { ComputedRef, Ref } from 'vue'
import type { StoryItem } from '../components/types'
import { snapshotForTurn } from '../core/snapshots'
import type { Save, SaveEvent, TraceDetail, TurnStatsDetail } from '../core/types'

export interface StoryTimelineOptions {
  /** 当前这一份存档；还没读出来 ⇒ `null` */
  save: Ref<Save | null>
  /** 本轮**还没落盘**的 trace / turnStats（回合结束后并进 `save.events`） */
  liveEvents: Ref<SaveEvent[]>
  /** 这一回合还没落盘的乐观行动（空串 = 没有） */
  pendingAction: Ref<string>
  /** 这一回合在跑吗（生成行上那颗详情按钮的回合号 = `save.turn + 1`） */
  running: Ref<boolean>
  /** 故事的第一段：「开场」那块提示词的正文（空串 = 不放） */
  openingBody: () => string
}

export interface StoryTimeline {
  /** 已展开详情的回合号（页面内状态，不写盘） */
  expandedTurns: Ref<Set<number>>
  /** 当前正在生成的回合号（没在跑 = `null`） */
  currentTurn: ComputedRef<number | null>
  /** 生成中那一回合的详情展开状态 */
  currentDetailsExpanded: ComputedRef<boolean>
  /** 故事流时间轴（trace 只进展开的那几轮，turnStats 永远在） */
  items: ComputedRef<StoryItem[]>
  /** 失败回合的逐节点读数（这里的合计行不挂展开按钮） */
  failedItems: ComputedRef<StoryItem[]>
  /** 点某一轮的「展开详情 / 收起详情」：只翻这一轮 */
  toggleDetails: (turn: number) => void
  /** 倒回某一轮重跑前：把这一轮**之后**的展开状态剪掉 */
  pruneExpandedTurns: (turn: number) => void
}

/** 对话页的故事流时间轴与每轮详情开关 */
export function useStoryTimeline(options: StoryTimelineOptions): StoryTimeline {
  const expandedTurns = ref<Set<number>>(new Set())

  /** 有逐节点 trace 的回合号（存档 + 本回合在路上的那几条）：一轮有卡片才挂「展开详情」按钮；
   *  失败槽的读数不算 —— 那些卡片住在失败详情里，有自己的开关。 */
  const traceTurns = computed<Set<number>>(() => {
    const turns = new Set<number>()
    for (const event of [...(options.save.value?.events ?? []), ...options.liveEvents.value]) {
      if (event.type === 'trace') turns.add((event.detail as TraceDetail).turn)
    }
    return turns
  })

  const currentTurn = computed<number | null>(() =>
    options.running.value && options.save.value !== null ? options.save.value.turn + 1 : null,
  )

  const currentDetailsExpanded = computed(
    () => currentTurn.value !== null && expandedTurns.value.has(currentTurn.value),
  )

  /** 点某一轮的「展开详情 / 收起详情」：只翻这一轮的回合号，别的回合一个不动 */
  function toggleDetails(turn: number): void {
    const next = new Set(expandedTurns.value)
    if (next.has(turn)) next.delete(turn)
    else next.add(turn)
    expandedTurns.value = next
  }

  /** 倒回第 N 轮重跑：只留 `<= N` 的展开状态 —— 之后重跑出来的回合不许继承旧的展开 */
  function pruneExpandedTurns(turn: number): void {
    expandedTurns.value = new Set([...expandedTurns.value].filter((item) => item <= turn))
  }

  /**
   * 故事流时间轴：按 `save.events` 的顺序排，再拼上本轮还在路上的那几条。
   *   · action / narration：永远在；落盘的 action 带上它的轮次（事件流里的次序）与「有没有快照」
   *     （没有快照的轮次编辑禁用 —— 旧存档 / 被 50 条上限挤掉）；
   *   · trace：**只有展开的那一轮**放进来（历史回合的 trace 也在存档里，所以加载旧存档再展开也看得见；
   *     收起 = 这一项根本不进 `items`，页面上没有隐藏残留）；
   *   · turnStats：永远在（紧凑一行合计读数），并带上「这一轮有没有详情」一格；**行序固定** ——
   *     合计行紧跟在它那一轮的行动后面（展开时再后面才是 trace，最后是正文）。
   * 本回合的乐观行动插在**已落盘事件之后、实时 trace 之前** —— 行动是这一回合的开头。
   */
  const items = computed<StoryItem[]>(() => {
    const current = options.save.value
    const expanded = expandedTurns.value
    const opening = options.openingBody()
    const timeline: StoryItem[] = []
    /** 落盘行动的第几轮 = 它在事件流里的次序（每回合恰好一条 action） */
    let turn = 0
    /** 把一条事件收进时间轴（不认识的类型不占位） */
    const push = (event: SaveEvent) => {
      if (event.type === 'action') {
        turn += 1
        timeline.push({
          type: 'action',
          text: event.text,
          turn,
          editDisabled: current === null || snapshotForTurn(current, turn) === undefined,
        })
        return
      }
      if (event.type === 'trace') {
        const trace = event.detail as TraceDetail
        if (expanded.has(trace.turn)) timeline.push({ type: 'trace', trace })
        return
      }
      if (event.type === 'narration') {
        timeline.push({ type: 'narration', text: event.text, turn: turn === 0 ? undefined : turn })
        return
      }
      if (event.type === 'turnStats') {
        const stats = event.detail as TurnStatsDetail
        const item: StoryItem = { type: 'turnStats', stats, hasDetails: traceTurns.value.has(stats.turn) }
        // 一回合的固定行序是 action → turnStats → trace → narration；存档事件的真实次序是
        // action → trace → narration → turnStats ⇒ 把合计行插到本回合行动之后（没有行动 ⇒ 追加）
        let actionIndex = -1
        for (let index = timeline.length - 1; index >= 0; index -= 1) {
          if (timeline[index].type === 'action') {
            actionIndex = index
            break
          }
        }
        if (actionIndex === -1) timeline.push(item)
        else timeline.splice(actionIndex + 1, 0, item)
      }
    }
    if (opening !== '') timeline.push({ type: 'narration', text: opening })
    for (const event of options.save.value?.events ?? []) push(event)
    if (options.pendingAction.value !== '') {
      timeline.push({ type: 'action', text: options.pendingAction.value, pending: true })
    }
    for (const event of options.liveEvents.value) push(event)
    return timeline
  })

  /** 失败回合的逐节点读数：`failedTurn.events` 里的 trace / turnStats（复用故事流的样子）；
   *  这里的合计行**不挂**展开按钮 —— 失败详情自己就是一份详情。 */
  const failedItems = computed<StoryItem[]>(() => {
    const list: StoryItem[] = []
    for (const event of options.save.value?.failedTurn?.events ?? []) {
      if (event.type === 'trace') list.push({ type: 'trace', trace: event.detail as TraceDetail })
      else if (event.type === 'turnStats') {
        list.push({ type: 'turnStats', stats: event.detail as TurnStatsDetail, hasDetails: false })
      }
    }
    return list
  })

  return {
    expandedTurns,
    currentTurn,
    currentDetailsExpanded,
    items,
    failedItems,
    toggleDetails,
    pruneExpandedTurns,
  }
}
