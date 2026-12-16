/**
 * 晨风镇样例卡（首次打开种入）· 故事 n 旁的手动「生图」按钮（2026-12-16）。
 *
 * 契约：`.team/test/2026-12-16/契约与测试.md` §2 / §7。
 * 样例卡现在带 imageNode ⇒ 新建存档、跑一回合后，story 1 的 narration 旁出现「生图」；
 * 不点就不生成（没有图、没有在途文案）。
 */
import { expect, test } from '@playwright/test'
import { boot, createSave, KEYS, MOCK_PRESET, openStory, playTurn, readStorage } from './support/app.js'

const EXPECTED_IMAGE_NODE = {
  reads: ['0', '1.1', '4', '5'],
  historyTurns: 1,
  retryCount: 1,
  prompt:
    '按本轮故事与读到的世界状态画一张 9:16 竖幅叙事插画。以当前场景为中心，准确呈现地点、天气、人物、服装与装备；人物和场景只使用故事与状态里出现过的内容。画面不要出现文字、水印或界面元素。',
}

test('晨风镇：种下去就带 imageNode；story 1 旁有手动「生图」、不自动生成', async ({ page }) => {
  await boot(page, { sample: true, storage: { [KEYS.presets]: [MOCK_PRESET] } })
  await expect(page.locator('[data-card-id]')).toHaveCount(1)

  const cards = await readStorage(page, KEYS.cards)
  expect(cards).toHaveLength(1)
  expect(cards[0].imageNode).toEqual(EXPECTED_IMAGE_NODE)

  const cardId = cards[0].id
  const saveId = await createSave(page, cardId)
  await openStory(page, cardId, saveId)

  // 样例卡的开场正文非空 ⇒ 跑一回合后 narration 有 2 条（开场 + story 1）
  await playTurn(page, 'act one', 2)
  const story = page.locator('[data-line="narration"][data-line-turn="1"]')
  await expect(story).toHaveCount(1)
  await expect(story.locator('[data-image-generate="1"]')).toHaveText('生图')
  await expect(page.locator('[data-image-generate]')).toHaveCount(1)

  // 只有手动按钮：不点就不生成
  await page.waitForTimeout(600)
  await expect(page.locator('img[data-story-image]')).toHaveCount(0)
  await expect(page.locator('[data-story]')).not.toContainText('正在生成图片')
})
