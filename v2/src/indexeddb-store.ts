/**
 * 浏览器里的存档后端（CONTRACT §3）：IndexedDB，数据库 `tavern-game`、object store `saves`。
 *
 * 一份存档一条记录（`keyPath: 'key'`，`order` 索引 = 列表位置），所以一回合只写这一份，
 * 不再整份数组重写 —— localStorage 那个约 5M 字符的配额因此不再是存档的上限。
 *
 * 这一层只管「开库 / 读全部 / 写变化」：core 的 `createStorage()` 不碰浏览器全局，
 * 交给这里的 `raw` 已经是纯 JSON 值（代理不能结构克隆）；读写失败由 core 翻成中文 `AppError`
 * （配额 -> 「本地存档空间不足」）。
 */
import type { SaveRecord, SaveStore } from './core/storage'

const DB_NAME = 'tavern-game'
const DB_VERSION = 1
const STORE_NAME = 'saves'
const ORDER_INDEX = 'order'

/** 打开数据库；首次打开时建 store 与 `order` 索引（库已存在就什么都不改） */
function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION)
    request.onupgradeneeded = () => {
      const database = request.result
      if (database.objectStoreNames.contains(STORE_NAME)) return
      const store = database.createObjectStore(STORE_NAME, { keyPath: 'key' })
      store.createIndex(ORDER_INDEX, 'order')
    }
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
}

/** 把一个 `IDBRequest` 包成 Promise；失败时原样 reject（由调用方翻成中文） */
function requestOf<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
}

/**
 * 等一次事务**提交完成**：`put` / `delete` 的 request 成功只说明排队进事务，
 * 配额一类的失败要到事务结束才明确 —— 所以写盘的成功信号认 `oncomplete`。
 */
function transactionDone(transaction: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve()
    transaction.onerror = () => reject(transaction.error)
    transaction.onabort = () => reject(transaction.error ?? new Error('transaction aborted'))
  })
}

/** 建浏览器存档后端：连接懒打开（第一次 `init()` 才碰 IndexedDB） */
export function createIndexedDbSaveStore(): SaveStore {
  let connection: Promise<IDBDatabase> | null = null

  /** 拿到（并缓存）那条数据库连接 */
  function database(): Promise<IDBDatabase> {
    if (connection === null) connection = openDatabase()
    return connection
  }

  return {
    // 按 `order` 索引升序读回全部记录（顺序由索引给，不在这里排）
    async loadAll() {
      const db = await database()
      const transaction = db.transaction(STORE_NAME, 'readonly')
      const records = await requestOf(transaction.objectStore(STORE_NAME).index(ORDER_INDEX).getAll())
      return records as SaveRecord[]
    },
    // 一个事务里写变化的记录、删删掉的键；提交成功才算写成
    async write(changed, removedKeys) {
      const db = await database()
      const transaction = db.transaction(STORE_NAME, 'readwrite')
      const store = transaction.objectStore(STORE_NAME)
      for (const record of changed) store.put(record)
      for (const key of removedKeys) store.delete(key)
      await transactionDone(transaction)
    },
  }
}
