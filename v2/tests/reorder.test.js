/**
 * 编辑器拖拽排序（契约：`.team/leader/2026-11-29/拖拽排序-契约.md`）· 第 2 关判据。
 *
 * API 假设（第 2 关的接口约定；实现落别处就改这一行 import）：
 *   `src/core/reorder.ts` 导出
 *   `reorderState(card, sourceCode, targetCode, placement)` · `reorderPrompt(card, sourceId, targetId, placement)`，
 *   `placement ∈ 'before' | 'after'`；成功返回**新卡**，失败抛中文 `E_VALIDATION` 且入参一个字不变。
 *
 * 这一份钉四件事：
 *   1. **同父兄弟换序**：按新顺序重编号 1..n，被拖的整棵子树 code 一起改；
 *   2. **引用同步**：initial 键（含数组 item 的字段键）、`reads` / `writable`、
 *      `refSource` / `refFields` / `refFilter.field`；`readsUpstream` 是节点 id，**不跟着改**；
 *   3. **拒绝**：跨父 / 跨根 / 自己拖自己 / 目标不存在 / 目标是自己的子孙 / 动时间或开场、
 *      或把别的行塞到固定第一位的前面 —— 一律中文 `E_VALIDATION`；
 *   4. **零写入**：失败时入参逐字不变，成功时也不许就地改入参；
 *   5. **字典模板字段**：键元素 `<D>.0` 固定第一（不是拖源、也不能被插到前面），
 *      模板字段 `<D>.1..n` 互相换序；条目值 / `reads` / `writable` / `refFields` / `refFilter.field` 跟着映射。
 */
import { describe, expect, it } from 'vitest'
import {
  dictionaryReorderCard,
  dragCard,
  promptCard,
  rootsCard,
  textSiblingsCard,
} from './support/reorder-fixtures.js'
import { loadModule } from './support/load.js'

const loadReorder = () => loadModule('core/reorder.ts', () => import('../src/core/reorder.ts'))
const loadSchema = () => loadModule('core/schema.ts', () => import('../src/core/schema.ts'))
const loadStateIssues = () => loadModule('core/state-issues.ts', () => import('../src/core/state-issues.ts'))

const CJK = /[\u4e00-\u9fff]/

/** 深拷贝：判「入参一个字都没改」用 */
const clone = (value) => JSON.parse(JSON.stringify(value))

/** 抓一个同步调用抛出的错误（没抛就是 `null`） */
function errorOf(run) {
  try {
    run()
    return null
  } catch (cause) {
    return cause
  }
}

/** 断言一次调用被拒：错误码 `E_VALIDATION`、消息是中文 */
function expectInvalid(run, note) {
  const error = errorOf(run)
  expect(error, `${note}：必须抛错`).not.toBeNull()
  expect(error.code, `${note}：错误码`).toBe('E_VALIDATION')
  expect(error.message, `${note}：错误消息必须是中文`).toMatch(CJK)
}

/** 按 name 找元素（code 换序后会变，name 不变） */
function elementNamed(card, name) {
  return card.state.find((item) => item.name === name)
}

/** 按 code 取根元素的 initial 表 */
function initialOf(card, code) {
  return card.state.find((item) => item.code === code).initial
}

/** 「code:name」整表：一次断言同时钉住显示顺序与重编号 */
function codeAndName(card) {
  return card.state.map((item) => `${item.code}:${item.name}`)
}

describe('reorderState：同父兄弟换序（契约 · 左栏）', () => {
  it('文字兄弟拖到目标前面：重编号 1..n，初始值 / reads / writable 跟着映射', async () => {
    const { reorderState } = await loadReorder()
    const card = textSiblingsCard()
    const before = clone(card)

    const next = reorderState(card, '1.3', '1.1', 'before')

    expect(next, '成功必须返回一张新卡').not.toBe(card)
    expect(codeAndName(next), 'c 拖到最前，三兄弟按新顺序拿 1..3').toEqual([
      '0:time',
      '1:root',
      '1.1:c',
      '1.2:a',
      '1.3:b',
    ])
    expect(initialOf(next, '1'), '值跟着元素走（.0 自身值不动）').toEqual({
      '1.0': '',
      1.1: 'C',
      1.2: 'A',
      1.3: 'B',
    })
    expect(next.chain[1].reads, 'reads 里的 code 跟着映射').toEqual(['1.2', '1.3', '1.1'])
    expect(next.chain[1].writable, 'writable 里的 code 跟着映射').toEqual(['1.2', '1.3', '1.1'])
    expect(next.chain[2].readsUpstream, 'readsUpstream 是节点 id，不许跟着 code 改').toEqual(['check'])
    expect(card, '入参卡一个字都不许改').toEqual(before)
  })

  it('文字兄弟拖到目标后面：同一批兄弟、另一份顺序（before / after 是两个落点）', async () => {
    const { reorderState } = await loadReorder()
    const card = textSiblingsCard()

    const next = reorderState(card, '1.3', '1.1', 'after')

    expect(codeAndName(next)).toEqual(['0:time', '1:root', '1.1:a', '1.2:c', '1.3:b'])
    expect(initialOf(next, '1')).toEqual({ '1.0': '', 1.1: 'A', 1.2: 'C', 1.3: 'B' })
    expect(next.chain[1].reads).toEqual(['1.1', '1.3', '1.2'])
  })

  it('拖整棵子树：2.4 → 2.1 时字段 2.4.1 / 2.4.2 → 2.1.1 / 2.1.2，数组 item 键与 ref 三个格子一起改', async () => {
    const { reorderState } = await loadReorder()
    const { validateCard } = await loadSchema()
    const card = dragCard()
    const before = clone(card)

    const next = reorderState(card, '2.4', '2.1', 'before')

    expect(codeAndName(next), '背包连同两个字段一起挪到最前，其余兄弟顺次后移').toEqual([
      '0:time',
      '1:world',
      '1.1:area',
      '1.2:weather',
      '2:player',
      '2.1:bag',
      '2.1.1:item',
      '2.1.2:count',
      '2.2:hero',
      '2.3:note',
      '2.4:picked',
    ])
    expect(initialOf(next, '2'), 'initial 的键（含数组 item 的字段键）按同一张映射表改名').toEqual({
      '2.0': '',
      2.1: [{ id: 'id_1', '2.1.1': 'SWORD', '2.1.2': 1 }],
      2.2: 'HERO',
      2.3: 'NOTE',
      2.4: 'id_1',
    })
    expect(next.chain[1].reads).toEqual(['1.1', '1.2', '2.2', '2.3', '2.4', '2.1', '2.1.1'])
    expect(next.chain[1].writable).toEqual(['1.1', '1.2', '2.2', '2.3', '2.4', '2.1'])

    const ref = elementNamed(next, 'picked')
    expect(ref.code).toBe('2.4')
    expect(ref.refSource, 'refSource 指向改名后的数组').toBe('2.1')
    expect(ref.refFields, 'refFields 指向改名后的字段').toEqual(['2.1.1'])
    expect(ref.refFilter, 'refFilter.field 改名、value 不动').toEqual({ field: '2.1.2', value: 1 })

    expect(() => validateCard(next), '换序后的卡必须仍然合法（引用与 item 键一致）').not.toThrow()
    expect(card, '入参卡一个字都不许改').toEqual(before)
  })

  it('其它根兄弟也能换序：3 拖到 1 前面 ⇒ 根重编号 1..n，时间 0 不动', async () => {
    const { reorderState } = await loadReorder()
    const { validateCard } = await loadSchema()
    const card = rootsCard()
    const before = clone(card)

    const next = reorderState(card, '3', '1', 'before')

    expect(codeAndName(next)).toEqual(['0:time', '1:three', '2:one', '3:two'])
    expect(initialOf(next, '1')).toEqual({ 1: 'THREE' })
    expect(initialOf(next, '2')).toEqual({ 2: 'ONE' })
    expect(initialOf(next, '3')).toEqual({ 3: 'TWO' })
    expect(next.chain[1].reads).toEqual(['2', '3', '1'])
    expect(next.chain[1].writable).toEqual(['2', '3', '1'])
    expect(() => validateCard(next), '根重编号后仍是合法卡').not.toThrow()
    expect(card).toEqual(before)
  })

  it('把别的根拖到时间后面是允许的：时间仍占 0，后面的根重编号', async () => {
    const { reorderState } = await loadReorder()
    const next = reorderState(rootsCard(), '2', '0', 'after')

    expect(codeAndName(next)).toEqual(['0:time', '1:two', '2:one', '3:three'])
    expect(initialOf(next, '1')).toEqual({ 1: 'TWO' })
    expect(initialOf(next, '2')).toEqual({ 2: 'ONE' })
    expect(initialOf(next, '3')).toEqual({ 3: 'THREE' })
    expect(next.chain[1].reads).toEqual(['2', '1', '3'])
  })
})

describe('reorderState：字典模板字段换序（键元素 .0 固定第一）', () => {
  it('1.1 拖到 1.2 后面：1.0 仍第一，old 1.2 → 1.1 / old 1.1 → 1.2，条目值跟着换', async () => {
    const { reorderState } = await loadReorder()
    const { cardIssues } = await loadStateIssues()
    const card = dictionaryReorderCard()
    const before = clone(card)

    const next = reorderState(card, '1.1', '1.2', 'after')

    expect(next, '成功必须返回一张新卡').not.toBe(card)
    expect(codeAndName(next), '键 1.0 仍第一；old 1.2 拿 1.1、old 1.1 拿 1.2、old 1.3 不动').toEqual([
      '0:time',
      '1:role',
      '1.0:roleName',
      '1.1:age',
      '1.2:gender',
      '1.3:note',
      '2:world',
      '2.1:picked',
    ])
    expect(initialOf(next, '1'), '每条 entry 的字段值按同一张映射表换位（键值与 id 不动）').toEqual({
      1: [
        { id: 'id_1', '1.0': 'ALPHA', 1.1: 26, 1.2: 'F', 1.3: 'X' },
        { id: 'id_2', '1.0': 'BETA', 1.1: 40, 1.2: 'M', 1.3: 'Y' },
      ],
    })
    expect(elementNamed(next, 'roleName'), '键元素自己的 code / 类型 / 名字都不动').toMatchObject({
      code: '1.0',
      type: 'text',
      name: 'roleName',
    })
    expect(next.chain[1].reads, 'reads 里的模板字段跟着映射').toEqual(['1.2', '1.1', '1.3', '2.1'])
    expect(next.chain[1].writable).toEqual(['1.2'])

    const ref = elementNamed(next, 'picked')
    expect(ref.refSource, 'refSource 指向字典容器本身，不参与重编号').toBe('1')
    expect(ref.refFields, 'refFields 跟着映射').toEqual(['1.2'])
    expect(ref.refFilter, 'refFilter.field 跟着映射、value 不动').toEqual({ field: '1.1', value: 26 })

    expect(cardIssues(next), '换序后的卡必须仍然合法（键序 / 条目形状 / 引用都对得上）').toEqual([])
    expect(card, '入参卡一个字都不许改').toEqual(before)
  })

  it('键元素 1.0 不能当拖源、也不能被插到前面：中文 E_VALIDATION 且零写入', async () => {
    const { reorderState } = await loadReorder()
    const card = dictionaryReorderCard()
    const before = clone(card)

    for (const [source, target, placement, note] of [
      ['1.0', '1.1', 'after', '键元素当拖源（后）'],
      ['1.0', '1.1', 'before', '键元素当拖源（前）'],
      ['1.1', '1.0', 'before', '把模板字段插到键元素前面'],
      ['1.3', '1.0', 'before', '把最后一个模板字段插到键元素前面'],
    ]) {
      expectInvalid(() => reorderState(card, source, target, placement), note)
    }
    expect(card, '被拒时一个字节都不写').toEqual(before)
  })

  it('落到键元素 1.0 后面：插到模板字段最前（1.0 仍第一），条目值跟着换', async () => {
    const { reorderState } = await loadReorder()
    const { cardIssues } = await loadStateIssues()
    const card = dictionaryReorderCard()

    const next = reorderState(card, '1.3', '1.0', 'after')

    expect(codeAndName(next), 'old 1.3 拿 1.1，old 1.1 / 1.2 顺次后移').toEqual([
      '0:time',
      '1:role',
      '1.0:roleName',
      '1.1:note',
      '1.2:gender',
      '1.3:age',
      '2:world',
      '2.1:picked',
    ])
    expect(initialOf(next, '1')).toEqual({
      1: [
        { id: 'id_1', '1.0': 'ALPHA', 1.1: 'X', 1.2: 'F', 1.3: 26 },
        { id: 'id_2', '1.0': 'BETA', 1.1: 'Y', 1.2: 'M', 1.3: 40 },
      ],
    })
    expect(elementNamed(next, 'picked').refFilter).toEqual({ field: '1.3', value: 26 })
    expect(cardIssues(next), '插到模板字段最前之后仍是合法卡').toEqual([])
  })
})

describe('reorderState：拒绝且零写入', () => {
  it('时间 0 是固定第一位：不能拖它，也不能把别的行塞到它前面', async () => {
    const { reorderState } = await loadReorder()
    const card = dragCard()
    const before = clone(card)

    for (const [source, target, placement, note] of [
      ['0', '1', 'before', '拖时间本身'],
      ['0', '2', 'after', '拖时间本身（另一个落点）'],
      ['1', '0', 'before', '把 1 塞到时间前面'],
      ['2', '0', 'before', '把 2 塞到时间前面'],
    ]) {
      expectInvalid(() => reorderState(card, source, target, placement), note)
    }
    expect(card, '被拒时一个字节都不写').toEqual(before)
  })

  it('跨父 / 跨根被拒（只许同父同级）', async () => {
    const { reorderState } = await loadReorder()
    const card = dragCard()
    const before = clone(card)

    for (const [source, target, placement, note] of [
      ['2.1', '2.4.1', 'before', '2.1 的父是 2，2.4.1 的父是 2.4'],
      ['2.4.1', '2.1', 'after', '反向同理'],
      ['1.1', '2.1', 'before', '不同根'],
      ['2', '1.1', 'after', '根不能拖进另一棵子树'],
    ]) {
      expectInvalid(() => reorderState(card, source, target, placement), note)
    }
    expect(card).toEqual(before)
  })

  it('自己拖自己 / 目标不存在被拒', async () => {
    const { reorderState } = await loadReorder()
    const card = dragCard()
    const before = clone(card)

    for (const [source, target, placement, note] of [
      ['2.1', '2.1', 'before', '自己拖自己（前）'],
      ['2.1', '2.1', 'after', '自己拖自己（后）'],
      ['2.1', '9', 'before', '目标不存在'],
      ['2.1', '2.9', 'after', '目标不存在（同父下的空号）'],
    ]) {
      expectInvalid(() => reorderState(card, source, target, placement), note)
    }
    expect(card).toEqual(before)
  })

  it('目标在自己的子孙里被拒（不能把一行拖进它自己的子树）', async () => {
    const { reorderState } = await loadReorder()
    const card = dragCard()
    const before = clone(card)

    for (const [source, target, placement] of [
      ['2.4', '2.4.1', 'before'],
      ['2.4', '2.4.2', 'after'],
    ]) {
      expectInvalid(() => reorderState(card, source, target, placement), `${source} → ${target}`)
    }
    expect(card).toEqual(before)
  })
})

describe('reorderPrompt：右栏换序（契约 · 右栏）', () => {
  it('普通提示词拖到目标前面：id 与内容都不变，只是顺序变了', async () => {
    const { reorderPrompt } = await loadReorder()
    const card = promptCard()
    const before = clone(card)

    const next = reorderPrompt(card, 'pr3', 'pr1', 'before')

    expect(next, '成功必须返回一张新卡').not.toBe(card)
    expect(next.prompts.map((prompt) => prompt.id)).toEqual(['opening', 'pr3', 'pr1', 'pr2'])
    expect(next.prompts).toEqual([
      { id: 'opening', title: 'opening', body: '' },
      { id: 'pr3', title: 'lore', body: 'BODY_THREE' },
      { id: 'pr1', title: 'tone', body: 'BODY_ONE' },
      { id: 'pr2', title: 'style', body: 'BODY_TWO' },
    ])
    expect(next.state, '换序提示词不动状态树').toEqual(card.state)
    expect(next.chain, '换序提示词不动工作流').toEqual(card.chain)
    expect(card, '入参卡一个字都不许改').toEqual(before)
  })

  it('普通提示词拖到目标后面：另一份顺序', async () => {
    const { reorderPrompt } = await loadReorder()
    const next = reorderPrompt(promptCard(), 'pr1', 'pr2', 'after')
    expect(next.prompts.map((prompt) => prompt.id)).toEqual(['opening', 'pr2', 'pr1', 'pr3'])
  })

  it('拖到开场后面是允许的：开场仍第一，块内容原样', async () => {
    const { reorderPrompt } = await loadReorder()
    const next = reorderPrompt(promptCard(), 'pr3', 'opening', 'after')

    expect(next.prompts.map((prompt) => prompt.id)).toEqual(['opening', 'pr3', 'pr1', 'pr2'])
    expect(next.prompts[0]).toEqual({ id: 'opening', title: 'opening', body: '' })
  })

  it('开场不能拖：无论落在哪里都拒绝', async () => {
    const { reorderPrompt } = await loadReorder()
    const card = promptCard()
    const before = clone(card)

    for (const [target, placement, note] of [
      ['pr2', 'before', '把开场拖到 pr2 前面'],
      ['pr2', 'after', '把开场拖到 pr2 后面'],
    ]) {
      expectInvalid(() => reorderPrompt(card, 'opening', target, placement), note)
    }
    expect(card, '被拒时一个字节都不写').toEqual(before)
  })

  it('不能把别的块塞到开场前面：开场固定第一位', async () => {
    const { reorderPrompt } = await loadReorder()
    const card = promptCard()
    const before = clone(card)

    for (const [source, note] of [
      ['pr2', '把 pr2 塞到开场前面'],
      ['pr3', '把 pr3 塞到开场前面'],
    ]) {
      expectInvalid(() => reorderPrompt(card, source, 'opening', 'before'), note)
    }
    expect(card).toEqual(before)
  })

  it('自己拖自己 / 目标不存在被拒', async () => {
    const { reorderPrompt } = await loadReorder()
    const card = promptCard()
    const before = clone(card)

    for (const [source, target, placement, note] of [
      ['pr1', 'pr1', 'before', '自己拖自己'],
      ['pr1', 'pr9', 'after', '目标不存在'],
    ]) {
      expectInvalid(() => reorderPrompt(card, source, target, placement), note)
    }
    expect(card).toEqual(before)
  })
})
