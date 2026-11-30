/**
 * 保存警告（`.team/leader/2026-11-30/阶段6-工作流节点-契约.md` §5）· 第 2 关判据。
 *
 * `src/core/chain-edit.ts` 导出 `saveWarnings(card) -> SaveWarning[]`：
 *   · `{ kind: 'unused-state', code, name }` —— 没有任何节点的 `reads` / `writable` 覆盖这个状态元素；
 *   · `{ kind: 'node-no-reads', nodeId, nodeName }` —— `reads` 与 `readsUpstream` 都空（time 也报）；
 *   · `{ kind: 'node-no-writes', nodeId, nodeName }` —— `writable` 空（只有 output 豁免）。
 *
 * 覆盖语义沿用现有权限口径（`refCoveredBy` 那一把尺）：容器 code 覆盖全部后代（含字典键 `<D>.0`）、
 * `<code>.0` 只覆盖该元素自身值、字段引用只覆盖那一列、字典字段引用不覆盖键元素。
 *
 * 警告**永远不进 `cardIssues`、永远不阻止保存** —— 这一份同时钉「警告怎么算」与「硬清单仍为空」。
 */
import { describe, expect, it } from 'vitest'
import { makeCard, makeNode } from './support/fixtures.js'
import { loadModule } from './support/load.js'

const loadChainEdit = () => loadModule('core/chain-edit.ts', () => import('../src/core/chain-edit.ts'))
const loadIssues = () => loadModule('core/state-issues.ts', () => import('../src/core/state-issues.ts'))
const loadSchema = () => loadModule('core/schema.ts', () => import('../src/core/schema.ts'))

const clone = (value) => JSON.parse(JSON.stringify(value))

/** 未使用元素的 code 清单（其余两类警告另测） */
const unusedCodes = (warnings) =>
  warnings.filter((warning) => warning.kind === 'unused-state').map((warning) => warning.code)

/** 一类节点警告的 nodeId 清单（升序，断言不依赖警告的排列顺序） */
const nodeIdsOf = (warnings, kind) =>
  warnings
    .filter((warning) => warning.kind === kind)
    .map((warning) => warning.nodeId)
    .sort()

/**
 * 一张「零警告」卡：状态 `0 / 1 / 2` 都被读或写；time / check 都有读有写，
 * output 有读、写由契约豁免（§5.1 · B）。
 */
function quietCard(over = {}) {
  const base = makeCard()
  return {
    ...base,
    chain: [
      makeNode('time', 'time', { reads: ['pr1'], writable: ['0'] }),
      makeNode('check', 'normal', { reads: ['1'], writable: ['2'] }),
      makeNode('output', 'output', { reads: ['pr1'], readsUpstream: ['check'] }),
    ],
    ...over,
  }
}

/** 只留 `0` 时间与 `1` 两个状态元素（造「没有未使用元素」的干净背景） */
function twoStateCard(chain) {
  const base = makeCard()
  return {
    ...base,
    state: base.state.filter((element) => element.code === '0' || element.code === '1'),
    chain,
  }
}

/** 一个字典根：`1` 容器 + 键元素 `1.0` + 两个模板字段 `1.1` / `1.2` */
function dictCard(reads, writable) {
  const base = makeCard()
  return {
    ...base,
    state: [
      clone(base.state[0]),
      { code: '1', name: 'dict', note: '', type: 'dictionary', initial: { 1: [] } },
      { code: '1.0', name: 'key', note: '', type: 'text' },
      { code: '1.1', name: 'fieldA', note: '', type: 'text' },
      { code: '1.2', name: 'fieldB', note: '', type: 'text' },
    ],
    chain: [
      makeNode('time', 'time', { reads: ['pr1'], writable: ['0'] }),
      makeNode('check', 'normal', { reads, writable }),
      makeNode('output', 'output', { reads: ['pr1'], readsUpstream: ['check'] }),
    ],
  }
}

describe('unused-state：状态元素没有被任何节点读或写（契约 §5.1 · A）', () => {
  it('正向控制：每个元素都被读或写 ⇒ 零警告', async () => {
    const { saveWarnings } = await loadChainEdit()
    expect(saveWarnings(quietCard())).toEqual([])
  })

  it('没人读写的简单元素 ⇒ 一条 unused-state，点名 code 与 name', async () => {
    const { saveWarnings } = await loadChainEdit()
    const card = quietCard()
    const next = {
      ...card,
      state: [...card.state, { code: '3', name: 'unused', note: '', type: 'text', initial: { 3: '' } }],
    }
    const before = clone(next)

    expect(saveWarnings(next)).toEqual([{ kind: 'unused-state', code: '3', name: 'unused' }])
    expect(next, '算警告不许改卡').toEqual(before)
  })

  it('时间元素 0 也在警告范围里（没有豁免）', async () => {
    const { saveWarnings } = await loadChainEdit()
    const card = twoStateCard([
      makeNode('time', 'time', { reads: ['pr1'], writable: [] }),
      makeNode('check', 'normal', { reads: ['1'], writable: ['1'] }),
      makeNode('output', 'output', { reads: ['pr1'], readsUpstream: ['check'] }),
    ])

    const warnings = saveWarnings(card)
    expect(unusedCodes(warnings), '没人碰时间元素 0 ⇒ 报 unused').toContain('0')
    expect(warnings, '同一张卡上的另一类警告不许被吞').toContainEqual({
      kind: 'node-no-writes',
      nodeId: 'time',
      nodeName: 'time',
    })
  })

  it('读整个字典容器 ⇒ 模板字段与键元素 .0 都算被覆盖', async () => {
    const { saveWarnings } = await loadChainEdit()
    expect(saveWarnings(dictCard(['1'], ['1.1']))).toEqual([])
  })

  it('只读字典字段列 ⇒ 容器本身不报、键元素 .0 与兄弟字段仍报', async () => {
    const { saveWarnings } = await loadChainEdit()
    // 写权限挂在时间元素 0 上（普通节点也能写时间），让「只读字段列」这件事单独成立
    const warnings = saveWarnings(dictCard(['1.1'], ['0']))
    const codes = unusedCodes(warnings)

    expect(codes, '读的是它的后代 ⇒ 字典容器本身算被用到（反向祖先规则）').not.toContain('1')
    expect(codes, '键元素 .0 不由模板字段覆盖').toContain('1.0')
    expect(codes, '字段引用不覆盖兄弟字段 1.2').toContain('1.2')
    expect(codes, '读到的字段 1.1 不算 unused').not.toContain('1.1')
    expect(warnings.find((warning) => warning.code === '1.0').name, '警告带元素 name').toBe('key')
  })

  it('只读 <code>.0 ⇒ 覆盖该元素自身值，不覆盖孩子', async () => {
    const { saveWarnings } = await loadChainEdit()
    const base = makeCard()
    const card = {
      ...base,
      state: [
        clone(base.state[0]),
        { code: '1', name: 'parent', note: '', type: 'text', initial: { '1.0': '', 1.1: '' } },
        { code: '1.1', name: 'child', note: '', type: 'text' },
      ],
      chain: [
        makeNode('time', 'time', { reads: ['pr1'], writable: ['0'] }),
        makeNode('check', 'normal', { reads: ['1.0'], writable: ['0'] }),
        makeNode('output', 'output', { reads: ['pr1'], readsUpstream: ['check'] }),
      ],
    }

    expect(unusedCodes(saveWarnings(card)), '父元素自身值被读到了，孩子没有').toEqual(['1.1'])
  })
})

describe('node-no-reads / node-no-writes（契约 §5.1 · B）', () => {
  it('reads 与 readsUpstream 都空 ⇒ node-no-reads；time / normal / output 都报', async () => {
    const { saveWarnings } = await loadChainEdit()
    const card = twoStateCard([
      makeNode('time', 'time', { writable: ['0'] }),
      makeNode('check', 'normal', { writable: ['1'] }),
      makeNode('output', 'output'),
    ])

    const warnings = saveWarnings(card)

    expect(warnings).toHaveLength(3)
    expect(warnings.every((warning) => warning.kind === 'node-no-reads')).toBe(true)
    expect(nodeIdsOf(warnings, 'node-no-reads'), 'time 也报，没有豁免').toEqual(['check', 'output', 'time'])
    for (const warning of warnings) expect(warning.nodeName).toBe(warning.nodeId)
  })

  it('writable 空 ⇒ node-no-writes；time / normal 报，output 豁免', async () => {
    const { saveWarnings } = await loadChainEdit()
    const card = twoStateCard([
      makeNode('time', 'time', { reads: ['pr1'], writable: [] }),
      makeNode('check', 'normal', { reads: ['1'], writable: [] }),
      makeNode('output', 'output', { reads: ['0'] }),
    ])

    const warnings = saveWarnings(card)

    expect(warnings).toHaveLength(2)
    expect(warnings.every((warning) => warning.kind === 'node-no-writes')).toBe(true)
    expect(nodeIdsOf(warnings, 'node-no-writes')).toEqual(['check', 'time'])
    expect(nodeIdsOf(warnings, 'node-no-writes'), '输出节点按 C8 恒不写 ⇒ 不报').not.toContain('output')
  })

  it('同一个节点同时没有读也没有写 ⇒ 两条独立警告', async () => {
    const { saveWarnings } = await loadChainEdit()
    const card = twoStateCard([
      makeNode('time', 'time', { reads: ['pr1'], writable: ['0', '1'] }),
      makeNode('idle', 'normal'),
      makeNode('output', 'output', { reads: ['0'], readsUpstream: ['idle'] }),
    ])

    const warnings = saveWarnings(card)

    expect(warnings).toHaveLength(2)
    expect(warnings.map((warning) => warning.kind).sort()).toEqual(['node-no-reads', 'node-no-writes'])
    expect(warnings.every((warning) => warning.nodeId === 'idle')).toBe(true)
  })

  it('readsUpstream 也算「有读」', async () => {
    const { saveWarnings } = await loadChainEdit()
    const card = twoStateCard([
      makeNode('time', 'time', { reads: ['pr1'], writable: ['0'] }),
      makeNode('check', 'normal', { reads: [], readsUpstream: ['time'], writable: ['1'] }),
      makeNode('output', 'output', { reads: ['1'], readsUpstream: ['check'] }),
    ])

    expect(saveWarnings(card)).toEqual([])
  })
})

describe('警告与硬校验的关系（契约 §5.1）', () => {
  it('警告非空时 cardIssues 仍为空、validateCard 不抛（警告永远不阻止保存）', async () => {
    const { saveWarnings } = await loadChainEdit()
    const { cardIssues } = await loadIssues()
    const { validateCard } = await loadSchema()
    const card = quietCard()
    const withUnused = {
      ...card,
      state: [...card.state, { code: '3', name: 'unused', note: '', type: 'text', initial: { 3: '' } }],
    }

    expect(saveWarnings(withUnused).length, '这份卡确实有警告').toBeGreaterThan(0)
    expect(cardIssues(withUnused), '警告不许混进硬错误清单').toEqual([])
    expect(() => validateCard(withUnused)).not.toThrow()
  })
})
