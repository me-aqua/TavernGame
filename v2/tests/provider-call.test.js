/**
 * provider 请求体判据：思考档位（BUG A）+ 流式开关（BUG B）。
 *
 * 🔴 本文件钉的接口（实现要按这个形状接）：
 *   · `callProvider({ preset, prompt, tools, timeMode, streaming, onChunk, deadline })`
 *   · `runTurn({ ..., streaming })`（`PlayPage` 默认传 `false`，见 e2e）
 * 两条口径：
 *   · **streaming=false** ⇒ 请求体 `stream:false`（generateText 那条路）：整段回来、不吐 `onChunk`；
 *   · **streaming=true** ⇒ 请求体 `stream:true`（streamText 那条路）：逐段 `onChunk`。
 * 思考档位按 `preset.reasoning` 映射：
 *   · DeepSeek（`api.deepseek.com`）：off ⇒ `thinking:{type:'disabled'}` 且**不许留** `reasoning_effort`；
 *     low/medium/high ⇒ `thinking:{type:'enabled'}` + 合法且单调的 `reasoning_effort`（low|high|max）；
 *   · 通用 OpenAI-compatible：off/low/medium/high ⇒ `reasoning_effort: none|low|medium|high`。
 *
 * 服务商一律用**本地 Node HTTP server**：它把每一份请求体记下来，按 `stream` 决定回 JSON 还是 SSE。
 * 这样断言的是「实现真发出去的那一份请求」，而不是我们自己拼的期望值；全程不联外网。
 *
 * ⚠️ DeepSeek 那一侧要一个**真的** DeepSeek 主机名（实现按 baseUrl 判分支），
 *    所以 `fetch` 被一层只改 origin 的转发器接到本地 server（`redirectFetch`）——
 *    除 host 以外的请求（方法 / 头 / body）原样过去。
 */
import { createServer } from 'node:http'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { makeCard, makeSave, nodeModelsFor } from './support/fixtures.js'
import { loadModule } from './support/load.js'

const DEEPSEEK_HOST = 'api.deepseek.com'
const JSON_TEXT = 'OUT_JSON'
const STREAM_TEXT = 'ALPHABETA'
const JSON_USAGE = { inputTokens: 11, outputTokens: 7, totalTokens: 18 }
const STREAM_USAGE = { inputTokens: 5, outputTokens: 3, totalTokens: 8 }
/** DeepSeek 的 `reasoning_effort` 只认这三档（顺序 = 强弱） */
const DEEPSEEK_EFFORTS = ['low', 'high', 'max']

/** 一帧 SSE（`usage` 挂在收尾帧上，OpenAI 形状里这是允许的） */
function sseFrame(delta, finishReason = null, usage) {
  return `data: ${JSON.stringify({
    id: 'chatcmpl-1',
    object: 'chat.completion.chunk',
    created: 1,
    model: 'fake-model',
    choices: [{ index: 0, delta, finish_reason: finishReason }],
    ...(usage ? { usage } : {}),
  })}\n\n`
}

/** 流式回复：两段正文 + 收尾帧（带 usage） */
function sseBody() {
  return (
    sseFrame({ content: 'ALPHA' }) +
    sseFrame({ content: 'BETA' }) +
    sseFrame({}, 'stop', { prompt_tokens: 5, completion_tokens: 3, total_tokens: 8 }) +
    'data: [DONE]\n\n'
  )
}

/**
 * 非流式回复：正文 + 一个工具调用（工具名按请求体里**实际给了哪些工具**选，
 * 这样同一条 server 既能喂 callProvider 的定向用例，也能喂 runTurn 的四节点回合）。
 */
function jsonBody(body) {
  const names = (body.tools ?? []).map((tool) => tool.function?.name)
  const call = names.includes('advance_time')
    ? { name: 'advance_time', arguments: JSON.stringify({ amount: 1, unit: 'day' }) }
    : names.includes('write_state')
      ? { name: 'write_state', arguments: JSON.stringify({ path: '1', value: JSON_TEXT }) }
      : null
  return JSON.stringify({
    id: 'chatcmpl-1',
    object: 'chat.completion',
    created: 1,
    model: 'fake-model',
    choices: [
      {
        index: 0,
        message: {
          role: 'assistant',
          content: JSON_TEXT,
          ...(call
            ? {
                tool_calls: [
                  {
                    id: 'call_1',
                    type: 'function',
                    function: { name: call.name, arguments: call.arguments },
                  },
                ],
              }
            : {}),
        },
        finish_reason: 'stop',
      },
    ],
    usage: { prompt_tokens: 11, completion_tokens: 7, total_tokens: 18 },
  })
}

/**
 * 本地 mock 服务商：记下每个请求的 body，`stream:true` 回 SSE、其余回 JSON。
 * 返回的 `requests` 是断言用的读数（按请求顺序）。
 */
async function startProviderServer() {
  const requests = []
  const server = createServer((request, response) => {
    let raw = ''
    request.setEncoding('utf8')
    request.on('data', (chunk) => {
      raw += chunk
    })
    request.on('end', () => {
      const body = JSON.parse(raw)
      requests.push({ url: request.url, headers: request.headers, body })
      if (body.stream === true) {
        response.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' })
        response.end(sseBody())
        return
      }
      response.writeHead(200, { 'content-type': 'application/json' })
      response.end(jsonBody(body))
    })
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const port = server.address().port
  return {
    requests,
    port,
    localBaseUrl: `http://127.0.0.1:${port}/v1`,
    close: async () => {
      server.closeAllConnections()
      await new Promise((resolve) => server.close(resolve))
    },
  }
}

/** 真 DeepSeek 主机名 → 本地 server 的转发器（只改 origin；其余原样） */
let redirectPort = 0
const realFetch = globalThis.fetch
function redirectFetch(input, init) {
  const raw = typeof input === 'string' ? input : input instanceof globalThis.URL ? input.href : input.url
  const origin = `https://${DEEPSEEK_HOST}`
  const target = raw.startsWith(`${origin}/`) ? raw.replace(origin, `http://127.0.0.1:${redirectPort}`) : raw
  return realFetch(target, init)
}

beforeAll(() => {
  // 先打桩再加载 provider：AI SDK 发请求时才读全局 fetch，但先把桩装好更稳
  vi.stubGlobal('fetch', redirectFetch)
})

afterAll(() => {
  vi.unstubAllGlobals()
})

/** 一个预设（provider 真路径；Key 填了才会走到网络那一步） */
function makePreset({ reasoning, baseUrl }) {
  return {
    id: `p-${reasoning}`,
    name: 'provider',
    provider: 'openai-compatible',
    baseUrl,
    model: 'fake-model',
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

/** 调一次 provider：返回回复 + 服务商收到的那份请求体 */
async function callWith({ preset, streaming, onChunk, tools = [] }) {
  const { callProvider } = await loadProvider()
  const reply = await callProvider({
    preset,
    prompt: 'PROMPT_ONE',
    tools,
    timeMode: 'year-minute',
    streaming,
    onChunk,
    deadline: deadlineOf(),
  })
  return reply
}

describe('provider 请求体：流式开关（BUG B）', () => {
  let server
  afterEach(async () => {
    if (server) await server.close()
    server = null
  })

  it.each([false, true])('streaming=%s 时请求体 stream 与它一致；两条路都回正文', async (streaming) => {
    server = await startProviderServer()
    redirectPort = server.port
    const reply = await callWith({
      preset: makePreset({ reasoning: 'off', baseUrl: `https://${DEEPSEEK_HOST}/v1` }),
      streaming,
    })
    expect(server.requests).toHaveLength(1)
    expect(server.requests[0].body.stream, '请求体里的 stream 必须跟着设置走').toBe(streaming)
    expect(reply.text).toBe(streaming ? STREAM_TEXT : JSON_TEXT)
  })

  it('streaming=false：整段回来时才收尾，onChunk 一次都不许调', async () => {
    server = await startProviderServer()
    redirectPort = server.port
    const onChunk = vi.fn()
    const reply = await callWith({
      preset: makePreset({ reasoning: 'off', baseUrl: `https://${DEEPSEEK_HOST}/v1` }),
      streaming: false,
      onChunk,
      tools: ['write_state'],
    })
    expect(onChunk, '非流式路径还在往界面上吐半截正文').not.toHaveBeenCalled()
    expect(reply.text).toBe(JSON_TEXT)
    expect(reply.toolCalls).toEqual([{ name: 'write_state', args: { path: '1', value: JSON_TEXT } }])
    expect(reply.usage).toEqual(JSON_USAGE)
    expect(reply.reasoning, '服务商没给思考时只能是空串（不许编）').toBe('')
  })

  it('streaming=true：逐段 onChunk，正文 / 用量与流式收尾都在', async () => {
    server = await startProviderServer()
    redirectPort = server.port
    const chunks = []
    const reply = await callWith({
      preset: makePreset({ reasoning: 'off', baseUrl: `https://${DEEPSEEK_HOST}/v1` }),
      streaming: true,
      onChunk: (text) => chunks.push(text),
    })
    expect(chunks, '流式增量没有逐段回调').toEqual(['ALPHA', 'BETA'])
    expect(reply.text).toBe(STREAM_TEXT)
    expect(reply.usage).toEqual(STREAM_USAGE)
    expect(reply.toolCalls).toEqual([])
  })
})

describe('provider 请求体：思考档位（BUG A）', () => {
  let server
  afterEach(async () => {
    if (server) await server.close()
    server = null
  })

  it.each([false, true])(
    'DeepSeek + off（streaming=%s）：thinking disabled、且不留可复燃的 reasoning_effort',
    async (streaming) => {
      server = await startProviderServer()
      redirectPort = server.port
      await callWith({
        preset: makePreset({ reasoning: 'off', baseUrl: `https://${DEEPSEEK_HOST}/v1` }),
        streaming,
      })
      const body = server.requests[0].body
      expect(body.thinking, 'DeepSeek 关思考必须显式 thinking:{type:"disabled"}').toEqual({
        type: 'disabled',
      })
      expect(body.reasoning_effort, 'off 还留着 reasoning_effort —— 它会重新点亮思考').toBeUndefined()
    },
  )

  it('DeepSeek + low/medium/high：thinking enabled，reasoning_effort 只用 low|high|max 且单调', async () => {
    server = await startProviderServer()
    redirectPort = server.port
    const ranks = []
    for (const [index, level] of ['low', 'medium', 'high'].entries()) {
      await callWith({
        preset: makePreset({ reasoning: level, baseUrl: `https://${DEEPSEEK_HOST}/v1` }),
        streaming: false,
      })
      const body = server.requests[index].body
      expect(body.thinking, `${level}：DeepSeek 开思考要 thinking:{type:"enabled"}`).toEqual({
        type: 'enabled',
      })
      expect(DEEPSEEK_EFFORTS, `${level}：reasoning_effort 超出 DeepSeek 允许的档位`).toContain(
        body.reasoning_effort,
      )
      ranks.push(DEEPSEEK_EFFORTS.indexOf(body.reasoning_effort))
    }
    expect(ranks, 'low → medium → high 的档位不许倒挂').toEqual([...ranks].sort((a, b) => a - b))
  })

  it.each([
    ['off', 'none'],
    ['low', 'low'],
    ['medium', 'medium'],
    ['high', 'high'],
  ])('通用服务商 + %s：reasoning_effort=%s（不发 DeepSeek 专属字段）', async (level, effort) => {
    server = await startProviderServer()
    redirectPort = server.port
    await callWith({
      preset: makePreset({ reasoning: level, baseUrl: server.localBaseUrl }),
      streaming: false,
    })
    const body = server.requests[0].body
    expect(body.reasoning_effort, `${level} 的映射不对`).toBe(effort)
    expect(body.thinking, 'DeepSeek 专属的 thinking 漏给了通用服务商').toBeUndefined()
    expect(body.stream).toBe(false)
  })

  it.each(['off', 'low', 'medium', 'high'])(
    '通用服务商 + %s + streaming=true：stream:true 且照旧带 effort',
    async (level) => {
      server = await startProviderServer()
      redirectPort = server.port
      await callWith({
        preset: makePreset({ reasoning: level, baseUrl: server.localBaseUrl }),
        streaming: true,
      })
      const body = server.requests[0].body
      expect(body.stream).toBe(true)
      expect(['none', 'low', 'medium', 'high']).toContain(body.reasoning_effort)
      expect(body.thinking).toBeUndefined()
    },
  )
})

describe('runTurn：思考 / 流式 / 用量在回合里保持一致', () => {
  let server
  afterEach(async () => {
    if (server) await server.close()
    server = null
  })

  /** 跑一回合的夹具：四个节点全部指向同一个真预设 */
  async function runRealTurn({ reasoning, streaming, onEvent }) {
    const { runTurn } = await loadModule('core/engine.ts', () => import('../src/core/engine.ts'))
    const card = makeCard()
    const preset = makePreset({ reasoning, baseUrl: `https://${DEEPSEEK_HOST}/v1` })
    return runTurn({
      card,
      save: makeSave(card),
      presets: [preset],
      nodePresets: nodeModelsFor(card, preset.id),
      action: 'act one',
      streaming,
      onEvent,
    })
  }

  it('off + streaming=false：四个节点都发 stream:false，trace.thinking 是空串（不是编出来的）', async () => {
    server = await startProviderServer()
    redirectPort = server.port
    const events = []
    const result = await runRealTurn({
      reasoning: 'off',
      streaming: false,
      onEvent: (event) => events.push(event),
    })

    expect(server.requests, '四个节点各一次调用').toHaveLength(4)
    for (const request of server.requests) {
      expect(request.body.stream).toBe(false)
      expect(request.body.thinking).toEqual({ type: 'disabled' })
      expect(request.body.reasoning_effort).toBeUndefined()
    }
    const chunks = events.filter((event) => event.type === 'chunk')
    expect(chunks, '非流式回合不许有 chunk 事件（那会喂出半截正文）').toEqual([])

    const traces = result.events.filter((event) => event.type === 'trace').map((event) => event.detail)
    expect(traces).toHaveLength(4)
    for (const trace of traces) expect(trace.thinking, '没有思考却编出了思考').toBe('')
    const output = traces.find((trace) => trace.nodeType === 'output')
    expect(output.output).toBe(JSON_TEXT)
    expect(output.usage).toEqual(JSON_USAGE)
    expect(result.events.filter((event) => event.type === 'narration').map((event) => event.text)).toEqual([
      JSON_TEXT,
    ])
    const stats = result.events.find((event) => event.type === 'turnStats').detail
    expect(stats.usage.totalTokens, '非流式路径的 usage 要累加进回合合计').toBe(72)
  })

  it('off + streaming=true：chunk 事件逐段到，正文与用量收尾照旧', async () => {
    server = await startProviderServer()
    redirectPort = server.port
    const events = []
    const result = await runRealTurn({
      reasoning: 'off',
      streaming: true,
      onEvent: (event) => events.push(event),
    })

    for (const request of server.requests) expect(request.body.stream).toBe(true)
    const chunks = events.filter((event) => event.type === 'chunk').map((event) => event.text)
    expect(chunks.join(''), '流式回合必须把增量逐段发出来').toBe(STREAM_TEXT)
    const output = result.events
      .filter((event) => event.type === 'trace')
      .map((event) => event.detail)
      .find((trace) => trace.nodeType === 'output')
    expect(output.output).toBe(STREAM_TEXT)
    expect(output.usage).toEqual(STREAM_USAGE)
    expect(output.thinking).toBe('')
    expect(result.events.find((event) => event.type === 'narration').text).toBe(STREAM_TEXT)
  })
})
