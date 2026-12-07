/**
 * 显示面板 · 扁平结构体的父元素名（2026-12-07）—— 第 2 关判据。
 *
 * 现象：面板里选一个「有孩子的标量」（`5 天气`：自身值 `晴朗`，孩子 `5.1 气温` = 18）
 * ⇒ 渲染成一条记录的扁平容器，记录里只有自己的值 + 孩子字段，没有父元素名：
 * `晴朗 气温 18`。要求 `showNames:true` 时是 `天气 晴朗 气温 18`；`showNames:false` 时
 * 父元素名跟着别的名字一起藏起来（与字段名 / 字典键名同一条规则）。
 *
 * 口径（这一份钉死）：
 *   · 扁平结构体（非列表元素、有孩子、孩子全是标量）的记录带 `ownName`（= 元素 `name`）；
 *     名字**永远在模型里**，渲染层按 `panel.showNames` 决定显不显示（与 §3.6 的标量同一条）。
 *   · 字典 / 数组的扁平记录**不**带父元素名：字典用 `keyName`（键 schema 名），数组两者都没有；
 *     内容字段 / 键值 / 记录顺序照旧。
 *   · 有嵌套孩子的容器仍是 `record` 块，`record.name` / `own` 照旧（这一票不改它）。
 *   · 宽度估算（`minWidth` / `recordWidth`）在 `showNames:true` 时把父元素名算进记录：
 *     天气夹具 = 136（`晴朗` 26+10、`天气` 26+2、`18` 14+10、`气温` 26+2、内边距 20）；
 *     `showNames:false` = 80（名字全藏）。两条线写死，是契约数字，不是拿实现算出来的。
 *     宽度直接决定 `columns` / `stacked`：135 < 136 ⇒ stacked，136 ⇒ columns；
 *     `showNames:false` 时 120 已经放得下 ⇒ columns —— 阈值跟着名字走才叫「真」。
 *   · 只改显示名那一格：记录顺序 / `own` / `fields` / 选中的根节点顺序都不动。
 *
 * 夹具：`panels-fixtures.js::weatherCard()`（样例卡状态表 + `5 天气` + `5.1 气温`）。
 * 渲染层 DOM 另有一条 e2e：`e2e/panel-flat-struct-name.spec.js`。
 */
import { describe, expect, it } from 'vitest'
import { loadModule } from './support/load.js'
import { panel, weatherCard } from './support/panels-fixtures.js'

const loadPanels = () => loadModule('core/panels.ts', () => import('../src/core/panels.ts'))
const loadStatetree = () => loadModule('core/statetree.ts', () => import('../src/core/statetree.ts'))

/** 卡片初始值树（渲染判据的输入） */
async function treeOf(card) {
  const { initialTreeOf } = await loadStatetree()
  return initialTreeOf(card)
}

/** 渲染模型的薄壳：默认用天气夹具卡的初始值树；`width` 不传 = 宽态 */
async function modelOf(currentPanel, { card = weatherCard(), tree, width } = {}) {
  const { renderPanelModel } = await loadPanels()
  const values = tree ?? (await treeOf(card))
  return renderPanelModel(card, currentPanel, values, width === undefined ? undefined : { width })
}

/** 按 code 找浅层节点（夹具的选中根都在顶层） */
function nodeOf(model, code) {
  const found = model.nodes.find((node) => node.code === code)
  expect(found, `模型里必须有 code=${code} 的节点`).toBeTruthy()
  return found
}

/** 只把天气元素改名（别的元素 / 初始值一字不动），量「父元素名进不进宽度」 */
function withWeatherName(card, name) {
  return {
    ...card,
    state: card.state.map((element) => (element.code === '5' ? { ...element, name } : element)),
  }
}

describe('扁平结构体：记录带父元素名，showNames 决定显不显示（2026-12-07）', () => {
  it('天气 = 一条扁平记录：own / ownName / 字段逐字在，records 恰好 1 条', async () => {
    const model = await modelOf(panel('p', { showNames: true, items: ['5'] }))

    expect(model.nodes, '夹具前提：只选 5 ⇒ 只有一个顶层节点').toHaveLength(1)
    const flat = model.nodes[0]
    expect(flat).toMatchObject({ kind: 'columns', code: '5', name: '天气' })
    expect(flat.records, '一条记录').toHaveLength(1)
    expect(flat.records[0], '自身值 + 父元素名 + 孩子字段逐字在').toEqual({
      own: '晴朗',
      ownName: '天气',
      fields: [{ code: '5.1', name: '气温', value: '18' }],
    })
    expect(flat.records[0].key, '结构体没有字典键').toBeUndefined()
  })

  it('showNames 只决定显示：false 时模型仍带 ownName（与标量 / 键名同一条）', async () => {
    const shown = await modelOf(panel('p', { showNames: true, items: ['5'] }))
    const hidden = await modelOf(panel('p', { showNames: false, items: ['5'] }))

    expect(shown.showNames).toBe(true)
    expect(hidden.showNames).toBe(false)
    expect(hidden.nodes[0].records, '模型不替渲染层删父元素名').toEqual(shown.nodes[0].records)
    expect(hidden.nodes[0].records[0].ownName, 'false 也在模型里').toBe('天气')
    expect(hidden.nodes[0].records[0].own, 'false 只藏名字，自身值仍在').toBe('晴朗')
    expect(hidden.nodes[0].records[0].fields, 'false 只藏名字，字段仍在').toEqual([
      { code: '5.1', name: '气温', value: '18' },
    ])
  })

  it('宽度把父元素名算进记录：true = 136 / false = 80；阈值 136 是精确边界', async () => {
    const shown = await modelOf(panel('p', { showNames: true, items: ['5'] }))
    const hidden = await modelOf(panel('p', { showNames: false, items: ['5'] }))

    expect(shown.nodes[0].minWidth, '一条记录：整行 = 记录本身 136').toBe(136)
    expect(shown.nodes[0].recordWidth, '一条记录：最宽一条 136').toBe(136)
    expect(hidden.nodes[0].minWidth, '不显示名字 ⇒ 80').toBe(80)
    expect(hidden.nodes[0].recordWidth, '不显示名字 ⇒ 80').toBe(80)
    expect(
      shown.nodes[0].recordWidth,
      '显示父元素名时一条记录更宽（否则名字在界面上要溢出 / 说谎）',
    ).toBeGreaterThan(hidden.nodes[0].recordWidth)

    expect(
      nodeOf(await modelOf(panel('p', { showNames: true, items: ['5'] }), { width: 136 }), '5').kind,
      '宽度恰好等于 recordWidth ⇒ columns',
    ).toBe('columns')
    expect(
      nodeOf(await modelOf(panel('p', { showNames: true, items: ['5'] }), { width: 135 }), '5').kind,
      '差 1px 就 stacked（阈值把父元素名算进去了）',
    ).toBe('stacked')
    expect(
      nodeOf(await modelOf(panel('p', { showNames: false, items: ['5'] }), { width: 120 }), '5').kind,
      '不显示名字时 120 已经放得下 ⇒ columns',
    ).toBe('columns')
  })

  it('只改父元素名 ⇒ showNames:true 的宽度跟着名字走，false 一个字不变', async () => {
    const shown = await modelOf(panel('p', { showNames: true, items: ['5'] }))
    const renamed = await modelOf(panel('p', { showNames: true, items: ['5'] }), {
      card: withWeatherName(weatherCard(), '天气观测'),
    })
    const renamedHidden = await modelOf(panel('p', { showNames: false, items: ['5'] }), {
      card: withWeatherName(weatherCard(), '天气观测'),
    })

    expect(renamed.nodes[0].recordWidth - shown.nodes[0].recordWidth, '多两个汉字 ×13px').toBe(26)
    expect(renamed.nodes[0].records[0].ownName, '名字从元素来').toBe('天气观测')
    expect(renamedHidden.nodes[0].recordWidth, '不显示名字 ⇒ 宽度与名字无关').toBe(80)
  })

  it('只改显示名：选中根的节点顺序 / 字段顺序 / 数据一个字不动', async () => {
    const model = await modelOf(panel('p', { showNames: true, items: ['4', '2.4', '5'] }))

    expect(
      model.nodes.map((node) => node.code),
      '根按 code 数字序',
    ).toEqual(['2.4', '4', '5'])
    expect(nodeOf(model, '5').records[0].fields.map((field) => field.code)).toEqual(['5.1'])
    expect(nodeOf(model, '2.4').records.map((record) => record.fields.map((field) => field.code))).toEqual([
      ['2.4.1', '2.4.2'],
      ['2.4.1', '2.4.2'],
      ['2.4.1', '2.4.2'],
    ])
    expect(
      nodeOf(model, '4').records.map((record) => record.key),
      '字典仍按键值升序',
    ).toEqual(['受伤', '微醺', '潮湿'])
  })
})

describe('字典 / 数组不带父元素名；嵌套 record 照旧带名（2026-12-07）', () => {
  it('扁平字典：键名是 keyName，记录没有 own / ownName', async () => {
    const model = await modelOf(panel('p', { showNames: true, items: ['4'] }))
    const flat = nodeOf(model, '4')

    expect(flat.kind, '扁平字典').toBe('columns')
    expect(flat.records[0], '键值当记录头；父元素名不进记录').toEqual({
      key: '受伤',
      keyName: '状态表',
      fields: [{ code: '4.1', name: '描述', value: '肋下隐隐作痛' }],
    })
    expect(flat.records[0].ownName).toBeUndefined()
    expect(flat.records[0].own).toBeUndefined()
  })

  it('扁平数组：没有键、没有 own / ownName；字段照旧', async () => {
    const model = await modelOf(panel('p', { showNames: true, items: ['2.4'] }))
    const flat = nodeOf(model, '2.4')

    expect(flat.kind, '扁平数组').toBe('columns')
    expect(flat.records[0], '数组记录只有字段').toEqual({
      fields: [
        { code: '2.4.1', name: '物品', value: '面包' },
        { code: '2.4.2', name: '数量', value: '3' },
      ],
    })
    expect(flat.records[0].key).toBeUndefined()
    expect(flat.records[0].keyName).toBeUndefined()
    expect(flat.records[0].own).toBeUndefined()
    expect(flat.records[0].ownName).toBeUndefined()
  })

  it('有嵌套孩子的结构体仍是 record 块：名字 / 自身值照旧', async () => {
    const model = await modelOf(panel('p', { showNames: true, items: ['2'] }))
    const record = model.nodes[0]

    expect(record).toMatchObject({ kind: 'record', code: '2', name: '玩家', own: '' })
    expect(record.records, '嵌套结构体不走扁平记录').toBeUndefined()
    expect(
      record.children.some((node) => node.kind === 'columns' || node.kind === 'stacked'),
      '结构体里的数组孩子仍按扁平容器渲染',
    ).toBe(true)

    const hidden = await modelOf(panel('p', { showNames: false, items: ['2'] }))
    expect(hidden.nodes[0].name, 'false 只影响渲染层，模型里的名字不删').toBe('玩家')
  })
})
