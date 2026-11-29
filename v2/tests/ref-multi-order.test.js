/**
 * 阶段 4 补充 · 多引用不再有序（`.team/leader/2026-11-29/阶段4补充-契约.md` §2）。
 *
 * 契约四句话，这一份逐句钉：
 *   · **写入接受任意顺序**，落盘前归一化成 `id_N` 的**数字自然序**（`id_2 < id_10`，不是字典序 `id_10 < id_2`）；
 *   · **读取 / 提示词也按自然序**（存储里乱序的值 —— 旧存档、手改的树 —— 读出来仍是自然序）；
 *   · **单引用不变**（`max = 1` 就是一个 id，没有顺序可言）；
 *   · **重复仍然非法**（去重不是归一化的活）。
 *
 * 为什么自然序不是字典序：`id_10` 在字典序里排在 `id_2` 前面，而它是**后**发出去的编号 ——
 * 用字符串排序等于把「第 10 个」读成「第 2 个之后、第 3 个之前」，顺序仍随编号位数漂。
 * 所以下面用 `id_2` / `id_9` / `id_10` / `id_11` 这种**跨位数**的编号当判据：字典序在这里必红。
 *
 * ⚠️ 数值口径（min / max / 重复 / 坏 id）**一个字都没放宽**：这一票只把「顺序」从语义里拿掉。
 * ⚠️ 这里用夹具卡 `refCard()`，只把 `1.5 角色` 扩到 12 项 —— 判据需要两位数编号。
 */
import { describe, expect, it } from 'vitest'
import {
  lineOf,
  nodeOf,
  partyInitial,
  payloadOf,
  refCard,
  saveOf,
  stateLines,
  treeOf,
  withInitialValue,
} from './support/ref-fixtures.js'
import { loadModule } from './support/load.js'

const loadState = () => loadModule('core/statetree.ts', () => import('../src/core/statetree.ts'))
const loadSchema = () => loadModule('core/schema.ts', () => import('../src/core/schema.ts'))
const loadEngine = () => loadModule('core/engine.ts', () => import('../src/core/engine.ts'))
const loadPrompt = () => loadModule('core/prompt.ts', () => import('../src/core/prompt.ts'))

const CJK = /[\u4e00-\u9fff]/

/** 12 个角色：id_1…id_12（判据要 `id_10` 这种两位数编号才分得出自然序与字典序） */
function twelveChars() {
  return Array.from({ length: 12 }, (_, index) => ({
    id: `id_${index + 1}`,
    '1.5.1': `角色_${index + 1}`,
    '1.5.2': '游侠',
  }))
}

/**
 * 判据卡：`3.2 队伍`（多引用 → `1.5`，2..4）的候选池扩到 12 项，
 * 初始值取 `partyIds`（**故意允许乱序**：顺序不参与合法性，见「存储」那一组）。
 */
function orderCard(partyIds = partyInitial()['3.2']) {
  return withInitialValue(withInitialValue(refCard(), '1.5', twelveChars()), '3.2', partyIds)
}

/** 一次整表写（模型那条路），返回新的 tree */
async function writeAt(card, path, value, tree = treeOf(card)) {
  const { applyWrite } = await loadEngine()
  return applyWrite({ card, node: nodeOf(card, 'check'), tree, path, value })
}

/** 提示词里某个 code 那一行的 JSON */
async function statePayload(card, code, tree = treeOf(card)) {
  const { buildPrompt } = await loadPrompt()
  const prompt = buildPrompt({
    card,
    save: saveOf(card, { tree }),
    node: nodeOf(card, 'check'),
    action: 'ACT',
    outputs: {},
  })
  const line = lineOf(stateLines(prompt), code)
  expect(line, `状态段里应当有 ${code} 那一行（实际：${JSON.stringify(stateLines(prompt))}）`).toBeTruthy()
  return JSON.parse(payloadOf(line))
}

describe('多引用 · 写入归一化成自然序（§2）', () => {
  it('两位数是自然序不是字典序：["id_10","id_2"] ⇒ ["id_2","id_10"]', async () => {
    const card = orderCard()
    expect(
      (await writeAt(card, '3.2', ['id_10', 'id_2']))['3.2'],
      'id_2 编号更小，必须排在 id_10 前',
    ).toEqual(['id_2', 'id_10'])
  })

  it('任意顺序进、自然序落盘：三条款乱序都落成 ["id_1","id_2","id_10"]', async () => {
    const card = orderCard()
    for (const given of [
      ['id_10', 'id_2', 'id_1'],
      ['id_2', 'id_10', 'id_1'],
      ['id_1', 'id_10', 'id_2'],
    ]) {
      expect((await writeAt(card, '3.2', given))['3.2'], `入参 ${JSON.stringify(given)} 的落盘顺序`).toEqual([
        'id_1',
        'id_2',
        'id_10',
      ])
    }
  })

  it('跨位数仍按数字比：["id_11","id_9","id_10"] ⇒ ["id_9","id_10","id_11"]', async () => {
    const card = orderCard()
    expect((await writeAt(card, '3.2', ['id_11', 'id_9', 'id_10']))['3.2']).toEqual([
      'id_9',
      'id_10',
      'id_11',
    ])
  })

  it('单引用不变：2.5 写一个 id 就是一个 id（不是数组、也不套顺序）', async () => {
    const card = refCard()
    const written = await writeAt(card, '2.5', 'id_2')
    expect(written['2.5']).toBe('id_2')
    expect(Array.isArray(written['2.5']), '单引用不许因此变成数组').toBe(false)
  })

  it('归一化不改入参：写 ["id_10","id_2"] 之后，调用方那个数组还是原顺序', async () => {
    const card = orderCard()
    const given = ['id_10', 'id_2']
    expect((await writeAt(card, '3.2', given))['3.2']).toEqual(['id_2', 'id_10'])
    expect(given, '引擎不许原地排序调用方的数组').toEqual(['id_10', 'id_2'])
  })

  it('重复仍然非法：["id_2","id_2"] ⇒ E_VALIDATION（去重不是归一化）', async () => {
    const card = orderCard()
    const tree = treeOf(card)
    let error = null
    try {
      await writeAt(card, '3.2', ['id_2', 'id_2'], tree)
    } catch (cause) {
      error = cause
    }
    expect(error, '重复 id 必须仍被拒').not.toBeNull()
    expect(error.code, '重复是值错').toBe('E_VALIDATION')
    expect(error.message, '报文必须是中文').toMatch(CJK)
    expect(`${error.message} ${JSON.stringify(error.detail ?? {})}`, '要点名重复的那个 id').toContain('id_2')
    expect(tree['3.2'], '失败的写一个字都不改 tree').toEqual(treeOf(card)['3.2'])
  })

  it('数量口径不变：max = 4 写五条仍拒（顺序放开不等于数量放开）', async () => {
    const card = orderCard()
    let thrown = null
    try {
      await writeAt(card, '3.2', ['id_1', 'id_2', 'id_3', 'id_4', 'id_5'])
    } catch (cause) {
      thrown = cause
    }
    expect(thrown, '超过 max 必须仍被拒').not.toBeNull()
    expect(thrown.code).toBe('E_VALIDATION')
  })
})

describe('多引用 · 顺序不参与合法性（存储里乱序也是合法值）', () => {
  it('卡初始值乱序 ⇒ cardIssues 为空（顺序不再是卡的一部分）', async () => {
    const { cardIssues } = await loadState()
    expect(cardIssues(orderCard(['id_10', 'id_2'])), '乱序的初始值是合法卡').toEqual([])
  })

  it('存档树乱序 ⇒ saveTreeIssues 为空、validateSave 不抛', async () => {
    const { saveTreeIssues } = await loadState()
    const { validateSave } = await loadSchema()
    const card = orderCard(['id_2', 'id_10'])
    const tree = { ...treeOf(card), 3.2: ['id_10', 'id_2'] }
    expect(saveTreeIssues(card, tree), '乱序的存档值合法').toEqual([])
    expect(() => validateSave(saveOf(card, { tree }), card), '乱序存档过得了存档校验').not.toThrow()
  })
})

describe('多引用 · 读取 / 提示词按自然序（§2）', () => {
  it('提示词：存档里乱序 ⇒ 投影按自然序（id_2 那条在 id_10 那条前面）', async () => {
    const card = orderCard(['id_2', 'id_10'])
    const tree = { ...treeOf(card), 3.2: ['id_10', 'id_2'] }
    expect(await statePayload(card, '3.2', tree)).toEqual([
      { ['角色名']: '角色_2' },
      { ['角色名']: '角色_10' },
    ])
  })

  it('提示词：卡初始值乱序 ⇒ 同样自然序（读取不看存储的写法）', async () => {
    const card = orderCard(['id_11', 'id_9', 'id_10'])
    expect(await statePayload(card, '3.2')).toEqual([
      { ['角色名']: '角色_9' },
      { ['角色名']: '角色_10' },
      { ['角色名']: '角色_11' },
    ])
  })

  it('单引用读取不受影响：2.5 仍是投影对象（不是数组）', async () => {
    const card = withInitialValue(refCard(), '1.5', twelveChars())
    expect(await statePayload(card, '2.5')).toEqual({ ['物品']: '短剑' })
  })

  it('编辑器那一路的读法同样按自然序：`refIdsOf` 读乱序值 ⇒ 自然序 id 列表', async () => {
    const { refIdsOf } = await loadState()
    const element = refCard().state.find((item) => item.code === '3.2')
    expect(refIdsOf(element, ['id_10', 'id_2']), '读出来的行序也要自然序（不靠界面自己排）').toEqual([
      'id_2',
      'id_10',
    ])
    expect(refIdsOf(element, ['id_3', 'id_1']), '正控：已排好的值原样').toEqual(['id_1', 'id_3'])
  })
})
