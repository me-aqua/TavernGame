/**
 * 阶段 7.5 · 显示面板 · 取等筛选 · 编辑器 e2e —— 第 2 关判据。
 *
 * 契约：`.team/leader/2026-12-01/面板-总契约.md`（下称「总契约」）§8.5（筛选区 UI）/ §8.6（校验）/
 * §11.5-5/6（UI 判据）。
 *
 * 钩子（总契约 §5.2 的 `[data-panel-filter]` + 本判据层补的同一前缀；实现照此挂）：
 *   `[data-panel-filter-source]`（来源下拉）· `[data-panel-filter-field]`（字段下拉）·
 *   `[data-panel-filter-mode="literal|state"]`（手动输入 / 状态值，二选一）·
 *   `[data-panel-filter-state]`（状态值目标下拉）· `[data-panel-filter-literal]`（手输值的输入框 / 下拉）·
 *   `[data-panel-filter-clear]`（清空筛选）。
 * 三条接口约定（判据按它们选元素，别按文案 / 排版找）：
 *   1. 来源 / 字段 / 状态值三个 `<select>` 的 **option value 必须是元素 code**；文案给人看（中文名）。
 *   2. 手输值控件按左侧类型给：text / integer 是 `input`，enum 可以是 `input` 也可以是 `select`
 *      —— 判据按控件类型自己选路（两种都合法）。
 *   3. 「清空筛选」= 卡上不再有 `filter` 这一格（不是置空对象）。
 */
import { expect, test } from '@playwright/test'
import { boot, KEYS, MOCK_PRESET, readStorage, route, saveCard, saveDraft } from './support/app.js'
import { panel } from '../tests/support/panels-fixtures.js'
import {
  ROLE_NAME,
  SCENE_GROVE,
  filterCard,
  literalFilter,
  stateFilter,
} from '../tests/support/panel-filter-fixtures.js'

const CARD_ID = 'c-filter'
const FORM = '[data-panel-form]'

const filterSection = `${FORM} [data-panel-filter]`
const sourceSelect = `${filterSection} [data-panel-filter-source]`
const fieldSelect = `${filterSection} [data-panel-filter-field]`
const stateSelect = `${filterSection} [data-panel-filter-state]`
const literalControl = `${filterSection} [data-panel-filter-literal]`
const clearButton = `${filterSection} [data-panel-filter-clear]`
const preview = `${FORM} [data-panel-preview]`
const panelRow = (id) => `[data-panel-id="${id}"]`

/** 一张 7.5 筛选卡（面板表由用例给；默认：左「主要角色」选根、右「天气」只有标量） */
function e2eCard({ panels, playerScene } = {}) {
  const card = filterCard({
    id: CARD_ID,
    name: '筛选卡',
    panels: panels ?? {
      left: [panel('panel-1', { name: '主要角色', items: ['3'] })],
      right: [panel('panel-2', { name: '天气', items: ['1.2'] })],
    },
  })
  if (playerScene === SCENE_GROVE)
    card.state.find((item) => item.code === '2').initial['2.7'] = { ...SCENE_GROVE }
  return card
}

/** 进编辑器并选中一块面板 */
async function openPanel(page, card, panelId = 'panel-1') {
  await boot(page, {
    storage: { [KEYS.cards]: [card], [KEYS.presets]: [MOCK_PRESET] },
    hash: route.edit(CARD_ID),
  })
  await expect(page.locator('[data-page="editor"]')).toBeVisible()
  await expect(page.locator('[data-workflow-strip]')).toBeVisible()
  await page.locator(panelRow(panelId)).click()
  await expect(page.locator(FORM)).toBeVisible()
}

/** 下拉里除「不筛选」占位之外的 option value（= 元素 code） */
async function optionValues(page, selector) {
  return page
    .locator(`${selector} option`)
    .evaluateAll((options) => options.map((option) => option.value).filter((value) => value !== ''))
}

/** 下拉里所有 option 的文案 */
async function optionLabels(page, selector) {
  return page
    .locator(`${selector} option`)
    .evaluateAll((options) => options.map((option) => option.textContent.trim()))
}

/** 按左侧类型给手输值填值：`select` 用 selectOption、输入框用 fill（两种控件都合法） */
async function setLiteral(page, value) {
  const control = page.locator(literalControl)
  await expect(control).toBeVisible()
  const tag = await control.evaluate((element) => element.tagName.toLowerCase())
  if (tag === 'select') await control.selectOption(String(value))
  else await control.fill(String(value))
}

/** 盘上这张卡的面板表 */
async function storedPanels(page) {
  const card = (await readStorage(page, KEYS.cards)).find((item) => item.id === CARD_ID)
  return card?.panels
}

/** 这个 code 在状态树里有没有孩子（有孩子的标量是结构体，不是叶子） */
function hasChildren(state, code) {
  return state.some((item) => item.code.startsWith(`${code}.`))
}

/** 这个 code 在不在某个数组 / 字典里（集合内的字段是多值，不能当筛选目标） */
function insideContainer(state, code) {
  const parts = code.split('.')
  for (let at = 1; at < parts.length; at += 1) {
    const prefix = parts.slice(0, at).join('.')
    const type = state.find((item) => item.code === prefix)?.type
    if (type === 'array' || type === 'dictionary') return true
  }
  return false
}

test.describe('筛选区：只在有可选来源时出现，来源 / 字段 / 目标都是中文名（总契约 §8.5 / §11.5-6）', () => {
  test('没有集合根的面板 ⇒ 整个筛选区不出现；有集合根 ⇒ 来源只列已选中的集合根', async ({ page }) => {
    await openPanel(page, e2eCard(), 'panel-2')
    await expect(page.locator(filterSection), 'panel-2 只选了标量 1.2 ⇒ 没有可筛来源').toHaveCount(0)

    await page.locator(panelRow('panel-1')).click()
    await expect(page.locator(filterSection)).toBeVisible()
    expect(await optionValues(page, sourceSelect), '来源只列选中的集合根（下拉里的占位不算）').toEqual(['3'])
    const labels = await optionLabels(page, sourceSelect)
    expect(labels.join(' '), '来源给人看的是中文名').toContain('主要角色')
  })

  test('来源下拉里出现多块集合根时也只列这个面板选中的那些（右表的 4 不出现）', async ({ page }) => {
    const card = e2eCard({
      panels: {
        left: [panel('panel-1', { name: '角色与状态', items: ['3', '4'] })],
        right: [panel('panel-2', { name: '只有状态表', items: ['4'] })],
      },
    })
    await openPanel(page, card, 'panel-1')
    expect(await optionValues(page, sourceSelect)).toEqual(['3', '4'])
    await page.locator(panelRow('panel-2')).click()
    expect(await optionValues(page, sourceSelect), '换一块面板 ⇒ 来源跟着这块的选中项走').toEqual(['4'])
  })

  test('字段下拉只列白名单（直接叶子）：没有数组 3.5、没有更深层的 3.5.1、有 3.1 / 3.4', async ({ page }) => {
    await openPanel(page, e2eCard())
    await page.locator(sourceSelect).selectOption('3')
    const values = await optionValues(page, fieldSelect)
    expect(values, '直接叶子都在').toEqual(expect.arrayContaining(['3.0', '3.1', '3.2', '3.4']))
    expect(values, '数组整体不能当字段').not.toContain('3.5')
    expect(values, '集合内更深层的字段不能当字段').not.toContain('3.5.1')
    const labels = (await optionLabels(page, fieldSelect)).join(' ')
    expect(labels, '字段给人看的是中文名').toContain('性别')
    expect(labels, '不出现 scope[0] 这种内部坐标').not.toContain('scope[')

    // 逐条对回状态树：来源条目的直接孩子、叶子、且不是时间 / 容器
    const state = e2eCard().state
    for (const code of values) {
      expect(code.startsWith('3.'), `${code} 必须是来源 3 的直接孩子`).toBe(true)
      expect(code.split('.').length, `${code} 不许穿透到更深层`).toBe(2)
      const element = state.find((item) => item.code === code)
      expect(element, `${code} 必须在状态树里`).toBeTruthy()
      expect(element.type, `${code} 不能是时间`).not.toBe('time')
      expect(element.type, `${code} 不能是数组`).not.toBe('array')
      expect(element.type, `${code} 不能是字典`).not.toBe('dictionary')
      expect(hasChildren(state, code), `${code} 有孩子 ⇒ 是容器整体，不能当字段`).toBe(false)
    }
  })

  test('状态值下拉只列允许的单值状态元素：没有时间 0、没有数组 2.4、没有集合内字段 3.1', async ({ page }) => {
    await openPanel(page, e2eCard())
    await page.locator(sourceSelect).selectOption('3')
    await page.locator(fieldSelect).selectOption('3.1')
    await page.locator('[data-panel-filter-mode="state"]').click()
    await expect(page.locator(stateSelect)).toBeVisible()

    const values = await optionValues(page, stateSelect)
    expect(values.length, '得有可选目标，这条判据才有形状').toBeGreaterThan(0)
    expect(values, '时间不参与筛选').not.toContain('0')
    expect(values, '数组整体不是单值元素').not.toContain('2.4')
    expect(values, '集合内的字段是多值').not.toContain('3.1')

    const state = e2eCard().state
    for (const code of values) {
      const element = state.find((item) => item.code === code)
      expect(element, `${code} 必须在状态树里`).toBeTruthy()
      expect(element.type, `${code} 不能是容器`).not.toBe('array')
      expect(element.type, `${code} 不能是字典`).not.toBe('dictionary')
      expect(element.type, `${code} 不能是时间`).not.toBe('time')
      expect(hasChildren(state, code), `${code} 有孩子 ⇒ 是容器整体，不能当目标`).toBe(false)
      expect(insideContainer(state, code), `${code} 在集合里 ⇒ 多值，不能当目标`).toBe(false)
    }
    expect(
      await page.locator(filterSection).innerText(),
      '筛选区不出现 scope / 裸 id 这类内部坐标',
    ).not.toMatch(/scope\[|\bid_\d+\b/)
  })
})

test.describe('手动输入筛选（总契约 §8.2-2 / §11.5-2）', () => {
  test('3.1 性别 == 女 ⇒ 预览只剩女性角色；保存后落盘，刷新后还在', async ({ page }) => {
    await openPanel(page, e2eCard())
    await page.locator(sourceSelect).selectOption('3')
    await page.locator(fieldSelect).selectOption('3.1')
    await expect(page.locator('[data-panel-filter-mode="literal"]'), '默认手动输入').toBeChecked()
    await setLiteral(page, '女')

    await expect(page.locator(preview), `预览要只剩 ${ROLE_NAME.female}`).toContainText(ROLE_NAME.female)
    await expect(page.locator(preview), `不同性别的 ${ROLE_NAME.male} 不许出现`).not.toContainText(
      ROLE_NAME.male,
    )

    await saveCard(page)
    expect((await storedPanels(page)).left[0].filter, '落盘的筛选逐字符合 §8.1').toEqual(
      literalFilter('3', '3.1', '女'),
    )

    await page.reload()
    await expect(page.locator('[data-page="editor"]')).toBeVisible()
    await page.locator(panelRow('panel-1')).click()
    await expect(page.locator(sourceSelect), '刷新后来源还在').toHaveValue('3')
    await expect(page.locator(fieldSelect), '刷新后字段还在').toHaveValue('3.1')
    await expect(page.locator(literalControl), '刷新后手输值还在').toHaveValue('女')
    await expect(page.locator(preview)).not.toContainText(ROLE_NAME.male)
  })

  test('integer 字面量按数字走：3.2 == 26 ⇒ 只剩 26 岁那个', async ({ page }) => {
    await openPanel(page, e2eCard())
    await page.locator(sourceSelect).selectOption('3')
    await page.locator(fieldSelect).selectOption('3.2')
    await setLiteral(page, 26)
    await expect(page.locator(preview)).toContainText(ROLE_NAME.female)
    await expect(page.locator(preview)).not.toContainText(ROLE_NAME.male)

    await setLiteral(page, 40)
    await expect(page.locator(preview), '换成 40 ⇒ 结果翻面').toContainText(ROLE_NAME.male)
    await expect(page.locator(preview)).not.toContainText(ROLE_NAME.female)
  })
})

test.describe('状态值筛选（总契约 §8.2-1 / §11.5-1）', () => {
  test('3.4 当前场景 == 2.7 当前场景 ⇒ 预览只剩同场景角色；与字面量筛选选出的不是同一个人', async ({
    page,
  }) => {
    await openPanel(page, e2eCard())
    await page.locator(sourceSelect).selectOption('3')
    await page.locator(fieldSelect).selectOption('3.4')
    await page.locator('[data-panel-filter-mode="state"]').click()
    await page.locator(stateSelect).selectOption('2.7')

    await expect(page.locator(preview), `只剩与玩家同场景的 ${ROLE_NAME.female}`).toContainText(
      ROLE_NAME.female,
    )
    await expect(page.locator(preview)).not.toContainText(ROLE_NAME.male)

    // 同一块面板换成「性别 == 男」⇒ 另一个角色出现：两种来源各自真的在筛
    await page.locator(fieldSelect).selectOption('3.1')
    await page.locator('[data-panel-filter-mode="literal"]').click()
    await setLiteral(page, '男')
    await expect(page.locator(preview)).toContainText(ROLE_NAME.male)
    await expect(page.locator(preview)).not.toContainText(ROLE_NAME.female)
  })

  test('保存后落盘的是 states 形状（equals 只有 kind + code）', async ({ page }) => {
    await openPanel(page, e2eCard())
    await page.locator(sourceSelect).selectOption('3')
    await page.locator(fieldSelect).selectOption('3.4')
    await page.locator('[data-panel-filter-mode="state"]').click()
    await page.locator(stateSelect).selectOption('2.7')
    await saveCard(page)
    expect((await storedPanels(page)).left[0].filter).toEqual(stateFilter('3', '3.4', '2.7'))
    expect(Object.keys((await storedPanels(page)).left[0].filter.equals).sort(), '不留另一模式的值').toEqual([
      'code',
      'kind',
    ])
  })
})

test.describe('切换模式清空旧值（总契约 §8.5 / §11.5-5）', () => {
  test('手动输入 → 状态值 与 状态值 → 手动输入：两个方向都把旧值清干净', async ({ page }) => {
    // ① 盘上是「手动输入」：切到状态值 ⇒ equals 只剩 kind + code（旧字面量必须被清掉）
    await openPanel(
      page,
      e2eCard({
        panels: {
          left: [
            panel('panel-1', { name: '主要角色', items: ['3'], filter: literalFilter('3', '3.1', '女') }),
          ],
          right: [],
        },
      }),
    )
    await expect(page.locator('[data-panel-filter-mode="literal"]')).toBeChecked()
    await page.locator('[data-panel-filter-mode="state"]').click()
    await expect(page.locator(stateSelect)).toBeVisible()
    await page.locator(stateSelect).selectOption('2.3')
    await saveCard(page)
    const asState = (await storedPanels(page)).left[0].filter
    expect(asState).toEqual(stateFilter('3', '3.1', '2.3'))
    expect(Object.keys(asState.equals).sort(), '切到状态值后不许残留 value').toEqual(['code', 'kind'])

    // ② 盘上是「状态值」：切回手动输入 ⇒ equals 只剩 kind + value（旧状态码必须被清掉）
    await page.reload()
    await expect(page.locator('[data-page="editor"]')).toBeVisible()
    await page.locator(panelRow('panel-1')).click()
    await expect(page.locator('[data-panel-filter-mode="state"]')).toBeChecked()
    await page.locator('[data-panel-filter-mode="literal"]').click()
    await expect(page.locator(literalControl)).toBeVisible()
    await setLiteral(page, '男')
    await saveCard(page)
    const asLiteral = (await storedPanels(page)).left[0].filter
    expect(asLiteral).toEqual(literalFilter('3', '3.1', '男'))
    expect(Object.keys(asLiteral.equals).sort(), '切回手动输入后不许残留 code').toEqual(['kind', 'value'])
  })
})

test.describe('清空筛选 / 0 命中（总契约 §8.5 / §11.5-4）', () => {
  test('清空筛选 = 删掉 filter 这一格；预览恢复未过滤；刷新后仍是没筛选', async ({ page }) => {
    const card = e2eCard({
      panels: {
        left: [panel('panel-1', { name: '主要角色', items: ['3'], filter: literalFilter('3', '3.1', '女') })],
        right: [],
      },
    })
    await openPanel(page, card)
    await expect(page.locator(preview), '带筛选的卡打开时就是筛过的').not.toContainText(ROLE_NAME.male)

    await page.locator(clearButton).click()
    await expect(page.locator(preview), '清空后两个角色都在').toContainText(ROLE_NAME.male)
    await expect(page.locator(preview)).toContainText(ROLE_NAME.female)
    await expect(page.locator(sourceSelect), '来源回「不筛选」占位').toHaveValue('')

    await saveCard(page)
    const saved = (await storedPanels(page)).left[0]
    expect(saved.filter, '清空 = 删掉这一格').toBeUndefined()
    expect(Object.keys(saved), '卡上不许留 filter 键').not.toContain('filter')

    await page.reload()
    await expect(page.locator('[data-page="editor"]')).toBeVisible()
    await page.locator(panelRow('panel-1')).click()
    await expect(page.locator(sourceSelect)).toHaveValue('')
    await expect(page.locator(preview), '刷新后仍然不筛').toContainText(ROLE_NAME.male)
  })

  test('0 命中 ⇒ 预览显示「无」，不是「未选择显示内容」，也不弹错误', async ({ page }) => {
    await openPanel(page, e2eCard({ playerScene: SCENE_GROVE }))
    await page.locator(sourceSelect).selectOption('3')
    await page.locator(fieldSelect).selectOption('3.4')
    await page.locator('[data-panel-filter-mode="state"]').click()
    await page.locator(stateSelect).selectOption('2.7')

    await expect(page.locator(preview), '0 命中显示「无」').toContainText('无')
    await expect(page.locator(preview), '「无」不是「未选择显示内容」').not.toContainText('未选择显示内容')
    await expect(page.locator(preview)).not.toContainText(ROLE_NAME.female)
    await expect(page.locator(preview)).not.toContainText(ROLE_NAME.male)
    await expect(page.locator('[data-error]'), '0 命中不弹错误').toHaveCount(0)
    await saveCard(page)
    expect((await storedPanels(page)).left[0].filter, '0 命中也照样能存').toEqual(
      stateFilter('3', '3.4', '2.7'),
    )
  })
})

test.describe('复审 P1-1：换类型让筛选失效 ⇒ 同一次更新里摘掉，保存通过', () => {
  test('目标 2.7 ref→text：筛选消失、预览不再筛、保存落盘没有 filter', async ({ page }) => {
    const card = e2eCard({
      panels: {
        left: [
          panel('panel-1', {
            name: '主要角色',
            items: ['3'],
            filter: stateFilter('3', '3.4', '2.7'),
          }),
        ],
        right: [],
      },
    })
    await openPanel(page, card)
    await expect(page.locator(sourceSelect), '前提：打开时筛选在').toHaveValue('3')
    await expect(page.locator(preview), '前提：筛选真的在筛').not.toContainText(ROLE_NAME.male)

    // 选中筛选右侧的目标 2.7（ref），把它换成 text：这条筛选两侧就不再兼容。
    // 先退出面板模式（面板模式下点状态行只会切勾选，不会选中元素）。
    await page.locator('[data-node-id="time"]').click()
    await page.locator('[data-state-item="2.7"]').click()
    const typeSelect = page.locator('[data-state-type]')
    await expect(typeSelect).toBeVisible()
    await typeSelect.selectOption('text')
    if ((await page.locator('[data-confirm]').count()) > 0) {
      await page.locator('[data-confirm-ok]').click()
    }
    await expect(typeSelect, '前提：类型真的换了').toHaveValue('text')

    // 回到这块面板：筛选整格被摘掉（来源回「不筛选」占位、字段下拉不渲染），预览恢复两个角色
    await page.locator(panelRow('panel-1')).click()
    await expect(page.locator(sourceSelect), '筛选被摘掉 ⇒ 来源回占位').toHaveValue('')
    await expect(page.locator(fieldSelect), '没有 filter ⇒ 字段下拉不渲染').toHaveCount(0)
    await expect(page.locator(preview)).toContainText(ROLE_NAME.female)
    await expect(page.locator(preview)).toContainText(ROLE_NAME.male)

    // 保存：不许被拦；落盘那块面板不许带 filter
    expect(await saveDraft(page), '摘掉之后保存不许留硬错误').toBe(0)
    const saved = (await storedPanels(page)).left[0]
    expect(saved.items, '面板本身保留').toEqual(['3'])
    expect(Object.keys(saved), '卡上不许留 filter 键').not.toContain('filter')

    // 刷新后仍然是「没有筛选」（摘掉是真的写回了卡，不是界面上的假象）
    await page.reload()
    await expect(page.locator('[data-page="editor"]')).toBeVisible()
    await page.locator(panelRow('panel-1')).click()
    await expect(page.locator(sourceSelect)).toHaveValue('')
  })
})
