/**
 * 本机配图 · 设置页的「本机 AI 配图」安装 / 连接卡（2026-12-16 第 2 关 e2e）。
 *
 * 契约：`.team/test/2026-12-16/契约与测试.md` §5。
 * 这块只负责安装与连接：没有测试图，没有自动配图 / 画风 / 每轮张数 / 保存配图，
 * 没有说明性小字。三种状态文案是「未安装 / 未连接 / 已连接」。
 *
 * 真实安装器与本地服务不在本关的测试范围里（模型下载未完成）；这里只钉入口的结构与三态文案。
 */
import { expect, test } from '@playwright/test'
import { boot, route } from './support/app.js'

const CORS = {
  'Access-Control-Allow-Origin': 'http://localhost:4176',
  'Access-Control-Allow-Methods': 'GET, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
  'Access-Control-Allow-Private-Network': 'true',
}

async function openSettings(page) {
  // 默认把本机服务当成不可达：不依赖跑测试的机器上有没有开 sd-server
  await page.route('http://127.0.0.1:1234/**', (route0) => route0.abort())
  await boot(page, { hash: route.settings })
  await expect(page.locator('[data-page="settings"]')).toBeVisible()
}

test.describe('设置页 · 本机 AI 配图卡', () => {
  test('有安装 / 连接卡；没有安装时显示「未安装」与下载入口', async ({ page }) => {
    await openSettings(page)
    const card = page.locator('[data-image-install]')
    await expect(card).toHaveCount(1)
    await expect(card).toBeVisible()
    await expect(card).toContainText('本机 AI 配图')
    await expect(card.locator('[data-image-status]')).toHaveText('未安装')
    await expect(card.locator('[data-image-download]')).toBeVisible()
    await expect(card.locator('[data-image-recheck]')).toHaveCount(0)
  })

  test('下载入口是真实的 zip 链接（不是死按钮）', async ({ page }) => {
    await openSettings(page)
    const link = page.locator('[data-image-install] [data-image-download]')
    await expect(link).toHaveCount(1)
    await expect(link).toHaveRole('link')
    const href = await link.evaluate((element) => element.href)
    expect(href, '下载入口没有 href').toBeTruthy()
    expect(href.endsWith('/TavernGame/downloads/TavernGame-Image-Helper.zip')).toBe(true)
    const response = await page.request.get(href)
    expect(response.status(), '助手 zip 取不到（下载链接是死的）').toBe(200)
    const body = await response.body()
    expect(body.subarray(0, 2).toString('latin1'), '下到的不是 zip').toBe('PK')
  })

  test('本机服务可达 → 已连接；不显示下载 / 重新检测', async ({ page }) => {
    await page.route('http://127.0.0.1:1234/**', (route0) =>
      route0.fulfill({ status: 200, contentType: 'application/json', headers: CORS, body: '{}' }),
    )
    await boot(page, { hash: route.settings })
    const card = page.locator('[data-image-install]')
    await expect(card.locator('[data-image-status]')).toHaveText('已连接')
    await expect(card.locator('[data-image-download]')).toHaveCount(0)
    await expect(card.locator('[data-image-recheck]')).toHaveCount(0)
  })

  test('下载过但服务不可达 → 未连接；重新检测可达后 → 已连接', async ({ page }) => {
    let reachable = false
    await page.route('http://127.0.0.1:1234/**', (route0) =>
      reachable
        ? route0.fulfill({ status: 200, contentType: 'application/json', headers: CORS, body: '{}' })
        : route0.abort(),
    )
    await page.addInitScript(() => window.localStorage.setItem('tg2.imageHelperDownloaded', '1'))
    await boot(page, { hash: route.settings })
    const card = page.locator('[data-image-install]')
    await expect(card.locator('[data-image-status]')).toHaveText('未连接')
    const recheck = card.locator('[data-image-recheck]')
    await expect(recheck).toHaveCount(1)
    reachable = true
    await recheck.click()
    await expect(card.locator('[data-image-status]')).toHaveText('已连接')
  })

  test('没有测试图 / 自动配图 / 画风 / 张数 / 保存配图 / 导入导出，也没有说明性小字', async ({ page }) => {
    await openSettings(page)
    const card = page.locator('[data-image-install]')
    await expect(card).toHaveCount(1)

    for (const hook of [
      '[data-image-test]',
      '[data-image-auto]',
      '[data-image-per-round]',
      '[data-image-style]',
      '[data-image-count]',
      '[data-image-save]',
      '[data-image-import]',
      '[data-image-export]',
    ]) {
      await expect(page.locator(hook), `不该出现 ${hook}`).toHaveCount(0)
    }
    await expect(card.locator('button', { hasText: '测试' })).toHaveCount(0)
    await expect(card.locator('.hint, [data-hint], small')).toHaveCount(0)

    const text = await card.innerText()
    expect(text, '设置卡里不该出现生成设置或测试入口').not.toMatch(/自动配图|画风|张数|保存图片|测试/)
  })
})
