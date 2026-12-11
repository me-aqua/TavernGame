import type { Meta, StoryObj } from '@storybook/vue3-vite'
import StoryView from '../src/components/StoryView.vue'
import type { StoryItem } from '../src/components/types'
import { TURN_STATS, TRACE_OUTPUT, TRACE_TIME } from './support/data'

/**
 * 故事流时间轴：行动与叙事同一版式（左对齐、同字号），块与块之间一条虚线分隔；
 * 每回合末尾一行合计读数。展开某一轮详情时，那一轮的每个节点多一张卡片
 * （提示词组装 / 思考 / 工具调用 / 输出 / 用量与耗时）—— 哪一轮展开由产品侧决定，
 * 见 `e2e/turn-details.spec.js`；这个工作台直接收 `items`，不碰全局调试开关。
 * `streaming` 是本回合正在长出来的那一段（还没落盘）；
 * `generating` = 这一回合在跑（整回合都为真）：一行「生成中……」+ 已用秒数 + 节点进度圈，
 * 流式正文仍长在它下面（两者可以同时出现）。
 */
const OFF: StoryItem[] = [
  { type: 'action', text: 'act one' },
  { type: 'narration', text: '[mock] turn 1: act one' },
  { type: 'turnStats', stats: TURN_STATS },
]

const ON: StoryItem[] = [
  { type: 'action', text: 'act one' },
  { type: 'trace', trace: TRACE_TIME },
  { type: 'trace', trace: TRACE_OUTPUT },
  { type: 'narration', text: '[mock] turn 1: act one' },
  { type: 'turnStats', stats: TURN_STATS },
]

/** 本回合还没落盘的那句行动（乐观副本：靠右的同一颗气泡，带 `pending`） */
const PENDING: StoryItem[] = [{ type: 'action', text: 'act three', pending: true }]

const meta = {
  title: 'v2/StoryView',
  component: StoryView,
  args: { items: OFF, streaming: '', generating: false },
  decorators: [
    () => ({
      template:
        '<div style="height: 620px; width: 760px; display: flex; flex-direction: column"><story /></div>',
    }),
  ],
} satisfies Meta<typeof StoryView>

export default meta
type Story = StoryObj<typeof meta>

/** 调试关着：只有故事 + 每回合的合计读数 */
export const DebugOff: Story = {}

/** 调试开着：故事之间夹着每个节点的读数卡片 */
export const DebugOn: Story = { args: { items: ON } }

/** 第三回合正在流式输出：乐观行动气泡留着，下面长正文 */
export const Streaming: Story = { args: { items: PENDING, streaming: '[mock] turn 3: act th' } }

/**
 * 刚发出行动、第一段正文还没到：行动气泡下面一行「生成中……」+「已用 0 秒」+ 进度圈 0%。
 * `elapsedSeconds` / `progressPercent` 不传 ⇒ 走默认 0（就是刚点发送那一刻）。
 */
export const Waiting: Story = { args: { items: PENDING, generating: true } }

/** 生成中过了一截：计时 12 秒、4 节点卡完成 3 个（75%）—— 计时与进度圈和「生成中……」同一行 */
export const WaitingInProgress: Story = {
  args: { items: PENDING, generating: true, elapsedSeconds: 12, progressPercent: 75 },
}

/** 还没开始 */
export const Empty: Story = { args: { items: [], streaming: '' } }
