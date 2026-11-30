/**
 * 阶段 5 · 字典转换（第二批）· **四个标量型 ↔ 数组 / 字典 明细**（最终拍板版 · 规则 1 / 2 / 6 / 7）。
 *
 * 口径：
 *   · 文本 / 整数 / 下拉 / 引用 互转：只清空自身值（目标空值），孩子与孩子值保留，不强制转换；
 *   · 它们 → 数组 / 字典：自身值进首字段 `.1` / 键 `.0`，孩子整体后移；没有孩子 ⇒ 一项 / 一条只有键；
 *   · 数组 / 字典 → 它们：目标自身值**恒空**，键（首字段）→ `.1`，其余 → `.2...`；只留第一条（键序 / 数组序）；
 *   · 引用目标：空指针、没有源（source pending），卡是草稿态（保存前要选源）。
 */
import { describe, expect, it } from 'vitest'
import { LABELS, SCALARS, leafCard, matrixCard, ownValueOf, withOwn } from './support/conv-fixtures.js'
import { loadModule } from './support/load.js'

const loadState = () => loadModule('core/statetree.ts', () => import('../src/core/statetree.ts'))

const CJK = /[\u4e00-\u9fff]/

function elementOf(card, code) {
  return card.state.find((item) => item.code === code)
}

function tableOf(card, code) {
  return elementOf(card, code).initial
}

function childrenOf(load, card, code) {
  return load.childrenOf(card.state, code).map((child) => child.code)
}

describe('四个标量型互转（规则 1）', () => {
  it('文本 → 整数 / 下拉 / 引用：自身值清空为目标空值，孩子值一个不丢', async () => {
    const load = await loadState()
    for (const to of ['integer', 'enum', 'ref']) {
      const next = load.setElementType(matrixCard('text'), '2', to)
      expect(elementOf(next, '2').type).toBe(to)
      expect(tableOf(next, '2')['2.0'], `${LABELS[to]} 的空值`).toBe(to === 'integer' ? 0 : '')
      expect(tableOf(next, '2')['2.1'], '孩子值必须保留').toBe('注')
      if (to === 'ref') {
        expect(elementOf(next, '2'), '引用目标没有源').not.toHaveProperty('refSource')
        expect(load.cardIssues(next).length, '缺源是草稿态').toBeGreaterThan(0)
      }
    }
  })

  it('整数 / 下拉 → 文本：自身值清空为空串，孩子值保留', async () => {
    const load = await loadState()
    for (const from of ['integer', 'enum']) {
      const next = load.setElementType(matrixCard(from), '2', 'text')
      expect(tableOf(next, '2')['2.0']).toBe('')
      expect(tableOf(next, '2')['2.1']).toBe('注')
    }
  })

  it('引用 → 文本 / 整数：引用配置丢掉、自身值清空，孩子值保留（不搬 id）', async () => {
    const load = await loadState()
    for (const to of ['text', 'integer']) {
      const next = load.setElementType(matrixCard('ref'), '2', to)
      const element = elementOf(next, '2')
      expect(element.type).toBe(to)
      for (const key of ['refSource', 'refFields', 'refFilter']) {
        expect(element, `引用配置 ${key} 应当移除`).not.toHaveProperty(key)
      }
      expect(tableOf(next, '2')['2.0']).toBe(to === 'integer' ? 0 : '')
      expect(tableOf(next, '2')['2.1'], '孩子值必须保留').toBe('注')
      expect(JSON.stringify(tableOf(next, '2')), '不许把 id 搬成值').not.toContain('id_1')
    }
  })

  it('引用 → 引用 = 恒等（source / 值都不动）', async () => {
    const load = await loadState()
    const card = matrixCard('ref')
    expect(load.setElementType(card, '2', 'ref')).toEqual(card)
  })

  it('文本 → 引用：空指针 + 没有源 + 孩子保留，转换本身成功（卡是草稿态）', async () => {
    const load = await loadState()
    const next = load.setElementType(matrixCard('text'), '2', 'ref')
    expect(elementOf(next, '2').type).toBe('ref')
    expect(elementOf(next, '2')).not.toHaveProperty('refSource')
    expect(tableOf(next, '2')).toEqual({ '2.0': '', 2.1: '注' })
    expect(load.cardIssues(next).length).toBeGreaterThan(0)
  })
})

describe('四个标量型 → 数组 / 字典（规则 2）', () => {
  it('四个标量型 → 数组：自身值进首字段 `.1`，孩子整体后移，一项', async () => {
    const load = await loadState()
    for (const from of SCALARS) {
      const next = load.setElementType(matrixCard(from), '2', 'array')
      expect(childrenOf(load, next, '2'), '新首字段 + 原孩子').toEqual(['2.1', '2.2'])
      expect(elementOf(next, '2.1'), '首字段承接源的声明').toMatchObject({ name: '靶', type: from })
      if (from === 'ref') {
        expect(elementOf(next, '2.1'), '引用首字段承接源').toMatchObject({
          refSource: '3',
          refFields: ['3.1'],
        })
      }
      expect(elementOf(next, '2.2'), '孩子后移一位').toMatchObject({ name: '备注', type: 'text' })
      expect(tableOf(next, '2')['2']).toEqual([{ id: 'id_1', 2.1: ownValueOf(from), 2.2: '注' }])
      expect(load.cardIssues(next), '数组目标必须干净').toEqual([])
    }
  })

  it('四个标量型 → 字典：自身值进键 `.0`，孩子成模板，一条 entry', async () => {
    const load = await loadState()
    for (const from of SCALARS) {
      const next = load.setElementType(matrixCard(from), '2', 'dictionary')
      const keyType = from === 'ref' ? 'text' : from
      expect(childrenOf(load, next, '2'), '键元素 + 原孩子').toEqual(['2.0', '2.1'])
      expect(elementOf(next, '2.0'), '键元素承接源的声明').toMatchObject({ name: '靶', type: keyType })
      expect(elementOf(next, '2.1'), '孩子留成模板字段').toMatchObject({ name: '备注', type: 'text' })
      expect(tableOf(next, '2')['2'], '一条 entry（不是 0 条）').toEqual([
        { id: 'id_1', '2.0': ownValueOf(from), 2.1: '注' },
      ])
      expect(load.cardIssues(next), '字典目标必须干净').toEqual([])
    }
  })

  it('没有孩子的文本 → 数组 / 字典：一项只有 `.1` / 一条只有键的 entry（不是 0 条）', async () => {
    const load = await loadState()
    const array = load.setElementType(leafCard('text'), '2', 'array')
    expect(tableOf(array, '2')['2'], '一项只有首字段').toEqual([{ id: 'id_1', 2.1: '甲' }])

    const dict = load.setElementType(leafCard('text'), '2', 'dictionary')
    expect(tableOf(dict, '2')['2'], '一条只有键（不是 0 条）').toEqual([{ id: 'id_1', '2.0': '甲' }])
  })

  it('自身值不合法（空 / 超长）⇒ 自动生成键，一条 entry，转换成功', async () => {
    const load = await loadState()
    const empty = load.setElementType(withOwn(matrixCard('text'), ''), '2', 'dictionary')
    expect(tableOf(empty, '2')['2']).toHaveLength(1)
    expect(tableOf(empty, '2')['2'][0]['2.0']).toMatch(/^条目\d+$/)
    expect(load.cardIssues(empty)).toEqual([])

    const long = load.setElementType(withOwn(matrixCard('text'), '键'.repeat(65)), '2', 'dictionary')
    expect(tableOf(long, '2')['2'][0]['2.0'], '超长键自动生成').toMatch(/^条目\d+$/)
    expect(load.cardIssues(long)).toEqual([])
  })
})

describe('数组 / 字典 → 四个标量型（规则 4 / 6 / 7）', () => {
  it('数组 → 文本 / 整数：自身值恒空，字段留成孩子 `.1/.2`，只留第 1 项', async () => {
    const load = await loadState()
    for (const to of ['text', 'integer']) {
      const next = load.setElementType(matrixCard('array'), '2', to)
      expect(childrenOf(load, next, '2'), '数组字段原 code 留成孩子').toEqual(['2.1', '2.2'])
      expect(elementOf(next, '2.1')).toMatchObject({ name: '名', type: 'text' })
      expect(elementOf(next, '2.2')).toMatchObject({ name: '数', type: 'integer' })
      expect(tableOf(next, '2'), '自身值恒空；孩子值取第 1 项').toEqual({
        '2.0': to === 'integer' ? 0 : '',
        2.1: '甲',
        2.2: 1,
      })
      expect(load.cardIssues(next)).toEqual([])
    }
  })

  it('字典 → 文本 / 整数：自身值恒空，键 → `.1`、模板 → `.2...`，只留键序第 1 条', async () => {
    const load = await loadState()
    for (const to of ['text', 'integer']) {
      const next = load.setElementType(matrixCard('dictionary'), '2', to)
      expect(childrenOf(load, next, '2'), '键元素成 .1、模板成 .2').toEqual(['2.1', '2.2'])
      expect(elementOf(next, '2.1')).toMatchObject({ name: '键名', type: 'text' })
      expect(elementOf(next, '2.2')).toMatchObject({ name: '说明', type: 'text' })
      expect(tableOf(next, '2'), '自身值恒空（不是键值）；键序第 1 条是 乙').toEqual({
        '2.0': to === 'integer' ? 0 : '',
        2.1: '乙',
        2.2: '二',
      })
      expect(load.cardIssues(next)).toEqual([])
    }
  })

  it('字典 → 引用：空指针、没有源、孩子来自第 1 条，转换成功（草稿态）', async () => {
    const load = await loadState()
    const next = load.setElementType(matrixCard('dictionary'), '2', 'ref')
    expect(elementOf(next, '2').type).toBe('ref')
    expect(elementOf(next, '2')).not.toHaveProperty('refSource')
    expect(tableOf(next, '2')).toEqual({ '2.0': '', 2.1: '乙', 2.2: '二' })
    expect(load.cardIssues(next).length).toBeGreaterThan(0)
  })

  it('数组 → 引用：空指针、没有源、孩子来自第 1 项，转换成功（草稿态）', async () => {
    const load = await loadState()
    const next = load.setElementType(matrixCard('array'), '2', 'ref')
    expect(elementOf(next, '2')).not.toHaveProperty('refSource')
    expect(tableOf(next, '2')).toEqual({ '2.0': '', 2.1: '甲', 2.2: 1 })
    expect(load.cardIssues(next).length).toBeGreaterThan(0)
  })
})

describe('警告（规则 4 / 6）', () => {
  it('多记录 → 标量：警告说清只留第一条；单记录 / 四标量互转的文案是中文', async () => {
    const { conversionWarningsOf } = await loadState()
    const drop = conversionWarningsOf(matrixCard('dictionary'), '2', 'text')
    expect(drop.join(' '), '多条 → 标量必须警告丢记录').toMatch(/第一条|丢|保留/)
    expect(drop.join(' ')).toMatch(CJK)

    const pair = conversionWarningsOf(matrixCard('text'), '2', 'integer')
    expect(pair.join(' '), '自身值清空要有一句中文').toMatch(CJK)
  })

  it('四标量型 → 数组 / 字典（一条）没有丢记录警告；无孩子 → 字典也没有', async () => {
    const { conversionWarningsOf } = await loadState()
    const array = conversionWarningsOf(matrixCard('text'), '2', 'array')
    expect(array.join(' '), '一条无损转换不该报丢记录').not.toMatch(/丢|丢弃/)
    const dict = conversionWarningsOf(matrixCard('text'), '2', 'dictionary')
    expect(dict.join(' ')).not.toMatch(/丢|丢弃/)
    const leaf = conversionWarningsOf(leafCard('text'), '2', 'dictionary')
    expect(leaf.join(' ')).not.toMatch(/丢|丢弃/)
  })
})
