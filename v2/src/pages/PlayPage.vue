<script setup lang="ts">
/**
 * 对话页（SPEC §5）：左面板 / 中对话 / 右面板 三栏；中栏是故事流 → 输入框 + 发送。
 *
 * 左右栏来自卡快照的 `panels`（只读展示，值读 `save.tree`；空表那一侧不占列），
 * 分隔条调宽（`tg2.settings.playerColumns`）、侧栏高度水填与扁平容器的宽 / 窄形态
 * 都住在 `composables/usePlayPanels`。中栏这一段的三条语义：
 *   · **跑的一律是 `save.cardSnapshot`**（不是 `tg2.cards` 里那张现卡）——
 *     改卡只影响之后新建的存档，旧存档按它冻结时的那张卡跑（SPEC §9.4）；
 *     模型同理：**优先用这一份存档自己的 `nodeModels`**，没有这一格才回落卡级映射；
 *   · **停止 = 什么都不写**：本轮半截文本丢掉、故事流回到回合开始前、存档一个字节没动；
 *   · **写盘成功才认账**：回合结果先校验、再写回盘，最后才更新内存里的 `save` ——
 *     校验不过或存储写不进去就整回合按出错处理，`[data-turn]` 与故事流停在上一回合；
 *   · **没有封面 / 开始按钮**：打开存档直接看到「开场」这一块提示词的正文（故事的第一段），
 *     下面是故事流与输入区。
 *
 * 发送（老板 2026-11-25）：点发送 / 回车后**立刻**把这一句行动当 `[data-pending-action]` 挂到时间轴上
 * （乐观副本，排在本回合的 trace 之前），**同一时刻清空输入框**。整个回合里行动下面挂着
 * `[data-generating]` 一行：「生成中……」+ 已用秒数（每 250ms 更新）+ 节点进度圈（节点完成 = 引擎
 * 发出该节点的 trace，与详情展开状态无关）；首字到了行还在，流式正文长在它下面。回合成功时撤掉副本
 * （存档事件里已有这条行动），停止 / 出错则副本与半截正文一起撤掉、把那句放回输入框（存档不变）。
 *
 * **每轮详情**（2026-12-11）：逐节点读数默认**不进 DOM** —— 每一轮在自己的合计读数行里有一颗
 * 「展开详情」按钮（`expandedTurns` 按回合号记在页面里），点哪一轮只把那一轮的 trace 卡片放进
 * 时间轴、再点收起；正在生成的那一轮在 `[data-generating]` 行里也有同一颗按钮（当前回合 =
 * `save.turn + 1`），展开后新到的 trace 实时出现，刷新回到全部收起（不写盘）。失败回合有自己的
 * `[data-failed-details-toggle]`（默认收起），与回合详情互不影响。
 *
 * **就地编辑中间行动**（阶段 4 补充契约 §7）：每条落盘 action 带轮次（事件流里的次序）与
 * 「这一轮有没有快照」。点编辑 ⇒ 那一行换成 textarea + 重发 / 取消（**底部输入框全程不参与**）；
 * 重发先弹「此轮之后的所有游戏记录都会被清除」，确认后 `restoreTurn` 把存档倒回行动前（写盘）再重跑；
 * 旧存档 / 快照被 50 条上限挤掉的轮次 ⇒ 编辑按钮禁用 + 中文 title。
 *
 * 🔴 **读数来自存档**：每个节点的 trace 与每回合的 turnStats 都落在 `save.events` 里 ——
 * 所以打开一份旧存档再展开某一轮，也能看见当时每一步（不用重跑模型）。
 *
 * 🔴 **读盘失败时只留表头 + 错误面板**（`loadFailed`）：存档 / 卡快照读不进来时，
 * 页面上的故事流与输入区一律不渲染 —— 那两者后面挂着「写回整份存档」，坏数据一被写回
 * 就再也拿不回来了。闸门**不能**挂在 `error` 上：`error` 也装着回合中途的 provider 错误，
 * 那种失败之后故事与输入框必须还在。
 */
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import ConfirmDialog from '../components/ConfirmDialog.vue'
import ErrorPanel from '../components/ErrorPanel.vue'
import PanelBlock from '../components/PanelBlock.vue'
import StoryView from '../components/StoryView.vue'
import type { StoryItem } from '../components/types'
import { asAppError, storage } from '../app-context'
import { usePlayPanels } from '../composables/usePlayPanels'
import { usePlayerColumns } from '../composables/usePlayerColumns'
import { AppError } from '../core/errors'
import { runTurn } from '../core/engine'
import { reorderedBlockOrder } from '../core/panel-order'
import { OPENING_PROMPT_ID, validateCard, validateSave } from '../core/schema'
import { restoreTurn, snapshotForTurn } from '../core/snapshots'
import type { Preset, Save, SaveEvent, TraceDetail, TurnStatsDetail } from '../core/types'
import { t } from '../i18n'
import { REPO_URL } from '../repo'
import { routeHash } from '../router'

const props = defineProps<{ cardId: string; saveId: string }>()

const save = ref<Save | null>(null)
const presets = ref<Preset[]>([])
const nodePresets = ref<Record<string, string>>({})
/** 旧全局流式设置：只给缺 `streaming` 字段的旧预设兜底（缺省 false = 整段回来才显示） */
const streamingEnabled = ref(false)
const error = ref<AppError | null>(null)
/** 读盘失败：故事流 / 输入框 / 发送 / 失败详情按钮都不许出现（一写盘就会覆盖盘上那份坏存档） */
const loadFailed = ref(false)
const running = ref(false)
const streaming = ref('')
const draft = ref('')
/**
 * 就地编辑中间行动：正在改的那一轮（`null` = 没有编辑态）与它的草稿文字。
 * 文字由这一页持有 —— 警告弹层取消（`resendWarning = null`）之后编辑态原样还在。
 */
const editing = ref<{ turn: number; text: string } | null>(null)
/** 重发前的清除警告（`[data-edit-warning]`）；取消只关它、不动编辑态、不写盘 */
const resendWarning = ref<{ turn: number; text: string } | null>(null)
/**
 * 这一回合**还没落盘**的行动：点发送就挂上故事流（乐观），回合成功 / 停止 / 出错时撤掉。
 * 成功时 `save.events` 里已经有一条同样的 `action`，留着它就是两个气泡。
 */
const pendingAction = ref('')
const status = ref('')
/**
 * 已展开详情的回合号（页面内状态，不写盘）：点哪一轮只展开哪一轮，刷新回到全部收起；
 * 回合完成时它不动 —— 展开中的回合跑完之后仍然展开，下一回合默认还是收起。
 */
const expandedTurns = ref<Set<number>>(new Set())
/** 失败回合的详情展开状态：与故事流的回合详情各管各的，默认收起 */
const failedExpanded = ref(false)
/** 本轮**还没落盘**的 trace / turnStats：边跑边显示，回合结束就并进 `save.events` */
const liveEvents = ref<SaveEvent[]>([])
/** 生成行上的计时（秒）与已完成节点数：回合开始归零、结束清掉（离开页面也清） */
const elapsedSeconds = ref(0)
const completedNodes = ref(0)
let elapsedTimer: ReturnType<typeof setInterval> | null = null
let controller: AbortController | null = null

// —— 三栏布局：左右面板只读展示（值读 `save.tree`），栏宽住本机设置 ——

/** 页面主体（量栏宽夹取用） */
const bodyEl = ref<HTMLElement | null>(null)
/** 左右栏宽与拖拽：默认 300 / 300，左右各最小 180、中栏 ≥480；松手落盘 */
const {
  widths,
  load: loadColumns,
  startDrag,
  reclamp,
} = usePlayerColumns(bodyEl, (cause) => {
  error.value = cause
})
/** 左右面板：显示数据、宽度与高度水填（规则住 composables/usePlayPanels） */
const {
  leftBlocks,
  rightBlocks,
  sideScroll,
  panelShrink,
  panelHeights,
  registerBlock,
  registerSide,
  relayout,
  disconnect,
} = usePlayPanels({
  card: () => save.value?.cardSnapshot ?? null,
  tree: () => save.value?.tree ?? null,
  panelOrder: () => save.value?.panelOrder,
  widths,
})

/**
 * 游戏页拖完一块面板里的块行：顺序写进**这一份存档**的 `panelOrder`，只写存档
 * （卡快照 / `tree` / `events` / 回合数一个字不动）。一次拖拽 = 一次落盘。
 */
async function reorderBlocks(
  panelId: string,
  source: string,
  target: string,
  placement: 'before' | 'after',
): Promise<void> {
  const current = save.value
  if (current === null) return
  const block = [...leftBlocks.value, ...rightBlocks.value].find((item) => item.panel.id === panelId)
  if (block === undefined) return
  const next = reorderedBlockOrder(
    current.panelOrder?.[panelId] ?? block.panel.blockOrder,
    block.model.nodes,
    source,
    target,
    placement,
  )
  if (next === undefined) return
  const nextSave: Save = { ...current, panelOrder: { ...current.panelOrder, [panelId]: next } }
  try {
    await persistSave(nextSave)
  } catch (cause) {
    error.value = asAppError(cause)
    return
  }
  save.value = nextSave
}

/** 视口变了：先按新视口夹栏宽，再当场重算高度（下一帧再补一次，等内容 reflow） */
function onViewportResize(): void {
  reclamp()
  relayout()
}

/** 故事的第一段：「开场」那块公共提示词的正文（空则不放） */
const openingBody = computed(
  () => save.value?.cardSnapshot.prompts.find((prompt) => prompt.id === OPENING_PROMPT_ID)?.body ?? '',
)

/** 有逐节点 trace 的回合号（存档 + 本回合在路上的那几条）：一轮有卡片才挂「展开详情」按钮；
 *  失败槽的读数不算 —— 那些卡片住在失败详情里，有自己的开关。 */
const traceTurns = computed<Set<number>>(() => {
  const turns = new Set<number>()
  for (const event of [...(save.value?.events ?? []), ...liveEvents.value]) {
    if (event.type === 'trace') turns.add((event.detail as TraceDetail).turn)
  }
  return turns
})

/** 当前正在生成的回合号（`save.turn + 1`；没在跑 = null）：生成行上那颗按钮的回合号 */
const currentTurn = computed<number | null>(() =>
  running.value && save.value !== null ? save.value.turn + 1 : null,
)

/** 生成中那一回合的详情展开状态（与已完成回合共用 `expandedTurns`） */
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

/**
 * 故事流时间轴：按 `save.events` 的顺序排，再拼上本轮还在路上的那几条。
 *   · action / narration：永远在；落盘的 action 带上它的轮次（事件流里的次序）与「有没有快照」
 *     （没有快照的轮次编辑禁用 —— 旧存档 / 被 50 条上限挤掉）；
 *   · trace：**只有展开的那一轮**放进来（历史回合的 trace 也在存档里，所以加载旧存档再展开也看得见；
 *     收起 = 这一项根本不进 `items`，页面上没有隐藏残留）；
 *   · turnStats：永远在（紧凑一行合计读数），并带上「这一轮有没有详情 / 展开没展开」两格。
 * 本回合的乐观行动插在**已落盘事件之后、实时 trace 之前** —— 行动是这一回合的开头。
 */
const items = computed<StoryItem[]>(() => {
  const current = save.value
  const expanded = expandedTurns.value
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
      timeline.push({ type: 'narration', text: event.text })
      return
    }
    if (event.type === 'turnStats') {
      const stats = event.detail as TurnStatsDetail
      timeline.push({
        type: 'turnStats',
        stats,
        hasDetails: traceTurns.value.has(stats.turn),
        detailsExpanded: expanded.has(stats.turn),
      })
    }
  }
  if (openingBody.value !== '') timeline.push({ type: 'narration', text: openingBody.value })
  for (const event of save.value?.events ?? []) push(event)
  if (pendingAction.value !== '') {
    timeline.push({ type: 'action', text: pendingAction.value, pending: true })
  }
  for (const event of liveEvents.value) push(event)
  return timeline
})

/** 失败回合的逐节点读数：`failedTurn.events` 里的 trace / turnStats（复用故事流的样子），整块由
 *  `failedExpanded` 决定；这里的合计行**不挂**展开按钮 —— 失败详情自己就是一份详情。 */
const failedItems = computed<StoryItem[]>(() => {
  const list: StoryItem[] = []
  for (const event of save.value?.failedTurn?.events ?? []) {
    if (event.type === 'trace') list.push({ type: 'trace', trace: event.detail as TraceDetail })
    else if (event.type === 'turnStats') {
      list.push({
        type: 'turnStats',
        stats: event.detail as TurnStatsDetail,
        hasDetails: false,
        detailsExpanded: false,
      })
    }
  }
  return list
})

/** 失败回合的错误一行：`码 · 中文消息`（失败卡片用） */
const failedErrorText = computed(() => {
  const failed = save.value?.failedTurn
  return failed ? t('play.failedErrorLine', { code: failed.error.code, message: failed.error.message }) : ''
})

/**
 * 这一行的节点进度：已完成节点数 / 卡上的节点总数（整数百分比，封顶 100）。
 * 分母读这一份存档自己的 `cardSnapshot.chain`（跑的一律是它，SPEC §9.4）；还没读数时是 0。
 */
const progressPercent = computed(() => {
  const total = save.value?.cardSnapshot.chain.length ?? 0
  if (total === 0) return 0
  return Math.min(100, Math.floor((completedNodes.value / total) * 100))
})

/** 起计时：秒数从 0 开始，每 250ms 按墙钟差值更新一格（不靠累加，慢一帧也不会走样） */
function startElapsedTimer(): void {
  stopElapsedTimer()
  const startedAt = Date.now()
  elapsedSeconds.value = 0
  elapsedTimer = setInterval(() => {
    elapsedSeconds.value = Math.floor((Date.now() - startedAt) / 1000)
  }, 250)
}

/** 摘掉计时器：回合结束（成功 / 停止 / 出错）与离开页面都走这里 */
function stopElapsedTimer(): void {
  if (elapsedTimer === null) return
  clearInterval(elapsedTimer)
  elapsedTimer = null
}

onMounted(() => {
  try {
    // 只按 id 校验要打开的这一份存档：盘上别的坏存档与它无关
    const found = storage().loadSaveById(props.saveId)
    if (found.cardId !== props.cardId) {
      throw new AppError('E_VALIDATION', { message: t('error.cardIdMismatch'), nextStep: t('next.home') })
    }
    validateCard(found.cardSnapshot)
    validateSave(found, found.cardSnapshot)
    save.value = found
    // 上一次失败的行动放回输入框（刷新 / 重新打开都还在）
    draft.value = found.failedTurn?.action ?? ''
    presets.value = storage().loadPresets()
    // 流式按各节点解析到的预设决定；这一格只是旧预设（缺 streaming 字段）的回退值
    streamingEnabled.value = storage().loadSettings().streaming ?? false
    // 模型映射：这一份存档自己的（`save.nodeModels`）优先；没有这一格就是旧存档，回落卡级那一片
    nodePresets.value = found.nodeModels ?? storage().loadNodeModels()[props.cardId] ?? {}
    if (found.turn > 0) status.value = t('play.status', { turn: found.turn })
    loadColumns()
    reclamp()
  } catch (cause) {
    loadFailed.value = true
    error.value = asAppError(cause)
  }
  window.addEventListener('resize', onViewportResize)
  relayout()
})

onBeforeUnmount(() => {
  window.removeEventListener('resize', onViewportResize)
  stopElapsedTimer()
  disconnect()
})

/**
 * 只替换这一份存档那一行：别的存档（包括坏掉的那些）原样带回。
 * 存档写盘是 Promise（IndexedDB）⇒ 调用方必须 await，写失败整回合失败。
 */
async function persistSave(next: Save): Promise<void> {
  const entries = storage()
    .loadSaveEntries()
    .map((entry) => (entry.save?.id === next.id ? { raw: next, save: next } : entry))
  await storage().saveSavesLoose(entries.map((entry) => entry.raw))
}

/** 点发送：清空底部输入框，跑这一回合 */
async function send(): Promise<void> {
  const current = save.value
  const action = draft.value
  if (!current || running.value || action === '') return
  // 输入框立刻清空（与乐观气泡同一时刻）；停止 / 出错时再放回去（见 runAction）
  draft.value = ''
  await runAction(current, action, true)
}

/** 开编辑态：只对落盘过、且有快照的那一轮开（StoryView 已挡一层，这里再挡一次） */
function startEdit(turn: number, text: string): void {
  const current = save.value
  if (current === null || running.value || snapshotForTurn(current, turn) === undefined) return
  editing.value = { turn, text }
}

/** 编辑框输入：只改这一页手里的草稿 */
function updateEditText(text: string): void {
  if (editing.value !== null) editing.value = { ...editing.value, text }
}

/** 取消编辑：清掉编辑态 —— 不弹警告、不写盘 */
function cancelEdit(): void {
  editing.value = null
}

/** 点重发：先弹清除警告（此时还没截断、盘上一个字节没动）；空 / 纯空白的行动不弹、不跑 */
function requestResend(): void {
  if (editing.value === null || running.value || editing.value.text.trim() === '') return
  resendWarning.value = { ...editing.value }
}

/** 警告上取消：只关警告，编辑态（含刚改的字）保留、盘上不动 */
function cancelResend(): void {
  resendWarning.value = null
}

/**
 * 警告上确认：按快照把存档倒回那一轮**行动前**（`restoreTurn`：树 / 事件 / 回合 / 失败槽 / 快照），
 * 先写盘（警告说的「之后的记录都会被清除」在这时就发生），再用新行动重跑那一轮。
 * 重跑走与发送同一条 `runAction`，但**永不碰底部输入框**。
 */
async function confirmResend(): Promise<void> {
  const target = resendWarning.value
  const current = save.value
  resendWarning.value = null
  if (target === null || current === null || running.value) return
  let restored: Save
  try {
    restored = restoreTurn(current, target.turn)
    await persistSave(restored)
  } catch (cause) {
    error.value = asAppError(cause)
    return
  }
  save.value = restored
  editing.value = null
  await runAction(restored, target.text, false)
}

/**
 * 跑一回合（发送 / 重发共用）：先验、先写盘，成功之后才认账。
 *
 * `restoreDraft` = 中止 / 失败时把那句行动放回**底部输入框**（只有「发送」要这个行为；
 * 重发的编辑文字归 `editing`，底部输入框全程不参与）。
 */
async function runAction(current: Save, action: string, restoreDraft: boolean): Promise<void> {
  if (running.value) return
  // 重发前先摘掉上一次的失败槽：成功回合一格都不带，失败回合替换这一格
  const base: Save = { ...current }
  delete base.failedTurn
  running.value = true
  streaming.value = ''
  error.value = null
  liveEvents.value = []
  pendingAction.value = action
  // 新的失败槽（真失败时）默认收起；成功回合把这一格整个摘掉，开关也不留
  failedExpanded.value = false
  // 计时与进度都从 0 起（重发也走这里 ⇒ 新回合从 0 开始，不接上一回合的数字）
  completedNodes.value = 0
  startElapsedTimer()
  controller = new AbortController()
  try {
    const result = await runTurn({
      card: current.cardSnapshot,
      save: base,
      presets: presets.value,
      nodePresets: nodePresets.value,
      action,
      // 回退值：预设显式写了 streaming 时以预设为准（见 `runNode`）
      streaming: streamingEnabled.value,
      signal: controller.signal,
      // 实时事件：正文增量拼进 streaming；trace / turnStats 先驻在 liveEvents 里
      onEvent: (event) => {
        if (event.type === 'chunk') streaming.value += event.text
        else if (event.type === 'trace' || event.type === 'turnStats') {
          liveEvents.value.push(event)
          // trace / turnStats 也实时发出来：那一轮展开着时，卡片在这一回合跑完之前就逐张出现
          // 节点完成 = 引擎发出这一节点的 trace —— 没展开也照常发，进度与展开状态无关
          if (event.type === 'trace') completedNodes.value += 1
        }
      },
    })
    // 先验、先写盘，成功之后才认账：校验不过 / 存储写不进去 ⇒ 内存停在上一回合，不更新 [data-turn]
    const next = result.save
    validateSave(next, next.cardSnapshot)
    await persistSave(next)
    save.value = next
    liveEvents.value = []
    status.value = t('play.status', { turn: next.turn })
  } catch (cause) {
    const failure = asAppError(cause)
    // 停止不是错误现场：半截文本丢掉、输入框留着刚才那句话，不弹错、也不写失败槽
    if (failure.code !== 'E_ABORTED') {
      error.value = failure
      // 失败回合：turn / tree / events 一个字不动，只落这一格（行动 / 错误 / 已收到的正文 / 读数）
      const failed: Save = {
        ...base,
        failedTurn: {
          action,
          at: new Date().toISOString(),
          error: { code: failure.code, message: failure.message, nextStep: failure.nextStep },
          events: liveEvents.value,
          text: streaming.value,
        },
      }
      try {
        validateSave(failed)
        await persistSave(failed)
      } catch (persistCause) {
        // 失败槽写不进盘就只留在内存里（盘上仍是上一回合），并把写盘错误报出来
        error.value = asAppError(persistCause)
      }
      save.value = failed
    }
    // 停止 / 出错：把刚发出去的那句放回输入框（发送那条路才有；重发不碰底部输入框）
    if (restoreDraft && draft.value === '') draft.value = action
  } finally {
    running.value = false
    streaming.value = ''
    // 中止 / 出错时这一回合的存档没写：刚收到的 trace 也不能留在屏幕上
    liveEvents.value = []
    // 乐观行动只在跑的时候存在：成功时存档里已经有这条 action，中止 / 出错时它不算数
    pendingAction.value = ''
    controller = null
    // 生成行随 running 一起撤掉；计时与进度都归零，下一回合重新从 0 起
    stopElapsedTimer()
    elapsedSeconds.value = 0
    completedNodes.value = 0
  }
}

function stop(): void {
  controller?.abort()
}

function goBack(): void {
  location.hash = routeHash({ name: 'home' })
}
</script>

<template>
  <div class="page" data-page="play">
    <header class="page-bar">
      <button type="button" data-back @click="goBack">{{ t('nav.back') }}</button>
      <span class="page-title ellipsis">{{ save ? save.cardSnapshot.name : cardId }}</span>
      <span class="muted ellipsis save-name">{{ save ? save.name : saveId }}</span>
      <span class="spacer"></span>
      <span class="turn" data-turn>{{ save ? save.turn : 0 }}</span>
      <span class="muted status ellipsis" data-status>{{ status }}</span>
      <span class="repo-center">
        <a class="repo-url" :href="REPO_URL" :data-repo-url="REPO_URL" target="_blank" rel="noopener">{{
          REPO_URL
        }}</a>
      </span>
    </header>

    <ErrorPanel v-if="error" :error="error" />

    <div v-if="!loadFailed" ref="bodyEl" class="page-body play-body">
      <section
        v-if="leftBlocks.length > 0"
        :ref="(element) => registerSide('left', element)"
        class="play-side"
        :class="{ 'side-scroll': sideScroll.left }"
        :style="{ width: `${widths.left}px` }"
        data-panel-side-col="left"
      >
        <PanelBlock
          v-for="block in leftBlocks"
          :key="block.panel.id"
          :ref="(element) => registerBlock(block.panel.id, element)"
          :data-panel-block="block.panel.id"
          :class="{ 'no-shrink': sideScroll.left }"
          :model="block.model"
          :sortable="true"
          :shrink="panelShrink[block.panel.id]"
          :height-px="panelHeights[block.panel.id]"
          @reorder="(source, target, placement) => reorderBlocks(block.panel.id, source, target, placement)"
        />
      </section>

      <div
        v-if="leftBlocks.length > 0"
        class="splitter"
        data-player-splitter="left"
        role="separator"
        aria-orientation="vertical"
        @pointerdown="startDrag('left', $event)"
      ></div>

      <div class="play-main" data-player-center>
        <StoryView
          :items="items"
          :streaming="streaming"
          :generating="running"
          :elapsed-seconds="elapsedSeconds"
          :progress-percent="progressPercent"
          :expanded-turns="expandedTurns"
          :current-turn="currentTurn"
          :current-details-expanded="currentDetailsExpanded"
          :editing-turn="editing?.turn ?? null"
          :editing-text="editing?.text ?? ''"
          @edit="startEdit"
          @edit-text="updateEditText"
          @cancel-edit="cancelEdit"
          @resend="requestResend"
          @toggle-details="toggleDetails"
        />

        <!-- 失败回合自己的详情开关：默认收起，与故事流里每轮的详情互不影响 -->
        <div v-if="save?.failedTurn" class="failed-details">
          <span class="muted">{{ t('play.failedTurnTitle') }}</span>
          <button
            type="button"
            data-failed-details-toggle
            :data-on="failedExpanded ? 'true' : 'false'"
            :aria-expanded="failedExpanded ? 'true' : 'false'"
            @click="failedExpanded = !failedExpanded"
          >
            {{ failedExpanded ? t('play.collapseDetails') : t('play.expandDetails') }}
          </button>
        </div>

        <!-- 失败回合的详情卡：收起时整块不渲染；逐节点读数复用故事流的卡片 -->
        <section v-if="failedExpanded && save?.failedTurn" class="failed-turn" data-failed-turn>
          <div class="failed-row">
            <span class="muted">{{ t('play.failedAction') }}</span>
            <span data-failed-action>{{ save.failedTurn.action }}</span>
          </div>
          <div class="failed-row">
            <span class="muted">{{ t('play.failedError') }}</span>
            <span data-failed-error>{{ failedErrorText }}</span>
            <span data-failed-next>{{ save.failedTurn.error.nextStep }}</span>
          </div>
          <div v-if="save.failedTurn.text !== ''" class="failed-row">
            <span class="muted">{{ t('play.failedText') }}</span>
            <div class="mono" data-failed-text>{{ save.failedTurn.text }}</div>
          </div>
          <StoryView
            v-if="failedItems.length > 0"
            :items="failedItems"
            streaming=""
            :generating="false"
            embedded
          />
        </section>

        <div class="composer">
          <textarea
            v-model="draft"
            class="input"
            data-action-input
            :disabled="running"
            :placeholder="t('play.inputPlaceholder')"
            @keydown.enter.exact.prevent="send"
          ></textarea>
          <button type="button" data-send :disabled="running || draft === ''" @click="send">
            {{ t('play.send') }}
          </button>
          <button v-if="running" type="button" data-stop @click="stop">{{ t('play.stop') }}</button>
        </div>
      </div>

      <div
        v-if="rightBlocks.length > 0"
        class="splitter"
        data-player-splitter="right"
        role="separator"
        aria-orientation="vertical"
        @pointerdown="startDrag('right', $event)"
      ></div>

      <section
        v-if="rightBlocks.length > 0"
        :ref="(element) => registerSide('right', element)"
        class="play-side"
        :class="{ 'side-scroll': sideScroll.right }"
        :style="{ width: `${widths.right}px` }"
        data-panel-side-col="right"
      >
        <PanelBlock
          v-for="block in rightBlocks"
          :key="block.panel.id"
          :ref="(element) => registerBlock(block.panel.id, element)"
          :data-panel-block="block.panel.id"
          :class="{ 'no-shrink': sideScroll.right }"
          :model="block.model"
          :sortable="true"
          :shrink="panelShrink[block.panel.id]"
          :height-px="panelHeights[block.panel.id]"
          @reorder="(source, target, placement) => reorderBlocks(block.panel.id, source, target, placement)"
        />
      </section>
    </div>

    <!-- 重发中间行动的清除警告：取消只关它（编辑态保留），确认才截断历史 + 重跑 -->
    <ConfirmDialog
      v-if="resendWarning"
      data-edit-warning
      :message="t('play.editWarning')"
      :confirm-label="t('common.confirm')"
      @confirm="confirmResend"
      @cancel="cancelResend"
    />
  </div>
</template>

<style scoped>
/*
 * 页栏左组给正中的库址让位：标题与存档名各最多占页栏内容宽的四分之一再减 90
 * （两段 + 8px 间隔 + 左起 63px + 链接半宽 101px 之后还留约 20px）。
 * `.ellipsis` 提供 min-width:0 / overflow:hidden / text-overflow:ellipsis / white-space:nowrap。
 */
.page-title,
.save-name {
  max-width: calc(25% - 90px);
}

.spacer {
  flex: 1 1 auto;
}

/* 回合数只由 status 那一行显示；这个钩子给测试用，不占视觉位置 */
.turn {
  display: none;
}

.status {
  flex: 0 1 auto;
  max-width: 220px;
}

/* 失败回合的详情开关：一行（标题 + 按钮），收起时只有它，卡片整块不渲染 */
.failed-details {
  flex: 0 0 auto;
  display: flex;
  gap: 8px;
  align-items: center;
  padding: 6px 12px;
}

.play-main {
  flex: 1 1 auto;
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
}

/* 三栏主体：左右侧栏宽度由本机设置给，中栏恒为余量 */
.play-body {
  align-items: stretch;
}

/* 一侧面板：面板按自然高从上到下排；高度由水填结果定（被夹的块在框内滚） */
.play-side {
  flex: 0 0 auto;
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
  min-height: 0;
  height: 100%;
  padding: 0 6px;
  overflow: hidden;
}

/* 每块都夹到 80 仍放不下 ⇒ 这一侧整体滚 */
.play-side.side-scroll {
  overflow-y: auto;
}

/* 分隔条：拖它改左右栏宽（中栏吸收；中栏下限由脚本夹取） */
.splitter {
  flex: 0 0 auto;
  width: 6px;
  cursor: col-resize;
  background: var(--bg-2);
  border-left: 1px solid var(--line);
  border-right: 1px solid var(--line);
}

.splitter:hover {
  background: var(--line);
}

/* 失败回合的详情卡：虚线框、与故事流同宽；收起时整块不渲染 */
.failed-turn {
  flex: 0 0 auto;
  max-height: 45%;
  overflow: auto;
  margin: 8px 12px;
  padding: 8px 10px;
  border: 1px dashed var(--line);
  border-radius: 6px;
  background: var(--panel-2);
}

.failed-row {
  display: flex;
  gap: 8px;
  align-items: baseline;
  min-width: 0;
}

.composer {
  flex: 0 0 auto;
  display: flex;
  gap: 8px;
  align-items: flex-end;
  padding: 10px 12px;
  border-top: 1px solid var(--line);
  background: var(--panel-2);
  min-width: 0;
}

.input {
  flex: 1 1 auto;
  min-width: 0;
  min-height: 44px;
  max-height: 160px;
}
</style>
