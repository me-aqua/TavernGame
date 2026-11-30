/**
 * 阶段 5 · 字典转换（第二批）的**编辑器 e2e**（最终拍板版）。
 *
 * 这一份量的是作者在界面上点得到的那几件事（`object` 已删除）：
 *   · 文本行一律显示「文字」（**不再带「结构体」后缀**，底层仍是 text）；有孩子 / 没孩子都一样；
 *   · 数组 → 字典 / 字典 → 数组：键序、id、保存刷新后还在；
 *   · 字典 → 文本 / 数组 → 文本：自身值恒空，键（首字段）→ 孩子 `.1`、其余 → `.2...`；
 *   · 没有孩子的文本 → 字典 = **一条只有键的 entry**；→ 数组 = **一项只有 `.1`**；
 *   · 文本 → 整数：自身值 0、孩子值保留；
 *   · 键值重复 → 自动生成「条目1」，保存通过；
 *   · 整个转换是**一次可撤销动作**：Ctrl+Z 把树退回转换前；
 *   · 存档编辑器里类型下拉全部 disabled。
 *
 * 判据只用 `data-*` 钩子；界面文案只钉「文字 / 不再含结构体」，不抄编辑器自己的措辞。
 */
import { expect, test } from '@playwright/test'
import { CJK, KEYS, MOCK_PRESET, boot, readStorage, route } from './support/app.js'
import {
  arrayWithFirstValues,
  fieldArrayCard,
  fieldDictCard,
  leafCard,
  matrixCard,
} from '../tests/support/conv-fixtures.js'
import { treeOf } from '../tests/support/stage5-ref-fixtures.js'

const row = (code) => `[data-state-item="${code}"]`
const typeSelect = '[data-state-type]'

function copy(value) {
  return JSON.parse(JSON.stringify(value))
}

function elementOf(stored, code) {
  return stored.state.find((item) => item.code === code)
}

/** 开卡编辑器：种一张转换卡 + mock 预设，直接进 `#/edit/:cardId` */
async function openEditor(page, card) {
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
  await expect(page.locator(`${row(code)}[data-selected="true"]`)).toHaveCount(1)
}

/** 选一个目标类型；若编辑器弹确认层就点确定（确认文案是 UI 取舍，不在这里钉） */
async function chooseType(page, type) {
  await page.locator(typeSelect).selectOption(type)
  if ((await page.locator('[data-confirm]').count()) > 0) {
    await page.locator('[data-confirm-ok]').click()
  }
  await expect(page.locator(typeSelect)).toHaveValue(type)
}

/** 点保存并等结果出现；返回中文错误清单条数（0 = 成功） */
async function save(page) {
  await page.locator('[data-save-card]').click()
  await expect(page.locator('[data-save-errors], [data-save-ok]')).toBeVisible({ timeout: 5_000 })
  return page.locator('[data-save-error]').count()
}

/** 盘上那张卡 */
async function storedCard(page, cardId) {
  const cards = await readStorage(page, KEYS.cards)
  return cards.find((item) => item.id === cardId)
}

/** 下拉此刻选中项的显示文字 */
async function selectedLabel(page) {
  return page.locator(typeSelect).evaluate((select) => select.selectedOptions[0]?.textContent?.trim() ?? '')
}

/** 下拉此刻的每一档（value） */
async function optionsOf(page, selector) {
  return page.locator(`${selector} option`).evaluateAll((options) => options.map((option) => option.value))
}

test.describe('类型标签：文本一律 = 「文字」（不再显示结构体）', () => {
  test('有孩子的文本行：下拉正好显示「文字」，没有「结构体」后缀，底层 value 仍是 text', async ({ page }) => {
    await openEditor(page, matrixCard('text'))
    await select(page, '2')
    expect(await page.locator(typeSelect).inputValue(), '底层类型仍是 text').toBe('text')
    const label = await selectedLabel(page)
    expect(label, '有孩子的文本显示「文字」').toBe('文字')
    expect(label, '不再显示「结构体」后缀').not.toContain('结构体')
  })

  test('没有孩子的文本行：也正好显示「文字」，没有「结构体」', async ({ page }) => {
    await openEditor(page, leafCard('text'))
    await select(page, '2')
    expect(await page.locator(typeSelect).inputValue()).toBe('text')
    const label = await selectedLabel(page)
    expect(label, '没有孩子的文本也显示「文字」').toBe('文字')
    expect(label, '没有「结构体」').not.toContain('结构体')
  })
})

test.describe('数组 ↔ 字典（规则 3）', () => {
  test('数组 → 字典：插入生成的键、原字段不搬、id 保留；保存刷新后还在', async ({ page }) => {
    const card = matrixCard('array')
    await openEditor(page, card)
    await select(page, '2')
    await chooseType(page, 'dictionary')

    expect(await save(page), '数组转字典应当能保存').toBe(0)
    const stored = await storedCard(page, card.id)
    expect(elementOf(stored, '2').type).toBe('dictionary')
    expect(
      stored.state
        .filter((item) => item.code.startsWith('2.'))
        .map((item) => item.code)
        .sort(),
      '新键 2.0 + 原第一格 2.1 + 原第二格 2.2（不搬）',
    ).toEqual(['2.0', '2.1', '2.2'])
    expect(elementOf(stored, '2').initial['2'], '键是新生成的 条目N，原字段值原样').toEqual([
      { id: 'id_1', '2.0': '条目1', 2.1: '甲', 2.2: 1 },
      { id: 'id_2', '2.0': '条目2', 2.1: '乙', 2.2: 2 },
    ])

    await page.reload()
    await select(page, '2')
    await expect(page.locator('[data-dictionary="2"] [data-dictionary-entry]')).toHaveCount(2)
  })

  test('字典 → 数组：键序展开、id 保留；保存刷新后还在', async ({ page }) => {
    const card = matrixCard('dictionary')
    await openEditor(page, card)
    await select(page, '2')
    await chooseType(page, 'array')

    expect(await save(page)).toBe(0)
    const stored = await storedCard(page, card.id)
    expect(elementOf(stored, '2').type).toBe('array')
    expect(elementOf(stored, '2').initial['2'], '键序展开').toEqual([
      { id: 'id_2', 2.1: '乙', 2.2: '二' },
      { id: 'id_1', 2.1: '甲', 2.2: '一' },
    ])

    await page.reload()
    await select(page, '2')
    await expect(page.locator('[data-array="2"] [data-array-item]')).toHaveCount(2)
  })
})

test.describe('数组 / 字典 → 四个标量型（规则 4）', () => {
  test('字典 → 文本：自身值恒空，键 → `.1`、模板 → `.2...`，保存后还在', async ({ page }) => {
    const card = matrixCard('dictionary')
    await openEditor(page, card)
    await select(page, '2')
    await chooseType(page, 'text')

    expect(await save(page)).toBe(0)
    const stored = await storedCard(page, card.id)
    expect(elementOf(stored, '2').type).toBe('text')
    expect(elementOf(stored, '2').initial, '自身值空；孩子取键序第一条').toEqual({
      '2.0': '',
      2.1: '乙',
      2.2: '二',
    })
    await select(page, '2')
    await expect(page.locator('[data-initial-row="2.0"] input')).toHaveValue('')
    await expect(page.locator('[data-initial-row="2.1"] input')).toHaveValue('乙')
  })

  test('数组 → 文本：自身值恒空，字段留成孩子，只留第 1 项', async ({ page }) => {
    const card = matrixCard('array')
    await openEditor(page, card)
    await select(page, '2')
    await chooseType(page, 'text')

    expect(await save(page)).toBe(0)
    const stored = await storedCard(page, card.id)
    expect(elementOf(stored, '2').initial).toEqual({ '2.0': '', 2.1: '甲', 2.2: 1 })
    await select(page, '2')
    await expect(page.locator('[data-initial-row="2.1"] input')).toHaveValue('甲')
  })

  test('文本 → 整数：自身值变 0，孩子值保留', async ({ page }) => {
    const card = matrixCard('text')
    await openEditor(page, card)
    await select(page, '2')
    await chooseType(page, 'integer')

    expect(await save(page)).toBe(0)
    const stored = await storedCard(page, card.id)
    expect(elementOf(stored, '2').type).toBe('integer')
    expect(elementOf(stored, '2').initial).toEqual({ '2.0': 0, 2.1: '注' })
  })
})

test.describe('没有孩子的标量型 → 数组 / 字典（规则 2）', () => {
  test('文本 → 字典：一条只有键的 entry（不是 0 条），保存通过', async ({ page }) => {
    const card = leafCard('text')
    await openEditor(page, card)
    await select(page, '2')
    await chooseType(page, 'dictionary')

    expect(await save(page)).toBe(0)
    const stored = await storedCard(page, card.id)
    expect(elementOf(stored, '2').initial['2'], '一条只有键').toEqual([{ id: 'id_1', '2.0': '甲' }])
    expect(
      stored.state
        .filter((item) => item.code.startsWith('2.'))
        .map((item) => item.code)
        .sort(),
    ).toEqual(['2.0'])
  })

  test('文本 → 数组：一项、只有 `.1`，保存通过', async ({ page }) => {
    const card = leafCard('text')
    await openEditor(page, card)
    await select(page, '2')
    await chooseType(page, 'array')

    expect(await save(page)).toBe(0)
    const stored = await storedCard(page, card.id)
    expect(elementOf(stored, '2').initial['2']).toEqual([{ id: 'id_1', 2.1: '甲' }])
  })
})

test.describe('键生成（规则 5 修正：数组 → 字典永远生成）', () => {
  test('数组 → 字典：键是新生成的条目1 / 条目2，原字段值保留、两条都在、保存通过', async ({ page }) => {
    const card = arrayWithFirstValues(['甲', '甲'])
    await openEditor(page, card)
    await select(page, '2')
    await chooseType(page, 'dictionary')

    expect(await save(page), '键生成之后应当能保存').toBe(0)
    const stored = await storedCard(page, card.id)
    const entries = elementOf(stored, '2').initial['2']
    expect(entries, '两条都在').toHaveLength(2)
    expect(
      entries.map((entry) => entry['2.0']),
      '键按 item 顺序生成',
    ).toEqual(['条目1', '条目2'])
    expect(
      entries.map((entry) => entry['2.1']),
      '原第一格的值一个不丢',
    ).toEqual(['甲', '甲'])
  })
})

test.describe('一次可撤销的转换（规则 9）', () => {
  test('数组 → 字典之后 Ctrl+Z：树退回转换前（类型与值都回来）', async ({ page }) => {
    const card = matrixCard('array')
    await openEditor(page, card)
    await select(page, '2')
    await chooseType(page, 'dictionary')
    await expect(page.locator('[data-dictionary="2"] [data-dictionary-entry]')).toHaveCount(2)

    // 焦点挪出 SELECT（编辑器快捷键在控件里让给浏览器）
    await page.locator('[data-col="middle"] .panel-head').click()
    await page.keyboard.press('Control+z')

    await expect(page.locator(typeSelect), '撤销之后类型回到 array').toHaveValue('array')
    await expect(page.locator('[data-dictionary="2"]')).toHaveCount(0)
    await expect(page.locator('[data-array="2"] [data-array-item]')).toHaveCount(2)
    await expect(page.locator('[data-array="2"] [data-array-field="2.1"]').first()).toHaveValue('甲')
  })
})

test.describe('容器子树里的字段（逐 item / 逐 entry）', () => {
  test('数组字段 文本 → 字典：两个 item 的该格各变成一条只有键的字典', async ({ page }) => {
    const card = fieldArrayCard()
    await openEditor(page, card)
    await select(page, '2.1')
    expect(await optionsOf(page, typeSelect), '容器字段也能选字典').toContain('dictionary')
    await chooseType(page, 'dictionary')
    expect(await save(page), '容器字段转换应当能保存').toBe(0)

    const stored = await storedCard(page, card.id)
    expect(elementOf(stored, '2.1').type).toBe('dictionary')
    expect(
      stored.state.filter((item) => item.code.startsWith('2.1.')).map((item) => item.code),
      '字段 schema 长出键元素 2.1.0',
    ).toEqual(['2.1.0'])
    const items = elementOf(stored, '2').initial['2']
    expect(items, '两个 item 都在').toHaveLength(2)
    expect(items[0]['2.1'], 'item 的那一格 = 一条只有键的 entry').toEqual([{ id: 'id_1', '2.1.0': '甲' }])
    expect(items[1]['2.1']).toEqual([{ id: 'id_1', '2.1.0': '乙' }])
    await select(page, '2')
    await expect(page.locator('[data-dictionary="2.1"] [data-dictionary-key="2.1.0"]')).toHaveCount(2)
  })

  test('字典模板字段 文本 → 数组：每条 entry 的那一格变成一项', async ({ page }) => {
    const card = fieldDictCard()
    await openEditor(page, card)
    await select(page, '2.1')
    expect(await optionsOf(page, typeSelect), '模板字段也能选数组').toContain('array')
    await chooseType(page, 'array')
    expect(await save(page)).toBe(0)

    const stored = await storedCard(page, card.id)
    expect(elementOf(stored, '2.1').type).toBe('array')
    expect(
      stored.state.filter((item) => item.code.startsWith('2.1.')).map((item) => item.code),
      '字段 schema 长出首字段 2.1.1',
    ).toEqual(['2.1.1'])
    const entries = elementOf(stored, '2').initial['2']
    expect(entries, '两条 entry 都在').toHaveLength(2)
    expect(entries[0]['2.1'], 'entry 的那一格 = 一项').toEqual([{ id: 'id_1', '2.1.1': '一' }])
    expect(entries[1]['2.1']).toEqual([{ id: 'id_1', '2.1.1': '二' }])
  })

  test('0 条 entry 时只改 schema：模板字段 文本 → 数组，保存通过', async ({ page }) => {
    const card = fieldDictCard([])
    await openEditor(page, card)
    await select(page, '2.1')
    await chooseType(page, 'array')
    expect(await save(page), '0 条只改 schema，卡仍合法').toBe(0)

    const stored = await storedCard(page, card.id)
    expect(elementOf(stored, '2.1').type).toBe('array')
    expect(stored.state.filter((item) => item.code.startsWith('2.1.')).map((item) => item.code)).toEqual([
      '2.1.1',
    ])
    expect(elementOf(stored, '2').initial['2']).toEqual([])
  })

  test('键元素行仍只有 text / integer / enum（键 schema 约束）', async ({ page }) => {
    await openEditor(page, matrixCard('dictionary'))
    await select(page, '2.0')
    expect([...(await optionsOf(page, typeSelect))].sort(), '键元素只列三种').toEqual([
      'enum',
      'integer',
      'text',
    ])
  })
})

test.describe('转换前的确认框（组长定稿 §6）', () => {
  test('字典（两条）→ 文本：确认框列出丢弃的记录数（1 条）', async ({ page }) => {
    await openEditor(page, matrixCard('dictionary'))
    await select(page, '2')
    await page.locator(typeSelect).selectOption('text')
    await expect(page.locator('[data-confirm]'), '多记录 → 标量要先确认').toBeVisible()
    await expect(page.locator('[data-confirm]')).toContainText(CJK)
    await expect(page.locator('[data-confirm]'), '要点清丢几条（键序第一条以外 1 条）').toContainText('1')
  })
})

test.describe('存档编辑器：结构冻结（规则 9 的边界）', () => {
  test('存档编辑器：数组 / 字典 / 文本 / 引用行的类型下拉都 disabled', async ({ page }) => {
    const seed = matrixCard('dictionary')
    const saved = {
      schemaVersion: 1,
      id: 's-conv-e2e',
      cardId: seed.id,
      cardSnapshot: copy(seed),
      name: 'save',
      turn: 0,
      tree: treeOf(seed),
      events: [],
      updatedAt: '2026-01-01T00:00:00.000Z',
    }
    await boot(page, {
      storage: { [KEYS.cards]: [seed], [KEYS.saves]: [saved], [KEYS.presets]: [MOCK_PRESET] },
      hash: route.editSave(saved.id),
    })
    await expect(page.locator('[data-page="editor"]')).toBeVisible()

    for (const code of ['2', '2.0', '2.1']) {
      await select(page, code)
      await expect(page.locator(typeSelect), `存档编辑器里 ${code} 的类型必须锁死`).toBeDisabled()
    }
  })
})
