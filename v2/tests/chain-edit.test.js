/**
 * 工作流节点增删排序（`.team/leader/2026-11-30/阶段6-工作流节点-契约.md`）· 第 2 关判据。
 *
 * API（契约 §3 / §4.1 / §4.2；实现落别处就改这一行 import）：
 *   `src/core/chain-edit.ts` 导出
 *   `addNormalNode(card) -> { card, node }`
 *   `removeChainNode(card, nodeId) -> Card`
 *   `reorderChainNode(card, sourceId, targetId, placement) -> { card, removedUpstream }`
 * 成功都返回**新卡**，入参一个字都不许改；非法动链抛中文错误。
 *
 * 这一份钉四件事：
 *   1. **新增**：插在 output 前、默认字段逐字符合契约、id 唯一且取未用的最小编号；
 *   2. **删除**：链少一个、每个节点的 `readsUpstream` 里该 id 被清掉、time / output 拒绝删；
 *   3. **换序**：time / normal 任意换序、output 不是拖源也不是落点、失效上游自动清掉并报数、
 *      节点字段一个都不动；
 *   4. **硬约束**：time / output 各恰好一个、output 必须最后 —— `cardIssues` 与 `validateCard`
 *      都给 `E_CHAIN`（§2.1 C2 / C3 / C4）。
 */
import { describe, expect, it } from 'vitest'
import { makeCard, makeNode } from './support/fixtures.js'
import { loadModule } from './support/load.js'

const loadChainEdit = () => loadModule('core/chain-edit.ts', () => import('../src/core/chain-edit.ts'))
const loadIssues = () => loadModule('core/state-issues.ts', () => import('../src/core/state-issues.ts'))
const loadSchema = () => loadModule('core/schema.ts', () => import('../src/core/schema.ts'))

const CJK = /[\u4e00-\u9fff]/

/** 深拷贝：判「入参一个字都没改」用 */
const clone = (value) => JSON.parse(JSON.stringify(value))

/** 链上的 id，按数组顺序 */
const ids = (card) => card.chain.map((node) => node.id)

/** 抓一个同步调用抛出的错误（没抛就是 `null`） */
function errorOf(run) {
  try {
    run()
    return null
  } catch (cause) {
    return cause
  }
}

/** 断言一次调用被拒：必须抛错、消息是中文 */
function expectRejected(run, note) {
  const error = errorOf(run)
  expect(error, `${note}：必须抛错`).not.toBeNull()
  expect(error.message, `${note}：错误消息必须是中文`).toMatch(CJK)
  return error
}

/**
 * 换序用的卡：`a` / `b` 两条普通节点都读 `time`，output 读 `a` + `b`。
 * 把 `time` 拖到 `b` 后面 ⇒ a、b 对 time 的读取都失效（清 2 条），output 的两条仍然合法。
 */
function upstreamCard() {
  return makeCard({
    chain: [
      makeNode('time', 'time', { writable: ['0'], prompt: 'P_TIME' }),
      makeNode('a', 'normal', { reads: ['1'], readsUpstream: ['time'], prompt: 'P_A' }),
      makeNode('b', 'normal', { reads: ['2'], readsUpstream: ['time', 'a'], prompt: 'P_B' }),
      makeNode('output', 'output', { readsUpstream: ['a', 'b'], historyTurns: 3, prompt: 'P_OUT' }),
    ],
  })
}

/** 三节点链：第 2 个普通节点用给定 id（C6：id 非空且唯一） */
function idCard(id) {
  return makeCard({
    chain: [
      makeNode('time', 'time', { reads: ['pr1'], writable: ['0'] }),
      makeNode(id, 'normal', { reads: ['1'], writable: ['2'] }),
      makeNode('output', 'output', { reads: ['pr1'] }),
    ],
  })
}

describe('新增普通节点（契约 §3.1）', () => {
  it('链长度 +1、插在 output 前、默认字段逐字符合契约、入参不变', async () => {
    const { addNormalNode } = await loadChainEdit()
    const { validateCard } = await loadSchema()
    const card = makeCard()
    const before = clone(card)

    const { card: next, node } = addNormalNode(card)

    expect(next, '成功必须返回一张新卡').not.toBe(card)
    expect(ids(next), '新节点插在 output 前一个位置').toEqual(['time', 'check', 'extra', 'node-1', 'output'])
    expect(next.chain.at(-2)).toEqual(node)
    expect(node, '新节点的默认字段（契约 §3.1 的 JSON）').toEqual({
      id: 'node-1',
      type: 'normal',
      name: '新节点',
      reads: [],
      writable: [],
      readsUpstream: [],
      historyTurns: 0,
      retryCount: 0,
      prompt: '',
    })
    expect(card, '入参卡一个字都不许改').toEqual(before)
    expect(() => validateCard(next), '新增后的链仍满足硬约束').not.toThrow()
  })

  it('连续新增：id 唯一，且取当前链上未用的最小编号', async () => {
    const { addNormalNode } = await loadChainEdit()

    const first = addNormalNode(makeCard())
    const second = addNormalNode(first.card)
    expect(first.node.id).toBe('node-1')
    expect(second.node.id).toBe('node-2')
    expect(ids(second.card)).toEqual(['time', 'check', 'extra', 'node-1', 'node-2', 'output'])

    // 链上已经有 node-2 ⇒ 先补 node-1；再新增 ⇒ node-3
    const gap = makeCard({
      chain: [
        makeNode('time', 'time', { writable: ['0'] }),
        makeNode('node-2', 'normal'),
        makeNode('output', 'output', { readsUpstream: ['node-2'] }),
      ],
    })
    const filled = addNormalNode(gap)
    expect(filled.node.id, '未用的最小编号是 1').toBe('node-1')
    expect(addNormalNode(filled.card).node.id, '1 用掉了 → 3').toBe('node-3')
  })

  it('只有 time + output 的链：新节点也插在 output 前面', async () => {
    const { addNormalNode } = await loadChainEdit()
    const card = makeCard({
      chain: [makeNode('time', 'time', { writable: ['0'] }), makeNode('output', 'output')],
    })

    expect(ids(addNormalNode(card).card)).toEqual(['time', 'node-1', 'output'])
  })
})

describe('删除普通节点（契约 §3.2）', () => {
  it('链少一个、每个节点的 readsUpstream 里该 id 被清掉、入参不变', async () => {
    const { removeChainNode } = await loadChainEdit()
    const { validateCard } = await loadSchema()
    const card = upstreamCard()
    const before = clone(card)

    const next = removeChainNode(card, 'a')

    expect(next, '成功必须返回一张新卡').not.toBe(card)
    expect(ids(next)).toEqual(['time', 'b', 'output'])
    expect(
      next.chain.find((node) => node.id === 'b').readsUpstream,
      '删掉的上游从 readsUpstream 里消失',
    ).toEqual(['time'])
    expect(next.chain.find((node) => node.id === 'output').readsUpstream).toEqual(['b'])
    expect(next.chain.find((node) => node.id === 'time').readsUpstream).toEqual([])
    expect(card, '入参卡一个字都不许改').toEqual(before)
    expect(() => validateCard(next), '删完的链仍然合法').not.toThrow()
  })

  it('不动 reads / writable（它是状态权限，不是节点身份）', async () => {
    const { removeChainNode } = await loadChainEdit()
    const card = upstreamCard()

    const next = removeChainNode(card, 'a')

    const before = card.chain.find((node) => node.id === 'b')
    const after = next.chain.find((node) => node.id === 'b')
    expect(after.reads, 'reads 是状态权限，不是节点身份').toEqual(before.reads)
    expect(after.writable).toEqual(before.writable)
    expect(after.prompt).toEqual(before.prompt)
    expect(after.historyTurns).toBe(before.historyTurns)
    expect(after.type).toBe(before.type)
  })

  it('time / output 不能删：中文错误、数据层也拒绝、入参不变', async () => {
    const { removeChainNode } = await loadChainEdit()
    for (const nodeId of ['time', 'output']) {
      const card = makeCard()
      const before = clone(card)
      const error = expectRejected(() => removeChainNode(card, nodeId), `删 ${nodeId}`)
      expect(error.code, `删 ${nodeId}：链的规矩坏了 ⇒ E_CHAIN`).toBe('E_CHAIN')
      expect(card, `删 ${nodeId}：入参一个字都不许改`).toEqual(before)
    }
  })
})

describe('拖拽换序（契约 §4.1 / §4.2）', () => {
  it('time 拖到 normal 后面：顺序变、output 仍最后、节点字段逐个不变、入参不变', async () => {
    const { reorderChainNode } = await loadChainEdit()
    const { validateCard } = await loadSchema()
    const card = makeCard()
    const before = clone(card)

    const { card: next, removedUpstream } = reorderChainNode(card, 'time', 'check', 'after')

    expect(next, '成功必须返回一张新卡').not.toBe(card)
    expect(ids(next)).toEqual(['check', 'time', 'extra', 'output'])
    expect(removedUpstream, '这次换序没有失效上游').toBe(0)
    expect(next.chain.at(-1).id).toBe('output')
    for (const node of card.chain) {
      expect(
        next.chain.find((item) => item.id === node.id),
        `节点 ${node.id} 的字段不许被换序改掉`,
      ).toEqual(node)
    }
    expect(card, '入参卡一个字都不许改').toEqual(before)
    expect(() => validateCard(next)).not.toThrow()
  })

  it('normal 之间换序：before / after 是两个落点', async () => {
    const { reorderChainNode } = await loadChainEdit()
    const card = makeCard()

    expect(ids(reorderChainNode(card, 'extra', 'time', 'before').card)).toEqual([
      'extra',
      'time',
      'check',
      'output',
    ])
    expect(ids(reorderChainNode(card, 'check', 'extra', 'after').card)).toEqual([
      'time',
      'extra',
      'check',
      'output',
    ])
  })

  it('output 不是拖源、也不是落点：拖它 / 拖到它上面都拒绝，链不动', async () => {
    const { reorderChainNode } = await loadChainEdit()
    const card = makeCard()
    const before = clone(card)
    const attempts = [
      ['output', 'check', 'before'],
      ['output', 'time', 'after'],
      ['time', 'output', 'after'],
      ['check', 'output', 'before'],
    ]

    for (const [sourceId, targetId, placement] of attempts) {
      expectRejected(
        () => reorderChainNode(card, sourceId, targetId, placement),
        `${sourceId} → ${targetId} (${placement})`,
      )
      expect(card, `${sourceId} → ${targetId} (${placement})：入参一个字都不许改`).toEqual(before)
    }
  })

  it('换序清掉失效的 readsUpstream，并返回清掉的条数', async () => {
    const { reorderChainNode } = await loadChainEdit()
    const { validateCard } = await loadSchema()
    const card = upstreamCard()

    const { card: next, removedUpstream } = reorderChainNode(card, 'time', 'b', 'after')

    expect(ids(next)).toEqual(['a', 'b', 'time', 'output'])
    expect(removedUpstream, 'a 读 time、b 读 time：time 被拖到它们后面，正好清 2 条').toBe(2)
    expect(next.chain.find((node) => node.id === 'a').readsUpstream).toEqual([])
    expect(next.chain.find((node) => node.id === 'b').readsUpstream, 'b 对 a 的读取仍然合法').toEqual(['a'])
    expect(
      next.chain.find((node) => node.id === 'output').readsUpstream,
      'output 的两条上游都还在前面',
    ).toEqual(['a', 'b'])
    expect(() => validateCard(next), '清理后的链仍然合法').not.toThrow()
  })

  it('换序不产生失效引用时返回 0', async () => {
    const { reorderChainNode } = await loadChainEdit()
    const card = makeCard()

    const { card: next, removedUpstream } = reorderChainNode(card, 'check', 'extra', 'after')

    expect(ids(next)).toEqual(['time', 'extra', 'check', 'output'])
    expect(removedUpstream).toBe(0)
  })
})

describe('硬约束：time / output 各恰好一个、output 必须最后（契约 §2.1）', () => {
  /** 逐条量：`cardIssues` 有 E_CHAIN，且 `validateCard` 抛 E_CHAIN + 中文 */
  async function expectChainError(card, note) {
    const { cardIssues } = await loadIssues()
    const { validateCard } = await loadSchema()

    const chainIssues = cardIssues(card).filter((issue) => issue.errorCode === 'E_CHAIN')
    expect(chainIssues.length, `${note}：cardIssues 要点名一条 E_CHAIN`).toBeGreaterThan(0)
    expect(chainIssues[0].message, `${note}：问题消息必须是中文`).toMatch(CJK)

    const error = errorOf(() => validateCard(card))
    expect(error, `${note}：validateCard 必须抛错`).not.toBeNull()
    expect(error.code, `${note}：错误码`).toBe('E_CHAIN')
    expect(error.message).toMatch(CJK)
  }

  it('正向控制：夹具卡零问题（不然下面每条红都不知红在哪）', async () => {
    const { cardIssues } = await loadIssues()
    const { validateCard } = await loadSchema()
    const card = makeCard()

    expect(cardIssues(card)).toEqual([])
    expect(() => validateCard(card)).not.toThrow()
  })

  it('0 个 time ⇒ E_CHAIN', async () => {
    const card = makeCard({ chain: makeCard().chain.filter((node) => node.type !== 'time') })
    await expectChainError(card, '0 个 time')
  })

  it('2 个 time ⇒ E_CHAIN', async () => {
    const chain = makeCard().chain
    const card = makeCard({ chain: [chain[0], makeNode('time2', 'time'), ...chain.slice(1)] })
    await expectChainError(card, '2 个 time')
  })

  it('0 个 output ⇒ E_CHAIN', async () => {
    const card = makeCard({ chain: makeCard().chain.filter((node) => node.type !== 'output') })
    await expectChainError(card, '0 个 output')
  })

  it('2 个 output ⇒ E_CHAIN', async () => {
    const chain = makeCard().chain
    const card = makeCard({ chain: [...chain.slice(0, -1), makeNode('output2', 'output'), chain.at(-1)] })
    await expectChainError(card, '2 个 output')
  })

  it('output 不在最后 ⇒ E_CHAIN', async () => {
    const card = makeCard({ chain: [...makeCard().chain, makeNode('tail', 'normal')] })
    await expectChainError(card, 'output 不在最后')
  })

  it('节点 id 是空串 ⇒ E_CHAIN，报文点名它在第几位', async () => {
    const { cardIssues } = await loadIssues()
    const { validateCard } = await loadSchema()
    const card = idCard('')
    const chainIssues = cardIssues(card).filter((issue) => issue.errorCode === 'E_CHAIN')

    expect(chainIssues.length, '空 id 要点名一条 E_CHAIN').toBeGreaterThan(0)
    expect(
      chainIssues.some((issue) => issue.message.includes('第 2 个节点')),
      '报文要点名位置（空 id 没有名字可点）',
    ).toBe(true)
    expect(errorOf(() => validateCard(card))?.code).toBe('E_CHAIN')
  })

  it('节点 id 只有空白 ⇒ 同样 E_CHAIN', async () => {
    const { cardIssues } = await loadIssues()
    const { validateCard } = await loadSchema()
    const card = idCard('   ')
    const chainIssues = cardIssues(card).filter((issue) => issue.errorCode === 'E_CHAIN')

    expect(chainIssues.length, '全空白 id 也要报').toBeGreaterThan(0)
    expect(chainIssues.some((issue) => issue.message.includes('第 2 个节点'))).toBe(true)
    expect(errorOf(() => validateCard(card))?.code).toBe('E_CHAIN')
  })

  it('正向控制：合法 id 不受 C6 影响', async () => {
    const { cardIssues } = await loadIssues()
    const { validateCard } = await loadSchema()
    const card = idCard('node-1')

    expect(cardIssues(card)).toEqual([])
    expect(() => validateCard(card)).not.toThrow()
  })
})
