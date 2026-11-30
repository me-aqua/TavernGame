/**
 * 阶段 5 · 字典转换（第二批）· **引用重挂 / 清空 + 警告**（最终拍板版 · 规则 8）。
 *
 * 规则 8：字段 code 移位时，读 / 写权限、引用字段、引用过滤字段**原子重挂**；
 * 指向被丢记录 / 源不再是容器的引用**清成空指针**并出警告 —— **不许因此拒绝整次转换**。
 */
import { describe, expect, it } from 'vitest'
import { matrixCard, watchedCard } from './support/conv-fixtures.js'
import { loadModule } from './support/load.js'

const loadState = () => loadModule('core/statetree.ts', () => import('../src/core/statetree.ts'))

const CJK = /[\u4e00-\u9fff]/

function elementOf(card, code) {
  return card.state.find((item) => item.code === code)
}

function tableOf(card, code) {
  return elementOf(card, code).initial
}

function chainOf(card, id) {
  return card.chain.find((node) => node.id === id)
}

describe('四标量型 → 数组 / 字典：权限 code 跟着孩子移位（规则 8）', () => {
  it('文本 → 数组：读 / 写权限里的 2.1 → 2.2（孩子后移一位）', async () => {
    const { setElementType, cardIssues } = await loadState()
    const next = setElementType(matrixCard('text'), '2', 'array')
    const check = chainOf(next, 'check')

    expect(check.reads.includes('2.2'), '读 2.1→2.2').toBe(true)
    expect(check.reads.includes('2.1'), '2.1 现在是新首字段（自身值那一列）').toBe(true)
    expect(check.writable.includes('2.2')).toBe(true)
    expect(cardIssues(next)).toEqual([])
  })

  it('字典 → 文本：读 / 写权限里的 2.0 → 2.1、2.1 → 2.2', async () => {
    const { setElementType, cardIssues } = await loadState()
    const card = matrixCard('dictionary')
    const next = setElementType(
      {
        ...card,
        chain: card.chain.map((n) =>
          n.id === 'check' ? { ...n, reads: ['1', '2', '2.0', '2.1'], writable: ['1', '2', '2.0'] } : n,
        ),
      },
      '2',
      'text',
    )
    const check = chainOf(next, 'check')

    expect(check.reads.includes('2.1') && check.reads.includes('2.2'), '2.0→2.1、2.1→2.2').toBe(true)
    expect(check.reads.includes('2.0'), '旧的 2.0 不许留下').toBe(false)
    expect(check.writable.includes('2.1'), '写 2.0→2.1').toBe(true)
    expect(cardIssues(next)).toEqual([])
  })
})

describe('指向被丢记录的引用：清成空指针 + 警告（规则 8）', () => {
  it('数组 → 文本：指着第 2 项的引用清空（不再解析），转换本身成功', async () => {
    const { setElementType } = await loadState()
    const card = watchedCard('array')
    const next = setElementType(card, '2', 'text')

    expect(elementOf(next, '2').type, '转换必须成功').toBe('text')
    expect(tableOf(next, '4')['4'], '引用值清成空指针').toBe('')
    expect(tableOf(next, '2')['2.1'], '第一条的值仍在').toBe('甲')
  })

  it('字典 → 文本：指着第 2 条的引用清空（键序第一条以外被丢），转换本身成功', async () => {
    const { setElementType } = await loadState()
    const next = setElementType(watchedCard('dictionary'), '2', 'text')

    expect(elementOf(next, '2').type).toBe('text')
    expect(tableOf(next, '4')['4'], '引用值清成空指针').toBe('')
    expect(tableOf(next, '2')['2.1'], '键序第一条的键仍在').toBe('乙')
  })

  it('清空的引用要点名在警告里（不是静默），且都不抛错', async () => {
    const { conversionWarningsOf, setElementType } = await loadState()
    for (const kind of ['array', 'dictionary']) {
      const warnings = conversionWarningsOf(watchedCard(kind), '2', 'text')
      expect(Array.isArray(warnings), '警告是一份清单').toBe(true)
      expect(warnings.join(' '), '要点名被清空的引用 4').toContain('4')
      expect(warnings.join(' ')).toMatch(CJK)
      expect(() => setElementType(watchedCard(kind), '2', 'text'), '不许拒绝').not.toThrow()
    }
  })

  it('数组 ↔ 字典：源仍是容器、id 保留 ⇒ 引用不清空、不出「清空」警告', async () => {
    const { setElementType, conversionWarningsOf, initialTreeOf, refValueIssues } = await loadState()
    const card = watchedCard('array')
    const next = setElementType(card, '2', 'dictionary')
    const ref = elementOf(next, '4')
    const tree = initialTreeOf(next)

    expect(ref.refFields, '数组 → 字典不搬字段 code，引用字段原样').toEqual(['2.1'])
    expect(refValueIssues(next.state, ref, tree['4'], tree), '引用仍解析同一条').toEqual([])
    expect(conversionWarningsOf(card, '2', 'dictionary').join(' '), '不该报清空').not.toMatch(/清空/)
  })

  it('字典 → 数组：引用字段 / 过滤字段整体重挂（reads / writable / refFields / refFilter）', async () => {
    const { setElementType, conversionWarningsOf } = await loadState()
    const card = matrixCard('dictionary')
    const ref = {
      code: '4',
      name: '看客',
      note: '',
      type: 'ref',
      refSource: '2',
      refFields: ['2.1'],
      refFilter: { field: '2.1', value: '一' },
      initial: { 4: 'id_1' },
    }
    const withRef = {
      ...card,
      state: [...card.state, ref],
      chain: card.chain.map((n) =>
        n.id === 'check' ? { ...n, reads: ['1', '2', '2.0', '2.1', '4'], writable: ['1', '2', '2.0'] } : n,
      ),
    }
    const next = setElementType(withRef, '2', 'array')
    const check = chainOf(next, 'check')
    const moved = elementOf(next, '4')

    expect(moved.refFields, '模板字段 2.1 → 2.2').toEqual(['2.2'])
    expect(moved.refFilter, '过滤字段 2.1 → 2.2').toEqual({ field: '2.2', value: '一' })
    expect(check.reads.includes('2.1') && check.reads.includes('2.2'), '读 2.0→2.1、2.1→2.2').toBe(true)
    expect(check.writable.includes('2.1'), '写 2.0→2.1').toBe(true)
    expect(conversionWarningsOf(withRef, '2', 'array').join(' ')).not.toMatch(/清空/)
  })
})
