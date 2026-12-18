/**
 * 生图与回合写盘竞态（2026-12-18）：第 11 轮写盘用发送时的旧快照合并最新存档。
 * 生图已把第 5 轮整批换成新 3 张 ⇒ keepLatestImages 必须按 turn 整组 latest-wins，
 * 不能按 image.id 求并集把第 5 轮旧 3 张复活。测的是 useImageGeneration 返回的真实函数。
 */
import { describe, expect, it } from 'vitest'
import { ref } from 'vue'
import { makeCard, makeSave, MOCK_PRESET, turnEvents, withImageNode } from './support/fixtures.js'
import { loadModule } from './support/load.js'

const loadGeneration = () =>
  loadModule('composables/useImageGeneration.ts', () => import('../src/composables/useImageGeneration.ts'))

const imageOf = (id, turn) => ({ id, turn, src: `data:image/png;base64,${id}` })

const json = (status, body) =>
  new globalThis.Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })

async function loadKeepLatest() {
  const { useImageGeneration } = await loadGeneration()
  const { keepLatestImages } = useImageGeneration({
    save: ref(null),
    presets: ref([MOCK_PRESET]),
    nodePresets: ref({}),
    error: ref(null),
    updateSave: async () => null,
  })
  return keepLatestImages
}

const snapshot = (value) => JSON.parse(JSON.stringify(value))

describe('keepLatestImages：按轮号整组合并，latest wins', () => {
  it('第 11 轮旧快照（第 5 轮旧 3 图）合并最新存档（第 5 轮新 3 图）⇒ 第 5 轮只剩新 3 张，其他轮原样', async () => {
    const keepLatestImages = await loadKeepLatest()
    const card = makeCard()
    const untouched = [imageOf('keep-2', 2), imageOf('keep-8a', 8), imageOf('keep-8b', 8)]
    const oldTurn5 = [imageOf('old-5a', 5), imageOf('old-5b', 5), imageOf('old-5c', 5)]
    const newTurn5 = [imageOf('new-5a', 5), imageOf('new-5b', 5), imageOf('new-5c', 5)]
    const next = makeSave(card, { id: 's-race', turn: 11, images: [...untouched, ...oldTurn5] })
    const latest = makeSave(card, { id: 's-race', turn: 10, images: [...untouched, ...newTurn5] })
    const beforeNext = snapshot(next)
    const beforeLatest = snapshot(latest)

    const merged = keepLatestImages(next, latest)
    const turn5 = merged.images.filter((image) => image.turn === 5)

    expect(turn5.map((image) => image.id)).toEqual(newTurn5.map((image) => image.id))
    expect(turn5.map((image) => image.src)).toEqual(newTurn5.map((image) => image.src))
    expect(turn5.some((image) => oldTurn5.some((old) => old.id === image.id || old.src === image.src))).toBe(
      false,
    )
    expect(merged.images.filter((image) => image.turn !== 5)).toEqual(untouched)
    expect(merged.images).toHaveLength(untouched.length + 3)
    expect(new Set(merged.images.map((image) => image.id)).size).toBe(merged.images.length)
    expect(merged).toMatchObject({ id: next.id, turn: 11, events: next.events, tree: next.tree })
    expect(next).toEqual(beforeNext)
    expect(latest).toEqual(beforeLatest)
  })

  it('latest 的整组覆盖：同轮新组更少或有相同 id 时，旧图也不能留下来', async () => {
    const keepLatestImages = await loadKeepLatest()
    const card = makeCard()
    const next = makeSave(card, {
      turn: 11,
      images: [imageOf('old-5-only', 5), imageOf('shared-5', 5), imageOf('old-5-extra', 5)],
    })
    const latest = makeSave(card, {
      turn: 10,
      images: [imageOf('shared-5', 5), imageOf('new-5-only', 5)],
    })

    const merged = keepLatestImages(next, latest)
    const turn5 = merged.images.filter((image) => image.turn === 5)

    expect(turn5.map((image) => image.id)).toEqual(['shared-5', 'new-5-only'])
    expect(turn5.map((image) => image.src)).toEqual(latest.images.map((image) => image.src))
    expect(turn5.some((image) => image.id === 'old-5-only' || image.id === 'old-5-extra')).toBe(false)
  })

  it('latest 为 null：不合并，next 的图原样保留', async () => {
    const keepLatestImages = await loadKeepLatest()
    const next = makeSave(makeCard(), {
      turn: 11,
      images: [imageOf('old-5a', 5), imageOf('old-5b', 5), imageOf('old-5c', 5)],
    })

    expect(keepLatestImages(next, null)).toEqual(next)
  })

  it('latest.images 缺省或为空数组：没有轮组可覆盖，next 的图原样保留（不清空）', async () => {
    const keepLatestImages = await loadKeepLatest()
    const card = makeCard()
    const oldTurn5 = [imageOf('old-5a', 5), imageOf('old-5b', 5), imageOf('old-5c', 5)]
    const next = makeSave(card, { turn: 11, images: oldTurn5 })
    const latestWithoutImages = makeSave(card, { turn: 10 })
    expect(latestWithoutImages.images).toBeUndefined()

    expect(keepLatestImages(next, latestWithoutImages)).toEqual(next)
    expect(keepLatestImages(next, { ...latestWithoutImages, images: [] })).toEqual(next)

    const bareNext = makeSave(card, { turn: 11 })
    const bareMerged = keepLatestImages(bareNext, latestWithoutImages)
    expect(bareMerged.images ?? []).toEqual([])
  })

  it('latest 独有的新轮次追加；没有出现在 latest 的轮次保留 next 的图', async () => {
    const keepLatestImages = await loadKeepLatest()
    const card = makeCard()
    const oldTurn5 = [imageOf('old-5a', 5), imageOf('old-5b', 5), imageOf('old-5c', 5)]
    const newTurn7 = [imageOf('new-7a', 7), imageOf('new-7b', 7)]
    const next = makeSave(card, { turn: 11, images: oldTurn5 })
    const latest = makeSave(card, { turn: 10, images: newTurn7 })

    const merged = keepLatestImages(next, latest)
    expect(merged.images.filter((image) => image.turn === 5)).toEqual(oldTurn5)
    expect(merged.images.filter((image) => image.turn === 7)).toEqual(newTurn7)
    expect(merged.images).toHaveLength(oldTurn5.length + newTurn7.length)

    const noImagesNext = makeSave(card, { turn: 11 })
    expect(keepLatestImages(noImagesNext, latest).images).toEqual(newTurn7)
  })
})

describe('页面写锁同序竞态：第 5 轮生图先落盘，第 11 轮再用旧快照合并', () => {
  it('真实 requestImage → replaceTurnImages 写新 3 图，再 keepLatestImages 合并第 11 轮旧快照 ⇒ 第 5 轮只有新 3 张', async () => {
    const { useImageGeneration } = await loadGeneration()
    const card = withImageNode(makeCard(), {
      reads: ['1'],
      historyTurns: 0,
      retryCount: 0,
      prompt: 'NODE_IMAGE_PROMPT',
    })
    const otherTurns = [imageOf('keep-2', 2), imageOf('keep-8a', 8), imageOf('keep-8b', 8)]
    const oldTurn5 = [imageOf('old-5a', 5), imageOf('old-5b', 5), imageOf('old-5c', 5)]
    const oldIds = oldTurn5.map((image) => image.id)
    const events = Array.from({ length: 10 }, (_, index) =>
      turnEvents(index + 1, `ACT_${index + 1}`, `STORY_${index + 1}`),
    ).flat()
    const save = ref(
      makeSave(card, {
        id: 's-race',
        turn: 10,
        events,
        images: [...otherTurns, ...oldTurn5],
      }),
    )
    let writeChain = Promise.resolve()
    const updateSave = (mutate) => {
      const run = async () => {
        const latest = save.value
        if (latest === null) return null
        const next = mutate(latest)
        if (next === null) return null
        save.value = next
        return next
      }
      const result = writeChain.then(run, run)
      writeChain = result.then(
        () => undefined,
        () => undefined,
      )
      return result
    }
    const error = ref(null)
    const generation = useImageGeneration({
      save,
      presets: ref([MOCK_PRESET]),
      nodePresets: ref({}),
      error,
      updateSave,
    })

    const newB64 = ['TkVXNQ==', 'TkVXNg==', 'TkVXNw==']
    const calls = []
    const originalFetch = globalThis.fetch
    globalThis.fetch = async (url) => {
      const target = String(url)
      calls.push(target)
      if (target === 'http://127.0.0.1:1234/sdcpp/v1/img_gen') {
        return json(202, { id: 'job-turn-5', status: 'queued' })
      }
      if (target === 'http://127.0.0.1:1234/sdcpp/v1/jobs/job-turn-5') {
        return json(200, {
          id: 'job-turn-5',
          status: 'completed',
          result: {
            output_format: 'png',
            images: newB64.map((b64_json) => ({ b64_json })),
          },
        })
      }
      throw new Error(`unexpected ${target}`)
    }
    let turnElevenBase
    try {
      const pending = generation.requestImage(5)
      // 用户还没等生图完成就发送第 11 轮：runAction 捕获的 current 仍是旧 3 图。
      turnElevenBase = save.value
      expect(turnElevenBase.images.filter((image) => image.turn === 5)).toEqual(oldTurn5)
      await pending
    } finally {
      globalThis.fetch = originalFetch
    }

    expect(error.value).toBe(null)
    expect(calls).toEqual([
      'http://127.0.0.1:1234/sdcpp/v1/img_gen',
      'http://127.0.0.1:1234/sdcpp/v1/jobs/job-turn-5',
    ])
    const afterImage = save.value.images.filter((image) => image.turn === 5)
    expect(afterImage).toHaveLength(3)
    const newIds = afterImage.map((image) => image.id)
    const newSrcs = afterImage.map((image) => image.src)
    expect(new Set(newIds).size).toBe(3)
    expect(newIds.some((id) => oldIds.includes(id))).toBe(false)
    expect(newSrcs).toEqual(newB64.map((b64) => `data:image/png;base64,${b64}`))

    // runTurn 的 result.save 由发送时的旧快照展开而来：turn 前进到 11，images 仍是旧 3 图。
    const turnElevenResult = {
      ...turnElevenBase,
      turn: 11,
      events: [...turnElevenBase.events, ...turnEvents(11, 'ACT_ELEVEN', 'STORY_ELEVEN')],
    }
    const saved = await updateSave((latest) => generation.keepLatestImages(turnElevenResult, latest))
    expect(saved).not.toBe(null)
    expect(save.value.turn).toBe(11)

    const finalTurn5 = save.value.images.filter((image) => image.turn === 5)
    expect(finalTurn5).toHaveLength(3)
    expect(finalTurn5.map((image) => image.id)).toEqual(newIds)
    expect(finalTurn5.map((image) => image.src)).toEqual(newSrcs)
    expect(finalTurn5.some((image) => oldIds.includes(image.id))).toBe(false)
    expect(save.value.images.filter((image) => image.turn !== 5)).toEqual(otherTurns)
    expect(save.value.images).toHaveLength(otherTurns.length + 3)
  })
})
