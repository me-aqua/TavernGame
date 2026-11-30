/**
 * 阶段 5 · ref 结构改造 · 判据 2：**嵌套源**（`CONTRACT-stage5-ref.md` R2；草案 §5.1 / §4.3）。
 *
 * 源是**静态容器 code**，具体是哪一份实例由值的 `scope` 指定：
 *   · `refSource: '2.4.4'`（`2.4` item 里的数组字段）现在**合法**（旧「嵌套数组不能当源」作废）；
 *   · 值 = `{ scope: string[], id: string }`，`scope.length` = 根到该容器的 item 层数（这里是 1）；
 *   · `scope` 逐层解析、不跨实例串号；任何一层不存在 ⇒ `E_VALIDATION`；
 *   · 投影取目标 item 的 `refFields`（祖先层名字的自动带出属于字典那批，本份不判）。
 *
 * ⚠️ 本份在实现落地前应当是红的（现在是「嵌套源被拒」+「对象值不是 ref 值」）。
 */
import { describe, expect, it } from 'vitest'
import {
  nodeOf,
  nestedSourceCard,
  refCard,
  saveOf,
  treeOf,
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

/** 状态段里 `2.8` 那一行的投影（JSON 解析后） */
async function projectionOf(card) {
  const { buildPrompt } = await loadPrompt()
  const prompt = buildPrompt({
    card,
    save: saveOf(card),
    node: nodeOf(card, 'check'),
    action: 'ACT',
    outputs: {},
  })
  const block = prompt.split('\n\n').find((part) => part.startsWith('<世界状态树>'))
  expect(block, '状态段应当存在').toBeTruthy()
  const line = block.split('\n').find((item) => item.startsWith('- 2.8「'))
  expect(line, `状态段里应当有 2.8 那一行`).toBeTruthy()
  return JSON.parse(line.slice(line.indexOf('：') + 1))
}

/** 树里换掉 2.8 的值，并期望它被拒 */
async function expectValueRejects(value, note) {
  const { saveTreeIssues } = await loadState()
  const card = nestedSourceCard()
  const tree = withTreeValue(treeOf(card), '2.8', value)
  const issues = saveTreeIssues(card, tree)
  const hit = issues.find((issue) => issue.code === '2.8' || issue.path === '2.8')
  expect(hit, `${note}：应当被拒（实际：${JSON.stringify(issues)}）`).toBeTruthy()
  expect(hit.errorCode, `${note}：错误码`).toBe('E_VALIDATION')
  expect(hit.message, `${note}：报文必须是中文`).toMatch(CJK)
  return hit
}

describe('R2.1 · 嵌套容器是合法引用源', () => {
  it('嵌套数组当源：定义层干净（旧规则作废）', async () => {
    const { cardIssues } = await loadState()
    const card = nestedSourceCard()
    expect(cardIssues(card, { initial: false }), '嵌套源定义应当干净').toEqual([])
  })

  it('整卡（含初始值）也干净：值形状 { scope, id } 被接受', async () => {
    const { cardIssues } = await loadState()
    const { validateCard } = await loadSchema()
    const card = nestedSourceCard()
    expect(cardIssues(card), '卡 + 初始值都应当干净').toEqual([])
    expect(
      errorOf(() => validateCard(card)),
      'validateCard 应当放行',
    ).toBeNull()
  })
})

describe('R2.2 / R2.3 · 值形状与 scope 长度', () => {
  it('嵌套源的值是 { scope, id }，scope 长度 = 外层 item 层数', async () => {
    const { saveTreeIssues } = await loadState()
    const { validateSave } = await loadSchema()
    const card = nestedSourceCard()
    expect(saveTreeIssues(card, treeOf(card)), '合法嵌套引用 ⇒ 干净').toEqual([])
    expect(
      errorOf(() => validateSave(saveOf(card), card)),
      'validateSave 应当放行',
    ).toBeNull()
  })

  it('顶层源不许写成 { scope: [], id }（两种形状不互通）', async () => {
    const { saveTreeIssues } = await loadState()
    const card = refCard()
    const tree = withTreeValue(treeOf(card), '2.5', { scope: [], id: 'id_1' })
    const issues = saveTreeIssues(card, tree)
    expect(issues.some((issue) => issue.code === '2.5' || issue.path === '2.5')).toBe(true)
  })

  it('scope 长度不符（[] / 两格）⇒ E_VALIDATION', async () => {
    await expectValueRejects({ scope: [], id: 'id_2' }, 'scope 少一层')
    await expectValueRejects({ scope: ['id_1', 'id_1'], id: 'id_2' }, 'scope 多一层')
  })
})

describe('R2.4 / R2.5 · 逐层解析', () => {
  it('scope 里的 item 不存在 ⇒ E_VALIDATION 点名 2.8', async () => {
    const hit = await expectValueRejects({ scope: ['id_99'], id: 'id_2' }, 'scope 指向不存在的 item')
    expect(hit.message, '报文要点名那个不存在的 id').toContain('id_99')
  })

  it('最终 id 不在选中的实例里 ⇒ E_VALIDATION', async () => {
    await expectValueRejects({ scope: ['id_1'], id: 'id_99' }, '内袋 item 不存在')
  })

  it('同名 id 按实例解析，不跨实例串号', async () => {
    const card = nestedSourceCard()
    const second = withTreeValue(treeOf(card), '2.8', { scope: ['id_3'], id: 'id_1' })
    const { saveTreeIssues } = await loadState()
    expect(saveTreeIssues(card, second), 'id_3 的内袋也有 id_1，应当按实例解析').toEqual([])
    expect(await projectionOf(card), 'id_1 的内袋 id_2 = 绷带').toEqual({ 物品: '绷带' })
    const { buildPrompt } = await loadPrompt()
    const prompt = buildPrompt({
      card,
      save: saveOf(card, { tree: second }),
      node: nodeOf(card, 'check'),
      action: 'ACT',
      outputs: {},
    })
    const block = prompt.split('\n\n').find((part) => part.startsWith('<世界状态树>'))
    const line = block.split('\n').find((item) => item.startsWith('- 2.8「'))
    expect(JSON.parse(line.slice(line.indexOf('：') + 1)), 'id_3 的内袋 id_1 = 火绒').toEqual({
      ['物品']: '火绒',
    })
  })
})

describe('R2.6 · 投影只取目标 item 的 refFields', () => {
  it('投影：按 refFields 投出目标 item 的字段', async () => {
    expect(await projectionOf(nestedSourceCard())).toEqual({ 物品: '绷带' })
  })
})

describe('R2.7 · 删除沿 scope 检查', () => {
  it('删 scope 里的 item ⇒ 拒绝并点名 2.8；删无关 item ⇒ 成功', async () => {
    const { applyWrite } = await loadEngine()
    const card = nestedSourceCard()
    const node = { ...nodeOf(card, 'check'), writable: ['2.4'] }
    // 夹具的默认 2.8 指向 id_1 的内袋 id_2；而 2.5 也指着 id_1 ⇒ 删 id_1 会先撞 2.5。
    // 这一条要单独钉「scope 链上」：把 2.8 指到**没被其他 ref 引用的**外层 item id_4 的内袋，
    // 删 id_4 时唯一会坏的就是 2.8。
    const tree = withTreeValue(treeOf(card), '2.8', { scope: ['id_4'], id: 'id_1' })
    const blocked = errorOf(() => applyWrite({ card, node, tree, path: '2.4', id: 'id_4', delete: true }))
    expect(blocked, 'scope 里的 item 被 2.8 依赖 ⇒ 不能删').not.toBeNull()
    expect(blocked.code).toBe('E_VALIDATION')
    expect(blocked.message, '报文要点名那个引用者').toContain('2.8')
    const written = applyWrite({ card, node, tree, path: '2.4', id: 'id_3', delete: true })
    expect(
      written['2.4'].map((item) => item.id),
      '没被引用的 item 可以删',
    ).toEqual(['id_1', 'id_2', 'id_4'])
  })
})
