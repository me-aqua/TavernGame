/**
 * 显示面板 · 扁平容器的换行（2026-12-07）—— 第 2 关判据。
 *
 * 现象：整行放不下就整块退成 `stacked`（一条记录一行）⇒ 7 条中等宽度的记录渲染成 7 块；
 * 用户要的是中间形态：记录仍是并排的**列**，一行放不下就换行；只有**一条记录都放不下**才 `stacked`。
 *
 * 口径（这一份钉死）：
 *   · 扁平节点的 `minWidth` 仍是**整行并排**的估算（所有记录 + 记录间距 + 容器内边距，老口径不变）；
 *   · 扁平节点新增 `recordWidth` = **最宽一条记录单独成行**所需的宽度（与 `minWidth` 同一把尺：
 *     含容器内边距；本例 = 59 + 20 = 79）；
 *   · `width >= recordWidth` ⇒ `kind: 'columns'`（记录按列并排，渲染层自己 `flex-wrap: wrap` 换行）；
 *     `width < recordWidth` ⇒ `kind: 'stacked'`；**恰好等于 `recordWidth` ⇒ columns**（边界不含等号）；
 *   · 「整行放不下」（`width < minWidth`）**不再**是 stacked 的判据 —— 它只是「要换行」；
 *   · 形态只换 `kind`：`records` / 记录顺序 / 字段 / `minWidth` / `recordWidth` 在两种宽度下逐字相同；
 *   · 数据 / 顺序 / 字段 / 扁平 vs 嵌套 / 只勾键的既有口径一个字不动（别的判据钉着，这一份不重复）。
 *
 * 已知宽度的夹具：顶层数组 `7`（一个文本字段 `7.1`），7 条记录的值长度 1..7 个 ASCII 字符。
 * 宽度估算（`panel-values.ts`）：ASCII 7px/字、字段间距 10、记录间距 8、容器内边距 20 ⇒
 *   · 每条记录 = 7L + 10 ⇒ 17 / 24 / 31 / 38 / 45 / 52 / 59，最宽一条 59；
 *   · 整行 = 266 + 6×8 + 20 = 334；一条记录单独成行 = 59 + 20 = 79。
 * 这三个数字写死，是为了让边界是**精确**的，而不是拿实现算出来的结果自己对账。
 * 渲染层（真浏览器里真的换行 / 低于一条才竖排）另有一条 e2e：`e2e/panel-flat-wrap.spec.js`。
 */
import { describe, expect, it } from 'vitest'
import { loadModule } from './support/load.js'
import { panel } from './support/panels-fixtures.js'

const loadPanels = () => loadModule('core/panels.ts', () => import('../src/core/panels.ts'))
const loadStatetree = () => loadModule('core/statetree.ts', () => import('../src/core/statetree.ts'))

/** 7 条记录的值：ASCII 长度 1..7（宽度估算只认字符个数，ASCII 每字 7px） */
const VALUES = ['a', 'bb', 'ccc', 'dddd', 'eeeee', 'ffffff', 'ggggggg']

/** 每条记录的宽度（7L + 字段间距 10） */
const RECORD_WIDTHS = VALUES.map((value) => value.length * 7 + 10)

/** 整行并排的估算宽度：所有记录 + 记录间距（6×8）+ 容器内边距 20 */
const TOTAL_WIDTH = RECORD_WIDTHS.reduce((sum, width) => sum + width, 0) + 8 * 6 + 20

/** 最宽一条记录单独成行所需的宽度：最宽记录 59 + 容器内边距 20 */
const ONE_RECORD_WIDTH = Math.max(...RECORD_WIDTHS) + 20

/** 一个状态元素（形状夹具用；与 `panels-fixtures.js` 的 element 同形） */
function element(code, name, type, over = {}) {
  return { code, name, note: '', type, ...over }
}

/** 最小卡夹具：顶层数组 `7 记录表`，直接孩子只有一个文本字段 `7.1 文本` */
function wrapCard() {
  return {
    state: [
      element('7', '记录表', 'array', {
        initial: { 7: VALUES.map((value, index) => ({ id: `id_${index + 1}`, 7.1: value })) },
      }),
      element('7.1', '文本', 'text'),
    ],
  }
}

/** 渲染模型的薄壳：默认用卡片的初始值树；`width` 不传 = 宽态 */
async function modelOf(width) {
  const { renderPanelModel } = await loadPanels()
  const { initialTreeOf } = await loadStatetree()
  const card = wrapCard()
  const current = panel('p', { showNames: false, items: ['7'] })
  return renderPanelModel(card, current, initialTreeOf(card), width === undefined ? {} : { width })
}

/** 唯一的扁平节点（夹具只有一个有效根） */
function flatOf(model) {
  expect(model.nodes, '夹具前提：7 是唯一的顶层节点').toHaveLength(1)
  return model.nodes[0]
}

/** 一条记录的可读形状（顺序 / 父元素名 / 字段都在里面；别把新加的可选字段漏在判据外） */
const shapeOf = (records) =>
  records.map((record) => ({
    key: record.key,
    own: record.own,
    ownName: record.ownName,
    fields: record.fields,
  }))

describe('扁平容器换行：宽度在「最宽一条」与「整行」之间仍是 columns（2026-12-07）', () => {
  it('夹具前提：7 条记录、整行 334、最宽一条 79；不传宽度 ⇒ columns', async () => {
    const flat = flatOf(await modelOf())
    expect(flat.kind, '不传宽度 = 宽态 columns（老口径不变）').toBe('columns')
    expect(flat.minWidth, `整行并排 = ${TOTAL_WIDTH}`).toBe(TOTAL_WIDTH)
    expect(flat.recordWidth, `最宽一条单独成行 = ${ONE_RECORD_WIDTH}`).toBe(ONE_RECORD_WIDTH)
    expect(flat.recordWidth, '一条记录必须比整行窄（否则夹具没有中间形态）').toBeLessThan(flat.minWidth)
    expect(flat.records).toHaveLength(7)
    expect(
      flat.records.map((record) => record.fields.map((field) => field.value)),
      '记录顺序与字段取值：按夹具顺序、一个字不改',
    ).toEqual(VALUES.map((value) => [value]))
  })

  it('宽度 200（79 与 334 之间）⇒ columns（要换行，不是 stacked）；records 逐字不变', async () => {
    const wide = flatOf(await modelOf())
    const flat = flatOf(await modelOf(200))

    expect(flat.kind, '整行放不下但一条记录放得下 ⇒ 记录仍是列（由渲染层换行），不是每条一块').toBe('columns')
    expect(flat.minWidth, 'minWidth 的口径不变：仍是整行估算').toBe(wide.minWidth)
    expect(flat.recordWidth, 'recordWidth 的口径不变：最宽一条').toBe(wide.recordWidth)
    expect(flat.records, '换形态不换数据').toEqual(wide.records)
    expect(shapeOf(flat.records), '顺序 / 字段 / 键一个字不变').toEqual(shapeOf(wide.records))
  })

  it('整行差 1px（333）仍是 columns：换行不是 stacked', async () => {
    const flat = flatOf(await modelOf(TOTAL_WIDTH - 1))
    expect(flat.kind, 'width = minWidth - 1 ⇒ columns（记录换行）').toBe('columns')
    expect(flat.minWidth).toBe(TOTAL_WIDTH)
  })
})

describe('扁平容器换行：低于「最宽一条」才 stacked（2026-12-07）', () => {
  it('宽度 78（79 之下）⇒ stacked；records / minWidth / recordWidth 一个字不变', async () => {
    const wide = flatOf(await modelOf())
    const flat = flatOf(await modelOf(ONE_RECORD_WIDTH - 1))

    expect(flat.kind, '一条记录都放不下 ⇒ 每条记录一块').toBe('stacked')
    expect(flat.minWidth, 'minWidth 不随形态改口径').toBe(wide.minWidth)
    expect(flat.recordWidth, `recordWidth 不随形态改口径（= ${ONE_RECORD_WIDTH}）`).toBe(wide.recordWidth)
    expect(flat.recordWidth).toBe(ONE_RECORD_WIDTH)
    expect(flat.records, '换形态不换数据').toEqual(wide.records)
  })

  it('边界精确：width = 79 ⇒ columns，width = 78 ⇒ stacked', async () => {
    expect(flatOf(await modelOf(ONE_RECORD_WIDTH)).kind, '恰好等于 recordWidth ⇒ 仍然并排').toBe('columns')
    expect(flatOf(await modelOf(ONE_RECORD_WIDTH - 1)).kind, '少 1px ⇒ stacked').toBe('stacked')
  })

  it('边界精确：width = 334（整行）⇒ columns，width = 333 ⇒ columns', async () => {
    expect(flatOf(await modelOf(TOTAL_WIDTH)).kind, '恰好等于 minWidth ⇒ 一行排得下').toBe('columns')
    expect(flatOf(await modelOf(TOTAL_WIDTH - 1)).kind, '差 1px 只是换行，不是 stacked').toBe('columns')
  })

  it('形态只换 kind：columns 与 stacked 两个节点的其余字段逐字相同', async () => {
    const columns = flatOf(await modelOf(ONE_RECORD_WIDTH))
    const stacked = flatOf(await modelOf(ONE_RECORD_WIDTH - 1))
    const { kind: columnsKind, ...columnsRest } = columns
    const { kind: stackedKind, ...stackedRest } = stacked

    expect(columnsKind).toBe('columns')
    expect(stackedKind).toBe('stacked')
    expect(stackedRest, '除了 kind，两种形态是同一个节点').toEqual(columnsRest)
  })
})
