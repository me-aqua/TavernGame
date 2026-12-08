/**
 * 前置注入的**按节点开关**（定形 `.team/leader/2026-12-08/定形-前置注入开关.md`）· 卡与迁移那一层。
 *
 * 口径三句话：
 *   ① 开关 = `node.reads` 里有没有 `pre-inject`（同一个数组，不新增节点字段）；
 *   ② 默认开：`freshCard` 的三个默认节点都读它；1.1.0 的卡（块在、reads 空、没有升级标记）
 *      在迁移时补开一次并写卡级标记 `preInjectMigrated: true`；旧卡缺块时补块 + 补 reads + 写标记；
 *   ③ 标记已经是 true（升级过一次）后，节点 `reads` 不含 = 玩家自己关掉的，迁移**不再加回**；幂等。
 *
 * ⚠️ 拼装 / 引擎那一侧（同回合 A 开 B 关、流式、正文空）在 `v2/tests/provider-pre-inject.test.js`；
 *    界面与游戏请求在 `v2/e2e/pre-inject.spec.js`。
 */
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { legacy110Card, makeCard, makeSave, withPreInjection } from './support/fixtures.js'
import { loadModule } from './support/load.js'

/** 契约写死的 id（产品那边必须导出同一个值） */
const PRE_INJECT = 'pre-inject'
const SRC = join(dirname(fileURLToPath(import.meta.url)), '..', 'src')

const loadCards = () => loadModule('cards.ts', () => import('../src/cards.ts'))
const loadMigration = () =>
  loadModule('core/item-migration.ts', () => import('../src/core/item-migration.ts'))

const idsOf = (prompts) => prompts.map((prompt) => prompt.id)

/** 这张卡上每个节点的 reads（按链顺序，诊断信息里看得见节点 id） */
const readsOf = (card) => card.chain.map((node) => ({ id: node.id, reads: node.reads }))

/** 产品的样例资产（晨风镇）：和卡一起进版本库，不是测试临时造的 */
function sampleCard() {
  return JSON.parse(readFileSync(join(SRC, 'data', 'sample-card.json'), 'utf8'))
}

describe('freshCard：默认开', () => {
  it('三个默认节点的 reads 都含 pre-inject（默认整张卡都注入）', async () => {
    const { freshCard } = await loadCards()
    const card = freshCard('c-new', 'card new')

    expect(card.chain.map((node) => node.id)).toEqual(['time', 'check', 'output'])
    expect(card.preInjectMigrated, '新卡也要带升级标记（它就是当前形状）').toBe(true)
    for (const node of card.chain) {
      expect(node.reads, `${node.id} 默认没开前置注入`).toContain(PRE_INJECT)
    }
  })
})

describe('migrateCard：旧卡缺块 ⇒ 补块，并给每个节点补上 pre-inject', () => {
  it('旧卡 [opening, pr1, pr2] 迁移后：块补在开场后，每个节点 reads 含 pre-inject，原有读不丢', async () => {
    const { migrateCard } = await loadMigration()
    const old = makeCard()
    const readsBefore = readsOf(old)
    expect(idsOf(old.prompts), '夹具卡是旧卡形状：没有 pre-inject 块').toEqual(['opening', 'pr1', 'pr2'])
    expect('preInjectMigrated' in old, '旧卡本来没有升级标记').toBe(false)

    const migrated = migrateCard(old)
    expect(idsOf(migrated.prompts)).toEqual(['opening', PRE_INJECT, 'pr1', 'pr2'])
    expect(migrated.preInjectMigrated, '补块的同时要写升级标记').toBe(true)
    for (const [index, node] of migrated.chain.entries()) {
      expect(node.reads, `${node.id} 迁移后没开前置注入`).toContain(PRE_INJECT)
      expect(
        node.reads.filter((ref) => ref === PRE_INJECT),
        `${node.id} 的 pre-inject 重复了`,
      ).toHaveLength(1)
      for (const kept of readsBefore[index].reads) {
        expect(node.reads, `${node.id} 迁移时弄丢了原来的读 ${kept}`).toContain(kept)
      }
    }
  })

  it('幂等：迁移跑两次与跑一次逐字相同（每个节点只有一条 pre-inject）', async () => {
    const { migrateCard } = await loadMigration()
    const once = migrateCard(makeCard())
    const twice = migrateCard(once)

    expect(twice).toEqual(once)
    expect(twice.preInjectMigrated).toBe(true)
    for (const node of twice.chain) {
      expect(node.reads.filter((ref) => ref === PRE_INJECT)).toHaveLength(1)
    }
  })

  it('已有块但节点 reads 不含 ⇒ 迁移不重新打开（用户关掉的保持关）', async () => {
    const { migrateCard } = await loadMigration()
    // 当前形状 + 玩家把每个节点都关掉：块在、reads 里没有 pre-inject
    const blocked = withPreInjection(makeCard())
    const off = {
      ...blocked,
      chain: blocked.chain.map((node) => ({
        ...node,
        reads: node.reads.filter((ref) => ref !== PRE_INJECT),
      })),
    }
    const before = readsOf(off)
    for (const node of before) expect(node.reads).not.toContain(PRE_INJECT)
    expect(off.preInjectMigrated, '玩家关掉的是升级过的卡').toBe(true)

    const migrated = migrateCard(off)
    expect(readsOf(migrated), '块已经在、标记也在，迁移就不该再碰 reads').toEqual(before)
    expect(migrated.preInjectMigrated).toBe(true)
    for (const node of migrated.chain) expect(node.reads).not.toContain(PRE_INJECT)
    expect(migrateCard(migrated), '迁移第二次也不许把它打开').toEqual(migrated)
  })

  it('migrateSave：旧存档的快照也补块并补 reads，当前 tree 原样', async () => {
    const { migrateSave } = await loadMigration()
    const old = makeCard()
    const save = makeSave(old)

    const migrated = migrateSave(save)
    expect(idsOf(migrated.cardSnapshot.prompts)).toEqual(['opening', PRE_INJECT, 'pr1', 'pr2'])
    expect(migrated.cardSnapshot.preInjectMigrated, '快照补块时也要写升级标记').toBe(true)
    for (const node of migrated.cardSnapshot.chain) {
      expect(node.reads, `快照里的 ${node.id} 没开前置注入`).toContain(PRE_INJECT)
    }
    expect(migrated.tree, '补开关不该动状态树').toEqual(save.tree)
  })
})

/**
 * 1.1.0 的卡和「玩家关掉」在盘上长得一样（块在、reads 空），区别只在**升级标记**：
 * 1.1.0 没有这个字段 ⇒ 迁移补开一次并写 `preInjectMigrated: true`；
 * 标记已经是 true ⇒ 之后 reads 空是玩家自己关的，迁移不许再打开。
 */
describe('preInjectMigrated：1.1.0 卡的升级标记', () => {
  it('1.1.0 形状（块在、reads 空、无标记）⇒ 每个节点补 reads + 写标记；跑两次幂等', async () => {
    const { migrateCard } = await loadMigration()
    const legacy = legacy110Card()
    expect(idsOf(legacy.prompts), '1.1.0 已经带 pre-inject 块').toContain(PRE_INJECT)
    expect('preInjectMigrated' in legacy, '1.1.0 卡没有这个字段').toBe(false)
    for (const node of legacy.chain) expect(node.reads).not.toContain(PRE_INJECT)

    const once = migrateCard(legacy)
    expect(once.preInjectMigrated, '升级一次要写标记').toBe(true)
    for (const node of once.chain) {
      expect(node.reads, `${node.id} 升级后没开前置注入`).toContain(PRE_INJECT)
      expect(
        node.reads.filter((ref) => ref === PRE_INJECT),
        `${node.id} 的 pre-inject 重复了`,
      ).toHaveLength(1)
    }

    const twice = migrateCard(once)
    expect(twice, '标记在 ⇒ 第二次迁移一个字都不改').toEqual(once)
  })

  it('升级后玩家关掉 output ⇒ 再迁移不加回；其他节点仍然开', async () => {
    const { migrateCard } = await loadMigration()
    const upgraded = migrateCard(legacy110Card())
    expect(upgraded.preInjectMigrated).toBe(true)

    const off = {
      ...upgraded,
      chain: upgraded.chain.map((node) =>
        node.id === 'output' ? { ...node, reads: node.reads.filter((ref) => ref !== PRE_INJECT) } : node,
      ),
    }
    const after = migrateCard(off)
    expect(after.preInjectMigrated).toBe(true)
    expect(
      after.chain.find((node) => node.id === 'output').reads,
      '标记在 ⇒ 玩家关掉的 output 不许被重新打开',
    ).not.toContain(PRE_INJECT)
    for (const node of after.chain.filter((item) => item.id !== 'output')) {
      expect(node.reads, `${node.id} 没被玩家关掉，应该还开着`).toContain(PRE_INJECT)
    }
    expect(after, '已经升级过 + 玩家关掉 ⇒ 再迁移逐字不变').toEqual(off)
  })

  it('freshCard 的标记是 true（当前形状）', async () => {
    const { freshCard } = await loadCards()
    expect(freshCard('c-new', 'card new').preInjectMigrated).toBe(true)
  })

  it('样例卡（晨风镇）的标记是 true，且每个节点都还开着注入', () => {
    const card = sampleCard()
    expect(card.preInjectMigrated, '样例卡是随包发的当前形状，必须带升级标记').toBe(true)
    for (const node of card.chain) {
      expect(node.reads, `样例卡的 ${node.id} 没开前置注入`).toContain(PRE_INJECT)
    }
  })
})
