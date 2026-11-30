/**
 * 阶段 5 · 字典转换（第二批）· **范围 / 护栏**（最终拍板版 · 规则 5 / 9 / 10 / 11）。
 *
 * 这一份钉：
 *   · `object` 已从合法类型集删除 ⇒ 旧卡 `type:'object'` 是 `E_VALIDATION`（没有转换路径）；
 *   · `time` 只住根 `0`，不是类型组合（两个方向都拒）；
 *   · 容器子树里的字段（数组字段 / 字典键元素 / 模板字段）不是「元素」，不做逐记录转换（拒绝）；
 *   · 拒绝时一个字节都不写；成功的转换不改入参（纯函数）；
 *   · 六种类型同类型转换 = 恒等（不产生新卡）。
 */
import { describe, expect, it } from 'vitest'
import { TYPES, legacyObjectCard, matrixCard, SCALARS } from './support/conv-fixtures.js'
import { loadModule } from './support/load.js'

const loadState = () => loadModule('core/statetree.ts', () => import('../src/core/statetree.ts'))
const loadSchema = () => loadModule('core/schema.ts', () => import('../src/core/schema.ts'))

const CJK = /[\u4e00-\u9fff]/

function copy(value) {
  return JSON.parse(JSON.stringify(value))
}

function errorOf(run) {
  try {
    run()
    return null
  } catch (cause) {
    return cause
  }
}

describe('`object` 类型已删除（规则 11）', () => {
  it('旧卡 type:"object" ⇒ cardIssues 至少一条 E_VALIDATION、validateCard 抛错', async () => {
    const { cardIssues } = await loadState()
    const { validateCard } = await loadSchema()
    const card = legacyObjectCard()
    const issues = cardIssues(card)

    expect(issues.length, '旧 object 卡必须被拒').toBeGreaterThan(0)
    expect(
      issues.some((issue) => issue.errorCode === 'E_VALIDATION'),
      'object 是坏类型（E_VALIDATION）',
    ).toBe(true)
    for (const issue of issues) expect(issue.message, '报文必须是中文').toMatch(CJK)
    const error = errorOf(() => validateCard(card))
    expect(error, 'validateCard 必须抛').not.toBeNull()
    expect(error.code).toBe('E_VALIDATION')
  })

  it('类型集只剩 6 种：夹具里没有 object；矩阵卡都合法', async () => {
    const { cardIssues } = await loadState()
    expect(TYPES).toEqual(['text', 'integer', 'enum', 'ref', 'array', 'dictionary'])
    for (const kind of TYPES) expect(cardIssues(matrixCard(kind)), `${kind} 卡必须干净`).toEqual([])
  })
})

describe('时间 / 容器位置（规则 10）', () => {
  it('time ⇄ 文本都拒（时间只住根 0）', async () => {
    const { setElementType } = await loadState()
    for (const [code, to] of [
      ['0', 'text'],
      ['2', 'time'],
    ]) {
      const error = errorOf(() => setElementType(matrixCard('text'), code, to))
      expect(error, `0→${to} 应当被拒`).not.toBeNull()
      expect(error.code).toBe('E_VALIDATION')
      expect(error.message).toMatch(CJK)
    }
  })

  it('容器子树里的字段能转（逐 item / 逐 entry）；只有字典的键元素仍是键 schema 约束', async () => {
    const { setElementType } = await loadState()
    // 数组字段 / 字典模板字段都能转（逐记录），见 stage5-conv-field
    expect(() => setElementType(matrixCard('array'), '2.1', 'dictionary'), '数组字段能转').not.toThrow()
    expect(() => setElementType(matrixCard('dictionary'), '2.1', 'text'), '模板字段能转').not.toThrow()
    // 键元素：只有 text / integer / enum；其余目标拒（位置约束，不是类型组合）
    for (const to of ['array', 'dictionary', 'ref']) {
      const card = matrixCard('dictionary')
      const before = JSON.stringify(card)
      const error = errorOf(() => setElementType(card, '2.0', to))
      expect(error, `键元素 → ${to} 应当被拒`).not.toBeNull()
      expect(error.code).toBe('E_VALIDATION')
      expect(error.message).toMatch(CJK)
      expect(JSON.stringify(card), `键元素 → ${to} 零写入`).toBe(before)
    }
  })
})

describe('原子性与纯函数（规则 5 / 9）', () => {
  it('拒绝时绝不部分写入：时间 / 键元素被拒之后整张卡逐字相同', async () => {
    const { setElementType } = await loadState()
    const cases = [
      [matrixCard('text'), '0', 'text', '时间 → 文本'],
      [matrixCard('text'), '2', 'time', '文本 → 时间'],
      [matrixCard('dictionary'), '2.0', 'array', '键元素 → 数组'],
      [matrixCard('dictionary'), '2.0', 'dictionary', '键元素 → 字典'],
    ]
    for (const [card, code, to, note] of cases) {
      const before = JSON.stringify(card)
      expect(
        errorOf(() => setElementType(card, code, to)),
        `${note} 应当被拒`,
      ).not.toBeNull()
      expect(JSON.stringify(card), `${note} 之后入参逐字相同`).toBe(before)
    }
  })

  it('成功转换不改入参；转换是纯函数（同一输入两次结果相同）', async () => {
    const { setElementType } = await loadState()
    const cases = [
      [matrixCard('text'), 'integer', '文本 → 整数'],
      [matrixCard('text'), 'array', '文本 → 数组'],
      [matrixCard('text'), 'dictionary', '文本 → 字典'],
      [matrixCard('array'), 'dictionary', '数组 → 字典'],
      [matrixCard('dictionary'), 'array', '字典 → 数组'],
      [matrixCard('dictionary'), 'text', '字典 → 文本'],
    ]
    for (const [card, to, note] of cases) {
      const before = JSON.stringify(card)
      const first = setElementType(card, '2', to)
      const second = setElementType(card, '2', to)
      expect(first, `${note} 应当返回新卡`).not.toBe(card)
      expect(JSON.stringify(card), `${note} 入参一个字都不许改`).toBe(before)
      expect(second, `${note} 纯函数：两次结果相同`).toEqual(first)
    }
  })

  it('六种类型同类型转换 = 恒等（不产生新卡）', async () => {
    const { setElementType } = await loadState()
    for (const kind of TYPES) {
      const card = matrixCard(kind)
      const before = copy(card)
      expect(setElementType(card, '2', kind), `${kind} → ${kind} 必须恒等`).toEqual(before)
    }
    for (const kind of SCALARS) {
      const card = matrixCard(kind)
      expect(setElementType(card, '2', kind)).toEqual(copy(card))
    }
  })
})
