/**
 * 首页「恢复内置样例」（晨风镇）—— 契约判据（第 2 关）。
 *
 * 要钉的钩子（实现必须照这个长）：
 *   · `[data-restore-sample]` —— 恢复按钮，**夹在**「新建卡」与「导入」之间：
 *     `[data-new-card] + [data-restore-sample] + [data-import-card]`（CSS 相邻兄弟 = immediately after）；
 *   · 它属于卡列表表头，**不属于**任何一张卡的行。
 *
 * 行为口径（与「单卡导入」同一条路，只是来源是内置资产）：
 *   ① 点一次 ⇒ **追加**一张新卡：运行时不透明 id `c-<uuid>`（**不是**资产里的 id）⇒ 落盘 ⇒ 选中；
 *   ② 新卡内容 = 随构建发布的那份 `src/data/sample-card.json`，**只换 id**
 *      （name / state / prompts / chain / panels / schemaVersion 逐字相同）；
 *   ③ 已有的卡一条都不动；`tg2.saves` / `tg2.nodeModels` 的原始字节逐字不变；
 *   ④ 连点两次 = 两张独立的卡（id 不同，各自都是那份资产）；
 *   ⑤ 整表读失败（`loadFailed`）时恢复按钮与新建 / 导入一起**不渲染** —— 那时写盘会覆盖盘上那张表。
 *
 * 🔴 **没覆盖的那一格：内置资产不合法 ⇒ 点恢复「一个字节都不写」。**
 *    资产在构建时就被打进了 bundle（`HomePage.vue` / `main.ts` 都静态
 *    `import sample from '../data/sample-card.json'`），
 *    e2e 侧没有注入点：`page.route` 拦不到它（没有网络请求），`localStorage` 也不是它的来源；
 *    要注入一份坏资产，只能给产物开一个测试专用开关 —— 那是生产代码的改动，超出本票范围。
 *    **转述，不是判据**（别把它当成这一格的通过）：`v2/tests/boundaries.test.js` 钉「这份资产过得了
 *    `validateCard`」，`card-import-export.spec.js` 钉「坏卡走导入时页内报错且不写盘」——
 *    恢复按钮自己撞校验失败时写不写盘，今天**没有判据**。
 */
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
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
  withPreInjection,
} from './support/app.js'

const HERE = dirname(fileURLToPath(import.meta.url))
/** 随构建发布的那份内置资产 —— 「等内容」的**期望侧就是它本身**（只换 id） */
const ASSET = JSON.parse(readFileSync(join(HERE, '..', 'src', 'data', 'sample-card.json'), 'utf8'))

/** 恢复出来的 id 必须是运行时不透明 id（与首页「新建卡」「导入」同一套生成器） */
const RUNTIME_ID = /^c-[0-9a-f-]{36}$/

/**
 * 一页的种子：**两张**已有的卡 + 第一张的存档与模型映射。
 * 两张卡是为了钉「追加在末尾、已有顺序不动」；存档 / 模型映射专门用来量「恢复没碰它们」。
 */
function seed() {
  // 已有的两张按**现在**的卡形状种（含前置注入）：恢复按钮写回的是「读进来的那张表」，
  // 缺预置块的老卡会被补一块，看起来就像恢复改写了它们
  const first = withPreInjection(makeCard())
  const second = withPreInjection(makeCard({ id: 'c2', name: 'other card' }))
  return {
    [KEYS.cards]: [first, second],
    [KEYS.saves]: [makeSave(first)],
    [KEYS.nodeModels]: { [first.id]: nodeModelsFor(first) },
    [KEYS.presets]: [MOCK_PRESET],
  }
}

/** 盘上三个键的原始字节快照（判「没写盘」只认它） */
async function rawSnapshot(page) {
  return {
    cards: await readRaw(page, KEYS.cards),
    saves: await readRaw(page, KEYS.saves),
    nodeModels: await readRaw(page, KEYS.nodeModels),
  }
}

/** 界面上的卡行顺序（读 `data-card-id`，不靠文案） */
async function uiCardIds(page) {
  return page
    .locator('[data-card-id]')
    .evaluateAll((nodes) => nodes.map((node) => node.getAttribute('data-card-id')))
}

/**
 * 点恢复按钮。先等它出现（5s 内没有就红在「按钮不存在」这一句上，
 * 而不是 30s 后一句看不懂的 click timeout）。
 */
async function clickRestore(page) {
  const button = page.locator('[data-restore-sample]')
  await expect(button, '首页卡列表表头上没有「恢复内置样例」按钮 [data-restore-sample]').toHaveCount(1)
  await button.click()
}

test('位置：恢复夹在「新建卡」与「导入」中间，且不在任何卡行里', async ({ page }) => {
  await boot(page, { storage: seed() })
  await expect(page.locator('[data-page="home"]')).toBeVisible()

  // 同一个表头里紧挨着：CSS 相邻兄弟选择器就是「immediately after」
  await expect(
    page.locator('[data-new-card] + [data-restore-sample] + [data-import-card]'),
    '恢复按钮没有夹在「新建卡」与「导入」之间',
  ).toHaveCount(1)
  await expect(page.locator('[data-restore-sample]')).toHaveCount(1)
  await expect(page.locator('[data-restore-sample]'), '恢复按钮不可见').toBeVisible()
  await expect(page.locator('[data-card-id] [data-restore-sample]'), '恢复按钮跑进了卡行里').toHaveCount(0)
  // 按钮上得有字（空标签的按钮玩家认不出来）—— 只判「是中文」，不钉具体措辞
  await expect(page.locator('[data-restore-sample]')).toHaveText(CJK)
})

test('点一次：追加一张新卡（新运行时 id），内容就是那份资产，选中且落盘；别的卡 / 存档 / 模型映射不动', async ({
  page,
}) => {
  await boot(page, { storage: seed() })
  const before = await rawSnapshot(page)
  const existing = await readStorage(page, KEYS.cards)
  expect(existing, '种子不对：这一页应当有两张已有的卡').toHaveLength(2)

  await clickRestore(page)

  const cards = await readStorage(page, KEYS.cards)
  expect(cards, '恢复没有追加一张卡').toHaveLength(3)
  expect(cards.slice(0, 2), '恢复改写了已有的卡').toEqual(existing)

  const restored = cards[2]
  expect(restored.id, '恢复的卡不是运行时不透明 id').toMatch(RUNTIME_ID)
  expect(restored.id, '恢复直接沿用了资产里的 id').not.toBe(ASSET.id)
  // 内容 = 随构建发布的那份资产，只换 id（name / state / prompts / chain / panels / schemaVersion 一起量）
  expect({ ...restored, id: ASSET.id }, '恢复出来的卡不是那份内置资产（只该换 id）').toEqual(ASSET)

  // 落盘：cards 变了；saves / nodeModels 的原始字节逐字不变
  expect(await readRaw(page, KEYS.cards), '恢复没有落盘').not.toBe(before.cards)
  expect(await readRaw(page, KEYS.saves), '恢复动了存档').toBe(before.saves)
  expect(await readRaw(page, KEYS.nodeModels), '恢复动了模型映射').toBe(before.nodeModels)

  // 界面：追加在列表末尾、就是被选中的那一张
  expect(await uiCardIds(page), '恢复的卡没有追加在列表末尾').toEqual([
    ...existing.map((card) => card.id),
    restored.id,
  ])
  await expect(page.locator('[data-card-id].selected'), '选中态不是唯一一张').toHaveCount(1)
  await expect(page.locator(`[data-card-id="${restored.id}"]`)).toHaveClass(/\bselected\b/)
  await expect(page.locator('[data-new-save]'), '恢复完「新建存档」不可用 = 新卡没被选中').toBeEnabled()
})

test('连点两次：两张独立的卡，id 各不相同，各自内容都是那份资产', async ({ page }) => {
  await boot(page, { storage: seed() })
  const before = await rawSnapshot(page)

  await clickRestore(page)
  await clickRestore(page)

  const cards = await readStorage(page, KEYS.cards)
  expect(cards, '连点两次没有追加两张卡').toHaveLength(4)
  const [first, second] = cards.slice(2)
  expect(first.id).toMatch(RUNTIME_ID)
  expect(second.id).toMatch(RUNTIME_ID)
  expect(first.id, '两次恢复拿到同一个 id').not.toBe(second.id)
  expect({ ...first, id: ASSET.id }, '第一次恢复的内容不是那份资产').toEqual(ASSET)
  expect({ ...second, id: ASSET.id }, '第二次恢复的内容不是那份资产').toEqual(ASSET)
  await expect(page.locator('[data-card-id]')).toHaveCount(4)

  // 恢复两次仍然没碰存档 / 模型映射
  expect(await readRaw(page, KEYS.saves), '恢复动了存档').toBe(before.saves)
  expect(await readRaw(page, KEYS.nodeModels), '恢复动了模型映射').toBe(before.nodeModels)
})

test('空列表也能恢复（玩家把样例删光之后的那条路）：从 0 张到 1 张，落盘并被选中', async ({ page }) => {
  // boot() 默认写 sampleSeeded 标记 ⇒ 首次打开的种子卡不会出现，这一页就是「删光了」
  await boot(page, { storage: { [KEYS.cards]: [], [KEYS.presets]: [MOCK_PRESET] } })
  await expect(page.locator('[data-empty-cards]')).toBeVisible()

  await clickRestore(page)

  const cards = await readStorage(page, KEYS.cards)
  expect(cards, '空列表上恢复没有追加一张卡').toHaveLength(1)
  expect(cards[0].id).toMatch(RUNTIME_ID)
  expect({ ...cards[0], id: ASSET.id }, '恢复的内容不是那份资产').toEqual(ASSET)
  await expect(page.locator('[data-empty-cards]')).toHaveCount(0)
  await expect(page.locator(`[data-card-id="${cards[0].id}"]`)).toHaveClass(/\bselected\b/)
})

test('卡表整表读不出来：恢复按钮与新建 / 导入一起消失（那时写盘会覆盖盘上那张表）', async ({ page }) => {
  // 坏 JSON ⇒ HomePage 的 load() 抛错、整页只留错误面板（与「新建卡」「导入」同一条边界）
  const broken = '{"not":"an array"}'
  await boot(page, { storage: { [KEYS.cards]: broken } })

  await expect(page.locator('[data-page="home"]')).toBeVisible()
  await expect(page.locator('[data-error]')).toBeVisible()
  await expect(page.locator('[data-new-card]'), '读盘失败时「新建卡」还在').toHaveCount(0)
  await expect(page.locator('[data-restore-sample]'), '读盘失败时「恢复内置样例」还在').toHaveCount(0)
  await expect(page.locator('[data-import-card]'), '读盘失败时「导入」还在').toHaveCount(0)
  // 坏数据不被「顺手修好」
  expect(await readRaw(page, KEYS.cards), '读盘失败时盘上被写了').toBe(broken)
})
