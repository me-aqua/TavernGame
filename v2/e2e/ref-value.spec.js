/**
 * 阶段 5 · 引用（ref）的**值编辑器**（草案 §5.2 / §5.3；本批契约 R1）。
 *
 * 一个 ref **恰好一个目标**，所以这一份量的是：
 *   · 行里显示投影字段（不是裸 id）；行里没有「添加 / 计数 / 清空」——
 *     `[data-ref-add]` / `[data-ref-count]` / `[data-ref-row-remove]` 一条都不许出现；
 *   · 「更换引用」的选择器列出源里所有满足筛选的 item —— **当前目标也在里面**（阶段 7 补充口径）；
 *     点当前目标是合法 no-op；`[data-ref-empty]` 只在源真的空 / 筛选后没有 item 时出现；
 *   · **多个引用 = 数组装单引用**：`2.7` 两条 item 各一条引用，删掉 item 就少一条引用；
 *   · 候选为空（源真的空 / 筛选后没有 item）⇒ 选择器没有候选 + 一句人话（`[data-ref-empty]`）；
 *     源里还有当前目标时不许出现这句（阶段 7 补充口径）；
 *   · **没有 `null` / 没有 `min` / `max`**：ref 元素上没有「零条」这一态，也没有上下限控件；
 *   · 存档编辑器：当前值用**当前数组**现算（不是卡快照），写 `save.tree` 不动卡快照；
 *   · 筛选 = 是：把已选 item 的可手持改成「否」⇒ 保存被拦、点名引用元素；
 *   · 删被引用的源 item ⇒ **删除那一刻整笔拒绝**并点名，item 一个都不许少（没有级联清引用这条路）；
 *   · ref 带子元素：自身值住 `<code>.0`，子元素是同一张扁平表里的兄弟行；
 *   · 没有预览面板、没有「空手 / 未持有」字样。
 *
 * 钩子全部是既有约定（`[data-ref-*]` / `[data-initial-row]` / `[data-current-tree-row]`），
 * 不发明选择器；界面文案只钉卡数据里的中文名与值。
 */
import { expect, test } from '@playwright/test'
import { saveDraft, KEYS, MOCK_PRESET, boot, readStorage, route } from './support/app.js'
import { ID, refCard, refSave } from './support/ref-fixtures.js'

const row = (code) => `[data-state-item="${code}"]`
const initialRow = (path) => `[data-initial-row="${path}"]`
const currentRow = (path) => `[data-current-tree-row="${path}"]`
const bag = '[data-array="2.4"]'

/** 开卡编辑器 */
async function openCard(page, card = refCard()) {
  await boot(page, {
    storage: { [KEYS.cards]: [card], [KEYS.presets]: [MOCK_PRESET] },
    hash: route.edit(card.id),
  })
  await expect(page.locator('[data-page="editor"]')).toBeVisible()
  await expect(page.locator('[data-state-tree]')).toBeVisible()
}

/** 开存档编辑器 */
async function openSave(page) {
  const card = refCard()
  const save0 = refSave(card)
  await boot(page, {
    storage: { [KEYS.cards]: [card], [KEYS.saves]: [save0], [KEYS.presets]: [MOCK_PRESET] },
    hash: route.editSave(save0.id),
  })
  await expect(page.locator('[data-page="editor"]')).toBeVisible()
  await expect(page.locator('[data-state-tree]')).toBeVisible()
}

async function select(page, code) {
  await page.locator(row(code)).click()
  await expect(page.locator(`${row(code)}.selected, ${row(code)}[data-selected]`)).toHaveCount(1)
}

/** 选择器里此刻**可选**的候选 id（隐藏 / 置灰的都不算） */
async function candidateIds(page) {
  return page
    .locator('[data-ref-candidate]:not([disabled])')
    .evaluateAll((rows) => rows.map((item) => item.getAttribute('data-ref-candidate')))
}

/** 点保存并等结果出现；返回错误清单条数（0 = 成功） */
async function save(page) {
  return saveDraft(page)
}

async function expectSaveBlocked(page, code, why = '') {
  expect(await save(page), `保存应当被拦${why === '' ? '' : `（${why}）`}：${code}`).toBeGreaterThan(0)
  await expect(page.locator('[data-save-errors]')).toContainText(code)
}

/** 根 `2` 的初始值表（卡模式） */
async function initialTable(page) {
  const card = (await readStorage(page, KEYS.cards))[0]
  return card.state.find((item) => item.code === '2').initial
}

/** 根 `2` 初始值表里的某一条值 */
async function initialOf(page, path) {
  return (await initialTable(page))[path]
}

test.describe('一个 ref 恰好一个目标（R1）', () => {
  test('行里显示投影字段（不是裸 id）；没有添加 / 计数 / 清空，也没有 min / max', async ({ page }) => {
    await openCard(page)
    await select(page, '2')
    const scope = initialRow('2.5')

    await expect(page.locator(`${scope} [data-ref-row]`), '2.5 初始值是一条引用').toHaveCount(1)
    const text = await page.locator(`${scope} [data-ref-row]`).innerText()
    expect(text, '行里要显示投影字段').toContain('短剑')
    expect(text, '不许显示裸 id').not.toContain(ID.sword)

    // 多引用与「零条」都不存在：一个 ref 恒有一个目标
    await expect(page.locator(`${scope} [data-ref-add]`), '没有添加引用').toHaveCount(0)
    await expect(page.locator(`${scope} [data-ref-count]`), '没有多引用计数').toHaveCount(0)
    await expect(page.locator(`${scope} [data-ref-row-remove]`), '没有清空引用').toHaveCount(0)
    await expect(page.locator(`${scope} [data-ref-min], ${scope} [data-ref-max]`), '没有上下限').toHaveCount(
      0,
    )
    // 有目标时「更换引用」仍在（换目标是唯一的值编辑动作）
    await expect(page.locator(`${scope} [data-ref-choose]`), '换目标的入口要在').toHaveCount(1)
  })

  test('换目标：选择器列出源里所有合法 item（含当前目标）；选别的 item 写回 id', async ({ page }) => {
    await openCard(page)
    await select(page, '2')
    const scope = initialRow('2.8')

    await page.locator(`${scope} [data-ref-choose]`).click()
    await expect(page.locator('[data-ref-picker]')).toBeVisible()
    expect(await candidateIds(page), '筛选 2.4.3 = 是：短剑 + 当前目标斗篷').toEqual([ID.sword, ID.cloak])
    const pickerText = await page.locator('[data-ref-picker]').innerText()
    expect(pickerText, '银币（可手持 = 否）不出现').not.toContain('银币')
    expect(pickerText, '当前目标斗篷也在候选里').toContain('斗篷')

    await page.locator(`[data-ref-candidate="${ID.sword}"]`).click()
    await expect(page.locator('[data-ref-picker]')).toHaveCount(0)
    await expect(page.locator(`${scope} [data-ref-row]`)).toContainText('短剑')

    const middle = await page.locator('[data-col="middle"]').innerText()
    expect(middle, '不发明「空手 / 未持有」这类名字').not.toMatch(/空手|未持有/)

    expect(await save(page)).toBe(0)
    expect(await initialOf(page, '2.8'), '选中后直接写 id').toBe(ID.sword)
  })

  test('多个引用 = 数组装单引用：2.7 两条 item 各一条引用；删掉一条 item 就少一条引用', async ({ page }) => {
    await openCard(page)
    await select(page, '2')
    const chain = '[data-array="2.7"]'

    await expect(page.locator(`${chain} [data-array-item]`), '2.7 两条 item').toHaveCount(2)
    await expect(page.locator(`${chain} [data-ref-row]`), '每条 item 恰好一条引用').toHaveCount(2)
    // 数组里的引用不给「增 / 删 / 计数」——它们归 item 自己的增删
    await expect(page.locator(`${chain} [data-ref-add]`)).toHaveCount(0)
    await expect(page.locator(`${chain} [data-ref-count]`)).toHaveCount(0)

    // 删掉第 2 条 item ⇒ 引用少一条；这不是「清空引用」，是删 item
    await page.locator(`${chain} [data-array-item][data-array-index="2"] [data-array-remove]`).click()
    await expect(page.locator(`${chain} [data-array-item]`)).toHaveCount(1)
    await expect(page.locator(`${chain} [data-ref-row]`)).toHaveCount(1)
    expect(await save(page)).toBe(0)
    expect(await initialOf(page, '2.7'), '剩一条 item、一个目标').toEqual([{ id: 'id_1', '2.7.1': ID.sword }])
  })

  test('源里只剩当前目标：选择器仍列这一条，且不提示「没有候选」；点同一条是 no-op', async ({ page }) => {
    await openCard(page)
    await select(page, '2')
    const scope = initialRow('2.11')

    await expect(page.locator(`${scope} [data-ref-empty]`), '源里还有当前目标 ⇒ 不许说没有候选').toHaveCount(
      0,
    )
    await page.locator(`${scope} [data-ref-choose]`).click()
    await expect(page.locator('[data-ref-candidate]'), '当前目标继续列出来').toHaveCount(1)
    await expect(page.locator(`[data-ref-candidate="id_1"]`), '就是当前这一条').toHaveCount(1)
    await page.locator('[data-ref-candidate="id_1"]').click()
    await expect(page.locator('[data-ref-picker]'), '点同一条也正常收起').toHaveCount(0)
    await expect(page.locator(`${scope} [data-ref-row]`), '值保持不变').toContainText('甲板')

    expect(await save(page)).toBe(0)
    expect(await initialOf(page, '2.11'), '没换目标 ⇒ 值不动').toBe('id_1')
  })
})

test.describe('存档编辑器：当前值（R1）', () => {
  test('当前值用当前数组现算；换目标写 save.tree、卡快照一个字不动', async ({ page }) => {
    await openSave(page)
    await select(page, '2')
    const scope = currentRow('2.5')

    await expect(page.locator(`${scope} [data-ref-row]`)).toContainText('短剑')
    await page.locator(`${scope} [data-ref-choose]`).click()
    await expect(page.locator('[data-ref-picker]')).toBeVisible()
    expect(await candidateIds(page), '候选来自当前数组且过筛选（短剑 + 长弓；银币不可手持）').toEqual([
      ID.sword,
      ID.bow,
    ])
    expect(await page.locator('[data-ref-picker]').innerText(), '卡快照里的斗篷不该出现').not.toContain(
      '斗篷',
    )

    await page.locator(`[data-ref-candidate="${ID.bow}"]`).click()
    await expect(page.locator('[data-ref-picker]')).toHaveCount(0)
    await expect(page.locator(`${scope} [data-ref-row]`)).toContainText('长弓')

    expect(await save(page)).toBe(0)
    const saved = (await readStorage(page, KEYS.saves))[0]
    expect(saved.tree['2.5'], '当前值落到 save.tree').toBe(ID.bow)
    expect(
      saved.cardSnapshot.state.find((item) => item.code === '2').initial['2.5'],
      '卡快照的初始值一个字不动',
    ).toBe(ID.sword)
  })

  test('选中非根 ref：没有当前值块（规则不变）', async ({ page }) => {
    await openSave(page)
    await select(page, '2.5')

    await expect(
      page.locator('[data-current-tree], [data-current-value], [data-current-array]'),
      '非根元素不许有自己的当前值块',
    ).toHaveCount(0)
    await expect(page.locator('[data-ref-row], [data-ref-choose]'), '没有当前值块就没有值编辑器').toHaveCount(
      0,
    )
    await expect(page.locator('[data-ref-source]'), '定义字段照常显示').toHaveCount(1)
  })
})

test.describe('筛选与保存校验（R1.4 / R2.7）', () => {
  test('筛选 = 是：把已选 item 的可手持改成否 ⇒ 保存被拦、点名 2.5', async ({ page }) => {
    await openCard(page)
    await select(page, '2')
    await page
      .locator(`${bag} [data-array-item][data-array-index="1"] [data-array-field="2.4.3"]`)
      .selectOption('否')

    await expectSaveBlocked(page, '2.5')
    const card = (await readStorage(page, KEYS.cards))[0]
    const items = card.state.find((item) => item.code === '2').initial['2.4']
    expect(items[0]['2.4.3'], '校验失败不许写盘').toBe('是')
  })

  test('删除被引用的源 item：删除那一刻整笔拒绝、点名 2.5，item 一个都不许少', async ({ page }) => {
    await openCard(page)
    await select(page, '2')
    await page.locator(`${bag} [data-array-item][data-array-index="1"] [data-array-remove]`).click()

    // 一个 ref 恰好一个目标 ⇒ 没有「级联清引用」那条路，只能先改引用
    await expect(page.locator('[data-confirm]'), '没有级联确认这条路').toHaveCount(0)
    const blocked = page.locator('[data-delete-error]')
    await expect(blocked, '拒绝删除要说出原因').toBeVisible()
    await expect(blocked, '拒绝要点名引用它的 2.5').toContainText('2.5')
    await expect(blocked, 'One-target refs no longer have a minimum count').not.toContainText(
      /低于最少数量|最少数量|min|max/i,
    )
    await expect(page.locator(`${bag} [data-array-item]`), '拒绝后 item 一个都不许少').toHaveCount(3)
    expect(await save(page)).toBe(0)
    expect(await initialOf(page, '2.5'), '引用值也没动').toBe(ID.sword)
  })
})

test.describe('ref 带子元素（§5.2）', () => {
  test('自身值住 <code>.0；两个子元素是同一张扁平表里的兄弟行；换目标不动子元素', async ({ page }) => {
    await openCard(page)
    await select(page, '2')
    const own = initialRow('2.9.0')

    await expect(page.locator(`${own} [data-ref-row]`), 'ref 自身值在 2.9.0').toContainText('短剑')
    await expect(page.locator(initialRow('2.9.1')), '子元素行在').toHaveCount(1)
    await expect(page.locator(initialRow('2.9.2'))).toHaveCount(1)
    await expect(page.locator(`${own} [data-ref-add]`), '子元素不改变单值形状').toHaveCount(0)

    await page.locator(`${own} [data-ref-choose]`).click()
    expect(await candidateIds(page), '筛选照旧（银币不在；短剑 + 斗篷可选）').toEqual([ID.sword, ID.cloak])
    await page.locator(`[data-ref-candidate="${ID.cloak}"]`).click()
    await expect(page.locator(`${own} [data-ref-row]`)).toContainText('斗篷')
    await expect(page.locator(initialRow('2.9.1')), '换目标不动子元素').toBeVisible()

    expect(await save(page)).toBe(0)
    const table = await initialTable(page)
    // 带子元素的 ref 在初始值表里是**扁平**的（`2.9.0` 自身值 + `2.9.1` / `2.9.2` 子元素）
    expect(table['2.9.0'], 'ref 自身值要落在 2.9.0').toBe(ID.cloak)
    expect(table['2.9.1'], '子元素仍然是子元素，不会被清掉').toBe('双手')
    expect(table['2.9.2']).toBe('')
  })
})

test.describe('没有预览、没有业务化空态（§5.3）', () => {
  test('卡编辑器里没有预览面板，也没有「空手 / 未持有」字样', async ({ page }) => {
    await openCard(page)
    await select(page, '2')
    await expect(page.locator('[data-ref-preview], [data-preview]'), '不许有预览面板').toHaveCount(0)
    const middle = await page.locator('[data-col="middle"]').innerText()
    expect(middle).not.toMatch(/空手|未持有/)

    await select(page, '2.5')
    await expect(page.locator('[data-ref-preview], [data-preview]'), '定义层也没有预览').toHaveCount(0)
    await expect(page.locator('[data-ref-source]')).toBeVisible()
  })
})
