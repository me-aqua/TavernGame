/**
 * 阶段 4 补充 · 引用（ref）里**不许有搜索控件**（契约 `.team/leader/2026-11-29/阶段4补充-契约.md` §1）。
 *
 * §1 逐条落成判据：
 *   · 引用源选择器（定义层 `[data-ref-form]`）、引用值选择器（值层 `[data-ref-picker]`）里**不再出现搜索框**；
 *   · 不按 id 搜、不按名字搜 —— 只保留列表 / 层级路径；
 *   · 已存在的搜索 hook 与文案一并删掉（`[data-ref-source-search]` / `[data-ref-picker-search]` / 「搜索」字样）。
 *
 * 三段判据：① 定义层没有；② 值层没有；③ 去掉搜索之后两层照旧能用（列表还在、点得到、写回卡里）。
 *
 * ⚠️ 文案检查是判据的一部分，不是措辞癖：§1 点名「文案一并删掉」，而文案在界面上唯一可观测的形态
 *    就是这段文字 / 这个 placeholder。占位文案用 `[placeholder*="搜索"]` 这种**子串**查法，
 *    这样实现改成别的搜索措辞（「按名字过滤」之外还留着「搜索」）也会红。
 * ⚠️ 「已有的非引用搜索照旧」这一条**本版没有对象**：`v2/src` 全树只有这两处搜索控件
 *    （搜索文案只有 `editor.refSourceSearch` / `editor.refSearch` 两条，没有第三个搜索输入框）
 *    ⇒ 不发明一个「非 ref 搜索」来测；这条缺口写在交付说明里。
 */
import { expect, test } from '@playwright/test'
import { KEYS, MOCK_PRESET, boot, route } from './support/app.js'
import { ID, refCard } from './support/ref-fixtures.js'

const row = (code) => `[data-state-item="${code}"]`
const initialRow = (path) => `[data-initial-row="${path}"]`
const refForm = '[data-ref-form]'
const source = '[data-ref-source]'

/** 开卡编辑器（卡 + mock 预设），等状态树出来 */
async function openEditor(page, card = refCard()) {
  await boot(page, {
    storage: { [KEYS.cards]: [card], [KEYS.presets]: [MOCK_PRESET] },
    hash: route.edit(card.id),
  })
  await expect(page.locator('[data-page="editor"]')).toBeVisible()
  await expect(page.locator('[data-state-tree]')).toBeVisible()
}

/** 选中一个状态元素 */
async function select(page, code) {
  await page.locator(row(code)).click()
  await expect(page.locator(`${row(code)}.selected, ${row(code)}[data-selected]`)).toHaveCount(1)
}

/** 引用自：可选的数组 code（只读「没被置灰」的那些；空占位不算） */
async function sourceCodes(page) {
  const options = await page
    .locator(`${source} option`)
    .evaluateAll((all) => all.map((option) => ({ value: option.value, disabled: option.disabled })))
  return options.filter((option) => option.value !== '' && !option.disabled).map((option) => option.value)
}

/** 选择器里此刻**可选**的候选 id（隐藏 / 置灰的都不算） */
async function candidateIds(page) {
  return page
    .locator('[data-ref-candidate]:not([disabled])')
    .evaluateAll((rows) => rows.map((item) => item.getAttribute('data-ref-candidate')))
}

test.describe('引用定义层：没有搜索（§1）', () => {
  test('引用自 / 引用字段 / 筛选那一块：没有搜索框、没有「搜索」字样；源列表与字段照旧', async ({ page }) => {
    await openEditor(page)
    await select(page, '2.5')

    await expect(page.locator(refForm), '2.5 是引用，要显示引用定义块').toBeVisible()
    await expect(
      page.locator('[data-ref-source-search]'),
      '`[data-ref-source-search]` 这个 hook 要删掉（§1）',
    ).toHaveCount(0)
    await expect(page.locator(`${refForm} input[type="search"]`), '定义块里不许有搜索输入框').toHaveCount(0)
    await expect(
      page.locator(`${refForm} [placeholder*="搜索"]`),
      '定义块里不许有「搜索」占位文案',
    ).toHaveCount(0)
    expect(await page.locator(refForm).innerText(), '引用定义块里不许出现「搜索」字样').not.toContain('搜索')
    // 中栏别的行也不许借道冒出搜索框（引用字段表 / 筛选 / 最少最多都在这块里）
    await expect(page.locator('[data-col="middle"] [placeholder*="搜索"]')).toHaveCount(0)

    // 去掉搜索之后列表照旧可用：源下拉是全部容器（含嵌套容器，阶段 5 起），字段仍按源的直接标量字段列
    expect(await sourceCodes(page), '源列表不许跟着一起没了').toEqual(expect.arrayContaining(['1.2', '2.4']))
    expect(await sourceCodes(page), '嵌套容器也是合法源（阶段 5：2.4.5 / 2.10.5 都列）').toEqual(
      expect.arrayContaining(['2.10.5']),
    )
    await expect(page.locator('[data-ref-field]'), '2.4 的三个直接标量字段照旧').toHaveCount(3)
  })
})

test.describe('引用值层：选择器里没有搜索（§1）', () => {
  test('选择器没有搜索框、「搜索」字样；候选照旧列全、点得到、写回初始值', async ({ page }) => {
    await openEditor(page)
    await select(page, '2')
    const scope = initialRow('2.6')
    await page.locator(`${scope} [data-ref-choose]`).click()
    const picker = page.locator('[data-ref-picker]')
    await expect(picker, '有目标 + 恰好一个目标 ⇒ 点「更换引用」开选择器').toBeVisible()

    await expect(
      page.locator('[data-ref-picker-search]'),
      '`[data-ref-picker-search]` 这个 hook 要删掉（§1）',
    ).toHaveCount(0)
    await expect(
      page.locator('[data-ref-picker] input[type="search"]'),
      '选择器里不许有搜索输入框',
    ).toHaveCount(0)
    await expect(
      page.locator('[data-ref-picker] [placeholder*="搜索"]'),
      '选择器里不许有「搜索」占位文案',
    ).toHaveCount(0)
    expect(await picker.innerText(), '选择器里不许出现「搜索」字样').not.toContain('搜索')

    // 去掉搜索之后候选照旧列全（2.6 无筛选：短剑 / 当前目标斗篷 / 银币），并且点得到、写回
    expect(await candidateIds(page), '候选是源里全部三条（含当前目标）').toEqual([
      ID.sword,
      ID.cloak,
      ID.coin,
    ])
    await page.locator(`[data-ref-candidate="${ID.coin}"]`).click()
    await expect(page.locator('[data-ref-picker]'), '选完要收起来').toHaveCount(0)
    await expect(page.locator(`${scope} [data-ref-row]`), '选中即写回来').toContainText('银币')
  })
})
