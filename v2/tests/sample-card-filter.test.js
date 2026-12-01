/**
 * 阶段 7.5 · 样例卡（晨风镇）的 `3.4 当前场景` + `panel-3` 筛选 —— 第 2 关判据。
 *
 * 契约：`.team/leader/2026-12-01/面板-总契约.md` §9.2（样例卡改动）与 §11.5-1（筛选判据）。
 *
 * 这一份量的是**卡上的数据**，不是产品函数：
 *   · `3.4` 改名 / 换 refSource / 初值改成场景引用；
 *   · `panel-3` 的 filter 逐字等于契约 §9.2 那一段；
 *   · 玩家 `2.7` 与角色 `3.4` 初值都**真的解析得到场景**（拿世界树自己走一遍，不用产品的解析器
 *     —— 用产品的解析器验产品的数据，等于自己跟自己对账）；
 *   · 至少一名角色与玩家同场景，且筛选后的面板**只剩命中的角色**。
 *
 * 场景身份 = `{ scope: [区域 id, 地点 id], id: 场景 id }`：同一个 `id` 在每个地点里各自存在
 * （醉猫旅店与萨伦铁匠铺都有 `id_1`），所以身份必须带 scope。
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

/** 契约 §9.2 钉死的那一块 */
const CONTRACT_FILTER = {
  source: '3',
  field: '3.4',
  equals: { kind: 'state', code: '2.7' },
}

/** 文本根 `1` / `2` / 字典根 `3` 的初值树（判据自己的取数，不借产品函数） */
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

describe('样例卡的 3.4 当前场景（总契约 §9.2）', () => {
  it('3.4：名字 / 类型 / refSource / refFields 逐字符合契约', () => {
    const element = sampleCard().state.find((item) => item.code === '3.4')
    expect(element.name, '改名成「当前场景」').toBe('当前场景')
    expect(element.type).toBe('ref')
    expect(element.refSource, '引用源换成场景字典').toBe('1.1.1.2')
    expect(element.refFields, '投影字段是场景字典自己的两个字段').toEqual(['1.1.1.2.0', '1.1.1.2.1'])
  })

  it('玩家 2.7 仍是场景引用（refSource 1.1.1.2），与 3.4 同源', () => {
    const card = sampleCard()
    const player = card.state.find((item) => item.code === '2.7')
    expect(player.type).toBe('ref')
    expect(player.refSource).toBe('1.1.1.2')
    expect(player.refSource, '左右两侧必须同一 refSource（否则 §9.2 的样例筛选根本过不了校验）').toBe(
      card.state.find((item) => item.code === '3.4').refSource,
    )
  })

  it('角色初值都真的解析得到场景（shape 是 scope 两格 + id）', () => {
    const card = sampleCard()
    const roles = initialTreeOf(card)['3']
    expect(roles.length, '样例有两个角色').toBeGreaterThanOrEqual(2)
    for (const role of roles) {
      const identity = sceneIdentityOf(card, role['3.4'])
      expect(identity, `角色 ${role['3.0']} 的 3.4 必须解析得到一个真实场景`).toBeTruthy()
    }
    expect(sceneIdentityOf(card, initialTreeOf(card)['2.7']), '玩家 2.7 也要解析得到场景').toBeTruthy()
  })

  it('至少一名角色与玩家同场景（否则样例面板的筛选结果是空的）', () => {
    const card = sampleCard()
    const tree = initialTreeOf(card)
    const player = identityKey(sceneIdentityOf(card, tree['2.7']))
    const same = tree['3'].filter(
      (role) =>
        sceneIdentityOf(card, role['3.4']) !== undefined &&
        identityKey(sceneIdentityOf(card, role['3.4'])) === player,
    )
    expect(same.length, '样例卡必须至少让一名角色与玩家同场景').toBeGreaterThanOrEqual(1)
  })
})

describe('样例卡的 panel-3 筛选（总契约 §9.2 / §11.5-1）', () => {
  it('panel-3 的 filter 逐字等于契约那一段；别面板没有 filter', () => {
    const card = sampleCard()
    const right = card.panels.right
    const roles = right.find((panel) => panel.id === 'panel-3')
    expect(roles, '样例卡右表第二块是主要角色面板').toBeTruthy()
    expect(roles.filter, 'filter 逐字符合 §9.2').toEqual(CONTRACT_FILTER)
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

    const expected = tree['3']
      .filter((role) => {
        const identity = sceneIdentityOf(card, role['3.4'])
        return (
          identity !== undefined && identityKey(identity) === identityKey(sceneIdentityOf(card, tree['2.7']))
        )
      })
      .map((role) => role['3.0'])

    const model = renderPanelModel(card, rolesPanel, productTreeOf(card))
    const shown = model.nodes
      .filter((node) => node.kind === 'group' || node.kind === 'record')
      .map((node) => node.keyValue ?? node.key)

    expect(expected.length, '契约要求至少一名角色命中').toBeGreaterThanOrEqual(1)
    expect(shown, '筛选后的面板只显示命中的角色').toEqual(expected)

    const others = tree['3'].map((role) => role['3.0']).filter((name) => !expected.includes(name))
    for (const name of others) {
      expect(JSON.stringify(model), `不同场景的 ${name} 不许出现在面板里`).not.toContain(name)
    }
  })

  it('把玩家挪到另一名角色的场景 ⇒ 结果翻面（筛选读的是值，不是写死的名单）', async () => {
    const { renderPanelModel } = await loadPanels()
    const card = sampleCard()
    const rolesPanel = card.panels.right.find((panel) => panel.id === 'panel-3')
    const tree = initialTreeOf(card)
    const other = tree['3'].find((role) => {
      const identity = sceneIdentityOf(card, role['3.4'])
      return (
        identity !== undefined && identityKey(identity) !== identityKey(sceneIdentityOf(card, tree['2.7']))
      )
    })
    expect(other, '样例卡里要有一个不同场景的角色，这条判据才有形状').toBeTruthy()

    const moved = { ...tree, 2.7: JSON.parse(JSON.stringify(other['3.4'])) }
    const expected = tree['3']
      .filter((role) => {
        const identity = sceneIdentityOf(card, role['3.4'])
        return (
          identity !== undefined && identityKey(identity) === identityKey(sceneIdentityOf(card, moved['2.7']))
        )
      })
      .map((role) => role['3.0'])

    const model = renderPanelModel(card, rolesPanel, moved)
    const shown = model.nodes
      .filter((node) => node.kind === 'group' || node.kind === 'record')
      .map((node) => node.keyValue ?? node.key)
    expect(shown, '玩家挪到谁的场景，就只剩谁').toEqual(expected)
    expect(shown, '翻面后结果与原来那名角色不同').toContain(other['3.0'])
  })
})
