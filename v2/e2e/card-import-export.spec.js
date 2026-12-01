/**
 * 首页「单卡」导入 / 导出（SPEC §5 的文件往返）。
 *
 * 这一份是**契约**：钩子 / 行为要改，先改这里的期望 —— 别让实现单独漂走。
 *
 * 钉的钩子（实现必须照这个长）：
 *   · `[data-import-card]` —— 导入按钮，**紧跟**「新建卡」，同在那个卡列表表头里；
 *   · `[data-import-file]` —— 导入用的隐藏 `<input type="file">`（点导入按钮打开它；测试直接往里塞文件）；
 *   · `[data-card-rename] + [data-card-export] + [data-card-delete]` —— 每行的导出按钮**夹在**改名与删除之间；
 *   · `[data-import-error]` —— 导入失败时**页内**那一句中文原因（不是整页错误面板）。
 *
 * 判据分五件：位置、导出的文件内容 / 文件名、导入（新 runtime id / 原卡不动 / 选中 / 落盘）、
 * 失败（坏 JSON / 数组 / 缺字段 ⇒ 页内错、一个字节不写）、以及两条边界
 * （卡表整表读不出来时导入按钮不许出现；取消选择与同一份文件再选一次都不许凭空多卡）。
 *
 * 🔴 **导出有两条路，内容与文件名必须是同一份**：
 *   · 浏览器有 `window.showSaveFilePicker`（Chromium / 安全上下文）⇒ 原生「另存为」：
 *     `suggestedName` 是净化后的卡名 + `.json`，`createWritable().write()` 写整张卡，`close()` 收尾；
 *     玩家取消（`AbortError`）⇒ 不写、不下载、不报错；**不许同时再走 `<a download>` 兜底**。
 *   · 没有这个 API（Firefox / 非安全上下文）⇒ 仍走 `<a download>`，文件名不变。
 *   所以下载路径的用例要显式 `delete window.showSaveFilePicker`，否则 headless Chromium 也会走另存为。
 *
 * 🔴 三条纪律：
 *   · **不做写盘猜**：导入失败 / 取消 / 导出都比 `readRaw` 的**原始字节**（cards / saves / nodeModels 各一份）；
 *   · **不碰 save / nodeModels**：导入导出都不是建存档 —— 那两个键的字节全程逐字不变
 *     （导入成功后从界面新建存档那一下是**另一件事**，放在所有「没写盘」断言之后）；
 *   · **文件名净化**分两层量：先抓应用写进 `a.download` 的原名（必须已经合法），再看浏览器交出的
 *     `suggestedFilename()`（玩家真正拿到的名字）。具体替换成 `_` 还是 `-` 不钉死，但名字的成分必须保住。
 */
import { Buffer } from 'node:buffer'
import { expect, test } from '@playwright/test'
import {
  boot,
  CJK,
  KEYS,
  makeCard,
  makeSave,
  MOCK_PRESET,
  nodeModelsFor,
  readRaw,
  readStorage,
} from './support/app.js'

const CARD_ID = 'c1'
/** 导入用的隐藏 file input —— 实现必须给它这个钩子（见文件头） */
const IMPORT_INPUT = '[data-import-file]'
/** 导入后的卡必须是运行时不透明 id（与首页「新建卡」同一套生成器） */
const RUNTIME_ID = /^c-[0-9a-f-]{36}$/
/** 文件名里不许出现的字符（Windows 的非法集合） */
const FORBIDDEN_NAME = /[<>:"\\/|?*]/

/**
 * 假的「另存为」：`showSaveFilePicker` 返回一个 handle，记录
 * `suggestedName`（options 里那一格）、`write` 写进来的正文、`close` 调用次数。
 */
const SAVE_PICKER_STUB = `
  (() => {
    window.__savePicker = { calls: [], written: [], closed: 0 }
    window.showSaveFilePicker = async (options) => {
      window.__savePicker.calls.push({
        suggestedName: options?.suggestedName,
        types: options?.types,
      })
      return {
        createWritable: async () => ({
          write: async (contents) => {
            window.__savePicker.written.push(typeof contents === 'string' ? contents : await contents.text())
          },
          close: async () => {
            window.__savePicker.closed += 1
          },
        }),
      }
    }
  })()
`

/** 玩家在保存对话框里点取消：`showSaveFilePicker` 以 `AbortError` 拒绝 */
const SAVE_PICKER_CANCEL_STUB = `
  (() => {
    window.__savePicker = { calls: [], written: [], closed: 0 }
    window.showSaveFilePicker = async (options) => {
      window.__savePicker.calls.push({ suggestedName: options?.suggestedName })
      throw new DOMException('', 'AbortError')
    }
  })()
`

/** 下载兜底的探针：`<a download>.click()` 与 `URL.createObjectURL` 各算几次 */
const DOWNLOAD_SPY = `
  (() => {
    window.__downloadSpy = { anchorDownloads: 0, objectUrls: 0 }
    const click = HTMLAnchorElement.prototype.click
    HTMLAnchorElement.prototype.click = function () {
      if (typeof this.download === 'string' && this.download !== '') {
        window.__downloadSpy.anchorDownloads += 1
      }
      return click.call(this)
    }
    const createObjectURL = URL.createObjectURL.bind(URL)
    URL.createObjectURL = (object) => {
      window.__downloadSpy.objectUrls += 1
      return createObjectURL(object)
    }
  })()
`

/** 一页的种子：一张卡 + 它的存档 + 模型映射（后两样专门用来量「导入导出没碰它们」） */
function seed(card = makeCard()) {
  return {
    [KEYS.cards]: [card],
    [KEYS.saves]: [makeSave(card)],
    [KEYS.nodeModels]: { [card.id]: nodeModelsFor(card) },
    [KEYS.presets]: [MOCK_PRESET],
  }
}

/** 盘上三个键的原始字节快照（判「一个字节都没写」只认它） */
async function rawSnapshot(page) {
  return {
    cards: await readRaw(page, KEYS.cards),
    saves: await readRaw(page, KEYS.saves),
    nodeModels: await readRaw(page, KEYS.nodeModels),
  }
}

/** 一份合法的卡文件：id 是「别的机器上那张卡」的 id，名字与正文都带记号 */
function cardFile() {
  const base = makeCard({ id: 'c-from-file', name: 'IMPORTED_CARD' })
  return {
    ...base,
    state: base.state.map((element) =>
      element.code === '1' ? { ...element, initial: { 1: 'IMPORTED_STATE_VALUE' } } : element,
    ),
    prompts: base.prompts.map((prompt) =>
      prompt.id === 'pr1' ? { ...prompt, body: 'IMPORTED_PROMPT_BODY' } : prompt,
    ),
  }
}

/** Playwright 的内存文件：不落盘（项目盘是 F:，别往别处写临时件） */
function filePayload(card, name = 'card.json') {
  return { name, mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(card)) }
}

/** 走真实入口：点导入按钮 → 在文件选择框里选一份文件 */
async function importThroughChooser(page, payload) {
  const [chooser] = await Promise.all([
    page.waitForEvent('filechooser'),
    page.locator('[data-import-card]').click(),
  ])
  await chooser.setFiles(payload)
}

/** 点导出并接住 Playwright 的下载事件 */
async function exportOf(page, cardId) {
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.locator(`[data-card-id="${cardId}"] [data-card-export]`).click(),
  ])
  expect(await download.failure(), '下载失败了').toBeNull()
  return download
}

/** 把下载流读完（不落盘）并解析成 JSON */
async function downloadJson(download) {
  const stream = await download.createReadStream()
  expect(stream, '下载没有内容').not.toBeNull()
  const chunks = []
  for await (const chunk of stream) chunks.push(chunk)
  const text = Buffer.concat(chunks).toString('utf8')
  return JSON.parse(text)
}

test('位置：导入紧跟「新建卡」；导出夹在「改名」与「删除」之间', async ({ page }) => {
  await boot(page, { storage: seed() })
  await expect(page.locator('[data-page="home"]')).toBeVisible()

  // 同一个表头里紧挨着：CSS 相邻兄弟选择器就是「immediately after」
  await expect(
    page.locator('[data-new-card] + [data-import-card]'),
    '导入按钮不在「新建卡」紧后面',
  ).toHaveCount(1)
  await expect(page.locator('[data-import-card]')).toHaveCount(1)
  // 导入按钮属于卡列表表头，不属于某一张卡的行
  await expect(page.locator('[data-card-id] [data-import-card]')).toHaveCount(0)

  // 一行里三个动作的顺序：改名 → 导出 → 删除，且两两相邻
  await expect(
    page.locator(`[data-card-id="${CARD_ID}"] [data-card-rename] + [data-card-export] + [data-card-delete]`),
    '导出按钮没有夹在改名与删除之间',
  ).toHaveCount(1)

  // 隐藏的 file input 真的存在，而且是文件输入
  const input = page.locator(IMPORT_INPUT)
  await expect(input, '没有导入用的 file input').toHaveCount(1)
  await expect(input).toHaveAttribute('type', 'file')
})

test('导出（下载兜底）：单张卡对象（不是数组），名字 / 内容 / schemaVersion / id 都在，文件名用净化后的卡名 + .json', async ({
  page,
}) => {
  const card = makeCard({ name: 'Export / Probe: One' })
  const other = makeCard({ id: 'c2', name: 'other card' })
  // 这一条钉的是**没有原生另存为**时的那条路：删掉 picker，否则 headless Chromium 也会走它
  // （headless 没有保存对话框，真 picker 会以 AbortError 拒绝 ⇒ 看不到下载）
  await page.addInitScript('delete window.showSaveFilePicker')
  // 应用写进 a.download 的**原名**（浏览器会再净化一次，那一层不算应用的功劳）——
  // init script 必须在导航前装上
  await page.addInitScript(`
    (() => {
      window.__downloadNames = []
      const click = HTMLAnchorElement.prototype.click
      HTMLAnchorElement.prototype.click = function () {
        if (typeof this.download === 'string' && this.download !== '') {
          window.__downloadNames.push(this.download)
        }
        return click.call(this)
      }
    })()
  `)
  await boot(page, {
    storage: {
      [KEYS.cards]: [card, other],
      [KEYS.saves]: [makeSave(other)],
      [KEYS.nodeModels]: { [other.id]: nodeModelsFor(other) },
      [KEYS.presets]: [MOCK_PRESET],
    },
  })
  // 先选旁边那张：导出必须导出**被点的那一行**，不是「当前选中」的那张
  await page.locator('[data-card-id="c2"]').click()
  const before = await rawSnapshot(page)

  const download = await exportOf(page, CARD_ID)
  const payload = await downloadJson(download)

  expect(Array.isArray(payload), '导出的是数组，不是单张卡').toBe(false)
  expect(typeof payload, '导出的不是对象').toBe('object')
  expect(payload.schemaVersion, '导出缺 schemaVersion').toBe(1)
  expect(payload.id, '导出的不是被点的那张卡').toBe(card.id)
  expect(payload.name, '名字没原样带出').toBe(card.name)
  expect(payload.state, '卡的内容没原样带出').toEqual(card.state)
  expect(payload.prompts, '提示词没原样带出').toEqual(card.prompts)
  expect(payload.chain, '工作流没原样带出').toEqual(card.chain)

  // 文件名：应用自己写进 a.download 的原名必须已经合法；玩家拿到的 suggestedFilename 也是
  const rawNames = await page.evaluate('window.__downloadNames')
  expect(rawNames, '导出没有走 a[download].click()，抓不到应用写的文件名').toHaveLength(1)
  const rawName = rawNames[0]
  expect(rawName, '原始文件名没用卡名').not.toBe(`${card.name}.json`)
  expect(rawName, '原始文件名不是 .json 结尾').toMatch(/\.json$/)
  expect(rawName, `原始文件名里还有非法字符：${rawName}`).not.toMatch(FORBIDDEN_NAME)
  expect(rawName, '原始文件名首尾多了空白').toBe(rawName.trim())
  for (const token of ['Export', 'Probe', 'One']) {
    expect(rawName, `原始文件名丢了卡名里的一段：${token}`).toContain(token)
  }
  const filename = download.suggestedFilename()
  expect(filename, '下载文件名不是 .json 结尾').toMatch(/\.json$/)
  expect(filename, '下载文件名里还有非法字符').not.toMatch(FORBIDDEN_NAME)
  for (const token of ['Export', 'Probe', 'One']) {
    expect(filename, `下载文件名丢了卡名里的一段：${token}`).toContain(token)
  }

  // 导出是只读动作：三个键的原始字节逐字不变
  expect(await rawSnapshot(page), '导出动了盘').toEqual(before)
})

test('导出（原生另存为）：suggestedName 合法、写入整张卡、close 一次，且不触发下载兜底', async ({ page }) => {
  const card = makeCard({ name: 'Export / Probe: One' })
  await page.addInitScript(SAVE_PICKER_STUB)
  await page.addInitScript(DOWNLOAD_SPY)
  const downloads = []
  const pageErrors = []
  page.on('download', (download) => downloads.push(download))
  page.on('pageerror', (error) => pageErrors.push(error))
  await boot(page, { storage: seed(card) })
  const before = await rawSnapshot(page)

  await page.locator(`[data-card-id="${CARD_ID}"] [data-card-export]`).click()

  // 写文件是异步的：等到 close 才算这一次导出走完
  await expect.poll(() => page.evaluate('window.__savePicker.closed'), { timeout: 5_000 }).toBe(1)
  const picker = await page.evaluate('window.__savePicker')
  expect(picker.calls, '没有调用 showSaveFilePicker').toHaveLength(1)
  expect(picker.written, 'createWritable().write 不是一次').toHaveLength(1)
  expect(picker.closed, 'close 不是一次').toBe(1)

  // 文件名：和下载兜底同一个净化后的卡名 + .json
  const suggestedName = picker.calls[0].suggestedName
  expect(suggestedName, '没给 suggestedName').toEqual(expect.any(String))
  expect(suggestedName, '建议文件名不是 .json 结尾').toMatch(/\.json$/)
  expect(suggestedName, `建议文件名里还有非法字符：${suggestedName}`).not.toMatch(FORBIDDEN_NAME)
  expect(suggestedName, '建议文件名首尾多了空白').toBe(suggestedName.trim())
  expect(suggestedName, '建议文件名直接用了卡名').not.toBe(`${card.name}.json`)
  for (const token of ['Export', 'Probe', 'One']) {
    expect(suggestedName, `建议文件名丢了卡名里的一段：${token}`).toContain(token)
  }

  // 内容：整张卡（不是数组、不是存档），与卡逐字段相同
  const payload = JSON.parse(picker.written[0])
  expect(Array.isArray(payload), '写入的是数组，不是单张卡').toBe(false)
  expect(payload, '写入的内容不是这张卡').toEqual(card)

  // picker 在时绝不能再走 a[download] / blob URL（两条路同时走 = 玩家收到两个文件）
  const spy = await page.evaluate('window.__downloadSpy')
  expect(spy.anchorDownloads, '有原生另存为还点了 <a download>').toBe(0)
  expect(spy.objectUrls, '有原生另存为还建了 blob URL').toBe(0)
  await page.waitForTimeout(300)
  expect(downloads, '有原生另存为还触发了下载').toHaveLength(0)
  expect(pageErrors, '另存为路径抛了未捕获异常').toEqual([])

  // 导出是只读动作
  expect(await rawSnapshot(page), '导出动了盘').toEqual(before)
})

test('导出（原生另存为）：玩家取消（AbortError）⇒ 不写、不下载、不报错', async ({ page }) => {
  await page.addInitScript(SAVE_PICKER_CANCEL_STUB)
  await page.addInitScript(DOWNLOAD_SPY)
  const downloads = []
  const pageErrors = []
  page.on('download', (download) => downloads.push(download))
  page.on('pageerror', (error) => pageErrors.push(error))
  await boot(page, { storage: seed() })
  const before = await rawSnapshot(page)

  await page.locator(`[data-card-id="${CARD_ID}"] [data-card-export]`).click()

  // 先证明这一次确实走到了 picker（否则「没写」可能只是根本没触发导出）
  await expect.poll(() => page.evaluate('window.__savePicker.calls.length'), { timeout: 5_000 }).toBe(1)
  await page.waitForTimeout(300)
  const picker = await page.evaluate('window.__savePicker')
  expect(picker.written, '取消之后还写了文件').toEqual([])
  expect(picker.closed, '取消之后还 close 了').toBe(0)

  const spy = await page.evaluate('window.__downloadSpy')
  expect(spy.anchorDownloads, '取消之后退回了 <a download>').toBe(0)
  expect(spy.objectUrls, '取消之后还建了 blob URL').toBe(0)
  expect(downloads, '取消之后还触发了下载').toHaveLength(0)
  expect(pageErrors, '取消路径抛了未捕获异常').toEqual([])
  expect(await rawSnapshot(page), '取消也写了盘').toEqual(before)

  await expect(page.locator('[data-page="home"]')).toBeVisible()
  await expect(page.locator('[data-error]'), '取消不该整页报错').toHaveCount(0)
})

test('导出（下载兜底）：picker 不存在时仍走 <a download>，下载内容与文件名照旧', async ({ page }) => {
  const card = makeCard({ name: 'Fallback / Probe: One' })
  await page.addInitScript('delete window.showSaveFilePicker')
  await boot(page, { storage: seed(card) })

  const download = await exportOf(page, CARD_ID)
  const payload = await downloadJson(download)
  expect(Array.isArray(payload), '兜底下载的是数组，不是单张卡').toBe(false)
  expect(payload.id, '兜底下载的不是这张卡').toBe(card.id)
  expect(payload.name, '兜底下载丢了卡名').toBe(card.name)

  const filename = download.suggestedFilename()
  expect(filename, '下载文件名不是 .json 结尾').toMatch(/\.json$/)
  expect(filename, `下载文件名里还有非法字符：${filename}`).not.toMatch(FORBIDDEN_NAME)
  for (const token of ['Fallback', 'Probe', 'One']) {
    expect(filename, `下载文件名丢了卡名里的一段：${token}`).toContain(token)
  }
})

test('导入成功：追加一张新卡（新 runtime id），名字 / 内容保留，原卡不动，落盘并被选中', async ({ page }) => {
  const existing = makeCard()
  const fileCard = cardFile()
  await boot(page, { storage: seed(existing) })
  const before = await rawSnapshot(page)
  const input = page.locator(IMPORT_INPUT)

  await input.setInputFiles(filePayload(fileCard))

  const cards = await readStorage(page, KEYS.cards)
  expect(cards, '导入后卡数不对').toHaveLength(2)
  expect(cards[0], '导入把既有卡改写了').toEqual(existing)
  expect(await readRaw(page, KEYS.cards), '导入没有落盘').not.toBe(before.cards)

  const imported = cards[1]
  expect(imported.id, '导入的卡没有新的运行时不透明 id').toMatch(RUNTIME_ID)
  expect(imported.id, '导入直接沿用了文件里的 id').not.toBe(fileCard.id)
  expect(imported.schemaVersion).toBe(1)
  expect(imported.name, '导入没保住名字').toBe(fileCard.name)
  expect(imported.state, '导入没保住状态内容').toEqual(fileCard.state)
  expect(imported.prompts, '导入没保住提示词内容').toEqual(fileCard.prompts)
  expect(imported.chain, '导入没保住工作流内容').toEqual(fileCard.chain)
  expect(imported.state[1].initial['1']).toBe('IMPORTED_STATE_VALUE')
  expect(imported.prompts.find((prompt) => prompt.id === 'pr1').body).toBe('IMPORTED_PROMPT_BODY')

  // 界面：新行在列表末尾、就是被选中的那一张
  const uiIds = await page
    .locator('[data-card-id]')
    .evaluateAll((nodes) => nodes.map((node) => node.getAttribute('data-card-id')))
  expect(uiIds, '导入的卡没有追加在列表末尾').toEqual([existing.id, imported.id])
  await expect(page.locator('[data-card-id].selected')).toHaveCount(1)
  await expect(page.locator(`[data-card-id="${imported.id}"]`)).toHaveClass(/\bselected\b/)
  await expect(page.locator('[data-new-save]'), '导入完「新建存档」不可用 = 导入卡没被选中').toBeEnabled()
  await expect(page.locator('[data-import-error]')).toHaveCount(0)

  // 导入不是建存档：saves / nodeModels 的原始字节逐字不变
  expect(await readRaw(page, KEYS.saves), '导入动了存档').toBe(before.saves)
  expect(await readRaw(page, KEYS.nodeModels), '导入动了模型映射').toBe(before.nodeModels)

  // 行为证据（在所有「没写盘」断言之后）：用选中态新建存档，落到的就是导入的这张卡
  await page.locator('[data-new-save]').click()
  const saves = await readStorage(page, KEYS.saves)
  expect(saves[saves.length - 1].cardId, '选中的不是导入的那张卡').toBe(imported.id)
})

test('同一份文件连导两次：两张卡、runtime id 不同', async ({ page }) => {
  const existing = makeCard()
  const fileCard = cardFile()
  await boot(page, { storage: seed(existing) })
  const input = page.locator(IMPORT_INPUT)
  const payload = filePayload(fileCard)

  await input.setInputFiles(payload)
  await input.setInputFiles(payload)

  const cards = await readStorage(page, KEYS.cards)
  expect(cards, '连导两次没有两张新卡').toHaveLength(3)
  const [first, second] = cards.slice(1)
  expect(first.id).toMatch(RUNTIME_ID)
  expect(second.id).toMatch(RUNTIME_ID)
  expect(first.id, '两次导入拿到同一个 id').not.toBe(second.id)
  expect(first.name).toBe(fileCard.name)
  expect(second.name).toBe(fileCard.name)
  await expect(page.locator('[data-card-id]')).toHaveCount(3)
})

test.describe('导入失败：页内报中文原因，一张卡都不加、一个字节都不写', () => {
  const cases = [
    { label: '坏 JSON', text: '{"schemaVersion":1,' },
    { label: '顶层是数组', text: JSON.stringify([makeCard()]) },
    { label: '缺必填字段', text: JSON.stringify({ schemaVersion: 1, id: 'c-broken', name: 'BROKEN' }) },
  ]
  for (const item of cases) {
    test(item.label, async ({ page }) => {
      await boot(page, { storage: seed() })
      const before = await rawSnapshot(page)
      const input = page.locator(IMPORT_INPUT)

      await input.setInputFiles({
        name: 'bad.json',
        mimeType: 'application/json',
        buffer: Buffer.from(item.text),
      })

      const error = page.locator('[data-import-error]')
      await expect(error, `${item.label} 没有页内报错`).toBeVisible()
      await expect(error).toHaveText(CJK)
      await expect(page.locator('[data-page="home"]')).toBeVisible()
      await expect(page.locator('[data-card-id]'), `${item.label} 之后多了一张卡`).toHaveCount(1)
      expect(await rawSnapshot(page), `${item.label} 之后盘上被写了`).toEqual(before)
    })
  }
})

test('卡表整表读不出来：导入按钮与新卡一起消失（否则一次导入就会覆盖盘上那张表）', async ({ page }) => {
  // 坏 JSON ⇒ HomePage 的 load() 抛错、整页只留错误面板（与「新建卡」同一条边界）
  await boot(page, { storage: { [KEYS.cards]: '{"not":"an array"}' } })

  await expect(page.locator('[data-page="home"]')).toBeVisible()
  await expect(page.locator('[data-error]')).toBeVisible()
  await expect(page.locator('[data-new-card]'), '读盘失败时「新建卡」还在').toHaveCount(0)
  await expect(page.locator('[data-import-card]'), '读盘失败时「导入」还在').toHaveCount(0)
  await expect(page.locator(IMPORT_INPUT), '读盘失败时 file input 还在').toHaveCount(0)
  await expect(page.locator('[data-card-export]')).toHaveCount(0)
})

test('取消文件选择框 = 什么都不做；导入后输入框清空，同一份文件还能再选一次', async ({ page }) => {
  const fileCard = cardFile()
  await boot(page, { storage: seed() })
  const before = await rawSnapshot(page)
  const payload = filePayload(fileCard)

  // ① 打开选择框又取消（空选择）⇒ 不长卡、不报错、不写盘
  const [chooser] = await Promise.all([
    page.waitForEvent('filechooser'),
    page.locator('[data-import-card]').click(),
  ])
  await chooser.setFiles([])
  await expect(page.locator('[data-card-id]')).toHaveCount(1)
  await expect(page.locator('[data-import-error]')).toHaveCount(0)
  expect(await rawSnapshot(page), '取消选择框也写了盘').toEqual(before)

  // ② 真选一份 ⇒ 长一张；输入框必须清空（否则浏览器不会再为同一份文件发 change）
  await importThroughChooser(page, payload)
  await expect(page.locator('[data-card-id]')).toHaveCount(2)
  const inputValue = await page.locator(IMPORT_INPUT).evaluate((element) => element.value)
  expect(inputValue, '导入完 file input 没清空，同一份文件再选一次不会触发').toBe('')

  // ③ 同一份文件再选一次 ⇒ 还能导入（第三张卡，id 与上一张不同）
  await importThroughChooser(page, payload)
  await expect(page.locator('[data-card-id]')).toHaveCount(3)
  const cards = await readStorage(page, KEYS.cards)
  expect(cards).toHaveLength(3)
  expect(cards[2].id).toMatch(RUNTIME_ID)
  expect(cards[2].id).not.toBe(cards[1].id)
  expect(cards[2].name).toBe(fileCard.name)
})
