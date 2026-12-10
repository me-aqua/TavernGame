/**
 * Gemini 4 Argon 的可见思考（第 2 关判据）：请求形状 + 回复里的 `<thought>` 解析。
 *
 * 口径（组长决定，随本票派工卡）：
 *   · **认定 Gemini**：`preset.model` 匹配 `/gemini-(3|4)/i`，或 baseUrl 的 host 是
 *     `generativelanguage.googleapis.com` / `aiplatform.googleapis.com`；别的预设不许按 Gemini 处理；
 *   · **请求**：Gemini **不许**有顶层 `reasoning_effort`；发
 *     `extra_body.google.thinking_config = { thinking_level, include_thoughts }`：
 *     low / medium / high ⇒ 同名 `thinking_level` + `include_thoughts:true`；
 *     off ⇒ `thinking_level:'low'` + `include_thoughts:false`（Gemini 4 不能真的关思考）；
 *   · **回复**：content 里的 `<thought>…</thought>` 拆出来 —— `reply.reasoning` = 标签内文、
 *     `reply.text` = 标签外的正文；流式 `onChunk` 只拿正文（不许带标签，也不许把思考吐上屏）。
 *     `extra_content.google.thought:true` 是可选标记，有它时解析结果不变；
 *   · **非 Gemini**：照旧顶层 `reasoning_effort`，且**不发** `extra_body`。
 *
 * 服务商一律是**本机真 HTTP server**（`support/provider-server.js`），用自定义 `json` / `sse`
 * 回包；断言读的是实现**真发出去**的请求体，全程不联外网。
 * Google 主机名那几条走 `redirectFetch`（只换 origin、其余原样）：实现必须按 `preset.baseUrl`
 * 的 host 判分支，而请求实际落到本机。
 */
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { loadModule } from './support/load.js'
import { jsonReply, sseToolReply, startProviderServer } from './support/provider-server.js'

/** 组长点名的两个 Google 主机（按 host 认定 Gemini 的第二条路） */
const GEMINI_HOSTS = ['generativelanguage.googleapis.com', 'aiplatform.googleapis.com']

const realFetch = globalThis.fetch
let redirectPort = 0

function redirectFetch(input, init) {
  const raw = typeof input === 'string' ? input : input instanceof globalThis.URL ? input.href : input.url
  const target = GEMINI_HOSTS.reduce(
    (url, host) => url.replace(`https://${host}`, `http://127.0.0.1:${redirectPort}`),
    raw,
  )
  return realFetch(target, init)
}

beforeAll(() => {
  // 先打桩再加载 provider：AI SDK 发请求时才读全局 fetch，但先装好更稳
  vi.stubGlobal('fetch', redirectFetch)
})

afterAll(() => {
  vi.unstubAllGlobals()
})

/** 一个走真 provider 的预设（Key 填了才会走到网络那一步） */
function makePreset({ reasoning, baseUrl, model }) {
  return {
    id: `p-${reasoning}`,
    name: 'gemini',
    provider: 'openai-compatible',
    baseUrl,
    model,
    apiKey: 'test-key',
    reasoning,
  }
}

/** 引擎会起的那颗 deadline 的桩（本文件不需要真超时） */
function deadlineOf() {
  const controller = new globalThis.AbortController()
  return { signal: controller.signal, expired: () => false, clear: () => {} }
}

const loadProvider = () => loadModule('core/provider.ts', () => import('../src/core/provider.ts'))

/** 调一次 provider；服务商收到的请求体从 `server.requests` 读 */
async function callWith({ preset, streaming, onChunk, tools = [] }) {
  const { callProvider } = await loadProvider()
  return callProvider({
    preset,
    prompt: 'PROMPT_ONE',
    tools,
    timeMode: 'year-minute',
    streaming,
    onChunk,
    deadline: deadlineOf(),
  })
}

/** 一帧 OpenAI 形状的 SSE（`extra_content` 是 Google 的可选标记，可加在 delta 上） */
function sseFrame(delta, finishReason = null, usage) {
  return `data: ${JSON.stringify({
    id: 'chatcmpl-1',
    object: 'chat.completion.chunk',
    created: 1,
    model: 'gemini-4-argon',
    choices: [{ index: 0, delta, finish_reason: finishReason }],
    ...(usage ? { usage } : {}),
  })}\n\n`
}

/** 把若干段正文分片拼成一条 SSE；最后补收尾帧与 `[DONE]` */
function sseContent(contents) {
  return (
    contents.map((content) => sseFrame({ content })).join('') +
    sseFrame({}, 'stop', { prompt_tokens: 4, completion_tokens: 2, total_tokens: 6 }) +
    'data: [DONE]\n\n'
  )
}

/** Gemini 请求体里的 thinking 那一格（缺了就是 undefined，交给断言去报） */
function thinkingOf(body) {
  return body.extra_body?.google?.thinking_config
}

describe('Gemini 请求：thinking_config 进 extra_body，不发顶层 reasoning_effort', () => {
  let server
  afterEach(async () => {
    if (server) await server.close()
    server = null
  })

  it.each([
    ['off', 'low', false],
    ['low', 'low', true],
    ['medium', 'medium', true],
    ['high', 'high', true],
  ])('%s ⇒ thinking_level=%s、include_thoughts=%s', async (reasoning, level, includeThoughts) => {
    server = await startProviderServer()
    redirectPort = server.port
    await callWith({
      preset: makePreset({
        reasoning,
        baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
        model: 'gemini-4-argon',
      }),
      streaming: false,
    })

    const body = server.requests[0].body
    expect(thinkingOf(body), 'Gemini 的 thinking_config 必须放在 extra_body.google 里').toEqual({
      thinking_level: level,
      include_thoughts: includeThoughts,
    })
    expect(body.reasoning_effort, 'Gemini 不许发顶层 reasoning_effort').toBeUndefined()
    expect(body.thinking, 'DeepSeek 专属的 thinking 漏给了 Gemini').toBeUndefined()
    expect(body.stream, '非流式那条路的 stream 不许被思考字段带坏').toBe(false)
  })

  it.each(GEMINI_HOSTS)('baseUrl host=%s（model 名字不含 gemini-3/4）也按 Gemini 处理', async (host) => {
    server = await startProviderServer()
    redirectPort = server.port
    await callWith({
      preset: makePreset({
        reasoning: 'medium',
        baseUrl: `https://${host}/v1beta/openai`,
        model: 'not-a-gemini-name',
      }),
      streaming: false,
    })

    const body = server.requests[0].body
    expect(thinkingOf(body), 'Google 主机名必须按 Gemini 发 thinking_config').toEqual({
      thinking_level: 'medium',
      include_thoughts: true,
    })
    expect(body.reasoning_effort).toBeUndefined()
  })

  it.each(['google/gemini-4-argon', 'google/gemini-3-pro', 'Gemini-4-Argon'])(
    '第三方 baseUrl + model=%s 也按 Gemini 处理',
    async (model) => {
      server = await startProviderServer()
      redirectPort = server.port
      await callWith({
        preset: makePreset({ reasoning: 'medium', baseUrl: server.localBaseUrl, model }),
        streaming: false,
      })

      const body = server.requests[0].body
      expect(thinkingOf(body), '第三方 host 上的 gemini-4 模型也要发 thinking_config').toEqual({
        thinking_level: 'medium',
        include_thoughts: true,
      })
      expect(body.reasoning_effort, '按 Gemini 处理时不许再发顶层 effort').toBeUndefined()
    },
  )

  it('非 Gemini（gpt-4o）照旧顶层 reasoning_effort，且不发 extra_body', async () => {
    server = await startProviderServer()
    redirectPort = server.port
    await callWith({
      preset: makePreset({ reasoning: 'medium', baseUrl: server.localBaseUrl, model: 'gpt-4o' }),
      streaming: false,
    })

    const body = server.requests[0].body
    expect(body.reasoning_effort, '非 Gemini 的 effort 映射被改坏了').toBe('medium')
    expect(body.extra_body, '非 Gemini 收到了 Gemini 专属的 extra_body').toBeUndefined()
    expect(body.thinking, 'DeepSeek 专属的 thinking 漏给了通用服务商').toBeUndefined()
  })
})

describe('Gemini 回复：<thought> 拆进 reasoning，text 只留标签外正文', () => {
  let server
  afterEach(async () => {
    if (server) await server.close()
    server = null
  })

  it('非流式 JSON：前后都有正文 ⇒ text 拼回标签外、reasoning 是标签内文', async () => {
    server = await startProviderServer({
      json: () => jsonReply({ text: 'BEFORE<thought>THINK_JSON</thought>AFTER' }),
    })
    redirectPort = server.port
    const onChunk = vi.fn()
    const reply = await callWith({
      preset: makePreset({
        reasoning: 'medium',
        baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
        model: 'gemini-4-argon',
      }),
      streaming: false,
      onChunk,
    })

    expect(reply.text, '标签外的前后正文都要留下').toBe('BEFOREAFTER')
    expect(reply.reasoning).toBe('THINK_JSON')
    expect(onChunk, '非流式路径不许往界面上吐半截正文').not.toHaveBeenCalled()
  })

  it('非流式 JSON：思考与工具调用同时出现时两样都保留', async () => {
    server = await startProviderServer({
      json: () =>
        jsonReply({
          text: '<thought>PLAN_JSON</thought>OK_JSON',
          call: { name: 'write_state', args: { path: '1', value: 'V' } },
        }),
    })
    redirectPort = server.port
    const reply = await callWith({
      preset: makePreset({
        reasoning: 'high',
        baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
        model: 'gemini-4-argon',
      }),
      streaming: false,
      tools: ['write_state'],
    })

    expect(reply.reasoning).toBe('PLAN_JSON')
    expect(reply.text).toBe('OK_JSON')
    expect(reply.toolCalls).toEqual([{ name: 'write_state', args: { path: '1', value: 'V' } }])
  })

  it('流式 SSE：标签跨分片（<thought>THI | NK_SSE</thought> | ANSWER_SSE）⇒ onChunk 只有正文', async () => {
    server = await startProviderServer({
      sse: () => sseContent(['<thought>THI', 'NK_SSE</thought>', 'ANSWER_SSE']),
    })
    redirectPort = server.port
    const chunks = []
    const reply = await callWith({
      preset: makePreset({
        reasoning: 'medium',
        baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
        model: 'gemini-4-argon',
      }),
      streaming: true,
      onChunk: (text) => chunks.push(text),
    })

    // 流式那条路的请求体也要是 Gemini 形状（不是只有非流式分支被接上）
    expect(thinkingOf(server.requests[0].body)).toEqual({
      thinking_level: 'medium',
      include_thoughts: true,
    })
    expect(server.requests[0].body.reasoning_effort).toBeUndefined()

    expect(reply.reasoning).toBe('THINK_SSE')
    expect(reply.text).toBe('ANSWER_SSE')
    const streamed = chunks.join('')
    expect(streamed, 'onChunk 把思考 / 标签吐上屏了').toBe('ANSWER_SSE')
    for (const chunk of chunks) expect(chunk, `分片里还带标签：${chunk}`).not.toContain('<')
  })

  it('流式 SSE：</thought> 与正文落在同一分片 ⇒ 正文后半段不许丢', async () => {
    server = await startProviderServer({
      sse: () => sseContent(['<thought>THI', 'NK_SSE</thought>ANSWER_SSE']),
    })
    redirectPort = server.port
    const chunks = []
    const reply = await callWith({
      preset: makePreset({
        reasoning: 'low',
        baseUrl: server.localBaseUrl,
        model: 'google/gemini-4-argon',
      }),
      streaming: true,
      onChunk: (text) => chunks.push(text),
    })

    expect(reply.reasoning).toBe('THINK_SSE')
    expect(reply.text).toBe('ANSWER_SSE')
    expect(chunks.join('')).toBe('ANSWER_SSE')
  })

  it('流式 SSE：delta 带 extra_content.google.thought:true 时解析结果不变', async () => {
    server = await startProviderServer({
      sse: () =>
        sseFrame({ content: '<thought>THI', extra_content: { google: { thought: true } } }) +
        sseFrame({ content: 'NK_SSE</thought>' }) +
        sseFrame({ content: 'ANSWER_SSE' }) +
        sseFrame({}, 'stop', { prompt_tokens: 4, completion_tokens: 2, total_tokens: 6 }) +
        'data: [DONE]\n\n',
    })
    redirectPort = server.port
    const chunks = []
    const reply = await callWith({
      preset: makePreset({
        reasoning: 'medium',
        baseUrl: server.localBaseUrl,
        model: 'google/gemini-4-argon',
      }),
      streaming: true,
      onChunk: (text) => chunks.push(text),
    })

    expect(reply.reasoning, '可选标记在场时思考仍要完整取到').toBe('THINK_SSE')
    expect(reply.text).toBe('ANSWER_SSE')
    expect(chunks.join('')).toBe('ANSWER_SSE')
  })

  it('流式 SSE：思考 + 工具调用同时出现时两样都保留', async () => {
    server = await startProviderServer({
      sse: () =>
        sseToolReply(
          { name: 'write_state', args: { path: '1', value: 'V' } },
          '<thought>PLAN_SSE</thought>OK_SSE',
        ),
    })
    redirectPort = server.port
    const reply = await callWith({
      preset: makePreset({
        reasoning: 'high',
        baseUrl: server.localBaseUrl,
        model: 'google/gemini-4-argon',
      }),
      streaming: true,
      tools: ['write_state'],
    })

    expect(reply.reasoning).toBe('PLAN_SSE')
    expect(reply.text).toBe('OK_SSE')
    expect(reply.toolCalls).toEqual([{ name: 'write_state', args: { path: '1', value: 'V' } }])
  })
})
