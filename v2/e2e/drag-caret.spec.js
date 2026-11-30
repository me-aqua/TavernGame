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
import { boot, KEYS, MOCK_PRESET, readStorage, route } from './support/app.js'
import { DRAG_CARD_ID, dragCard, dragContainerCard } from './support/drag-card.js'
import { dropDrag, endDrag, hoverDrag, startDrag } from './support/drag-gestures.js'
import { stage5Card } from '../tests/support/dict-fixtures.js'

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

/**
 * 开字典卡（样例卡 `1.1 区域` → `1.1.1 地点` → 两个模板字段
 * `1.1.1.1 描述` / `1.1.1.2 场景`；`1.1.1.2` 自己是字典，带 `1.1.1.2.0` 键 + `1.1.1.2.1 描述`）。
 */
async function openDictEditor(page) {
  const card = stage5Card()
  await boot(page, {
    storage: { [KEYS.cards]: [card], [KEYS.presets]: [MOCK_PRESET] },
    hash: route.edit(card.id),
  })
  await expect(page.locator('[data-page="editor"]')).toBeVisible()
  await expect(page.locator('[data-state-tree]')).toBeVisible()
  return card
}

/** 左栏当前行清单：`[code, name]` 按 DOM 顺序（名字是夹具里的 ASCII 记号） */
async function stateRows(page) {
  return page
    .locator('[data-state-item]')
    .evaluateAll((rows) =>
      rows.map((item) => [
        item.getAttribute('data-state-item'),
        item.querySelector('[data-state-name]').textContent.trim(),
      ]),
    )
}

/** 右栏块 id 清单（按 DOM 顺序；提示词 id 换序后不变） */
async function promptIds(page) {
  return page
    .locator('[data-prompt-block]')
    .evaluateAll((blocks) => blocks.map((item) => item.getAttribute('data-prompt-block')))
}

/** 某一棵子树的行（根行 + 全部后代，按 DOM 顺序） */
function rowsUnder(rows, root) {
  return rows.filter(([code]) => code === root || code.startsWith(`${root}.`))
}

/** 点保存并断言没有被拦下来（成功提示出现、错误清单为空） */
async function saveCard(page) {
  await page.locator('[data-save-card]').click()
  await expect(page.locator('[data-save-ok]')).toBeVisible({ timeout: 5_000 })
  await expect(page.locator('[data-save-error]')).toHaveCount(0)
}

/** 盘上这一张卡（保存后读） */
async function storedCard(page, id) {
  const cards = await readStorage(page, KEYS.cards)
  return cards.find((item) => item.id === id)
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

test.describe('落点插入线 · 容器之后与祖先边界（exact model）', () => {
  test('容器 `2.4`：上半线在 `2.4` itself、下半线在末子 `2.4.2` 之后（不在容器行上）；落下后 `2.3` 到整棵 `2.4` 之后', async ({
    page,
  }) => {
    await openContainerEditor(page)

    await startDrag(page, row('2.3'))
    await hoverDrag(page, row('2.4'), 'before')
    await expectCaret(page, row('2.4'), 'before')

    await hoverDrag(page, row('2.4'), 'after')
    await expectCaret(page, row('2.4.2'), 'after')
    await expect(
      page.locator(`${row('2.4')}[data-drop-caret]`),
      '容器行自己不能挂线（after 的落点在整棵子树末尾）',
    ).toHaveCount(0)

    // `2.4.2` 是根 2 的最后一条可见后代：它后面紧跟的是另一棵根 `3`
    const rows = await stateRows(page)
    const at = rows.findIndex(([code]) => code === '2.4')
    expect(
      rows.slice(at).map(([code]) => code),
      '2.4 的子树之后紧跟另一棵根 3（2.4.2 就是末子行）',
    ).toEqual(['2.4', '2.4.1', '2.4.2', '3', '3.1'])

    await dropDrag(page, row('2.4'), 'after')
    await expectNoCaret(page, '落下之后不能留着插入线')

    // 阳性对照：2.3 落到整棵 2.4 之后 ⇒ 数组变 2.3（字段 2.3.1 / 2.3.2）、被拖的叶子变 2.4
    await expect(page.locator(`${row('2.3')} [data-state-name]`), '数组应该变 2.3').toHaveText('bag')
    await expect(page.locator(`${row('2.3.1')} [data-state-name]`), '字段跟着改到 2.3.1').toHaveText('item')
    await expect(page.locator(`${row('2.3.2')} [data-state-name]`), '字段跟着改到 2.3.2').toHaveText('count')
    await expect(page.locator(`${row('2.4')} [data-state-name]`), '被拖的叶子应该变 2.4').toHaveText('mood')
  })

  test('叶子不变：叶子 `2.2` 的下半还画在它自己身上；`dragend` 收线、行序不动', async ({ page }) => {
    await openContainerEditor(page)
    const rows = await stateRows(page)

    await startDrag(page, row('2.3'))
    await hoverDrag(page, row('2.2'), 'after')
    await expectCaret(page, row('2.2'), 'after')

    await endDrag(page)
    await expectNoCaret(page, 'dragend 之后不能留着插入线')
    await expect.poll(() => stateRows(page), '没有落下就不能换序').toEqual(rows)
  })

  test('根 `1` 落在末子行 `2.4.2`：上半无线；下半线在 `2.4.2` after，落下后 `1` 到整棵根 `2` 之后', async ({
    page,
  }) => {
    await openContainerEditor(page)

    await startDrag(page, row('1'))
    // 上半不是「整棵根 2 之后」那个边界 ⇒ 不允许落
    await hoverDrag(page, row('2.4.2'), 'before')
    await expectNoCaret(page, '末子行的上半不是边界')
    // 下半 ⇒ 解析成「整棵根 2 之后」，线画在末子行 2.4.2 上
    await hoverDrag(page, row('2.4.2'), 'after')
    await expectCaret(page, row('2.4.2'), 'after')

    await dropDrag(page, row('2.4.2'), 'after')
    await expectNoCaret(page, '落下之后不能留着插入线')

    // 阳性对照：根序 [2, 1, 3] 重编号 ⇒ player → 1、world → 2、scene → 3；2.4.2 跟着根 2 走到 1.4.2
    await expect(page.locator(`${row('1')} [data-state-name]`), '根 2 变成根 1').toHaveText('player')
    await expect(page.locator(`${row('2')} [data-state-name]`), '根 1 变成根 2').toHaveText('world')
    await expect(page.locator(`${row('3')} [data-state-name]`), '根 3 不动').toHaveText('scene')
    await expect(page.locator(`${row('1.4.2')} [data-state-name]`), '2.4.2 跟着根走').toHaveText('count')
  })

  test('兄弟的孩子只有末子行是边界：`2.4.1` ⇒ 无线；`2.4.2` ⇒ 线在它 after，落下后 `2.3` 到整棵 `2.4` 之后', async ({
    page,
  }) => {
    await openContainerEditor(page)

    await startDrag(page, row('2.3'))
    // 2.4.1 不是 2.4 的最后一条后代 ⇒ 不许借祖先冒泡出线
    await hoverDrag(page, row('2.4.1'), 'after')
    await expectNoCaret(page, '非末子 2.4.1 不能借祖先冒泡出线')
    // 末子 2.4.2 才是边界
    await hoverDrag(page, row('2.4.2'), 'after')
    await expectCaret(page, row('2.4.2'), 'after')

    await dropDrag(page, row('2.4.2'), 'after')
    await expectNoCaret(page, '落下之后不能留着插入线')
    await expect(page.locator(`${row('2.3')} [data-state-name]`), '数组应该变 2.3').toHaveText('bag')
    await expect(page.locator(`${row('2.3.1')} [data-state-name]`), '字段跟着改到 2.3.1').toHaveText('item')
    await expect(page.locator(`${row('2.3.2')} [data-state-name]`), '字段跟着改到 2.3.2').toHaveText('count')
    await expect(page.locator(`${row('2.4')} [data-state-name]`), '被拖的叶子应该变 2.4').toHaveText('mood')
  })

  test('非末子 `2.1`：根 `1` 悬停它 ⇒ 无线、落下不换序；同父的 `2.3` 悬停它 ⇒ 线在 `2.1` after（直接兄弟本来就是边界）', async ({
    page,
  }) => {
    await openContainerEditor(page)
    const rows = await stateRows(page)

    await startDrag(page, row('1'))
    await hoverDrag(page, row('2.1'), 'after')
    await expectNoCaret(page, '根 1 悬停非末子 2.1 不能有线')
    await dropDrag(page, row('2.1'), 'after')
    await expectNoCaret(page, '落下之后也不能有线')
    await expect.poll(() => stateRows(page), '被拒的拖拽不能换序').toEqual(rows)

    // 对照：同一个 2.1，同父的 2.3 悬停它 ⇒ 合法（2.1 自己就是那条边界）
    await startDrag(page, row('2.3'))
    await hoverDrag(page, row('2.1'), 'after')
    await expectCaret(page, row('2.1'), 'after')
    await endDrag(page)
    await expectNoCaret(page, '收尾要收线')
  })
})

test.describe('落点插入线 · 字典容器行（收紧：dictionary-scoped）', () => {
  test('字典容器行 `1.1.1.2` 的下半不是落点：无线、落下不换序；键行 `1.1.1.0` 也不是落点，且没有 + / ×', async ({
    page,
  }) => {
    await openDictEditor(page)
    const rows = await stateRows(page)

    // 拖 `1.1.1.1 描述`（`1.1.1` 的模板字段），悬停同层模板字段 `1.1.1.2 场景` 的下半：
    // 它是字典、带后代 ⇒ 这一行自己不能当落点（必须先落到末子 `1.1.1.2.1`）
    await startDrag(page, row('1.1.1.1'))
    await hoverDrag(page, row('1.1.1.2'), 'after')
    await expectNoCaret(page, '字典容器行的下半不能画线（容器行自己不是落点）')
    await dropDrag(page, row('1.1.1.2'), 'after')
    await expectNoCaret(page, '落下之后不能留着插入线')
    await expect.poll(() => stateRows(page), '字典容器行下半落下不能换序').toEqual(rows)

    // 键行 `<D>.0` 不是落点：这里用**与源同父**的键行 `1.1.1.0 地点名`
    // （`1.1.1.2.0` 是内层字典 `1.1.1.2` 的键，跟源跨父，本身就不合法，测不到 key 规则）。
    // 源换成 `1.1.1.2 场景`（字典、带后代）：落键行 after 若不被拒，会把它插到模板字段最前。
    const keyRow = page.locator(row('1.1.1.0'))
    await expect(keyRow.locator('[data-add-child]'), '键行不能有 +').toHaveCount(0)
    await expect(keyRow.locator('[data-delete-state]'), '键行不能有 ×').toHaveCount(0)

    await startDrag(page, row('1.1.1.2'))
    for (const place of ['before', 'after']) {
      await hoverDrag(page, row('1.1.1.0'), place)
      await expectNoCaret(page, `键行 1.1.1.0 的 ${place} 不是落点`)
    }
    await dropDrag(page, row('1.1.1.0'), 'after')
    await expect.poll(() => stateRows(page), '键行落下不能换序').toEqual(rows)
  })

  test('字典容器行的末子 `1.1.1.2.1` 下半：一条 after 线；落下后 `1.1.1.1` 移到整棵 `1.1.1.2` 之后（code / 值按映射）', async ({
    page,
  }) => {
    const card = await openDictEditor(page)

    await startDrag(page, row('1.1.1.1'))
    await hoverDrag(page, row('1.1.1.2.1'), 'after')
    await expectCaret(page, row('1.1.1.2.1'), 'after')
    await dropDrag(page, row('1.1.1.2.1'), 'after')
    await expectNoCaret(page, '落下之后不能留着插入线')

    // 末子 `.2.1` 的 after = 整棵 `1.1.1.2` 子树之后：old `.2 场景` 拿 `.1`、它的两个字段拿 `.1.0 / .1.1`；
    // old `.1 描述` 拿 `.2`
    await expect
      .poll(async () => rowsUnder(await stateRows(page), '1.1.1'), {
        message: '被拖的 1.1.1.1 应该落到整棵 1.1.1.2 之后',
      })
      .toEqual([
        ['1.1.1', '地点'],
        ['1.1.1.0', '地点名'],
        ['1.1.1.1', '场景'],
        ['1.1.1.1.0', '场景名'],
        ['1.1.1.1.1', '描述'],
        ['1.1.1.2', '描述'],
      ])

    await saveCard(page)
    const saved = await storedCard(page, card.id)
    const table = saved.state.find((item) => item.code === '1').initial['1.1']
    const chenfeng = table.find((entry) => entry['1.1.0'] === '晨风镇')
    const first = chenfeng['1.1.1'][0]
    expect(first['1.1.1.2'], '旧的 1.1.1.1 描述移到 1.1.1.2').toBe('壁炉一直烧着，木地板有点潮。')
    expect(first['1.1.1.1'], '旧的 1.1.1.2 场景列表移到 1.1.1.1，条目里的字段键跟着改名').toEqual([
      { id: 'id_1', '1.1.1.1.0': '旅店大堂', '1.1.1.1.1': '几张旧桌子，靠门那张空着。' },
      { id: 'id_2', '1.1.1.1.0': '二楼客房', '1.1.1.1.1': '走廊尽头那间，窗子关不严。' },
    ])
    const second = chenfeng['1.1.1'][1]
    expect(second['1.1.1.2']).toBe('炉火旺，墙上挂满旧铁器。')
    expect(second['1.1.1.1']).toEqual([
      { id: 'id_1', '1.1.1.1.0': '铺面', '1.1.1.1.1': '铁砧边堆着待修的犁头。' },
    ])
    const zhenjiao = table.find((entry) => entry['1.1.0'] === '镇郊')
    const third = zhenjiao['1.1.1'][0]
    expect(third['1.1.1.2']).toBe('树很密，下午也像傍晚。')
    expect(third['1.1.1.1']).toEqual([
      { id: 'id_1', '1.1.1.1.0': '林间空地', '1.1.1.1.1': '地上有旧火堆的痕迹。' },
    ])
  })
})
