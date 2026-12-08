/**
 * 非法卡 / 非法存档的删除（老板 2026-11-30 20:51 追加口径）。
 *
 * 现状：非法行**没有任何入口**，所以盘上一条坏数据只能手改 localStorage。本票要给非法行一颗删除：
 *   · 钩子 `[data-invalid-card-delete]` / `[data-invalid-save-delete]`（与合法行的
 *     `[data-card-delete]` / `[data-save-delete]` **不同名**）；
 *   · 删除**不许依赖 `id`**：坏项的 `id` 可能缺失 / 不是字符串，行仍然要删得掉；
 *   · 只删那一条：合法项与别的坏项的值（JSON 解析值）一个字节的字都不许改；
 *   · 走现有确认层（`[data-confirm]` + `[data-confirm-cancel]` / `[data-confirm-ok]`）；
 *     取消 ⇒ 盘上不动；
 *   · 既有口径保持：非法行没有 `[data-card-edit]` / `[data-card-rename]` / `[data-card-delete]`
 *     （存档是 `[data-save-rename]` / `[data-save-delete]`），点行本身也不跳页。
 *
 * 判的是**解析值**不是字节：整表写回会重新序列化（缩进 / 数字写法会变），
 * 所以存活项用「两边 `JSON.parse` 之后深相等」量；取消那一格要求**一个字节都不写**，才用原始字符串比。
 */
import { expect, test } from '@playwright/test'
import {
  boot,
  CJK,
  KEYS,
  makeCard,
  makeSave,
  MOCK_PRESET,
  nodeModelsFor,
  readRaw,
  withPreInjection,
} from './support/app.js'

const CARD_ID = 'c1'
const SAVE_ID = 's1'

/** 坏卡：缺 `opening`（E_VALIDATION），再把 `id` 拿掉 / 换成非字符串 —— 行仍然要能认出来 */
function badCard(name, id) {
  const card = makeCard()
  card.name = name
  card.prompts = card.prompts.filter((prompt) => prompt.id !== 'opening')
  if (id === undefined) delete card.id
  else card.id = id
  return card
}

/** 坏存档：树还是阶段 1 的 `{day,hour}`（E_VALIDATION），`id` 同样拿掉 / 换类型 */
function badSave(card, name, id) {
  const save = makeSave(card)
  save.name = name
  save.tree = { ...save.tree, 0: { day: 1, hour: 8 } }
  if (id === undefined) delete save.id
  else save.id = id
  return save
}

/** 按行里的名字定位那一条非法行（坏项可能没有 id，不能靠 `data-*-id` 找） */
const invalidCardRow = (page, name) => page.locator('[data-invalid-card]').filter({ hasText: name })
const invalidSaveRow = (page, name) => page.locator('[data-invalid-save]').filter({ hasText: name })

const parsed = async (page, key) => JSON.parse(await readRaw(page, key))

test('非法卡可以删：不靠 id、只删那一条；取消不写盘；合法卡与另一条坏卡值不变', async ({ page }) => {
  // 合法卡按**现在**的形状种（含前置注入）：删坏行写回的是「读进来的那张表」，
  // 缺预置块的老卡会被补一块，看起来就像「删坏卡改写了合法卡」
  const card = withPreInjection(makeCard())
  const badNoId = badCard('BAD_CARD_NO_ID', undefined)
  const badNumericId = badCard('BAD_CARD_NUMERIC_ID', 42)
  await boot(page, {
    storage: {
      [KEYS.cards]: [card, badNoId, badNumericId],
      [KEYS.saves]: [makeSave(card)],
      [KEYS.presets]: [MOCK_PRESET],
      [KEYS.nodeModels]: { [card.id]: nodeModelsFor(card) },
    },
  })
  const rawBefore = await readRaw(page, KEYS.cards)
  const before = JSON.parse(rawBefore)
  const savesBefore = await readRaw(page, KEYS.saves)
  const modelsBefore = await readRaw(page, KEYS.nodeModels)
  const homeUrl = page.url()

  await expect(page.locator('[data-invalid-card]'), '两条坏卡各一行').toHaveCount(2)
  const row = invalidCardRow(page, 'BAD_CARD_NO_ID')
  await expect(row, '坏卡行要在').toHaveCount(1)
  await expect(row.locator('[data-invalid-card-delete]'), '坏卡行要有自己的删除钩子').toHaveCount(1)
  await expect(row.locator('[data-card-delete]'), '坏卡行不许挂合法行的删除钩子').toHaveCount(0)
  await expect(
    row.locator('[data-card-edit], [data-card-rename], [data-card-delete]'),
    '坏卡行仍然没有任何正常入口',
  ).toHaveCount(0)
  await expect(row.locator('[data-invalid-reason]')).toHaveText(CJK)

  // 点行本身不跳页（删除按钮还没点）
  await row.locator('[data-invalid-name]').click()
  await expect(page).toHaveURL(homeUrl)
  await expect(page.locator('[data-page="home"]')).toBeVisible()

  // 取消：盘上一个字节都不动，两条坏卡都还在
  await row.locator('[data-invalid-card-delete]').click()
  await expect(page.locator('[data-confirm]'), '删除坏卡先走确认层').toBeVisible()
  await expect(page.locator('[data-confirm]')).toContainText(CJK)
  await expect(page, '点删除按钮不许顺带跳页').toHaveURL(homeUrl)
  await page.locator('[data-confirm-cancel]').click()
  await expect(page.locator('[data-confirm]')).toHaveCount(0)
  expect(await readRaw(page, KEYS.cards), '取消 ⇒ 盘上一个字节都不动').toBe(rawBefore)
  await expect(page.locator('[data-invalid-card]')).toHaveCount(2)

  // 再点、确认：只删这一条
  await row.locator('[data-invalid-card-delete]').click()
  await expect(page.locator('[data-confirm]')).toBeVisible()
  await page.locator('[data-confirm-ok]').click()
  await expect(page.locator('[data-confirm]')).toHaveCount(0)

  await expect(page.locator('[data-invalid-card]'), '另一条坏卡必须还在').toHaveCount(1)
  await expect(invalidCardRow(page, 'BAD_CARD_NUMERIC_ID')).toHaveCount(1)
  await expect(invalidCardRow(page, 'BAD_CARD_NO_ID'), '被删那一行要消失').toHaveCount(0)
  await expect(page.locator(`[data-card-id="${CARD_ID}"]`), '合法卡不能被拖下水').toBeVisible()
  await expect(page.locator(`[data-card-id="${CARD_ID}"] [data-card-edit]`)).toBeVisible()

  const after = await parsed(page, KEYS.cards)
  expect(after, '只少这一条').toHaveLength(2)
  expect(after[0], '合法卡的值被改写了').toEqual(before[0])
  expect(after[1], '存活坏卡的值被改写了').toEqual(before[2])
  expect(
    after.some((entry) => entry.name === 'BAD_CARD_NO_ID'),
    '被删的坏卡还留在盘上',
  ).toBe(false)
  // 不级联：删非法卡不动存档 / 不动模型映射
  expect(await readRaw(page, KEYS.saves), '删非法卡不许动存档').toBe(savesBefore)
  expect(await readRaw(page, KEYS.nodeModels), '删非法卡不许动模型映射').toBe(modelsBefore)
  await expect(page.locator(`[data-save-id="${SAVE_ID}"]`), '合法存档不能被级联删掉').toBeVisible()

  // 刷新后：被删那一行不再出现，另一条坏卡与合法卡照旧
  await page.reload()
  await expect(page.locator('[data-page="home"]')).toBeVisible()
  await expect(page.locator('[data-invalid-card]')).toHaveCount(1)
  await expect(invalidCardRow(page, 'BAD_CARD_NO_ID')).toHaveCount(0)
  await expect(invalidCardRow(page, 'BAD_CARD_NUMERIC_ID')).toHaveCount(1)
  await expect(page.locator(`[data-card-id="${CARD_ID}"]`)).toBeVisible()
})

test('非法存档可以删：不靠 id、只删那一条；取消不写盘；合法存档与另一条坏存档值不变', async ({ page }) => {
  const card = makeCard()
  const badNoId = badSave(card, 'BAD_SAVE_NO_ID', undefined)
  const badNumericId = badSave(card, 'BAD_SAVE_NUMERIC_ID', 42)
  await boot(page, {
    storage: {
      [KEYS.cards]: [card],
      [KEYS.saves]: [makeSave(card), badNoId, badNumericId],
      [KEYS.presets]: [MOCK_PRESET],
    },
  })
  const rawBefore = await readRaw(page, KEYS.saves)
  const before = JSON.parse(rawBefore)
  const cardsBefore = await readRaw(page, KEYS.cards)
  const homeUrl = page.url()

  await expect(page.locator('[data-invalid-save]'), '两条坏存档各一行').toHaveCount(2)
  const row = invalidSaveRow(page, 'BAD_SAVE_NO_ID')
  await expect(row, '坏存档行要在').toHaveCount(1)
  await expect(row.locator('[data-invalid-save-delete]'), '坏存档行要有自己的删除钩子').toHaveCount(1)
  await expect(row.locator('[data-save-delete]'), '坏存档行不许挂合法行的删除钩子').toHaveCount(0)
  await expect(
    row.locator('[data-save-rename], [data-save-delete]'),
    '坏存档行仍然没有改名 / 删除入口',
  ).toHaveCount(0)
  await expect(row.locator('[data-invalid-reason]')).toHaveText(CJK)

  // 点行本身不进对话页
  await row.locator('[data-invalid-name]').click()
  await expect(page).toHaveURL(homeUrl)
  await expect(page.locator('[data-page="home"]')).toBeVisible()

  // 取消：盘上一个字节都不动，两条坏存档都还在
  await row.locator('[data-invalid-save-delete]').click()
  await expect(page.locator('[data-confirm]'), '删除坏存档先走确认层').toBeVisible()
  await expect(page.locator('[data-confirm]')).toContainText(CJK)
  await expect(page, '点删除按钮不许顺带进对话页').toHaveURL(homeUrl)
  await page.locator('[data-confirm-cancel]').click()
  await expect(page.locator('[data-confirm]')).toHaveCount(0)
  expect(await readRaw(page, KEYS.saves), '取消 ⇒ 盘上一个字节都不动').toBe(rawBefore)
  await expect(page.locator('[data-invalid-save]')).toHaveCount(2)

  // 再点、确认：只删这一条
  await row.locator('[data-invalid-save-delete]').click()
  await expect(page.locator('[data-confirm]')).toBeVisible()
  await page.locator('[data-confirm-ok]').click()
  await expect(page.locator('[data-confirm]')).toHaveCount(0)

  await expect(page.locator('[data-invalid-save]'), '另一条坏存档必须还在').toHaveCount(1)
  await expect(invalidSaveRow(page, 'BAD_SAVE_NUMERIC_ID')).toHaveCount(1)
  await expect(invalidSaveRow(page, 'BAD_SAVE_NO_ID'), '被删那一行要消失').toHaveCount(0)
  await expect(page.locator(`[data-save-id="${SAVE_ID}"]`), '合法存档不能被拖下水').toBeVisible()

  const after = await parsed(page, KEYS.saves)
  expect(after, '只少这一条').toHaveLength(2)
  expect(after[0], '合法存档的值被改写了').toEqual(before[0])
  expect(after[1], '存活坏存档的值被改写了').toEqual(before[2])
  expect(
    after.some((entry) => entry.name === 'BAD_SAVE_NO_ID'),
    '被删的坏存档还留在盘上',
  ).toBe(false)
  // 不级联：删非法存档不动卡
  expect(await readRaw(page, KEYS.cards), '删非法存档不许动卡').toBe(cardsBefore)

  // 刷新后：被删那一行不再出现，另一条坏存档与合法存档照旧
  await page.reload()
  await expect(page.locator('[data-page="home"]')).toBeVisible()
  await expect(page.locator('[data-invalid-save]')).toHaveCount(1)
  await expect(invalidSaveRow(page, 'BAD_SAVE_NO_ID')).toHaveCount(0)
  await expect(invalidSaveRow(page, 'BAD_SAVE_NUMERIC_ID')).toHaveCount(1)
  await expect(page.locator(`[data-save-id="${SAVE_ID}"]`)).toBeVisible()
})

test('重复的坏 raw（卡：42 / 42）：删第一行只少一条，另一条原样留着', async ({ page }) => {
  const card = withPreInjection(makeCard())
  await boot(page, { storage: { [KEYS.cards]: [card, 42, 42], [KEYS.presets]: [MOCK_PRESET] } })
  await expect(page.locator('[data-invalid-card]'), '两条坏 raw 各一行').toHaveCount(2)

  await page.locator('[data-invalid-card]').first().locator('[data-invalid-card-delete]').click()
  await expect(page.locator('[data-confirm]')).toBeVisible()
  await page.locator('[data-confirm-ok]').click()
  await expect(page.locator('[data-confirm]')).toHaveCount(0)
  await expect(page.locator('[data-invalid-card]'), '只删掉一条').toHaveCount(1)

  const after = await parsed(page, KEYS.cards)
  expect(after, '合法卡 + 剩下的那条坏 raw').toHaveLength(2)
  expect(after[0]).toEqual(card)
  expect(after[1], '值相同的另一条不许被一起删掉').toBe(42)

  await page.reload()
  await expect(page.locator('[data-invalid-card]')).toHaveCount(1)
})

test('重复的坏 raw（存档：42 / 42）：删第一行只少一条，另一条原样留着', async ({ page }) => {
  const card = makeCard()
  await boot(page, {
    storage: { [KEYS.cards]: [card], [KEYS.saves]: [makeSave(card), 42, 42], [KEYS.presets]: [MOCK_PRESET] },
  })
  await expect(page.locator('[data-invalid-save]'), '两条坏 raw 各一行').toHaveCount(2)

  await page.locator('[data-invalid-save]').first().locator('[data-invalid-save-delete]').click()
  await expect(page.locator('[data-confirm]')).toBeVisible()
  await page.locator('[data-confirm-ok]').click()
  await expect(page.locator('[data-confirm]')).toHaveCount(0)
  await expect(page.locator('[data-invalid-save]'), '只删掉一条').toHaveCount(1)

  const after = await parsed(page, KEYS.saves)
  expect(after, '合法存档 + 剩下的那条坏 raw').toHaveLength(2)
  expect(after[0]).toEqual(makeSave(card))
  expect(after[1], '值相同的另一条不许被一起删掉').toBe(42)

  await page.reload()
  await expect(page.locator('[data-invalid-save]')).toHaveCount(1)
})
