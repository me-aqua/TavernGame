/**
 * 阶段 5 · ref 结构改造 · 判据 5：**旧卡 / 旧存档响亮失败，不迁移**（`CONTRACT-stage5-ref.md` R5；草案 §8）。
 *
 * 旧形状（`min` / `max`、`null`、id 数组、多引用）不再合法：
 *   · 卡 ⇒ `cardIssues` 至少一条 `E_VALIDATION`、`validateCard` 抛 `E_VALIDATION`；
 *   · 存档 ⇒ `saveTreeIssues` 至少一条 `E_VALIDATION`、`validateSave` 抛 `E_VALIDATION`；
 *   · **不迁移**：不排序 / 不去重 / 不截断多引用，不把 `null` 补成某个 id，入参一个字不动。
 *
 * ⚠️ 「`null` 合法」和「多引用合法」现在是产品的既有行为 ⇒ 相关用例今天红；
 * 「id 数组在单引用卡上被拒」今天已经绿（旧实现把默认 `max` 当 1），那一条是护栏、不是本批的红证。
 */
import { describe, expect, it } from 'vitest'
import {
  patchElement,
  refCard,
  saveOf,
  treeOf,
  withRefMinMax,
  withTreeValue,
} from './support/stage5-ref-fixtures.js'
import { loadModule } from './support/load.js'

const loadState = () => loadModule('core/statetree.ts', () => import('../src/core/statetree.ts'))
const loadSchema = () => loadModule('core/schema.ts', () => import('../src/core/schema.ts'))

const CJK = /[\u4e00-\u9fff]/

function errorOf(run) {
  try {
    run()
    return null
  } catch (cause) {
    return cause
  }
}

/** 卡 / 存档两把尺都要拒绝，且都报 E_VALIDATION */
async function expectLoudReject(card, tree, note) {
  const { saveTreeIssues } = await loadState()
  const { validateSave } = await loadSchema()
  const issues = saveTreeIssues(card, tree)
  expect(issues.length, `${note}：saveTreeIssues 应当报错`).toBeGreaterThan(0)
  for (const issue of issues) expect(issue.message, `${note}：报文必须是中文`).toMatch(CJK)
  expect(
    issues.some((issue) => issue.errorCode === 'E_VALIDATION'),
    `${note}：错误码是 E_VALIDATION`,
  ).toBe(true)
  const error = errorOf(() => validateSave(saveOf(card, { tree }), card))
  expect(error, `${note}：validateSave 应当抛错`).not.toBeNull()
  expect(error.code, `${note}：抛的是 E_VALIDATION`).toBe('E_VALIDATION')
  return issues
}

describe('R5.1 · 旧卡的 min / max 响亮失败', () => {
  it('旧卡 min/max ⇒ validateCard 抛 E_VALIDATION（中文）', async () => {
    const { validateCard } = await loadSchema()
    const card = withRefMinMax(refCard(), '2.5', 0, 1)
    const error = errorOf(() => validateCard(card))
    expect(error, '带 min/max 的旧卡不再合法').not.toBeNull()
    expect(error.code).toBe('E_VALIDATION')
    expect(error.message).toMatch(CJK)
  })

  it('旧多引用卡（max > 1）也响亮失败', async () => {
    const { cardIssues } = await loadState()
    const card = withRefMinMax(refCard(), '2.5', 0, 3)
    const issues = cardIssues(card, { initial: false })
    expect(
      issues.some((issue) => issue.errorCode === 'E_VALIDATION'),
      `max > 1 不再合法（实际：${JSON.stringify(issues)}）`,
    ).toBe(true)
  })
})

describe('R5.2 · 旧存档值响亮失败', () => {
  it('旧存档里 ref 是 null（旧「无副手」写法）⇒ E_VALIDATION', async () => {
    const card = refCard()
    const tree = withTreeValue(treeOf(card), '2.7', null)
    await expectLoudReject(card, tree, 'null 旧档')
  })

  it('旧存档里 ref 是 id 数组（旧多引用形状）⇒ E_VALIDATION', async () => {
    const card = refCard()
    const tree = withTreeValue(treeOf(card), '2.5', ['id_1', 'id_2'])
    await expectLoudReject(card, tree, '多引用旧档')
  })

  it('旧多引用卡 + 旧多引用存档 ⇒ E_VALIDATION（卡与值两把尺都拒）', async () => {
    const card = withRefMinMax(refCard(), '2.5', 0, 3)
    const tree = withTreeValue(treeOf(card), '2.5', ['id_1', 'id_2'])
    await expectLoudReject(card, tree, '旧卡 + 旧值')
  })
})

describe('R5.3 · 不迁移：不排序 / 不去重 / 不截断 / 不补值', () => {
  it('id 数组保持原样（顺序、重复、长度都不动）', async () => {
    const card = refCard()
    const tree = withTreeValue(treeOf(card), '2.5', ['id_2', 'id_1', 'id_1'])
    const before = JSON.stringify(tree)
    await expectLoudReject(card, tree, '不排序不去重')
    expect(JSON.stringify(tree), '校验失败不改进参').toBe(before)
  })

  it('null 不被补成默认 id', async () => {
    const card = refCard()
    const tree = withTreeValue(treeOf(card), '2.7', null)
    const before = JSON.stringify(tree)
    await expectLoudReject(card, tree, 'null 不补值')
    expect(JSON.parse(JSON.stringify(tree))['2.7'], '校验后仍是 null').toBeNull()
    expect(JSON.stringify(tree)).toBe(before)
  })

  it('卡也不被就地改写（min/max 不被静默删掉）', async () => {
    const { validateCard } = await loadSchema()
    const card = withRefMinMax(refCard(), '2.5', 0, 1)
    const before = JSON.stringify(card)
    const error = errorOf(() => validateCard(card))
    expect(error).not.toBeNull()
    expect(JSON.stringify(card), '失败不改进参 card').toBe(before)
    expect(card.state.find((item) => item.code === '2.5').max, 'min/max 还在（没被静默洗掉）').toBe(1)
  })

  it('旧存档的形状不会在下一次读取时被换掉（同一份树读两次一样）', async () => {
    const { saveTreeIssues } = await loadState()
    const card = refCard()
    const tree = withTreeValue(treeOf(card), '2.5', null)
    saveTreeIssues(card, tree)
    saveTreeIssues(card, tree)
    expect(tree['2.5'], '读校验没有副作用').toBeNull()
    expect(JSON.stringify(Object.keys(tree).sort())).toBe(JSON.stringify(Object.keys(treeOf(card)).sort()))
  })
})

describe('R5.4 · ref 的 min/max 没有合法入口', () => {
  it('卡上带 min/max ⇒ 连「放宽 / 收紧」这一步都到不了（先被定义层拒）', async () => {
    const { cardIssues } = await loadState()
    const card = patchElement(refCard(), '2.5', { min: 1, max: 1 })
    const issues = cardIssues(card, { initial: false })
    expect(
      issues.some((issue) => issue.code === '2.5'),
      '定义层先拒',
    ).toBe(true)
  })
})
