/**
 * e2e 共用件：应用路径、hash 路由、种子数据、结构探针、拖拽。
 *
 * 三条约定（与旧站那套一致的教训，别重新发明）：
 *   · **找元素只用 `data-*` 钩子**：界面文案随实现变，按文字找元素等于把测试钉死在一种措辞上；
 *   · **种子数据只写一次**（`sessionStorage` 打标记）：否则 `reload()` 会把用户刚存的进度重置掉，
 *     「刷新后还在」那条判据会静默假绿；
 *   · **浏览器侧的代码一律写成模板串**（`PROBE` / 种子脚本）：这一段在页面里跑，
 *     写成一个普通函数会被 lint 的 `no-undef` 拦下（那里确实没有 `window`）。
 *
 * 夹具（卡 / 存档 / 预设）只有一份：`v2/tests/support/fixtures.js` —— 单测与 e2e 共用。
 */
import { expect } from '@playwright/test'
import {
  MOCK_PRESET,
  MOCK_PRESET_B,
  OPENING_PROMPT,
  PRE_INJECT_PROMPT,
  freshCard,
  IMAGE_NODE_ID,
  makeImageNode,
  makeCard,
  makeNode,
  makeSave,
  nodeModelsFor,
  turnEvents,
  withImageNode,
  withPreInjection,
} from '../../tests/support/fixtures.js'

export {
  MOCK_PRESET,
  MOCK_PRESET_B,
  OPENING_PROMPT,
  PRE_INJECT_PROMPT,
  freshCard,
  IMAGE_NODE_ID,
  makeImageNode,
  makeCard,
  makeNode,
  makeSave,
  nodeModelsFor,
  turnEvents,
  withImageNode,
  withPreInjection,
}

/** 线上/本地产物都挂在这个路径下（`v2/vite.config.mjs` 的 base） */
export const APP_PATH = '/TavernGame/'

/** 与产品代码共用同一份键名；写错了这里会当场变红（读不到东西） */
export const KEYS = {
  cards: 'tg2.cards',
  saves: 'tg2.saves',
  presets: 'tg2.presets',
  settings: 'tg2.settings',
  nodeModels: 'tg2.nodeModels',
}

/** 存档库：与 `v2/src/indexeddb-store.ts` 同一份 schema（e2e 只读 / 替换，不依赖产品内部实现） */
const SAVES_DB = 'tavern-game'
const SAVES_STORE = 'saves'

/** 中文正则：断言「这句人话是中文」而不抄一份字面量（ascii 钩子也不许源码里出现中文） */
export const CJK = /[\u4e00-\u9fff]/

/** hash 路由（SPEC §1） */
export const route = {
  home: '#/',
  settings: '#/settings',
  edit: (cardId) => `#/edit/${cardId}`,
  editSave: (saveId) => `#/edit-save/${saveId}`,
  play: (cardId, saveId) => `#/play/${cardId}/${saveId}`,
}

/**
 * 编辑器里的两种读眼睛（CONTRACT §8.2）：
 *   · 公共提示词的眼睛在**右栏**：`[data-prompt-read][data-prompt-id]`
 *   · 上游的眼睛在**工作流细条**上：`[data-read-upstream][data-upstream-id]`（只有前面的节点有）
 */
export const promptRead = (promptId) => `[data-prompt-read][data-prompt-id="${promptId}"]`
export const upstreamRead = (upstreamId) => `[data-read-upstream][data-upstream-id="${upstreamId}"]`

/**
 * 故事流里的调试读数（CONTRACT §8.3）：**一个节点一张 trace 卡片**，卡片带节点 id 与回合号。
 * 提示词 / 预设这类读数都住在卡片里，所以必须带节点那一格 —— 拿全局 `[data-trace-prompt]`
 * 去读会命中多张（strict mode 直接红）。
 */
export const traceCard = (nodeId, turn) =>
  turn === undefined
    ? `[data-trace][data-trace-node="${nodeId}"]`
    : `[data-trace][data-trace-node="${nodeId}"][data-trace-turn="${turn}"]`
export const tracePrompt = (nodeId) => `${traceCard(nodeId)} [data-trace-prompt]`
export const tracePreset = (nodeId) => `${traceCard(nodeId)} [data-trace-preset]`

/** 一回合的合计读数行（紧凑一行：回合 / 总 token / 总耗时 / t/s），永远在 */
export const turnStatsRow = (turn) => `[data-turn-stats][data-turn-stats-turn="${turn}"]`

/**
 * 「生成中」那一行的进度采样器（2026-12-10 定形）：把 `[data-progress]` **出现过**的
 * 每个值按顺序记下来（相邻重复只留一个）。
 *
 * 为什么不能只轮询：最后一个节点的 trace 与「回合成功」之间只隔一次 IndexedDB 写 ——
 * 100 那一格在 DOM 里只活几毫秒，100ms 一次的轮询抓不到。
 * 为什么读 mutation record 而不是只读当前 DOM：万一某一批里「设成 100」与「整行删掉」
 * 落在同一帧，只想当前 DOM 就会漏掉 100；记录里的 target / addedNodes 即使已经脱离文档，
 * 属性仍然读得到。
 * 采样器只是读数，不改产品状态（不造件、不借件）。
 */
export async function watchProgress(page) {
  await page.evaluate(`(() => {
    window.__progressSeen = []
    const push = (value) => {
      if (value === null || value === undefined) return
      const seen = window.__progressSeen
      if (seen[seen.length - 1] !== value) seen.push(value)
    }
    const read = (node) => {
      if (!(node instanceof Element)) return
      if (node.matches('[data-progress-ring]')) push(node.getAttribute('data-progress'))
      for (const ring of node.querySelectorAll('[data-progress-ring]')) {
        push(ring.getAttribute('data-progress'))
      }
    }
    const record = () => {
      const ring = document.querySelector('[data-progress-ring]')
      push(ring === null ? null : ring.getAttribute('data-progress'))
    }
    new MutationObserver((records) => {
      let lastAttributeTarget = null
      for (const mutation of records) {
        if (mutation.type === 'attributes') {
          // 旧值也必须记：同一批里连改几格时，只看当前 DOM 只剩最后一格
          push(mutation.oldValue)
          lastAttributeTarget = mutation.target
        } else {
          for (const node of mutation.addedNodes) read(node)
        }
      }
      // 最后那一格的新值：即使整行已经在本批里被删掉，记录里的 target 属性仍然读得到
      if (lastAttributeTarget !== null) push(lastAttributeTarget.getAttribute('data-progress'))
      record()
    }).observe(document.documentElement, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeOldValue: true,
      attributeFilter: ['data-progress'],
    })
    setInterval(record, 10)
  })()`)
}

/** 采样器见过的进度序列（先 `watchProgress` 才可读；没有就返回空数组） */
export async function seenProgress(page) {
  return page.evaluate('window.__progressSeen ?? []')
}

/**
 * 「已用 N 秒」里的 N。文案不合「已用 {seconds} 秒」就当场判红 ——
 * 别让 `Number(undefined)` 变成 NaN 悄悄混过去。
 */
export async function elapsedSeconds(page) {
  const text = ((await page.locator('[data-generating-elapsed]').textContent()) ?? '').trim()
  const match = text.match(/^已用\s*(\d+)\s*秒$/)
  expect(match, `elapsed text must read 已用 N 秒, got: ${text}`).not.toBeNull()
  return Number(match[1])
}

/**
 * 首次打开会种一张内置示例卡（晨风镇），标记住 `tg2.settings.sampleSeeded`（README/契约 §2.4）。
 *
 * 所以 `boot()` 默认**先把「已经种过了」的标记写进去**：已有用例的前提都是
 * 「首页上没有示例卡」（空态 / 只有自己种的那张卡），它们不该被这张卡影响。
 * 只有 `sample: true` 的那条用例**不写标记** —— 那是唯一该看见「首次打开」的用例。
 */
export const SEEDED_MARKER = { sampleSeeded: true }

/**
 * 打开应用。`storage` 里给的对象会被 JSON 序列化后写进 localStorage，
 * **只在第一次导航时写**（刷新不再写，否则持久化判据是假的）。
 *
 * `KEYS.saves` 仍然可以种：首次加载 `storage.init()` 会把它一次性迁进 IndexedDB 并删掉旧键。
 * 但**应用已经加载完之后**再换存档别走这里（init 已经跑过）—— 用 `writeSaves()` 再 `reload()`。
 *
 * @param {object}  options
 * @param {object?} options.storage  种进 `tg2.*` 的键（对象会被 JSON 序列化）
 * @param {string?} options.hash     打开的路由
 * @param {string?} options.query    `?debug=1` 这类查询串（放在 hash 之前）
 * @param {boolean} options.sample   true = **不写** sampleSeeded 标记（这条用例要看首次打开）
 */
export async function boot(page, { storage = null, hash = route.home, query = '', sample = false } = {}) {
  const seed = { ...(storage ?? {}) }
  if (!sample) {
    // 与调用方给的 settings 合并（别把 theme / editorColumns 冲掉），再补上「已种过」标记
    const given = seed[KEYS.settings]
    seed[KEYS.settings] = { ...(given && typeof given === 'object' ? given : {}), ...SEEDED_MARKER }
  }
  if (Object.keys(seed).length > 0) {
    const payload = JSON.stringify(seed)
    await page.addInitScript(`
      (() => {
        if (window.sessionStorage.getItem('tg2-e2e-seeded') === '1') return
        window.sessionStorage.setItem('tg2-e2e-seeded', '1')
        const seed = ${payload}
        for (const key of Object.keys(seed)) {
          const value = seed[key]
          window.localStorage.setItem(key, typeof value === 'string' ? value : JSON.stringify(value))
        }
      })()
    `)
  }
  await page.goto(`${APP_PATH}${query}${hash}`)
}

/**
 * 页面里打开存档库。DB 不存在时按产品同一份 schema 建（store `saves` / keyPath `key` /
 * index `order`）—— helper 可能先于应用第一次 `init()` 被调用，不能留下一个没有 store 的库。
 */
const OPEN_SAVES_DB = `(async () => {
  const request = indexedDB.open(${JSON.stringify(SAVES_DB)}, 1)
  request.onupgradeneeded = () => {
    const database = request.result
    if (database.objectStoreNames.contains(${JSON.stringify(SAVES_STORE)})) return
    const store = database.createObjectStore(${JSON.stringify(SAVES_STORE)}, { keyPath: 'key' })
    store.createIndex('order', 'order')
  }
  return await new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
})()`

/**
 * 读全部存档（IDB 里的 `raw`，按 `order` 升序）。
 *
 * 存档已经从 `localStorage` 迁到 IndexedDB：**别再从 `tg2.saves` 读** —— 首次加载迁移成功之后
 * 那个键会被删掉，读它只会拿到 null。
 */
export async function readSaves(page) {
  return page.evaluate(`(async () => {
    const database = await ${OPEN_SAVES_DB}
    const records = await new Promise((resolve, reject) => {
      const transaction = database.transaction(${JSON.stringify(SAVES_STORE)}, 'readonly')
      const request = transaction.objectStore(${JSON.stringify(SAVES_STORE)}).index('order').getAll()
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error)
    })
    database.close()
    return records.sort((left, right) => left.order - right.order).map((record) => record.raw)
  })()`)
}

/**
 * 整体替换存档库（清空后按数组顺序逐条写）并删掉 `tg2.saves`。
 *
 * 只给「页面已经加载完之后要换存档」的用例用（例如改完再刷新）；应用的内存缓存不会跟着变，
 * 所以调用方改完要 `page.reload()`。首次加载的种子仍走 `boot()` 的 localStorage（迁移会导入）。
 */
export async function writeSaves(page, saves) {
  await page.evaluate(`(async () => {
    const saves = ${JSON.stringify(saves)}
    const database = await ${OPEN_SAVES_DB}
    const transaction = database.transaction(${JSON.stringify(SAVES_STORE)}, 'readwrite')
    const store = transaction.objectStore(${JSON.stringify(SAVES_STORE)})
    store.clear()
    const used = new Set()
    saves.forEach((raw, order) => {
      const id = raw !== null && typeof raw === 'object' ? raw.id : undefined
      let key = typeof id === 'string' && id !== '' && !used.has(id) ? id : ''
      if (key === '') {
        let serial = used.size + 1
        while (used.has('k-' + serial)) serial += 1
        key = 'k-' + serial
      }
      used.add(key)
      store.put({ key, order, raw })
    })
    await new Promise((resolve, reject) => {
      transaction.oncomplete = () => resolve()
      transaction.onerror = () => reject(transaction.error)
      transaction.onabort = () => reject(transaction.error ?? new Error('transaction aborted'))
    })
    database.close()
    window.localStorage.removeItem(${JSON.stringify(KEYS.saves)})
  })()`)
}

/**
 * 「盘上没动」的规范串：IndexedDB 存的是 JSON 值，没有 localStorage 那种原始字符串。
 * 统一按 `order` 排好、对象键递归排序再 `JSON.stringify` —— 比的是值，不是键序 / 空白。
 */
export function canonicalJson(value) {
  const sorted = (item) => {
    if (Array.isArray(item)) return item.map(sorted)
    if (item !== null && typeof item === 'object') {
      return Object.fromEntries(
        Object.keys(item)
          .sort()
          .map((key) => [key, sorted(item[key])]),
      )
    }
    return item
  }
  return JSON.stringify(sorted(value))
}

/**
 * 读一个键（解析成对象）。
 * 存档透明走 IndexedDB；卡 / 预设 / 设置 / 模型映射仍读 localStorage。
 */
export async function readStorage(page, key) {
  if (key === KEYS.saves) return readSaves(page)
  return page.evaluate(`JSON.parse(window.localStorage.getItem(${JSON.stringify(key)}) ?? 'null')`)
}

/**
 * 读一个键的**原始字符串**（不解析）。
 * 存档没有 localStorage 原始字符串了 ⇒ 返回规范化后的 raw 数组（`canonicalJson`，按 order 排序）；
 * 别的键仍是 localStorage 的原始字符串，「坏数据没被顺手回写」那条字节判据靠它。
 */
export async function readRaw(page, key) {
  if (key === KEYS.saves) return canonicalJson(await readSaves(page))
  return page.evaluate(`window.localStorage.getItem(${JSON.stringify(key)})`)
}

/**
 * 保存编辑器草稿：点【保存】→ 有非阻塞警告就点「仍然保存」→ 等成功提示（`[data-save-ok]`）。
 *
 * 阶段 6 起保存多了警告层（§5）：`time.reads=[]` 这类「节点没有读 / 写」会让保存先弹 `[data-save-warning]`，
 * 点「仍然保存」才真写盘。只给**预期保存成功**的用例用；专门断言警告层或硬错误的用例自己点，
 * 不许用这个把警告吞掉。
 */
export async function saveCard(page) {
  await page.locator('[data-save-card]').click()
  const warning = page.locator('[data-save-warning]')
  const saved = page.locator('[data-save-ok]')
  await expect(warning.or(saved)).toBeVisible()
  if ((await warning.count()) > 0) await page.locator('[data-warning-save]').click()
  await expect(saved).toBeVisible()
}

/**
 * 保存并返回**硬错误清单**的条数（0 = 成功；成功时同样过警告层）。
 * 给既要断言「保存被拦 / 通过」又不想自己写两段等待的既有用例用。
 */
export async function saveDraft(page) {
  await page.locator('[data-save-card]').click()
  // 等这一次保存「有结果」：三态里任意一个出现即可；随后再断言它们互斥
  await page.waitForFunction(
    `() => document.querySelector('[data-save-warning], [data-save-ok], [data-save-errors]') !== null`,
    null,
    { timeout: 5_000 },
  )
  const warning = page.locator('[data-save-warning]')
  const errors = page.locator('[data-save-errors]')
  if ((await warning.count()) > 0) {
    // 硬校验通过了才会弹警告层 ⇒ 上一次的硬错误清单到这一刻必须已经清掉（不许两态并存）
    await expect(errors, '警告层出现时硬错误清单必须已经清空').toHaveCount(0)
    await page.locator('[data-warning-save]').click()
    await expect(page.locator('[data-save-ok]')).toBeVisible()
  }
  return errors.count()
}

/** 当前 localStorage 用到的键（看有没有往 tg2.* 之外写） */
export async function storageKeys(page) {
  return page.evaluate('Object.keys(window.localStorage).sort()')
}

/**
 * 结构探针：横向溢出 + 元素伸出视口。
 * 与旧站 `e2e/probe.ts` 同一套判据（阈值也同一份），但这一份只认 v2 的钩子。
 */
export const PROBE = `(() => {
  const vw = window.innerWidth
  const offenders = []
  for (const el of document.querySelectorAll('body *')) {
    const r = el.getBoundingClientRect()
    if (r.width <= 0.5 || r.height <= 0.5) continue
    if (r.right > vw + 1 || r.left < -1) {
      const cls = typeof el.className === 'string' ? el.className.split(' ').slice(0, 2).join('.') : ''
      const tag = el.tagName.toLowerCase() + (cls ? '.' + cls : '')
      offenders.push(tag + ' [' + Math.round(r.left) + '..' + Math.round(r.right) + ']')
    }
  }
  return {
    overflow: document.documentElement.scrollWidth - vw,
    offenders: [...new Set(offenders)].slice(0, 8),
    page: document.querySelector('[data-page]') ? document.querySelector('[data-page]').getAttribute('data-page') : null,
  }
})()`

/** 三条结构判据里 v2 这一刻用得上的两条（24px 点按目标归组件故事那一层） */
export function expectClean(probe) {
  expect(probe.overflow, '不能横向溢出').toBeLessThanOrEqual(1)
  expect(probe.offenders, '元素不能伸出视口').toEqual([])
}

/** 拖一个分隔条（相对当前位置横向拖 dx 像素） */
export async function dragSplitter(page, which, dx) {
  const handle = page.locator(`[data-splitter="${which}"]`)
  const box = await handle.boundingBox()
  const x = box.x + box.width / 2
  const y = box.y + box.height / 2
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x + dx, y, { steps: 10 })
  await page.mouse.up()
}

/** 量一个元素当前的宽（四舍五入到整数像素） */
export async function widthOf(page, selector) {
  const box = await page.locator(selector).boundingBox()
  return Math.round(box.width)
}

/**
 * 走一个回合：写行动 → 点发送 → 等这条行动对应的正文出现。
 * `expected` 是这一回合跑完之后**故事流里正文的条数**（不是回合数）。
 */
export async function playTurn(page, action, expectedNarrationCount) {
  await page.locator('[data-action-input]').fill(action)
  await page.locator('[data-send]').click()
  await expect(page.locator('[data-line="narration"]')).toHaveCount(expectedNarrationCount, {
    timeout: 15_000,
  })
  await expect(page.locator('[data-stop]')).toHaveCount(0)
}

/**
 * 页面里的「自动展开」：每出现一个还没点过的详情按钮就点开。
 *
 * `openStory(debug=true)` 用它把「看 trace」这件事恢复成旧调试开关的便利 ——
 * 但它点的是**每一轮自己的按钮**，产品侧没有任何全局开关（2026-12-11 定形）。
 * 只点一次每个回合 / 失败卡：用例自己收起之后不会被这个观察器重新点开。
 */
const AUTO_EXPAND_DETAILS = `(() => {
  // 第二次调用（同一个文档里再 openStory(debug=true) 换存档）只重置闭包状态：
  // 观察器还是同一个，但它记的「这些回合已经点过」属于上一份存档 —— 不清掉，
  // 新存档里同号的回合就会被当成“已展开”而永远不点。
  if (window.__autoExpandDetails) {
    if (window.__resetAutoExpandDetails) window.__resetAutoExpandDetails()
    return
  }
  window.__autoExpandDetails = true
  const expandedTurns = new Set()
  let failedExpanded = false
  window.__resetAutoExpandDetails = () => {
    expandedTurns.clear()
    failedExpanded = false
  }
  const expand = () => {
    for (const toggle of document.querySelectorAll('[data-turn-details-toggle][data-on="false"]')) {
      const turn = toggle.getAttribute('data-details-turn')
      if (expandedTurns.has(turn) || !toggle.isConnected) continue
      toggle.click()
      expandedTurns.add(turn)
    }
    const failed = document.querySelector('[data-failed-details-toggle][data-on="false"]')
    if (!failedExpanded && failed !== null && failed.isConnected) {
      failed.click()
      failedExpanded = true
    }
  }
  new MutationObserver(expand).observe(document.documentElement, { childList: true, subtree: true })
  expand()
})()`

/** 一个已完成回合的详情按钮（挂在那一轮的 `[data-turn-stats]` 行里） */
export const turnDetailsToggle = (turn) => `[data-turn-details-toggle][data-details-turn="${turn}"]`

/** 点开一个已完成回合的详情（收起状态下再点一次就是收起，由调用方决定点几次） */
export async function expandTurnDetails(page, turn) {
  const toggle = page.locator(`${turnStatsRow(turn)} ${turnDetailsToggle(turn)}`)
  await expect(toggle, `第 ${turn} 回合的合计行里没有详情按钮`).toHaveCount(1)
  await toggle.click()
}

/**
 * 展开页面上现有的全部详情：已完成回合（每轮自己的按钮）+ 失败回合（自己的按钮）。
 * 没有 trace 的回合没有按钮，自然跳过。
 */
export async function expandAllDetails(page) {
  const turns = await page
    .locator('[data-turn-details-toggle][data-on="false"]')
    .evaluateAll((elements) => elements.map((element) => element.getAttribute('data-details-turn')))
  for (const turn of new Set(turns)) {
    await page.locator(`${turnStatsRow(turn)} ${turnDetailsToggle(turn)}`).click()
  }
  const failed = page.locator('[data-failed-details-toggle][data-on="false"]')
  if ((await failed.count()) > 0) await failed.first().click()
}

/**
 * 进对话页。
 *
 * `debug: true` = **展开每一轮自己的详情**（以及失败回合的详情）—— 2026-12-11 起
 * 产品侧没有全局调试开关，`?debug=1` 也不再展开任何东西；这个选项只替调用方
 * 把「点开看 trace」做掉，并且对**之后才出现**的按钮（例如生成中的那一轮）同样生效。
 *
 * `query` 原样拼在 hash 之前（测 `?debug=1` 不再展开任何东西时用）。
 *
 * 🔴 没有封面、没有开始按钮（CONTRACT §8.3）：打开就看见故事流与输入区。
 */
export async function openStory(page, cardId, saveId, { debug = false, query = '' } = {}) {
  if (debug) await page.addInitScript(AUTO_EXPAND_DETAILS)
  await page.goto(`${APP_PATH}${query}${route.play(cardId, saveId)}`)
  await expect(page.locator('[data-page="play"]')).toBeVisible()
  await expect(page.locator('[data-story]')).toBeVisible()
  if (debug) {
    // `addInitScript` 只在**新文档**里跑；从首页 / 同一页走 hash 过来是 same-document 导航，
    // 观察器不会自己装上 ⇒ 必须在当前文档里补装一次（`AUTO_EXPAND_DETAILS` 自带去重守卫）。
    await page.evaluate(AUTO_EXPAND_DETAILS)
    await expandAllDetails(page)
  }
}

/**
 * 从首页给某张卡新建一个存档，返回新存档的 id。
 * 新存档按 `order` 排在列表末尾 —— 这里读 IDB 取最后一个，不靠界面文案。
 * 点完之后**等库里的记录数 +1**：写盘是异步 Promise，点完立刻读会撞上事务还没提交的那一瞬。
 */
export async function createSave(page, cardId) {
  await page.goto(`${APP_PATH}${route.home}`)
  const before = (await readSaves(page)).length
  await page.locator(`[data-card-id="${cardId}"]`).click()
  await page.locator('[data-new-save]').click()
  await expect.poll(async () => (await readSaves(page)).length).toBe(before + 1)
  const saves = await readSaves(page)
  return saves[saves.length - 1].id
}

/** mock 预设的一个慢速版本（让「流式中 / 可停止」这两件事在界面上真的看得见） */
export function slowMock(delayMs = 40) {
  return { ...MOCK_PRESET, mockChunkDelayMs: delayMs }
}

/**
 * OpenAI 风格的 SSE 正文（只发正文增量）—— 给 `page.route` 顶替服务商用。
 * 与真实服务商同一形状：`data: {...chunk}` 若干帧 + `data: [DONE]`。
 *
 * `call` 可选：给了就在正文之后补一帧 `tool_calls`（流式通道里的工具调用），
 * 收尾帧的 `finish_reason` 跟着变成 `tool_calls` —— 「流式 + 工具调用」的用例靠它。
 */
export function openAiSse(chunks, call = null) {
  const frames = chunks.map((text) =>
    JSON.stringify({
      id: 'chatcmpl-1',
      object: 'chat.completion.chunk',
      created: 1,
      model: 'fake-model',
      choices: [{ index: 0, delta: { content: text }, finish_reason: null }],
    }),
  )
  if (call !== null) {
    frames.push(
      JSON.stringify({
        id: 'chatcmpl-1',
        object: 'chat.completion.chunk',
        created: 1,
        model: 'fake-model',
        choices: [
          {
            index: 0,
            delta: {
              tool_calls: [
                {
                  index: 0,
                  id: 'call_1',
                  type: 'function',
                  function: { name: call.name, arguments: JSON.stringify(call.args) },
                },
              ],
            },
            finish_reason: null,
          },
        ],
      }),
    )
  }
  frames.push(
    JSON.stringify({
      id: 'chatcmpl-1',
      object: 'chat.completion.chunk',
      created: 1,
      model: 'fake-model',
      choices: [{ index: 0, delta: {}, finish_reason: call === null ? 'stop' : 'tool_calls' }],
    }),
  )
  return frames.map((frame) => `data: ${frame}\n\n`).join('') + 'data: [DONE]\n\n'
}
