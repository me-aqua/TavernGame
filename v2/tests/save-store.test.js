/**
 * 存档迁 IndexedDB 的判据（第 2 关；功能还没做 ⇒ 现在应当是红的）。
 *
 * 契约：`.team/leader/2026-12-07/定形-存档迁IndexedDB.md`
 *
 * 这里只量存储层边界：`createStorage(backend, saveStore)` / `init()` / 存档读写。
 * 真 IndexedDB 不进单测（契约允许），浏览器那一半由 e2e 另行覆盖；
 * 卡片 / 设置 / 预设 / 模型映射仍住 localStorage —— 那几条在这里当回归保护。
 */
import { describe, expect, it } from 'vitest'
import {
  MOCK_PRESET,
  fakeBackend,
  makeCard,
  makeSave,
  nodeModelsFor,
  withPreInjection,
} from './support/fixtures.js'
import { loadModule } from './support/load.js'

const CJK = /[\u4e00-\u9fff]/
const loadStorage = () => loadModule('core/storage.ts', () => import('../src/core/storage.ts'))
const loadErrors = () => loadModule('core/errors.ts', () => import('../src/core/errors.ts'))

/**
 * 契约里的 SaveStore（fake）：`loadAll()` 给 `{ key, order, raw }`，`write()` 记下每次写。
 * `raw` 按引用交出 —— 「未变化的引用不重写」那条判据要靠同一批对象。
 */
function fakeSaveStore(initial = []) {
  const records = new Map(initial.map((record) => [record.key, record]))
  const calls = []
  let failure = null
  return {
    records,
    calls,
    failNextWrite(error) {
      failure = error
    },
    async loadAll() {
      return [...records.values()].map((record) => ({ ...record }))
    },
    async write(changed, removedKeys) {
      calls.push({
        changed: changed.map((record) => ({ ...record })),
        removedKeys: [...removedKeys],
      })
      if (failure !== null) {
        const error = failure
        failure = null
        throw error
      }
      for (const record of changed) records.set(record.key, { ...record })
      for (const key of removedKeys) records.delete(key)
    },
  }
}

/** 库里某份存档的那条记录（key 由实现自己定，判据不假设它等于 id） */
function recordOf(store, saveId) {
  return [...store.records.values()].find((record) => record.raw?.id === saveId)
}

/** 到目前为止 `write()` 一共收了多少条 changed（只看记录数，不看调用次数） */
function changedCount(store) {
  return store.calls.reduce((total, call) => total + call.changed.length, 0)
}

/** 100 回合的存档：每回合 action + narration 两条事件 */
function hundredTurnSave(card, id, name) {
  const events = []
  for (let turn = 1; turn <= 100; turn += 1) {
    const at = new Date(Date.UTC(2026, 0, 1, 0, 0, turn)).toISOString()
    events.push(
      { type: 'action', text: `ACT_${turn} ${'a'.repeat(200)}`, at },
      { type: 'narration', text: `NAR_${turn} ${'n'.repeat(200)}`, at },
    )
  }
  return makeSave(card, { id, name, turn: 100, events })
}

describe('存档迁 IndexedDB：init 与迁移', () => {
  it('库为空 + tg2.saves 有数组 ⇒ 逐条导入、保留顺序，成功后删掉旧键', async () => {
    const { createStorage } = await loadStorage()
    const card = makeCard()
    const first = makeSave(card, { id: 's1', name: 'save one' })
    const second = makeSave(card, { id: 's2', name: 'save two' })
    const backend = fakeBackend({ 'tg2.saves': JSON.stringify([first, second]) })
    const store = fakeSaveStore()
    const storage = createStorage(backend, store)

    await storage.init()

    expect([...store.records.values()].map((record) => record.raw)).toEqual([first, second])
    expect(changedCount(store), '一份存档写一条记录').toBe(2)
    expect(backend.getItem('tg2.saves'), '迁移成功才删旧键').toBeNull()
    expect(backend.writes, '迁移只读旧键，不许整份回写').not.toContain('tg2.saves')
    expect(storage.loadSaveEntries().map((entry) => entry.save.id)).toEqual(['s1', 's2'])
    expect(storage.loadSaveById('s2').name).toBe('save two')
  })

  it('导入写失败 ⇒ init 抛错，tg2.saves 一个字节都不删', async () => {
    const { createStorage } = await loadStorage()
    const card = makeCard()
    const raw = JSON.stringify([makeSave(card)])
    const backend = fakeBackend({ 'tg2.saves': raw })
    const store = fakeSaveStore()
    const storage = createStorage(backend, store)
    store.failNextWrite(new Error('import failed'))

    await expect(storage.init()).rejects.toThrow()

    expect(backend.getItem('tg2.saves')).toBe(raw)
    expect(backend.writes).not.toContain('tg2.saves')
  })

  it('库非空 + tg2.saves 有库里没有的 id ⇒ 保留旧键（可能来自旧标签页）', async () => {
    const { createStorage } = await loadStorage()
    const card = makeCard()
    const fromStore = makeSave(card, { id: 's-store', name: 'from store' })
    const localOnly = makeSave(card, { id: 's-stale', name: 'local only' })
    const raw = JSON.stringify([localOnly])
    const store = fakeSaveStore([{ key: 'k-store', order: 0, raw: fromStore }])
    const backend = fakeBackend({ 'tg2.saves': raw })
    const storage = createStorage(backend, store)

    await storage.init()

    expect(storage.loadSaveEntries().map((entry) => entry.save.id)).toEqual(['s-store'])
    expect(store.records.has('k-store')).toBe(true)
    // 旧标签页可能刚写回一条库里有、但 IDB 还没有的存档：删旧键就是删用户数据。
    expect(backend.getItem('tg2.saves'), '本地还有库外的 id，旧键必须逐字保留').toBe(raw)
  })

  it('库非空 + 同 id 的本地副本更新 ⇒ 保留旧键（旧标签页可能刚写回）', async () => {
    const { createStorage } = await loadStorage()
    const card = makeCard()
    const fromStore = makeSave(card, {
      id: 's-store',
      name: 'from store',
      updatedAt: '2026-12-07T00:00:00.000Z',
    })
    const localNewer = makeSave(card, {
      id: 's-store',
      name: 'newer local',
      updatedAt: '2026-12-07T01:00:00.000Z',
    })
    const raw = JSON.stringify([localNewer])
    const store = fakeSaveStore([{ key: 'k-store', order: 0, raw: fromStore }])
    const backend = fakeBackend({ 'tg2.saves': raw })
    const storage = createStorage(backend, store)

    await storage.init()

    // 读哪一份是另一条判据（按设计读库）；这里只钉「比库新的本地副本不许被当垃圾删掉」。
    expect(storage.loadSaveById('s-store').name).toBe('from store')
    expect(backend.getItem('tg2.saves'), '本地副本比库新，旧键必须逐字保留').toBe(raw)
  })

  it('库非空 + 同 id 的本地副本更旧 ⇒ 删掉旧键（安全副本）', async () => {
    const { createStorage } = await loadStorage()
    const card = makeCard()
    const fromStore = makeSave(card, {
      id: 's-store',
      name: 'from store',
      updatedAt: '2026-12-07T01:00:00.000Z',
    })
    const localOlder = makeSave(card, {
      id: 's-store',
      name: 'older local',
      updatedAt: '2026-12-07T00:00:00.000Z',
    })
    const store = fakeSaveStore([{ key: 'k-store', order: 0, raw: fromStore }])
    const backend = fakeBackend({ 'tg2.saves': JSON.stringify([localOlder]) })
    const storage = createStorage(backend, store)

    await storage.init()

    expect(backend.getItem('tg2.saves'), '本地副本更旧，删掉是安全的').toBeNull()
    expect(store.records.has('k-store')).toBe(true)
  })

  it('库非空 + tg2.saves 的 id 在库里、时间相同 ⇒ 删掉旧键（安全副本）', async () => {
    const { createStorage } = await loadStorage()
    const card = makeCard()
    const updatedAt = '2026-12-07T00:00:00.000Z'
    const fromStore = makeSave(card, { id: 's-store', name: 'from store', updatedAt })
    const localCopy = makeSave(card, { id: 's-store', name: 'local copy', updatedAt })
    const store = fakeSaveStore([{ key: 'k-store', order: 0, raw: fromStore }])
    const backend = fakeBackend({ 'tg2.saves': JSON.stringify([localCopy]) })
    const storage = createStorage(backend, store)

    await storage.init()

    expect(storage.loadSaveById('s-store').name, '读的是库里的那份').toBe('from store')
    expect(backend.getItem('tg2.saves'), '同时间也算安全副本').toBeNull()
    expect(store.records.has('k-store')).toBe(true)
  })

  it('库空 + tg2.saves 是坏 JSON ⇒ init 拒绝、旧键字节不变、store 不写', async () => {
    const { createStorage } = await loadStorage()
    const raw = '{not json'
    const backend = fakeBackend({ 'tg2.saves': raw })
    const store = fakeSaveStore()
    const storage = createStorage(backend, store)

    let caught = null
    try {
      await storage.init()
    } catch (error) {
      caught = error
    }

    expect(caught, '坏 JSON 必须让 init 拒绝').toBeTruthy()
    expect(caught.message, '错误正文必须是中文').toMatch(CJK)
    expect(backend.getItem('tg2.saves'), '坏数据一个字节都不许动').toBe(raw)
    expect(store.calls, '解析失败前不许写库').toHaveLength(0)
  })

  it('库空 + tg2.saves 不是数组（JSON 合法）⇒ init 拒绝、旧键字节不变、store 不写', async () => {
    const { createStorage } = await loadStorage()
    const raw = JSON.stringify({ nope: true })
    const backend = fakeBackend({ 'tg2.saves': raw })
    const store = fakeSaveStore()
    const storage = createStorage(backend, store)

    let caught = null
    try {
      await storage.init()
    } catch (error) {
      caught = error
    }

    expect(caught, '非数组必须让 init 拒绝').toBeTruthy()
    expect(caught.message, '错误正文必须是中文').toMatch(CJK)
    expect(backend.getItem('tg2.saves'), '坏数据一个字节都不许动').toBe(raw)
    expect(store.calls, '解析失败前不许写库').toHaveLength(0)
  })

  it('库和 tg2.saves 都空 ⇒ init 正常，读空，旧键不出现', async () => {
    const { createStorage } = await loadStorage()
    const backend = fakeBackend()
    const store = fakeSaveStore()
    const storage = createStorage(backend, store)

    await storage.init()

    expect(storage.loadSaveEntries()).toEqual([])
    expect(backend.getItem('tg2.saves')).toBeNull()
    expect(backend.writes).toEqual([])
  })

  it('tg2.saves 是空数组 ⇒ 也算迁移完，旧键要删掉', async () => {
    const { createStorage } = await loadStorage()
    const backend = fakeBackend({ 'tg2.saves': JSON.stringify([]) })
    const store = fakeSaveStore()
    const storage = createStorage(backend, store)

    await storage.init()

    expect(storage.loadSaveEntries()).toEqual([])
    expect(backend.getItem('tg2.saves')).toBeNull()
    expect(changedCount(store)).toBe(0)
  })

  it('init 之后的读只认缓存：再往 localStorage 塞 tg2.saves 也读不到它', async () => {
    const { createStorage } = await loadStorage()
    const card = makeCard()
    const fromStore = makeSave(card, { id: 's-cache', name: 'from cache' })
    const injected = makeSave(card, { id: 's-injected', name: 'injected local' })
    const store = fakeSaveStore([{ key: 'k-cache', order: 0, raw: fromStore }])
    const backend = fakeBackend()
    const storage = createStorage(backend, store)
    await storage.init()

    backend.setItem('tg2.saves', JSON.stringify([injected]))
    const writes = backend.writes.length

    expect(storage.loadSaveEntries().map((entry) => entry.save.id)).toEqual(['s-cache'])
    expect(storage.loadSaveById('s-cache').name).toBe('from cache')
    expect(() => storage.loadSaveById('s-injected')).toThrow()
    expect(backend.writes.length, '读存档不许写盘').toBe(writes)
  })
})

describe('存档迁 IndexedDB：写只写变化的记录', () => {
  it('saveSavesLoose 返回 Promise：新存档进库、localStorage 不出现存档键', async () => {
    const { createStorage } = await loadStorage()
    const card = makeCard()
    const save = makeSave(card)
    const backend = fakeBackend()
    const store = fakeSaveStore()
    const storage = createStorage(backend, store)
    await storage.init()

    const pending = storage.saveSavesLoose([save])
    expect(pending).toBeInstanceOf(Promise)
    await pending

    expect(recordOf(store, 's1')).toBeTruthy()
    expect(backend.getItem('tg2.saves')).toBeNull()
    expect(backend.writes).not.toContain('tg2.saves')
    expect(storage.loadSaveEntries().map((entry) => entry.save.id)).toEqual(['s1'])
    expect(storage.loadSaveById('s1').name).toBe('save one')
  })

  it('未变化的引用不重写；只有变了的那一条进 write', async () => {
    const { createStorage } = await loadStorage()
    const card = makeCard()
    const backend = fakeBackend()
    const store = fakeSaveStore()
    const storage = createStorage(backend, store)
    await storage.init()
    await storage.saveSavesLoose([makeSave(card), makeSave(card, { id: 's2', name: 'save two' })])

    const entries = storage.loadSaveEntries()
    const raws = entries.map((entry) => entry.raw)
    expect(entries.map((entry) => entry.save.id)).toEqual(['s1', 's2'])
    const before = changedCount(store)
    await storage.saveSavesLoose(raws)
    expect(changedCount(store) - before, '原样传回不该写任何记录').toBe(0)

    const changed = { ...raws[0], turn: 1, name: 'renamed' }
    await storage.saveSavesLoose([changed, raws[1]])
    const last = store.calls.at(-1)
    expect(last.changed, '一次只写变化的那一条').toHaveLength(1)
    expect(last.changed[0].raw.id).toBe('s1')
    expect(last.changed[0].raw.turn).toBe(1)
    expect(last.removedKeys).toEqual([])
    expect(recordOf(store, 's2').raw.name).toBe('save two')
    expect(storage.loadSaveById('s1').turn).toBe(1)
  })

  it('新增一条：只写新增记录，已有的两条不重写', async () => {
    const { createStorage } = await loadStorage()
    const card = makeCard()
    const backend = fakeBackend()
    const store = fakeSaveStore()
    const storage = createStorage(backend, store)
    await storage.init()
    await storage.saveSavesLoose([makeSave(card), makeSave(card, { id: 's2', name: 'save two' })])

    const raws = storage.loadSaveEntries().map((entry) => entry.raw)
    const added = makeSave(card, { id: 's3', name: 'save three' })
    const before = changedCount(store)
    await storage.saveSavesLoose([...raws, added])
    const last = store.calls.at(-1)

    expect(last.changed).toHaveLength(1)
    expect(last.changed[0].raw.id).toBe('s3')
    expect(last.removedKeys).toEqual([])
    expect(changedCount(store) - before).toBe(1)
    expect(storage.loadSaveEntries().map((entry) => entry.save.id)).toEqual(['s1', 's2', 's3'])
  })

  it('删掉的条目进 removedKeys，剩下的不重写', async () => {
    const { createStorage } = await loadStorage()
    const card = makeCard()
    const backend = fakeBackend()
    const store = fakeSaveStore()
    const storage = createStorage(backend, store)
    await storage.init()
    await storage.saveSavesLoose([makeSave(card), makeSave(card, { id: 's2', name: 'save two' })])

    const raws = storage.loadSaveEntries().map((entry) => entry.raw)
    const removedKey = recordOf(store, 's2').key
    const before = changedCount(store)
    await storage.saveSavesLoose([raws[0]])
    const last = store.calls.at(-1)

    expect(last.removedKeys).toContain(removedKey)
    expect(last.changed).toHaveLength(0)
    expect(changedCount(store) - before, '剩下的那份没变，不该重写').toBe(0)
    expect(store.records.has(removedKey)).toBe(false)
    expect(storage.loadSaveEntries().map((entry) => entry.save.id)).toEqual(['s1'])
  })

  it('saveSaves 与 saveSavesLoose 同语义：Promise、只写变化、删除按 key', async () => {
    const { createStorage } = await loadStorage()
    const card = makeCard()
    const backend = fakeBackend()
    const store = fakeSaveStore()
    const storage = createStorage(backend, store)
    await storage.init()

    const pending = storage.saveSaves([makeSave(card), makeSave(card, { id: 's2', name: 'save two' })])
    expect(pending).toBeInstanceOf(Promise)
    await pending

    const raws = storage.loadSaveEntries().map((entry) => entry.raw)
    const changed = { ...raws[0], turn: 3 }
    await storage.saveSaves([changed, raws[1]])
    expect(store.calls.at(-1).changed).toHaveLength(1)
    expect(store.calls.at(-1).changed[0].raw.turn).toBe(3)

    const removedKey = recordOf(store, 's2').key
    await storage.saveSaves([changed])
    expect(store.calls.at(-1).removedKeys).toContain(removedKey)
    expect(store.calls.at(-1).changed).toHaveLength(0)
    expect(storage.loadSaveEntries().map((entry) => entry.save.id)).toEqual(['s1'])
  })
})

describe('存档迁 IndexedDB：100 回合', () => {
  it('100 回合存档往返 fake store；之后每次单回合改动只写 1 条记录', async () => {
    const { createStorage } = await loadStorage()
    const card = makeCard()
    const backend = fakeBackend()
    const store = fakeSaveStore()
    const storage = createStorage(backend, store)
    await storage.init()

    await storage.saveSavesLoose([
      hundredTurnSave(card, 's-100-a', 'hundred a'),
      hundredTurnSave(card, 's-100-b', 'hundred b'),
    ])

    expect(store.records.size).toBe(2)
    expect(changedCount(store), '首次两份都算新记录').toBe(2)
    expect(backend.getItem('tg2.saves'), '存档不进 localStorage').toBeNull()

    const entries = storage.loadSaveEntries()
    expect(entries.map((entry) => entry.save.turn)).toEqual([100, 100])
    expect(entries.map((entry) => entry.save.events.length)).toEqual([200, 200])
    const raws = entries.map((entry) => entry.raw)
    const base = raws.find((raw) => raw.id === 's-100-a')
    const other = raws.find((raw) => raw.id === 's-100-b')
    store.calls.length = 0

    for (let turn = 1; turn <= 100; turn += 1) {
      const next = { ...base, turn, events: base.events.slice(0, turn * 2) }
      await storage.saveSavesLoose([next, other])
      const last = store.calls.at(-1)
      expect(last.changed, `第 ${turn} 回合写了 ${last.changed.length} 条`).toHaveLength(1)
      expect(last.changed[0].raw.id).toBe('s-100-a')
      expect(last.removedKeys).toEqual([])
    }

    expect(store.calls, '每回合一次写，不攒批也不整份重写').toHaveLength(100)
    expect(recordOf(store, 's-100-a').raw.turn).toBe(100)
    expect(recordOf(store, 's-100-a').raw.events).toHaveLength(200)
    expect(recordOf(store, 's-100-b').raw.turn, '另一份从头到尾没被重写').toBe(100)

    const reopened = createStorage(backend, store)
    await reopened.init()
    expect(reopened.loadSaveById('s-100-a').turn).toBe(100)
    expect(reopened.loadSaveById('s-100-a').events).toHaveLength(200)
    expect(reopened.loadSaveById('s-100-b').turn).toBe(100)
    expect(backend.getItem('tg2.saves')).toBeNull()
  })
})

describe('存档迁 IndexedDB：别的键仍走 localStorage', () => {
  it('卡片 / 预设 / 设置 / 模型映射照旧写 localStorage，存档键不出现', async () => {
    const { createStorage } = await loadStorage()
    // 种**现在**形状的卡（含 pre-inject）：判的是「这几个键仍然住 localStorage」，
    // 别让旧卡迁移在 `loadCards` 那一步插进这条例据
    const card = withPreInjection(makeCard())
    const backend = fakeBackend()
    const store = fakeSaveStore()
    const storage = createStorage(backend, store)
    await storage.init()

    storage.saveCards([card])
    storage.savePresets([MOCK_PRESET])
    storage.saveSettings({
      schemaVersion: 1,
      theme: 'dark',
      editorColumns: { left: 300, right: 340 },
    })
    storage.saveNodeModels({ [card.id]: nodeModelsFor(card) })

    expect(backend.writes).toEqual(
      expect.arrayContaining(['tg2.cards', 'tg2.presets', 'tg2.settings', 'tg2.nodeModels']),
    )
    expect(backend.writes).not.toContain('tg2.saves')
    expect(backend.getItem('tg2.saves')).toBeNull()
    expect(storage.loadCards()).toEqual([card])
    expect(storage.loadPresets()).toEqual([MOCK_PRESET])
    expect(storage.loadSettings().theme).toBe('dark')
    expect(storage.loadNodeModels()).toEqual({ [card.id]: nodeModelsFor(card) })
  })
})

describe('存档迁 IndexedDB：写失败要让调用方 await 到', () => {
  it('store 的 write 拒绝 ⇒ saveSavesLoose 返回的 Promise 拒绝', async () => {
    const { createStorage } = await loadStorage()
    const card = makeCard()
    const backend = fakeBackend()
    const store = fakeSaveStore()
    const storage = createStorage(backend, store)
    await storage.init()
    store.failNextWrite(new Error('store down'))

    const pending = storage.saveSavesLoose([makeSave(card)])
    expect(pending).toBeInstanceOf(Promise)
    await expect(pending).rejects.toThrow()
  })

  it('配额错误 ⇒ 中文 AppError，不落到 E_UNKNOWN', async () => {
    const { createStorage } = await loadStorage()
    const { AppError } = await loadErrors()
    const card = makeCard()
    const backend = fakeBackend()
    const store = fakeSaveStore()
    const storage = createStorage(backend, store)
    await storage.init()
    const quota = new globalThis.DOMException('quota exceeded', 'QuotaExceededError')
    store.failNextWrite(quota)

    let caught = null
    try {
      await storage.saveSavesLoose([makeSave(card)])
    } catch (error) {
      caught = error
    }

    expect(caught, '写失败必须抛出来').toBeInstanceOf(AppError)
    expect(caught.code, '不能是 E_UNKNOWN 的泛文案').not.toBe('E_UNKNOWN')
    expect(caught.message).toMatch(CJK)
    expect(caught.message).toMatch(/空间不足|写入失败/)
  })
})

describe('没有 saveStore：存档继续走 localStorage（旧行为）', () => {
  it('saveSaves / saveSavesLoose 同步写 tg2.saves，读得回来', async () => {
    const { createStorage } = await loadStorage()
    const backend = fakeBackend()
    const storage = createStorage(backend)
    const save = makeSave(makeCard())

    storage.saveSaves([save])
    expect(backend.getItem('tg2.saves')).toBe(JSON.stringify([save]))
    expect(storage.loadSaveById('s1').name).toBe('save one')

    storage.saveSavesLoose([save])
    expect(backend.writes).toEqual(['tg2.saves', 'tg2.saves'])
  })
})
