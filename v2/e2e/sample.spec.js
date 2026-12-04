/**
 * 内置示例卡「晨风镇」（老板 2026-11-25 新增要求）：**首次打开有它，删了就不再回来**。
 *
 * 三件事非钉不可：
 *   ① **首次打开**（`tg2.settings.sampleSeeded` 还没落盘的机器）首页就有一张 `晨风镇`，
 *      结构是 v5 契约 §7 那棵树：时间 / 世界 / 玩家（`1.1` 区域 + `1.1.1` 地点）、
 *      3 个固定节点（id 是 `time/check/output`）、卡里**没有** `presetId`；
 *   ② **能删**：删掉之后列表真的空了，`tg2.cards` 也空了；
 *   ③ **不许复种**：刷新 / 再打开都不许把它种回来（标记一旦落盘就是一次性的）——
 *      这一条是「数据与项目本体分离」的实测口径：卡是数据、能被玩家彻底删掉。
 *
 * 🔴 **资产名不进玩家侧**（老板 2026-11-25 晚）：示例卡资产是 `v2/src/data/sample-card.json`，
 *    但种进盘里的卡是**克隆 + 运行时不透明 id** `c-<uuid>`（与新建卡同一套生成器）。
 *    ⇒ 首页 / 对话页 / 编辑器的 URL 里都只许有 `c-…` / `s-…`，不许出现 `morningwind` / `sample-card`。
 *
 * ⚠️ 这是唯一用 `boot(page, { sample: true })` 的用例（它不写标记 = 模拟真·首次打开）。
 *    其它所有用例靠 `boot()` 的默认标记躲开这张卡。
 */
import { URL, fileURLToPath } from 'node:url'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { expect, test } from '@playwright/test'
import { APP_PATH, boot, KEYS, readStorage, route } from './support/app.js'

/**
 * 内置样例的事实（来自 `v2/src/data/sample-card.json`；e2e 只钉「种进玩家盘里的就是这份资产」，
 * 逐条树形归 `v2/tests/sample-card-v5.test.js` 等单元判据）。
 *
 * ```text
 * 0 时间 / 1 世界地理（区域 → 地点 → 场景三层字典）/ 2 合法状态列表 / 3 合法心情列表 /
 * 4 玩家（4.5 玩家当前场景 ref）/ 5 主要角色（5.5 当前场景 ref）
 * chain: time / check / node-1 / output；panels: 左「地图」，右「时间 / 玩家 / 场景中的角色」
 * ```
 */
const HERE = dirname(fileURLToPath(import.meta.url))
const ASSET = JSON.parse(readFileSync(join(HERE, '..', 'src', 'data', 'sample-card.json'), 'utf8'))

const SAMPLE = {
  name: ASSET.name,
  stateCodes: ASSET.state.map((element) => element.code),
  nodeIds: ASSET.chain.map((node) => node.id),
}

/** 种下去的 id 是运行时不透明 id（`c-<uuid>`，与首页新建卡同一套生成器） */
const CARD_ID = /^c-[0-9a-f-]{36}$/
const SAVE_ID = /^s-[0-9a-f-]{36}$/

/** 页面 URL 的 hash：只许有运行时不透明 id（资产名一个字符都不许出现） */
const PLAY_HASH = /^#\/play\/c-[0-9a-f-]{36}\/s-[0-9a-f-]{36}$/
const EDIT_HASH = /^#\/edit\/c-[0-9a-f-]{36}$/

/** 资产名 / 资产内部 id 的记号：玩家侧（URL、存储）一个都不许出现 */
const ASSET_MARKERS = ['morningwind', 'sample-card']

/** 删掉当前唯一那张卡（走确认层） */
async function deleteOnlyCard(page) {
  await page.locator('[data-card-id] [data-card-delete]').first().click()
  await expect(page.locator('[data-confirm]')).toBeVisible()
  await page.locator('[data-confirm-ok]').click()
  await expect(page.locator('[data-card-id]')).toHaveCount(0)
}

test('首次打开就有「晨风镇」：结构完整、卡里没有 presetId', async ({ page }) => {
  await boot(page, { sample: true })

  await expect(page.locator('[data-page="home"]')).toBeVisible()
  await expect(page.locator('[data-card-id]')).toHaveCount(1)
  await expect(page.locator('[data-card-name]')).toHaveText(SAMPLE.name)
  await expect(page.locator('[data-empty-cards]')).toHaveCount(0)
  // 示例卡没有存档（它是拿来「开局」的，不是替玩家开好局）
  await expect(page.locator('[data-empty-saves]')).toBeVisible()

  const cards = await readStorage(page, KEYS.cards)
  expect(cards).toHaveLength(1)
  // 种下去的是**运行时不透明 id**：不是资产里的 card-morningwind
  expect(cards[0].id, '示例卡种下去必须是 c-<uuid>').toMatch(CARD_ID)
  expect(cards[0].id, '不许沿用资产 id').not.toBe('card-morningwind')
  await expect(page.locator('[data-card-id]')).toHaveAttribute('data-card-id', CARD_ID)
  expect(cards[0].name).toBe(SAMPLE.name)
  // 种进玩家盘里的就是**这份资产**（只换 id）：资产内容一改，这条立刻翻红
  expect({ ...cards[0], id: ASSET.id }).toEqual(ASSET)
  expect(cards[0].state.map((element) => element.code)).toEqual(SAMPLE.stateCodes)
  expect(cards[0].chain.map((node) => node.id)).toEqual(SAMPLE.nodeIds)
  expect(cards[0].chain.map((node) => node.type)).toEqual(['time', 'normal', 'normal', 'output'])

  // 新样例的关键形状（逐条树形归 v2/tests/sample-card-v5.test.js）
  const stateOf = (code) => cards[0].state.find((element) => element.code === code)
  expect(stateOf('0')).toMatchObject({
    type: 'time',
    timeMode: 'year-minute',
    holidays: { international: false, china: false, traditional: false },
    initial: { year: 1024, month: 9, day: 17, hour: 18, minute: 30 },
  })
  expect(stateOf('4.5'), '玩家当前场景是嵌套源引用').toMatchObject({
    type: 'ref',
    name: '玩家当前场景',
    refSource: '1.1.2.2',
    refFields: ['1.1.2.2.0'],
  })
  expect(stateOf('5'), '主要角色是字典').toMatchObject({ type: 'dictionary', name: '主要角色' })
  expect(stateOf('5').initial['5'].map((entry) => entry['5.0'])).toEqual(['明石'])
  expect(stateOf('5.5'), '角色的当前场景与玩家同源').toMatchObject({
    type: 'ref',
    refSource: '1.1.2.2',
  })
  // 面板：左「地图」，右「时间 / 玩家 / 场景中的角色（只显示与玩家同场景的角色）」
  expect(cards[0].panels).toEqual(ASSET.panels)
  expect(cards[0].panels.right.find((panel) => panel.id === 'panel-3').filter, 'panel-3 的取等筛选').toEqual({
    source: '5',
    field: '5.5',
    equals: { kind: 'state', code: '4.5' },
  })

  // 卡里没有 presetId；每一格上游都是数组；也带了「开场」那一块（§2.1）
  for (const node of cards[0].chain) {
    expect(Object.keys(node), `${node.id} 不该带模型绑定`).not.toContain('presetId')
    expect(Array.isArray(node.readsUpstream), `${node.id} 的上游不是数组`).toBe(true)
  }
  expect(cards[0].prompts.some((prompt) => prompt.id === 'opening')).toBe(true)
  // 资产名 / 资产内部 id 不进玩家存储
  const persisted = JSON.stringify(cards)
  for (const marker of ASSET_MARKERS) {
    expect(persisted.includes(marker), `存储里出现了资产名 ${marker}`).toBe(false)
  }
  // 标记要在种完之后立刻落盘，否则每次打开都会再种一张
  expect((await readStorage(page, KEYS.settings)).sampleSeeded).toBe(true)
})

test('删掉它：列表空了、卡也真没了', async ({ page }) => {
  await boot(page, { sample: true })
  await expect(page.locator('[data-card-id]')).toHaveCount(1)

  await deleteOnlyCard(page)
  await expect(page.locator('[data-empty-cards]')).toBeVisible()
  expect(await readStorage(page, KEYS.cards)).toEqual([])
})

test('删掉之后刷新：不许把示例卡种回来', async ({ page }) => {
  await boot(page, { sample: true })
  await deleteOnlyCard(page)

  await page.reload()
  await expect(page.locator('[data-page="home"]')).toBeVisible()
  await expect(page.locator('[data-empty-cards]')).toBeVisible()
  await expect(page.locator('[data-card-id]')).toHaveCount(0)
  expect(await readStorage(page, KEYS.cards)).toEqual([])
  // 标记还在（删卡不许把它一起清掉 —— 那等于允许复种）
  expect((await readStorage(page, KEYS.settings)).sampleSeeded).toBe(true)
})

test('删掉之后自己建卡：能建、能进编辑器，刷新后还是自己那一张', async ({ page }) => {
  await boot(page, { sample: true })
  // 示例卡是 c-<uuid>：先记下来，「新建的卡不是它」才有得比
  const sampleId = (await readStorage(page, KEYS.cards))[0].id
  await deleteOnlyCard(page)

  await page.locator('[data-new-card]').click()
  await expect(page.locator('[data-card-id]')).toHaveCount(1)
  const cardId = await page.locator('[data-card-id]').first().getAttribute('data-card-id')
  expect(cardId, '新建的卡不是示例卡').not.toBe(sampleId)

  await page.goto(`${APP_PATH}${route.edit(cardId)}`)
  await expect(page.locator('[data-page="editor"]')).toBeVisible()
  await expect(page.locator('[data-state-item="0"]')).toBeVisible()

  await page.goto(`${APP_PATH}${route.home}`)
  await page.reload()
  await expect(page.locator('[data-card-id]')).toHaveCount(1)
  expect((await readStorage(page, KEYS.cards)).map((card) => card.id)).toEqual([cardId])
})

test('示例卡的 id 是运行时不透明 id：对话页 / 编辑器 URL 里都没有资产名', async ({ page }) => {
  await boot(page, { sample: true })
  await expect(page.locator('[data-page="home"]')).toBeVisible()

  const cardId = (await readStorage(page, KEYS.cards))[0].id
  expect(cardId, '示例卡不是 c-<uuid>').toMatch(CARD_ID)
  for (const marker of ASSET_MARKERS) expect(cardId).not.toContain(marker)

  // 从示例卡新建一个存档，再点进对话页 —— URL 里只许有运行时不透明 id
  await page.locator(`[data-card-id="${cardId}"]`).click()
  await page.locator('[data-new-save]').click()
  const saves = await readStorage(page, KEYS.saves)
  expect(saves).toHaveLength(1)
  const saveId = saves[0].id
  expect(saveId, '存档 id 不是 s-<uuid>').toMatch(SAVE_ID)
  expect(saves[0].cardSnapshot.id, '存档快照里也得是运行时不透明 id').toBe(cardId)

  await page.locator(`[data-save-id="${saveId}"]`).click()
  await expect(page.locator('[data-page="play"]')).toBeVisible()
  const playHash = new URL(page.url()).hash
  expect(playHash, `对话页 URL 不是 #/play/c-<uuid>/s-<uuid>：${playHash}`).toMatch(PLAY_HASH)
  for (const marker of ASSET_MARKERS) {
    expect(page.url().includes(marker), `对话页 URL 里出现了资产名 ${marker}`).toBe(false)
  }

  // 编辑器 URL 也只有卡 id
  await page.goto(`${APP_PATH}${route.home}`)
  await page.locator(`[data-card-id="${cardId}"] [data-card-edit]`).click()
  await expect(page.locator('[data-page="editor"]')).toBeVisible()
  const editHash = new URL(page.url()).hash
  expect(editHash, `编辑器 URL 不是 #/edit/c-<uuid>：${editHash}`).toMatch(EDIT_HASH)
  for (const marker of ASSET_MARKERS) {
    expect(page.url().includes(marker), `编辑器 URL 里出现了资产名 ${marker}`).toBe(false)
  }
})
