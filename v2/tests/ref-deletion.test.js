/**
 * 阶段 5 · 删除与引用的关系（`CONTRACT-stage5-ref.md` R3.7；草案 §4/§5.3）。
 *
 * 2026-11-30 按新契约重写（旧那一份钉的是「按 min/max 模拟删除后值 + 级联清引用」，
 * 那条 API / 那套语义随阶段 5 一起退役）。现在只剩两条**现存入口**：
 *   · 模型写：`{ path, id, delete: true }`（按 id 删 item）—— 删完树里引用还解析得动吗；
 *   · 编辑器：`removeNode(card, code)`（删整个元素）—— 删的是别人的引用源 / 字段 ⇒ 拒绝。
 *
 * 规则只有一条：**被任何 ref 指着就拒绝，报文点名那个 ref**；没被指着的删得掉。
 * ref 的孩子也是 ref（`2.6.1.1`）、数组 item 的对象字段（`2.4.4.1`）、有孩子的标量字段下
 * （`2.4.1.1`）、嵌套数组 item 里（`2.4.4.2`）—— 这些位置都要被找到，不许漏。
 */
import { describe, expect, it } from 'vitest'
import {
  activeBuffs,
  bagItems,
  buffDefs,
  itemRefChildCard,
  nestedArrayRefCard,
  dictionaryFieldRefCard,
  refCard,
  refChildRefCard,
  scalarChildRefCard,
  nodeOf,
  treeOf,
  withInitialValue,
} from './support/ref-fixtures.js'
import { loadModule } from './support/load.js'

const loadState = () => loadModule('core/statetree.ts', () => import('../src/core/statetree.ts'))
const loadEngine = () => loadModule('core/engine.ts', () => import('../src/core/engine.ts'))

const CJK = /[\u4e00-\u9fff]/

function errorOf(run) {
  try {
    run()
    return null
  } catch (cause) {
    return cause
  }
}

/** 一条删除指令的文本（message + detail），用来断言「点名了谁」 */
function textOf(error) {
  return `${error?.message ?? ''} ${JSON.stringify(error?.detail ?? {})}`
}

/** 模型按 id 删一条；成功返回新 tree */
async function deleteById(card, path, id, tree = treeOf(card)) {
  const { applyWrite } = await loadEngine()
  return applyWrite({ card, node: nodeOf(card, 'check'), tree, path, id, delete: true })
}

/** 同上，但期望被拒；返回抛出来的错误 */
async function deleteError(card, path, id, tree = treeOf(card)) {
  const { applyWrite } = await loadEngine()
  return errorOf(() => applyWrite({ card, node: nodeOf(card, 'check'), tree, path, id, delete: true }))
}

describe('模型按 id 删 · 没被引用 ⇒ 成功', () => {
  it('2.4 的银币（2.5 / 2.7 都没指着）⇒ 删掉，其余不动', async () => {
    const written = await deleteById(refCard(), '2.4', 'id_3')
    expect(written['2.4'].map((item) => item.id)).toEqual(['id_1', 'id_2'])
    expect(written['2.4'][0]).toEqual(bagItems()[0])
  })

  it('1.4 里多出来的第 3 条（没有 2.6.1 指着）⇒ 删掉', async () => {
    const card = withInitialValue(refCard(), '1.4', [
      ...buffDefs(),
      { id: 'id_3', '1.4.1': '灼热', '1.4.2': '皮肤发烫' },
    ])
    const written = await deleteById(card, '1.4', 'id_3')
    expect(written['1.4'].map((item) => item.id)).toEqual(['id_1', 'id_2'])
  })
})

describe('模型按 id 删 · 被引用 ⇒ 拒绝并点名', () => {
  it('删 2.4 的 id_1（2.5 主手指着）⇒ E_VALIDATION 点名 2.5，tree 不动', async () => {
    const card = refCard()
    const tree = treeOf(card)
    const before = JSON.stringify(tree)
    const error = await deleteError(card, '2.4', 'id_1', tree)
    expect(error, '被引用的 item 不能删').not.toBeNull()
    expect(error.code).toBe('E_VALIDATION')
    expect(error.message).toMatch(CJK)
    expect(textOf(error), '报文要点名引用者 2.5').toContain('2.5')
    expect(JSON.stringify(tree), '失败不改进参 tree').toBe(before)
  })

  it('跨根：删 1.4 的 id_1（root 2 的 2.6.1 指着）⇒ 点名 2.6.1', async () => {
    const error = await deleteError(refCard(), '1.4', 'id_1')
    expect(error, '跨根的引用也要拦').not.toBeNull()
    expect(error.code).toBe('E_VALIDATION')
    expect(textOf(error)).toContain('2.6.1')
  })

  it('嵌套数组 item 里的引用（2.4.4.2）也要被找到', async () => {
    // 2.6.1 也指着 1.4 的 id（会先撞上）；为了单独钉嵌套位置：把 2.6 的指针都收到 id_1，
    // 让 id_2 只被内袋 item 里的 2.4.4.2 指着。
    const base = nestedArrayRefCard()
    const items = base.state
      .find((item) => item.code === '2')
      .initial['2.4'].map((item, index) =>
        index === 0 ? { ...item, '2.4.4': [{ id: 'id_1', '2.4.4.1': '药膏', '2.4.4.2': 'id_2' }] } : item,
      )
    const card = withInitialValue(
      withInitialValue(base, '2.4', items),
      '2.6',
      activeBuffs().map((item) => ({ ...item, '2.6.1': 'id_1' })),
    )
    const error = await deleteError(card, '1.4', 'id_2')
    expect(error, '嵌套位置上的引用不许漏').not.toBeNull()
    expect(textOf(error)).toContain('2.4.4.2')
    const withExtra = withInitialValue(card, '1.4', [
      ...buffDefs(),
      { id: 'id_3', '1.4.1': '灼热', '1.4.2': '皮肤发烫' },
    ])
    const written = await deleteById(withExtra, '1.4', 'id_3')
    expect(written['1.4'].map((item) => item.id)).toEqual(['id_1', 'id_2'])
  })

  it('数组 item 的字典字段里的引用（2.4.4.1）也要被找到', async () => {
    const card = dictionaryFieldRefCard()
    const error = await deleteError(card, '1.4', 'id_1')
    expect(error).not.toBeNull()
    expect(textOf(error)).toContain('2.4.4.1')
  })

  it('有孩子的标量字段下的引用（2.4.1.1）也要被找到', async () => {
    const card = scalarChildRefCard()
    const error = await deleteError(card, '1.4', 'id_1')
    expect(error).not.toBeNull()
    expect(textOf(error)).toContain('2.4.1.1')
  })

  it('ref 的孩子也是 ref（2.6.1.1 → 1.5）⇒ 点名 2.6.1.1', async () => {
    const card = refChildRefCard()
    const error = await deleteError(card, '1.5', 'id_2')
    expect(error).not.toBeNull()
    expect(textOf(error)).toContain('2.6.1.1')
    const written = await deleteById(card, '1.5', 'id_3')
    expect(written['1.5'].map((item) => item.id)).toEqual(['id_1', 'id_2'])
  })

  it('item 级 ref 自己的指针（2.6.1）也拦：删它指着的 1.4 item', async () => {
    const card = itemRefChildCard()
    const error = await deleteError(card, '1.4', 'id_1')
    expect(error).not.toBeNull()
    expect(textOf(error)).toContain('2.6.1')
  })
})

describe('编辑器删元素（removeNode）· 引用源 / 被指向的源数组', () => {
  it('删被引用的源数组 1.4 ⇒ E_VALIDATION 点名 2.6.1', async () => {
    const { removeNode } = await loadState()
    const error = errorOf(() => removeNode(refCard(), '1.4'))
    expect(error, '删源元素会让引用悬空').not.toBeNull()
    expect(error.code).toBe('E_VALIDATION')
    expect(textOf(error)).toContain('2.6.1')
  })

  it('删被引用的源数组 2.4 ⇒ 点名 2.5', async () => {
    const { removeNode } = await loadState()
    const error = errorOf(() => removeNode(refCard(), '2.4'))
    expect(error).not.toBeNull()
    expect(textOf(error)).toContain('2.5')
  })

  it('删没人引用的源数组 1.5 ⇒ 成功', async () => {
    const { removeNode, cardIssues } = await loadState()
    const next = removeNode(refCard(), '1.5')
    expect(next.state.map((item) => item.code)).not.toContain('1.5.1')
    expect(
      next.state.some((item) => item.code === '1.5'),
      '1.5 与它的字段都走了',
    ).toBe(false)
    expect(cardIssues(next), '删完仍是合法卡').toEqual([])
  })

  it('删引用源前面的兄弟 1.3 ⇒ refSource / refFields 跟着改名，卡仍合法', async () => {
    const { removeNode, cardIssues } = await loadState()
    const next = removeNode(refCard(), '1.3')
    const element = next.state.find((item) => item.code === '2.6.1')
    expect(element.refSource, '1.4 → 1.3').toBe('1.3')
    expect(element.refFields).toEqual(['1.3.1', '1.3.2'])
    expect(cardIssues(next), '换序后的卡必须仍然合法').toEqual([])
  })
})
