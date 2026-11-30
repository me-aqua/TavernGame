/**
 * 阶段 5 · 字典转换（第二批）· **容器子树里的字段**（组长最终补充规则）。
 *
 * 口径：
 *   · 数组字段（`2.1`）/ 字典模板字段（`2.1`）也是可换类型的行：**改一次 schema，逐 item / 逐 entry 转换值**；
 *   · 值按 6 型矩阵走（四标量互转清自身值、四标量 ↔ 数组 / 字典、数组 ↔ 字典）；
 *   · 0 item / 0 entry ⇒ 只改 schema；
 *   · 字段 code 移位（字段自己有孩子时）⇒ item 值里的键与读 / 写权限一起搬；
 *   · 键元素 `<D>.0` 是键 schema：合法类型仍只有 text / integer / enum（→ 数组 / 字典 / 引用 拒绝）；
 *   · 不丢 item / entry；不合法值走空值 / 自动键 + 警告，不拒绝整次转换。
 */
import { describe, expect, it } from 'vitest'
import { fieldArrayCard, fieldArrayWithChildrenCard, fieldDictCard } from './support/conv-fixtures.js'
import { loadModule } from './support/load.js'

const loadState = () => loadModule('core/statetree.ts', () => import('../src/core/statetree.ts'))

const CJK = /[\u4e00-\u9fff]/

function errorOf(run) {
  try {
    run()
    return null
  } catch (cause) {
    return cause
  }
}

function elementOf(card, code) {
  return card.state.find((item) => item.code === code)
}

function tableOf(card, code) {
  return elementOf(card, code).initial
}

function chainOf(card, id) {
  return card.chain.find((node) => node.id === id)
}

function childrenOf(load, card, code) {
  return load.childrenOf(card.state, code).map((child) => child.code)
}

describe('数组字段：逐 item 转换（规则：容器字段）', () => {
  it('数组字段 文本 → 字典：每个 item 的那一格变成一条只有键的 entry，item 数不变', async () => {
    const load = await loadState()
    const next = load.setElementType(fieldArrayCard(), '2.1', 'dictionary')

    expect(elementOf(next, '2.1').type, 'schema 换成字典').toBe('dictionary')
    expect(childrenOf(load, next, '2.1'), '键元素 2.1.0').toEqual(['2.1.0'])
    expect(elementOf(next, '2.1.0')).toMatchObject({ type: 'text', name: '名' })
    const items = tableOf(next, '2')['2']
    expect(items, '两个 item 都在').toHaveLength(2)
    expect(items[0], '第一条 item 的那一格 = 一条只有键的 entry').toEqual({
      id: 'id_1',
      2.1: [{ id: 'id_1', '2.1.0': '甲' }],
      2.2: '一',
    })
    expect(items[1]['2.1']).toEqual([{ id: 'id_1', '2.1.0': '乙' }])
    expect(load.cardIssues(next)).toEqual([])
  })

  it('数组字段 文本 → 字典：0 item 时只改 schema', async () => {
    const load = await loadState()
    const next = load.setElementType(fieldArrayCard([]), '2.1', 'dictionary')

    expect(elementOf(next, '2.1').type).toBe('dictionary')
    expect(childrenOf(load, next, '2.1')).toEqual(['2.1.0'])
    expect(tableOf(next, '2')['2']).toEqual([])
    expect(load.cardIssues(next)).toEqual([])
  })

  it('数组字段 文本 → 整数：每个 item 的值清空为 0，其他字段不动', async () => {
    const load = await loadState()
    const next = load.setElementType(fieldArrayCard(), '2.1', 'integer')

    expect(elementOf(next, '2.1').type).toBe('integer')
    const items = tableOf(next, '2')['2']
    expect(
      items.map((item) => item['2.1']),
      '两格都清成 0（不强制转换）',
    ).toEqual([0, 0])
    expect(
      items.map((item) => item['2.2']),
      '别的字段值与顺序不变',
    ).toEqual(['一', '二'])
    expect(load.cardIssues(next)).toEqual([])
  })

  it('有孩子的字段 → 数组：字段孩子 code 后移一位，item 值与权限码一起搬', async () => {
    const load = await loadState()
    const next = load.setElementType(fieldArrayWithChildrenCard(), '2.1', 'array')
    const check = chainOf(next, 'check')

    expect(elementOf(next, '2.1').type).toBe('array')
    expect(childrenOf(load, next, '2.1'), '新首字段 2.1.1 + 原孩子后移成 2.1.2').toEqual(['2.1.1', '2.1.2'])
    expect(elementOf(next, '2.1.1'), '首字段承接字段自己的声明').toMatchObject({
      type: 'text',
      name: '名',
    })
    expect(elementOf(next, '2.1.2'), '原孩子后移一位').toMatchObject({ type: 'text', name: '细' })
    const items = tableOf(next, '2')['2']
    expect(items[0]['2.1'], '每个 item 的字段值变成一项').toEqual([
      { id: 'id_1', '2.1.1': '甲', '2.1.2': '细一' },
    ])
    expect(check.reads.includes('2.1.2'), '读 2.1.1 → 2.1.2').toBe(true)
    expect(check.reads.includes('2.1.1'), '2.1.1 现在是新首字段（仍合法）').toBe(true)
    expect(check.writable.includes('2.1.2')).toBe(true)
    expect(load.cardIssues(next)).toEqual([])
  })

  it('数组字段值不合法（空 / 超长）⇒ 自动键 + 不丢 item', async () => {
    const load = await loadState()
    const card = fieldArrayCard([
      { id: 'id_1', 2.1: '', 2.2: '一' },
      { id: 'id_2', 2.1: '乙', 2.2: '二' },
    ])
    const next = load.setElementType(card, '2.1', 'dictionary')
    const items = tableOf(next, '2')['2']

    expect(items).toHaveLength(2)
    expect(items[0]['2.1'][0]['2.1.0'], '空键自动生成').toMatch(/^条目\d+$/)
    expect(items[1]['2.1'][0]['2.1.0']).toBe('乙')
    expect(load.cardIssues(next)).toEqual([])
  })
})

describe('字典模板字段：逐 entry 转换（规则：容器字段）', () => {
  it('字典模板字段 文本 → 数组：每条 entry 的那一格变成一项，entry 数不变', async () => {
    const load = await loadState()
    const next = load.setElementType(fieldDictCard(), '2.1', 'array')

    expect(elementOf(next, '2.1').type, 'schema 换成数组').toBe('array')
    expect(childrenOf(load, next, '2.1'), '新首字段 2.1.1').toEqual(['2.1.1'])
    expect(elementOf(next, '2.1.1')).toMatchObject({ type: 'text', name: '说明' })
    const entries = tableOf(next, '2')['2']
    expect(entries, '两条 entry 都在').toHaveLength(2)
    expect(entries[0], '每条 entry 的那一格 = 一项').toEqual({
      id: 'id_1',
      '2.0': '甲',
      2.1: [{ id: 'id_1', '2.1.1': '一' }],
      2.2: 'A',
    })
    expect(entries[1]['2.1']).toEqual([{ id: 'id_1', '2.1.1': '二' }])
    expect(load.cardIssues(next)).toEqual([])
  })

  it('字典模板字段 文本 → 数组：0 条时只改 schema', async () => {
    const load = await loadState()
    const next = load.setElementType(fieldDictCard([]), '2.1', 'array')

    expect(elementOf(next, '2.1').type).toBe('array')
    expect(childrenOf(load, next, '2.1')).toEqual(['2.1.1'])
    expect(tableOf(next, '2')['2']).toEqual([])
    expect(load.cardIssues(next)).toEqual([])
  })

  it('字典模板字段 文本 → 引用：每个值清成空指针（草稿态），entry 一个不少', async () => {
    const load = await loadState()
    const next = load.setElementType(fieldDictCard(), '2.1', 'ref')
    const entries = tableOf(next, '2')['2']

    expect(elementOf(next, '2.1').type).toBe('ref')
    expect(elementOf(next, '2.1')).not.toHaveProperty('refSource')
    expect(entries).toHaveLength(2)
    expect(
      entries.map((entry) => entry['2.1']),
      '空指针',
    ).toEqual(['', ''])
    expect(load.cardIssues(next).length, '缺源是草稿态').toBeGreaterThan(0)
  })
})

describe('字典键元素：键 schema 约束（只有 text / integer / enum）', () => {
  it('键元素 → 数组 / 字典 / 引用：拒绝且一个字节不写；→ 整数成功（键值按矩阵清空）', async () => {
    const load = await loadState()
    for (const to of ['array', 'dictionary', 'ref']) {
      const card = fieldDictCard()
      const before = JSON.stringify(card)
      const error = errorOf(() => load.setElementType(card, '2.0', to))
      expect(error, `键元素 → ${to} 应当被拒`).not.toBeNull()
      expect(error.code).toBe('E_VALIDATION')
      expect(error.message).toMatch(CJK)
      expect(JSON.stringify(card), `键元素 → ${to} 零写入`).toBe(before)
    }

    const next = load.setElementType(fieldDictCard(), '2.0', 'integer')
    expect(elementOf(next, '2.0').type).toBe('integer')
    const keys = tableOf(next, '2')['2'].map((entry) => entry['2.0'])
    expect(keys, 'text→integer：两条都清成 0，重复的那条自动生成整数键').toEqual([0, 1])
    expect(load.cardIssues(next)).toEqual([])
  })

  it('键元素换类型的探针是纯函数：conversionWarningsOf 不改草稿，setElementType 也不改入参', async () => {
    const load = await loadState()
    const card = fieldDictCard()
    const before = JSON.stringify(card)

    // 编辑器先拿这句算确认框文案（用户还可能点「取消」）⇒ 它必须只读：C8 / DC14
    const warnings = load.conversionWarningsOf(card, '2.0', 'integer')
    expect(Array.isArray(warnings), '探针返回的是警告清单').toBe(true)
    expect(JSON.stringify(card), '探针只读：算完警告之后草稿必须逐字不变').toBe(before)

    const next = load.setElementType(card, '2.0', 'integer')
    expect(JSON.stringify(card), '成功转换不改入参（键元素这条路也一样）').toBe(before)
    expect(next, '成功的转换返回新卡').not.toBe(card)
    expect(elementOf(next, '2.0').type).toBe('integer')
    expect(
      tableOf(next, '2')['2'].map((entry) => entry['2.0']),
      '键值按矩阵清空并整列去重',
    ).toEqual([0, 1])
    expect(load.cardIssues(next), '转换出来的卡仍然合法').toEqual([])
  })
})

describe('容器字段：原子性（不拒绝 / 不改入参）', () => {
  it('成功转换不改入参；同一输入两次结果相同', async () => {
    const load = await loadState()
    const cases = [
      [fieldArrayCard(), '2.1', 'dictionary', '数组字段 → 字典'],
      [fieldArrayCard(), '2.1', 'integer', '数组字段 → 整数'],
      [fieldDictCard(), '2.1', 'array', '字典模板字段 → 数组'],
      [fieldDictCard(), '2.1', 'ref', '字典模板字段 → 引用'],
      [fieldArrayWithChildrenCard(), '2.1', 'array', '有孩子的字段 → 数组'],
    ]
    for (const [card, code, to, note] of cases) {
      const before = JSON.stringify(card)
      const first = load.setElementType(card, code, to)
      const second = load.setElementType(card, code, to)
      expect(JSON.stringify(card), `${note} 入参一个字都不许改`).toBe(before)
      expect(second, `${note} 纯函数：两次结果相同`).toEqual(first)
    }
  })

  it('容器字段转换从不因为值拒绝：空 / 超长 / 与类型不符都成功', async () => {
    const load = await loadState()
    const card = fieldArrayCard([
      { id: 'id_1', 2.1: '键'.repeat(65), 2.2: '一' },
      { id: 'id_2', 2.1: '', 2.2: '二' },
    ])
    expect(
      errorOf(() => load.setElementType(card, '2.1', 'dictionary')),
      '不许抛错',
    ).toBeNull()
  })
})
