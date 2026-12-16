/**
 * 本机配图的纯规则（2026-12-16 契约 §1–§4）：生图节点的模型映射 key、图片规格、
 * 历史窗口、排队 / 取消，以及重发时清图。这里不碰网络、不碰界面。
 *
 * 历史窗口与普通链节点的 `historyTurns` **不是同一把尺**：
 * 普通节点是「最近 N 条叙事 + 含当前在内的 N 次行动」；生图节点是
 * 「story n + 最近 N 条行动（n..n-N+1）+ 前 N 条故事（n-1..n-N）」，N=0 只看 story n（不含 action n）。
 */
import type { CardImageNode, SaveEvent, StateElement } from './types'

/** 生图节点在本机模型映射里的保留 key（`tg2.nodeModels[cardId][IMAGE_NODE_ID]`） */
export const IMAGE_NODE_ID = 'image'

/** 9:16 竖构图（576×1024） */
export const IMAGE_SIZE = { width: 576, height: 1024 } as const

/** 窗口里的一条历史：轮号 = action 在完整事件流里的次序（1 基） */
export interface ImageHistoryEntry {
  type: 'action' | 'narration'
  turn: number
  text: string
}

/** 一条在途 / 排队的生图任务：sd.cpp 的 job id ↔ 目标故事 n */
export interface ImageJob {
  jobId: string
  turn: number
}

export type ImageQueueEvent =
  | { type: 'image-request'; job: ImageJob }
  | { type: 'story-sent' }
  | { type: 'stories-removed'; fromTurn: number }
  | { type: 'leave' }

/**
 * 生图节点的历史窗口：输出按时间顺序（同一轮 action 在 narration 前，轮号升序）。
 * 缺失的轮次省略；只认 `<= turn` 的事件；同一轮的多条 narration 全部输出。
 */
export function imageHistoryWindow(input: {
  events: SaveEvent[]
  turn: number
  historyTurns: number
}): ImageHistoryEntry[] {
  const { events, turn, historyTurns } = input
  const entries: ImageHistoryEntry[] = []
  const firstActionTurn = turn - historyTurns + 1
  const firstStoryTurn = turn - historyTurns
  let actionTurn = 0
  for (const event of events) {
    if (event.type === 'action') {
      actionTurn += 1
      if (actionTurn >= firstActionTurn && actionTurn <= turn) {
        entries.push({ type: 'action', turn: actionTurn, text: event.text })
      }
      continue
    }
    if (event.type !== 'narration' || actionTurn === 0) continue
    if (actionTurn >= firstStoryTurn && actionTurn <= turn) {
      entries.push({ type: 'narration', turn: actionTurn, text: event.text })
    }
  }
  return entries
}

/**
 * 排队 / 取消的纯决策。三种取消：目标轮被重发抹去、离开对话页（含切存档 / 切卡）、刷新。
 * 发送下一轮与再次生图都不取消；`cancelJobIds` 按队列顺序。
 */
export function reduceImageQueue(
  jobs: ImageJob[],
  event: ImageQueueEvent,
): { jobs: ImageJob[]; cancelJobIds: string[] } {
  switch (event.type) {
    case 'image-request':
      return { jobs: [...jobs, event.job], cancelJobIds: [] }
    case 'story-sent':
      return { jobs: [...jobs], cancelJobIds: [] }
    case 'stories-removed': {
      const kept = jobs.filter((job) => job.turn < event.fromTurn)
      const canceled = jobs.filter((job) => job.turn >= event.fromTurn)
      return { jobs: kept, cancelJobIds: canceled.map((job) => job.jobId) }
    }
    case 'leave':
      return { jobs: [], cancelJobIds: jobs.map((job) => job.jobId) }
  }
}

/** 重发第 k 轮时清图：只留 `turn < fromTurn` 的图；不改入参 */
export function pruneImagesFromTurn<T extends { turn: number }>(images: T[], fromTurn: number): T[] {
  return images.filter((image) => image.turn < fromTurn)
}

/**
 * 换类型时生图节点的 `reads` 重挂（与链 `reads` 同一把尺：映射到新 code，被改写过的旧 code 也保留）。
 * 没有生图节点的卡原样返回 `undefined`（调用方决定要不要写这一格）。
 */
export function remapImageNodeReads(
  image: CardImageNode | undefined,
  mapping: Map<string, string>,
  created: StateElement[],
): CardImageNode | undefined {
  if (image === undefined || mapping.size === 0) return image
  const createdCodes = new Set(created.map((element) => element.code))
  const reads: string[] = []
  const push = (code: string): void => {
    if (!reads.includes(code)) reads.push(code)
  }
  for (const code of image.reads) {
    const mapped = mapping.get(code)
    if (mapped === undefined) {
      push(code)
      continue
    }
    push(mapped)
    if (createdCodes.has(code)) push(code)
  }
  return { ...image, reads }
}
