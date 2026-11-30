/**
 * Stage 5 · 引用（ref）的**定义层** UI（阶段 5 草案 §5；本批契约 R1–R4）。
 *
 * 这一份量的是作者在界面上点得到的定义动作：
 *   · 非时间元素的类型下拉里有「引用」；时间行仍是三档模式选择器；`object` 不是可选目标；
 *   · 引用自：列**全部容器**（含嵌套容器 —— `2.4.4` / `1.1.1` / `1.1.1.2`），显示层级路径；
 *     切源清空已勾字段与筛选；源不能是自己所在的数组（防递归）；
 *   · 引用字段：只列直接标量字段（text / integer / enum），至少一个，勾选顺序 = 保存顺序；
 *   · 筛选（可选）：单字段等值，值控件跟字段类型走，清空 = 不筛选，不做 AND / OR；
 *   · **一个 ref 恰好一个目标**：没有 `min` / `max` 输入、没有多引用行构建器；
 *     多个引用 = 数组里放单引用（`2.6` 的 item 就是这种形状）；
 *   · 删被引用 item：拒绝并点名引用者；新契约文案不许再提「最少数量」；
 *   · **嵌套源（`{ scope, id }`）**：逐层选实例 + 选目标，保存 / 刷新后还在，提示词里是
 *     带祖先层名字的投影（三层字典容器与数组 item 里的数组两条都量）。
 *
 * 判据只用 `data-*` 钩子；界面文案只钉卡数据里的中文名 / 引用元素 code，不抄编辑器措辞。
 */
import { expect, test } from '@playwright/test'
import {
  KEYS,
  MOCK_PRESET,
  boot,
  createSave,
  openStory,
  playTurn,
  readStorage,
  route,
  tracePrompt,
} from './support/app.js'
import { nestedSourceCard, refCard } from '../tests/support/stage5-ref-fixtures.js'

const row = (code) => `[data-state-item="${code}"]`
const typeSelect = '[data-state-type]'
const source = '[data-ref-source]'
const filterField = '[data-ref-filter-field]'
const filterValue = '[data-ref-filter-value]'
const fieldBox = (code) => `[data-ref-field="${code}"]`
const initialRow = (path) => `[data-initial-row="${path}"]`

/** 开卡编辑器（卡 + mock 预设），等状态树出来 */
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
  await expect(page.locator(`${row(code)}.selected, ${row(code)}[data-selected]`)).toHaveCount(1)
}

/** 类型下拉的每一档（value） */
async function typeOptions(page) {
  return page.locator(`${typeSelect} option`).evaluateAll((options) => options.map((option) => option.value))
}

/** 引用自：可选的源 code（只读「没被置灰」的那些；空占位不算） */
async function sourceCodes(page) {
  const options = await page
    .locator(`${source} option`)
    .evaluateAll((all) => all.map((option) => ({ value: option.value, disabled: option.disabled })))
  return options.filter((option) => option.value !== '' && !option.disabled).map((option) => option.value)
}

/** 引用字段勾选框的 code（按 DOM 顺序） */
async function fieldCodes(page) {
  return page
    .locator('[data-ref-field]')
    .evaluateAll((all) => all.map((box) => box.getAttribute('data-ref-field')))
}

/** 筛选值控件此刻长什么样：`select` / `input` + type */
async function filterShape(page) {
  return page.locator(filterValue).evaluate((el) => {
    const tag = el.tagName.toLowerCase()
    return { tag, type: tag === 'input' ? (el.getAttribute('type') ?? 'text') : null }
  })
}

/** 设一条筛选（字段 + 值）；值控件可能是下拉也可能是输入框 */
async function setFilter(page, field, value) {
  await page.locator(filterField).selectOption(field)
  const control = page.locator(filterValue)
  const { tag } = await filterShape(page)
  if (tag === 'select') await control.selectOption(String(value))
  else await control.fill(String(value))
}

/** 点保存并等结果出现；返回错误清单条数（0 = 成功） */
async function save(page) {
  await page.locator('[data-save-card]').click()
  await expect(page.locator('[data-save-errors], [data-save-ok]')).toBeVisible({ timeout: 5_000 })
  return page.locator('[data-save-error]').count()
}

/** 保存必须被拦，且错误清单点名这个元素 code */
async function expectSaveBlocked(page, code, why = '') {
  expect(await save(page), `保存应当被拦${why === '' ? '' : `（${why}）`}：${code}`).toBeGreaterThan(0)
  await expect(page.locator('[data-save-errors]')).toContainText(code)
}

/** 盘上那张卡的某个元素 */
async function elementOf(page, code) {
  const card = (await readStorage(page, KEYS.cards))[0]
  return card.state.find((item) => item.code === code)
}

test.describe('类型下拉：引用是可选类型（§5 / R1）', () => {
  test('非时间元素有「引用」；没有 time / object；时间行仍是三档模式；ref 没有 min / max 控件', async ({
    page,
  }) => {
    await openEditor(page, refCard())
    for (const code of ['1.1', '2.1', '2.4', '2.5']) {
      await select(page, code)
      const values = await typeOptions(page)
      expect(values, `${code} 的类型下拉要有引用`).toContain('ref')
      expect(values, `${code} 不许出现 time`).not.toContain('time')
      expect(values, `${code} 不许出现 object`).not.toContain('object')
    }

    // 导入的 object 行：`object` 不是可选目标（结构体 = 有孩子的形态）
    await select(page, '2')
    const objectRow = await typeOptions(page)
    expect(objectRow, 'object 行不许把 object 当可选目标').not.toContain('object')
    expect(objectRow).not.toContain('time')

    // 时间行：还是三个模式，没有 ref，也没有引用定义块
    await select(page, '0')
    const timeRow = await typeOptions(page)
    expect(timeRow).toEqual(['year-minute', 'year-date', 'days-minute'])
    expect(timeRow).not.toContain('ref')
    await expect(page.locator(source), '时间行没有引用定义').toHaveCount(0)

    // 引用定义层没有 min / max 格子（旧多引用语义已退役）
    await select(page, '2.5')
    await expect(page.locator('[data-ref-min], [data-ref-max]'), 'ref 不再有 min / max').toHaveCount(0)
  })
})

test.describe('引用自：顶层 + 嵌套容器（§5.1 / R2.1）', () => {
  test('顶层数组全列（含层级路径）；文字 / 数字 / 下拉 / 对象行不可选', async ({ page }) => {
    await openEditor(page, refCard())
    await select(page, '2.5')

    expect(await sourceCodes(page), '可选源恰好是这四个顶层数组').toEqual(['1.4', '1.5', '2.4', '2.6'])
    for (const code of ['0', '1', '2', '2.1', '2.4.1', '2.5', '2.6.1']) {
      expect(await sourceCodes(page), `${code} 不是容器，不许可选`).not.toContain(code)
    }

    // 层级路径显示：编号 + 中文名
    const text = await page.locator(`${source} option[value="2.4"]`).textContent()
    expect(text).toContain('2.4')
    expect(text).toContain('背包')
  })

  test('嵌套容器也在源里：2.4 item 里的数组 2.4.4 列出来并显示层级路径', async ({ page }) => {
    await openEditor(page, nestedSourceCard())
    await select(page, '2.8')

    // 阶段 5 起「嵌套数组不能当源」作废：`2.4` 的 item 里的 `2.4.4` 是合法源
    await expect(page.locator(`${source} option[value="2.4.4"]`), '嵌套源要列在下拉里').toHaveCount(1)
    const text = await page.locator(`${source} option[value="2.4.4"]`).textContent()
    expect(text, '层级路径要带编号').toContain('2.4.4')
    expect(text, '层级路径要带中文名').toContain('内袋')
  })
})

test.describe('引用字段：只列直接标量字段（§5.2 / R4.3）', () => {
  test('只列 text / integer / enum 的直接子字段；勾选顺序 = 保存顺序；落盘没有 min / max', async ({
    page,
  }) => {
    await openEditor(page, refCard())
    await select(page, '2.5')
    await page.locator(source).selectOption('2.4')

    expect(await fieldCodes(page), '对象 / 数组字段不列，孙辈也不列').toEqual(['2.4.1', '2.4.2', '2.4.3'])
    // 先取消卡里预置的 2.4.1，再按目标顺序勾，才能证明「勾选顺序 = 保存顺序」
    await page.locator(fieldBox('2.4.1')).uncheck()
    for (const code of ['2.4.3', '2.4.1', '2.4.2']) await page.locator(fieldBox(code)).check()

    expect(await save(page), '一个目标 + 一组字段应当能保存').toBe(0)
    const ref = await elementOf(page, '2.5')
    expect(ref.type).toBe('ref')
    expect(ref.refSource).toBe('2.4')
    expect(ref.refFields, '勾选顺序要原样保留').toEqual(['2.4.3', '2.4.1', '2.4.2'])
    expect('min' in ref, 'ref 不再存 min').toBe(false)
    expect('max' in ref, 'ref 不再存 max').toBe(false)
    expect('refFilter' in ref, '没选筛选就不写 refFilter').toBe(false)
  })

  test('一个字段都不勾：保存被拦、点名 2.7', async ({ page }) => {
    await openEditor(page, refCard())
    await select(page, '2.7')
    await page.locator(fieldBox('2.4.1')).uncheck()
    await expectSaveBlocked(page, '2.7')
  })

  test('切源：清空已勾字段与筛选；没有 min / max 格子可动', async ({ page }) => {
    await openEditor(page, refCard())
    await select(page, '2.5')
    await page.locator(source).selectOption('2.4')
    await page.locator(fieldBox('2.4.1')).check()
    await setFilter(page, '2.4.3', '是')
    await expect(page.locator(filterValue)).toHaveValue('是')

    await page.locator(source).selectOption('1.4')
    expect(await fieldCodes(page), '新源的字段表').toEqual(['1.4.1', '1.4.2'])
    await expect(page.locator(`${fieldBox('2.4.1')}`), '旧源勾的字段要清掉').toHaveCount(0)
    await expect(page.locator(filterField), '筛选字段要清空').toHaveValue('')
    await expect(page.locator(filterValue), '清空筛选字段 = 不筛选').toHaveCount(0)
    await expect(page.locator('[data-ref-min], [data-ref-max]'), '没有 min / max 可动').toHaveCount(0)
  })
})

test.describe('筛选：单字段等值（§5.3）', () => {
  test('值控件跟字段类型走：enum 下拉 / 文字输入 / 数字输入；清空 = 不筛选', async ({ page }) => {
    await openEditor(page, refCard())
    await select(page, '2.5')
    await page.locator(source).selectOption('2.4')
    await page.locator(fieldBox('2.4.1')).check()

    await page.locator(filterField).selectOption('2.4.3')
    expect(await filterShape(page), 'enum ⇒ 下拉').toEqual({ tag: 'select', type: null })
    expect(
      await page.locator(`${filterValue} option`).evaluateAll((all) => all.map((item) => item.value)),
    ).toEqual(['是', '否'])
    await page.locator(filterValue).selectOption('否')

    await page.locator(filterField).selectOption('2.4.1')
    expect(await filterShape(page), 'text ⇒ 文本输入').toEqual({ tag: 'input', type: 'text' })
    await page.locator(filterValue).fill('短剑')

    await page.locator(filterField).selectOption('2.4.2')
    expect(await filterShape(page), 'integer ⇒ 数字输入').toEqual({ tag: 'input', type: 'number' })
    await page.locator(filterValue).fill('2')

    // 清空筛选字段 = 不筛选：值控件整块消失
    await page.locator(filterField).selectOption('')
    await expect(page.locator(filterValue)).toHaveCount(0)
    await expect(page.locator(filterField)).toHaveValue('')

    // 只有单字段等值：一个筛选字段 / 一个值控件，没有「再加一条」或 AND / OR
    await expect(page.locator(filterField)).toHaveCount(1)
    await expect(
      page.locator('[data-ref-filter-add], [data-ref-filter-and], [data-ref-filter-or]'),
    ).toHaveCount(0)
  })

  test('筛选存进卡：字段 + 值原样落盘', async ({ page }) => {
    await openEditor(page, refCard())
    await select(page, '2.5')
    await page.locator(source).selectOption('2.4')
    await page.locator(fieldBox('2.4.1')).check()
    await setFilter(page, '2.4.3', '是')

    expect(await save(page)).toBe(0)
    const ref = await elementOf(page, '2.5')
    expect(ref.refFilter).toEqual({ field: '2.4.3', value: '是' })
  })
})

test.describe('源的禁区（§5.1 / R2.1）', () => {
  test('源不能是自己所在的数组：2.6.1 里的字段不能引用 2.6', async ({ page }) => {
    await openEditor(page, refCard())
    await select(page, '2.6.1')

    const enabled = await sourceCodes(page)
    expect(enabled, '包含自己的数组不许作为源').not.toContain('2.6')
    expect(enabled, '别的顶层数组照常可选').toEqual(['1.4', '1.5', '2.4'])
    const disabled = await page.locator(`${source} option[value="2.6"]`).evaluate((option) => option.disabled)
    expect(disabled, '包含自己的数组要列出来但置灰').toBe(true)
  })
})

test.describe('单引用语义（R1.3 / R1.4）', () => {
  test('一个 ref 恰好一个目标：没有添加 / 计数 / 清空；多个引用 = 数组装单引用', async ({ page }) => {
    await openEditor(page, refCard())
    await select(page, '2')

    const scope = initialRow('2.5')
    await expect(page.locator(`${scope} [data-ref-row]`), '2.5 初始值是一条引用').toHaveCount(1)
    await expect(page.locator(`${scope} [data-ref-add]`), '没有多引用添加').toHaveCount(0)
    await expect(page.locator(`${scope} [data-ref-count]`), '没有多引用计数').toHaveCount(0)
    await expect(page.locator(`${scope} [data-ref-row-remove]`), '没有清空引用（恰好一个目标）').toHaveCount(
      0,
    )

    // 多个引用用数组装单引用：2.6 两个 item，每个 item 一条 ref
    await expect(page.locator('[data-array="2.6"] [data-array-item]')).toHaveCount(2)
    await expect(page.locator('[data-array="2.6"] [data-ref-row]')).toHaveCount(2)
  })
})

test.describe('删被引用 item（R2.7 / draft §5.3）', () => {
  test('删被引用 item 被拒并点名 2.5；报文不许再提「最少数量」', async ({ page }) => {
    await openEditor(page, refCard())
    await select(page, '2')

    const bag = '[data-array="2.4"]'
    await page.locator(`${bag} [data-array-item][data-array-index="1"] [data-array-remove]`).click()
    const blocked = page.locator(`${bag} [data-delete-error]`)
    await expect(blocked, '删被引用 item 必须给一条可见的拒绝理由').toBeVisible()
    await expect(blocked, '拒绝理由要点名引用它的 2.5').toContainText('2.5')
    await expect(blocked, 'One-target refs no longer have a minimum count').not.toContainText(
      /低于最少数量|最少数量|min|max/i,
    )
    await expect(page.locator(`${bag} [data-array-item]`), '拒绝之后 item 一个都不许少').toHaveCount(3)
  })
})

test.describe('嵌套源：逐层选实例 + 选目标，保存 / 刷新 / 提示词（R2.2–R2.6）', () => {
  test('嵌套数组源（2.4 item 里的 2.4.4）：一格 scope、换目标写回 { scope, id }，刷新后还在', async ({
    page,
  }) => {
    await openEditor(page, nestedSourceCard())
    await select(page, '2.8')
    await expect(page.locator(source), '源下拉显示当前源就是嵌套数组 2.4.4').toHaveValue('2.4.4')

    // 值编辑器：1 格 scope（外层 item）+ 目标选择器
    await select(page, '2')
    const scopePicker = `${initialRow('2.8')} [data-ref-scope="0"]`
    await expect(page.locator(`${initialRow('2.8')} [data-ref-scope]`), '一格 scope').toHaveCount(1)
    await expect(page.locator(scopePicker), '外层实例已按卡里的值选中').toHaveValue('id_1')
    const rowText = await page.locator(`${initialRow('2.8')} [data-ref-row]`).innerText()
    expect(rowText, '目标行显示内袋里那条的名字，不是裸 id').toContain('绷带')
    expect(rowText, '不许显示裸 id').not.toContain('id_2')

    // 换目标：候选只列**选中那份实例**里的 item
    await page.locator(`${initialRow('2.8')} [data-ref-choose]`).click()
    await expect(page.locator('[data-ref-picker]')).toBeVisible()
    await expect(page.locator('[data-ref-candidate]'), '只有一份实例、已选走一条 ⇒ 只剩一条').toHaveCount(1)
    await expect(page.locator('[data-ref-candidate="id_1"]'), '同一份实例里的另一条').toHaveCount(1)
    const pickerText = await page.locator('[data-ref-picker]').innerText()
    expect(pickerText, '不许把别的实例的内袋串进来').not.toContain('火绒')
    expect(pickerText, '也不许把第 4 件物品的内袋串进来').not.toContain('药囊内衬')
    await page.locator('[data-ref-candidate="id_1"]').click()
    await expect(page.locator('[data-ref-picker]')).toHaveCount(0)
    await expect(page.locator(`${initialRow('2.8')} [data-ref-row]`)).toContainText('药膏')

    expect(await save(page), '嵌套源的单引用应当能保存').toBe(0)
    const stored = (await readStorage(page, KEYS.cards))[0]
    expect(stored.state.find((item) => item.code === '2').initial['2.8'], '落成 { scope, id }').toEqual({
      scope: ['id_1'],
      id: 'id_1',
    })

    // 刷新后还在
    await page.reload()
    await select(page, '2')
    await expect(page.locator(`${initialRow('2.8')} [data-ref-scope="0"]`)).toHaveValue('id_1')
    await expect(page.locator(`${initialRow('2.8')} [data-ref-row]`)).toContainText('药膏')
  })

  test('三层字典容器（示例卡 2.7 → 1.1.1.2）：两格 scope，按名字逐层选中，提示词投影带祖先层名字', async ({
    page,
  }) => {
    await boot(page, {
      sample: true,
      storage: { [KEYS.presets]: [MOCK_PRESET] },
    })
    const cardId = (await readStorage(page, KEYS.cards))[0].id
    await page.goto(`${route.edit(cardId)}`)
    await expect(page.locator('[data-page="editor"]')).toBeVisible()
    await expect(page.locator('[data-state-tree]')).toBeVisible()

    // 定义层：源就是场景字典
    await select(page, '2.7')
    await expect(page.locator(source)).toHaveValue('1.1.1.2')

    // 值层：两层 scope（区域 / 地点），文字用键值，不出现裸 id
    await select(page, '2')
    const scope0 = `${initialRow('2.7')} [data-ref-scope="0"]`
    const scope1 = `${initialRow('2.7')} [data-ref-scope="1"]`
    await expect(page.locator(`${initialRow('2.7')} [data-ref-scope]`), '两层 scope').toHaveCount(2)
    await expect(page.locator(scope0), '卡里的值选中晨风镇').toHaveValue('id_1')
    await expect(page.locator(scope1), '卡里的值选中醉猫旅店').toHaveValue('id_1')
    const scope0Text = await page.locator(`${scope0} option[value="id_1"]`).textContent()
    expect(scope0Text, '第一格用区域名').toContain('晨风镇')
    const scope1Text = await page.locator(`${scope1} option[value="id_1"]`).textContent()
    expect(scope1Text, '第二格用地点名').toContain('醉猫旅店')
    await expect(page.locator(`${initialRow('2.7')} [data-ref-row]`), '目标行显示场景名').toContainText(
      '二楼客房',
    )

    // 换第二层实例（醉猫旅店 → 萨伦铁匠铺）：目标属于旧实例 ⇒ 作废回到「没选」，保存被拦
    await page.locator(scope1).selectOption('id_2')
    await expect(page.locator(`${initialRow('2.7')} [data-ref-row]`), '旧目标作废').toHaveCount(0)
    expect(await save(page), '目标空着 ⇒ 保存被拦').toBeGreaterThan(0)
    await expect(page.locator('[data-save-errors]')).toContainText('2.7')

    // 重新选目标「铺面」⇒ 保存 0 错，盘上是 { scope: ['id_1','id_2'], id: 'id_1' }
    await page.locator(`${initialRow('2.7')} [data-ref-choose]`).click()
    await expect(page.locator('[data-ref-candidate="id_1"]'), '选中的实例里只有一条场景').toHaveCount(1)
    await page.locator('[data-ref-candidate="id_1"]').click()
    await expect(page.locator(`${initialRow('2.7')} [data-ref-row]`)).toContainText('铺面')
    expect(await save(page), '两层 scope + 一个目标应当能保存').toBe(0)
    const stored = (await readStorage(page, KEYS.cards))[0]
    expect(stored.state.find((item) => item.code === '2').initial['2.7']).toEqual({
      scope: ['id_1', 'id_2'],
      id: 'id_1',
    })

    // 提示词那一格：一个 ref 带出三层名字（区域名来自 scope[0]、地点名来自 scope[1]）
    const saveId = await createSave(page, cardId)
    await openStory(page, cardId, saveId, { debug: true })
    // 示例卡的开场白有正文 ⇒ 故事流里本来就有 1 条叙事，跑完这一回合是 2 条
    await playTurn(page, 'act one', 2)
    const prompt = page.locator(tracePrompt('check'))
    await expect(prompt).toContainText('"区域名":"晨风镇"')
    await expect(prompt).toContainText('"地点名":"萨伦铁匠铺"')
    await expect(prompt).toContainText('"场景名":"铺面"')
  })
})
