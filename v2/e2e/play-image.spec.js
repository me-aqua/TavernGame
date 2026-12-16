/**
 * 本机配图 · 对话页每条故事 n 旁的「生图」按钮（2026-12-16 第 2 关 e2e）。
 *
 * 契约：`.team/test/2026-12-16/契约与测试.md` §2 / §6。
 *   · 生图按钮挂在**模型输出的故事 n** 上，不在行动气泡里；
 *   · 只有手动点「生图」才发生；打开页面不自动生成；
 *   · 图随存档：种子里的 `save.images` 按故事 n 显示在正文下面；
 *   · 没有单独的保存图片按钮，也没有导入 / 导出 / 画风 / 张数开关。
 *
 * 不碰真实模型 / 本地服务：这里只种存档、看静态结构与手动入口。
 */
import { expect, test } from '@playwright/test'
import {
  boot,
  KEYS,
  makeCard,
  makeSave,
  MOCK_PRESET,
  route,
  turnEvents,
  withImageNode,
  withPreInjection,
} from './support/app.js'

const CARD_ID = 'c-play-image'
const SAVE_ID = 's-play-image'
const IMG_ONE =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='
const IMG_TWO =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAFgwJ/lK5cAAAAAElFTkSuQmCC'

function playCard() {
  return withImageNode(withPreInjection({ ...makeCard(), id: CARD_ID }), {
    reads: ['1'],
    historyTurns: 2,
    retryCount: 0,
  })
}

function playSave(card, { images = [] } = {}) {
  return makeSave(card, {
    id: SAVE_ID,
    name: 'image save',
    turn: 2,
    events: [...turnEvents(1, 'ACT_ONE', 'STORY_ONE'), ...turnEvents(2, 'ACT_TWO', 'STORY_TWO')],
    images,
  })
}

async function openPlay(page, save) {
  const card = save.cardSnapshot
  await boot(page, {
    hash: route.play(CARD_ID, SAVE_ID),
    storage: {
      [KEYS.cards]: [card],
      [KEYS.presets]: [MOCK_PRESET],
      [KEYS.saves]: [save],
    },
  })
  await expect(page.locator('[data-page="play"]')).toBeVisible()
  await expect(page.locator('[data-line="narration"]')).toHaveCount(2)
}

test.describe('生图按钮：每条故事 n 一个，手动', () => {
  test('故事 1 / 2 各自有「生图」；行动气泡里没有', async ({ page }) => {
    const card = playCard()
    await openPlay(page, playSave(card))

    for (const turn of [1, 2]) {
      const line = page.locator(`[data-line="narration"][data-line-turn="${turn}"]`)
      await expect(line, `故事 ${turn} 的叙事行`).toHaveCount(1)
      await expect(line.locator(`[data-image-generate="${turn}"]`)).toHaveCount(1)
      await expect(line.locator(`[data-image-generate="${turn}"]`)).toHaveText('生图')
    }
    await expect(page.locator('[data-image-generate]')).toHaveCount(2)
    await expect(page.locator('[data-line="action"] [data-image-generate]')).toHaveCount(0)
    await expect(page.locator('[data-image-auto]')).toHaveCount(0)
    await expect(page.locator('[data-image-style]')).toHaveCount(0)
    await expect(page.locator('[data-image-count]')).toHaveCount(0)
  })

  test('打开页面不自动生成：只有手动按钮，没有在途文案', async ({ page }) => {
    const card = playCard()
    await openPlay(page, playSave(card))
    await page.waitForTimeout(600)

    await expect(page.locator('img[data-story-image]')).toHaveCount(0)
    await expect(page.locator('[data-image-generate]')).toHaveText(['生图', '生图'])
    await expect(page.locator('[data-story]')).not.toContainText('正在生成图片')
  })
})

test.describe('图片随存档：挂回对应故事，没有保存 / 导入导出', () => {
  test('种子里的 save.images 按 turn 显示在故事 n 正文下面（同一轮多张也都在）', async ({ page }) => {
    const card = playCard()
    const save = playSave(card, {
      images: [
        { id: 'img-1', turn: 1, src: IMG_ONE },
        { id: 'img-2', turn: 1, src: IMG_TWO },
        { id: 'img-3', turn: 2, src: IMG_ONE },
      ],
    })
    await openPlay(page, save)

    await expect(page.locator('img[data-story-image="1"]')).toHaveCount(2)
    await expect(page.locator('img[data-story-image="2"]')).toHaveCount(1)
    const follows = await page.evaluate(`(() => {
      const line = document.querySelector('[data-line="narration"][data-line-turn="1"]')
      const image = document.querySelector('img[data-story-image="1"]')
      if (!line || !image) return false
      return Boolean(line.compareDocumentPosition(image) & Node.DOCUMENT_POSITION_FOLLOWING)
    })()`)
    expect(follows, '图片必须在故事正文下面').toBe(true)

    await expect(page.locator('[data-image-save]')).toHaveCount(0)
    await expect(page.locator('[data-image-import]')).toHaveCount(0)
    await expect(page.locator('[data-image-export]')).toHaveCount(0)
  })
})
