/**
 * 调试卡片底部：节点实际重试次数（`attempts.length - 1`）。
 *
 * 两路输入，同一条显示判据：
 *   ① **真引擎**：`page.route` 顶替服务商，check 节点 `retryCount: 1`，第一次尝试写非法值 ⇒
 *      引擎重试一次、第二次成功 ⇒ trace 卡片底部 `[data-trace-retry]` 必须是 `重试 1 次`，
 *      没重试的节点（time / extra / output）是 `重试 0 次`；
 *   ② **落盘的 trace**：历史回合与失败回合的卡片复用同一套模板 ⇒ 同样的钩子与文案；
 *      页面读一遍存档**一个字都不许回写**（显示计数只能从 `attempts` 派生，不许改写 trace 数据）。
 *
 * 断言只用 `data-*` 钩子；中文文案是判据的一部分（`重试 N 次`）。
 */
import { expect, test } from '@playwright/test'
import {
  APP_PATH,
  boot,
  expandAllDetails,
  expandTurnDetails,
  KEYS,
  makeCard,
  makeSave,
  MOCK_PRESET,
  nodeModelsFor,
  readStorage,
  route,
  turnEvents,
} from './support/app.js'

const CARD_ID = 'c1'
const SAVE_ID = 's-trace-retry'
const AT = '2026-12-07T00:00:00.000Z'

/** 真预设：请求会被 `page.route` 拦掉，不联外网 */
const REAL_PRESET = {
  ...MOCK_PRESET,
  id: 'p-real',
  name: 'real',
  provider: 'openai-compatible',
  baseUrl: 'https://mock.invalid/v1',
  apiKey: 'test-key',
  model: 'fake-model',
}

/** SSE 帧（OpenAI 形状） */
function sseFrame(delta, finishReason = null) {
  return `data: ${JSON.stringify({
    id: 'chatcmpl-1',
    object: 'chat.completion.chunk',
    created: 1,
    model: 'fake-model',
    choices: [{ index: 0, delta, finish_reason: finishReason }],
  })}\n\n`
}

/** 只回一个工具调用 */
function toolCallSse(name, args) {
  return (
    sseFrame({ role: 'assistant', content: '' }) +
    sseFrame({
      tool_calls: [
        { index: 0, id: 'call_1', type: 'function', function: { name, arguments: JSON.stringify(args) } },
      ],
    }) +
    sseFrame({}, 'tool_calls') +
    'data: [DONE]\n\n'
  )
}

/** 只回正文 */
function textSse(text) {
  return sseFrame({ role: 'assistant', content: text }) + sseFrame({}, 'stop') + 'data: [DONE]\n\n'
}

/** trace 的一次模型尝试（形状与引擎落进 `save.events` 的一致） */
function attempt(index, over = {}) {
  return { index, toolCalls: [], error: null, ...over }
}

const INVALID_WRITE = { tool: 'write_state', path: '1', code: 'E_VALIDATION', message: '值不合法' }

/** 一条 trace 事件（历史 / 失败回合的种子数据） */
function traceEvent(nodeId, turn, attempts) {
  return {
    type: 'trace',
    text: nodeId,
    at: AT,
    detail: {
      nodeId,
      nodeName: nodeId,
      nodeType: nodeId === 'output' ? 'output' : 'normal',
      presetId: 'p-mock',
      prompt: `PROMPT ${nodeId}`,
      thinking: '',
      toolCalls: [],
      attempts,
      output: '',
      usage: null,
      durationMs: 1,
      tps: null,
      turn,
    },
  }
}

/** 一回合的合计读数 */
function statsEvent(turn) {
  return {
    type: 'turnStats',
    text: `turn ${turn}`,
    at: AT,
    detail: { turn, totalMs: 1, usage: null, tps: null },
  }
}

/** 调试卡片底部那行读数（重试次数必须落在这里，不是卡片开头） */
async function expectInFooter(card) {
  const inFooter = await card.locator('[data-trace-retry]').evaluate((node) => {
    const row = node.parentElement
    return Boolean(
      row &&
      row.querySelector('[data-trace-tokens]') &&
      row.querySelector('[data-trace-ms]') &&
      row.querySelector('[data-trace-preset]'),
    )
  })
  expect(inFooter, '重试次数必须落在卡片底部的读数行里').toBe(true)
}

test.describe('调试卡片：真引擎重试一次', () => {
  test('check 重试 1 次 ⇒ 重试 1 次；time / extra / output ⇒ 重试 0 次；trace 数据原样', async ({ page }) => {
    const card = makeCard()
    // check 第一次写非法值、第二次写对：只有 retryCount: 1 才允许第二次模型调用
    card.chain[1] = { ...card.chain[1], retryCount: 1 }
    const save = makeSave(card, { id: SAVE_ID })
    await boot(page, {
      storage: {
        [KEYS.cards]: [card],
        [KEYS.saves]: [save],
        [KEYS.presets]: [REAL_PRESET],
        // 走 SSE 那条路（默认是非流式，必须显式打开）
        [KEYS.settings]: { streaming: true },
        [KEYS.nodeModels]: { [card.id]: nodeModelsFor(card, REAL_PRESET.id) },
      },
    })

    // time / check（第 1 次失败） / check（第 2 次成功） / extra / output
    const responses = [
      textSse('OK'),
      toolCallSse('write_state', { path: '1', value: 42 }),
      toolCallSse('write_state', { path: '1', value: 'FIXED' }),
      textSse('OK'),
      textSse('STORY'),
    ]
    let calls = 0
    await page.route('**/chat/completions', async (intercepted) => {
      const payload = responses[calls]
      calls += 1
      if (payload === undefined) throw new Error(`模型被多调了一次（第 ${calls} 次）`)
      await intercepted.fulfill({
        status: 200,
        headers: { 'content-type': 'text/event-stream' },
        body: payload,
      })
    })

    await page.goto(`${APP_PATH}${route.play(CARD_ID, SAVE_ID)}`)
    await expect(page.locator('[data-page="play"]')).toBeVisible()
    await page.locator('[data-action-input]').fill('act')
    await page.locator('[data-send]').click()
    await expect(page.locator('[data-line="narration"]')).toHaveCount(1, { timeout: 15_000 })
    await expect(page.locator('[data-error]')).toHaveCount(0)
    // 2026-12-11 起没有全局调试开关：点这一轮自己的「展开详情」
    await expandTurnDetails(page, 1)

    const cardOf = (nodeId) => page.locator(`[data-trace][data-trace-node="${nodeId}"]`)
    await expect(page.locator('[data-trace]'), '四个节点各一张卡片').toHaveCount(4)
    await expect(cardOf('check').locator('[data-trace-retry]')).toHaveText('重试 1 次')
    await expect(cardOf('time').locator('[data-trace-retry]')).toHaveText('重试 0 次')
    await expect(cardOf('extra').locator('[data-trace-retry]')).toHaveText('重试 0 次')
    await expect(cardOf('output').locator('[data-trace-retry]'), '输出节点没有工具可失败').toHaveText(
      '重试 0 次',
    )
    await expectInFooter(cardOf('check'))

    // 显示计数从 attempts 派生：trace 数据不多一格、attempts 原样落盘
    const stored = (await readStorage(page, KEYS.saves)).find((entry) => entry.id === SAVE_ID)
    expect(stored.tree['1'], '第二次尝试写对了').toBe('FIXED')
    const trace = stored.events.find(
      (event) => event.type === 'trace' && event.detail.nodeId === 'check',
    ).detail
    expect(trace.attempts, '一次失败 + 一次成功').toHaveLength(2)
    expect(trace.attempts.map((entry) => entry.error?.code ?? null)).toEqual(['E_VALIDATION', null])
    expect(Object.keys(trace).sort(), '为了显示往 trace 里加 retry 字段 = 改了 trace 数据').toEqual([
      'attempts',
      'durationMs',
      'nodeId',
      'nodeName',
      'nodeType',
      'output',
      'presetId',
      'prompt',
      'thinking',
      'toolCalls',
      'tps',
      'turn',
      'usage',
    ])
  })
})

test.describe('调试卡片：落盘的 trace（历史回合与失败回合）', () => {
  test('历史 trace 与失败卡都按 attempts 显示；页面加载不许回写存档', async ({ page }) => {
    const card = makeCard()
    const save = makeSave(card, {
      id: SAVE_ID,
      turn: 1,
      events: [
        ...turnEvents(1, 'past action', 'past narration'),
        traceEvent('time', 1, [attempt(0)]),
        traceEvent('check', 1, [attempt(0, { error: INVALID_WRITE }), attempt(1)]),
        traceEvent('output', 1, [attempt(0)]),
        statsEvent(1),
      ],
      failedTurn: {
        action: 'act failed',
        at: AT,
        error: { code: 'E_PROVIDER', message: '鉴权失败', nextStep: '去设置里检查 Key' },
        events: [
          traceEvent('check', 2, [attempt(0, { error: INVALID_WRITE }), attempt(1)]),
          traceEvent('output', 2, [attempt(0)]),
        ],
        text: '',
      },
    })
    await boot(page, {
      storage: {
        [KEYS.cards]: [card],
        [KEYS.saves]: [save],
        [KEYS.presets]: [MOCK_PRESET],
      },
    })
    await page.goto(`${APP_PATH}${route.play(CARD_ID, SAVE_ID)}`)
    await expect(page.locator('[data-page="play"]')).toBeVisible()
    // 历史回合与失败回合各点各的详情按钮（没有全局开关）
    await expandAllDetails(page)

    const storyTrace = (nodeId) => page.locator(`[data-story] [data-trace][data-trace-node="${nodeId}"]`)
    await expect(storyTrace('check').locator('[data-trace-retry]')).toHaveText('重试 1 次')
    await expect(storyTrace('time').locator('[data-trace-retry]')).toHaveText('重试 0 次')
    await expect(storyTrace('output').locator('[data-trace-retry]')).toHaveText('重试 0 次')
    await expectInFooter(storyTrace('check'))

    const failedTrace = (nodeId) =>
      page.locator(`[data-failed-turn] [data-trace][data-trace-node="${nodeId}"]`)
    await expect(page.locator('[data-failed-turn]')).toHaveCount(1)
    await expect(
      failedTrace('check').locator('[data-trace-retry]'),
      '失败卡里的重试读数也照常显示',
    ).toHaveText('重试 1 次')
    await expect(failedTrace('output').locator('[data-trace-retry]')).toHaveText('重试 0 次')

    expect(await readStorage(page, KEYS.saves), '渲染读数不许回写存档').toEqual([save])
  })
})
