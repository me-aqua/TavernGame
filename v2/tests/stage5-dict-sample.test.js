/**
 * 阶段 5 · 字典类型 · 判据：**样例卡目标形状**（本批契约 D13 / D14；草案 §4.3 / §4.4 / §8）。
 *
 * `v2/src/data/sample-card.json` 是产品资产（玩家第一次打开看到的就是它）。本批要把它改成
 * 「区域 → 地点 → 场景」三层字典 + 主要角色字典 + 一个三层路径的当前场景 ref：
 *
 * ```text
 * 1.1 区域（dictionary，键 1.1.0 区域名）
 *   1.1.1 地点（dictionary，键 1.1.1.0 地点名 · 1.1.1.1 描述）
 *     1.1.1.2 场景（dictionary，键 1.1.1.2.0 场景名 · 1.1.1.2.1 描述）
 * 2.7 当前场景（ref → 1.1.1.2，值 { scope: [区域 id, 地点 id], id: 场景 id }）
 * 3 主要角色（dictionary，键 3.0 角色名）
 *   3.1 性别 / 3.2 年龄 / 3.3 简介
 *   3.4 当前场景（ref → 1.1.1.2，值 { scope: [区域 id, 地点 id], id: 场景 id }）
 *   3.5 当前状态（array，3.5.1 状态 ref → 1.4，每个 item 恰好一个单引用，可为 0 条）
 * ```
 *
 * 判据只钉**形状与可解析性**，不抄卡里的具体文字：期望值从卡自己的树里推，避免把判据
 * 钉在「某个人写的某句话」上。最后两格是**兼容 / 不迁移**（D14）：
 * 旧形状的卡照旧合法且不被自动升级；存档树缺字典路径 ⇒ `E_VALIDATION`，不补默认空字典。
 */
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { saveOf } from './support/stage5-ref-fixtures.js'
import { legacyCard, stateLineOf, statePayloadOf } from './support/dict-fixtures.js'
import { loadModule } from './support/load.js'

const SRC = join(dirname(fileURLToPath(import.meta.url)), '..', 'src')

const loadState = () => loadModule('core/statetree.ts', () => import('../src/core/statetree.ts'))
const loadSchema = () => loadModule('core/schema.ts', () => import('../src/core/schema.ts'))
const loadPrompt = () => loadModule('core/prompt.ts', () => import('../src/core/prompt.ts'))

const CJK = /[\u4e00-\u9fff]/

/** 样例卡（每次读盘一份新的，用例之间不共享引用） */
function sampleCard() {
  return JSON.parse(readFileSync(join(SRC, 'data', 'sample-card.json'), 'utf8'))
}

function elementOf(card, code) {
  return card.state.find((item) => item.code === code)
}

function errorOf(run) {
  try {
    run()
    return null
  } catch (cause) {
    return cause
  }
}

describe('D13.1 · 样例卡元素表', () => {
  it('样例卡元素表：1.1 / 1.1.1 / 1.1.1.2 是字典且各有键元素', () => {
    const card = sampleCard()
    const expectation = [
      ['1.1', '区域', '1.1.0', '区域名'],
      ['1.1.1', '地点', '1.1.1.0', '地点名'],
      ['1.1.1.2', '场景', '1.1.1.2.0', '场景名'],
    ]
    for (const [code, name, keyCode, keyName] of expectation) {
      const element = elementOf(card, code)
      expect(element, `样例卡必须有 ${code} ${name}`).toBeTruthy()
      expect(element.type, `${code} 必须是 dictionary（不是 enum / text）`).toBe('dictionary')
      const key = elementOf(card, keyCode)
      expect(key, `${code} 必须有键元素 ${keyCode} ${keyName}`).toBeTruthy()
      expect(key.type, `${keyCode} 是键元素（text）`).toBe('text')
    }
    expect(elementOf(card, '1.1.1.1'), '地点描述').toBeTruthy()
    expect(elementOf(card, '1.1.1.2.1'), '场景描述').toBeTruthy()
    expect(card.schemaVersion, '草案 §8：schemaVersion 不升').toBe(1)
  })

  it('样例卡元素表：3 是主要角色字典，3.0 … 3.5 齐全；2.7 是当前场景 ref', () => {
    const card = sampleCard()
    expect(elementOf(card, '3')?.type, '3 是字典').toBe('dictionary')
    expect(elementOf(card, '3.0')?.type, '键元素 3.0 角色名').toBe('text')
    expect(elementOf(card, '3.1')?.type).toBe('enum')
    expect(elementOf(card, '3.2')?.type).toBe('integer')
    expect(elementOf(card, '3.3')?.type).toBe('text')
    const sceneRef = elementOf(card, '3.4')
    expect(sceneRef?.type, '3.4 当前场景是 ref').toBe('ref')
    expect(sceneRef.refSource, '3.4 的源是场景字典（7.5 起不再是地点字典）').toBe('1.1.1.2')
    expect(sceneRef.refFields, '3.4 投影场景名 + 描述').toEqual(['1.1.1.2.0', '1.1.1.2.1'])
    expect(elementOf(card, '3.5')?.type, '3.5 是数组').toBe('array')
    const status = elementOf(card, '3.5.1')
    expect(status?.type, '3.5.1 状态是 ref').toBe('ref')
    expect(status.refSource, '3.5.1 的源是 1.4 状态').toBe('1.4')
    expect(status.refFields).toEqual(['1.4.1', '1.4.2'])
    const scene = elementOf(card, '2.7')
    expect(scene?.type, '2.7 当前场景是 ref').toBe('ref')
    expect(scene.refSource, '2.7 的源是场景字典').toBe('1.1.1.2')
    expect(scene.refFields, '2.7 投影场景名 + 描述').toEqual(['1.1.1.2.0', '1.1.1.2.1'])
    const reader = card.chain.find((node) => node.type !== 'output' && node.reads.includes('2.7'))
    expect(reader, '草案 §4.3 第 10 条：chain 的 reads 要有 2.7 对应项').toBeTruthy()
  })
})

describe('D13.2 / D13.3 · 样例卡的树与引用', () => {
  it('样例卡的初始值摊平成三层字典：区域 → 地点 → 场景', async () => {
    const { initialTreeOf } = await loadState()
    const tree = initialTreeOf(sampleCard())
    const regions = tree['1.1']
    expect(Array.isArray(regions), 'tree[1.1] 是条目列表').toBe(true)
    expect(regions.length, '至少一个区域').toBeGreaterThan(0)
    for (const region of regions) {
      expect(typeof region.id, '区域条目带 id').toBe('string')
      expect(typeof region['1.1.0'], '区域条目带键值').toBe('string')
      expect(Array.isArray(region['1.1.1']), '区域条目带地点字典').toBe(true)
      expect(region['1.1.1'].length, '至少一个地点').toBeGreaterThan(0)
      for (const place of region['1.1.1']) {
        expect(typeof place.id, '地点条目带 id').toBe('string')
        expect(typeof place['1.1.1.0'], '地点条目带键值').toBe('string')
        expect(typeof place['1.1.1.1'], '地点条目带描述').toBe('string')
        expect(Array.isArray(place['1.1.1.2']), '地点条目带场景字典').toBe(true)
        expect(place['1.1.1.2'].length, '至少一个场景').toBeGreaterThan(0)
        for (const scene of place['1.1.1.2']) {
          expect(typeof scene.id, '场景条目带 id').toBe('string')
          expect(typeof scene['1.1.1.2.0'], '场景条目带键值').toBe('string')
          expect(typeof scene['1.1.1.2.1'], '场景条目带描述').toBe('string')
        }
      }
    }
    const roles = tree['3']
    expect(Array.isArray(roles), 'tree[3] 是角色条目列表').toBe(true)
    expect(roles.length, '至少一个角色').toBeGreaterThan(0)
    for (const role of roles) {
      expect(typeof role['3.0'], '角色条目带键值').toBe('string')
      expect(role['3.4'], '角色条目带当前场景').toBeTruthy()
      expect(Array.isArray(role['3.5']), '角色条目带当前状态数组').toBe(true)
    }
  })

  it('样例卡的引用：2.7 / 3.4 / 3.5.1 的值都能逐层解析到真实条目', async () => {
    const { initialTreeOf } = await loadState()
    const tree = initialTreeOf(sampleCard())
    const findById = (list, id) => list.find((entry) => entry.id === id)

    const scene = tree['2.7']
    expect(scene, '2.7 有值').toBeTruthy()
    expect(Array.isArray(scene.scope), '嵌套源的值是 { scope, id }').toBe(true)
    expect(scene.scope, '2.7 的 scope 两层（区域 → 地点）').toHaveLength(2)
    const region = findById(tree['1.1'], scene.scope[0])
    expect(region, `2.7 的 scope[0] 应当在区域字典里：${scene.scope[0]}`).toBeTruthy()
    const place = findById(region['1.1.1'], scene.scope[1])
    expect(place, `2.7 的 scope[1] 应当在那个区域的地点字典里：${scene.scope[1]}`).toBeTruthy()
    expect(findById(place['1.1.1.2'], scene.id), `2.7 的 id 应当指向真实场景：${scene.id}`).toBeTruthy()

    for (const role of tree['3']) {
      const roleScene = role['3.4']
      expect(Array.isArray(roleScene.scope), '3.4 是 { scope, id }').toBe(true)
      expect(roleScene.scope, '3.4 的 scope 两层（区域 → 地点）').toHaveLength(2)
      const inRegion = findById(tree['1.1'], roleScene.scope[0])
      expect(inRegion, `3.4 的 scope[0] 应当是区域：${roleScene.scope[0]}`).toBeTruthy()
      const inPlace = findById(inRegion['1.1.1'], roleScene.scope[1])
      expect(inPlace, `3.4 的 scope[1] 应当是那个区域的地点：${roleScene.scope[1]}`).toBeTruthy()
      expect(
        findById(inPlace['1.1.1.2'], roleScene.id),
        `3.4 的 id 应当指向真实场景：${roleScene.id}`,
      ).toBeTruthy()
      for (const item of role['3.5']) {
        expect(Object.keys(item).sort(), '3.5 的每个 item 只有 id + 一个单引用').toEqual(['3.5.1', 'id'])
        expect(typeof item['3.5.1'], '3.5.1 是单个 id 字符串').toBe('string')
        expect(findById(tree['1.4'], item['3.5.1']), `3.5.1 应当指向真实状态：${item['3.5.1']}`).toBeTruthy()
      }
    }
  })
})

describe('D13.4 / D13.5 · 整卡校验与投影', () => {
  it('整张样例卡过得了 validateCard 与 saveTreeIssues', async () => {
    const { cardIssues, saveTreeIssues, initialTreeOf } = await loadState()
    const { validateCard, validateSave } = await loadSchema()
    const card = sampleCard()
    const issues = cardIssues(card).map((issue) => `${issue.code}: ${issue.message}`)
    expect(issues, '样例卡自己一条问题都不该有').toEqual([])
    expect(() => validateCard(card), '整卡也应当过').not.toThrow()
    const tree = initialTreeOf(card)
    expect(
      saveTreeIssues(card, tree).map((issue) => `${issue.code}: ${issue.message}`),
      '初始树也干净',
    ).toEqual([])
    const error = errorOf(() => validateSave(saveOf(card, { tree }), card))
    expect(error === null ? null : `${error.code} ${error.message}`, '存档校验也过').toBeNull()
  })

  it('2.7 的投影带出区域名 / 地点名 / 场景名 / 场景描述（期望值从卡自己的树里推）', async () => {
    const { initialTreeOf } = await loadState()
    const { buildPrompt } = await loadPrompt()
    const card = sampleCard()
    const tree = initialTreeOf(card)
    const node = card.chain.find((item) => item.type !== 'output' && item.reads.includes('2.7'))
    expect(node, '样例卡的 chain 里必须有一个节点读 2.7（草案 §4.3 第 10 条）').toBeTruthy()
    const prompt = buildPrompt({
      card,
      save: saveOf(card, { tree }),
      node,
      action: 'ACT',
      outputs: {},
    })
    const line = stateLineOf(prompt, '2.7')
    expect(line, `状态段里应当有 2.7 那一行（实际提示词：\n${prompt}）`).toBeTruthy()
    const payload = statePayloadOf(prompt, '2.7')
    const value = tree['2.7']
    const region = tree['1.1'].find((entry) => entry.id === value.scope[0])
    const place = region['1.1.1'].find((entry) => entry.id === value.scope[1])
    const scene = place['1.1.1.2'].find((entry) => entry.id === value.id)
    for (const name of [region['1.1.0'], place['1.1.1.0'], scene['1.1.1.2.0'], scene['1.1.1.2.1']]) {
      expect(payload, `2.7 的投影里必须有「${name}」（实际：${payload}）`).toContain(name)
    }
    expect(payload, '投影报文里必须有中文键名（不是纯英文）').toMatch(CJK)
  })
})

describe('D14 · 兼容 / 不迁移', () => {
  it('旧形状的卡（区域 enum / 地点 text）照旧合法，不被自动升级成字典', async () => {
    const { cardIssues, initialTreeOf } = await loadState()
    const { validateCard } = await loadSchema()
    const card = legacyCard()
    expect(
      cardIssues(card).map((issue) => `${issue.code}: ${issue.message}`),
      '旧卡仍然干净（不因为「不是字典」变成坏卡）',
    ).toEqual([])
    expect(() => validateCard(card), '旧卡仍然过校验').not.toThrow()
    expect(
      card.state.some((item) => item.type === 'dictionary'),
      '不迁移：不会凭空长出一个 dictionary 元素',
    ).toBe(false)
    const tree = initialTreeOf(card)
    expect(tree['1.1.0'], '旧卡的 1.1 还是「自己一个值」的形状').toBe('晨风镇')
    expect(tree, '不迁移：树里不会出现 1.1 这个字典键').not.toHaveProperty('1.1')
  })

  it('存档树缺字典容器那条路径 ⇒ E_VALIDATION，不补空字典', async () => {
    const { initialTreeOf } = await loadState()
    const { validateSave } = await loadSchema()
    const card = sampleCard()
    const tree = initialTreeOf(card)
    expect(tree, '样例卡必须有 1.1 这条字典值路径').toHaveProperty('1.1')
    delete tree['1.1']
    const before = JSON.stringify(tree)
    const error = errorOf(() => validateSave(saveOf(card, { tree }), card))
    expect(error, '缺了字典那条值路径必须被拒').not.toBeNull()
    expect(error.code).toBe('E_VALIDATION')
    expect(error.message, '报文必须是中文').toMatch(CJK)
    expect(error.message, '报文要点名缺的那条路径').toContain('1.1')
    expect(JSON.stringify(tree), '不补默认空字典：入参一个字不动').toBe(before)
    expect(tree, '树里仍然没有 1.1').not.toHaveProperty('1.1')
  })
})
