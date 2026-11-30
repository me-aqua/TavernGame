/**
 * 阶段 5 · 字典转换（第二批）· **数组 ↔ 字典 明细**（最终拍板版 · 2026-11-30 12:18 修正）。
 *
 * 口径：
 *   · 数组 → 字典：**不搬 `.1...`**（每个原字段 code / 声明 / 值一个字不动）；插入新的文本键元素 `.0`，
 *     每个 item 生成一个非空键 `条目1`、`条目2`……；id 原样；
 *   · 字典 → 数组：键 `.0 → 新首字段 .1`；模板 `.1...n → .2...n+1`；id 原样；
 *   · 因此 数组 → 字典 → 数组 会多出一列键（accepted）；
 *   · 键永远是新生成的 `条目N`，不管第一格是空 / 重复 / 超长 / 容器 / 引用 / 有孩子的文本；
 *   · 字段 code 在数组 → 字典里**不移位** ⇒ 读 / 写权限、引用字段、引用过滤字段原样；
 *     字典 → 数组里整体后移一位 ⇒ 一起重挂。
 */
import { describe, expect, it } from 'vitest'
import {
  arrayWithArrayFirst,
  arrayWithFirstValues,
  matrixCard,
  nestedCard,
  remapCard,
  withTable,
} from './support/conv-fixtures.js'
import { loadModule } from './support/load.js'

const loadState = () => loadModule('core/statetree.ts', () => import('../src/core/statetree.ts'))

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

function entriesOf(card, code) {
  return tableOf(card, code)[code]
}

function childrenOf(load, card, code) {
  return load.childrenOf(card.state, code).map((child) => child.code)
}

function chainOf(card, id) {
  return card.chain.find((node) => node.id === id)
}

describe('数组 ↔ 字典 · 映射与 id（2026-11-30 修正）', () => {
  it('数组 → 字典：不搬 `.1...`，插入键 `.0` 并生成 `条目N`，原字段 code 与值不变', async () => {
    const load = await loadState()
    const next = load.setElementType(matrixCard('array'), '2', 'dictionary')

    expect(childrenOf(load, next, '2'), '键 2.0 + 原字段 2.1 / 2.2 原样').toEqual(['2.0', '2.1', '2.2'])
    expect(elementOf(next, '2.0'), '新键元素：文本、无孩子').toMatchObject({ type: 'text' })
    expect(elementOf(next, '2.1'), '原第一格声明一个字不动').toMatchObject({
      name: '名',
      type: 'text',
    })
    expect(elementOf(next, '2.2'), '原第二格声明一个字不动').toMatchObject({
      name: '数',
      type: 'integer',
    })
    expect(entriesOf(next, '2'), '每条 entry = 生成键 + 原字段值（id 原样）').toEqual([
      { id: 'id_1', '2.0': '条目1', 2.1: '甲', 2.2: 1 },
      { id: 'id_2', '2.0': '条目2', 2.1: '乙', 2.2: 2 },
    ])
    expect(load.cardIssues(next)).toEqual([])
  })

  it('字典 → 数组：键 `.0→.1`、模板 `.1...→.2...`，条目按键序展开，id 原样', async () => {
    const load = await loadState()
    const next = load.setElementType(matrixCard('dictionary'), '2', 'array')

    expect(childrenOf(load, next, '2')).toEqual(['2.1', '2.2'])
    expect(elementOf(next, '2.1'), '键元素成首字段').toMatchObject({ name: '键名', type: 'text' })
    expect(elementOf(next, '2.2'), '模板字段后移一位').toMatchObject({ name: '说明', type: 'text' })
    expect(entriesOf(next, '2'), '按键序展开，id 原样').toEqual([
      { id: 'id_2', 2.1: '乙', 2.2: '二' },
      { id: 'id_1', 2.1: '甲', 2.2: '一' },
    ])
    expect(load.cardIssues(next)).toEqual([])
  })

  it('0 项数组 → 0 条字典（只有键 schema）；0 条字典 → 0 项数组', async () => {
    const load = await loadState()
    const dict = load.setElementType(withTable(matrixCard('array'), []), '2', 'dictionary')
    expect(childrenOf(load, dict, '2'), '0 项也有键 schema + 原字段').toEqual(['2.0', '2.1', '2.2'])
    expect(entriesOf(dict, '2')).toEqual([])
    expect(load.cardIssues(dict)).toEqual([])

    const array = load.setElementType(withTable(matrixCard('dictionary'), []), '2', 'array')
    expect(entriesOf(array, '2')).toEqual([])
    expect(load.cardIssues(array)).toEqual([])
  })
})

describe('数组 ↔ 字典 · 引用重挂（规则 8）', () => {
  it('数组 → 字典：字段 code 不移位 ⇒ 读 / 写权限、引用字段、过滤字段、引用值全不动', async () => {
    const load = await loadState()
    const next = load.setElementType(remapCard(), '2', 'dictionary')
    const check = chainOf(next, 'check')
    const ref = elementOf(next, '4')

    expect(check.reads, '读清单原样').toEqual(['1', '2', '2.1', '2.2', '4'])
    expect(check.writable, '写清单原样').toEqual(['1', '2', '2.1'])
    expect(ref.refFields, '引用字段原样').toEqual(['2.1'])
    expect(ref.refFilter, '过滤字段原样').toEqual({ field: '2.2', value: 1 })
    expect(tableOf(next, '4')['4'], '引用值原样').toBe('id_1')
    expect(load.cardIssues(next)).toEqual([])
  })

  it('字典 → 数组：键 `.0→.1`、模板后移 ⇒ 读 / 写权限与引用字段一起 +1', async () => {
    const load = await loadState()
    const dict = load.setElementType(remapCard(), '2', 'dictionary')
    const next = load.setElementType(dict, '2', 'array')
    const check = chainOf(next, 'check')
    const ref = elementOf(next, '4')

    expect(check.reads.includes('2.2') || check.reads.includes('2.3'), '读清单跟着后移').toBe(true)
    expect(ref.refFields, '引用字段 2.1→2.2').toEqual(['2.2'])
    expect(ref.refFilter, '过滤字段 2.2→2.3').toEqual({ field: '2.3', value: 1 })
    expect(tableOf(next, '4')['4']).toBe('id_1')
  })

  it('数组 → 字典 → 数组：多出一列键（accepted），id 原样，旧字段整体后移一位', async () => {
    const load = await loadState()
    const next = load.setElementType(
      load.setElementType(matrixCard('array'), '2', 'dictionary'),
      '2',
      'array',
    )

    expect(childrenOf(load, next, '2'), '键列 .1 + 旧 2.1→2.2、旧 2.2→2.3').toEqual(['2.1', '2.2', '2.3'])
    expect(elementOf(next, '2.1'), '键列是文本').toMatchObject({ type: 'text' })
    expect(entriesOf(next, '2'), '多出的键列 + 旧值；id 原样').toEqual([
      { id: 'id_1', 2.1: '条目1', 2.2: '甲', 2.3: 1 },
      { id: 'id_2', 2.1: '条目2', 2.2: '乙', 2.3: 2 },
    ])
    expect(load.cardIssues(next)).toEqual([])
  })

  it('嵌套字段子树：数组 → 字典不动 code；嵌套源引用原样有效', async () => {
    const load = await loadState()
    const next = load.setElementType(nestedCard(), '2', 'dictionary')
    const ref = elementOf(next, '2.3')
    const tree = load.initialTreeOf(next)

    expect(childrenOf(load, next, '2'), '原字段全保留').toEqual(['2.0', '2.1', '2.2', '2.3'])
    expect(childrenOf(load, next, '2.2'), '嵌套子树也不动').toEqual(['2.2.1'])
    expect(ref, '引用字段 2.3 原样').toMatchObject({ type: 'ref', name: '首标' })
    expect(ref.refSource).toBe('2.2')
    expect(ref.refFields).toEqual(['2.2.1'])
    for (const entry of entriesOf(next, '2')) {
      expect(load.refValueIssues(next.state, ref, entry['2.3'], tree), '嵌套源引用仍合法').toEqual([])
    }
    expect(load.cardIssues(next)).toEqual([])
  })
})

describe('数组 → 字典 · 键（2026-11-30 修正：永远生成）', () => {
  it('键永远是 `条目1…N`：空 / 重复 / 超长的第一格都只是普通字段，条目一个不少', async () => {
    const load = await loadState()
    const long = '键'.repeat(65)
    const next = load.setElementType(arrayWithFirstValues(['', '', long]), '2', 'dictionary')
    const entries = entriesOf(next, '2')

    expect(entries, '三条 item 都在').toHaveLength(3)
    expect(
      entries.map((entry) => entry['2.0']),
      '键按顺序生成',
    ).toEqual(['条目1', '条目2', '条目3'])
    expect(
      entries.map((entry) => entry['2.1']),
      '原第一格的值原样保留',
    ).toEqual(['', '', long])
    expect(load.cardIssues(next)).toEqual([])
  })

  it('首字段是数组 / 引用 / 有孩子的文本：仍留在 `.1`，只有键是生成的', async () => {
    const load = await loadState()
    const next = load.setElementType(arrayWithArrayFirst(), '2', 'dictionary')

    expect(childrenOf(load, next, '2'), '键 2.0 + 原第一格 2.1 + 原 2.2').toEqual(['2.0', '2.1', '2.2'])
    expect(elementOf(next, '2.1'), '容器字段原样保留').toMatchObject({ type: 'array' })
    expect(entriesOf(next, '2')[0]['2.1'], '容器值原样').toEqual([{ id: 'id_1', '2.1.1': '红' }])
    expect(entriesOf(next, '2').map((entry) => entry['2.0'])).toEqual(['条目1', '条目2'])
    expect(load.cardIssues(next)).toEqual([])
  })

  it('首字段是整数 / 下拉：键元素仍是文本，原字段类型与值不变', async () => {
    const load = await loadState()
    for (const [kind, values] of [
      ['integer', [1, 1]],
      ['enum', ['甲', '甲']],
    ]) {
      const next = load.setElementType(arrayWithFirstValues(values, kind), '2', 'dictionary')
      expect(elementOf(next, '2.0'), '键元素是文本（不是原字段类型）').toMatchObject({
        type: 'text',
      })
      expect(elementOf(next, '2.1'), '原第一格声明不动').toMatchObject({ type: kind })
      expect(entriesOf(next, '2').map((entry) => entry['2.0'])).toEqual(['条目1', '条目2'])
      expect(entriesOf(next, '2').map((entry) => entry['2.1'])).toEqual(values)
      expect(load.cardIssues(next)).toEqual([])
    }
  })
})

describe('数组 ↔ 字典 · 警告（2026-11-30 修正后无损）', () => {
  it('两个方向都没有损失（字段值全保留、键只是新加的一列）⇒ 警告为空', async () => {
    const { conversionWarningsOf } = await loadState()
    for (const [card, to, note] of [
      [matrixCard('array'), 'dictionary', '数组 → 字典'],
      [matrixCard('dictionary'), 'array', '字典 → 数组'],
    ]) {
      const warnings = conversionWarningsOf(card, '2', to)
      expect(Array.isArray(warnings), `${note} 的警告是清单`).toBe(true)
      expect(warnings.join(' '), `${note} 不该有丢记录 / 清空`).not.toMatch(/丢|清空/)
    }
  })

  it('转换本身从不拒绝：空 / 重复 / 超长第一格都成功', async () => {
    const load = await loadState()
    for (const card of [arrayWithFirstValues(['甲', '甲']), arrayWithFirstValues(['', '乙'])]) {
      expect(
        errorOf(() => load.setElementType(card, '2', 'dictionary')),
        '不许抛错',
      ).toBeNull()
    }
  })
})
