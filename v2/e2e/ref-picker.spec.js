/**
 * 阶段 7 · 补充小项（老板 2026-12-01 确认）：**引用选择器不许把当前选中项踢出候选表**。
 *
 * 口径（写进 Stage 7 契约 §8.5 的测试面）：
 *   · 当前目标继续出现在候选里；选择器不按「已经选过」过滤；
 *   · 点当前目标 = **合法 no-op**（关选择器、值不变、保存 0 错、不弹错误）；
 *   · `[data-ref-empty]`（`editor.refNoCandidate`）只在源真的空 / 筛选后没有 item 时出现；
 *     源里恰好只有当前目标时**不许**出现这句误导提示；
 *   · 嵌套源的逐层实例下拉（`[data-ref-scope]`）行为不变：候选仍按上层实例现算，
 *     当前实例继续出现在下拉里，换实例仍然作废旧目标。
 *
 * 只量玩家点得出来的东西；`RefValueEditor` / `RefPicker` 的数据取数（`candidatesOf`）由现有
 * 单测与 e2e 共同覆盖，这里不重复实现一遍筛选规则。
 */
import { expect, test } from '@playwright/test'
import { KEYS, MOCK_PRESET, boot, readStorage, route, saveDraft } from './support/app.js'
import { ID, refCard } from './support/ref-fixtures.js'
import { nestedSourceCard } from '../tests/support/stage5-ref-fixtures.js'

const row = (code) => `[data-state-item="${code}"]`
const initialRow = (path) => `[data-initial-row="${path}"]`

/** 开卡编辑器 */
async function openCard(page, card = refCard()) {
  await boot(page, {
    storage: { [KEYS.cards]: [card], [KEYS.presets]: [MOCK_PRESET] },
    hash: route.edit(card.id),
  })
  await expect(page.locator('[data-page="editor"]')).toBeVisible()
  await expect(page.locator('[data-state-tree]')).toBeVisible()
}

async function select(page, code) {
  await page.locator(row(code)).click()
  await expect(page.locator(`${row(code)}.selected, ${row(code)}[data-selected]`)).toHaveCount(1)
}

/** 选择器里此刻**可选**的候选 id */
async function candidateIds(page) {
  return page
    .locator('[data-ref-candidate]:not([disabled])')
    .evaluateAll((rows) => rows.map((item) => item.getAttribute('data-ref-candidate')))
}

/** 保存并返回硬错误条数（0 = 保存成功；警告层由 helper 处理） */
const save = (page) => saveDraft(page)

/** 根 `2` 的初始值表 */
async function initialTable(page) {
  const card = (await readStorage(page, KEYS.cards))[0]
  return card.state.find((item) => item.code === '2').initial
}

test.describe('当前目标继续出现在候选里（Stage 7 §8.5）', () => {
  test('普通源：当前目标也在候选表里；选别的 item 照旧写回', async ({ page }) => {
    await openCard(page)
    await select(page, '2')
    const scope = initialRow('2.8')

    await page.locator(`${scope} [data-ref-choose]`).click()
    await expect(page.locator('[data-ref-picker]')).toBeVisible()
    expect(await candidateIds(page), '短剑 + 当前目标斗篷（筛选 = 是）').toEqual([ID.sword, ID.cloak])
    await expect(page.locator('[data-ref-picker]'), '当前目标也显示投影文字').toContainText('斗篷')

    await page.locator(`[data-ref-candidate="${ID.sword}"]`).click()
    await expect(page.locator(`${scope} [data-ref-row]`)).toContainText('短剑')
    expect(await save(page), '草稿要保存才落盘').toBe(0)
    expect(await initialTable(page).then((table) => table['2.8'])).toBe(ID.sword)
  })

  test('源里恰好只有当前目标：仍列这一条、没有「没有候选」提示；点同一条是 no-op', async ({ page }) => {
    await openCard(page)
    await select(page, '2')
    const scope = initialRow('2.11')

    await expect(page.locator(`${scope} [data-ref-empty]`), '源里还有当前目标 ⇒ 不许说没有候选').toHaveCount(
      0,
    )
    await page.locator(`${scope} [data-ref-choose]`).click()
    expect(await candidateIds(page), '只有这一条，但它必须列出来').toEqual(['id_1'])
    await page.locator('[data-ref-candidate="id_1"]').click()
    await expect(page.locator('[data-ref-picker]'), '点同一条也正常收起').toHaveCount(0)
    await expect(page.locator(`${scope} [data-ref-row]`)).toContainText('甲板')

    expect(await save(page), '同一条是合法 no-op，保存 0 错').toBe(0)
    expect(await initialTable(page).then((table) => table['2.11']), '值不变').toBe('id_1')
  })

  test('筛选后没有 item ⇒ 仍然给「没有候选」提示，选择器 0 条候选', async ({ page }) => {
    await openCard(page)
    await select(page, '2')
    // 把源数组三条都改成「可手持 = 否」：筛选 = 是 的引用（2.8）当场没有候选
    for (const index of [1, 2]) {
      await page
        .locator(
          `[data-array="2.4"] [data-array-item][data-array-index="${index}"] [data-array-field="2.4.3"]`,
        )
        .selectOption('否')
    }
    const scope = initialRow('2.8')
    await expect(page.locator(`${scope} [data-ref-empty]`), '筛选后没有候选 ⇒ 提示要在').toBeVisible()
    await page.locator(`${scope} [data-ref-choose]`).click()
    await expect(page.locator('[data-ref-candidate]'), '筛选后 0 条候选').toHaveCount(0)
    await page.locator('[data-ref-picker-close]').click()
  })
})

test.describe('嵌套源：逐层实例选择不变（Stage 7 §8.5）', () => {
  test('当前目标也在候选里；scope 下拉仍列当前实例，选同一条是 no-op', async ({ page }) => {
    await openCard(page, nestedSourceCard())
    await select(page, '2')
    const scope = initialRow('2.8')

    await expect(page.locator(`${scope} [data-ref-scope]`), '一格 scope').toHaveCount(1)
    await expect(page.locator(`${scope} [data-ref-scope="0"]`), '当前实例不变').toHaveValue('id_1')
    await expect(page.locator(`${scope} [data-ref-row]`), '当前目标是绷带').toContainText('绷带')

    await page.locator(`${scope} [data-ref-choose]`).click()
    expect(await candidateIds(page), '当前实例的两条都在，含当前目标').toEqual(['id_1', 'id_2'])
    await page.locator('[data-ref-candidate="id_2"]').click()
    await expect(page.locator('[data-ref-picker]'), '点同一条也正常收起').toHaveCount(0)
    await expect(page.locator(`${scope} [data-ref-scope="0"]`), 'scope 一个字不动').toHaveValue('id_1')
    await expect(page.locator(`${scope} [data-ref-row]`)).toContainText('绷带')
    expect(await save(page), 'no-op 保存 0 错').toBe(0)
  })
})
