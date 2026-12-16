<script setup lang="ts">
/**
 * 故事流（SPEC §5「对话页」）：按 `save.events` 的顺序画一条时间轴。
 *
 *   · `action` / `narration` —— 玩家行动与叙事，永远显示；
 *   · `trace` —— 一个节点的执行读数（提示词组装 / 思考 / 工具调用 / 输出 / 用量与耗时），
 *     **只在这一轮展开详情时由对话页放进 `items`**（收起 = 这一项不在 DOM，不是 display:none）；
 *   · `turnStats` —— 一回合的合计读数，永远显示（一行紧凑的统计 + 这一轮自己的详情按钮）。
 *
 * 「展开详情 / 收起详情」按回合走（2026-12-11）：`turnStats` 行里的按钮只在 `item.hasDetails`
 * （这一轮真有 trace）时出现；正在生成的那一轮按钮挂在 `[data-generating]` 行里，用 `currentTurn`
 * （= `save.turn + 1`）与 `currentDetailsExpanded`，所以第一张 trace 还没到也点得到。
 * 展开状态由对话页持有（`expandedTurns`），本组件只发 `toggle-details(turn)`。
 *
 * 版式（老板 2026-11-25 晚）：行动与叙事**同一版式** —— 左对齐、同字号、无气泡底；
 * 每个块（行动 / 叙事 / trace 卡片）之间一条 `border-top: 1px dashed` 的虚线分隔。
 *
 * `streaming` 是**本回合正在长出来的那段正文**：它还没落盘，所以不进 `items`；
 * 中途按「停止」时把 `streaming` 清空，故事流就回到本回合开始前的样子（存档一个字没动）。
 *
 * `generating` = 这一回合**在跑**（整回合为真）：故事流末尾挂一行「生成中……」+ 已用秒数 + 节点进度圈。
 * 它不进 `items` —— 它不是故事，是一句状态；流式正文仍长在它**下面**，两者可以同时出现。
 * `elapsedSeconds` / `progressPercent` 是这一行的两个读数，由对话页持有（默认 0 = 刚点发送）。
 * 带 `pending` 的那条 action 是对话页的**乐观副本**（还没落盘），本组件只负责把它画出来。
 *
 * **就地编辑中间行动**（阶段 4 补充契约 §7）：每条落盘的 action 行有一颗 `[data-action-edit]`
 * （没有文字，图形用 `::before` 画 —— 行动行的 `textContent` 必须仍是行动原文）；
 * `editingTurn` 命中那一轮时，那一行换成 `[data-action-edit-input]`（textarea）+ 重发 / 取消。
 * 编辑态与文字都由对话页持有（`editingTurn` / `editingText`），这样警告弹层取消后编辑态原样还在。
 * 没有快照的轮次（旧存档 / 被上限挤掉）按钮 `disabled` + 中文 `title`。
 *
 * 空的段落（没有思考、没有工具调用）**不画空框** —— 没发生的事不该占一行。
 */
import { t } from '../i18n'
import { computed } from 'vue'
import type { SaveImage, TokenUsage } from '../core/types'
import type { StoryItem } from './types'

const props = withDefaults(
  defineProps<{
    items: StoryItem[]
    streaming: string
    generating: boolean
    /** 本回合已经过去的秒数（对话页每 250ms 更新一次；0 = 刚点发送） */
    elapsedSeconds?: number
    /** 已完成节点的整数百分比（0..100；节点完成 = 引擎发出该节点的 trace） */
    progressPercent?: number
    embedded?: boolean
    /** 正在就地编辑的那一轮行动（`null` = 没有编辑态） */
    editingTurn?: number | null
    /** 编辑框里的草稿（由对话页持有，警告上取消后还在这里） */
    editingText?: string
    /** 已完成回合里哪些展开了详情（对话页的 `expandedTurns`；按钮的 `data-on` 由它算） */
    expandedTurns?: Set<number>
    /** 正在生成的回合号（`save.turn + 1`；`null` = 没在跑）：生成行上那颗按钮的回合号 */
    currentTurn?: number | null
    /** 生成中那一回合的详情展开状态 */
    currentDetailsExpanded?: boolean
    /** 存档里已有的生成图（按 `turn` 挂回对应故事） */
    images?: SaveImage[]
    /** 卡上配置了生图节点才显示「生图」按钮（没配置的旧卡保持原样） */
    imageEnabled?: boolean
    /** 正在生图的目标故事 n（按钮位置显示「正在生成图片」） */
    imageGeneratingTurns?: Set<number>
  }>(),
  {
    editingTurn: null,
    editingText: '',
    elapsedSeconds: 0,
    progressPercent: 0,
    expandedTurns: () => new Set<number>(),
    currentTurn: null,
    currentDetailsExpanded: false,
    images: () => [],
    imageEnabled: false,
    imageGeneratingTurns: () => new Set<number>(),
  },
)
const emit = defineEmits<{
  edit: [turn: number, text: string]
  'edit-text': [text: string]
  'cancel-edit': []
  resend: []
  'toggle-details': [turn: number]
  'image-generate': [turn: number]
}>()

/** 这一轮展开没展开（按钮的三个钩子与文案都读它，只有这一个来源） */
function detailed(turn: number): boolean {
  return props.expandedTurns.has(turn)
}

/** 点编辑：禁用 / 乐观副本 / 没有轮次的那几条不开编辑态（合成 click 也不许绕过） */
function requestEdit(item: StoryItem): void {
  if (item.type !== 'action' || item.turn === undefined || item.editDisabled) return
  emit('edit', item.turn, item.text)
}

/** 编辑框输入：草稿交回对话页（警告弹层开着时也不丢） */
function onEditInput(event: Event): void {
  emit('edit-text', (event.target as HTMLTextAreaElement).value)
}

/** trace 卡片的用量文案：入 / 出两个数；没有用量就直说，不拿 0 冒充 */
function traceTokens(usage: TokenUsage | null): string {
  return usage
    ? t('play.traceTokens', { input: usage.inputTokens, output: usage.outputTokens })
    : t('play.traceNoTokens')
}

/** 回合合计的用量文案：只报总数 */
function statsTokens(usage: TokenUsage | null): string {
  return usage ? t('play.statsTokens', { count: usage.totalTokens }) : t('play.statsNoTokens')
}

/** 每一轮最后一条叙事在时间轴里的下标：图挂在那一轮故事正文之后（同一轮多条叙事不重复挂） */
const lastNarrationIndexByTurn = computed(() => {
  const last = new Map<number, number>()
  props.items.forEach((item, index) => {
    if (item.type === 'narration' && item.turn !== undefined) last.set(item.turn, index)
  })
  return last
})

/** 这一轮的图（保存顺序） */
function imagesOf(turn: number | undefined): SaveImage[] {
  if (turn === undefined || props.images.length === 0) return []
  return props.images.filter((image) => image.turn === turn)
}

/** 这一轮现在有没有在途的生图请求 */
function isGenerating(turn: number | undefined): boolean {
  return turn !== undefined && props.imageGeneratingTurns.has(turn)
}

/** 同一轮有多条叙事时，按钮与图都挂在最后一条下面（每条故事 n 只有一份入口） */
function lastNarrationTurn(item: StoryItem, index: number): number | undefined {
  if (item.type !== 'narration' || item.turn === undefined) return undefined
  return lastNarrationIndexByTurn.value.get(item.turn) === index ? item.turn : undefined
}

/** 这一条叙事是不是该挂图的那一条（同一轮的最后一条叙事，且这一轮真有图） */
function showsImages(item: StoryItem, index: number): boolean {
  const turn = lastNarrationTurn(item, index)
  return turn !== undefined && imagesOf(turn).length > 0
}

/** 点故事 n 的「生图」：只有这一轮最后一条叙事上的按钮会发出请求 */
function requestImage(item: StoryItem, index: number): void {
  const turn = lastNarrationTurn(item, index)
  if (turn === undefined || !props.imageEnabled) return
  emit('image-generate', turn)
}
</script>

<template>
  <div class="story" :data-story="embedded ? undefined : ''">
    <p v-if="items.length === 0 && streaming === '' && !generating" class="story-empty muted">
      {{ t('play.emptyStory') }}
    </p>
    <template v-for="(item, index) in items" :key="index">
      <!-- 就地编辑：这一轮的 action 行换成 textarea + 重发 / 取消（底部输入区不参与） -->
      <div v-if="item.type === 'action' && editingTurn === item.turn" class="line editing" data-line="action">
        <textarea
          class="action-edit-input"
          data-action-edit-input
          :value="editingText"
          @input="onEditInput"
        ></textarea>
        <div class="row action-edit-actions">
          <!-- 空 / 纯空白的行动不能重发（与底部发送同一条闸）：按钮禁用，编辑态保留 -->
          <button
            type="button"
            data-action-resend
            :disabled="editingText.trim() === ''"
            @click="$emit('resend')"
          >
            {{ t('play.editResend') }}
          </button>
          <button type="button" data-action-cancel @click="$emit('cancel-edit')">
            {{ t('common.cancel') }}
          </button>
        </div>
      </div>
      <template v-else-if="item.type === 'action' || item.type === 'narration'">
        <div
          class="line"
          :data-line="item.type"
          :data-line-turn="item.type === 'narration' ? (item.turn ?? undefined) : undefined"
          :data-pending-action="item.pending ? 'true' : null"
        >
          <span class="line-text">{{ item.text }}</span>
          <button
            v-if="item.type === 'action' && item.turn !== undefined"
            type="button"
            class="icon action-edit"
            data-action-edit
            :disabled="item.editDisabled"
            :title="item.editDisabled ? t('play.editUnavailable') : t('play.editAction')"
            :aria-label="item.editDisabled ? t('play.editUnavailable') : t('play.editAction')"
            @click="requestEdit(item)"
          ></button>
          <button
            v-if="lastNarrationTurn(item, index) !== undefined && imageEnabled"
            type="button"
            class="image-generate"
            :data-image-generate="lastNarrationTurn(item, index)"
            @click="requestImage(item, index)"
          >
            {{ isGenerating(item.turn) ? t('play.imageGenerating') : t('play.imageGenerate') }}
          </button>
        </div>
        <div v-if="showsImages(item, index)" class="story-images">
          <img
            v-for="image in imagesOf(item.turn)"
            :key="image.id"
            :data-story-image="item.turn"
            :src="image.src"
            alt=""
          />
        </div>
      </template>
      <article
        v-else-if="item.type === 'trace'"
        class="trace"
        data-trace
        :data-trace-node="item.trace.nodeId"
        :data-trace-turn="item.trace.turn"
      >
        <header class="trace-head">
          <span class="trace-name" data-trace-name>{{ item.trace.nodeName }}</span>
          <span class="muted" data-trace-type>{{ item.trace.nodeType }}</span>
        </header>
        <div class="trace-section">
          <div class="field-label">{{ t('play.tracePrompt') }}</div>
          <div class="mono" data-trace-prompt>{{ item.trace.prompt }}</div>
        </div>
        <div v-if="item.trace.thinking !== ''" class="trace-section">
          <div class="field-label">{{ t('play.traceThinking') }}</div>
          <div class="mono" data-trace-thinking>{{ item.trace.thinking }}</div>
        </div>
        <div v-if="item.trace.toolCalls.length > 0" class="trace-section">
          <div class="field-label">{{ t('play.traceTools') }}</div>
          <div class="mono" data-trace-tools>
            <div v-for="(call, callIndex) in item.trace.toolCalls" :key="callIndex" data-trace-tool>
              {{ call.name }} {{ JSON.stringify(call.args) }}
              <span v-if="call.result !== undefined" class="muted" data-trace-tool-result>
                {{ t('play.traceResult', { result: call.result }) }}
              </span>
            </div>
          </div>
        </div>
        <div v-if="item.trace.output !== ''" class="trace-section">
          <div class="field-label">{{ t('play.traceOutput') }}</div>
          <div class="mono" data-trace-output>{{ item.trace.output }}</div>
        </div>
        <div class="trace-stats">
          <span data-trace-tokens>{{ traceTokens(item.trace.usage) }}</span>
          <span data-trace-tps>
            {{
              item.trace.tps === null
                ? t('play.traceNoTps')
                : t('play.traceTps', { value: item.trace.tps.toFixed(1) })
            }}
          </span>
          <span data-trace-ms>{{ t('play.traceMs', { ms: Math.round(item.trace.durationMs) }) }}</span>
          <span data-trace-retry>
            {{ t('play.traceRetry', { count: Math.max(0, item.trace.attempts.length - 1) }) }}
          </span>
          <span data-trace-preset>{{ t('play.tracePreset', { preset: item.trace.presetId }) }}</span>
        </div>
      </article>
      <div
        v-else-if="item.type === 'turnStats'"
        class="turn-stats"
        data-turn-stats
        :data-turn-stats-turn="item.stats.turn"
      >
        <span data-turn-stats-turn>{{ t('play.statsTurn', { turn: item.stats.turn }) }}</span>
        <span data-turn-stats-tokens>{{ statsTokens(item.stats.usage) }}</span>
        <span data-turn-stats-ms>{{ t('play.statsMs', { ms: Math.round(item.stats.totalMs) }) }}</span>
        <span data-turn-stats-tps>
          {{
            item.stats.tps === null
              ? t('play.statsNoTps')
              : t('play.statsTps', { value: item.stats.tps.toFixed(1) })
          }}
        </span>
        <!-- 这一轮真有 trace 才挂按钮；展开状态按回合号算，收起时卡片根本不在 DOM 里 -->
        <button
          v-if="item.hasDetails"
          type="button"
          data-turn-details-toggle
          :data-details-turn="item.stats.turn"
          :data-on="detailed(item.stats.turn) ? 'true' : 'false'"
          :aria-expanded="detailed(item.stats.turn) ? 'true' : 'false'"
          @click="$emit('toggle-details', item.stats.turn)"
        >
          {{ detailed(item.stats.turn) ? t('play.collapseDetails') : t('play.expandDetails') }}
        </button>
      </div>
    </template>
    <div v-if="generating" class="line generating" data-generating>
      <span>{{ t('play.generating') }}</span>
      <span data-generating-elapsed>
        {{ t('play.generatingElapsed', { seconds: elapsedSeconds }) }}
      </span>
      <!-- 当前回合的详情按钮：第一张 trace 还没到也在（展开后新到的 trace 实时出现） -->
      <button
        v-if="currentTurn !== null"
        type="button"
        data-turn-details-toggle
        :data-details-turn="currentTurn"
        :data-on="currentDetailsExpanded ? 'true' : 'false'"
        :aria-expanded="currentDetailsExpanded ? 'true' : 'false'"
        @click="$emit('toggle-details', currentTurn)"
      >
        {{ currentDetailsExpanded ? t('play.collapseDetails') : t('play.expandDetails') }}
      </button>
      <span
        class="progress-ring"
        data-progress-ring
        :data-progress="progressPercent"
        role="progressbar"
        aria-valuemin="0"
        aria-valuemax="100"
        :aria-valuenow="progressPercent"
        :aria-label="t('play.generatingProgress', { percent: progressPercent })"
        :style="{ '--progress': progressPercent }"
      ></span>
    </div>
    <div v-if="streaming !== ''" class="line" data-line="narration">{{ streaming }}</div>
  </div>
</template>

<style scoped>
.story {
  flex: 1 1 auto;
  min-height: 0;
  min-width: 0;
  overflow: auto;
  padding: 12px 16px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.story-empty {
  margin: 0;
}

.line {
  min-width: 0;
  overflow-wrap: anywhere;
  white-space: pre-wrap;
  font-size: var(--fs1);
  /* 每个故事块之间的虚线分隔：行动与叙事同一版式（左对齐、无气泡底），只有这条线 */
  border-top: 1px dashed var(--line);
  padding-top: 8px;
}

/* action 行多一颗编辑入口：文字仍然占满整行（`textContent` 不变），按钮只占末尾一小格 */
.line[data-line='action'] {
  display: flex;
  gap: 8px;
  align-items: flex-start;
}

.line-text {
  flex: 1 1 auto;
  min-width: 0;
}

/* 编辑入口没有文字：图形走 `::before`，否则行动行的 textContent 会多一个「编辑」 */
.action-edit::before {
  content: '\270e';
  font-size: var(--fs3);
  line-height: 1;
}

/* 就地编辑态：textarea 占满整行（不内缩）、能拖高；重发 / 取消在下面一行 */
.line.editing {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.action-edit-input {
  box-sizing: border-box;
  width: 100%;
  min-height: 120px;
  max-height: 260px;
  padding: 10px 12px;
  resize: vertical;
}

.action-edit-actions {
  justify-content: flex-end;
}

.line[data-line='narration'] {
  color: var(--ink);
}

/* 生图按钮：挂在故事 n 的叙事行里；行动气泡里没有 */
.image-generate {
  margin-left: 8px;
}

/* 已保存的图挂在对应该故事正文之后；同一轮多张并排，按 9:16 显示；旧 3:4 图 contain 不裁切 */
.story-images {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  min-width: 0;
  padding-top: 8px;
  border-top: 1px dashed var(--line);
}

.story-images img {
  display: block;
  width: 240px;
  max-width: 100%;
  height: auto;
  aspect-ratio: 9 / 16;
  object-fit: contain;
  border: 1px solid var(--line);
  border-radius: 8px;
}

/* 「生成中……」：一句状态，不是叙事 —— 用弱一档的颜色，不占 data-line 的钩子。
   同一行里三个东西：文案 / 已用秒数 / 节点进度圈（计时与进度都在文案右侧）。 */
.generating {
  display: flex;
  align-items: center;
  gap: 8px;
  color: var(--ink-soft);
}

/* 节点进度圈：直径 16px 的圆环，accent 从 12 点顺时针铺到 progress%（`--progress` 是 0..100 的整数） */
.progress-ring {
  flex: 0 0 auto;
  width: 16px;
  height: 16px;
  border-radius: 50%;
  background: conic-gradient(var(--accent) calc(var(--progress, 0) * 1%), var(--line) 0);
}

.trace {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 8px 10px;
  border: 1px solid var(--line);
  /* trace 卡片也是块：和故事块之间同一条虚线（保留 accent 左沿与卡片底） */
  border-top: 1px dashed var(--line);
  border-left: 3px solid var(--accent);
  border-radius: 8px;
  background: var(--panel);
}

.trace-head {
  display: flex;
  gap: 8px;
  align-items: baseline;
  min-width: 0;
}

.trace-name {
  font-size: var(--fs2);
  font-weight: 600;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.trace-section {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.mono {
  font-family: ui-monospace, 'Cascadia Mono', Consolas, monospace;
  font-size: var(--fs3);
  color: var(--ink);
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  max-height: 180px;
  overflow: auto;
  background: var(--panel-2);
  border: 1px solid var(--line);
  border-radius: 6px;
  padding: 4px 6px;
}

.trace-stats,
.turn-stats {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 10px;
  min-width: 0;
  font-size: var(--fs3);
  color: var(--ink-soft);
}

/* 读数之间画一道细竖线：一行里几个数各有各的口径，别让人读成一串 */
.trace-stats > span + span,
.turn-stats > span + span {
  padding-left: 10px;
  border-left: 1px solid var(--line);
}

.turn-stats {
  padding-top: 4px;
  border-top: 1px dashed var(--line);
}
</style>
