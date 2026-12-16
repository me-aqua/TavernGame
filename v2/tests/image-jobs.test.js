/**
 * 本机配图 · 排队 / 取消的决策（2026-12-16 第 2 关 · 纯函数）。
 *
 * 契约：`.team/test/2026-12-16/契约与测试.md` §4。
 *   · 发送下一轮故事 ⇒ 不取消任何在途 / 排队任务；
 *   · 开始另一次生图 ⇒ 追加到队尾，不取消前面的；
 *   · 目标故事被重发抹去（从第 k 轮起）⇒ 只取消目标轮 ≥ k 的任务；
 *   · 离开对话页（含切存档 / 切卡）或刷新 ⇒ 全部取消。
 *
 * 这里只钉纯决策与数据形状（jobId ↔ 目标故事号）；sd.cpp 的真实任务接口不进单测。
 */
import { describe, expect, it } from 'vitest'
import { loadModule } from './support/load.js'

const loadImage = () => loadModule('core/image.ts', () => import('../src/core/image.ts'))
const job = (jobId, turn) => ({ jobId, turn })
const idsOf = (jobs) => jobs.map((item) => item.jobId)

describe('生图队列：请求与发送下一轮', () => {
  it('第一次生图请求 ⇒ 入队，没有取消', async () => {
    const { reduceImageQueue } = await loadImage()
    const result = reduceImageQueue([], { type: 'image-request', job: job('j1', 1) })
    expect(result).toEqual({ jobs: [job('j1', 1)], cancelJobIds: [] })
  })

  it('再次生图 ⇒ 排队（追加到队尾），不取消前一个', async () => {
    const { reduceImageQueue } = await loadImage()
    const first = reduceImageQueue([], { type: 'image-request', job: job('j1', 1) })
    const second = reduceImageQueue(first.jobs, { type: 'image-request', job: job('j2', 2) })
    expect(second).toEqual({ jobs: [job('j1', 1), job('j2', 2)], cancelJobIds: [] })
  })

  it('发送下一轮故事 ⇒ 在途 / 排队任务一个不动、没有取消', async () => {
    const { reduceImageQueue } = await loadImage()
    const jobs = [job('j1', 1), job('j2', 2)]
    const result = reduceImageQueue(jobs, { type: 'story-sent' })
    expect(result).toEqual({ jobs, cancelJobIds: [] })
  })
})

describe('生图队列：取消只来自三种情况', () => {
  it('重发第 k 轮（故事 k 及之后被抹去）⇒ 只取消目标轮 ≥ k 的任务', async () => {
    const { reduceImageQueue } = await loadImage()
    const jobs = [job('j1', 1), job('j2', 2), job('j3', 3)]
    const result = reduceImageQueue(jobs, { type: 'stories-removed', fromTurn: 2 })
    expect(result).toEqual({ jobs: [job('j1', 1)], cancelJobIds: ['j2', 'j3'] })
  })

  it('重发从更早的轮开始 ⇒ 目标轮相同的多个任务一起取消', async () => {
    const { reduceImageQueue } = await loadImage()
    const jobs = [job('j1', 1), job('j2', 1), job('j3', 2)]
    const result = reduceImageQueue(jobs, { type: 'stories-removed', fromTurn: 1 })
    expect(result).toEqual({ jobs: [], cancelJobIds: ['j1', 'j2', 'j3'] })
  })

  it('被抹去的轮之后没有任务 ⇒ 一个都不取消', async () => {
    const { reduceImageQueue } = await loadImage()
    const jobs = [job('j1', 1), job('j2', 2)]
    const result = reduceImageQueue(jobs, { type: 'stories-removed', fromTurn: 5 })
    expect(result).toEqual({ jobs, cancelJobIds: [] })
  })

  it('离开对话页（含切存档 / 切卡 / 刷新）⇒ 全部取消，按队列顺序', async () => {
    const { reduceImageQueue } = await loadImage()
    const jobs = [job('j1', 1), job('j2', 2)]
    const result = reduceImageQueue(jobs, { type: 'leave' })
    expect(result).toEqual({ jobs: [], cancelJobIds: ['j1', 'j2'] })
  })

  it('纯函数：不改入参任务数组', async () => {
    const { reduceImageQueue } = await loadImage()
    const jobs = [job('j1', 1), job('j2', 2)]
    const before = JSON.stringify(jobs)
    reduceImageQueue(jobs, { type: 'leave' })
    expect(JSON.stringify(jobs)).toBe(before)
    expect(idsOf(jobs)).toEqual(['j1', 'j2'])
  })
})
