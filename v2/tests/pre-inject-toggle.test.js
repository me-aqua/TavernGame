/**
 * 前置注入的**按节点开关**（定形 `.team/leader/2026-12-08/定形-前置注入开关.md`）· 卡与迁移那一层。
 *
 * 口径三句话：
 *   ① 开关 = `node.reads` 里有没有 `pre-inject`（同一个数组，不新增字段）；
 *   ② 默认开：`freshCard` 的三个默认节点都读它；旧卡缺块时迁移补块**并把 pre-inject 加进每个节点**；
 *   ③ 已有块但节点 `reads` 不含 ⇒ 那是玩家关掉的，迁移**不再加回**（块在 = 已迁移过），幂等。
 *
 * ⚠️ 拼装 / 引擎那一侧（同回合 A 开 B 关、流式、正文空）在 `v2/tests/provider-pre-inject.test.js`；
 *    界面与游戏请求在 `v2/e2e/pre-inject.spec.js`。
 */
import { describe, expect, it } from 'vitest'
import { makeCard, makeSave, withPreInjection } from './support/fixtures.js'
import { loadModule } from './support/load.js'

/** 契约写死的 id（产品那边必须导出同一个值） */
const PRE_INJECT = 'pre-inject'

const loadCards = () => loadModule('cards.ts', () => import('../src/cards.ts'))
const loadMigration = () =>
  loadModule('core/item-migration.ts', () => import('../src/core/item-migration.ts'))

const idsOf = (prompts) => prompts.map((prompt) => prompt.id)

/** 这张卡上每个节点的 reads（按链顺序，诊断信息里看得见节点 id） */
const readsOf = (card) => card.chain.map((node) => ({ id: node.id, reads: node.reads }))

describe('freshCard：默认开', () => {
  it('三个默认节点的 reads 都含 pre-inject（默认整张卡都注入）', async () => {
    const { freshCard } = await loadCards()
    const card = freshCard('c-new', 'card new')

    expect(card.chain.map((node) => node.id)).toEqual(['time', 'check', 'output'])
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

    const migrated = migrateCard(old)
    expect(idsOf(migrated.prompts)).toEqual(['opening', PRE_INJECT, 'pr1', 'pr2'])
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

    const migrated = migrateCard(off)
    expect(readsOf(migrated), '块已经在，迁移就不该再碰 reads').toEqual(before)
    for (const node of migrated.chain) expect(node.reads).not.toContain(PRE_INJECT)
    expect(migrateCard(migrated), '迁移第二次也不许把它打开').toEqual(migrated)
  })

  it('migrateSave：旧存档的快照也补块并补 reads，当前 tree 原样', async () => {
    const { migrateSave } = await loadMigration()
    const old = makeCard()
    const save = makeSave(old)

    const migrated = migrateSave(save)
    expect(idsOf(migrated.cardSnapshot.prompts)).toEqual(['opening', PRE_INJECT, 'pr1', 'pr2'])
    for (const node of migrated.cardSnapshot.chain) {
      expect(node.reads, `快照里的 ${node.id} 没开前置注入`).toContain(PRE_INJECT)
    }
    expect(migrated.tree, '补开关不该动状态树').toEqual(save.tree)
  })
})
