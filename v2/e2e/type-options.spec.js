/**
 * 本票 DOM 判据：**非时间元素的类型下拉**。
 *
 * 口径见 `.team/test/2026-11-30/CONTRACT-stage5-conv.md` §1 / §5.7（最终 6 型矩阵）：
 *   · 非时间元素（普通行 / 数组行 / 字典行 / 容器字段行）恰好六档
 *     `text` / `integer` / `enum` / `array` / `dictionary` / `ref`，**没有 `time` / `object`**；
 *   · 数组 → 标量之后仍是这六档（本条是回归：换过类型也不许多出时间）；
 *   · 时间行仍是三个模式选择器（没有 `ref`）；
 *   · 字典的键元素 `<D>.0` 只列 `text` / `integer` / `enum`（键 schema 约束）。
 *
 * 判据只用 `data-*` 钩子；界面文案不在这里钉。
 */
import { expect, test } from '@playwright/test'
import { KEYS, MOCK_PRESET, boot, route } from './support/app.js'
import { holdCard, withInitialValue } from '../tests/support/array-fixtures.js'
import { matrixCard } from '../tests/support/conv-fixtures.js'

const row = (code) => `[data-state-item="${code}"]`
const typeSelect = '[data-state-type]'
/** 非时间元素的作者选项（顺序不钉，按集合比） */
const SIX = ['text', 'integer', 'enum', 'array', 'dictionary', 'ref']

/** 在 `holdCard` 上给 `2.4` 加一个有字段的数组字段（与 array-field-conversion 同一形状） */
function fieldArrayCard(over = {}) {
  const base = holdCard()
  const at = base.state.findIndex((item) => item.code === '2.4.2') + 1
  const card = {
    ...base,
    state: [
      ...base.state.slice(0, at),
      { code: '2.4.3', name: '附魔', note: '', type: 'array' },
      { code: '2.4.3.1', name: '词条', note: '', type: 'text' },
      ...base.state.slice(at),
    ],
    ...over,
  }
  return withInitialValue(card, '2.4', [
    { id: 'id_1', '2.4.1': '短剑', '2.4.2': 1, '2.4.3': [{ id: 'id_1', '2.4.3.1': '锋利' }] },
    { id: 'id_2', '2.4.1': '斗篷', '2.4.2': 1, '2.4.3': [] },
  ])
}

/** 开卡编辑器 */
async function openEditor(page, card) {
  await boot(page, {
    storage: { [KEYS.cards]: [card], [KEYS.presets]: [MOCK_PRESET] },
    hash: route.edit(card.id),
  })
  await expect(page.locator('[data-page="editor"]')).toBeVisible()
}

/** 选中一个元素并读类型下拉的每一档（value） */
async function selectAndRead(page, code) {
  await page.locator(row(code)).click()
  await expect(page.locator(typeSelect)).toBeVisible()
  return page.locator(`${typeSelect} option`).evaluateAll((options) => options.map((option) => option.value))
}

test.describe('非时间元素：六档，没有 time / object（§3.1）', () => {
  test('普通元素 / 数组 / 标量字段 / 有字段的数组字段都是六档', async ({ page }) => {
    await openEditor(page, fieldArrayCard({ id: 'c-types-six' }))
    for (const code of ['2.1', '2.4', '2.4.1', '2.4.3']) {
      const values = await selectAndRead(page, code)
      expect([...values].sort(), `${code} 的类型下拉 = 六档`).toEqual([...SIX].sort())
      expect(values, `${code} 不许出现 time`).not.toContain('time')
      expect(values, `${code} 不许出现 object`).not.toContain('object')
    }

    const rootValues = await selectAndRead(page, '2')
    expect([...rootValues].sort(), '根行也是六档').toEqual([...SIX].sort())
    expect(rootValues).not.toContain('object')
    expect(rootValues).not.toContain('time')
  })

  test('数组 2.4 → text 之后：仍是六档、没有 time（本票点名的回归）', async ({ page }) => {
    await openEditor(page, holdCard({ id: 'c-types-after-convert' }))
    const before = await selectAndRead(page, '2.4')
    expect([...before].sort(), '数组行先证明是六档').toEqual([...SIX].sort())

    await page.locator(typeSelect).selectOption('text')
    await expect(page.locator('[data-confirm]'), '三项 → 先确认').toBeVisible()
    await page.locator('[data-confirm-ok]').click()
    await expect(page.locator(typeSelect)).toHaveValue('text')

    const after = await page
      .locator(`${typeSelect} option`)
      .evaluateAll((options) => options.map((option) => option.value))
    expect([...after].sort(), '数组换标量之后仍是这六档').toEqual([...SIX].sort())
    expect(after, '换过类型也不许冒出 time').not.toContain('time')
  })
})

test.describe('守卫：时间行 / 字典键元素（§3.1 / C8）', () => {
  test('时间行仍是三个模式选择器，没有 text / array / ref', async ({ page }) => {
    await openEditor(page, holdCard({ id: 'c-types-time' }))
    const values = await selectAndRead(page, '0')
    expect(values).toEqual(['year-minute', 'year-date', 'days-minute'])
    expect(values).not.toContain('text')
    expect(values).not.toContain('array')
    expect(values, '时间不能换成引用（契约 §九）').not.toContain('ref')
    await expect(page.locator(typeSelect)).toHaveValue('year-minute')
  })

  test('字典行是六档；键元素行只列 text / integer / enum', async ({ page }) => {
    await openEditor(page, matrixCard('dictionary'))
    const dictValues = await selectAndRead(page, '2')
    expect([...dictValues].sort(), '字典行也是六档').toEqual([...SIX].sort())
    expect(dictValues).not.toContain('time')

    const keyValues = await selectAndRead(page, '2.0')
    expect([...keyValues].sort(), '键元素只列三种').toEqual(['enum', 'integer', 'text'])
  })
})
