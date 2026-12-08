/**
 * 前置注入在**真 provider 请求**里的形状（定形 `.team/leader/2026-12-08/定形-前置注入.md`）。
 *
 * 两件事分开量：
 *   ① `callProvider` 这一层 —— 正文非空 ⇒ `messages = [{role:'system', content:正文}, {role:'user', content:提示词}]`；
 *      正文空 / 纯空白 / 没给 ⇒ **只有** user 一条；工具照旧随请求体发出去、回包照旧解析成 toolCalls。
 *   ② 引擎这一层 —— 两个节点、其中一个 `retryCount:1` 且第一次工具失败：**每一次**请求（含重试那次）
 *      都以前置开头，而 user 那一格是拼好的提示词（前置的正文一个字都不许混进 user 文本）。
 *
 * 🔴 本文件钉的接口（实现要按这个形状接）：
 *   · `callProvider({ preset, prompt, tools, timeMode, preInjection, streaming, onChunk, signal, deadline })`
 *     —— `preInjection` 是这张卡（或存档快照）里 `pre-inject` 那一块的正文；**可选**，
 *     缺省 / 空串 / 纯空白一律按「没有」处理（老调用方不传它也照旧只发 user 一条）；
 *   · 引擎自己从卡上取那一块，每次尝试都用同一个正文 —— 重试只改 user 提示词末尾的失败块。
 *
 * 服务商是本机真 HTTP server（`support/provider-server.js`，与 `provider-call.test.js` 同一条）：
 * 断言读的是它记下来的那一份请求体，不是我们自己拼的期望值。全程不联外网。
 */
import { afterEach, describe, expect, it } from 'vitest'
import { t } from '../src/i18n.ts'
import {
  makeCard,
  makeNode,
  makeSave,
  nodeModelsFor,
  TIME_VALUE,
  withPreInjection,
} from './support/fixtures.js'
import { loadModule } from './support/load.js'
import { JSON_TEXT, jsonReply, startProviderServer, STREAM_TEXT } from './support/provider-server.js'

/** 注入正文的记号（只该出现在 system 那一格） */
const PRELUDE = 'PRELUDE_BODY_MARK'
/** 本文件给 callProvider 的那份 user 提示词（有记号就好定位） */
const PROMPT_ONE = 'PROMPT_ONE'
/** 重试时引擎追加在 user 提示词末尾的失败块的标记（从文案表取，不抄字面量） */
const RETRY_BLOCK = t('prompt.retryBlock')

const loadProvider = () => loadModule('core/provider.ts', () => import('../src/core/provider.ts'))
const loadEngine = () => loadModule('core/engine.ts', () => import('../src/core/engine.ts'))

/** 一个真 provider 预设（Key 填了才会走到网络那一步；请求被本机 server 接住） */
function makePreset(baseUrl) {
  return {
    id: 'p-real',
    name: 'real',
    provider: 'openai-compatible',
    baseUrl,
    model: 'fake-model',
    apiKey: 'test-key',
    reasoning: 'off',
  }
}

/** 引擎会起的那颗 deadline 的桩（本文件不需要真超时） */
function deadlineOf() {
  const controller = new globalThis.AbortController()
  return { signal: controller.signal, expired: () => false, clear: () => {} }
}

const SERVER_TEST_TIMEOUT = 15_000

describe('callProvider：正文非空 ⇒ system 前置 + user', () => {
  let server
  afterEach(async () => {
    if (server) await server.close()
    server = null
  })

  it('messages 恰好两条（system 正文 / user 提示词），工具照旧可用', async () => {
    server = await startProviderServer()
    const { callProvider } = await loadProvider()
    const reply = await callProvider({
      preset: makePreset(server.localBaseUrl),
      prompt: PROMPT_ONE,
      tools: ['write_state'],
      timeMode: 'year-minute',
      preInjection: PRELUDE,
      deadline: deadlineOf(),
    })

    expect(server.requests, '一次调用一条请求').toHaveLength(1)
    const { messages } = server.requests[0].body
    expect(messages, '正文非空时必须是「system 前置 + user 提示词」两条').toEqual([
      { role: 'system', content: PRELUDE },
      { role: 'user', content: PROMPT_ONE },
    ])
    expect(messages[1].content, '前置的正文不许再混进 user 文本（那样会发两遍）').not.toContain(PRELUDE)
    // 工具那一半照旧：请求体里有 write_state，回包里的调用被解析出来
    expect(
      (server.requests[0].body.tools ?? []).map((tool) => tool.function?.name),
      '前置注入不该把工具表弄丢',
    ).toContain('write_state')
    expect(reply.toolCalls).toEqual([{ name: 'write_state', args: { path: '1', value: JSON_TEXT } }])
  })
})

describe('callProvider：正文空 / 纯空白 ⇒ 只有 user 一条', () => {
  let server
  afterEach(async () => {
    if (server) await server.close()
    server = null
  })

  it.each([
    ['空串', ''],
    ['纯空白', '  \n\t  '],
    ['没给', undefined],
  ])('正文是%s ⇒ messages 只有一条 user（不发空 system）', async (label, preInjection) => {
    server = await startProviderServer()
    const { callProvider } = await loadProvider()
    await callProvider({
      preset: makePreset(server.localBaseUrl),
      prompt: PROMPT_ONE,
      tools: [],
      timeMode: 'year-minute',
      preInjection,
      deadline: deadlineOf(),
    })

    expect(server.requests, `正文${label}时一次调用仍然只有一条请求`).toHaveLength(1)
    expect(server.requests[0].body.messages, `正文${label}时不许发 system 消息`).toEqual([
      { role: 'user', content: PROMPT_ONE },
    ])
  })
})

describe('引擎：每个节点、每次重试都带同一段 system 前置', () => {
  let server
  afterEach(async () => {
    if (server) await server.close()
    server = null
  })

  /**
   * 两个节点：`time`（可写时间、`retryCount:1`）+ `output`（固定最后）。时间节点这个节点类型
   * 只是「那张卡唯一的时间节点」，它拿到的是 `advance_time` 工具 —— 因此第一次尝试可以**故意写坏参数**
   * 让工具失败，第二次尝试成功，正好量「重试那一次也带着前置」。
   */
  function engineCard() {
    const base = makeCard()
    return withPreInjection(
      {
        ...base,
        state: [base.state[0]],
        chain: [
          makeNode('time', 'time', { writable: ['0'], retryCount: 1 }),
          makeNode('output', 'output', { readsUpstream: ['time'], historyTurns: 0, prompt: 'NODE_OUT' }),
        ],
      },
      PRELUDE,
    )
  }

  /** 时间节点：第一次（user 里没有失败块）回一条坏参数，之后回一条合法的；输出节点只回正文 */
  function scriptedReply(body) {
    const names = (body.tools ?? []).map((tool) => tool.function?.name)
    if (!names.includes('advance_time')) return jsonReply({ text: 'OUT_TEXT' })
    const userText = (body.messages ?? []).map((message) => message.content).join('\n')
    const args = userText.includes(RETRY_BLOCK) ? { amount: 1, unit: 'day' } : { amount: 0, unit: 'day' }
    return jsonReply({ text: '', call: { name: 'advance_time', args } })
  }

  it(
    '两个节点 + 重试：三次请求都以前置开头，user 那一格不含前置正文',
    async () => {
      server = await startProviderServer({ json: scriptedReply })
      const card = engineCard()
      const preset = makePreset(server.localBaseUrl)
      const { runTurn } = await loadEngine()

      const result = await runTurn({
        card,
        save: makeSave(card),
        presets: [preset],
        nodePresets: nodeModelsFor(card, preset.id),
        action: 'act one',
      })

      expect(server.requests, '两个节点 + 一次重试 = 三次请求').toHaveLength(3)
      for (const [index, request] of server.requests.entries()) {
        const { messages } = request.body
        expect(messages, `第 ${index + 1} 次请求必须是「前置 + user」两条`).toHaveLength(2)
        expect(messages[0], `第 ${index + 1} 次请求缺 system 前置`).toEqual({
          role: 'system',
          content: PRELUDE,
        })
        expect(messages[1].role, `第 ${index + 1} 次请求的第二条必须是 user`).toBe('user')
        expect(messages[1].content, `第 ${index + 1} 次请求的 user 文本里混进了前置正文`).not.toContain(
          PRELUDE,
        )
      }

      // 第 2 次请求必须是「重试」那一次：它的 user 里带着上一轮的失败块，而它照样带着前置
      expect(server.requests[0].body.messages[1].content, '第一次尝试不该带失败块').not.toContain(RETRY_BLOCK)
      expect(server.requests[1].body.messages[1].content, '第二次尝试必须带着失败块重试').toContain(
        RETRY_BLOCK,
      )
      expect(server.requests[2].body.messages[1].content, '第三次是输出节点，不是重试').not.toContain(
        RETRY_BLOCK,
      )

      // 阳性对照：那次重试真的成功了（工具生效、时间前进一天），否则「都带前置」只是空跑
      expect(result.save.tree['0'].day, '第二次尝试的 advance_time 没有生效').toBe(TIME_VALUE.day + 1)
      const timeTrace = result.events.find(
        (event) => event.type === 'trace' && event.detail.nodeId === 'time',
      ).detail
      expect(timeTrace.prompt, 'trace 里的提示词（= user 那一格）不许含前置正文').not.toContain(PRELUDE)
    },
    SERVER_TEST_TIMEOUT,
  )
})

/**
 * 流式（`streamText`）那条路（评审 P2-3：前面所有前置注入判据都是 `streaming:false`）。
 *
 * AI SDK 7 **默认拒绝** `messages` 里的 system 消息：`streamText` 少了
 * `allowSystemInMessages: true` 会抛 `AI_InvalidPromptError`，请求一个字都发不出去。
 * 所以这两条判据量的正是「流式通道里 system 前置照旧发得出去」：
 *   · `callProvider` 直连：请求体 `stream:true` 且 messages 仍是 `[system, user]`；
 *   · 引擎两节点：每个节点都走流式、每个请求都带着同一段 system 前置。
 * 负控：把 `provider.ts` 里 `streamText` 的 `allowSystemInMessages` 去掉 ⇒ 这两条必红。
 */
describe('流式（streamText）也带 system 前置', () => {
  let server
  afterEach(async () => {
    if (server) await server.close()
    server = null
  })

  it('callProvider streaming:true ⇒ 请求体 stream:true、messages 仍是 [system, user]、正文逐段回来', async () => {
    server = await startProviderServer()
    const { callProvider } = await loadProvider()
    const chunks = []
    const reply = await callProvider({
      preset: makePreset(server.localBaseUrl),
      prompt: PROMPT_ONE,
      tools: [],
      timeMode: 'year-minute',
      preInjection: PRELUDE,
      streaming: true,
      onChunk: (text) => chunks.push(text),
      deadline: deadlineOf(),
    })

    expect(server.requests, '一次调用一条请求').toHaveLength(1)
    expect(server.requests[0].body.stream, '走了 streamText 却不是流式请求').toBe(true)
    expect(
      server.requests[0].body.messages,
      '流式那条路的 messages 不是 [system 正文, user 提示词]（system 被丢 / 被拒）',
    ).toEqual([
      { role: 'system', content: PRELUDE },
      { role: 'user', content: PROMPT_ONE },
    ])
    expect(chunks, '流式增量没回来').toEqual(['ALPHA', 'BETA'])
    expect(reply.text).toBe(STREAM_TEXT)
  })

  it(
    '引擎两节点 + 流式预设 ⇒ 每个节点的请求都 stream:true 且带同一段 system 前置',
    async () => {
      server = await startProviderServer()
      const base = makeCard()
      const card = withPreInjection(
        {
          ...base,
          state: [base.state[0]],
          chain: [
            makeNode('time', 'time'),
            makeNode('output', 'output', { readsUpstream: ['time'], historyTurns: 0, prompt: 'NODE_OUT' }),
          ],
        },
        PRELUDE,
      )
      const preset = { ...makePreset(server.localBaseUrl), streaming: true }
      const { runTurn } = await loadEngine()

      const result = await runTurn({
        card,
        save: makeSave(card),
        presets: [preset],
        nodePresets: nodeModelsFor(card, preset.id),
        action: 'act one',
      })

      expect(server.requests, '两个节点各一次调用').toHaveLength(2)
      for (const [index, request] of server.requests.entries()) {
        expect(request.body.stream, `第 ${index + 1} 跳没走流式`).toBe(true)
        expect(request.body.messages, `第 ${index + 1} 跳的 messages 不是 [system, user]`).toEqual([
          { role: 'system', content: PRELUDE },
          { role: 'user', content: request.body.messages[1].content },
        ])
        expect(request.body.messages[1].content, `第 ${index + 1} 跳的 user 里混进了前置正文`).not.toContain(
          PRELUDE,
        )
      }
      expect(
        result.events.filter((event) => event.type === 'narration').map((event) => event.text),
        '流式回合的叙事不是流出来的正文',
      ).toEqual([STREAM_TEXT])
    },
    SERVER_TEST_TIMEOUT,
  )
})
