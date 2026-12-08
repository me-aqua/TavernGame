/**
 * 旧全局流式设置的界面判据（兼容期，2026-12-08 定形）：
 * 流式已经改成**每条预设自己的** `preset.streaming`；`Settings.streaming` 不再有 UI，
 * 只留给**缺 `streaming` 字段的旧预设**回退。这一份钉的就是那条回退路：
 *
 *   ① 默认设置（没有任何 `streaming` 设置）+ 旧预设 ⇒ 发送后**跑的过程中** `[data-line="narration"]`
 *      一条都不许出现；完成时整段正文一次出现，请求体是 `stream:false`。
 *      这一臂用 `page.route` 顶替服务商、**每条请求延迟 300ms** 再回一整段 JSON ——
 *      mock 在拿不到 `onChunk` 时是同步返回的（`core/mock.ts`），没有可观测窗口；
 *      延迟响应才让「跑的过程中没有正文」可判。仍然不联外网。
 *   ② 种 `Settings.streaming:true` + 旧预设（无字段）⇒ mock 逐块出字（长度在增长），
 *      完成时正文逐字正确 —— 旧全局开关的回退还活着，设置页已经没有它的入口。
 */
import { expect, test } from '@playwright/test'
import { setTimeout as sleep } from 'node:timers/promises'
import { boot, KEYS, makeCard, makeSave, openStory, readStorage, slowMock } from './support/app.js'

const CARD_ID = 'c1'
const SAVE_ID = 's1'
const ONE_SHOT_TEXT = 'ONE_SHOT_TEXT'
const MOCK_TEXT = '[mock] turn 1: act one'

/** 真 provider 预设：请求会被 `page.route` 拦掉 */
const REAL_PRESET = {
  id: 'p-real',
  name: 'real',
  provider: 'openai-compatible',
  baseUrl: 'https://mock.invalid/v1',
  apiKey: 'test-key',
  model: 'fake-model',
  reasoning: 'off',
}

/** 一条 OpenAI 形状的**非流式**回复（整段正文 + usage） */
function jsonReply(content) {
  return JSON.stringify({
    id: 'chatcmpl-1',
    object: 'chat.completion',
    created: 1,
    model: 'fake-model',
    choices: [{ index: 0, message: { role: 'assistant', content }, finish_reason: 'stop' }],
    usage: { prompt_tokens: 3, completion_tokens: 4, total_tokens: 7 },
  })
}

test.describe('旧全局流式设置（只对缺 streaming 字段的旧预设生效）', () => {
  test('默认设置：跑的过程中没有半截正文；完成时整段一次出现；请求体 stream:false', async ({ page }) => {
    const card = makeCard()
    const bodies = []
    await page.route('**/chat/completions', async (intercepted) => {
      bodies.push(intercepted.request().postDataJSON())
      // 每条请求都压 300ms：四个节点 ≈1.2s 的窗口，足以在「跑的过程中」取样
      await sleep(300)
      await intercepted.fulfill({
        status: 200,
        headers: { 'content-type': 'application/json' },
        body: jsonReply(ONE_SHOT_TEXT),
      })
    })

    await boot(page, {
      storage: { [KEYS.cards]: [card], [KEYS.saves]: [makeSave(card)], [KEYS.presets]: [REAL_PRESET] },
    })
    await openStory(page, CARD_ID, SAVE_ID)

    await page.locator('[data-action-input]').fill('act one')
    await page.locator('[data-send]').click()
    await expect(page.locator('[data-stop]'), '发送之后应当处在「跑」的状态').toBeVisible()

    // 跑的过程中取样：正文一条都不许出现（流式那条路会在这里长出半截）
    for (let tick = 0; tick < 6; tick += 1) {
      expect(await page.locator('[data-line="narration"]').count(), '默认关：跑的过程中出现了半截正文').toBe(
        0,
      )
      await page.waitForTimeout(100)
    }

    // 第一个请求已经发出：非流式路径必须显式 stream:false（旧预设没有字段、设置也没有开）
    await expect.poll(() => bodies.length, { timeout: 5_000 }).toBeGreaterThan(0)
    expect(bodies[0].stream, '默认关时请求体必须是 stream:false').toBe(false)

    // 完成：整段正文一次出现（不是拼出来的）
    await expect(page.locator('[data-line="narration"]')).toHaveCount(1, { timeout: 15_000 })
    await expect(page.locator('[data-line="narration"]')).toHaveText(ONE_SHOT_TEXT)
    await expect(page.locator('[data-turn]')).toHaveText('1')
    expect(bodies, '四个节点各一次调用').toHaveLength(4)
    for (const [index, body] of bodies.entries()) {
      expect(body.stream, `第 ${index + 1} 跳不是 stream:false`).toBe(false)
    }
  })

  test('旧全局开关打开 ⇒ 缺字段的旧预设仍然逐块出字；预设表一个字没写', async ({ page }) => {
    const card = makeCard()
    await boot(page, {
      storage: {
        [KEYS.cards]: [card],
        [KEYS.saves]: [makeSave(card)],
        [KEYS.presets]: [slowMock(60)],
        // 旧全局开关：设置页已经没有它的入口，只留作旧预设的回退
        [KEYS.settings]: { streaming: true },
      },
    })

    await openStory(page, CARD_ID, SAVE_ID)
    await page.locator('[data-action-input]').fill('act one')
    await page.locator('[data-send]').click()

    const narration = page.locator('[data-line="narration"]')
    await expect(narration, '旧全局开关打开后正文没有先出现半截').toHaveCount(1)
    const lengthOf = async () => ((await narration.textContent()) ?? '').length
    const first = await lengthOf()
    expect(first, '第一段不该已经是整段文字').toBeLessThan(MOCK_TEXT.length)
    await expect.poll(lengthOf, { timeout: 10_000 }).toBeGreaterThan(first)

    await expect(narration).toHaveText(MOCK_TEXT, { timeout: 15_000 })
    await expect(page.locator('[data-turn]')).toHaveText('1')

    // 回退只读：不许把 `streaming` 迁移进旧预设（定形说「无字段就是回退」）
    expect(
      Object.prototype.hasOwnProperty.call((await readStorage(page, KEYS.presets))[0], 'streaming'),
      '旧预设被写入了 streaming 字段',
    ).toBe(false)
  })
})
