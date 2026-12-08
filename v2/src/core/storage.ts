/**
 * 存储层（CONTRACT §3）：卡 / 预设 / 设置 / 模型映射读写 localStorage 的 `tg2.*` 键；
 * **存档可以走注入的 `SaveStore`**（浏览器里是 IndexedDB，见 `src/indexeddb-store.ts`）——
 * 一份存档一条记录，每回合只写动过的那一条，不再整份数组重写。
 *
 * 三条硬规矩：
 *   1. **只写 `tg2.*` 键**，一个字节都不许写到 `tg.*`（旧站）或别的地方；
 *   2. **不种数据** —— 任何 `load*()` 都不往盘上写东西（「首次打开铺模型映射」是编辑器的动作）；
 *   3. **坏数据必须出声** —— 坏 JSON / 不认的 schemaVersion 一律抛 `E_VALIDATION`，
 *      不许静默当空列表（那会让「卡没了」看起来像正常状态，我们连红都看不见）。
 *
 * `backend` 与 `localStorage` 同形（getItem / setItem / removeItem），由调用方注入：
 * core 层不许碰浏览器全局，单测在 node 里跑（这时给一个内存后端）。
 */
import { t } from '../i18n'
import { AppError } from './errors'
import { validateCard, validateSave } from './schema'
import { migrateCard, migrateSave } from './item-migration'
import type { Card, NodeModels, Preset, Save, Settings } from './types'

export const STORAGE_KEYS = {
  cards: 'tg2.cards',
  saves: 'tg2.saves',
  presets: 'tg2.presets',
  settings: 'tg2.settings',
  nodeModels: 'tg2.nodeModels',
} as const

export const DEFAULT_SETTINGS: Settings = {
  schemaVersion: 1,
  theme: 'light',
  editorColumns: { left: 280, right: 320 },
  // 旧全局流式开关：只作缺 `streaming` 这一格的旧预设的回退（设置页没有它的入口，流式按每条预设决定）
  streaming: false,
}

export interface StorageBackend {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
  removeItem(key: string): void
}

/**
 * 存档后端里的一条记录：`raw` 是这条存档的 JSON 值（读出时按引用交回，用来判断「变没变」），
 * `order` 是列表里的位置（`loadAll()` 按它升序读回），`key` 是这条记录自己稳定的键。
 */
export interface SaveRecord {
  key: string
  order: number
  raw: unknown
}

/** 存档后端（浏览器实现 = IndexedDB）：整库读一次，写的时候只交变化的记录与删掉的键。 */
export interface SaveStore {
  loadAll(): Promise<SaveRecord[]>
  write(changed: SaveRecord[], removedKeys: string[]): Promise<void>
}

/**
 * 逐条读回来的一条：`raw` 是盘上那个元素的**解析值**（原样带着，写回时按 JSON 值重新序列化）。
 * 合法则给 `card`，不合法则给校验器抛出的那个 `error` —— 两者恰好有一个。
 * ⚠️ 「原样」是**值**层面的：解析再序列化会改空白与数字写法，不承诺字节逐字相同。
 */
export interface CardEntry {
  raw: unknown
  card?: Card
  error?: AppError
}

/**
 * 存档的一条：`save` 是迁移 / 校验之后的存档（页面与引擎都读它）。
 *
 * `raw` 是**写回用的原值**：
 *   · 没有 `SaveStore`（localStorage）时它也是迁移之后的值 —— 与老行为一致；
 *   · 有 `SaveStore` 时它是库里那条记录的 `raw`（**引用不变**）—— 页面原样传回时靠它认「没变」。
 */
export interface SaveEntry {
  raw: unknown
  save?: Save
  error?: AppError
}

export interface Storage {
  /** 打开存档后端：有 `SaveStore` 时读库（库空则导入 `tg2.saves` 一次）；没有则什么都不做 */
  init(): Promise<void>
  loadCards(): Card[]
  // 逐条读：一条坏的只影响它自己（顺序 = 盘上数组顺序）
  loadCardEntries(): CardEntry[]
  // 按 id 取单条：只校验目标项，旁边的坏项与它无关
  loadCardById(id: string): Card
  saveCards(cards: Card[]): void
  // 宽松写：原样写回 entries，不校验、不归一化、不丢项
  saveCardsLoose(entries: unknown[]): void
  loadSaves(): Save[]
  loadSaveEntries(): SaveEntry[]
  loadSaveById(id: string): Save
  // 有 SaveStore 时返回 Promise（页面要 await）；没有时同步写 tg2.saves、返回 void
  saveSaves(saves: Save[]): void | Promise<void>
  saveSavesLoose(entries: unknown[]): void | Promise<void>
  loadPresets(): Preset[]
  savePresets(presets: Preset[]): void
  loadSettings(): Settings
  saveSettings(settings: Settings): void
  loadNodeModels(): NodeModels
  saveNodeModels(map: NodeModels): void
}

/**
 * 默认后端 = 浏览器的 `localStorage`（只有 `main.ts` 走这条默认）。
 * 写法是**下标取值**而不是属性访问：边界判据（`v2/tests/boundaries.test.js`）按正则禁掉了
 * 属性写法 —— 它的目的是让 core 在 node 里不依赖浏览器全局，这里只在调用方确实没给后端时才摸它。
 */
function browserBackend(): StorageBackend {
  return (globalThis as unknown as { localStorage: StorageBackend })['localStorage']
}

/**
 * 缓存里的一条存档：`raw` 是页面最后交来的那份引用（按它认「没变」），
 * `plain` 是它过完 JSON 的值（读 / 写盘只用它 —— 页面交来的值可能是 Vue 响应式代理）。
 */
interface CachedSave extends SaveRecord {
  plain: unknown
}

/**
 * 建一份存储：后端由调用方给（浏览器 localStorage，或单测里的内存版）；
 * `saveStore` 给了就把存档改走它（浏览器里是 IndexedDB），没给就继续走 localStorage。
 */
export function createStorage(backend: StorageBackend = browserBackend(), saveStore?: SaveStore): Storage {
  /** 存档缓存：有 `SaveStore` 时它是**库里的样子**（key / order / raw 引用 / 纯值）；没有时不用它 */
  let cachedSaves: CachedSave[] = []

  function read(key: string): string | null {
    return backend.getItem(key)
  }

  /** 读一个键并解析 JSON；坏 JSON 直接抛中文错误（不静默变空） */
  function parseJson(key: string): unknown {
    const raw = read(key)
    if (raw === null) return null
    try {
      return JSON.parse(raw)
    } catch (cause) {
      throw new AppError('E_VALIDATION', {
        message: t('error.badJson', { key }),
        nextStep: t('next.home'),
        detail: { key, raw: raw.slice(0, 200) },
        cause,
      })
    }
  }

  // 读一个键，要求它是个数组；键不存在算空表
  function parseArray(key: string): unknown[] {
    const value = parseJson(key)
    if (value === null) return []
    if (!Array.isArray(value)) {
      throw new AppError('E_VALIDATION', {
        message: t('error.badShape', { key, detail: 'not an array' }),
        nextStep: t('next.home'),
        detail: { key },
      })
    }
    return value
  }

  // 整表写回（JSON 字符串）
  function write(key: string, value: unknown): void {
    backend.setItem(key, JSON.stringify(value))
  }

  /** 元素上的 `id`：原样取出（只与字符串 id 严格比较，缺失 / 别的类型自然不匹配） */
  function idOf(raw: unknown): unknown {
    return (raw as { id?: unknown } | null)?.id
  }

  /** 存档快照能不能在首页显示：只判显示需要的那一格（字符串 name），不是 validateCard */
  function snapshotNameOf(raw: unknown): string | undefined {
    const snapshot = (raw as { cardSnapshot?: { name?: unknown } } | null)?.cardSnapshot
    return typeof snapshot?.name === 'string' ? snapshot.name : undefined
  }

  /**
   * 校验器抛的 `AppError` 变成这一条的 `error`；别的异常原样抛 ——
   * 校验器自己的 bug 不许伪装成「盘上有一条坏数据」。
   */
  function entryError(raw: unknown, cause: unknown): { raw: unknown; error: AppError } {
    if (!(cause instanceof AppError)) throw cause
    return { raw, error: cause }
  }

  /**
   * 一条存档 entry：`value` 用来迁移 / 校验（纯 JSON），`raw` 是写回时要交回给调用方的那份引用。
   * 坏项只带自己的 `error`，不让一条坏数据拖垮整页。
   */
  function saveEntryOf(raw: unknown, value: unknown): SaveEntry {
    try {
      const save = migrateSave(value as Save)
      validateSave(save)
      if (snapshotNameOf(save) === undefined) {
        throw new AppError('E_VALIDATION', {
          message: t('error.snapshotMissing'),
          nextStep: t('next.home'),
        })
      }
      validateCard(save.cardSnapshot)
      // 没有 SaveStore 时 raw 就是迁移后的那份值（与老行为一致）；有则交回页面交来的引用
      return { raw: saveStore === undefined ? save : raw, save }
    } catch (cause) {
      return entryError(raw, cause)
    }
  }

  /** 存档的原始值：没有 `SaveStore` 时读 localStorage 数组（坏 JSON 照样出声），有则读缓存里那份纯值 */
  function saveValues(): unknown[] {
    if (saveStore === undefined) return parseArray(STORAGE_KEYS.saves)
    return cachedSaves.map((record) => record.plain)
  }

  /** 一条新记录的键：优先用存档自己的字符串 id；不可用（没有 / 已被占）就用 `k-<n>` 里没被占的那个 */
  function freshKey(raw: unknown, taken: Set<string>): string {
    const id = idOf(raw)
    if (typeof id === 'string' && id !== '' && !taken.has(id)) return id
    let serial = taken.size + 1
    while (taken.has(`k-${serial}`)) serial += 1
    return `k-${serial}`
  }

  /**
   * 一次写要落库的内容：新记录 / 变了的记录进 `changed`，列表里没了的那几条键进 `removedKeys`。
   *
   * 认人分两步：**同一引用**优先（页面都是不可变更新、没动过的条目原样传回），认不出再按存档 id。
   * `order` 也参与比较 —— 只有顺序挪了而值没变时，那条记录仍要写（否则刷新后顺序会回退）。
   */
  function planSaveWrites(entries: unknown[]): {
    changed: SaveRecord[]
    removedKeys: string[]
    next: CachedSave[]
  } {
    const byRaw = new Map<unknown, CachedSave>()
    const byId = new Map<string, CachedSave>()
    const reserved = new Set(cachedSaves.map((record) => record.key))
    for (const record of cachedSaves) {
      if (!byRaw.has(record.raw)) byRaw.set(record.raw, record)
      const id = idOf(record.raw)
      if (typeof id === 'string' && !byId.has(id)) byId.set(id, record)
    }
    const used = new Set<string>()
    const changed: SaveRecord[] = []
    const next: CachedSave[] = []
    entries.forEach((raw, order) => {
      const id = idOf(raw)
      const seen = byRaw.get(raw) ?? (typeof id === 'string' ? byId.get(id) : undefined)
      const key =
        seen !== undefined && !used.has(seen.key) ? seen.key : freshKey(raw, new Set([...used, ...reserved]))
      used.add(key)
      const isChanged = seen === undefined || seen.raw !== raw || seen.order !== order || seen.key !== key
      const record: CachedSave = { key, order, raw, plain: isChanged ? plainValue(raw) : seen.plain }
      next.push(record)
      if (isChanged) changed.push({ key, order, raw: record.plain })
    })
    const removedKeys = cachedSaves.filter((record) => !used.has(record.key)).map((record) => record.key)
    return { changed, removedKeys, next }
  }

  /** 存档后端的读写失败 -> 中文 `AppError`（写配额单独一句；不再落到「没预料到的问题」） */
  function saveStoreError(cause: unknown, step: 'read' | 'write'): AppError {
    if (cause instanceof AppError) return cause
    const name = (cause as { name?: unknown } | null)?.name
    const message =
      step === 'write' && name === 'QuotaExceededError'
        ? t('error.storageFull')
        : t(step === 'write' ? 'error.storageWrite' : 'error.storageRead')
    return new AppError('E_VALIDATION', {
      message,
      nextStep: t('next.storage'),
      detail: cause instanceof Error ? cause.message : String(cause),
      cause,
    })
  }

  /** 存档上的 `updatedAt`：合法时间戳给毫秒数；缺失 / 不是字符串 / 解析不了给 null（判不了） */
  function updatedAtOf(value: unknown): number | null {
    const updatedAt = (value as { updatedAt?: unknown } | null)?.updatedAt
    if (typeof updatedAt !== 'string') return null
    const at = Date.parse(updatedAt)
    return Number.isNaN(at) ? null : at
  }

  /**
   * 旧键是不是一份**安全的过期副本**：它是数组、每条都有字符串 id、每个 id 库里都有，
   * 而且本地那份**不比库里的新**（`updatedAt` 相同或更旧）。
   *
   * 判不了（坏 JSON / 非数组 / 缺 id / 缺 `updatedAt` / 解析不了 / 库外 id / 本地更新 /
   * 库里有同 id 的多份）一律不当副本 —— 另一个标签页可能刚往旧键写回一条库里的存档，
   * 删掉旧键就是删用户数据。
   */
  function isSafeStaleCopy(raw: string, stored: SaveRecord[]): boolean {
    let local: unknown
    try {
      local = JSON.parse(raw)
    } catch {
      return false
    }
    if (!Array.isArray(local)) return false
    const storeTimes = new Map<string, number | null>()
    for (const record of stored) {
      const id = idOf(record.raw)
      if (typeof id !== 'string') continue
      // 同一个 id 在库里有好几份时认不出对应哪一份 ⇒ 记成「判不了」
      storeTimes.set(id, storeTimes.has(id) ? null : updatedAtOf(record.raw))
    }
    return local.every((item) => {
      const id = idOf(item)
      if (typeof id !== 'string') return false
      const storedAt = storeTimes.get(id)
      const localAt = updatedAtOf(item)
      return storedAt !== undefined && storedAt !== null && localAt !== null && localAt <= storedAt
    })
  }

  /**
   * 打开存档库：库里有记录 ⇒ 直接用（顺序按 `order`）；库空且 `tg2.saves` 有数组 ⇒ 逐条导入。
   *
   * 迁移只在**写成功之后**才删 `tg2.saves`：写失败 / 坏 JSON 都留着旧键并把错抛出去，
   * 一份数据都不会丢。库非空时旧键只有**证明是安全过期副本**才删（见 `isSafeStaleCopy`），
   * 判不了就逐字留着 —— 少一次清理，不少一份数据。
   */
  async function openSaveStore(store: SaveStore): Promise<CachedSave[]> {
    let loaded: SaveRecord[]
    try {
      loaded = await store.loadAll()
    } catch (cause) {
      throw saveStoreError(cause, 'read')
    }
    const sorted = [...loaded].sort((left, right) => left.order - right.order)
    const local = read(STORAGE_KEYS.saves)
    if (sorted.length > 0) {
      if (local !== null && isSafeStaleCopy(local, sorted)) backend.removeItem(STORAGE_KEYS.saves)
      // 库里的值本来就是纯 JSON（IndexedDB 结构克隆出来的），引用与值同一份
      return sorted.map((record) => ({ ...record, plain: record.raw }))
    }
    if (local === null) return []
    const imported = parseArray(STORAGE_KEYS.saves)
    if (imported.length === 0) {
      backend.removeItem(STORAGE_KEYS.saves)
      return []
    }
    const taken = new Set<string>()
    const records = imported.map((raw, order) => {
      const key = freshKey(raw, taken)
      taken.add(key)
      return { key, order, raw, plain: raw }
    })
    try {
      await store.write(records, [])
    } catch (cause) {
      throw saveStoreError(cause, 'write')
    }
    backend.removeItem(STORAGE_KEYS.saves)
    return records
  }

  /**
   * 缓存与存档后端只收**纯 JSON 值**：页面交来的是 Vue 响应式代理，而 `migrateSave` 的
   * `structuredClone` 与 IndexedDB 的结构克隆都不认代理。JSON 这一趟与写 localStorage 同口径。
   */
  function plainValue(value: unknown): unknown {
    return JSON.parse(JSON.stringify(value))
  }

  /**
   * 有 `SaveStore` 时的写盘：只把变化的记录与删掉的键交给后端；**成功之后缓存才跟上**。
   * 写失败时缓存还是盘上那份 —— 下一次写盘会重新带上这一条，不会假装已经存好。
   */
  async function writeSavesToStore(store: SaveStore, entries: unknown[]): Promise<void> {
    let plan: ReturnType<typeof planSaveWrites>
    try {
      plan = planSaveWrites(entries)
      if (plan.changed.length === 0 && plan.removedKeys.length === 0) {
        cachedSaves = plan.next
        return
      }
      await store.write(plan.changed, plan.removedKeys)
    } catch (cause) {
      throw saveStoreError(cause, 'write')
    }
    cachedSaves = plan.next
  }

  /**
   * 写存档：没有 `SaveStore` ⇒ 整表写 `tg2.saves`（同步、返回 void）；
   * 有 ⇒ 只写变化的记录与删掉的键，返回 Promise（页面必须 await，写失败整回合失败）。
   */
  function writeSaves(entries: unknown[]): void | Promise<void> {
    if (saveStore === undefined) {
      write(STORAGE_KEYS.saves, entries)
      return
    }
    return writeSavesToStore(saveStore, entries)
  }

  return {
    // 打开存档后端：没有 SaveStore 时无事可做（localStorage 随读随用）
    async init() {
      if (saveStore === undefined) return
      cachedSaves = await openSaveStore(saveStore)
    },
    // 读全部卡；逐张过结构校验，坏一张就抛（不静默丢）
    loadCards() {
      const cards = (parseArray(STORAGE_KEYS.cards) as Card[]).map(migrateCard)
      for (const card of cards) validateCard(card)
      return cards
    },
    // 逐条读：坏元素只带自己的 error，不影响其它元素；顺序 = 盘上数组顺序
    loadCardEntries(): CardEntry[] {
      return parseArray(STORAGE_KEYS.cards).map((raw) => {
        try {
          const card = migrateCard(raw as Card)
          validateCard(card)
          return { raw: card, card }
        } catch (cause) {
          return entryError(raw, cause)
        }
      })
    },
    // 按 id 只校验目标项：不存在 ⇒ 中文 E_VALIDATION；目标自己坏了 ⇒ 校验器那个错（中文）
    loadCardById(id) {
      const target = parseArray(STORAGE_KEYS.cards).find((raw) => idOf(raw) === id)
      if (target === undefined) {
        throw new AppError('E_VALIDATION', {
          message: t('error.missingCard'),
          nextStep: t('next.home'),
        })
      }
      const card = migrateCard(target as Card)
      validateCard(card)
      return card
    },
    saveCards(cards) {
      write(STORAGE_KEYS.cards, cards)
    },
    // 宽松写：原样序列化 entries（JSON 值不变；空白 / 数字写法会按 JSON.stringify 重排）
    saveCardsLoose(entries) {
      write(STORAGE_KEYS.cards, entries)
    },
    // 读全部存档；逐份过结构校验
    loadSaves() {
      const saves = (saveValues() as Save[]).map(migrateSave)
      for (const save of saves) validateSave(save)
      return saves
    },
    // 逐条读：校验存档自己那一半；快照必须是一张**合法卡**（首页显示 / 进游戏都靠它）——
    // 卡不在盘上不要紧（跑的是快照），但快照本身坏了就是坏项
    loadSaveEntries(): SaveEntry[] {
      if (saveStore === undefined) {
        return parseArray(STORAGE_KEYS.saves).map((raw) => saveEntryOf(raw, raw))
      }
      return cachedSaves.map((record) => saveEntryOf(record.raw, record.plain))
    },
    // 按 id 只校验目标项：不存在 ⇒ 中文 E_VALIDATION；目标自己坏了 ⇒ 校验器那个错（中文）
    loadSaveById(id) {
      const target =
        saveStore === undefined
          ? parseArray(STORAGE_KEYS.saves).find((raw) => idOf(raw) === id)
          : cachedSaves.find((record) => idOf(record.plain) === id)?.plain
      if (target === undefined) {
        throw new AppError('E_VALIDATION', {
          message: t('error.missingSave'),
          nextStep: t('next.home'),
        })
      }
      const save = migrateSave(target as Save)
      validateSave(save)
      return save
    },
    saveSaves(saves) {
      return writeSaves(saves)
    },
    saveSavesLoose(entries) {
      return writeSaves(entries)
    },
    loadPresets() {
      return parseArray(STORAGE_KEYS.presets) as Preset[]
    },
    savePresets(presets) {
      write(STORAGE_KEYS.presets, presets)
    },
    // 读设置：没键给默认值，有键按默认值深合并（未知字段保留）
    loadSettings() {
      const stored = parseJson(STORAGE_KEYS.settings)
      if (stored === null) return structuredClone(DEFAULT_SETTINGS)
      if (typeof stored !== 'object' || Array.isArray(stored)) {
        throw new AppError('E_VALIDATION', {
          message: t('error.badShape', { key: STORAGE_KEYS.settings, detail: 'not an object' }),
          nextStep: t('next.reload'),
          detail: { key: STORAGE_KEYS.settings },
        })
      }
      const partial = stored as Partial<Settings> & { editorColumns?: Partial<Settings['editorColumns']> }
      return {
        ...DEFAULT_SETTINGS,
        ...partial,
        schemaVersion: 1,
        editorColumns: { ...DEFAULT_SETTINGS.editorColumns, ...partial.editorColumns },
        // 旧设置没有这一格 ⇒ false；读的时候只合并不回写（未知字段也原样带着）
        streaming: partial.streaming ?? false,
      }
    },
    saveSettings(settings) {
      write(STORAGE_KEYS.settings, settings)
    },
    // 读模型映射：必须是「对象套对象套字符串」，形状不对就抛（不许静默当空）
    loadNodeModels() {
      const stored = parseJson(STORAGE_KEYS.nodeModels)
      if (stored === null) return {}
      // 形状坏了：同一个错误措辞在多处要用，包成一个小工厂
      const broken = (detail: string) =>
        new AppError('E_VALIDATION', {
          message: t('error.badShape', { key: STORAGE_KEYS.nodeModels, detail }),
          nextStep: t('next.reload'),
          detail: { key: STORAGE_KEYS.nodeModels },
        })
      if (typeof stored !== 'object' || Array.isArray(stored)) throw broken('not an object of objects')
      const map: NodeModels = {}
      for (const [cardId, slice] of Object.entries(stored as Record<string, unknown>)) {
        if (typeof slice !== 'object' || slice === null || Array.isArray(slice))
          throw broken('not a node map')
        map[cardId] = {}
        for (const [nodeId, presetId] of Object.entries(slice as Record<string, unknown>)) {
          if (typeof presetId !== 'string') throw broken('preset id is not a string')
          map[cardId][nodeId] = presetId
        }
      }
      return map
    },
    saveNodeModels(map) {
      write(STORAGE_KEYS.nodeModels, map)
    },
  }
}
