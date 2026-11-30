/**
 * 阶段 5 · ref 结构改造 · 判据 1：**恰好一个目标，没有 min/max、没有 null**
 * （`.team/test/2026-11-30/CONTRACT-stage5-ref.md` R1；草案 §5.3 / §10）。
 *
 * 这一份钉的是**形状**：一个 ref 元素永远恰好指向一个目标。
 *   · 定义层：`min` / `max` 不再属于 ref（出现即 `E_VALIDATION`，连 `0..1` 也拒）；
 *   · 值层：顶层源的值是**单个 id 字符串**；`null` / `[]` / id 数组 / 对象都不是值；
 *   · 多个引用 = 数组，item 里放一个单引用（数组本身可以为空）；
 *   · 写入层与存档层是同一把尺（`applyWrite` 与 `saveTreeIssues` 同判）。
 *
 * ⚠️ 这些用例在实现落地前应当是**红的**，而且红在「断言不成立」，不是 import 失败。
 */
import { describe, expect, it } from 'vitest'
import {
  nodeOf,
  refCard,
  saveOf,
  treeOf,
  withRefMinMax,
  withTreeValue,
} from './support/stage5-ref-fixtures.js'
import { loadModule } from './support/load.js'

const loadState = () => loadModule('core/statetree.ts', () => import('../src/core/statetree.ts'))
const loadSchema = () => loadModule('core/schema.ts', () => import('../src/core/schema.ts'))
const loadEngine = () => loadModule('core/engine.ts', () => import('../src/core/engine.ts'))
const loadPrompt = () => loadModule('core/prompt.ts', () => import('../src/core/prompt.ts'))

const CJK = /[\u4e00-\u9fff]/

function errorOf(run) {
  try {
    run()
    return null
  } catch (cause) {
    return cause
  }
}

/** 存档树里那条 ref 值要报一条 `E_VALIDATION`（点名 2.5） */
async function expectSaveRejects(tree, note) {
  const { saveTreeIssues } = await loadState()
  const card = refCard()
  const issues = saveTreeIssues(card, tree)
  expect(issues.length, `${note}：2.5 的值应当被拒`).toBeGreaterThan(0)
  const hit = issues.find((issue) => issue.code === '2.5' || issue.path === '2.5')
  expect(hit, `${note}：要有一条指到 2.5（实际：${JSON.stringify(issues)}）`).toBeTruthy()
  expect(hit.errorCode, `${note}：错误码`).toBe('E_VALIDATION')
  expect(hit.message, `${note}：报文必须是中文`).toMatch(CJK)
  return issues
}

describe('R1.1 · ref 定义上没有 min / max', () => {
  it('ref 元素带 min/max（即使 0..1）⇒ cardIssues 报 E_VALIDATION', async () => {
    const { cardIssues } = await loadState()
    const card = withRefMinMax(refCard(), '2.5', 0, 1)
    const issues = cardIssues(card, { initial: false })
    const hit = issues.find((issue) => issue.code === '2.5' || issue.path === '2.5')
    expect(hit, `min/max 应当被拒（实际：${JSON.stringify(issues)}）`).toBeTruthy()
    expect(hit.errorCode).toBe('E_VALIDATION')
    expect(hit.message).toMatch(CJK)
  })

  it('validateCard 直接抛 E_VALIDATION（中文报文）', async () => {
    const { validateCard } = await loadSchema()
    const error = errorOf(() => validateCard(withRefMinMax(refCard(), '2.5', 0, 1)))
    expect(error, '带 min/max 的 ref 卡应当被拒').not.toBeNull()
    expect(error.code).toBe('E_VALIDATION')
    expect(error.message).toMatch(CJK)
  })

  it('旧多引用卡（max > 1）不再合法', async () => {
    const { cardIssues } = await loadState()
    const card = withRefMinMax(refCard(), '2.5', 0, 3)
    const issues = cardIssues(card, { initial: false })
    expect(
      issues.some((issue) => issue.code === '2.5' || issue.path === '2.5'),
      `旧多引用定义应当被拒（实际：${JSON.stringify(issues)}）`,
    ).toBe(true)
  })
})

describe('R1.2 / R1.4 · 顶层源的值是单个 id 字符串', () => {
  it('值是单个 id 字符串 ⇒ 合法（形状基线）', async () => {
    const { saveTreeIssues } = await loadState()
    const { validateSave } = await loadSchema()
    const card = refCard()
    expect(saveTreeIssues(card, treeOf(card)), '新形状的卡 / 树应当是干净的').toEqual([])
    expect(
      errorOf(() => validateSave(saveOf(card), card)),
      'validateSave 应当放行',
    ).toBeNull()
  })

  it('null ⇒ E_VALIDATION 且 tree 不动', async () => {
    const tree = withTreeValue(treeOf(refCard()), '2.5', null)
    const before = JSON.stringify(tree)
    await expectSaveRejects(tree, 'null 不是 ref 的值')
    expect(JSON.stringify(tree), '失败不改进参').toBe(before)
  })

  it('id 数组 ⇒ E_VALIDATION（多引用形状不再合法）', async () => {
    await expectSaveRejects(withTreeValue(treeOf(refCard()), '2.5', ['id_1', 'id_2']), 'id 数组')
  })

  it('空数组 ⇒ E_VALIDATION（「暂时没有」不能写在 ref 上）', async () => {
    await expectSaveRejects(withTreeValue(treeOf(refCard()), '2.5', []), '空数组')
  })

  it('写入层同一把尺：写 null 到 ref ⇒ E_VALIDATION', async () => {
    const { applyWrite } = await loadEngine()
    const card = refCard()
    const node = { ...nodeOf(card, 'check'), writable: ['2.5'] }
    const error = errorOf(() => applyWrite({ card, node, tree: treeOf(card), path: '2.5', value: null }))
    expect(error, 'ref 值不能是 null').not.toBeNull()
    expect(error.code).toBe('E_VALIDATION')
  })
})

describe('R1.3 · 多个引用 = 数组，item 里一个单引用', () => {
  it('数组 item 里的单引用合法；整个数组可以为空', async () => {
    const { saveTreeIssues } = await loadState()
    const card = refCard()
    const withItems = treeOf(card)
    expect(saveTreeIssues(card, withItems), '两个 item、每个恰好一个引用 ⇒ 干净').toEqual([])
    const empty = withTreeValue(treeOf(card), '2.6', [])
    expect(saveTreeIssues(card, empty), '空数组表达「暂时没有」⇒ 干净').toEqual([])
  })
})

describe('R1.5 · 投影恒是一个对象', () => {
  it('顶层源：状态段里那一行是投影对象，不是数组 / null', async () => {
    const { buildPrompt } = await loadPrompt()
    const card = refCard()
    const prompt = buildPrompt({
      card,
      save: saveOf(card),
      node: nodeOf(card, 'check'),
      action: 'ACT',
      outputs: {},
    })
    const block = prompt.split('\n\n').find((part) => part.startsWith('<世界状态树>'))
    expect(block, '状态段应当存在').toBeTruthy()
    const line = block.split('\n').find((item) => item.startsWith('- 2.5「'))
    expect(line, '状态段里应当有 2.5 那一行').toBeTruthy()
    const payload = JSON.parse(line.slice(line.indexOf('：') + 1))
    expect(Array.isArray(payload), '投影不是数组').toBe(false)
    expect(payload, '投影是一个对象、恰好一个目标').toEqual({ 物品: '短剑' })
  })
})
