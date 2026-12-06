/**
 * 显示面板 · 扁平容器的换行 e2e（2026-12-07）—— 第 2 关判据。
 *
 * 现象：游戏页侧栏里一个扁平容器只要**整行**放不下就整块退成 `stacked`（每条记录一块、纵排）——
 * 7 条记录因此渲染成 7 块；用户要的中间形态是：记录仍是并排的列，一行放不下就换行，
 * 只有**一条记录都放不下**才允许 `stacked`。
 *
 * 判据（真浏览器 / 构建产物）：
 *   · 换行场景（7 条短记录、侧栏 300）：`data-panel-layout="columns"`、容器 `flex-wrap: wrap`、
 *     记录排成 2 行以上且**不是一条一行**、至少一行并排 ≥2 条、每条记录仍是「一列」（列内 `nowrap`）、
 *     记录顺序 / 文字不变、容器不横向溢出。前提（最宽一条放得下、整行放不下）由**量出来的几何**给出。
 *   · 竖排场景（同一份数据换成 7 条长记录）：宽栏（300）里一条放得下 ⇒ 仍是 `columns`；
 *     拖到最窄（180）后正文比一条记录还窄 ⇒ 才 `stacked`，每条记录各占一行。
 * 钩子与 `panel-display.spec.js` 同一套：`[data-panel-block]` / `[data-panel-body]` /
 * `[data-panel-layout]` / `[data-panel-record]` / `[data-panel-field]`；
 * 宽度用 `tg2.settings.playerColumns` 种进去（等价于玩家拖分隔条）。
 */
import { expect, test } from '@playwright/test'
import { APP_PATH, boot, KEYS, makeSave, MOCK_PRESET, nodeModelsFor, route, widthOf } from './support/app.js'
import { panel, panelCard } from '../tests/support/panels-fixtures.js'

const side = (which) => `[data-panel-side-col="${which}"]`
const splitter = (which) => `[data-player-splitter="${which}"]`
const block = (id) => `[data-panel-block="${id}"]`
const layoutOf = (id) => `${block(id)} [data-panel-layout]`

/** 7 条短记录：每条 4 个汉字 + 1 位数字（侧栏 300 时一行放得下 3 条，整行放不下 7 条） */
const SHORT_NAMES = ['旅行干粮', '生锈匕首', '银币口袋', '备用弓弦', '火折子卷', '旧地图卷', '盐巴一袋']

/** 7 条长记录：每条 13 个汉字以上（侧栏 300 时一条放得下，最窄 180 时一条放不下） */
const LONG_NAMES = [
  '油纸包好的旅行干粮和一小袋盐巴',
  '生锈卷刃的旧匕首和一副皮鞘',
  '一袋沉甸甸的银币和几枚旧铜板',
  '备用弓弦与一小罐保养用的油脂',
  '火折子和一卷引火用的干草绳',
  '手绘的旧地图卷起了毛边和折角',
  '一小袋粗盐和两包晒干的香料',
]

/** 背包数据：`2.4` 是数组（`2.4.1 物品` / `2.4.2 数量`），数量按记录序号 */
const bagOf = (names) =>
  names.map((name, index) => ({ id: `id_${index + 1}`, '2.4.1': name, '2.4.2': index + 1 }))

/** 一条记录在界面上该有的文字（showNames=false ⇒ 值直接相接；数组没有键头） */
const expectedTexts = (names) => names.map((name, index) => `${name}${index + 1}`)

/** 一块面板（左侧只有这一块，右侧空 ⇒ 只有左分隔条） */
function bagCard() {
  return panelCard({
    panels: {
      left: [panel('panel-1', { name: '背包', showNames: false, items: ['2.4'] })],
      right: [],
    },
  })
}

/** 种卡 + 存档 + 栏宽，进游戏页 */
async function openPlay(page, card, bag, columns = { left: 300, right: 300 }) {
  const save = makeSave(card)
  await boot(page, {
    storage: {
      [KEYS.cards]: [card],
      [KEYS.saves]: [{ ...save, tree: { ...save.tree, 2.4: bag } }],
      [KEYS.presets]: [MOCK_PRESET],
      [KEYS.nodeModels]: { [card.id]: nodeModelsFor(card) },
      [KEYS.settings]: { playerColumns: columns },
    },
  })
  await page.goto(`${APP_PATH}${route.play(card.id, save.id)}`)
  await expect(page.locator('[data-page="play"]')).toBeVisible()
}

/** 拖分隔条（相对当前位置横向拖 dx）；左分隔条往左 = 左栏变窄 */
async function dragPlayerSplitter(page, which, dx) {
  const handle = page.locator(splitter(which))
  const box = await handle.boundingBox()
  const x = box.x + box.width / 2
  const y = box.y + box.height / 2
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x + dx, y, { steps: 10 })
  await page.mouse.up()
}

/**
 * 一个扁平容器的布局读数（只读几何 / 计算样式）：
 *   · `layout` / `wrap` —— `data-panel-layout` 与容器的 `flex-wrap`；
 *   · `flatWidth` / `bodyWidth` —— 容器自身的宽 / 面板正文的宽（px，四舍五入）；
 *   · `rows` / `perRow` —— 记录 `top` 的不同取值个数 / 每一行几条；
 *   · `overflow` —— 容器 `scrollWidth - clientWidth`（换行后不许横向溢出）；
 *   · `records` —— 每条记录的几何、文字与 `white-space`（columns ⇒ 列内不折行）。
 */
async function flatReading(page, panelId = 'panel-1') {
  return page.evaluate(`(() => {
    const flat = document.querySelector(${JSON.stringify(layoutOf(panelId))})
    if (flat === null) return null
    const body = flat.closest('[data-panel-body]')
    const boxes = [...flat.querySelectorAll('[data-panel-record]')].map((record) => {
      const rect = record.getBoundingClientRect()
      return {
        text: (record.textContent ?? '').trim(),
        top: Math.round(rect.top),
        width: Math.round(rect.width),
        whiteSpace: getComputedStyle(record).whiteSpace,
      }
    })
    const rows = [...new Set(boxes.map((box) => box.top))]
    return {
      layout: flat.getAttribute('data-panel-layout'),
      wrap: getComputedStyle(flat).flexWrap,
      flatWidth: Math.round(flat.getBoundingClientRect().width),
      bodyWidth: Math.round(body.getBoundingClientRect().width),
      overflow: flat.scrollWidth - flat.clientWidth,
      rows: rows.length,
      perRow: rows.map((top) => boxes.filter((box) => box.top === top).length),
      records: boxes,
    }
  })()`)
}

test.describe('扁平容器：整行放不下 ⇒ columns 换行（2026-12-07）', () => {
  test('7 条短记录：多条一行、换行成 2 行以上；每条记录仍是一列', async ({ page }) => {
    await openPlay(page, bagCard(), bagOf(SHORT_NAMES))
    const wide = await flatReading(page)
    expect(wide, '游戏页左侧没有渲染出扁平容器').not.toBeNull()
    expect(wide.records, '夹具前提：7 条记录').toHaveLength(7)

    // 前提用**量出来的几何**：一条记录放得下、整行放不下（否则这条用例证明不了「换行」）
    const recordMax = Math.max(...wide.records.map((record) => record.width))
    const recordSum = wide.records.reduce((sum, record) => sum + record.width, 0)
    expect(
      recordMax,
      `前提：最宽一条记录 ${recordMax}px 要在容器 ${wide.flatWidth}px 内放得下`,
    ).toBeLessThanOrEqual(wide.flatWidth)
    expect(recordSum, `前提：7 条记录共 ${recordSum}px，要放不进容器 ${wide.flatWidth}px`).toBeGreaterThan(
      wide.flatWidth,
    )

    expect(wide.layout, '整行放不下但一条放得下 ⇒ 仍是 columns（不是每条一块）').toBe('columns')
    expect(wide.wrap, 'columns 布局必须 flex-wrap: wrap（记录流到下一行）').toBe('wrap')
    expect(wide.rows, '记录要排成多行').toBeGreaterThanOrEqual(2)
    expect(wide.rows, '不是一条一行（那是 stacked 的样子）').toBeLessThan(wide.records.length)
    expect(
      Math.max(...wide.perRow),
      `至少一行并排 2 条以上记录，实际每行：${JSON.stringify(wide.perRow)}`,
    ).toBeGreaterThanOrEqual(2)
    expect(
      new Set(wide.records.map((record) => record.top)).size,
      '至少两个不同的 top',
    ).toBeGreaterThanOrEqual(2)
    expect(
      wide.records.every((record) => record.whiteSpace === 'nowrap'),
      '每条记录仍是「一列」：列内不折行',
    ).toBe(true)
    expect(wide.overflow, '换行后容器不许横向溢出').toBeLessThanOrEqual(1)
    expect(
      wide.records.map((record) => record.text),
      '记录顺序 / 文字不变',
    ).toEqual(expectedTexts(SHORT_NAMES))
  })

  test('同一份数据换成 7 条长记录：宽栏一条放得下 ⇒ columns；拖到最窄 ⇒ 才 stacked、每条一行', async ({
    page,
  }) => {
    await openPlay(page, bagCard(), bagOf(LONG_NAMES))
    const wide = await flatReading(page)
    expect(wide, '游戏页左侧没有渲染出扁平容器').not.toBeNull()
    expect(wide.records, '夹具前提：7 条记录').toHaveLength(7)
    const recordMax = Math.max(...wide.records.map((record) => record.width))
    expect(recordMax, '前提：宽栏里一条长记录放得下').toBeLessThanOrEqual(wide.flatWidth)
    expect(wide.layout, '整行放不下但一条放得下 ⇒ columns').toBe('columns')
    expect(
      wide.records.map((record) => record.text),
      '记录顺序 / 文字不变',
    ).toEqual(expectedTexts(LONG_NAMES))

    // 拖到最窄（180px）：正文宽度低于一条记录 ⇒ 才允许 stacked
    await dragPlayerSplitter(page, 'left', -900)
    expect(await widthOf(page, side('left')), '左栏拖到了最小 180').toBe(180)
    await expect(page.locator(layoutOf('panel-1')), '窄于一条记录 ⇒ stacked').toHaveAttribute(
      'data-panel-layout',
      'stacked',
    )

    const narrow = await flatReading(page)
    expect(
      narrow.flatWidth,
      `前提：窄栏正文 ${narrow.flatWidth}px 要比一条记录 ${recordMax}px 还窄`,
    ).toBeLessThan(recordMax)
    expect(narrow.layout).toBe('stacked')
    expect(narrow.rows, '每条记录各占一行').toBe(narrow.records.length)
    expect(
      narrow.records.every((record) => Math.abs(record.width - narrow.flatWidth) <= 1),
      'stacked 的每条记录占满一行（一块）',
    ).toBe(true)
    expect(
      narrow.records.map((record) => record.text),
      '换形态不换数据',
    ).toEqual(expectedTexts(LONG_NAMES))
  })
})
