/**
 * 独立生图节点的一次调用（2026-12-16 slice 2）：拼提示词 → 调现有模型路径（含 retryCount）→
 * 解析生图提示词 JSON 数组（数组只是返回信封，每个字符串才是发给 MOSS-Image 的 prompt）。
 * 这里不碰本地图片服务（那是 `image-api.ts`）。
 *
 * 历史窗口只走 `imageHistoryWindow`（story n + 最近 N 条行动 + 前 N 条故事）；
 * 状态只读 `imageNode.reads`，用与普通节点同一份状态投影；读到的公共提示词块正文进提示词，
 * `pre-inject` 不进 user 文本、当调用 provider 的 `preInjection`；节点提示词原样放进提示词。
 */
import { t } from '../i18n'
import { PROVIDER_TIMEOUT_MS, startDeadline } from './deadline'
import { AppError } from './errors'
import { imageHistoryWindow } from './image'
import { resolveRefTree, stateLinesOf } from './prompt'
import { PRE_INJECT_PROMPT_ID } from './schema'
import { snapshotForTurn } from './snapshots'
import type { Card, CardImageNode, Preset, Save, TimeMode } from './types'

export interface ImagePromptInput {
  card: Card
  save: Save
  turn: number
  imageNode: CardImageNode
}

/** 生图节点这一轮的完整提示词：公共提示词 → 状态（只读）→ 历史窗口 → 作者节点提示词 → JSON 数组返回格式要求 */
export function buildImagePrompt({ card, save, turn, imageNode }: ImagePromptInput): string {
  const blocks: string[] = []
  // 公共提示词：一块一个标记；正文为空的不留标记。`pre-inject` 不进 user 文本（见 generateImagePrompts）
  for (const prompt of card.prompts) {
    if (prompt.id === PRE_INJECT_PROMPT_ID) continue
    if (imageNode.reads.includes(prompt.id) && prompt.body !== '') {
      blocks.push(`<${t('prompt.publicBlock', { title: prompt.title })}>\n${prompt.body}`)
    }
  }
  // 点历史故事 n 时，状态必须停在那一轮结束（= 第 n+1 轮开始前）；直接读 save.tree 会把
  // 后面几轮的状态带进来。当前最新轮没有下一轮快照，才回退到 save.tree。
  const stateTree = snapshotForTurn(save, turn + 1)?.tree ?? save.tree
  const stateLines = stateLinesOf(card, resolveRefTree(card, stateTree), imageNode.reads)
  if (stateLines.length > 0) blocks.push(`<${t('prompt.stateBlock')}>\n${stateLines.join('\n')}`)

  const history = imageHistoryWindow({ events: save.events, turn, historyTurns: imageNode.historyTurns })
  const lines: string[] = []
  let tag = ''
  for (const entry of history) {
    const nextTag =
      entry.type === 'action'
        ? t('prompt.historyAction', { turn: entry.turn })
        : t('prompt.historyNarration', { turn: entry.turn })
    if (nextTag !== tag) {
      lines.push(`<${nextTag}>`)
      tag = nextTag
    }
    lines.push(entry.text)
  }
  if (lines.length > 0) blocks.push(`<${t('prompt.historyBlock')}>\n${lines.join('\n')}`)

  if (imageNode.prompt !== '') blocks.push(`<${t('prompt.nodeBlock')}>\n${imageNode.prompt}`)
  blocks.push(t('image.promptFormat'))
  return blocks.join('\n\n')
}

function promptListError(detail?: unknown): AppError {
  return new AppError('E_VALIDATION', {
    message: t('error.imagePrompts'),
    nextStep: t('next.imagePrompts'),
    detail,
  })
}

/**
 * 解析模型回的「生图提示词 JSON 数组」。允许整段被 ``` 代码块包住，或前后带一句短话；
 * 数组必须非空、每项都是非空字符串。解析不出来就抛错（**不**拿原文硬当 prompt 用）。
 */
export function parseImagePrompts(text: string): string[] {
  const source = text.trim()
  const fenced = source.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i)
  const candidate = fenced === null ? source : (fenced[1] ?? '').trim()
  const start = candidate.indexOf('[')
  const end = candidate.lastIndexOf(']')
  if (start === -1 || end < start) throw promptListError({ body: source.slice(0, 300) })
  let parsed: unknown
  try {
    parsed = JSON.parse(candidate.slice(start, end + 1))
  } catch (cause) {
    throw promptListError({ body: source.slice(0, 300), cause: String(cause) })
  }
  if (!Array.isArray(parsed) || parsed.length === 0) throw promptListError({ parsed })
  const prompts = parsed.map((item) => (typeof item === 'string' ? item.trim() : ''))
  if (prompts.some((prompt) => prompt === '')) throw promptListError({ parsed })
  return prompts
}

function timeModeOf(card: Card): TimeMode {
  const time = card.state[0]
  return time?.type === 'time' ? (time.timeMode ?? 'year-minute') : 'year-minute'
}

/**
 * 调生图节点（独立于剧情链）：最多 `1 + retryCount` 次尝试，任何一次拿到合法 JSON 数组就返回；
 * 耗尽则抛**最后一次**的错误。mock 预设给确定性的 JSON 数组（测试替身，不发网络）。
 */
export async function generateImagePrompts({
  card,
  save,
  turn,
  imageNode,
  preset,
  signal,
}: ImagePromptInput & { preset: Preset; signal?: AbortSignal }): Promise<string[]> {
  const prompt = buildImagePrompt({ card, save, turn, imageNode })
  const retryCount = imageNode.retryCount ?? 0
  const preInjection = imageNode.reads.includes(PRE_INJECT_PROMPT_ID)
    ? (card.prompts.find((block) => block.id === PRE_INJECT_PROMPT_ID)?.body ?? '')
    : ''
  let lastError: unknown = promptListError({ body: 'no attempt' })
  for (let attempt = 0; attempt <= retryCount; attempt += 1) {
    if (signal?.aborted) throw new AppError('E_ABORTED')
    try {
      let text: string
      if (preset.provider === 'mock') {
        text = JSON.stringify([
          `[mock image] turn ${turn}${imageNode.prompt === '' ? '' : `: ${imageNode.prompt}`}`,
        ])
      } else {
        const deadline = startDeadline(PROVIDER_TIMEOUT_MS)
        try {
          const { callProvider } = await import('./provider')
          const reply = await callProvider({
            preset,
            prompt,
            preInjection,
            tools: [],
            timeMode: timeModeOf(card),
            streaming: false,
            signal,
            deadline,
          })
          text = reply.text
        } finally {
          deadline.clear()
        }
      }
      return parseImagePrompts(text)
    } catch (cause) {
      if (cause instanceof AppError && cause.code === 'E_ABORTED') throw cause
      lastError = cause
      if (attempt === retryCount) throw cause
    }
  }
  throw lastError
}
