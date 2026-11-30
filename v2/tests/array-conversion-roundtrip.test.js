/**
 * 阶段 3 / 阶段 5 · 数组 ↔ 标量：**带孩子的元素换数组**与**没有字段的数组字段换回标量**。
 *
 * 本批按阶段 5 的 **6 型矩阵**（`.team/test/2026-11-30/CONTRACT-stage5-conv.md` C2 / C4）：
 *   · **四标量 → 数组**：自身值进新首字段 `.1`，原孩子整体后移成 `.2...`，值 = 一条 item；
 *     没有孩子 ⇒ 也是一条 item（只有 `.1`）；
 *   · **数组 → 四标量**：自身值恒空，字段原 code 留成孩子，值取第 1 项；
 *   · **容器字段**（数组 item 里的字段）同一套矩阵逐 item 走：0 项 ⇒ 只改 schema。
 *
 * ⚠️ `object` 已从类型集删除（旧卡 `E_VALIDATION`）：object 时代的往返用例**整块退役**，
 *    需要「结构体」形状时一律用有孩子的 `text`。
 */
import { describe, expect, it } from 'vitest'
import { holdCard, nestedCard } from './support/array-fixtures.js'
import { loadModule } from './support/load.js'

const loadState = () => loadModule('core/statetree.ts', () => import('../src/core/statetree.ts'))
const loadSchema = () => loadModule('core/schema.ts', () => import('../src/core/schema.ts'))

const CJK = /[\u4e00-\u9fff]/

/** 抓一个同步调用抛出的错误（没抛就是 null） */
function errorOf(run) {
  try {
    run()
    return null
  } catch (cause) {
    return cause
  }
}

/** 深拷贝（卡是纯 JSON；判据要能证明「转换没动输入」） */
function copy(value) {
  return JSON.parse(JSON.stringify(value))
}

/** 根元素 `2` 的初始值表 */
function tableOf(card) {
  return card.state.find((item) => item.code === '2').initial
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

/** `2.4` 这棵子树在 `state[]` 里的全部 code */
function subtreeCodesOf(card) {
  return card.state
    .filter((item) => item.code === '2.4' || item.code.startsWith('2.4.'))
    .map((item) => item.code)
}

/**
 * 有孩子的标量：`2.4 背包` 从 array 改成 text，自己那一格 `2.4.0` 有值，
 * 孩子（原字段）`2.4.1` / `2.4.2` 照旧是它的孩子 —— 是合法卡。
 */
function scalarWithChildrenCard({ nested = false } = {}) {
  const base = nested ? nestedCard() : holdCard()
  const values = nested
    ? {
        2.1: '旅人',
        2.2: 80,
        2.3: '正常',
        '2.4.0': '背包自身',
        '2.4.1': '短剑',
        '2.4.2.0': '',
        '2.4.2.1': '普通',
        '2.4.2.2': [{ id: 'id_1', '2.4.2.2.1': '锋锐', '2.4.2.2.2': 2 }],
      }
    : {
        2.1: '旅人',
        2.2: 80,
        2.3: '正常',
        '2.4.0': '背包自身',
        '2.4.1': '短剑',
        '2.4.2': 1,
      }
  const table = { ...tableOf(base) }
  delete table['2.4']
  Object.assign(table, values)
  return withTable(withElement(base, '2.4', { type: 'text' }), table)
}

describe('数组字段没有字段：换回标量（容器字段逐 item）', () => {
  it('text → array：schema 长出首字段 `.1`，每项里那一格变成一项；换回 text 后 own + 孩子都在', async () => {
    const { setElementType, cardIssues, initialTreeOf } = await loadState()
    const { validateCard } = await loadSchema()
    const card = cardWithRefs(holdCard(), { reads: ['2.4', '2.4.1'], writable: ['2.4', '2.4.2'] })
    const before = copy(card)

    const array = setElementType(card, '2.4.1', 'array')
    expect(array.state.find((item) => item.code === '2.4.1').type).toBe('array')
    expect(
      array.state.some((item) => item.code === '2.4.1.1'),
      '新首字段 2.4.1.1',
    ).toBe(true)
    expect(fieldValuesOf(array), '每项那一格 = 一条只有 .1 的 item').toEqual([
      [{ id: 'id_1', '2.4.1.1': '短剑' }],
      [{ id: 'id_1', '2.4.1.1': '斗篷' }],
      [{ id: 'id_1', '2.4.1.1': '银币' }],
    ])
    expect(cardIssues(array), '有首字段的数组字段是合法卡').toEqual([])

    const back = setElementType(array, '2.4.1', 'text')
    expect(back.state.find((item) => item.code === '2.4.1').type).toBe('text')
    expect(
      back.state.some((item) => item.code === '2.4.1.1'),
      '首字段留成孩子',
    ).toBe(true)
    expect(fieldValuesOf(back), 'own 恒空 + 孩子取第 1 项').toEqual([
      { '2.4.1.0': '', '2.4.1.1': '短剑' },
      { '2.4.1.0': '', '2.4.1.1': '斗篷' },
      { '2.4.1.0': '', '2.4.1.1': '银币' },
    ])
    expect(tableOf(back), '字段的值住在 item 里，不写回根表').not.toHaveProperty('2.4.1')
    expect(cardIssues(back)).toEqual([])
    expect(() => validateCard(back)).not.toThrow()
    expect(initialTreeOf(back)['2.4']).toEqual([
      { id: 'id_1', '2.4.1': { '2.4.1.0': '', '2.4.1.1': '短剑' }, '2.4.2': 1 },
      { id: 'id_2', '2.4.1': { '2.4.1.0': '', '2.4.1.1': '斗篷' }, '2.4.2': 1 },
      { id: 'id_3', '2.4.1': { '2.4.1.0': '', '2.4.1.1': '银币' }, '2.4.2': 3 },
    ])
    expect(back.chain, '引用逐字保留').toEqual(before.chain)
    expect(card, '入参卡一个字都不许改').toEqual(before)
  })

  it('text → array → integer：每个值 own 清成 0、孩子仍在', async () => {
    const { setElementType, cardIssues } = await loadState()
    const back = setElementType(setElementType(holdCard(), '2.4.1', 'array'), '2.4.1', 'integer')
    expect(back.state.find((item) => item.code === '2.4.1').type).toBe('integer')
    expect(fieldValuesOf(back)).toEqual([
      { '2.4.1.0': 0, '2.4.1.1': '短剑' },
      { '2.4.1.0': 0, '2.4.1.1': '斗篷' },
      { '2.4.1.0': 0, '2.4.1.1': '银币' },
    ])
    expect(cardIssues(back)).toEqual([])
  })

  it('text → array → enum：白名单保留、每个值 own 回到第一项', async () => {
    const { setElementType, cardIssues } = await loadState()
    const array = withElement(setElementType(holdCard(), '2.4.1', 'array'), '2.4.1', {
      values: ['甲', '乙'],
    })
    const back = setElementType(array, '2.4.1', 'enum')
    const field = back.state.find((item) => item.code === '2.4.1')
    expect(field.type).toBe('enum')
    expect(field.values).toEqual(['甲', '乙'])
    expect(fieldValuesOf(back)).toEqual([
      { '2.4.1.0': '甲', '2.4.1.1': '短剑' },
      { '2.4.1.0': '甲', '2.4.1.1': '斗篷' },
      { '2.4.1.0': '甲', '2.4.1.1': '银币' },
    ])
    expect(cardIssues(back)).toEqual([])
  })

  it('外层数组是空的时候：字段也能换回 text，值仍是 []', async () => {
    const { setElementType, cardIssues } = await loadState()
    const empty = withTable(holdCard(), { ...tableOf(holdCard()), 2.4: [] })
    const array = setElementType(empty, '2.4.1', 'array')
    expect(itemsOf(array)).toEqual([])
    const back = setElementType(array, '2.4.1', 'text')
    expect(back.state.find((item) => item.code === '2.4.1').type).toBe('text')
    expect(itemsOf(back)).toEqual([])
    expect(cardIssues(back)).toEqual([])
  })

  it('有字段的数组字段：换标量允许，每个外层实例取第一个内层 item', async () => {
    const { setElementType, cardIssues } = await loadState()
    const { validateCard } = await loadSchema()
    const card = nestedCard()
    const before = copy(card)
    expect(cardIssues(card), '夹具本身要先合法').toEqual([])

    const next = setElementType(card, '2.4.2.2', 'text')
    expect(card, '入参卡一个字都不许动').toEqual(before)
    expect(next.state.find((item) => item.code === '2.4.2.2').type).toBe('text')
    expect(itemsOf(next)[0]['2.4.2']['2.4.2.2'], '第一个内层 item 的字段值成为孩子值、own 默认').toEqual({
      '2.4.2.2.0': '',
      '2.4.2.2.1': '锋锐',
      '2.4.2.2.2': 2,
    })
    expect(cardIssues(next), '换完卡仍合法').toEqual([])
    expect(() => validateCard(next)).not.toThrow()
  })

  it('没有字段的数组字段：time 仍拒（时间不能做字段）', async () => {
    const { setElementType } = await loadState()
    const array = setElementType(holdCard(), '2.4.1', 'array')
    const before = copy(array)
    const error = errorOf(() => setElementType(array, '2.4.1', 'time'))
    expect(error, '2.4.1 → time 应当被拒').not.toBeNull()
    expect(error.code).toBe('E_VALIDATION')
    expect(error.message).toMatch(CJK)
    expect(array).toEqual(before)
  })
})

describe('有孩子的元素 → 数组：四标量矩阵（自身进 .1、孩子后移）', () => {
  it('有孩子的 text → array → text：一条 item、own 进 .1、孩子进 .2...；换回来值不丢', async () => {
    const { setElementType, cardIssues } = await loadState()
    const { validateCard } = await loadSchema()
    const card = cardWithRefs(scalarWithChildrenCard(), {
      reads: ['2.4', '2.4.1'],
      writable: ['2.4', '2.4.2'],
    })
    const before = copy(card)

    const array = setElementType(card, '2.4', 'array')
    const element = array.state.find((item) => item.code === '2.4')
    expect(element.type).toBe('array')
    expect(element.values, '旧类型的格子清掉').toBeUndefined()
    expect(subtreeCodesOf(array), '新首字段 .1 + 原孩子整体后移').toEqual(['2.4', '2.4.1', '2.4.2', '2.4.3'])
    expect(itemsOf(array), '自身值进 .1、孩子值进 .2/.3').toEqual([
      { id: 'id_1', '2.4.1': '背包自身', '2.4.2': '短剑', '2.4.3': 1 },
    ])
    expect(itemsOf(array)).toHaveLength(1)
    expect(tableOf(array), '自己的值搬进 item').not.toHaveProperty('2.4.0')
    expect(tableOf(array), '孩子值不再摊在根表里').not.toHaveProperty('2.4.2')
    const check = array.chain.find((node) => node.id === 'check')
    expect(check.reads, '读 2.4.1（原孩子）→ 2.4.2；旧 2.4.1 现在是新首字段，也留着').toEqual(
      expect.arrayContaining(['2.4', '2.4.2', '2.4.1']),
    )
    expect(check.writable, '写 2.4.2 → 2.4.3').toEqual(expect.arrayContaining(['2.4', '2.4.3']))
    expect(cardIssues(array)).toEqual([])
    expect(() => validateCard(array)).not.toThrow()
    expect(card, '入参卡一个字都不许改').toEqual(before)

    const back = setElementType(array, '2.4', 'text')
    expect(tableOf(back)).toMatchObject({
      '2.4.0': '',
      '2.4.1': '背包自身',
      '2.4.2': '短剑',
      '2.4.3': 1,
    })
    expect(tableOf(back)).not.toHaveProperty('2.4')
    expect(cardIssues(back)).toEqual([])
    expect(() => validateCard(back)).not.toThrow()
  })

  it('有孩子的 text（孩子里还有嵌套孩子 / array 字段）→ array：item 里同样是嵌套形状', async () => {
    const { setElementType, cardIssues } = await loadState()
    const { validateCard } = await loadSchema()
    const array = setElementType(scalarWithChildrenCard({ nested: true }), '2.4', 'array')
    // 转换新建的 item 与它里面嵌套数组的 item 都要带 id（各自从 id_1 起）
    expect(itemsOf(array)).toEqual([
      {
        id: 'id_1',
        '2.4.1': '背包自身',
        '2.4.2': '短剑',
        '2.4.3': {
          '2.4.3.0': '',
          '2.4.3.1': '普通',
          '2.4.3.2': [{ id: 'id_1', '2.4.3.2.1': '锋锐', '2.4.3.2.2': 2 }],
        },
      },
    ])
    expect(tableOf(array)).not.toHaveProperty('2.4.0')
    expect(cardIssues(array)).toEqual([])
    expect(() => validateCard(array)).not.toThrow()
  })

  it('孩子值都是默认值（空串 / 0）也算「有值」：照样一条 item', async () => {
    const { setElementType } = await loadState()
    const base = holdCard()
    const table = { ...tableOf(base), '2.4.0': '', '2.4.1': '', '2.4.2': 0 }
    const card = withTable(withElement(base, '2.4', { type: 'text' }), table)
    expect(itemsOf(setElementType(card, '2.4', 'array'))).toEqual([
      { id: 'id_1', '2.4.1': '', '2.4.2': '', '2.4.3': 0 },
    ])
  })

  it('根元素（有孩子的标量）→ array：根自己的 initial 表整张换成一条 item、卡合法', async () => {
    const { setElementType, cardIssues } = await loadState()
    const { validateCard } = await loadSchema()
    const base = holdCard()
    const card = {
      ...base,
      state: base.state.map((item) =>
        item.code === '1' ? { ...item, type: 'text', initial: { '1.0': '世界自身', 1.1: 'A1' } } : item,
      ),
    }
    expect(cardIssues(card), '夹具本身要先合法').toEqual([])
    const array = setElementType(card, '1', 'array')
    const root = array.state.find((item) => item.code === '1')
    expect(root.type).toBe('array')
    expect(root.initial, '自身值进 .1、孩子后移成 .2').toEqual({
      1: [{ id: 'id_1', 1.1: '世界自身', 1.2: 'A1' }],
    })
    expect(Object.keys(root.initial)).not.toContain('1.0')
    expect(cardIssues(array)).toEqual([])
    expect(() => validateCard(array)).not.toThrow()
  })

  it('没孩子的 text → array：一条只有 `.1` 的 item（不是 []）', async () => {
    const { setElementType, cardIssues } = await loadState()
    const array = setElementType(holdCard(), '2.1', 'array')
    expect(tableOf(array)['2.1'], '自己的值进首字段 .1').toEqual([{ id: 'id_1', '2.1.1': '旅人' }])
    expect(array.state.find((item) => item.code === '2.1').type).toBe('array')
    expect(cardIssues(array), '换算出来的数组有 1 个字段，合法').toEqual([])
  })
})

describe('array → 标量：自己 + 孩子的搬运（C4）', () => {
  it('没有孩子的数组 → text：own 写 `<code>.0`，首字段留成孩子', async () => {
    const { setElementType, cardIssues } = await loadState()
    const card = holdCard()
    const array = setElementType(card, '1.1', 'array')
    const back = setElementType(array, '1.1', 'text')
    expect(back.state.find((item) => item.code === '1.1').type).toBe('text')
    expect(back.state.find((item) => item.code === '1').initial['1.1.0']).toBe('')
    expect(back.state.find((item) => item.code === '1').initial['1.1.1']).toBe('A1')
    expect(back.state.find((item) => item.code === '1').initial).not.toHaveProperty('1.1')
    expect(cardIssues(back)).toEqual([])
  })

  it('有孩子的数组 → text：自己写 `<code>.0` 默认值、第 1 项铺进孩子、其余丢弃', async () => {
    const { setElementType, cardIssues } = await loadState()
    const back = setElementType(holdCard(), '2.4', 'text')
    const table = tableOf(back)
    expect(table).toMatchObject({ '2.4.0': '', '2.4.1': '短剑', '2.4.2': 1 })
    expect(table).not.toHaveProperty('2.4')
    expect(JSON.stringify(table), '第 2 / 3 项丢弃').not.toContain('斗篷')
    expect(JSON.stringify(table)).not.toContain('银币')
    expect(cardIssues(back)).toEqual([])
  })

  it('第 1 项里有「自己 + 孩子」的标量字段：铺成 `<field>.0` + 孩子路径，不留中间键', async () => {
    const { setElementType, cardIssues } = await loadState()
    const { validateCard } = await loadSchema()
    const base = holdCard()
    const card = withTable(
      {
        ...base,
        state: [
          ...base.state.map((item) => (item.code === '2.4.2' ? { ...item, type: 'text' } : item)),
          { code: '2.4.2.1', name: '备注', note: '', type: 'text' },
        ],
      },
      {
        ...tableOf(base),
        2.4: [
          { id: 'id_1', '2.4.1': '短剑', '2.4.2': { '2.4.2.0': '锋利', '2.4.2.1': '旧剑' } },
          { id: 'id_2', '2.4.1': '斗篷', '2.4.2': { '2.4.2.0': '普通', '2.4.2.1': '布' } },
        ],
      },
    )
    expect(cardIssues(card), '夹具本身要先合法').toEqual([])

    const back = setElementType(card, '2.4', 'text')
    expect(tableOf(back)).toMatchObject({
      '2.4.0': '',
      '2.4.1': '短剑',
      '2.4.2.0': '锋利',
      '2.4.2.1': '旧剑',
    })
    expect(tableOf(back)).not.toHaveProperty('2.4.2')
    expect(tableOf(back)).not.toHaveProperty('2.4')
    expect(cardIssues(back)).toEqual([])
    expect(() => validateCard(back)).not.toThrow()
  })
})
