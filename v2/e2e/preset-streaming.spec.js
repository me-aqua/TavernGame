/**
 * 流式按预设（2026-12-08 定形）· 游戏页那一条路。
 *
 * 口径：`preset.streaming` 是布尔 ⇒ 这个节点用它；缺这一格（旧预设）⇒ 回退旧全局
 * `Settings.streaming`。output 节点只有在生效值是 true 时逐段长出来；**每个节点**发出去的
 * 请求体 `stream` 都跟着该节点自己的生效值走。
 *
 * 为什么要分两条臂（一条臂量不全）：
 *   ① **正文增长**只能走 mock（`mockChunkDelayMs` 让「一段段长出来」在界面上可观测）；
 *      `page.route` 的 `fulfill` 是一次性把整段 SSE 交给浏览器，没有可观测的中间态。
 *   ② **每个节点的请求体**只能走真 provider（mock 不发请求）。
 * 两条臂的种子是同一张卡、同一份「output 指流式开、其余指流式关」的映射 —— 各验一半。
 */
import { expect, test } from '@playwright/test'
import { setTimeout as sleep } from 'node:timers/promises'
import {
  boot,
  KEYS,
  makeCard,
  makeSave,
  MOCK_PRESET,
  openAiSse,
  openStory,
  playTurn,
  readStorage,
  route,
  slowMock,
} from './support/app.js'

const CARD_ID = 'c1'
const MOCK_TEXT = '[mock] turn 1: act one'
const JSON_TEXT = 'OUT_JSON'
const STREAM_TEXT = 'ALPHABETA'

/** mock 的流式开 / 关两条预设（同一份 mock，只差 `streaming` 与块的间隔） */
const MOCK_STREAM = { ...MOCK_PRESET, id: 'p-mock-stream', name: 'mock-stream', streaming: true }
const MOCK_PLAIN = { ...MOCK_PRESET, id: 'p-mock-plain', name: 'mock-plain', streaming: false }

/** 真 provider 的流式开 / 关两条预设：请求会被 `page.route` 拦掉，不联外网 */
function realPreset(id, streaming) {
  return {
    ...slowMock(0),
    id,
    name: id,
    provider: 'openai-compatible',
    baseUrl: 'https://mock.invalid/v1',
    apiKey: 'test-key',
    model: 'fake-model',
    streaming,
  }
}
const REAL_STREAM = realPreset('p-real-stream', true)
const REAL_PLAIN = realPreset('p-real-plain', false)

/** 这一份存档自己的节点映射：output 用 `streamed`，其余三个节点用 `plain` */
function mappingOf(streamed, plain) {
  return { time: plain.id, check: plain.id, extra: plain.id, output: streamed.id }
}

/** 一条 OpenAI 形状的**非流式**回复：正文 + 按请求体实际给了哪些工具补一个工具调用 */
function jsonReplyWithTools(body) {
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
    usage: { prompt_tokens: 3, completion_tokens: 4, total_tokens: 7 },
  })
}

test.describe('游戏页：流式按节点解析到的预设走', () => {
  test('mock：output 指流式开、其余指流式关 ⇒ 正文逐段长出来，工具照旧生效', async ({ page }) => {
    const card = makeCard()
    const streamed = { ...MOCK_STREAM, mockChunkDelayMs: 60 }
    await boot(page, {
      storage: {
        [KEYS.cards]: [card],
        [KEYS.saves]: [makeSave(card, { nodeModels: mappingOf(streamed, MOCK_PLAIN) })],
        [KEYS.presets]: [streamed, MOCK_PLAIN],
      },
    })
    await openStory(page, CARD_ID, 's1')

    await page.locator('[data-action-input]').fill('act one')
    await page.locator('[data-send]').click()

    const narration = page.locator('[data-line="narration"]')
    await expect(narration, 'output 的预设开了流式，正文却没有先出现半截').toHaveCount(1)
    const lengthOf = async () => ((await narration.textContent()) ?? '').length
    const first = await lengthOf()
    expect(first, '第一段不该已经是整段文字').toBeLessThan(MOCK_TEXT.length)
    await expect.poll(lengthOf, { timeout: 10_000 }).toBeGreaterThan(first)

    await expect(narration).toHaveText(MOCK_TEXT, { timeout: 15_000 })
    await expect(page.locator('[data-turn]')).toHaveText('1')

    // 非流式的 mock 节点照旧执行工具：时间推进一天、文字值被写进去
    const save = (await readStorage(page, KEYS.saves))[0]
    expect(save.tree['0'].day, 'time 节点（非流式 mock）的 advance_time 没生效').toBe(2)
    expect(save.tree['1'], 'check 节点（非流式 mock）的 write_state 没生效').toBe('mock-t1')
  })

  test('真 provider：output 那一跳 stream:true，其余三跳 stream:false；正文与工具都在', async ({ page }) => {
    const requests = []
    await page.route('**/chat/completions', async (intercepted) => {
      const body = intercepted.request().postDataJSON()
      requests.push(body)
      if (body.stream === true) {
        await intercepted.fulfill({
          status: 200,
          headers: { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' },
          body: openAiSse(['ALPHA', 'BETA']),
        })
        return
      }
      await intercepted.fulfill({
        status: 200,
        headers: { 'content-type': 'application/json' },
        body: jsonReplyWithTools(body),
      })
    })

    const card = makeCard()
    await boot(page, {
      storage: {
        [KEYS.cards]: [card],
        [KEYS.saves]: [makeSave(card, { nodeModels: mappingOf(REAL_STREAM, REAL_PLAIN) })],
        [KEYS.presets]: [REAL_PLAIN, REAL_STREAM],
      },
    })
    await openStory(page, CARD_ID, 's1')
    await playTurn(page, 'act one', 1)

    expect(requests, '四个节点各一次调用').toHaveLength(4)
    expect(
      requests.map((body) => body.stream),
      '节点顺序 time / check / extra / output：只有 output 的预设开了流式',
    ).toEqual([false, false, false, true])
    await expect(page.locator('[data-line="narration"]')).toHaveText(STREAM_TEXT)

    const save = (await readStorage(page, KEYS.saves))[0]
    expect(save.tree['0'].day, '非流式节点的工具调用没生效').toBe(2)
    expect(save.tree['1'], '非流式节点的写入没生效').toBe(JSON_TEXT)
  })

  // 评审 P2-3：流式 + **非 output** 节点 + 工具调用 —— 这条组合以前没有任何判据
  test('真 provider：check 那一跳流式且 SSE 里带 tool_calls ⇒ 状态写入照旧生效', async ({ page }) => {
    const requests = []
    await page.route('**/chat/completions', async (intercepted) => {
      const body = intercepted.request().postDataJSON()
      requests.push(body)
      if (body.stream === true) {
        // 流式通道里带一个 write_state 调用（真实模型在流式下调工具就是这个形状）
        await intercepted.fulfill({
          status: 200,
          headers: { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' },
          body: openAiSse(['CHECK_DONE'], { name: 'write_state', args: { path: '1', value: JSON_TEXT } }),
        })
        return
      }
      await intercepted.fulfill({
        status: 200,
        headers: { 'content-type': 'application/json' },
        body: jsonReplyWithTools(body),
      })
    })

    const card = makeCard()
    await boot(page, {
      storage: {
        [KEYS.cards]: [card],
        // 只有 check（normal 节点、有写权限）指向流式预设；output 走非流式
        [KEYS.saves]: [
          makeSave(card, {
            nodeModels: {
              time: REAL_PLAIN.id,
              check: REAL_STREAM.id,
              extra: REAL_PLAIN.id,
              output: REAL_PLAIN.id,
            },
          }),
        ],
        [KEYS.presets]: [REAL_PLAIN, REAL_STREAM],
      },
    })
    await openStory(page, CARD_ID, 's1')
    await playTurn(page, 'act one', 1)

    expect(requests, '四个节点各一次调用').toHaveLength(4)
    expect(
      requests.map((body) => body.stream),
      '节点顺序 time / check / extra / output：只有 check 的预设开了流式',
    ).toEqual([false, true, false, false])

    // 核心：流式那一跳的 tool_calls 被收下并执行
    const save = (await readStorage(page, KEYS.saves))[0]
    expect(save.tree['1'], '流式非 output 节点的 write_state 没生效').toBe(JSON_TEXT)
    // 阳性对照：同一回合里非流式节点的工具照旧生效（不是整回合没跑）
    expect(save.tree['0'].day, '非流式 time 节点的 advance_time 没生效').toBe(2)
    await expect(page.locator('[data-line="narration"]')).toHaveText(JSON_TEXT)
  })
})

test.describe('旧全局设置只对「缺 streaming 字段」的旧预设生效', () => {
  test('旧预设缺字段 + Settings.streaming:true ⇒ 仍然流式（请求 stream:true）', async ({ page }) => {
    const requests = []
    await page.route('**/chat/completions', async (intercepted) => {
      const body = intercepted.request().postDataJSON()
      requests.push(body)
      if (body.stream === true) {
        await intercepted.fulfill({
          status: 200,
          headers: { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' },
          body: openAiSse(['ALPHA', 'BETA']),
        })
        return
      }
      await intercepted.fulfill({
        status: 200,
        headers: { 'content-type': 'application/json' },
        body: jsonReplyWithTools(body),
      })
    })

    // 旧预设：**没有** streaming 这一格
    const legacy = { ...REAL_PLAIN, id: 'p-legacy', name: 'legacy' }
    delete legacy.streaming
    const card = makeCard()
    await boot(page, {
      storage: {
        [KEYS.cards]: [card],
        [KEYS.saves]: [makeSave(card)],
        [KEYS.presets]: [legacy],
        [KEYS.settings]: { streaming: true },
      },
    })
    await openStory(page, CARD_ID, 's1')
    await playTurn(page, 'act one', 1)

    expect(requests, '四个节点各一次调用').toHaveLength(4)
    for (const [index, body] of requests.entries()) {
      expect(body.stream, `第 ${index + 1} 跳没有回退到旧全局 streaming:true`).toBe(true)
    }
    await expect(page.locator('[data-line="narration"]')).toHaveText(STREAM_TEXT)
  })

  test('旧预设 + 全局 true：在设置页点一下关掉后，游戏四跳 stream:false、跑的过程中没有半截正文', async ({
    page,
  }) => {
    const requests = []
    await page.route('**/chat/completions', async (intercepted) => {
      const body = intercepted.request().postDataJSON()
      requests.push(body)
      // 每条请求压 300ms：四个节点 ≈1.2s 的窗口，足以在「跑的过程中」取样
      await sleep(300)
      await intercepted.fulfill({
        status: 200,
        headers: { 'content-type': 'application/json' },
        body: jsonReplyWithTools(body),
      })
    })

    // 旧预设：**没有** streaming 这一格；旧全局 setting 是开的
    const legacy = { ...REAL_PLAIN, id: 'p-legacy-toggle', name: 'legacy-toggle' }
    delete legacy.streaming
    const card = makeCard()
    await boot(page, {
      hash: route.settings,
      storage: {
        [KEYS.cards]: [card],
        [KEYS.saves]: [makeSave(card)],
        [KEYS.presets]: [legacy],
        [KEYS.settings]: { streaming: true },
      },
    })
    await expect(page.locator('[data-page="settings"]')).toBeVisible()

    // 生效值是 true ⇒ 复选框必须勾着；点一下才写显式 false（而不是把「没勾」当成关）
    const box = page.locator(`[data-preset="${legacy.id}"] [data-preset-streaming]`)
    await expect(box, '旧预设 + 全局 true：设置页必须先显示生效值（勾）').toBeChecked()
    await box.click()
    await expect(box, '点一下之后复选框没翻到关').not.toBeChecked()
    const [stored] = await readStorage(page, KEYS.presets)
    expect(stored.streaming, '关掉之后预设表里必须是显式 false').toBe(false)

    // 回到游戏页跑一回合：这已经是玩家「关掉流式」之后的真实请求
    await openStory(page, CARD_ID, 's1')
    await page.locator('[data-action-input]').fill('act one')
    await page.locator('[data-send]').click()
    await expect(page.locator('[data-stop]'), '发送之后应当处在「跑」的状态').toBeVisible()

    // 跑的过程中取样：正文一条都不许出现（流式那条路会在这里长出半截）
    for (let tick = 0; tick < 6; tick += 1) {
      expect(
        await page.locator('[data-line="narration"]').count(),
        '设置页已经关掉流式，跑的过程中却出现了半截正文',
      ).toBe(0)
      await page.waitForTimeout(100)
    }

    await expect(page.locator('[data-line="narration"]')).toHaveText(JSON_TEXT, { timeout: 15_000 })
    expect(requests, '四个节点各一次调用').toHaveLength(4)
    for (const [index, body] of requests.entries()) {
      expect(body.stream, `第 ${index + 1} 跳：设置页关掉流式后仍然 stream:true`).toBe(false)
    }
    await expect(page.locator('[data-turn]')).toHaveText('1')
  })

  test('新预设 streaming:false + Settings.streaming:true ⇒ 不流式：跑的过程中没有半截正文', async ({
    page,
  }) => {
    const requests = []
    await page.route('**/chat/completions', async (intercepted) => {
      const body = intercepted.request().postDataJSON()
      requests.push(body)
      // 每条请求压 300ms：四个节点约 1.2s 的窗口，足以在「跑的过程中」取样
      await sleep(300)
      await intercepted.fulfill({
        status: 200,
        headers: { 'content-type': 'application/json' },
        body: jsonReplyWithTools(body),
      })
    })

    const card = makeCard()
    await boot(page, {
      storage: {
        [KEYS.cards]: [card],
        [KEYS.saves]: [makeSave(card)],
        // 新预设：显式 false，它必须压过旧的全局 true
        [KEYS.presets]: [REAL_PLAIN],
        [KEYS.settings]: { streaming: true },
      },
    })
    await openStory(page, CARD_ID, 's1')

    await page.locator('[data-action-input]').fill('act one')
    await page.locator('[data-send]').click()
    await expect(page.locator('[data-stop]'), '发送之后应当处在「跑」的状态').toBeVisible()

    // 跑的过程中取样：正文一条都不许出现（流式那条路会在这里长出半截）
    for (let tick = 0; tick < 6; tick += 1) {
      expect(
        await page.locator('[data-line="narration"]').count(),
        '预设显式关着流式，跑的过程中却出现了半截正文',
      ).toBe(0)
      await page.waitForTimeout(100)
    }

    await expect(page.locator('[data-line="narration"]')).toHaveText(JSON_TEXT, { timeout: 15_000 })
    expect(requests, '四个节点各一次调用').toHaveLength(4)
    for (const [index, body] of requests.entries()) {
      expect(body.stream, `第 ${index + 1} 跳：新预设的 false 没有压过旧全局 true`).toBe(false)
    }
    await expect(page.locator('[data-turn]')).toHaveText('1')
  })
})
