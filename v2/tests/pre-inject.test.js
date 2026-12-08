/**
 * 公共提示词「前置注入」（定形 `.team/leader/2026-12-08/定形-前置注入开关.md`）· 卡与提示词拼装那一层。
 *
 * 口径三句话：
 *   ① 每张卡默认带一块固定提示词（id `pre-inject`），位置固定在「开场」之后，玩家删不掉、拖不动；
 *   ② 每个节点有自己的开关：`reads` 含 `pre-inject` 且正文非空时，它**不作为普通公共提示词拼进 user 文本**，
 *      而是单独交给 provider 当 system 前置；节点没读 / 正文空 ⇒ 不注入、也不进 user 文本；
 *   ③ 旧卡 / 旧存档快照缺这一块 ⇒ 读入时在内存里补一块空正文**并把 pre-inject 加进每个节点 reads**
 *      （保留一直注入）；已有块但节点没读 = 玩家关掉，迁移不再打开（不重写盘，保存时才落下）。
 *
 * 🔴 本文件钉的接口（实现要按这个形状接）：
 *   · `core/schema.ts` 导出 `PRE_INJECT_PROMPT_ID = 'pre-inject'`（与 `OPENING_PROMPT_ID` 同一处）；
 *   · `cards.ts` 的 `freshCard()` 的 `prompts` 前两块是 `[opening, pre-inject]`，注入块 `body` 是空串，
 *     三个默认节点的 `reads` 都含 `pre-inject`（默认开）；
 *   · `core/item-migration.ts` 的 `migrateCard()` 缺这块就补在 opening 后，**并给每个节点补上**这个读
 *     （**幂等**，入参不动，已有块时不再碰 reads），`migrateSave()` 对 `cardSnapshot` 走同一条；
 *   · `core/prompt.ts` 的 `buildPrompt()` 不把这一块拼进返回的提示词文本（正文与块标记都不出现）。
 *
 * ⚠️ e2e 那一层（编辑器里删不掉 / 拖不动 / 正文能存、游戏页请求体的 messages 形状）在
 *    `v2/e2e/pre-inject.spec.js`；provider 的请求体与引擎重试在 `v2/tests/provider-pre-inject.test.js`。
 */
import { describe, expect, it } from 'vitest'
import { t } from '../src/i18n.ts'
import { makeCard, makeSave, PRE_INJECT_PROMPT, withPreInjection } from './support/fixtures.js'
import { loadModule } from './support/load.js'

/** 契约写死的 id（从卡面抄下来的一份，产品那边必须导出同一个值） */
const PRE_INJECT = 'pre-inject'
/** 一块**读得到**的普通公共提示词（阳性对照：证明提示词不是整段都没拼） */
const ORDINARY_BODY = 'BODY_ONE'
/** 注入正文的记号：只该出现在 provider 的 system 消息里，绝不进 user 提示词 */
const INJECT_BODY = 'PRELUDE_BODY_MARK'

const idsOf = (prompts) => prompts.map((prompt) => prompt.id)

const loadCards = () => loadModule('cards.ts', () => import('../src/cards.ts'))
const loadSchema = () => loadModule('core/schema.ts', () => import('../src/core/schema.ts'))
const loadMigration = () =>
  loadModule('core/item-migration.ts', () => import('../src/core/item-migration.ts'))
const loadPrompt = () => loadModule('core/prompt.ts', () => import('../src/core/prompt.ts'))
const loadReorder = () => loadModule('core/reorder.ts', () => import('../src/core/reorder.ts'))

/** 那一块注入：恰好一块，缺了 / 多了都当场说清 */
function injectionOf(prompts) {
  const hits = prompts.filter((prompt) => prompt.id === PRE_INJECT)
  expect(hits, '卡上必须恰好有一块 pre-inject').toHaveLength(1)
  return hits[0]
}

/** 一个节点的提示词（本文件只关心「注入块的正文进没进 user 文本」） */
async function promptOf(card, node) {
  const { buildPrompt } = await loadPrompt()
  return buildPrompt({ card, save: makeSave(card), node, action: 'act one', outputs: {} })
}

/** 当前形状的卡，但所有节点都关掉注入（块在、`reads` 不含它）—— 玩家关掉开关的样子 */
function withInjectionOff(card) {
  return {
    ...card,
    chain: card.chain.map((node) => ({
      ...node,
      reads: node.reads.filter((ref) => ref !== PRE_INJECT),
    })),
  }
}

describe('PRE_INJECT_PROMPT_ID：契约写死的 id', () => {
  it('core/schema.ts 导出 PRE_INJECT_PROMPT_ID = pre-inject（与契约同一份）', async () => {
    const { PRE_INJECT_PROMPT_ID } = await loadSchema()
    expect(PRE_INJECT_PROMPT_ID, 'schema 必须导出 PRE_INJECT_PROMPT_ID，且值就是契约那一串').toBe(PRE_INJECT)
  })
})

describe('freshCard：新卡自带前置注入，排在开场之后', () => {
  it('prompts 的前两块是 [opening, pre-inject]；注入块正文是空串、标题不是空串', async () => {
    const { freshCard } = await loadCards()
    const card = freshCard('c-new', 'card new')

    expect(idsOf(card.prompts).slice(0, 2), '注入块必须是第二块（开场之后）').toEqual(['opening', PRE_INJECT])
    const block = injectionOf(card.prompts)
    expect(block.body, '新卡的注入块正文必须从空开始').toBe('')
    expect(block.title, '标题要在编辑器里看得见，不能是空串').not.toBe('')
  })

  it('新卡存盘再读回（再走一次迁移）不会长出第二块 —— 迁移是幂等的', async () => {
    const { freshCard } = await loadCards()
    const { migrateCard } = await loadMigration()
    const card = freshCard('c-new', 'card new')

    const loaded = migrateCard(card)
    expect(idsOf(loaded.prompts), '已经带了这一块的卡，读入时一个字都不许动顺序').toEqual(idsOf(card.prompts))
    injectionOf(loaded.prompts)
  })
})

describe('migrateCard：旧卡缺这块 ⇒ 补在开场之后', () => {
  it('旧卡 [opening, pr1, pr2] 迁移成 [opening, pre-inject, pr1, pr2]；补的块正文为空', async () => {
    const { migrateCard } = await loadMigration()
    const old = makeCard()
    expect(idsOf(old.prompts), '夹具卡本身就是「旧卡」的形状：一块注入都没有').toEqual([
      'opening',
      'pr1',
      'pr2',
    ])

    const migrated = migrateCard(old)
    expect(idsOf(migrated.prompts)).toEqual(['opening', PRE_INJECT, 'pr1', 'pr2'])
    const block = injectionOf(migrated.prompts)
    expect(block.body, '补出来的是一块空正文（玩家自己写）').toBe('')
    expect(block.title, '标题要在编辑器里看得见，不能是空串').not.toBe('')
  })

  it('幂等：迁移跑两次与跑一次逐字相同（pre-inject 只有一块）', async () => {
    const { migrateCard } = await loadMigration()
    const once = migrateCard(makeCard())
    const twice = migrateCard(once)
    expect(twice).toEqual(once)
    injectionOf(twice.prompts)
  })

  it('迁移只在内存里补：入参那张旧卡一个字都不动（不重写盘）', async () => {
    const { migrateCard } = await loadMigration()
    const old = makeCard()
    const before = JSON.stringify(old)
    migrateCard(old)
    expect(JSON.stringify(old), '迁移把调用方的卡改了 —— 盘上的旧卡必须原样留着').toBe(before)
  })
})

describe('migrateSave：旧存档快照也补上这一块', () => {
  it('cardSnapshot 缺这块 ⇒ 迁移后快照里补在开场后；tree 原样', async () => {
    const { migrateSave } = await loadMigration()
    const card = makeCard()
    const save = makeSave(card)
    expect(idsOf(save.cardSnapshot.prompts), '夹具存档的快照同样是「旧存档」的形状').toEqual([
      'opening',
      'pr1',
      'pr2',
    ])

    const migrated = migrateSave(save)
    expect(idsOf(migrated.cardSnapshot.prompts)).toEqual(['opening', PRE_INJECT, 'pr1', 'pr2'])
    expect(migrated.tree, '补一块提示词不该动状态树').toEqual(save.tree)
    expect(idsOf(save.cardSnapshot.prompts), '迁移不许改入参那份存档').toEqual(['opening', 'pr1', 'pr2'])
  })
})

describe('buildPrompt：注入块不算普通公共提示词', () => {
  it('节点关掉注入 ⇒ 正文与块标记都不进提示词；读到的普通块照旧在（阳性对照）', async () => {
    const card = withInjectionOff(withPreInjection(makeCard(), INJECT_BODY))
    const node = card.chain.find((item) => item.id === 'output')

    const prompt = await promptOf(card, node)
    expect(prompt, '注入正文被拼进了 user 提示词（它该单独当 system 前置）').not.toContain(INJECT_BODY)
    expect(prompt, '注入块连公共提示词的标记都不该出现 —— 它不是「读到就拼」的那一类').not.toContain(
      t('prompt.publicBlock', { title: PRE_INJECT_PROMPT.title }),
    )
    expect(prompt, '阳性对照：节点读到的普通块必须在（否则这条判据只是「什么都没拼」）').toContain(
      ORDINARY_BODY,
    )
  })

  it('节点读它（开关开）也只是 system 前置 —— 仍不算公共提示词、不拼进 user 文本', async () => {
    const card = withPreInjection(makeCard(), INJECT_BODY)
    const base = card.chain.find((item) => item.id === 'output')
    const node = { ...base, reads: [...new Set([PRE_INJECT, ...base.reads])] }

    const prompt = await promptOf(card, node)
    expect(prompt, '点了 reads 就把它拼进 user 文本 ⇒ 同一段内容会发两遍').not.toContain(INJECT_BODY)
  })
})

/**
 * 右栏换序（`core/reorder.ts`）：两块固定块位置不许被「落到开场后面」这类合法落点挤开。
 * 起点卡：`[opening, pre-inject, pr1, pr2]`。
 */
describe('reorderPrompt：落到「开场后面」= 落到两块固定块之后', () => {
  it('pr1 拖到开场后面 ⇒ [opening, pre-inject, pr1, pr2]（不许停在两块中间）', async () => {
    const { reorderPrompt } = await loadReorder()
    const card = withPreInjection(makeCard())

    const next = reorderPrompt(card, 'pr1', 'opening', 'after')
    expect(
      idsOf(next.prompts),
      '「落到开场后面」把普通块塞进了开场与注入块中间 —— 注入块必须还钉在第二位',
    ).toEqual(['opening', PRE_INJECT, 'pr1', 'pr2'])
    // 别的块一个都不许丢、内容也不许被改写
    expect(next.prompts.map((prompt) => prompt.body)).toEqual(card.prompts.map((prompt) => prompt.body))
  })

  it('插到注入块前面仍然被拒（核心 false + 抛 E_VALIDATION）；注入块自己也不是拖源', async () => {
    const { canReorderPrompt, reorderPrompt } = await loadReorder()
    const card = withPreInjection(makeCard())

    expect(
      canReorderPrompt(card, 'pr1', PRE_INJECT, 'before'),
      '注入块前面不该有合法落点（canReorderPrompt 必须给 false）',
    ).toBe(false)
    expect(() => reorderPrompt(card, 'pr1', PRE_INJECT, 'before')).toThrowError(
      expect.objectContaining({ code: 'E_VALIDATION' }),
    )
    // 反向：注入块自己当拖源也不许
    expect(() => reorderPrompt(card, PRE_INJECT, 'pr1', 'after')).toThrowError(
      expect.objectContaining({ code: 'E_VALIDATION' }),
    )
  })

  it('阳性对照：pr1 拖到注入块后面是合法落点，顺序也就是它（这条证明换序管线还活着）', async () => {
    const { canReorderPrompt, reorderPrompt } = await loadReorder()
    const card = withPreInjection(makeCard())

    expect(canReorderPrompt(card, 'pr1', PRE_INJECT, 'after')).toBe(true)
    expect(idsOf(reorderPrompt(card, 'pr1', PRE_INJECT, 'after').prompts)).toEqual([
      'opening',
      PRE_INJECT,
      'pr1',
      'pr2',
    ])
  })
})
