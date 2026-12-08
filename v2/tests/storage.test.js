/**
 * 存储层判据（CONTRACT §3）。
 *
 * 盯五件事：**只写五个键**、**不种数据**、**删空之后机制照常**、**坏数据必须出声**、
 * **模型映射单独一个键**（它不进卡：卡与存档要能原样带走）。
 * 其中「坏数据必须出声」是本票的重点：坏 JSON 静默变空列表，用户看到的是「卡没了」，我们看不到任何红。
 */
import { describe, expect, it } from 'vitest'
import {
  fakeBackend,
  makeCard,
  makeNode,
  makeSave,
  MOCK_PRESET,
  nodeModelsFor,
  OPENING_PROMPT,
  withPreInjection,
} from './support/fixtures.js'
import { loadModule } from './support/load.js'

const CJK = /[\u4e00-\u9fff]/
const loadStorage = () => loadModule('core/storage.ts', () => import('../src/core/storage.ts'))
const loadSchema = () => loadModule('core/schema.ts', () => import('../src/core/schema.ts'))

/** 建一个空后端上的 storage（每个用例一份，别跨用例共享 Map） */
async function emptyStorage() {
  const { createStorage } = await loadStorage()
  const backend = fakeBackend()
  return { storage: createStorage(backend), backend }
}

describe('存储：键与默认值', () => {
  it('五个键就是 tg2.cards / saves / presets / settings / nodeModels', async () => {
    const { STORAGE_KEYS } = await loadStorage()
    expect(STORAGE_KEYS).toEqual({
      cards: 'tg2.cards',
      saves: 'tg2.saves',
      presets: 'tg2.presets',
      settings: 'tg2.settings',
      nodeModels: 'tg2.nodeModels',
    })
  })

  it('空后端：卡 / 存档 / 预设 / 模型映射都是空的，设置是默认值（不种任何示例数据）', async () => {
    const { storage, backend } = await emptyStorage()
    expect(storage.loadCards()).toEqual([])
    expect(storage.loadSaves()).toEqual([])
    expect(storage.loadPresets()).toEqual([])
    expect(storage.loadNodeModels()).toEqual({})
    expect(storage.loadSettings()).toEqual({
      schemaVersion: 1,
      theme: 'light',
      editorColumns: { left: 280, right: 320 },
      streaming: false,
    })
    expect(backend.writes, '读一遍不许写盘').toEqual([])
    expect(backend.keys()).toEqual([])
  })

  it('读旧站键（tg.*）的事一律不做：写盘只落在 tg2.* 五个键上', async () => {
    const { storage, backend } = await emptyStorage()
    const card = makeCard()
    storage.saveCards([card])
    storage.saveSaves([makeSave(card)])
    storage.savePresets([MOCK_PRESET])
    storage.saveNodeModels({ [card.id]: nodeModelsFor(card) })
    storage.saveSettings({ schemaVersion: 1, theme: 'dark', editorColumns: { left: 300, right: 340 } })
    expect([...new Set(backend.writes)].sort()).toEqual([
      'tg2.cards',
      'tg2.nodeModels',
      'tg2.presets',
      'tg2.saves',
      'tg2.settings',
    ])
    expect(backend.keys().filter((key) => key.startsWith('tg.'))).toEqual([])
  })

  it('设置深合并：缺字段补默认，给了的字段与未知字段都留着', async () => {
    const { createStorage } = await loadStorage()
    const backend = fakeBackend({
      'tg2.settings': JSON.stringify({ theme: 'dark', editorColumns: { left: 333 } }),
    })
    const settings = createStorage(backend).loadSettings()
    expect(settings.theme).toBe('dark')
    expect(settings.editorColumns).toEqual({ left: 333, right: 320 })
    expect(settings.schemaVersion).toBe(1)
  })
})

describe('设置：streaming 默认关（BUG B）', () => {
  it('空后端 ⇒ streaming 是 false（默认非流式）', async () => {
    const { storage } = await emptyStorage()
    expect(storage.loadSettings().streaming).toBe(false)
  })

  it('旧设置里没有 streaming 这一格 ⇒ 读成 false，别的字段原样保留、不写盘', async () => {
    const { createStorage } = await loadStorage()
    const raw = JSON.stringify({
      schemaVersion: 1,
      theme: 'dark',
      editorColumns: { left: 300, right: 340 },
      playerColumns: { left: 260, right: 280 },
      futureField: 'kept',
    })
    const backend = fakeBackend({ 'tg2.settings': raw })
    const settings = createStorage(backend).loadSettings()
    expect(settings.streaming, '旧设置的默认值必须是关').toBe(false)
    expect(settings.theme).toBe('dark')
    expect(settings.editorColumns).toEqual({ left: 300, right: 340 })
    expect(settings.playerColumns).toEqual({ left: 260, right: 280 })
    expect(settings.futureField, '未知字段不许被合并丢掉').toBe('kept')
    expect(backend.writes, '读设置不许回写').toEqual([])
    expect(backend.getItem('tg2.settings')).toBe(raw)
  })

  it('streaming:true 原样读回；保存后再读仍是 true', async () => {
    const { storage } = await emptyStorage()
    storage.saveSettings({
      schemaVersion: 1,
      theme: 'light',
      editorColumns: { left: 280, right: 320 },
      streaming: true,
    })
    expect(storage.loadSettings().streaming).toBe(true)
  })
})

describe('存储：往返', () => {
  it('卡 / 存档 / 预设 / 设置写进去再读回来逐字段相同', async () => {
    const { storage } = await emptyStorage()
    // 种**现在**形状的卡（含 pre-inject）：往返要比的是「存什么读回什么」，
    // 不是「旧卡读入时补一块」—— 那条另在 `pre-inject.test.js` 里判
    const card = withPreInjection(makeCard())
    const save = makeSave(card)
    storage.saveCards([card])
    storage.saveSaves([save])
    storage.savePresets([MOCK_PRESET])
    storage.saveSettings({ schemaVersion: 1, theme: 'dark', editorColumns: { left: 260, right: 360 } })
    expect(storage.loadCards()).toEqual([card])
    expect(storage.loadSaves()).toEqual([save])
    expect(storage.loadPresets()).toEqual([MOCK_PRESET])
    expect(storage.loadSettings()).toEqual({
      schemaVersion: 1,
      theme: 'dark',
      editorColumns: { left: 260, right: 360 },
      streaming: false,
    })
  })

  it('存档快照跟着存档一起存（改动入参不影响盘上的那份）', async () => {
    const { storage } = await emptyStorage()
    const card = makeCard()
    const save = makeSave(card)
    storage.saveSaves([save])
    save.cardSnapshot.name = 'mutated later'
    expect(storage.loadSaves()[0].cardSnapshot.name).toBe('card one')
  })

  it('模型映射单独一个键：写进去读回来逐节点相同，且卡里没有它', async () => {
    const { storage } = await emptyStorage()
    const card = makeCard()
    const mapping = nodeModelsFor(card, 'p-mock-b')
    storage.saveCards([card])
    storage.saveNodeModels({ [card.id]: mapping })
    expect(storage.loadNodeModels()).toEqual({ [card.id]: mapping })
    // 卡里不许有模型绑定（§2.1 / §2.5）
    for (const node of storage.loadCards()[0].chain) {
      expect(Object.keys(node)).not.toContain('presetId')
    }
  })
})

describe('存储：删空之后机制照常', () => {
  it('把卡和存档都删光之后再新建，一切正常', async () => {
    const { storage } = await emptyStorage()
    const card = makeCard()
    storage.saveCards([card])
    storage.saveSaves([makeSave(card)])

    storage.saveCards([])
    storage.saveSaves([])
    expect(storage.loadCards()).toEqual([])
    expect(storage.loadSaves()).toEqual([])

    const next = makeCard({ id: 'c2', name: 'card two' })
    storage.saveCards([next])
    storage.saveSaves([makeSave(next, { id: 's2', cardId: 'c2' })])
    expect(storage.loadCards().map((item) => item.id)).toEqual(['c2'])
    expect(storage.loadSaves().map((item) => item.id)).toEqual(['s2'])
  })
})

describe('存储：坏数据必须出声（不许静默变空列表）', () => {
  it('坏 JSON ⇒ E_VALIDATION，中文 message 且带下一步', async () => {
    const { createStorage } = await loadStorage()
    const backend = fakeBackend({ 'tg2.cards': '{not json' })
    expect(() => createStorage(backend).loadCards()).toThrowError(
      expect.objectContaining({ code: 'E_VALIDATION' }),
    )
    try {
      createStorage(backend).loadCards()
    } catch (error) {
      expect(error.message).toMatch(CJK)
      expect(error.nextStep).toMatch(CJK)
      expect(error.nextStep.length).toBeGreaterThan(0)
    }
  })

  it('schemaVersion 不认（2）⇒ E_VALIDATION，且不许把盘上的数据改掉', async () => {
    const { createStorage } = await loadStorage()
    const raw = JSON.stringify([{ schemaVersion: 2, id: 'c9', name: 'x', state: [], chain: [], prompts: [] }])
    const backend = fakeBackend({ 'tg2.cards': raw })
    const storage = createStorage(backend)
    expect(() => storage.loadCards()).toThrowError(expect.objectContaining({ code: 'E_VALIDATION' }))
    expect(backend.getItem('tg2.cards')).toBe(raw)
  })

  it('存档不是数组 / 卡缺字段 ⇒ E_VALIDATION（不是悄悄返回 [])', async () => {
    const { createStorage } = await loadStorage()
    const shape = fakeBackend({ 'tg2.saves': JSON.stringify({ nope: true }) })
    expect(() => createStorage(shape).loadSaves()).toThrowError(
      expect.objectContaining({ code: 'E_VALIDATION' }),
    )

    const broken = fakeBackend({ 'tg2.cards': JSON.stringify([{ schemaVersion: 1, id: 'c1' }]) })
    expect(() => createStorage(broken).loadCards()).toThrowError(
      expect.objectContaining({ code: 'E_VALIDATION' }),
    )
  })

  it('模型映射坏了（不是对象 / 值不是字符串 / 坏 JSON）⇒ E_VALIDATION，不许静默当空', async () => {
    const { createStorage } = await loadStorage()
    const brokenValues = [JSON.stringify(['nope']), JSON.stringify({ c1: { output: 42 } }), '{not json']
    for (const broken of brokenValues) {
      const backend = fakeBackend({ 'tg2.nodeModels': broken })
      expect(() => createStorage(backend).loadNodeModels()).toThrowError(
        expect.objectContaining({ code: 'E_VALIDATION' }),
      )
    }
  })
})

describe('存储：旧格式的卡读出来就是错（不迁移、不改盘）', () => {
  /** 三种旧格式：带校对节点 / 布尔上游 / 缺开场 */
  const legacyVariants = () => {
    const proofNode = { ...makeCard(), chain: [...makeCard().chain, makeNode('proof', 'proof')] }
    const base = makeCard()
    const booleanUpstream = {
      ...base,
      chain: base.chain.map((node) => ({ ...node, readsUpstream: node.id === 'output' })),
    }
    const noOpening = {
      ...makeCard(),
      prompts: makeCard().prompts.filter((prompt) => prompt.id !== OPENING_PROMPT.id),
    }
    return { proofNode, booleanUpstream, noOpening }
  }

  it('带校对节点 / 布尔上游 / 缺开场的卡 ⇒ loadCards 抛中文 E_VALIDATION', async () => {
    const { createStorage } = await loadStorage()
    for (const [name, card] of Object.entries(legacyVariants())) {
      const backend = fakeBackend({ 'tg2.cards': JSON.stringify([card]) })
      try {
        createStorage(backend).loadCards()
        throw new Error(`${name} 这样的旧卡没有被拒 —— 「不迁移」的口径没落地`)
      } catch (error) {
        expect(error.code, `${name} 报的不是 E_VALIDATION`).toBe('E_VALIDATION')
        expect(error.message, `${name} 的提示不是中文`).toMatch(CJK)
      }
    }
  })

  it('读失败之后盘上的字节一个都不变（没有「顺手回写一份新格式」这种事）', async () => {
    const { createStorage } = await loadStorage()
    const raw = JSON.stringify([legacyVariants().proofNode])
    const backend = fakeBackend({ 'tg2.cards': raw })
    expect(() => createStorage(backend).loadCards()).toThrowError(
      expect.objectContaining({ code: 'E_VALIDATION' }),
    )
    expect(backend.getItem('tg2.cards')).toBe(raw)
    expect(backend.writes, '读盘不该写盘').toEqual([])
  })

  it('存档自身坏掉（tree 的 0 还是旧的 {day,hour}）⇒ 中文 E_VALIDATION，盘上字节不变', async () => {
    const { createStorage } = await loadStorage()
    const save = makeSave(makeCard())
    const badTree = { ...save, tree: { ...save.tree, 0: { day: 1, hour: 8 } } }
    const raw = JSON.stringify([badTree])
    const backend = fakeBackend({ 'tg2.saves': raw })
    try {
      createStorage(backend).loadSaves()
      throw new Error('坏 tree 没有被拒')
    } catch (error) {
      expect(error.code).toBe('E_VALIDATION')
      expect(error.message).toMatch(CJK)
    }
    expect(backend.getItem('tg2.saves')).toBe(raw)
  })

  it('存档里的 cardSnapshot 是旧卡：存储层照读（它只看存档自己那一半），卡片合法性由 schema 判', async () => {
    const { createStorage } = await loadStorage()
    const { validateCard } = await loadSchema()
    const legacyCard = legacyVariants().proofNode
    const save = makeSave(makeCard(), { cardSnapshot: legacyCard })
    const backend = fakeBackend({ 'tg2.saves': JSON.stringify([save]) })
    const loaded = createStorage(backend).loadSaves()
    expect(loaded).toHaveLength(1)
    // 旧卡在**卡片校验**那一层就被拒 ⇒ 引擎入场 / 对话页打开都会报错，不会「跑着跑着才炸」
    expect(() => validateCard(loaded[0].cardSnapshot)).toThrowError(
      expect.objectContaining({ code: 'E_VALIDATION' }),
    )
  })
})
