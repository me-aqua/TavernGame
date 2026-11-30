/**
 * 数组字段换数组（数据层 `setElementType`）：**阶段 5 的 6 型矩阵**（C2 / C10）。
 *
 * F1（数组子树里的有孩子字段 → array）：
 *   · **允许**，不是拒绝；每个外层 item 的**这一实例**各算各的；
 *   · 字段自己的值 → 新首字段 `.1`，原孩子整体后移成 `.2...`，值 = **恰好一条 item**；
 *   · 没有孩子 ⇒ 仍是一条只有 `.1` 的 item（不是 `[]`）；
 *   · 换完是有字段的数组字段 ⇒ 换回标量**允许**（每个外层实例取第一条 item）。
 *
 * F2（`<code>.0` 引用）：
 *   · 类型组合**不拒绝**；`reads` / `writable` 里的旧自身值路径 `<code>.0` 要跟着重挂到
 *     新首字段 `<code>.1`（C7 的 code 移位），转换后的卡必须仍然合法。
 *
 * ⚠️ 旧口径「有孩子值才收 item、没有孩子值 ⇒ []」「换 array 遇 `.0` 引用一律拒绝」已作废。
 */
import { describe, expect, it } from 'vitest'
import { elementOf, holdCard, withInitialValue } from './support/array-fixtures.js'
import { loadModule } from './support/load.js'

const loadState = () => loadModule('core/statetree.ts', () => import('../src/core/statetree.ts'))
const loadSchema = () => loadModule('core/schema.ts', () => import('../src/core/schema.ts'))

/** 深拷贝（卡是纯 JSON；判据要能证明「转换没动输入」） */
function copy(value) {
  return JSON.parse(JSON.stringify(value))
}

/** 根元素 `2` 的初始值表 */
function tableOf(card) {
  return elementOf(card, '2').initial
}

/** 换掉根 `2` 的整张初始值表 */
function withTable(card, table) {
  return {
    ...card,
    state: card.state.map((item) => (item.code === '2' ? { ...item, initial: table } : item)),
  }
}

/** 把某个元素的某一格换成给定值（其余原样） */
function withElement(card, code, change) {
  return { ...card, state: card.state.map((item) => (item.code === code ? { ...item, ...change } : item)) }
}

/** 把 `check` 节点的两面眼睛换成给定清单（别的节点原样） */
function cardWithRefs(card, { reads = [], writable = [] } = {}) {
  return {
    ...card,
    chain: card.chain.map((node) => (node.id === 'check' ? { ...node, reads, writable } : node)),
  }
}

/** `2.4`（背包）当下的 item 列表 */
function itemsOf(card) {
  return tableOf(card)['2.4']
}

/** 数组字段 `2.4.1` 在每一外层 item 里的值 */
function fieldValuesOf(card) {
  return itemsOf(card).map((item) => item['2.4.1'])
}

/**
 * 在 `holdCard` 上给 `2.4.1` 挂两个孩子（文字 + 整数），再把 `2.4` 的 item 值换成 `items`。
 * `2.4.1` 的值形状与普通「有孩子的标量」一致：`{ '2.4.1.0': 自己, 孩子 code: 孩子值 }`。
 */
function fieldWithChildren(items) {
  const base = holdCard()
  const at = base.state.findIndex((item) => item.code === '2.4.1') + 1
  const card = {
    ...base,
    state: [
      ...base.state.slice(0, at),
      { code: '2.4.1.1', name: '附魔', note: '', type: 'text' },
      { code: '2.4.1.2', name: '强度', note: '', type: 'integer', min: 0, max: 9 },
      ...base.state.slice(at),
    ],
  }
  return withInitialValue(card, '2.4', items)
}

/** 三项都带完整「自己 + 两个孩子」的合法值（每一外层 item 的孩子值都不同） */
function fullItems() {
  return [
    { id: 'id_1', '2.4.1': { '2.4.1.0': '短剑', '2.4.1.1': '锋利', '2.4.1.2': 3 }, '2.4.2': 1 },
    { id: 'id_2', '2.4.1': { '2.4.1.0': '斗篷', '2.4.1.1': '轻柔', '2.4.1.2': 1 }, '2.4.2': 1 },
    { id: 'id_3', '2.4.1': { '2.4.1.0': '银币', '2.4.1.1': '微光', '2.4.1.2': 5 }, '2.4.2': 3 },
  ]
}

/** 有孩子的标量（数组外）：`2.4 背包` 是 text，自己 `2.4.0` + 孩子 `2.4.1` / `2.4.2` */
function scalarWithChildrenCard() {
  const base = holdCard()
  const table = { ...tableOf(base), '2.4.0': '背包自身', '2.4.1': '短剑', '2.4.2': 1 }
  delete table['2.4']
  return withTable(withElement(base, '2.4', { type: 'text' }), table)
}

describe('F1 · 数组字段（有孩子）→ array：每实例一条 item、own 进 .1、孩子后移', () => {
  it('三项各有孩子值：每项一条 item、own 进 .1、孩子逐个搬（不许静默 []）', async () => {
    const { setElementType, cardIssues, initialTreeOf } = await loadState()
    const { validateCard } = await loadSchema()
    const card = fieldWithChildren(fullItems())
    const before = copy(card)
    expect(cardIssues(card), '夹具本身要先合法').toEqual([])

    const array = setElementType(card, '2.4.1', 'array')
    const field = array.state.find((item) => item.code === '2.4.1')
    expect(field.type).toBe('array')
    expect(
      array.state.filter((item) => item.code.startsWith('2.4.1')).map((item) => item.code),
      '新首字段 .1 + 原孩子整体后移',
    ).toEqual(['2.4.1', '2.4.1.1', '2.4.1.2', '2.4.1.3'])
    expect(card, '入参卡一个字都不许改').toEqual(before)

    const values = fieldValuesOf(array)
    expect(itemsOf(array), '外层 item 数 / 顺序不动').toHaveLength(3)
    expect(values, '每个外层实例各一条 item：own 进 .1、孩子进 .2/.3').toEqual([
      [{ id: 'id_1', '2.4.1.1': '短剑', '2.4.1.2': '锋利', '2.4.1.3': 3 }],
      [{ id: 'id_1', '2.4.1.1': '斗篷', '2.4.1.2': '轻柔', '2.4.1.3': 1 }],
      [{ id: 'id_1', '2.4.1.1': '银币', '2.4.1.2': '微光', '2.4.1.3': 5 }],
    ])
    for (const [index, value] of values.entries()) {
      expect(value, `第 ${index + 1} 项：孩子值一个都不丢`).toHaveLength(1)
      expect(Object.keys(value[0]), `第 ${index + 1} 项：item 的键恰好是 id + 新首字段 + 后移的孩子`).toEqual(
        ['id', '2.4.1.1', '2.4.1.2', '2.4.1.3'],
      )
    }
    expect(JSON.stringify(values), '自己的孩子值一个都不许丢').toContain('锋利')
    expect(JSON.stringify(values)).toContain('微光')
    expect(
      itemsOf(array).map((item) => item['2.4.2']),
      '兄弟字段 2.4.2 不动',
    ).toEqual([1, 1, 3])

    expect(cardIssues(array), '换完是有字段的数组，卡仍合法').toEqual([])
    expect(() => validateCard(array)).not.toThrow()
    expect(initialTreeOf(array)['2.4'], '初始值摊平后就是转换后的 item 列表').toEqual(itemsOf(array))
  })

  it('一个实例缺孩子值 ⇒ 该实例仍是一条 item，缺的孩子键补默认值', async () => {
    const { setElementType, cardIssues } = await loadState()
    const card = fieldWithChildren([
      { id: 'id_1', '2.4.1': { '2.4.1.0': '短剑', '2.4.1.1': '锋利', '2.4.1.2': 3 }, '2.4.2': 1 },
      // 只有自己的值：孩子键缺 ⇒ 按默认值补（仍是 1 条 item）
      { id: 'id_2', '2.4.1': { '2.4.1.0': '只有自己' }, '2.4.2': 1 },
      // 只有一条孩子值：缺的那一格按默认值补成 0
      { id: 'id_3', '2.4.1': { '2.4.1.0': '银币', '2.4.1.1': '微光' }, '2.4.2': 3 },
    ])

    const array = setElementType(card, '2.4.1', 'array')
    expect(fieldValuesOf(array)).toEqual([
      [{ id: 'id_1', '2.4.1.1': '短剑', '2.4.1.2': '锋利', '2.4.1.3': 3 }],
      [{ id: 'id_1', '2.4.1.1': '只有自己', '2.4.1.2': '', '2.4.1.3': 0 }],
      [{ id: 'id_1', '2.4.1.1': '银币', '2.4.1.2': '微光', '2.4.1.3': 0 }],
    ])
    expect(cardIssues(array), '卡仍合法').toEqual([])
  })

  it('三项都只有自己的值：每项仍是一条 item（不凭空少 item）', async () => {
    const { setElementType, cardIssues } = await loadState()
    const card = fieldWithChildren([
      { id: 'id_1', '2.4.1': { '2.4.1.0': '短剑' }, '2.4.2': 1 },
      { id: 'id_2', '2.4.1': { '2.4.1.0': '斗篷' }, '2.4.2': 1 },
      { id: 'id_3', '2.4.1': { '2.4.1.0': '银币' }, '2.4.2': 3 },
    ])

    const array = setElementType(card, '2.4.1', 'array')
    expect(fieldValuesOf(array)).toEqual([
      [{ id: 'id_1', '2.4.1.1': '短剑', '2.4.1.2': '', '2.4.1.3': 0 }],
      [{ id: 'id_1', '2.4.1.1': '斗篷', '2.4.1.2': '', '2.4.1.3': 0 }],
      [{ id: 'id_1', '2.4.1.1': '银币', '2.4.1.2': '', '2.4.1.3': 0 }],
    ])
    expect(cardIssues(array)).toEqual([])
  })

  it('外层数组是空的：没有实例可搬，`2.4` 仍是 []、字段类型照改、卡合法', async () => {
    const { setElementType, cardIssues } = await loadState()
    const card = fieldWithChildren([])

    const array = setElementType(card, '2.4.1', 'array')
    expect(itemsOf(array)).toEqual([])
    expect(array.state.find((item) => item.code === '2.4.1').type).toBe('array')
    expect(cardIssues(array), '数组有字段、0 个 item 是合法值').toEqual([])
  })

  it('换完是有字段的数组字段：换回 text 允许，每个外层实例取第一条 item', async () => {
    const { setElementType, cardIssues } = await loadState()
    const { validateCard } = await loadSchema()
    const array = setElementType(fieldWithChildren(fullItems()), '2.4.1', 'array')
    const before = copy(array)

    const back = setElementType(array, '2.4.1', 'text')
    expect(array, '入参卡一个字都不许动').toEqual(before)
    expect(back.state.find((item) => item.code === '2.4.1').type).toBe('text')
    expect(back.chain).toEqual(array.chain)
    expect(fieldValuesOf(back), '每个外层实例取第一条 item、own 恒空').toEqual([
      { '2.4.1.0': '', '2.4.1.1': '短剑', '2.4.1.2': '锋利', '2.4.1.3': 3 },
      { '2.4.1.0': '', '2.4.1.1': '斗篷', '2.4.1.2': '轻柔', '2.4.1.3': 1 },
      { '2.4.1.0': '', '2.4.1.1': '银币', '2.4.1.2': '微光', '2.4.1.3': 5 },
    ])
    expect(cardIssues(back), '换完卡仍合法').toEqual([])
    expect(() => validateCard(back)).not.toThrow()
  })
})

describe('F2 · `<code>.0` 引用随 code 移位重挂（类型组合不拒绝）', () => {
  it('reads 里有 `2.4.0`：转换成功，引用重挂到新首字段 `2.4.1`', async () => {
    const { setElementType, cardIssues } = await loadState()
    const card = cardWithRefs(scalarWithChildrenCard(), { reads: ['2.4.0'], writable: ['2.4'] })
    const before = copy(card)
    expect(cardIssues(card), '`2.4.0` 在旧卡里是合法引用').toEqual([])

    const array = setElementType(card, '2.4', 'array')
    const check = array.chain.find((node) => node.id === 'check')
    expect(check.reads, '旧 `.0` 自身值路径 → 新首字段 `.1`').toEqual(['2.4.1'])
    expect(cardIssues(array), '重挂之后卡必须仍然合法').toEqual([])
    expect(card, '入参不动').toEqual(before)
  })

  it('writable 里有 `2.4.0`：同样重挂（读 / 写两套引用同一把尺）', async () => {
    const { setElementType, cardIssues } = await loadState()
    const card = cardWithRefs(scalarWithChildrenCard(), { reads: ['2.4'], writable: ['2.4.0'] })
    const before = copy(card)
    expect(cardIssues(card)).toEqual([])

    const array = setElementType(card, '2.4', 'array')
    const check = array.chain.find((node) => node.id === 'check')
    expect(check.writable, '写 `.0` → 新首字段 `.1`').toEqual(['2.4.1'])
    expect(cardIssues(array)).toEqual([])
    expect(card).toEqual(before)
  })

  it('只引用 code / 可见孩子：转换成功，引用逐字保留', async () => {
    const { setElementType, cardIssues } = await loadState()
    const { validateCard } = await loadSchema()
    const card = cardWithRefs(scalarWithChildrenCard(), {
      reads: ['2.4', '2.4.1'],
      writable: ['2.4', '2.4.2'],
    })
    const before = copy(card)
    expect(cardIssues(card)).toEqual([])

    const array = setElementType(card, '2.4', 'array')
    expect(array.state.find((item) => item.code === '2.4').type).toBe('array')
    expect(itemsOf(array), '四标量矩阵：own 进 .1、孩子后移').toEqual([
      { id: 'id_1', '2.4.1': '背包自身', '2.4.2': '短剑', '2.4.3': 1 },
    ])
    expect(cardIssues(array), '2.4 / 2.4.1 / 2.4.2 在转换后都还是合法引用').toEqual([])
    expect(() => validateCard(array)).not.toThrow()
    expect(card).toEqual(before)
  })

  it('换成非 array 不动 `<code>.0` 引用：仍然放行', async () => {
    const { setElementType, cardIssues } = await loadState()
    const card = cardWithRefs(scalarWithChildrenCard(), { reads: ['2.4.0'], writable: ['2.4'] })
    expect(cardIssues(card)).toEqual([])

    const next = setElementType(card, '2.4', 'integer')
    expect(next.state.find((item) => item.code === '2.4').type).toBe('integer')
    expect(tableOf(next)['2.4.0'], '换成 integer 后自己的值路径仍在').toBe(0)
    expect(next.chain).toEqual(card.chain)
    expect(cardIssues(next), '2.4.0 在 integer 下仍是合法引用').toEqual([])
  })
})
