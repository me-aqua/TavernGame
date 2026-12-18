/**
 * 本机配图 slice 2 的纯件：提示词解析、请求映射、本机服务状态机（假 fetch，不发网络）。
 */
import { describe, expect, it } from 'vitest'
import { ref } from 'vue'
import { t } from '../src/i18n.ts'
import {
  makeCard,
  makeSave,
  MOCK_PRESET,
  PRE_INJECT_PROMPT,
  turnEvents,
  withImageNode,
  withPreInjection,
} from './support/fixtures.js'
import { loadModule } from './support/load.js'

const loadRun = () => loadModule('core/image-run.ts', () => import('../src/core/image-run.ts'))
const loadApi = () => loadModule('core/image-api.ts', () => import('../src/core/image-api.ts'))
const loadGeneration = () =>
  loadModule('composables/useImageGeneration.ts', () => import('../src/composables/useImageGeneration.ts'))

const json = (status, body) =>
  new globalThis.Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })

async function waitFor(predicate, label) {
  for (let index = 0; index < 200; index += 1) {
    if (predicate()) return
    await Promise.resolve()
  }
  throw new Error(`timeout: ${label}`)
}

function generationSetup() {
  const card = withImageNode(makeCard(), {
    reads: ['1'],
    historyTurns: 0,
    retryCount: 0,
    prompt: 'NODE_IMAGE_PROMPT',
  })
  const save = ref(makeSave(card, { turn: 1, events: turnEvents(1, 'ACT_ONE', 'STORY_ONE') }))
  const presets = ref([MOCK_PRESET])
  const nodePresets = ref({})
  const error = ref(null)
  const updateSave = async (mutate) => {
    const next = mutate(save.value)
    if (next !== null) save.value = next
    return next
  }
  return { card, save, presets, nodePresets, error, updateSave }
}

describe('生图提示词：解析只认 JSON 字符串数组', () => {
  it('纯 JSON 数组 / 代码块包住的数组都能解析，并 trim 每项', async () => {
    const { parseImagePrompts } = await loadRun()
    expect(parseImagePrompts('[" A cat ", "B dog"]')).toEqual(['A cat', 'B dog'])
    expect(parseImagePrompts('```json\n["A cat"]\n```')).toEqual(['A cat'])
    expect(parseImagePrompts('Here you go:\n["A cat"]')).toEqual(['A cat'])
  })

  it('不是数组 / 空数组 / 空字符串 / 非字符串项都抛错（不拿原文兜底）', async () => {
    const { parseImagePrompts } = await loadRun()
    for (const bad of ['a cat', '[]', '{"prompt":"x"}', '[""]', '["x", 1]']) {
      expect(() => parseImagePrompts(bad), bad).toThrow()
    }
  })

  it('数组只是信封：自然语言项原样通过，序列化后的 JSON 布局字符串也只是普通提示词', async () => {
    const { parseImagePrompts } = await loadRun()
    const layout =
      '{"summary":{"caption":"A poster"},"items":[],"bbox_coord_space":"abs_centralized","bbox_format":"yxyx"}'
    expect(parseImagePrompts(JSON.stringify(['a quiet street at dusk', layout]))).toEqual([
      'a quiet street at dusk',
      layout,
    ])
    expect(parseImagePrompts(JSON.stringify([layout]))).toEqual([layout])
  })
})

describe('生图提示词格式：MOSS 默认自然语言，JSON 布局可选', () => {
  it('返回格式说明把 JSON 数组限定为信封，自然语言优先，JSON 布局只在需要精确控制时使用', () => {
    const format = t('image.promptFormat')
    expect(format).toContain('MOSS-Image')
    expect(format).toContain('JSON 字符串数组')
    expect(format).toMatch(/数组只是返回格式/)
    expect(format).toMatch(/优先用自然语言|默认[^。]*自然语言/)
    expect(format).toMatch(/只有需要精确控制文字或物体位置时才使用[^。]*JSON 布局/)
    expect(format).not.toMatch(/默认[^。]*(使用|输出|采用)[^。]*JSON 布局/)
  })

  it('buildImagePrompt 末尾附加同一段 MOSS 返回格式说明', async () => {
    const { buildImagePrompt } = await loadRun()
    const card = withImageNode(makeCard(), {
      reads: ['1'],
      historyTurns: 0,
      prompt: 'A quiet street at dusk',
    })
    const save = makeSave(card, { turn: 1, events: turnEvents(1, 'ACT_ONE', 'STORY_ONE') })
    const prompt = buildImagePrompt({ card, save, turn: 1, imageNode: card.imageNode })
    expect(prompt.endsWith(t('image.promptFormat'))).toBe(true)
    expect(prompt).toContain('A quiet street at dusk')
  })
})

describe('生图请求体：MOSS-Image-SFT、尺寸 576×1024（9:16）、50 步、CFG 3.0', () => {
  it('只发白名单字段', async () => {
    const { imageRequestOf } = await loadApi()
    expect(imageRequestOf('a cat')).toEqual({
      prompt: 'a cat',
      width: 576,
      height: 1024,
      seed: -1,
      batch_count: 1,
      sample_params: { sample_steps: 50, guidance: { txt_cfg: 3.0 } },
    })
  })
})

describe('本机 sd.cpp 客户端（假 fetch）', () => {
  it('提交返回 job id、轮询到完成返回 data URL、取消走 cancel 端点', async () => {
    const { submitImageJob, waitForImageJob, cancelImageJob } = await loadApi()
    const calls = []
    const replies = [
      json(202, { id: 'job-1', status: 'queued' }),
      json(200, { id: 'job-1', status: 'generating' }),
      json(200, {
        id: 'job-1',
        status: 'completed',
        result: { output_format: 'png', images: [{ b64_json: 'AAAA' }] },
      }),
      json(200, { id: 'job-1', status: 'cancelled' }),
    ]
    const fetchFn = async (url, init) => {
      calls.push({ url, init })
      return replies.shift()
    }
    const jobId = await submitImageJob('a cat', { fetchFn })
    expect(jobId).toBe('job-1')
    expect(calls[0].url).toBe('http://127.0.0.1:1234/sdcpp/v1/img_gen')
    expect(calls[0].init.method).toBe('POST')
    expect(calls[0].init.targetAddressSpace).toBe('loopback')
    expect(JSON.parse(calls[0].init.body).prompt).toBe('a cat')

    const urls = await waitForImageJob('job-1', { fetchFn, intervalMs: 0 })
    expect(urls).toEqual(['data:image/png;base64,AAAA'])

    await cancelImageJob('job-1', { fetchFn })
    expect(calls.at(-1).url).toBe('http://127.0.0.1:1234/sdcpp/v1/jobs/job-1/cancel')
    expect(calls.at(-1).init.method).toBe('POST')
  })

  it('failed / cancelled / 非 2xx / 没有 id 都报中文 E_PROVIDER 错误', async () => {
    const { submitImageJob, waitForImageJob } = await loadApi()
    await expect(
      submitImageJob('a cat', { fetchFn: async () => json(500, { error: 'boom' }) }),
    ).rejects.toMatchObject({ code: 'E_PROVIDER' })
    await expect(
      submitImageJob('a cat', { fetchFn: async () => json(202, { status: 'queued' }) }),
    ).rejects.toMatchObject({ code: 'E_PROVIDER' })
    await expect(
      waitForImageJob('job-1', {
        fetchFn: async () => json(200, { id: 'job-1', status: 'failed', error: { message: 'boom' } }),
        intervalMs: 0,
      }),
    ).rejects.toMatchObject({ code: 'E_PROVIDER', message: expect.stringMatching(/[\u4e00-\u9fff]/) })
    await expect(
      waitForImageJob('job-1', {
        fetchFn: async () => json(200, { id: 'job-1', status: 'cancelled' }),
        intervalMs: 0,
      }),
    ).rejects.toMatchObject({ code: 'E_PROVIDER' })
  })
})

describe('生图节点提示词：历史窗口 + 只读状态 + 节点提示词', () => {
  it('点第 3 轮时状态取第 3 轮结束（第 4 轮开始前）的快照，不带第 5 轮状态', async () => {
    const { buildImagePrompt } = await loadRun()
    const card = withImageNode(makeCard(), { reads: ['1'], historyTurns: 1, prompt: 'NODE_IMAGE_PROMPT' })
    const events = [
      ...turnEvents(1, 'ACT_ONE', 'STORY_ONE'),
      ...turnEvents(2, 'ACT_TWO', 'STORY_TWO'),
      ...turnEvents(3, 'ACT_THREE', 'STORY_THREE'),
      ...turnEvents(4, 'ACT_FOUR', 'STORY_FOUR'),
      ...turnEvents(5, 'ACT_FIVE', 'STORY_FIVE'),
    ]
    const snapshot = (turn, value) => ({ turn, tree: { 1: value }, eventCount: (turn - 1) * 2 })
    const save = makeSave(card, {
      turn: 5,
      tree: { 1: 'STATE_AFTER_5' },
      events,
      snapshots: [
        snapshot(1, 'STATE_BEFORE_1'),
        snapshot(2, 'STATE_AFTER_1'),
        snapshot(3, 'STATE_AFTER_2'),
        snapshot(4, 'STATE_AFTER_3'),
        snapshot(5, 'STATE_AFTER_4'),
      ],
    })
    const prompt = buildImagePrompt({ card, save, turn: 3, imageNode: card.imageNode })
    expect(prompt).toContain('STATE_AFTER_3')
    expect(prompt).not.toContain('STATE_AFTER_5')
    expect(prompt).not.toContain('STORY_FIVE')
    expect(prompt).not.toContain('ACT_FIVE')
  })

  it('读到的公共提示词正文进提示词；没读到的正文不进', async () => {
    const { buildImagePrompt } = await loadRun()
    const card = withImageNode(makeCard(), {
      reads: ['pr1'],
      historyTurns: 0,
      prompt: 'NODE_IMAGE_PROMPT',
    })
    const save = makeSave(card, { turn: 1, events: turnEvents(1, 'ACT_ONE', 'STORY_ONE') })
    const prompt = buildImagePrompt({ card, save, turn: 1, imageNode: card.imageNode })
    expect(prompt).toContain('<公共提示词·tone>\nBODY_ONE')
    expect(prompt).not.toContain('BODY_TWO')
  })

  it('pre-inject 在 reads 里也不作为普通公共提示词进 user 提示词（普通块照旧在）', async () => {
    const { buildImagePrompt } = await loadRun()
    const card = withImageNode(withPreInjection(makeCard(), 'IMAGE_PRELUDE_BODY'), {
      reads: ['pr1', PRE_INJECT_PROMPT.id],
      historyTurns: 0,
      prompt: 'NODE_IMAGE_PROMPT',
    })
    const save = makeSave(card, { turn: 1, events: turnEvents(1, 'ACT_ONE', 'STORY_ONE') })
    const prompt = buildImagePrompt({ card, save, turn: 1, imageNode: card.imageNode })
    expect(prompt, '注入正文被拼进了 user 提示词').not.toContain('IMAGE_PRELUDE_BODY')
    expect(prompt, '注入块连公共提示词标记都不该出现').not.toContain(
      t('prompt.publicBlock', { title: PRE_INJECT_PROMPT.title }),
    )
    expect(prompt, '阳性对照：读到的普通块必须在').toContain('BODY_ONE')
  })

  it('N=0 只带 story n；N=1 带 story n-1 + action n + story n；状态只读不写', async () => {
    const { buildImagePrompt } = await loadRun()
    const events = [...turnEvents(1, 'ACT_ONE', 'STORY_ONE'), ...turnEvents(2, 'ACT_TWO', 'STORY_TWO')]
    const card = withImageNode(makeCard(), { reads: ['1'], historyTurns: 0, prompt: 'NODE_IMAGE_PROMPT' })
    const save = makeSave(card, { turn: 2, events })
    const zero = buildImagePrompt({ card, save, turn: 2, imageNode: card.imageNode })
    expect(zero).toContain('STORY_TWO')
    expect(zero).not.toContain('ACT_TWO')
    expect(zero).not.toContain('STORY_ONE')
    expect(zero).toContain('VAL_PLACE_A1')
    expect(zero).toContain('NODE_IMAGE_PROMPT')
    expect(zero).not.toContain('CARD_WRITABLE')
    const one = buildImagePrompt({
      card,
      save,
      turn: 2,
      imageNode: { ...card.imageNode, historyTurns: 1 },
    })
    expect(one).toContain('STORY_ONE')
    expect(one).toContain('ACT_TWO')
    expect(one).toContain('STORY_TWO')
  })

  it('mock 预设返回可解析的提示词数组', async () => {
    const { generateImagePrompts } = await loadRun()
    const card = withImageNode(makeCard(), { reads: ['1'], historyTurns: 0, prompt: 'NODE_IMAGE_PROMPT' })
    const save = makeSave(card, { turn: 1, events: turnEvents(1, 'ACT_ONE', 'STORY_ONE') })
    const prompts = await generateImagePrompts({
      card,
      save,
      turn: 1,
      imageNode: card.imageNode,
      preset: MOCK_PRESET,
    })
    expect(prompts.length).toBeGreaterThan(0)
    expect(prompts.every((prompt) => typeof prompt === 'string' && prompt !== '')).toBe(true)
  })
})

describe('手工生图的取消窗口与请求身份（slice 2 评审修正）', () => {
  it('提交 img_gen 期间被取消：拿到 job id 后立刻取消，生成态不残留', async () => {
    const { useImageGeneration } = await loadGeneration()
    const setup = generationSetup()
    const calls = []
    let releaseSubmit = null
    const originalFetch = globalThis.fetch
    globalThis.fetch = async (url) => {
      calls.push(String(url))
      if (String(url).endsWith('/sdcpp/v1/img_gen')) {
        await new Promise((resolve) => {
          releaseSubmit = resolve
        })
        return json(202, { id: 'job-late', status: 'queued' })
      }
      if (String(url).includes('/sdcpp/v1/jobs/job-late/cancel')) return json(200, {})
      throw new Error(`unexpected ${url}`)
    }
    try {
      const gen = useImageGeneration(setup)
      const pending = gen.requestImage(1)
      await waitFor(() => releaseSubmit !== null, 'submit started')
      gen.notifyStoriesRemoved(1)
      releaseSubmit()
      await pending
      await waitFor(
        () => calls.some((url) => url.includes('/sdcpp/v1/jobs/job-late/cancel')),
        'cancel called',
      )
      expect(gen.generatingTurns.value.size).toBe(0)
    } finally {
      globalThis.fetch = originalFetch
    }
  })

  it('迟到的旧请求不清掉同一故事新请求的生成态', async () => {
    const { useImageGeneration } = await loadGeneration()
    const setup = generationSetup()
    let submitCount = 0
    let releaseFirst = null
    let releaseSecond = null
    const originalFetch = globalThis.fetch
    globalThis.fetch = async (url) => {
      if (String(url).endsWith('/sdcpp/v1/img_gen')) {
        submitCount += 1
        const index = submitCount
        await new Promise((resolve) => {
          if (index === 1) releaseFirst = resolve
          else releaseSecond = resolve
        })
        return json(202, { id: index === 1 ? 'job-a' : 'job-b', status: 'queued' })
      }
      if (String(url).includes('/cancel')) return json(200, {})
      if (String(url).includes('/sdcpp/v1/jobs/job-b')) {
        return json(200, {
          id: 'job-b',
          status: 'completed',
          result: { output_format: 'png', images: [{ b64_json: 'AAAA' }] },
        })
      }
      throw new Error(`unexpected ${url}`)
    }
    try {
      const gen = useImageGeneration(setup)
      const first = gen.requestImage(1)
      await waitFor(() => releaseFirst !== null, 'first submit started')
      gen.notifyStoriesRemoved(1)
      const second = gen.requestImage(1)
      await waitFor(() => releaseSecond !== null, 'second submit started')
      releaseFirst()
      await first
      expect(gen.generatingTurns.value.has(1)).toBe(true)
      releaseSecond()
      await second
      expect(gen.generatingTurns.value.has(1)).toBe(false)
      expect(setup.save.value.images[0]).toMatchObject({
        turn: 1,
        src: 'data:image/png;base64,AAAA',
      })
    } finally {
      globalThis.fetch = originalFetch
    }
  })
})
