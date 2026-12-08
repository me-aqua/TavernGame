/**
 * 流式按预设（第 2 关判据）。
 *
 * 口径：`.team/leader/2026-12-08/定形-流式按预设.md`
 *   · `preset.streaming` 是布尔 ⇒ 这个节点**只看预设**；
 *   · 预设缺这一格（旧预设 / 旧存档）⇒ 回退 `runTurn({ streaming })`（旧全局设置那条路）；
 *   · output 节点只有在生效值是 true 时才有 chunk；**每个节点**发出去的请求体 `stream`
 *     都跟着该节点自己的生效值走。
 *
 * 两把尺子各量一半（缺一条都不算验过）：
 *   · `provider:'mock'` —— chunk 事件（mock 只在拿到 `onChunk` 时才切块，没有 chunk 就是没流式）；
 *   · 本地 HTTP 服务商 —— 四个节点**实际发出去**的请求体 `stream`（mock 不发请求，这一格量不到）。
 *     断言的是服务商收到的请求，不是我们自己拼的期望值；全程不联外网。
 */
import { createServer } from 'node:http'
import { afterEach, describe, expect, it } from 'vitest'
import { collect, makeCard, makeSave, MOCK_PRESET, nodeModelsFor } from './support/fixtures.js'
import { loadModule } from './support/load.js'

const loadEngine = () => loadModule('core/engine.ts', () => import('../src/core/engine.ts'))

const JSON_TEXT = 'OUT_JSON'
const STREAM_TEXT = 'ALPHABETA'

/** 流式开的预设（mock）：缺省 mock 预设 + 显式 true */
const MOCK_STREAM_ON = { ...MOCK_PRESET, id: 'p-stream', name: 'stream-on', streaming: true }
/** 流式关的预设（mock）：显式 false —— 它必须压过 runTurn 的 true */
const MOCK_STREAM_OFF = { ...MOCK_PRESET, id: 'p-plain', name: 'stream-off', streaming: false }
/** 旧预设（mock）：**没有** `streaming` 这一格 —— 回退 runTurn 参数 */
const MOCK_LEGACY = { ...MOCK_PRESET, id: 'p-legacy', name: 'legacy' }

/** 跑一回合：默认所有节点指向池子里的第一个预设 */
async function turn({ card = makeCard(), presets = [MOCK_PRESET], nodePresets, streaming = false } = {}) {
  const { runTurn } = await loadEngine()
  const sink = collect()
  const result = await runTurn({
    card,
    save: makeSave(card),
    presets,
    nodePresets: nodePresets ?? nodeModelsFor(card, presets[0].id),
    action: 'act one',
    streaming,
    onEvent: sink.onEvent,
  })
  return { card, result, sink }
}

/** 事件流里的事件类型（node 带节点 id），用来判 chunk 从哪个节点出来 */
function timelineOf(events) {
  return events.map((event) => {
    if (event.type === 'node') return `node:${event.detail.id}`
    if (event.type === 'trace') return `trace:${event.detail.nodeId}`
    return event.type
  })
}

/** chunk 事件必须落在 output 节点那一段里（节点事件之后、narration 之前） */
function expectChunksBetweenOutputAndNarration(sink) {
  const timeline = timelineOf(sink.events)
  const outputNodeAt = timeline.indexOf('node:output')
  const narrationAt = timeline.indexOf('narration')
  expect(outputNodeAt, '这一回合没有 output 节点事件').toBeGreaterThanOrEqual(0)
  expect(narrationAt, '这一回合没有 narration 事件').toBeGreaterThan(outputNodeAt)
  const chunkIndexes = timeline.flatMap((type, index) => (type === 'chunk' ? [index] : []))
  expect(chunkIndexes.length, '流式回合一个 chunk 都没有').toBeGreaterThan(0)
  for (const index of chunkIndexes) {
    expect(index, 'chunk 出现在 output 节点开始之前').toBeGreaterThan(outputNodeAt)
    expect(index, 'chunk 出现在 narration 落盘之后').toBeLessThan(narrationAt)
  }
}

function chunksOf(sink) {
  return sink.events.filter((event) => event.type === 'chunk').map((event) => event.text)
}

function narrationOf(result) {
  const event = result.events.find((item) => item.type === 'narration')
  if (!event) throw new Error('这一回合没有 narration 事件')
  return event.text
}

describe('引擎（mock）：预设的 streaming 决定 output 节点吐不吐 chunk', () => {
  it('预设 streaming:true + runTurn streaming:false ⇒ 逐段 chunk，拼起来等于正文', async () => {
    const { result, sink } = await turn({
      presets: [MOCK_STREAM_ON],
      streaming: false,
    })

    const chunks = chunksOf(sink)
    expect(chunks.length, '预设开了流式，output 节点却没有 chunk').toBeGreaterThanOrEqual(3)
    expect(chunks.join(''), 'chunk 拼起来必须等于该节点的正文').toBe(narrationOf(result))
    expectChunksBetweenOutputAndNarration(sink)
    // chunk 只在内存里过：不进存档
    expect(result.save.events.some((event) => event.type === 'chunk')).toBe(false)
  })

  it('预设 streaming:false + runTurn streaming:true ⇒ 一个 chunk 都没有', async () => {
    const { result, sink } = await turn({
      presets: [MOCK_STREAM_OFF],
      streaming: true,
    })

    expect(chunksOf(sink), '预设关着流式，却还在逐段上屏').toEqual([])
    expect(narrationOf(result)).toBe('[mock] turn 1: act one')
  })

  it.each([true, false])('预设缺 streaming ⇒ 回退 runTurn 的 streaming=%s', async (streaming) => {
    const { result, sink } = await turn({
      presets: [MOCK_LEGACY],
      streaming,
    })

    const chunks = chunksOf(sink)
    if (streaming) {
      expect(chunks.length, '旧预设应当回退到 runTurn 的 streaming:true').toBeGreaterThanOrEqual(3)
      expect(chunks.join('')).toBe(narrationOf(result))
      expectChunksBetweenOutputAndNarration(sink)
    } else {
      expect(chunks, '旧预设回退到 streaming:false 时不许有 chunk').toEqual([])
      expect(narrationOf(result)).toBe('[mock] turn 1: act one')
    }
  })
})

// ---------- 真 provider 那条路：每个节点发出去的请求体 ----------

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

/** 流式回复：两段正文 + 收尾帧 */
function sseBody() {
  return (
    sseFrame({ content: 'ALPHA' }) +
    sseFrame({ content: 'BETA' }) +
    sseFrame({}, 'stop', { prompt_tokens: 5, completion_tokens: 3, total_tokens: 8 }) +
    'data: [DONE]\n\n'
  )
}

/** 非流式回复：正文 + 按请求体里**实际给了哪些工具**选一个工具调用（模拟真模型会调工具） */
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

/** 本地 mock 服务商：记下每个请求的 body，`stream:true` 回 SSE、其余回 JSON */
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
      requests.push({ url: request.url, body })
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
  return {
    requests,
    localBaseUrl: `http://127.0.0.1:${server.address().port}/v1`,
    close: async () => {
      server.closeAllConnections()
      await new Promise((resolve) => server.close(resolve))
    },
  }
}

/** 一个走真 provider 的预设；`streaming` 省略 = 旧预设（缺字段） */
function providerPreset(id, baseUrl, streaming) {
  const preset = {
    id,
    name: id,
    provider: 'openai-compatible',
    baseUrl,
    model: 'fake-model',
    apiKey: 'test-key',
    reasoning: 'off',
  }
  return streaming === undefined ? preset : { ...preset, streaming }
}

describe('引擎（真 provider）：每个节点的请求体 stream 跟着该节点的预设走', () => {
  let server
  afterEach(async () => {
    if (server) await server.close()
    server = null
  })

  it('预设 streaming:true + runTurn streaming:false ⇒ 四跳 stream:true，但只有 output 节点吐 chunk', async () => {
    server = await startProviderServer()
    const { result, sink } = await turn({
      presets: [providerPreset('p-stream', server.localBaseUrl, true)],
      streaming: false,
    })

    expect(server.requests, '四个节点各一次调用').toHaveLength(4)
    for (const [index, request] of server.requests.entries()) {
      expect(request.body.stream, `第 ${index + 1} 跳没有按预设打开流式`).toBe(true)
    }
    // 四跳都回了 SSE 的两段正文；只有 output 节点该把 chunk 交出来
    expect(chunksOf(sink), 'chunk 不是只从 output 节点出来').toEqual(['ALPHA', 'BETA'])
    expect(chunksOf(sink).join('')).toBe(narrationOf(result))
    expect(narrationOf(result)).toBe(STREAM_TEXT)
  })

  it('逐节点解析：output → streaming:true，其余 → streaming:false ⇒ 请求体 stream 是 F F F T', async () => {
    server = await startProviderServer()
    const plain = providerPreset('p-plain', server.localBaseUrl, false)
    const streamed = providerPreset('p-stream', server.localBaseUrl, true)
    const card = makeCard()
    const { result, sink } = await turn({
      card,
      presets: [plain, streamed],
      nodePresets: { ...nodeModelsFor(card, plain.id), output: streamed.id },
      streaming: false,
    })

    expect(server.requests, '四个节点各一次调用').toHaveLength(4)
    expect(
      server.requests.map((request) => request.body.stream),
      '节点顺序 time / check / extra / output，只有 output 的预设开了流式',
    ).toEqual([false, false, false, true])
    expect(chunksOf(sink), 'chunk 不是只从 output 节点出来').toEqual(['ALPHA', 'BETA'])
    expect(narrationOf(result)).toBe(STREAM_TEXT)
    // 非流式那些节点照旧走工具：时间推进一天、文字值被写进去（工具没被流式判据带坏）
    expect(result.save.tree['0'].day).toBe(2)
    expect(result.save.tree['1']).toBe(JSON_TEXT)
  })

  it('逐节点回退：output 的预设缺字段、其余显式 false ⇒ 只有 output 跟着 runTurn 的参数打开', async () => {
    server = await startProviderServer()
    const plain = providerPreset('p-plain', server.localBaseUrl, false)
    const legacy = providerPreset('p-legacy', server.localBaseUrl, undefined)
    const card = makeCard()
    const { result, sink } = await turn({
      card,
      presets: [plain, legacy],
      nodePresets: { ...nodeModelsFor(card, plain.id), output: legacy.id },
      streaming: true,
    })

    expect(server.requests, '四个节点各一次调用').toHaveLength(4)
    expect(
      server.requests.map((request) => request.body.stream),
      '回退必须逐节点判：显式 false 的三跳不许跟着全局参数打开',
    ).toEqual([false, false, false, true])
    expect(chunksOf(sink)).toEqual(['ALPHA', 'BETA'])
    expect(narrationOf(result)).toBe(STREAM_TEXT)
    expect(result.save.tree['0'].day).toBe(2)
    expect(result.save.tree['1']).toBe(JSON_TEXT)
  })

  it('预设 streaming:false + runTurn streaming:true ⇒ 四跳 stream:false、一个 chunk 都没有', async () => {
    server = await startProviderServer()
    const { result, sink } = await turn({
      presets: [providerPreset('p-plain', server.localBaseUrl, false)],
      streaming: true,
    })

    expect(server.requests, '四个节点各一次调用').toHaveLength(4)
    for (const [index, request] of server.requests.entries()) {
      expect(request.body.stream, `第 ${index + 1} 跳：预设关着流式却发了 stream:true`).toBe(false)
    }
    expect(chunksOf(sink), '预设关着流式，却还在逐段上屏').toEqual([])
    expect(narrationOf(result)).toBe(JSON_TEXT)
  })

  it.each([true, false])('旧预设缺 streaming ⇒ 四跳回退到 runTurn 的 streaming=%s', async (streaming) => {
    server = await startProviderServer()
    const { result, sink } = await turn({
      presets: [providerPreset('p-legacy', server.localBaseUrl, undefined)],
      streaming,
    })

    expect(server.requests, '四个节点各一次调用').toHaveLength(4)
    for (const [index, request] of server.requests.entries()) {
      expect(request.body.stream, `第 ${index + 1} 跳没有回退到 runTurn 的参数`).toBe(streaming)
    }
    if (streaming) {
      expect(chunksOf(sink)).toEqual(['ALPHA', 'BETA'])
      expect(narrationOf(result)).toBe(STREAM_TEXT)
    } else {
      expect(chunksOf(sink)).toEqual([])
      expect(narrationOf(result)).toBe(JSON_TEXT)
    }
  })
})
