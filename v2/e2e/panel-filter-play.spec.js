/**
 * 阶段 7.5 · 显示面板 · 取等筛选 · 游戏页 e2e —— 第 2 关判据。
 *
 * 契约：`.team/leader/2026-12-01/面板-总契约.md`（下称「总契约」）§6.1（面板只读、值来自 `save.tree`）/
 * §8.5（预览与游戏页同一套求值）/ §9.2（样例面板）/ §11.5-1/4。
 *
 * 这一层量的是**玩家眼里**的结果：
 *   · 样例卡的「主要角色」面板带筛选 ⇒ 只剩与玩家同场景的角色，别的面板不受影响；
 *   · 筛选读 `save.tree`（不是卡初值）：把玩家挪到另一个场景 ⇒ 面板当场翻面；
 *   · 0 命中 / 空数组 / 空字典 ⇒ 「无」（不是「（空）」、也不是「未选择显示内容」）。
 *
 * 场景身份（`scope + id`）由 `tests/support/panel-filter-fixtures.js` 的 `sceneIdentityOf` 自己走一遍，
 * 不借产品的引用解析器 —— 期望侧与被测侧读同一份解析器，那条断言就是自己跟自己对账。
 */
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, test } from '@playwright/test'
import {
  APP_PATH,
  KEYS,
  MOCK_PRESET,
  boot,
  makeSave,
  nodeModelsFor,
  readStorage,
  route,
} from './support/app.js'
import { panel } from '../tests/support/panels-fixtures.js'
import { identityKeyOf, sceneIdentityOf } from '../tests/support/panel-filter-fixtures.js'

const HERE = dirname(fileURLToPath(import.meta.url))
const SAMPLE_PATH = join(HERE, '..', 'src', 'data', 'sample-card.json')

/** 另一个真实场景（同区域 / 同地点的「醉猫酒馆」）：玩家挪过去 ⇒ 明石不在那儿 */
const SCENE_OTHER = { scope: ['id_1', 'id_1'], id: 'id_2' }

/** 样例卡资产（换成运行时不透明 id；面板与筛选一个字不动） */
function sampleCard() {
  return { ...JSON.parse(readFileSync(SAMPLE_PATH, 'utf8')), id: 'c-sample', name: '晨风镇' }
}

/** 面板块（按面板 id） */
const block = (id) => `[data-panel-block="${id}"]`

/** 卡初值树（判据自己的取数；不借产品的 `initialTreeOf`） */
function initialTreeOf(card) {
  const tree = {}
  for (const root of card.state) {
    if (root.code.includes('.')) continue
    if (root.type === 'time') tree[root.code] = { ...root.initial }
    else Object.assign(tree, JSON.parse(JSON.stringify(root.initial)))
  }
  return tree
}

/** 角色字典里与这个场景值同场景的角色名（判据自己算期望侧） */
function rolesAt(card, sceneValue) {
  const target = sceneIdentityOf(card, sceneValue)
  if (target === undefined) return []
  const roles = initialTreeOf(card)['5']
  return roles
    .filter((role) => {
      const identity = sceneIdentityOf(card, role['5.5'])
      return identity !== undefined && identityKeyOf(identity) === identityKeyOf(target)
    })
    .map((role) => role['5.0'])
}

/** 种一张卡 + 一份存档（`tree` 可覆盖：面板读的是它，不是卡初值） */
async function openPlay(page, card, { tree } = {}) {
  const save = makeSave(card)
  await boot(page, {
    storage: {
      [KEYS.cards]: [card],
      [KEYS.saves]: [tree === undefined ? save : { ...save, tree: { ...save.tree, ...tree } }],
      [KEYS.presets]: [MOCK_PRESET],
      [KEYS.nodeModels]: { [card.id]: nodeModelsFor(card) },
    },
  })
  await page.goto(`${APP_PATH}${route.play(card.id, 's1')}`)
  await expect(page.locator('[data-page="play"]')).toBeVisible()
  await expect(page.locator('[data-story]')).toBeVisible()
  await expect(page.locator('[data-error]'), '面板筛选不许把游戏页弄成错误态').toHaveCount(0)
}

test.describe('样例卡：场景中的角色面板按「同一场景」筛（卡自己的 panel-3 筛选）', () => {
  test('只剩与玩家同场景的角色；地图 / 时间面板不受影响', async ({ page }) => {
    const card = sampleCard()
    const player = initialTreeOf(card)['4.5']
    const expected = rolesAt(card, player)
    expect(expected.length, '样例卡必须至少一名角色命中，这条判据才有形状').toBeGreaterThanOrEqual(1)
    const roles = initialTreeOf(card)['5']
    const others = roles.map((role) => role['5.0']).filter((name) => !expected.includes(name))

    await openPlay(page, card)
    const text = await page.locator(block('panel-3')).innerText()
    for (const name of expected) expect(text, `命中的 ${name} 要在面板里`).toContain(name)
    for (const name of others) expect(text, `不同场景的 ${name} 不许出现`).not.toContain(name)
    expect(text, '不出现裸 id').not.toMatch(/\bid_\d+\b/)

    // 另一块面板（地图）没有筛选：区域 / 地点 / 场景照旧都在
    const map = await page.locator(block('panel-1')).innerText()
    for (const text of ['晨风镇', '醉猫旅店', '旅店前台', '任务前台']) {
      expect(map, `地图面板要显示「${text}」`).toContain(text)
    }
  })

  test('筛选读 save.tree：存档里玩家在另一个场景 ⇒ 面板空；玩家回到角色场景 ⇒ 角色出现', async ({ page }) => {
    const card = sampleCard()
    const tree = initialTreeOf(card)
    const role = tree['5'][0]
    const roleScene = role['5.5']
    const expected = rolesAt(card, roleScene)
    expect(expected.length, '角色的场景里至少要有它自己').toBeGreaterThanOrEqual(1)

    // ① 存档里玩家在别处（不是卡初值）⇒ 一个都不显示 —— 证明读的是 save.tree
    await openPlay(page, card, { tree: { 4.5: JSON.parse(JSON.stringify(SCENE_OTHER)) } })
    const empty = await page.locator(block('panel-3')).innerText()
    expect(empty, '0 命中 ⇒ 「无」').toContain('无')
    for (const name of expected) expect(empty, `玩家不在场时 ${name} 不许出现`).not.toContain(name)

    // ② 把**存档里**的玩家挪回角色场景（改 localStorage 再刷新）⇒ 角色出现。
    //    卡初值在这时帮不上忙：① 与 ② 读的是同一张卡，只有 save.tree 不同。
    const saves = await readStorage(page, KEYS.saves)
    const moved = saves.map((save) => ({
      ...save,
      tree: { ...save.tree, 4.5: JSON.parse(JSON.stringify(roleScene)) },
    }))
    await page.evaluate(
      `window.localStorage.setItem(${JSON.stringify(KEYS.saves)}, ${JSON.stringify(JSON.stringify(moved))})`,
    )
    await page.reload()
    await expect(page.locator('[data-page="play"]')).toBeVisible()
    const filled = await page.locator(block('panel-3')).innerText()
    for (const name of expected) expect(filled, `玩家在场时 ${name} 要在面板里`).toContain(name)
  })

  test('玩家在没人去的场景 ⇒ 面板显示「无」，不是「（空）」也不是「未选择显示内容」', async ({ page }) => {
    const card = sampleCard()
    await openPlay(page, card, { tree: { 4.5: { ...SCENE_OTHER } } })
    const text = await page.locator(block('panel-3')).innerText()
    expect(text, '0 命中 ⇒ 「无」').toContain('无')
    expect(text, '旧占位「（空）」不许再出现').not.toContain('（空）')
    expect(text, '「无」不是「没选内容」').not.toContain('未选择显示内容')
    for (const role of initialTreeOf(card)['5']) {
      expect(text, `${role['5.0']} 不该出现`).not.toContain(role['5.0'])
    }
  })
})

test.describe('空容器占位（总契约 §3.1 / §11.2-5）', () => {
  test('空数组 / 空字典 ⇒ 都显示「无」；面板本身不是空态', async ({ page }) => {
    // 样例卡的 `4.4 背包`（数组）与 `5 主要角色`（字典）都没有别的引用指向它们 ——
    // 清空它们不会先把引用弄成悬空（角色的当前场景指的是世界，不是角色自己）。
    const base = sampleCard()
    const card = {
      ...base,
      panels: { left: [panel('panel-1', { name: '空容器', items: ['4.4', '5'] })], right: [] },
    }
    await openPlay(page, card, { tree: { 4.4: [], 5: [] } })
    const text = await page.locator(block('panel-1')).innerText()
    expect(text, '空数组 / 空字典 ⇒ 「无」').toContain('无')
    expect(text, '旧占位「（空）」不许再出现').not.toContain('（空）')
    expect(text, '面板有有效根 ⇒ 不是「没选内容」').not.toContain('未选择显示内容')
    for (const role of initialTreeOf(base)['5']) {
      expect(text, `角色 ${role['5.0']} 不该出现`).not.toContain(role['5.0'])
    }
  })
})
