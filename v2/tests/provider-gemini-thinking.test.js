/**
 * Gemini / 中转的可见思考（第 2 关判据）：**请求形状看 host，`<thought>` 解析看模型名**。
 *
 * 口径（老板报的「中转拿不到思考」）：
 *   · **Google host**（`generativelanguage.googleapis.com` / `aiplatform.googleapis.com`）：
 *     `extra_body.google.thinking_config = { thinking_level, include_thoughts }`，**不发**顶层
 *     `reasoning_effort` —— off ⇒ `low` + `include_thoughts:false`；low / medium / high ⇒ 同名档位 + `true`；
 *   · **第三方 / 中转 host**（任何非 Google 主机，**哪怕 model 叫 `gemini-4-argon`**）：
 *     顶层 `reasoning_effort: none|low|medium|high`，**不发** `extra_body` —— 中转是
 *     OpenAI-compatible，Google 的私有字段它不认；`gemini-4-argon` 另发 OpenRouter 的
 *     `reasoning: { effort }`（`reasoning_effort` 可同时留着做兼容）；
 *   · **回复**：中转的非流式 `choices[0].message.reasoning_content`（别名 `message.reasoning`）⇒
 *     `reply.reasoning`，`reply.text` 只留 `message.content`；`message.reasoning_details` /
 *     `delta.reasoning_details` 数组只把 `reasoning.text` 项的 `text` 拼进去（`reasoning.encrypted`
 *     这类没有 text 的项跳过），`message.content` 是 `{type:'reasoning'|'text'}` 分片时按类型拆；
 *     流式 `delta.reasoning_content` 照旧从原始分片累加（`includeRawChunks`），**不**进 `text` / `onChunk`；
 *   · **`<thought>`**：model 名像 gemini-3/4 时（Google host 或中转都一样）仍由
 *     `extractReasoningMiddleware` 拆进 `reasoning`，流式标签可跨分片；
 *     `extra_content.google.thought:true` 只是可选标记，有它没它解析结果一样；
 *   · **非 Gemini**（gpt-4o 等）：照旧顶层 `reasoning_effort`，且**不发** `extra_body`。
 *
 * 服务商一律是**本机真 HTTP server**（`support/provider-server.js`）：断言读的是实现真发出去的
 * 请求体，全程不联外网。Google 主机名那几条走 `redirectFetch`（只换 origin、其余原样）：
 * 实现必须按 `preset.baseUrl` 的 host 判请求分支，而请求实际落到本机。
 */
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { loadModule } from './support/load.js'
import { jsonReply, sseToolReply, startProviderServer } from './support/provider-server.js'

/** 老板点名的两个 Google 主机（请求走 `extra_body` 的那条路） */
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

/**
 * 一条**非流式**回复，带服务商私有的思考字段：
 * `reasoning_content` 是中转常见的名字，`reasoning` 是它的别名 ——
 * AI SDK 的 chat 响应 schema 两个都不解析，实现必须自己从原始回包里取。
 */
function jsonRelayReply({ text, reasoningContent, reasoning }) {
  return JSON.stringify({
    id: 'chatcmpl-1',
    object: 'chat.completion',
    created: 1,
    model: 'gemini-4-argon',
    choices: [
      {
        index: 0,
        message: {
          role: 'assistant',
          content: text,
          ...(reasoningContent === undefined ? {} : { reasoning_content: reasoningContent }),
          ...(reasoning === undefined ? {} : { reasoning }),
        },
        finish_reason: 'stop',
      },
    ],
    usage: { prompt_tokens: 5, completion_tokens: 3, total_tokens: 8 },
  })
}

/**
 * 一条非流式回包：`message` 里除 `content` 外的字段由用例自己给 ——
 * OpenRouter 的 `reasoning_details`、分片数组的 `content` 都从这里造。
 */
function jsonMessageReply({ content, extra = {} }) {
  return JSON.stringify({
    id: 'chatcmpl-1',
    object: 'chat.completion',
    created: 1,
    model: 'gemini-4-argon',
    choices: [
      {
        index: 0,
        message: { role: 'assistant', content, ...extra },
        finish_reason: 'stop',
      },
    ],
    usage: { prompt_tokens: 5, completion_tokens: 3, total_tokens: 8 },
  })
}

/** Gemini 请求体里的 thinking 那一格（缺了就是 undefined，交给断言去报） */
function thinkingOf(body) {
  return body.extra_body?.google?.thinking_config
}

describe('Google host：thinking_config 进 extra_body，不发顶层 reasoning_effort', () => {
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
    expect(thinkingOf(body), 'Google 的 thinking_config 必须放在 extra_body.google 里').toEqual({
      thinking_level: level,
      include_thoughts: includeThoughts,
    })
    expect(body.reasoning_effort, 'Google host 不许发顶层 reasoning_effort').toBeUndefined()
    expect(body.thinking, 'DeepSeek 专属的 thinking 漏给了 Google').toBeUndefined()
    expect(body.stream, '非流式那条路的 stream 不许被思考字段带坏').toBe(false)
  })

  it.each(GEMINI_HOSTS)('baseUrl host=%s（model 名字不含 gemini-3/4）也按 Google 发', async (host) => {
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
    expect(thinkingOf(body), 'Google host 本身就必须发 thinking_config').toEqual({
      thinking_level: 'medium',
      include_thoughts: true,
    })
    expect(body.reasoning_effort).toBeUndefined()
  })
})

describe('第三方 / 中转 host + gemini 模型：顶层 reasoning_effort，不发 extra_body', () => {
  let server
  afterEach(async () => {
    if (server) await server.close()
    server = null
  })

  it.each([
    ['off', 'none'],
    ['low', 'low'],
    ['medium', 'medium'],
    ['high', 'high'],
  ])('%s ⇒ reasoning_effort=%s（中转按 OpenAI-compatible 发）', async (reasoning, effort) => {
    server = await startProviderServer()
    redirectPort = server.port
    await callWith({
      preset: makePreset({ reasoning, baseUrl: server.localBaseUrl, model: 'gemini-4-argon' }),
      streaming: false,
    })

    const body = server.requests[0].body
    expect(body.reasoning_effort, '中转必须收到顶层 effort，它才回思考正文').toBe(effort)
    expect(body.extra_body, '中转是 OpenAI-compatible，不该收到 Google 的 extra_body').toBeUndefined()
    expect(body.thinking, 'DeepSeek 专属的 thinking 漏给了中转').toBeUndefined()
    expect(body.stream, '非流式那条路的 stream 不许被思考字段带坏').toBe(false)
  })

  it.each(['google/gemini-4-argon', 'google/gemini-3-pro', 'Gemini-4-Argon'])(
    'model=%s 也一样：模型名不是「按 Google 发」的依据',
    async (model) => {
      server = await startProviderServer()
      redirectPort = server.port
      await callWith({
        preset: makePreset({ reasoning: 'medium', baseUrl: server.localBaseUrl, model }),
        streaming: false,
      })

      const body = server.requests[0].body
      expect(body.reasoning_effort, '模型名像 gemini 不是发 extra_body 的理由').toBe('medium')
      expect(body.extra_body, '中转不该收到 Google 专属字段').toBeUndefined()
    },
  )
})

describe('非 Gemini 模型：照旧顶层 reasoning_effort，且不发 extra_body', () => {
  let server
  afterEach(async () => {
    if (server) await server.close()
    server = null
  })

  it('gpt-4o 的 effort 映射与“不发私有字段”都没被改坏', async () => {
    server = await startProviderServer()
    redirectPort = server.port
    await callWith({
      preset: makePreset({ reasoning: 'medium', baseUrl: server.localBaseUrl, model: 'gpt-4o' }),
      streaming: false,
    })

    const body = server.requests[0].body
    expect(body.reasoning_effort, '非 Gemini 的 effort 映射被改坏了').toBe('medium')
    expect(body.extra_body, '非 Gemini 收到了 Google 专属的 extra_body').toBeUndefined()
    expect(body.thinking, 'DeepSeek 专属的 thinking 漏给了通用服务商').toBeUndefined()
  })
})

describe('Google host + gemini：<thought> 拆进 reasoning，text 只留标签外正文', () => {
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

    // 流式那条路的请求体也要是 Google 形状（不是只有非流式分支被接上）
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
})

describe('中转 + gemini：<thought> 仍拆进 reasoning（模型名那条路保留）', () => {
  let server
  afterEach(async () => {
    if (server) await server.close()
    server = null
  })

  it('非流式 JSON：中转回包里的 <thought> 照样拆成 reasoning / text', async () => {
    server = await startProviderServer({
      json: () => jsonReply({ text: '<thought>THINK_RELAY</thought>TEXT_RELAY' }),
    })
    redirectPort = server.port
    const reply = await callWith({
      preset: makePreset({ reasoning: 'medium', baseUrl: server.localBaseUrl, model: 'gemini-4-argon' }),
      streaming: false,
    })

    expect(reply.reasoning, '中转 host 也要按模型名套上 <thought> 中间件').toBe('THINK_RELAY')
    expect(reply.text).toBe('TEXT_RELAY')
  })

  it('流式 SSE：标签跨分片 ⇒ reasoning 取到、onChunk 只有正文；请求体是中转形状', async () => {
    server = await startProviderServer({
      sse: () => sseContent(['<thought>THI', 'NK_SSE</thought>', 'ANSWER_SSE']),
    })
    redirectPort = server.port
    const chunks = []
    const reply = await callWith({
      preset: makePreset({ reasoning: 'medium', baseUrl: server.localBaseUrl, model: 'gemini-4-argon' }),
      streaming: true,
      onChunk: (text) => chunks.push(text),
    })

    // 中转的流式请求也必须是 effort 形状（不是只有非流式分支被接上）
    expect(server.requests[0].body.reasoning_effort, '中转的流式请求要带顶层 effort').toBe('medium')
    expect(server.requests[0].body.extra_body, '中转的流式请求不该带 Google extra_body').toBeUndefined()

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
      preset: makePreset({ reasoning: 'low', baseUrl: server.localBaseUrl, model: 'google/gemini-4-argon' }),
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
      preset: makePreset({ reasoning: 'high', baseUrl: server.localBaseUrl, model: 'google/gemini-4-argon' }),
      streaming: true,
      tools: ['write_state'],
    })

    expect(reply.reasoning).toBe('PLAN_SSE')
    expect(reply.text).toBe('OK_SSE')
    expect(reply.toolCalls).toEqual([{ name: 'write_state', args: { path: '1', value: 'V' } }])
  })
})

describe('中转：非流式 reasoning_content / reasoning 进 reasoning，text 只留 content', () => {
  let server
  afterEach(async () => {
    if (server) await server.close()
    server = null
  })

  it('choices[0].message.reasoning_content ⇒ reply.reasoning；正文只取 message.content', async () => {
    server = await startProviderServer({
      json: () => jsonRelayReply({ text: 'TEXT_RELAY', reasoningContent: 'THINK_RELAY' }),
    })
    redirectPort = server.port
    const onChunk = vi.fn()
    const reply = await callWith({
      preset: makePreset({ reasoning: 'medium', baseUrl: server.localBaseUrl, model: 'gemini-4-argon' }),
      streaming: false,
      onChunk,
    })

    expect(reply.reasoning, '中转的 reasoning_content 必须进 reply.reasoning').toBe('THINK_RELAY')
    expect(reply.text, '正文只能是 message.content，思考不许混进来').toBe('TEXT_RELAY')
    expect(onChunk, '非流式路径不许往界面上吐半截正文').not.toHaveBeenCalled()
  })

  it('choices[0].message.reasoning 别名 ⇒ 同样进 reply.reasoning', async () => {
    server = await startProviderServer({
      json: () => jsonRelayReply({ text: 'TEXT_ALIAS', reasoning: 'THINK_ALIAS' }),
    })
    redirectPort = server.port
    const reply = await callWith({
      preset: makePreset({ reasoning: 'low', baseUrl: server.localBaseUrl, model: 'gemini-4-argon' }),
      streaming: false,
    })

    expect(reply.reasoning, 'message.reasoning 这个别名也要认').toBe('THINK_ALIAS')
    expect(reply.text).toBe('TEXT_ALIAS')
  })
})

describe('中转：流式 reasoning_content 只进 reasoning，不进正文 / onChunk', () => {
  let server
  afterEach(async () => {
    if (server) await server.close()
    server = null
  })

  it('delta.reasoning_content ⇒ reply.reasoning；text / onChunk 只有 content', async () => {
    server = await startProviderServer({
      sse: () =>
        sseFrame({ reasoning_content: 'THINK_STREAM' }) +
        sseFrame({ content: 'ANSWER_STREAM' }) +
        sseFrame({}, 'stop', { prompt_tokens: 4, completion_tokens: 2, total_tokens: 6 }) +
        'data: [DONE]\n\n',
    })
    redirectPort = server.port
    const chunks = []
    const reply = await callWith({
      preset: makePreset({ reasoning: 'high', baseUrl: server.localBaseUrl, model: 'gemini-4-argon' }),
      streaming: true,
      onChunk: (text) => chunks.push(text),
    })

    expect(reply.reasoning, '流式 reasoning_content 必须累加进 reasoning').toBe('THINK_STREAM')
    expect(reply.text, '思考不许混进正文').toBe('ANSWER_STREAM')
    expect(chunks.join(''), 'onChunk 吐了思考').toBe('ANSWER_STREAM')
  })
})

describe('OpenRouter 形状的请求：gemini-4-argon 发 reasoning.effort，gemini-2.5 仍走 reasoning_effort', () => {
  let server
  afterEach(async () => {
    if (server) await server.close()
    server = null
  })

  it('非 Google host + gemini-4-argon + high ⇒ reasoning.effort=high（兼容字段可留），不发 extra_body', async () => {
    server = await startProviderServer()
    redirectPort = server.port
    await callWith({
      preset: makePreset({ reasoning: 'high', baseUrl: server.localBaseUrl, model: 'gemini-4-argon' }),
      streaming: false,
    })

    const body = server.requests[0].body
    expect(body.reasoning, 'OpenRouter 的档位必须放在 reasoning 对象里').toMatchObject({
      effort: 'high',
    })
    // 兼容字段可以有（有的中转只认 reasoning_effort）；有就必须同档，不许比 reasoning 弱
    if (body.reasoning_effort !== undefined) {
      expect(body.reasoning_effort, 'reasoning 与 reasoning_effort 同时在场时档位必须一致').toBe('high')
    }
    expect(body.extra_body, '中转是 OpenAI-compatible，不该收到 Google 的 extra_body').toBeUndefined()
    expect(body.stream, '非流式那条路的 stream 不许被思考字段带坏').toBe(false)
  })

  it('非 Google host + gemini-2.5 + high ⇒ 仍发顶层 reasoning_effort=high（不要求 reasoning 对象）', async () => {
    server = await startProviderServer()
    redirectPort = server.port
    await callWith({
      preset: makePreset({ reasoning: 'high', baseUrl: server.localBaseUrl, model: 'gemini-2.5-pro' }),
      streaming: false,
    })

    const body = server.requests[0].body
    expect(body.reasoning_effort, '2.5 靠顶层 effort 就能拿到思考，不许被 4 的新形状带坏').toBe('high')
    expect(body.extra_body, '中转不该收到 Google 专属字段').toBeUndefined()
  })
})

describe('OpenRouter 形状的回包：reasoning_details / content 分片进 reasoning，正文只留 content', () => {
  let server
  afterEach(async () => {
    if (server) await server.close()
    server = null
  })

  it('非流式 message.reasoning_details 的 reasoning.text ⇒ reply.reasoning，text 只取 content', async () => {
    server = await startProviderServer({
      json: () =>
        jsonMessageReply({
          content: 'TEXT_DETAILS',
          extra: { reasoning_details: [{ type: 'reasoning.text', text: 'THINK_DETAILS' }] },
        }),
    })
    redirectPort = server.port
    const onChunk = vi.fn()
    const reply = await callWith({
      preset: makePreset({ reasoning: 'high', baseUrl: server.localBaseUrl, model: 'gemini-4-argon' }),
      streaming: false,
      onChunk,
    })

    expect(reply.reasoning, 'reasoning_details 里的 reasoning.text 必须进 reply.reasoning').toBe(
      'THINK_DETAILS',
    )
    expect(reply.text, '正文只能是 message.content，思考不许混进来').toBe('TEXT_DETAILS')
    expect(onChunk, '非流式路径不许往界面上吐半截正文').not.toHaveBeenCalled()
  })

  it('流式 delta.reasoning_details 数组 ⇒ reasoning 累加，text / onChunk 只有 content', async () => {
    server = await startProviderServer({
      sse: () =>
        sseFrame({ reasoning_details: [{ type: 'reasoning.text', text: 'THINK_DETAILS_' }] }) +
        sseFrame({
          reasoning_details: [{ type: 'reasoning.text', text: 'SSE' }],
          content: 'ANSWER_DETAILS_SSE',
        }) +
        sseFrame({}, 'stop', { prompt_tokens: 4, completion_tokens: 2, total_tokens: 6 }) +
        'data: [DONE]\n\n',
    })
    redirectPort = server.port
    const chunks = []
    const reply = await callWith({
      preset: makePreset({ reasoning: 'high', baseUrl: server.localBaseUrl, model: 'gemini-4-argon' }),
      streaming: true,
      onChunk: (text) => chunks.push(text),
    })

    expect(reply.reasoning, '流式 reasoning_details 必须逐片累加进 reasoning').toBe('THINK_DETAILS_SSE')
    expect(reply.text, '思考不许混进正文').toBe('ANSWER_DETAILS_SSE')
    expect(chunks.join(''), 'onChunk 吐了思考').toBe('ANSWER_DETAILS_SSE')
  })

  it('非流式 message.content 是 reasoning/text 分片数组 ⇒ reasoning / text 分开', async () => {
    server = await startProviderServer({
      json: () =>
        jsonMessageReply({
          content: [
            { type: 'reasoning', text: 'THINK_PART' },
            { type: 'text', text: 'ANSWER_PART' },
          ],
        }),
    })
    redirectPort = server.port
    const reply = await callWith({
      preset: makePreset({ reasoning: 'high', baseUrl: server.localBaseUrl, model: 'gemini-4-argon' }),
      streaming: false,
    })

    expect(reply.reasoning, 'content 里的 reasoning 分片必须进 reply.reasoning').toBe('THINK_PART')
    expect(reply.text, 'content 里的 text 分片必须原文进 reply.text').toBe('ANSWER_PART')
  })

  it('非流式 reasoning_details 混入无 text 的 encrypted 项 ⇒ 只取 text，不抛错', async () => {
    server = await startProviderServer({
      json: () =>
        jsonMessageReply({
          content: 'TEXT_AFTER_ENCRYPTED',
          extra: {
            reasoning_details: [
              { type: 'reasoning.encrypted', data: 'ENCRYPTED_BLOB', id: 'r0', index: 0 },
              { type: 'reasoning.text', text: 'THINK_AFTER_ENCRYPTED', id: 'r1', index: 1 },
            ],
          },
        }),
    })
    redirectPort = server.port
    const reply = await callWith({
      preset: makePreset({ reasoning: 'high', baseUrl: server.localBaseUrl, model: 'gemini-4-argon' }),
      streaming: false,
    })

    expect(reply.reasoning, 'encrypted 项没有 text，不许拼进 reasoning').toBe('THINK_AFTER_ENCRYPTED')
    expect(reply.text).toBe('TEXT_AFTER_ENCRYPTED')
  })
})
