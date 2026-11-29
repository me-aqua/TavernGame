/**
 * 编辑器拖拽的**落点插入线**（`[data-drop-caret]`）—— 第 2 关 P1 的 e2e 判据。
 *
 * 判据钉的接口（左栏状态树 / 右栏提示词同一套）：
 *   · 合法 `dragover` 落在目标**上半** ⇒ 目标带 `data-drop-caret="before"`；**下半** ⇒ `"after"`；
 *   · 同一时刻**全页只有这一条**（别的行 / 块都没有这个属性）；
 *   · 那条线是**看得见的 2px 线**：行 / 块的伪元素（before 用 `::before`、after 用 `::after`）真的画出来 ——
 *     `content` 不是 `none`、绝对定位、2px 高、横贯那一行、底色不透明，并且贴着对应那条边（±2px）；
 *   · **非法落点**（跨父 / 跨根、插到 `0 时间` 或 `开场` 前面）⇒ 一条线都没有，而且要把上一条清掉；
 *   · `drop` 与 `dragend` 之后都收线 —— 两种收尾分开验（没落下的那一支只走 dragend）。
 *
 * 两条「线没了」的判据都带**阳性对照**：落下那条要证明换序真的生效、dragend 那条要证明行 / 块顺序没变，
 * 免得「拖拽根本没动」也把「线没了」判成绿。
 */
import { expect, test } from '@playwright/test'
import { boot, KEYS, MOCK_PRESET, route } from './support/app.js'
import { DRAG_CARD_ID, dragCard, dragContainerCard } from './support/drag-card.js'
import { dropDrag, endDrag, hoverDrag, startDrag } from './support/drag-gestures.js'

const CARD_ID = DRAG_CARD_ID

/** 状态树的一行 / 右栏的一块 */
const row = (code) => `[data-state-item="${code}"]`
const block = (id) => `[data-prompt-block="${id}"]`

/** 开卡编辑器（夹具卡 + mock 预设，直接进 `#/edit/:cardId`） */
async function openEditor(page) {
  await boot(page, {
    storage: { [KEYS.cards]: [dragCard()], [KEYS.presets]: [MOCK_PRESET] },
    hash: route.edit(CARD_ID),
  })
  await expect(page.locator('[data-page="editor"]')).toBeVisible()
  await expect(page.locator('[data-state-tree]')).toBeVisible()
}

/** 开「容器之后」那张卡（根 2 下：2.3 叶子 / 2.4 数组 + 两个字段 / 2.5 叶子） */
async function openContainerEditor(page) {
  const card = dragContainerCard()
  await boot(page, {
    storage: { [KEYS.cards]: [card], [KEYS.presets]: [MOCK_PRESET] },
    hash: route.edit(card.id),
  })
  await expect(page.locator('[data-page="editor"]')).toBeVisible()
  await expect(page.locator('[data-state-tree]')).toBeVisible()
  return card
}

/** 右栏块 id 清单（按 DOM 顺序；提示词 id 换序后不变） */
async function promptIds(page) {
  return page
    .locator('[data-prompt-block]')
    .evaluateAll((blocks) => blocks.map((item) => item.getAttribute('data-prompt-block')))
}

/** 读落点光标：属性 + 目标那一行 / 块的两个伪元素（插入线画在 `::before` / `::after` 上） */
async function caretOf(page, selector) {
  return page.evaluate(`(() => {
    const row = document.querySelector(${JSON.stringify(selector)})
    if (row === null) return null
    const rect = row.getBoundingClientRect()
    const read = (pseudo) => {
      const style = getComputedStyle(row, pseudo)
      return {
        content: style.content,
        position: style.position,
        height: style.height,
        width: style.width,
        top: style.top,
        bottom: style.bottom,
        background: style.backgroundColor,
      }
    }
    return {
      caret: row.getAttribute('data-drop-caret'),
      rowWidth: rect.width,
      before: read('::before'),
      after: read('::after'),
    }
  })()`)
}

/**
 * 目标上必须有一条**看得见的 2px 线**：属性值对、全页只有这一条，
 * 伪元素真的画出来（`content` 不是 none、绝对定位、2px 高、有宽度、底色不透明），
 * 而且贴着对应那条边（before ⇒ `top` 贴顶、after ⇒ `bottom` 贴底）。
 */
async function expectCaret(page, selector, placement) {
  await expect(
    page.locator(`${selector}[data-drop-caret="${placement}"]`),
    `落点光标应该是 ${placement}`,
  ).toHaveCount(1)
  await expect(page.locator('[data-drop-caret]'), '同一时刻只能有一条插入线').toHaveCount(1)

  const caret = await caretOf(page, selector)
  expect(caret, '目标元素必须存在').not.toBeNull()
  const line = caret[placement]
  expect(line.content, '插入线必须画出来（伪元素 content 不能是 none）').not.toBe('none')
  expect(line.position, '插入线要绝对定位（不占布局）').toBe('absolute')
  expect(parseFloat(line.height), '插入线必须是 2px 高').toBe(2)
  const width = parseFloat(line.width)
  expect(width, '插入线必须有宽度').toBeGreaterThan(0)
  expect(width, '插入线要横贯整行 / 整块').toBeGreaterThanOrEqual(caret.rowWidth - 6)
  expect(line.background, '插入线必须有底色（不能透明）').not.toMatch(/rgba\(0, 0, 0, 0\)|transparent/)
  const edge = parseFloat(placement === 'before' ? line.top : line.bottom)
  expect(
    Number.isNaN(edge),
    `插入线要用 ${placement === 'before' ? 'top' : 'bottom'} 贴边（读到 ${line.top} / ${line.bottom}）`,
  ).toBe(false)
  expect(Math.abs(edge), '插入线必须贴着对应那条边（±2px）').toBeLessThanOrEqual(2)
}

/** 全页一条插入线都没有 */
async function expectNoCaret(page, message) {
  await expect(page.locator('[data-drop-caret]'), message).toHaveCount(0)
}

test.describe('落点插入线 · 状态树', () => {
  test('合法落点：上半 before / 下半 after，线是 2px 且贴对应那条边；跨父一条都留不下；落下即收', async ({
    page,
  }) => {
    await openEditor(page)
    await expectNoCaret(page, '没开始拖之前不能有插入线')

    await startDrag(page, row('1.1.3'))
    await hoverDrag(page, row('1.1.1'), 'before')
    await expectCaret(page, row('1.1.1'), 'before')

    // 下半要挑**叶子**看（带后代的容器，after 会下沉到整棵子树的末尾 —— 那是下面「容器之后」那一条的事）
    await hoverDrag(page, row('1.1.2'), 'after')
    await expectCaret(page, row('1.1.2'), 'after')

    // 跨父不是合法落点：插入线一条都不许留（包括刚才那条）
    await hoverDrag(page, row('1.2'), 'before')
    await expectNoCaret(page, '跨父落点不能画插入线')

    // 回到合法落点：线回来（不是「一次没画就再也不画」）
    await hoverDrag(page, row('1.1.1'), 'before')
    await expectCaret(page, row('1.1.1'), 'before')

    await dropDrag(page, row('1.1.1'), 'before')
    await expectNoCaret(page, '落下之后不能留着插入线')
    // 阳性对照：这一拖真的换了序 —— wind 变 1.1.1、site 退到 1.1.2
    await expect(page.locator(`${row('1.1.1')} [data-state-name]`), 'wind 应该插到 site 前面').toHaveText(
      'wind',
    )
    await expect(page.locator(`${row('1.1.2')} [data-state-name]`), 'site 应该退到 1.1.2').toHaveText('site')
  })

  test('`dragend` 收尾也要收线（没有落下，行顺序不变）', async ({ page }) => {
    await openEditor(page)

    await startDrag(page, row('1.1.3'))
    await hoverDrag(page, row('1.1.1'), 'before')
    await expectCaret(page, row('1.1.1'), 'before')

    await endDrag(page)
    await expectNoCaret(page, 'dragend 之后不能留着插入线')
    // 阳性对照：没有落下 ⇒ 行顺序没动（1.1.1 还是 site、1.1.3 还是 wind）
    await expect(page.locator(`${row('1.1.1')} [data-state-name]`), '没有落下就不该换序').toHaveText('site')
    await expect(page.locator(`${row('1.1.3')} [data-state-name]`), '没有落下就不该换序').toHaveText('wind')
  })
})

test.describe('落点插入线 · 右栏提示词', () => {
  test('合法落点：上半 before / 下半 after；插到开场前面没有线；落下即收 + 阳性对照', async ({ page }) => {
    await openEditor(page)
    await expectNoCaret(page, '没开始拖之前不能有插入线')

    await startDrag(page, block('pr2'))
    await hoverDrag(page, block('pr1'), 'before')
    await expectCaret(page, block('pr1'), 'before')

    await hoverDrag(page, block('pr1'), 'after')
    await expectCaret(page, block('pr1'), 'after')

    // 插到 `开场` 前面不是合法落点
    await hoverDrag(page, block('opening'), 'before')
    await expectNoCaret(page, '开场前面不能画插入线')

    await hoverDrag(page, block('pr1'), 'before')
    await expectCaret(page, block('pr1'), 'before')

    await dropDrag(page, block('pr1'), 'before')
    await expectNoCaret(page, '落下之后不能留着插入线')
    await expect.poll(() => promptIds(page), '阳性对照：这一拖真的换了序').toEqual(['opening', 'pr2', 'pr1'])
  })

  test('`dragend` 收尾也要收线（没有落下，块顺序不变）', async ({ page }) => {
    await openEditor(page)
    const order = await promptIds(page)

    await startDrag(page, block('pr1'))
    await hoverDrag(page, block('pr2'), 'after')
    await expectCaret(page, block('pr2'), 'after')

    await endDrag(page)
    await expectNoCaret(page, 'dragend 之后不能留着插入线')
    await expect.poll(() => promptIds(page), '没有落下就不该换序').toEqual(order)
  })
})

test.describe('落点插入线 · 容器之后（`2.3` 拖到 `2.4` 下半）', () => {
  test('线画在 2.4.2 之后（2.4.2 与 2.5 之间），不在容器行 2.4 上；落下后 2.3 落到整棵 2.4 子树之后', async ({
    page,
  }) => {
    await openContainerEditor(page)

    await startDrag(page, row('2.3'))
    await hoverDrag(page, row('2.4'), 'after')

    // 落点是「整棵 2.4 子树之后」⇒ 线挂在最后一条可见后代 2.4.2 的 after 上
    await expectCaret(page, row('2.4.2'), 'after')
    await expect(
      page.locator(`${row('2.4')}[data-drop-caret]`),
      '容器行自己不能挂线（after 的落点在整棵子树末尾）',
    ).toHaveCount(0)

    // 「2.4.2 与 2.5 之间」：2.5 就是紧跟在整棵 2.4 子树之后的那一行
    const order = await page
      .locator('[data-state-item]')
      .evaluateAll((rows) => rows.map((item) => item.getAttribute('data-state-item')))
    expect(order.slice(order.indexOf('2.4')), '2.4 子树后面紧跟的就是 2.5').toEqual([
      '2.4',
      '2.4.1',
      '2.4.2',
      '2.5',
    ])

    await dropDrag(page, row('2.4'), 'after')
    await expectNoCaret(page, '落下之后不能留着插入线')

    // 阳性对照：2.3 落到整棵 2.4 子树之后 ⇒ 数组变 2.3（字段 2.3.1 / 2.3.2）、被拖的叶子变 2.4、2.5 不动
    await expect(page.locator(`${row('2.3')} [data-state-name]`), '数组应该变 2.3').toHaveText('bag')
    await expect(page.locator(`${row('2.3.1')} [data-state-name]`), '字段跟着改到 2.3.1').toHaveText('item')
    await expect(page.locator(`${row('2.3.2')} [data-state-name]`), '字段跟着改到 2.3.2').toHaveText('count')
    await expect(page.locator(`${row('2.4')} [data-state-name]`), '被拖的叶子应该变 2.4').toHaveText('mood')
    await expect(page.locator(`${row('2.5')} [data-state-name]`), '2.5 不动').toHaveText('note')
  })

  test('叶子与容器的上半都不变：叶子下半还画在叶子上；容器上半还画在容器自己身上', async ({ page }) => {
    await openContainerEditor(page)

    await startDrag(page, row('2.1'))
    // 叶子（2.5 没有后代）：下半 ⇒ 线还在它自己身上
    await hoverDrag(page, row('2.5'), 'after')
    await expectCaret(page, row('2.5'), 'after')
    // 容器的上半 ⇒ 线在容器行自己身上，不下沉到第一个孩子
    await hoverDrag(page, row('2.4'), 'before')
    await expectCaret(page, row('2.4'), 'before')
    await expect(page.locator(`${row('2.4.1')}[data-drop-caret]`), 'before 不该画到第一个孩子上').toHaveCount(
      0,
    )

    await endDrag(page)
    await expectNoCaret(page, '收尾要收线')
  })
})
