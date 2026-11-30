/**
 * 阶段 5 · ref 结构改造 · 判据 4：**权限矩阵里可判的那几行**（`CONTRACT-stage5-ref.md` R4；草案 §4.1）。
 *
 * 本批只做数组（字典那批才做 `x.0` 那几行）：
 *   · 按 id 写整条 / 按 id 删 **只认容器权限**（容器自己 E，或由 array / dictionary 祖先容器带出 C）；
 *     普通字段引用（`2.4.1`）不授权 ⇒ `E_CHAIN`；
 *   · 判序：先权限（`E_CHAIN`）再值（`E_VALIDATION`）；
 *   · ref 源容器的写权限**只派生 ref 自身值**（`2.5` / 带子元素时 `2.5.0`），不派生关系子元素（`2.5.1`）；
 *   · 反向不传播（写 ref 不获得写源容器，含按 id 写）。
 *
 * ⚠️ 「容器权限 ⇒ 按 id 写 / 删可以」那三条现在红（按 id 入口不存在）；其余是护栏，今天绿、实现后必须仍绿。
 */
import { describe, expect, it } from 'vitest'
import { bagItems, nodeOf, refCard, refChildCard, treeOf } from './support/stage5-ref-fixtures.js'
import { loadModule } from './support/load.js'

const loadEngine = () => loadModule('core/engine.ts', () => import('../src/core/engine.ts'))

function errorOf(run) {
  try {
    run()
    return null
  } catch (cause) {
    return cause
  }
}

async function writeWith(card, writable, args) {
  const { applyWrite } = await loadEngine()
  const node = { ...nodeOf(card, 'check'), writable }
  try {
    return applyWrite({ card, node, tree: treeOf(card), ...args })
  } catch (cause) {
    // 这一条写应当成功：把产品抛的错变成一条断言失败（红证要能读出「功能还没做」，不是堆栈）
    expect(cause.code === undefined ? cause : `${cause.code} ${cause.message}`, '这次写应当成功').toBeNull()
    throw cause
  }
}

async function writeErrorWith(card, writable, args) {
  const { applyWrite } = await loadEngine()
  const node = { ...nodeOf(card, 'check'), writable }
  return errorOf(() => applyWrite({ card, node, tree: treeOf(card), ...args }))
}

const CLOAK = { '2.4.1': '斗篷', '2.4.2': 2, '2.4.3': '是' }

describe('R4.1 · 按 id 写 / 删只认容器权限', () => {
  it('容器权限（2.4）⇒ 按 id 写 / 按 id 删都可以', async () => {
    const card = refCard()
    const written = await writeWith(card, ['2.4'], { path: '2.4', id: 'id_2', value: CLOAK })
    expect(written['2.4'][1]).toEqual({ id: 'id_2', ...CLOAK })
    const deleted = await writeWith(card, ['2.4'], { path: '2.4', id: 'id_3', delete: true })
    expect(deleted['2.4'].map((item) => item.id)).toEqual(['id_1', 'id_2'])
  })

  it('数组容器自己的权限（2.4）⇒ 按 id 写（E）', async () => {
    const card = refCard()
    const written = await writeWith(card, ['2.4'], { path: '2.4', id: 'id_2', value: CLOAK })
    expect(written['2.4'][1]).toEqual({ id: 'id_2', ...CLOAK })
  })

  it('只有字段权限（2.4.1）⇒ 按 id 写 ⇒ E_CHAIN', async () => {
    const error = await writeErrorWith(refCard(), ['2.4.1'], { path: '2.4', id: 'id_2', value: CLOAK })
    expect(error, '字段引用不授权按 id 写整条').not.toBeNull()
    expect(error.code).toBe('E_CHAIN')
  })

  it('只有字段权限（2.4.1）⇒ 按 id 删 ⇒ E_CHAIN', async () => {
    const error = await writeErrorWith(refCard(), ['2.4.1'], { path: '2.4', id: 'id_3', delete: true })
    expect(error, '字段引用不授权按 id 删').not.toBeNull()
    expect(error.code).toBe('E_CHAIN')
  })

  it('判序：越权 + 坏值 ⇒ 先报 E_CHAIN', async () => {
    const error = await writeErrorWith(refCard(), [], { path: '2.4', id: 'id_99', value: { 坏: 1 } })
    expect(error, '越权优先').not.toBeNull()
    expect(error.code).toBe('E_CHAIN')
  })
})

describe('R4.3 · ref 源写权限只派生自身值', () => {
  it('写源容器（2.4）⇒ 派生 ref 自身值：2.5 可写', async () => {
    const written = await writeWith(refCard(), ['2.4'], { path: '2.5', value: 'id_2' })
    expect(written['2.5']).toBe('id_2')
  })

  it('写源容器（2.4）⇒ 带子元素时派生的是 2.5.0（不是裸 2.5）', async () => {
    const written = await writeWith(refChildCard(), ['2.4'], { path: '2.5.0', value: 'id_2' })
    expect(written['2.5.0']).toBe('id_2')
    expect(written['2.5.1'], '关系子元素一个字不动').toBe('双手')
  })

  it('写源容器（2.4）⇒ 不派生 ref 子元素（2.5.1）⇒ E_CHAIN', async () => {
    const error = await writeErrorWith(refChildCard(), ['2.4'], { path: '2.5.1', value: '单手' })
    expect(error, '源权限不带出关系子元素').not.toBeNull()
    expect(error.code).toBe('E_CHAIN')
  })

  it('写 ref（2.5）⇒ 不派生写源容器：整表写 ⇒ E_CHAIN', async () => {
    const error = await writeErrorWith(refCard(), ['2.5'], { path: '2.4', value: bagItems() })
    expect(error, '改引用不获得写源的权限').not.toBeNull()
    expect(error.code).toBe('E_CHAIN')
  })

  it('写 ref（2.5）⇒ 不派生按 id 写源容器 ⇒ E_CHAIN', async () => {
    const error = await writeErrorWith(refCard(), ['2.5'], { path: '2.4', id: 'id_2', value: CLOAK })
    expect(error, '按 id 写也要求容器权限').not.toBeNull()
    expect(error.code).toBe('E_CHAIN')
  })
})
