/**
 * 样例卡（晨风镇）的 `4.5 玩家当前场景` + `5.5 当前场景` + `panel-3` 筛选 —— 第 2 关判据。
 *
 * 这一份量的是**卡上的数据**，不是产品函数：
 *   · `4.5` 的名字 / 类型 / refSource / refFields 逐字等于卡自己的契约；
 *   · `panel-3` 的 filter 逐字等于卡上那一段（`source 5` / `field 5.5` / `equals 4.5`）；
 *   · 玩家 `4.5` 与角色 `5.5` 初值都**真的解析得到场景**（拿世界树自己走一遍，不用产品的解析器
 *     —— 用产品的解析器验产品的数据，等于自己跟自己对账）；
 *   · 至少一名角色与玩家同场景，且筛选后的面板**只剩命中的角色**；
 *   · 把玩家挪到另一个场景 ⇒ 结果翻面（0 命中），挪回来 ⇒ 角色重新出现。
 *
 * 场景身份 = `{ scope: [区域 id, 地点 id], id: 场景 id }`：同一个 `id` 在每个地点里各自存在
 * （醉猫旅店与冒险者协会都有 `id_1`），所以身份必须带 scope。
 */
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { loadModule } from './support/load.js'
import { identityKeyOf, sceneIdentityOf } from './support/panel-filter-fixtures.js'

const SRC = join(dirname(fileURLToPath(import.meta.url)), '..', 'src')

const loadSchema = () => loadModule('core/schema.ts', () => import('../src/core/schema.ts'))
const loadPanels = () => loadModule('core/panels.ts', () => import('../src/core/panels.ts'))
const loadStatetree = () => loadModule('core/statetree.ts', () => import('../src/core/statetree.ts'))

/** 样例卡（每次读盘一份新的） */
function sampleCard() {
  return JSON.parse(readFileSync(join(SRC, 'data', 'sample-card.json'), 'utf8'))
}

/** 卡上钉死的那一块 */
const CARD_FILTER = {
  source: '5',
  field: '5.5',
  equals: { kind: 'state', code: '4.5' },
}

/** 文本根 `1` / `2` / `3` / `4` / 字典根 `5` 的初值树（判据自己的取数，不借产品函数） */
function initialTreeOf(card) {
  const tree = {}
  for (const root of card.state) {
    if (root.code.includes('.')) continue
    if (root.type === 'time') tree[root.code] = { ...root.initial }
    else Object.assign(tree, JSON.parse(JSON.stringify(root.initial)))
  }
  return tree
}

/** 身份的字符串形式（判等用；三段缺一不可） */
const identityKey = identityKeyOf

/** 一名角色与玩家是不是同一个场景 */
function sameSceneAsPlayer(card, role, playerScene) {
  const identity = sceneIdentityOf(card, role['5.5'])
  return identity !== undefined && identityKey(identity) === identityKey(sceneIdentityOf(card, playerScene))
}

describe('样例卡的 4.5 玩家当前场景（卡数据）', () => {
  it('4.5：名字 / 类型 / refSource / refFields 逐字符合卡', () => {
    const element = sampleCard().state.find((item) => item.code === '4.5')
    expect(element.name, '名字是「玩家当前场景」').toBe('玩家当前场景')
    expect(element.type).toBe('ref')
    expect(element.refSource, '引用源是场景字典').toBe('1.1.2.2')
    expect(element.refFields, '投影字段是场景字典自己的键').toEqual(['1.1.2.2.0'])
  })

  it('角色 5.5 也是场景引用（refSource 1.1.2.2），与 4.5 同源', () => {
    const card = sampleCard()
    const player = card.state.find((item) => item.code === '4.5')
    const role = card.state.find((item) => item.code === '5.5')
    expect(role.type).toBe('ref')
    expect(role.refSource).toBe('1.1.2.2')
    expect(role.refSource, '左右两侧必须同一 refSource（否则样例筛选根本过不了校验）').toBe(player.refSource)
  })

  it('角色初值都真的解析得到场景（shape 是 scope 两格 + id）', () => {
    const card = sampleCard()
    const tree = initialTreeOf(card)
    const roles = tree['5']
    expect(roles.length, '样例至少一个角色').toBeGreaterThanOrEqual(1)
    for (const role of roles) {
      const identity = sceneIdentityOf(card, role['5.5'])
      expect(identity, `角色 ${role['5.0']} 的 5.5 必须解析得到一个真实场景`).toBeTruthy()
    }
    expect(sceneIdentityOf(card, tree['4.5']), '玩家 4.5 也要解析得到场景').toBeTruthy()
  })

  it('至少一名角色与玩家同场景（否则样例面板的筛选结果是空的）', () => {
    const card = sampleCard()
    const tree = initialTreeOf(card)
    const player = identityKey(sceneIdentityOf(card, tree['4.5']))
    const same = tree['5'].filter(
      (role) =>
        sceneIdentityOf(card, role['5.5']) !== undefined &&
        identityKey(sceneIdentityOf(card, role['5.5'])) === player,
    )
    expect(same.length, '样例卡必须至少让一名角色与玩家同场景').toBeGreaterThanOrEqual(1)
  })
})

describe('样例卡的 panel-3 筛选（卡数据）', () => {
  it('panel-3 的 filter 逐字等于卡那一段；别面板没有 filter', () => {
    const card = sampleCard()
    const right = card.panels.right
    const roles = right.find((panel) => panel.id === 'panel-3')
    expect(roles, '样例卡右表第三块是「场景中的角色」面板').toBeTruthy()
    expect(roles.filter, 'filter 逐字符合卡').toEqual(CARD_FILTER)
    for (const panel of [...card.panels.left, ...right]) {
      if (panel.id === 'panel-3') continue
      expect(panel.filter, `${panel.id} 不该带筛选（一块面板最多一个 filter）`).toBeUndefined()
    }
  })

  it('样例卡（含筛选）通过 validateCard —— 样例卡自己必须是合法卡', async () => {
    const { validateCard } = await loadSchema()
    expect(() => validateCard(sampleCard())).not.toThrow()
  })

  it('按初值渲染 panel-3 ⇒ 只剩与玩家同场景的角色', async () => {
    const { renderPanelModel } = await loadPanels()
    const { initialTreeOf: productTreeOf } = await loadStatetree()
    const card = sampleCard()
    const tree = initialTreeOf(card)
    const rolesPanel = card.panels.right.find((panel) => panel.id === 'panel-3')

    const expected = tree['5']
      .filter((role) => sameSceneAsPlayer(card, role, tree['4.5']))
      .map((role) => role['5.0'])

    const model = renderPanelModel(card, rolesPanel, productTreeOf(card))
    const shown = model.nodes
      .filter((node) => node.kind === 'group' || node.kind === 'record')
      .map((node) => node.keyValue ?? node.key)

    expect(expected.length, '卡要求至少一名角色命中').toBeGreaterThanOrEqual(1)
    expect(shown, '筛选后的面板只显示命中的角色').toEqual(expected)

    const others = tree['5'].map((role) => role['5.0']).filter((name) => !expected.includes(name))
    for (const name of others) {
      expect(JSON.stringify(model), `不同场景的 ${name} 不许出现在面板里`).not.toContain(name)
    }
  })

  it('把玩家挪到另一个场景 ⇒ 0 命中（面板无记录）；挪回角色场景 ⇒ 角色重新出现', async () => {
    const { renderPanelModel } = await loadPanels()
    const card = sampleCard()
    const rolesPanel = card.panels.right.find((panel) => panel.id === 'panel-3')
    const tree = initialTreeOf(card)
    const role = tree['5'][0]
    const roleScene = role['5.5']

    // 同区域 / 同地点里的另一间房（醉猫酒馆）：不是角色的 5.5，筛选必须翻面
    const elsewhere = { scope: [...roleScene.scope], id: 'id_2' }
    expect(identityKey(sceneIdentityOf(card, elsewhere))).not.toBe(
      identityKey(sceneIdentityOf(card, roleScene)),
    )

    const moved = { ...tree, 4.5: elsewhere }
    const model = renderPanelModel(card, rolesPanel, moved)
    const shown = model.nodes
      .filter((node) => node.kind === 'group' || node.kind === 'record')
      .map((node) => node.keyValue ?? node.key)
    expect(shown, '玩家不在角色场景 ⇒ 这条筛选一个都不显示').toEqual([])

    const back = { ...tree, 4.5: JSON.parse(JSON.stringify(roleScene)) }
    const restored = renderPanelModel(card, rolesPanel, back)
    const names = restored.nodes
      .filter((node) => node.kind === 'group' || node.kind === 'record')
      .map((node) => node.keyValue ?? node.key)
    expect(names, '玩家回到角色场景 ⇒ 角色重新出现').toEqual([role['5.0']])
  })
})
