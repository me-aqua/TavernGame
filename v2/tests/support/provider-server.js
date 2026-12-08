/**
 * 本地假服务商（真 HTTP）：把每一份**发出去的**请求体记下来，按 `stream` 决定回 JSON 还是 SSE。
 *
 * 为什么住这里而不是各测试文件自己写一份：`provider-call.test.js`（流式 / 思考档位）、
 * `provider-pre-inject.test.js`（前置注入的 messages 形状）与 `preset-streaming.test.js`
 * （流式按预设 / 流式 + 工具调用）量的都是「实现真正发出去的那一份请求」——
 * 几份 server 一旦分叉，同一个请求体就会在几条判据里被解释成几种形状。
 *
 * 三种约定：
 *   · 全程不联外网：`listen(0, '127.0.0.1')`，`baseUrl` 用返回的 `localBaseUrl`；
 *   · `requests[]` 按请求顺序记 `{ url, headers, body }` —— 断言读它，别读自己拼的期望值；
 *   · 回什么由调用方决定：`json(body, index)` / `sse(body, index)` 缺省分别走
 *     `jsonBody`（正文 + 按实际给了哪些工具补一个调用）与 `sseReply`（两段正文）。
 */
import { createServer } from 'node:http'

/** 非流式回复的正文 */
export const JSON_TEXT = 'OUT_JSON'
/** 流式回复拼起来之后的正文字符串 */
export const STREAM_TEXT = 'ALPHABETA'
/** 非流式回复的用量（服务商报文里的那一格） */
export const JSON_USAGE = { inputTokens: 11, outputTokens: 7, totalTokens: 18 }
/** 流式收尾帧里的用量 */
export const STREAM_USAGE = { inputTokens: 5, outputTokens: 3, totalTokens: 8 }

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
export function sseReply() {
  return (
    sseFrame({ content: 'ALPHA' }) +
    sseFrame({ content: 'BETA' }) +
    sseFrame({}, 'stop', { prompt_tokens: 5, completion_tokens: 3, total_tokens: 8 }) +
    'data: [DONE]\n\n'
  )
}

/**
 * 流式回复里**带一个工具调用**（OpenAI 的 `delta.tool_calls` 分片）：
 * 一段正文 + 一帧 `tool_calls` + `finish_reason: 'tool_calls'` + 收尾。
 * 这就是「模型在流式通道里调工具」的真实形状 —— `provider.ts` 的 `tool-call` 分支靠它。
 */
export function sseToolReply(call, text = 'TOOL_TEXT') {
  return (
    sseFrame({ content: text }) +
    sseFrame({
      tool_calls: [
        {
          index: 0,
          id: 'call_1',
          type: 'function',
          function: { name: call.name, arguments: JSON.stringify(call.args) },
        },
      ],
    }) +
    sseFrame({}, 'tool_calls', { prompt_tokens: 5, completion_tokens: 3, total_tokens: 8 }) +
    'data: [DONE]\n\n'
  )
}

/**
 * 一条 OpenAI 形状的**非流式**回复：正文 + 可选的一个工具调用 + 用量。
 * 要「第几次尝试回不同的东西」的用例（重试 / 先失败后成功）从这个壳子拼期望的那一条。
 */
export function jsonReply({ text = JSON_TEXT, call = null } = {}) {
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
          content: text,
          ...(call
            ? {
                tool_calls: [
                  {
                    id: 'call_1',
                    type: 'function',
                    function: { name: call.name, arguments: JSON.stringify(call.args) },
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
 * 缺省回复：正文 + 一个工具调用（工具名按请求体里**实际给了哪些工具**选，
 * 这样同一条 server 既能喂 `callProvider` 的定向用例，也能喂 `runTurn` 的整回合）。
 */
export function jsonBody(body) {
  const names = (body.tools ?? []).map((tool) => tool.function?.name)
  const call = names.includes('advance_time')
    ? { name: 'advance_time', args: { amount: 1, unit: 'day' } }
    : names.includes('write_state')
      ? { name: 'write_state', args: { path: '1', value: JSON_TEXT } }
      : null
  return jsonReply({ text: JSON_TEXT, call })
}

/**
 * 起一条本地假服务商。返回的 `requests` 是断言用的读数（按请求顺序）。
 *
 * @param {object?} options
 * @param {(body: object, index: number) => string} options.json
 *   非流式请求回什么（缺省 `jsonBody`）：`index` 是这一条在 `requests` 里的位置，
 *   需要「第几次尝试回不同的东西」的用例（重试 / 失败后成功）从这里脚本化。
 * @param {(body: object, index: number) => string} options.sse
 *   流式请求回什么（缺省 `sseReply`）：`sseToolReply(call)` 造「带工具调用」的那一种。
 */
export async function startProviderServer({ json = jsonBody, sse = sseReply } = {}) {
  const requests = []
  const server = createServer((request, response) => {
    let raw = ''
    request.setEncoding('utf8')
    request.on('data', (chunk) => {
      raw += chunk
    })
    request.on('end', () => {
      const body = JSON.parse(raw)
      const index = requests.length
      requests.push({ url: request.url, headers: request.headers, body })
      if (body.stream === true) {
        response.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' })
        response.end(sse(body, index))
        return
      }
      response.writeHead(200, { 'content-type': 'application/json' })
      response.end(json(body, index))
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
