/**
 * 显示面板 · 扁平结构体的父元素名 e2e（2026-12-07）—— 第 2 关判据。
 *
 * 现象：面板里选 `5 天气`（自身值 `晴朗`，孩子 `5.1 气温` = 18）⇒ 预览 / 游戏页只有
 * `晴朗 气温 18`，父元素名 `天气` 不见了；`showNames:true` 时应是 `天气 晴朗 气温 18`。
 *
 * 判据（真浏览器 / 构建产物）：
 *   · 编辑器预览：面板「天气」选中 ⇒ 恰好一条 `[data-panel-record]`（扁平容器，不是 record 块）；
 *     `showNames:true` 时记录的文字逐字是 `天气晴朗气温18`，`.own .field-name` 是 `天气`；
 *     取消勾选 ⇒ 记录里没有 `天气`，自身值 `晴朗` / 孩子值 `18` 照旧。
 *   · 游戏页：同一张卡的同一条记录也带父元素名。
 *
 * 钩子与 `panels.spec.js` / `panel-display.spec.js` 同一套：
 * `[data-panel-preview]` · `[data-panel-record]` · `[data-panel-show-names]` · `[data-panel-block]`。
 * `showNames:false` 按既有口径藏掉**所有**名字（字段名也一样，见 `panel-display.spec.js`）；
 * 这一票只新增「父元素名也归它管」。
 */
import { expect, test } from '@playwright/test'
import { APP_PATH, boot, KEYS, makeSave, MOCK_PRESET, nodeModelsFor, route } from './support/app.js'
import { weatherCard } from '../tests/support/panels-fixtures.js'

const preview = '[data-panel-form] [data-panel-preview]'
const record = `${preview} [data-panel-record]`
const showNames = '[data-panel-form] [data-panel-show-names]'
const panelRow = '[data-panel-id="panel-1"]'

/** 记录的文本（去掉 DOM 缩进 / 换行；flex 的间距不是文字，别把它当分隔符） */
const textOf = (locator) =>
  locator.evaluate((element) => (element.textContent ?? '').replace(/\s+/g, '').trim())

test('编辑器预览：天气结构体是一条扁平记录，父元素名随 showNames 显示 / 隐藏', async ({ page }) => {
  const card = weatherCard()
  await boot(page, {
    storage: { [KEYS.cards]: [card], [KEYS.presets]: [MOCK_PRESET] },
    hash: route.edit(card.id),
  })
  await expect(page.locator('[data-page="editor"]')).toBeVisible()
  await expect(page.locator('[data-workflow-strip]')).toBeVisible()

  await page.locator(panelRow).click()
  await expect(page.locator(record), '天气 = 恰好一条记录').toHaveCount(1)
  await expect(page.locator(`${preview} [data-panel-layout]`), '孩子全是标量 ⇒ 扁平容器').toHaveAttribute(
    'data-panel-layout',
    'columns',
  )
  await expect(page.locator(`${record} .own .field-name`), 'showNames:true 要显示父元素名').toHaveText('天气')
  expect(await textOf(page.locator(record)), '记录文字：父元素名最前，随后自身值 + 孩子字段').toBe(
    '天气晴朗气温18',
  )

  await page.locator(showNames).uncheck()
  await expect(page.locator(`${record} .field-name`), 'showNames:false 藏掉所有名字').toHaveCount(0)
  const hidden = await textOf(page.locator(record))
  expect(hidden, '取消勾选后记录里不许再有父元素名').not.toContain('天气')
  expect(hidden, '自身值照旧').toContain('晴朗')
  expect(hidden, '孩子值照旧').toContain('18')
})

test('游戏页：同一结构体的记录也带父元素名', async ({ page }) => {
  const card = weatherCard()
  const save = makeSave(card)
  await boot(page, {
    storage: {
      [KEYS.cards]: [card],
      [KEYS.saves]: [save],
      [KEYS.presets]: [MOCK_PRESET],
      [KEYS.nodeModels]: { [card.id]: nodeModelsFor(card) },
    },
  })
  await page.goto(`${APP_PATH}${route.play(card.id, save.id)}`)
  await expect(page.locator('[data-page="play"]')).toBeVisible()

  const gameRecord = page.locator('[data-panel-block="panel-1"] [data-panel-record]')
  await expect(gameRecord, '天气 = 恰好一条记录').toHaveCount(1)
  await expect(
    page.locator('[data-panel-block="panel-1"] [data-panel-record] .own .field-name'),
    '游戏页同样由 showNames 决定父元素名',
  ).toHaveText('天气')
  expect(await textOf(gameRecord), '游戏页记录文字与预览同一份').toBe('天气晴朗气温18')
})
