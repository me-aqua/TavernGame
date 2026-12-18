/**
 * 对话页的手动生图（slice 2）：点故事 n 的「生图」→ 生图节点（独立 LLM 调用）→
 * 每条生图提示词一个本机 sd.cpp 任务（队列语义走 `reduceImageQueue`）→ 轮询 → **整批替换**该故事旧图。
 *
 * 页面只持有这份状态；任务与取消的纯决策在 `core/image.ts`，HTTP 在 `core/image-api.ts`，
 * 提示词组装 / 解析 / 重试在 `core/image-run.ts`。并发提交按故事号挡住，一轮请求全完成 /
 * 失败 / 被离开取消后才把按钮还回「生图」。
 */
import { computed, ref } from 'vue'
import { asAppError } from '../app-context'
import { resolveNodePreset } from '../core/engine'
import { AppError } from '../core/errors'
import { IMAGE_NODE_ID, reduceImageQueue } from '../core/image'
import type { ImageJob, ImageQueueEvent } from '../core/image'
import { cancelImageJob, submitImageJob, waitForImageJob } from '../core/image-api'
import { generateImagePrompts } from '../core/image-run'
import type { Preset, Save } from '../core/types'
import type { Ref } from 'vue'

export interface ImageGenerationOptions {
  save: Ref<Save | null>
  presets: Ref<Preset[]>
  nodePresets: Ref<Record<string, string>>
  error: Ref<AppError | null>
  /** 串行化的存档读改写（页面那把写锁）：给最新存档，返回要写的下一份或 null（不写） */
  updateSave: (mutate: (latest: Save) => Save | null) => Promise<Save | null>
}

/** 手动生图的状态与流程（页面只接线） */
export function useImageGeneration(options: ImageGenerationOptions) {
  /** 已经拿到 sd.cpp job id 的在途 / 排队任务 */
  const jobs = ref<ImageJob[]>([])
  /** 已经点下生图、还没拿到任何 job id 的（LLM 调用 / 提交中） */
  const pendingTurns = ref<Set<number>>(new Set())
  /** 每个故事最多一条在途请求；取消 / 离开时 abort 它（LLM + 轮询一起停） */
  const controllers = new Map<number, AbortController>()

  const generatingTurns = computed(
    () => new Set([...jobs.value.map((job) => job.turn), ...pendingTurns.value]),
  )

  /** 走纯 reducer；返回这次要调取消接口的 job id（按队列顺序） */
  function dispatch(event: ImageQueueEvent): string[] {
    const result = reduceImageQueue(jobs.value, event)
    jobs.value = result.jobs
    return result.cancelJobIds
  }

  /** 调 `POST /sdcpp/v1/jobs/{id}/cancel`；取消失败不吞，但别覆盖已经有的一条错 */
  function cancelJobs(ids: string[], keepalive = false): void {
    for (const jobId of ids) {
      void cancelImageJob(jobId, { keepalive }).catch((cause) => {
        const failure = asAppError(cause)
        if (failure.code !== 'E_ABORTED' && options.error.value === null) options.error.value = failure
      })
    }
  }

  /** 这个故事的 action 还在不在存档事件流里（重发抹掉它之后就别把迟到的图写回去） */
  function storyExists(save: Save, turn: number): boolean {
    let actions = 0
    for (const event of save.events) if (event.type === 'action') actions += 1
    return actions >= turn
  }

  /**
   * 把这一轮新生成的一批图写回当前存档：**替换**该故事旧图（不是追加）。
   * 整批成功后才写；写锁里读最新存档，目标故事被抹掉就不写。
   */
  async function replaceTurnImages(turn: number, srcs: string[]): Promise<void> {
    if (srcs.length === 0) return
    const images = srcs.map((src) => ({ id: crypto.randomUUID(), turn, src }))
    await options.updateSave((latest) => {
      if (!storyExists(latest, turn)) return null
      const kept = (latest.images ?? []).filter((image) => image.turn !== turn)
      return {
        ...latest,
        images: [...kept, ...images],
        updatedAt: new Date().toISOString(),
      }
    })
  }

  /** 这一轮在队列里的 job 全部拿掉（错误清理用；正常取消走 reducer） */
  function clearTurnJobs(turn: number, cancel: boolean): void {
    const ids = jobs.value.filter((job) => job.turn === turn).map((job) => job.jobId)
    jobs.value = jobs.value.filter((job) => job.turn !== turn)
    if (cancel) cancelJobs(ids)
  }

  /**
   * 剧情回合完成 / 失败时把内存里最新的 images 并回新存档：
   * 生图在跑的时候用户还能发下一轮，两边都改同一份存档，图片不能被回合写盘冲掉。
   * 按 turn 整组 latest wins：latest 出现过的轮次，用 latest 的整组替换 next 的同轮旧图。
   */
  function keepLatestImages(next: Save, latest: Save | null): Save {
    if (latest === null || latest.images === undefined || latest.images.length === 0) return next
    const latestTurns = new Set(latest.images.map((image) => image.turn))
    const kept = (next.images ?? []).filter((image) => !latestTurns.has(image.turn))
    return { ...next, images: [...kept, ...latest.images] }
  }

  /** 玩家点故事 n 的「生图」：同一故事有在途请求时直接忽略（防连点重复提交） */
  async function requestImage(turn: number): Promise<void> {
    const current = options.save.value
    const card = current?.cardSnapshot
    const imageNode = card?.imageNode
    if (current === null || card === undefined || imageNode === undefined) return
    if (pendingTurns.value.has(turn) || jobs.value.some((job) => job.turn === turn)) return

    const controller = new AbortController()
    controllers.set(turn, controller)
    pendingTurns.value = new Set([...pendingTurns.value, turn])
    options.error.value = null
    try {
      const preset = resolveNodePreset({
        presets: options.presets.value,
        nodePresets: options.nodePresets.value,
        nodeId: IMAGE_NODE_ID,
      })
      const prompts = await generateImagePrompts({
        card,
        save: current,
        turn,
        imageNode,
        preset,
        signal: controller.signal,
      })
      const submitted: string[] = []
      for (const prompt of prompts) {
        if (controller.signal.aborted) throw new AppError('E_ABORTED')
        const jobId = await submitImageJob(prompt, { signal: controller.signal })
        if (controller.signal.aborted) {
          cancelJobs([jobId])
          throw new AppError('E_ABORTED')
        }
        submitted.push(jobId)
        dispatch({ type: 'image-request', job: { jobId, turn } })
      }
      const produced: string[] = []
      for (const jobId of submitted) {
        if (controller.signal.aborted) throw new AppError('E_ABORTED')
        const urls = await waitForImageJob(jobId, { signal: controller.signal })
        produced.push(...urls)
        jobs.value = jobs.value.filter((job) => job.jobId !== jobId)
      }
      await replaceTurnImages(turn, produced)
    } catch (cause) {
      if (!controller.signal.aborted) {
        options.error.value = asAppError(cause)
        clearTurnJobs(turn, true)
      }
    } finally {
      // 只清自己这一条：迟到的旧请求不许把同一故事新请求的 controller / 生成态删掉
      if (controllers.get(turn) === controller) {
        controllers.delete(turn)
        pendingTurns.value = new Set([...pendingTurns.value].filter((item) => item !== turn))
      }
    }
  }

  /** 发送下一轮故事：不取消任何生图任务 */
  function notifyStorySent(): void {
    dispatch({ type: 'story-sent' })
  }

  /** 重发抹掉第 k 轮及之后：取消这些轮的任务、中止它们的请求并清掉按钮的生成态 */
  function notifyStoriesRemoved(fromTurn: number): void {
    cancelJobs(dispatch({ type: 'stories-removed', fromTurn }))
    for (const [turn, controller] of controllers) {
      if (turn < fromTurn) continue
      controller.abort()
      controllers.delete(turn)
    }
    pendingTurns.value = new Set([...pendingTurns.value].filter((turn) => turn < fromTurn))
  }

  /** 离开对话页（含切存档 / 切卡 / 刷新卸载）：全部取消；卸载那次用 keepalive 送取消请求 */
  function leave(keepalive = false): void {
    cancelJobs(dispatch({ type: 'leave' }), keepalive)
    for (const controller of controllers.values()) controller.abort()
    controllers.clear()
    pendingTurns.value = new Set()
  }

  return {
    generatingTurns,
    requestImage,
    notifyStorySent,
    notifyStoriesRemoved,
    keepLatestImages,
    leave,
  }
}
