/**
 * 阶段 5 · 引用的**值层**（`CONTRACT-stage5-ref.md` R1.2 / R1.4 / R2.2；草案 §5.3）。
 *
 * 2026-11-30 按新契约重写（旧那一份钉的是 `id | null` / `id[]` / `min..max`，全部退役）：
 *   · 顶层源：值是**一个**能解析的 `id_N`；`null` / id 数组 / 空数组 / 对象 / 数字 / 空串都不是值；
 *   · 嵌套源：值是 `{ scope, id }`，`scope` 长度 = 源容器的实例层数；
 *   · 筛选条件照旧：目标 item 不满足 `refFilter` ⇒ 拒；写失败时源 item 一个字不动；
 *   · 卡初始值 / 存档树 / 写入三条路是**同一把尺**（`cardIssues` / `saveTreeIssues` / `applyWrite`）。
 *
 * ⚠️ 不迁移：坏值只报 `E_VALIDATION`，不排序 / 不去重 / 不截断 / 不补默认 id。
 */
import { describe, expect, it } from 'vitest'
import {
  bagItems,
  elementOf,
  nestedBagCard,
  nodeOf,
  patchElement,
  refCard,
  refChildCard,
  saveOf,
  treeOf,
  withInitialValue,
} from './support/ref-fixtures.js'
import { loadModule } from './support/load.js'

const loadState = () => loadModule('core/statetree.ts', () => import('../src/core/statetree.ts'))
const loadSchema = () => loadModule('core/schema.ts', () => import('../src/core/schema.ts'))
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

/** 存档层：这棵树要被拒（点名 2.5） */
async function expectSaveRejects(tree, note) {
  const { saveTreeIssues } = await loadState()
  const { validateSave } = await loadSchema()
  const card = refCard()
  const issues = saveTreeIssues(card, tree)
  const hit = issues.find((issue) => issue.code === '2.5' || issue.path === '2.5')
  expect(hit, `${note}：${2.5} 应当被拒（实际：${JSON.stringify(issues)}）`).toBeTruthy()
  expect(hit.errorCode, `${note}：错误码`).toBe('E_VALIDATION')
  expect(hit.message, `${note}：报文必须是中文`).toMatch(CJK)
  const error = errorOf(() => validateSave(saveOf(card, { tree }), card))
  expect(error, `${note}：validateSave 也应当抛`).not.toBeNull()
  expect(error.code).toBe('E_VALIDATION')
}

/** 写入层：把 value 写到 2.5（writable = ['2.5']），返回抛出来的错误 / null */
async function writeRef(value, card = refCard()) {
  const { applyWrite } = await loadEngine()
  const node = { ...nodeOf(card, 'check'), writable: ['2.5'] }
  return errorOf(() => applyWrite({ card, node, tree: treeOf(card), path: '2.5', value }))
}

describe('R1.2 · 顶层源：恰好一个 id', () => {
  it('正控：一个合法 id ⇒ 卡 / 存档 / 写都收', async () => {
    const { saveTreeIssues } = await loadState()
    const { validateSave } = await loadSchema()
    const card = refCard()
    expect(saveTreeIssues(card, treeOf(card)), '存档树干净').toEqual([])
    expect(
      errorOf(() => validateSave(saveOf(card), card)),
      'validateSave 放行',
    ).toBeNull()
    expect(await writeRef('id_2'), '写入放行').toBeNull()
  })

  it('null ⇒ 三条路都拒（ref 没有「空」这一态）', async () => {
    await expectSaveRejects(treeOf(withInitialValue(refCard(), '2.5', null)), 'null')
    const error = await writeRef(null)
    expect(error, '写入层也拒 null').not.toBeNull()
    expect(error.code).toBe('E_VALIDATION')
  })

  it('id 数组（旧多引用形状）⇒ 拒，且不排序 / 不去重 / 不截断', async () => {
    const card = withInitialValue(refCard(), '2.5', ['id_2', 'id_1', 'id_1'])
    const tree = treeOf(card)
    const before = JSON.stringify(card.state.find((item) => item.code === '2').initial['2.5'])
    await expectSaveRejects(tree, 'id 数组')
    expect(
      JSON.stringify(card.state.find((item) => item.code === '2').initial['2.5']),
      '校验失败不改进参（顺序 / 重复 / 长度都不动）',
    ).toBe(before)
    const error = await writeRef(['id_1', 'id_2'])
    expect(error, '写入层也拒 id 数组').not.toBeNull()
    expect(error.code).toBe('E_VALIDATION')
  })

  it('空数组 / 对象 / 数字 / 空串 / 坏 id 形状 ⇒ 都是 E_VALIDATION', async () => {
    for (const value of [[], {}, 7, '', 'abc', 'id_x']) {
      await expectSaveRejects(
        treeOf(withInitialValue(refCard(), '2.5', value)),
        `坏值 ${JSON.stringify(value)}`,
      )
      const error = await writeRef(value)
      expect(error, `写入层也要拒 ${JSON.stringify(value)}`).not.toBeNull()
      expect(error.code).toBe('E_VALIDATION')
    }
  })

  it('不存在的 id ⇒ E_VALIDATION（不是「先收下再投影 null」）', async () => {
    await expectSaveRejects(treeOf(withInitialValue(refCard(), '2.5', 'id_99')), '悬空 id')
    const error = await writeRef('id_99')
    expect(error, '写入层也拒悬空 id').not.toBeNull()
    expect(error.code).toBe('E_VALIDATION')
  })
})

describe('R1.4 · 带子元素的引用：自身值那一格', () => {
  it('2.5.0：id 收，null 拒', async () => {
    const { saveTreeIssues } = await loadState()
    expect(saveTreeIssues(refChildCard(), treeOf(refChildCard())), '正控：合法 id').toEqual([])
    const broken = withInitialValue(refChildCard(), '2.5.0', null)
    expect(saveTreeIssues(broken, treeOf(broken)), 'null 不是指针').not.toHaveLength(0)
  })
})

describe('R2.2 · 嵌套源的值形状', () => {
  it('{ scope, id } 且 scope 长度 = 层数 ⇒ 收（正控）', async () => {
    const { saveTreeIssues } = await loadState()
    const card = nestedBagCard()
    expect(saveTreeIssues(card, treeOf(card))).toEqual([])
  })

  it('scope 少一层 / 多一层 ⇒ E_VALIDATION', async () => {
    const { saveTreeIssues } = await loadState()
    const card = nestedBagCard()
    for (const scope of [[], ['id_1', 'id_1']]) {
      const tree = { ...treeOf(card), 2.8: { scope, id: 'id_1' } }
      expect(saveTreeIssues(card, tree), `scope=${JSON.stringify(scope)} 应当被拒`).not.toHaveLength(0)
    }
  })

  it('顶层源不许写成 { scope: [], id }（两种形状不互通）', async () => {
    const error = await writeRef({ scope: [], id: 'id_1' })
    expect(error, '顶层源只收字符串').not.toBeNull()
    expect(error.code).toBe('E_VALIDATION')
  })
})

describe('R1.2 · 筛选条件（§8.1 / §8.2）', () => {
  it('满足筛选的 id 正常写；筛选不改源 item', async () => {
    expect(await writeRef('id_2'), '斗篷（可手持 = 是）满足筛选').toBeNull()
    const failing = await writeRef('id_3')
    expect(failing, '银币（可手持 = 否）不满足筛选 ⇒ 拒').not.toBeNull()
    expect(failing.code).toBe('E_VALIDATION')
    expect(bagItems(), '正控：源数组没被动过').toHaveLength(3)
  })

  it('item 级引用（2.6.1）也按同一把尺判筛选外的目标存在性', async () => {
    const { applyWrite } = await loadEngine()
    const card = refCard()
    const node = { ...nodeOf(card, 'check'), writable: ['2.6.1'] }
    const tree = treeOf(card)
    const error = errorOf(() => applyWrite({ card, node, tree, path: '2.6.1', value: ['id_99', 'id_1'] }))
    expect(error, '不存在的目标 ⇒ 拒').not.toBeNull()
    expect(error.code).toBe('E_VALIDATION')
    expect(elementOf(card, '2.6.1').refSource, '正控：2.6.1 的源是 1.4（顶层数组）').toBe('1.4')
  })
})

describe('R1.2 · 卡 / 存档 / 写三条路同一把尺', () => {
  it('同一组坏值在卡初始值上也被拦（cardIssues 点名 2.5）', async () => {
    const { cardIssues } = await loadState()
    for (const value of [null, ['id_1'], 'id_99']) {
      const card = withInitialValue(refCard(), '2.5', value)
      const issues = cardIssues(card)
      expect(
        issues.some(
          (issue) => issue.code === '2.5' || issue.path === '2.5' || issue.path?.startsWith('2.5.'),
        ),
        `卡初始值 ${JSON.stringify(value)} 应当被拒（实际：${JSON.stringify(issues)}）`,
      ).toBe(true)
      for (const issue of issues) expect(issue.message).toMatch(CJK)
    }
  })

  it('筛选字段定义被改坏 ⇒ 定义层拦（不是值层）', async () => {
    const { cardIssues } = await loadState()
    const card = patchElement(refCard(), '2.5', {
      refFilter: { field: '2.4.2', value: '不是整数' },
    })
    const issues = cardIssues(card, { initial: false })
    expect(issues.some((issue) => issue.code === '2.5')).toBe(true)
  })
})
