/**
 * 术语：界面上说「游戏卡」（老板 2026-11-26 改的名）。
 *
 * 判的是**看得见的字**：代码标识符与存储键（`tg2.cards` / `Card` / `cardId` …）一个字都不动，
 * 所以这里只用 `innerText` 取真正渲染出来的文本，不碰任何标识符。
 *
 * 四处**可见**文案用新词（`v2/src/locales/zh-CN.json`）：
 *   · 首页栏标题 `home.cardsTitle`、新建按钮 `home.newCard`、空态 `home.emptyCards`
 *   · 删除确认 `home.deleteCardConfirm`
 *   · 错误文案 `error.missingCard` / `error.cardIdMismatch` / `error.E_VALIDATION.nextStep` / `error.E_CHAIN.message`
 * 判据只认「游戏卡」这个词，不抄整句 —— 措辞可以改，术语不能回退。
 */
import { expect, test } from '@playwright/test'
import { boot, KEYS, makeCard, MOCK_PRESET, route } from './support/app.js'

/** 新词 */
const NEW = '游戏卡'

test.describe('术语：可见文案用「游戏卡」', () => {
  test('首页空态：栏标题 / 新建按钮 / 空态文案都是游戏卡', async ({ page }) => {
    await boot(page, { storage: { [KEYS.presets]: [MOCK_PRESET] } })
    await expect(page.locator('[data-page="home"]')).toBeVisible()
    await expect(page.locator('[data-empty-cards]')).toBeVisible()

    // 栏标题是独立的一段文字（按钮 / 空态各带前缀，所以「恰好一处」= 标题）
    await expect(page.getByText(NEW, { exact: true })).toHaveCount(1)
    await expect(page.getByText(NEW, { exact: true })).toBeVisible()

    // 新建按钮与空态文案
    await expect(page.locator('[data-new-card]')).toContainText(NEW)
    await expect(page.locator('[data-empty-cards]')).toContainText(NEW)
  })

  test('有卡时：列表与删除确认都用游戏卡', async ({ page }) => {
    const card = makeCard()
    await boot(page, { storage: { [KEYS.cards]: [card], [KEYS.presets]: [MOCK_PRESET] } })
    await expect(page.locator('[data-card-id]').first()).toBeVisible()

    await page.locator('[data-card-id] [data-card-delete]').first().click()
    await expect(page.locator('[data-confirm]')).toBeVisible()
    await expect(page.locator('[data-confirm]')).toContainText(NEW)
    await page.locator('[data-confirm-cancel]').click()
  })

  test('错误文案：打开不存在的游戏卡 ⇒ 错误条用游戏卡', async ({ page }) => {
    await boot(page, {
      storage: { [KEYS.presets]: [MOCK_PRESET] },
      hash: route.edit('no-such-card'),
    })
    await expect(page.locator('[data-error]')).toBeVisible()
    await expect(page.locator('[data-error]')).toContainText(NEW)
  })
})
