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
import { APP_PATH, KEYS, MOCK_PRESET, boot, makeSave, nodeModelsFor, route } from './support/app.js'
import { panel } from '../tests/support/panels-fixtures.js'
import { SCENE_GROVE, identityKeyOf, sceneIdentityOf } from '../tests/support/panel-filter-fixtures.js'

const HERE = dirname(fileURLToPath(import.meta.url))
const SAMPLE_PATH = join(HERE, '..', 'src', 'data', 'sample-card.json')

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
  const roles = initialTreeOf(card)['3']
  return roles
    .filter((role) => {
      const identity = sceneIdentityOf(card, role['3.4'])
      return identity !== undefined && identityKeyOf(identity) === identityKeyOf(target)
    })
    .map((role) => role['3.0'])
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

test.describe('样例卡：主要角色面板按「同一场景」筛（总契约 §9.2 / §11.5-1）', () => {
  test('只剩与玩家同场景的角色；世界 / 时间面板不受影响', async ({ page }) => {
    const card = sampleCard()
    const player = initialTreeOf(card)['2.7']
    const expected = rolesAt(card, player)
    expect(expected.length, '样例卡必须至少一名角色命中，这条判据才有形状').toBeGreaterThanOrEqual(1)
    const roles = initialTreeOf(card)['3']
    const others = roles.map((role) => role['3.0']).filter((name) => !expected.includes(name))

    await openPlay(page, card)
    const text = await page.locator(block('panel-3')).innerText()
    for (const name of expected) expect(text, `命中的 ${name} 要在面板里`).toContain(name)
    for (const name of others) expect(text, `不同场景的 ${name} 不许出现`).not.toContain(name)
    expect(text, '不出现裸 id').not.toMatch(/\bid_\d+\b/)

    // 另一块面板（世界）没有筛选：两个区域照旧都在
    const world = await page.locator(block('panel-1')).innerText()
    expect(world).toContain('晨风镇')
    expect(world).toContain('镇郊')
  })

  test('筛选读 save.tree：把玩家挪到另一名角色的场景 ⇒ 面板当场翻面', async ({ page }) => {
    const card = sampleCard()
    const tree = initialTreeOf(card)
    const player = sceneIdentityOf(card, tree['2.7'])
    const other = tree['3'].find((role) => {
      const identity = sceneIdentityOf(card, role['3.4'])
      return identity !== undefined && identityKeyOf(identity) !== identityKeyOf(player)
    })
    expect(other, '样例卡里要有一个不同场景的角色').toBeTruthy()

    await openPlay(page, card, { tree: { 2.7: JSON.parse(JSON.stringify(other['3.4'])) } })
    const expected = rolesAt(card, other['3.4'])
    const text = await page.locator(block('panel-3')).innerText()
    for (const name of expected) expect(text, `玩家挪到谁的场景就显示谁（${name}）`).toContain(name)
    expect(text, '原来的角色不在这个场景 ⇒ 不显示').not.toContain(rolesAt(card, tree['2.7']).join(''))
  })

  test('玩家在没人去的场景 ⇒ 面板显示「无」，不是「（空）」也不是「未选择显示内容」', async ({ page }) => {
    const card = sampleCard()
    await openPlay(page, card, { tree: { 2.7: { ...SCENE_GROVE } } })
    const text = await page.locator(block('panel-3')).innerText()
    expect(text, '0 命中 ⇒ 「无」').toContain('无')
    expect(text, '旧占位「（空）」不许再出现').not.toContain('（空）')
    expect(text, '「无」不是「没选内容」').not.toContain('未选择显示内容')
    for (const role of initialTreeOf(card)['3']) {
      expect(text, `${role['3.0']} 不该出现`).not.toContain(role['3.0'])
    }
  })
})

test.describe('空容器占位（总契约 §3.1 / §11.2-5）', () => {
  test('空数组 / 空字典 ⇒ 都显示「无」；面板本身不是空态', async ({ page }) => {
    // 样例卡的 `2.4 背包`（数组）与 `3 主要角色`（字典）都没有别的引用指向它们 ——
    // 清空它们不会先把引用弄成悬空（夹具卡里的 2.6 / 2.8 会，所以这一条用样例卡）。
    const base = sampleCard()
    const card = {
      ...base,
      panels: { left: [panel('panel-1', { name: '空容器', items: ['2.4', '3'] })], right: [] },
    }
    await openPlay(page, card, { tree: { 2.4: [], 3: [] } })
    const text = await page.locator(block('panel-1')).innerText()
    expect(text, '空数组 / 空字典 ⇒ 「无」').toContain('无')
    expect(text, '旧占位「（空）」不许再出现').not.toContain('（空）')
    expect(text, '面板有有效根 ⇒ 不是「没选内容」').not.toContain('未选择显示内容')
    for (const role of initialTreeOf(base)['3']) {
      expect(text, `角色 ${role['3.0']} 不该出现`).not.toContain(role['3.0'])
    }
  })
})
