/**
 * 晨风镇样例 · 引用与数组身份（`v2/src/data/sample-card.json`）。
 *
 * 样例卡是**产品资产**，玩家第一次打开看到的就是它。这一份钉的是**引用语义**在真实资产上
 * 全部成立（不是拿一张缩小版夹具验一遍）：
 *
 * ```text
 * 1 世界地理
 *   1.1 区域（字典）→ 1.1.2 地点（字典）→ 1.1.2.2 场景（字典）
 * 2 合法状态列表（array）  3 合法心情列表（array）
 * 4 玩家                 4.4 背包（array：物品 / 数量）
 *                        4.5 玩家当前场景（ref → 1.1.2.2，嵌套源，scope 两层）
 *                        4.6 玩家当前状态（ref → 2）/ 4.7 玩家当前心情（ref → 3）
 * 5 主要角色（字典）      5.5 当前场景（ref → 1.1.2.2）/ 5.6 当前状态（ref → 2）/ 5.7 当前心情（ref → 3）
 * ```
 *
 * 钉的几件事：数组 item 带隐藏 id 且整表写要保留身份；删除正被引用指向的场景 ⇒ 拒绝并点名
 * 引用者；两个引用指向同一目标各自独立；改源条目的显示字段 ⇒ 引用投影读到新值；提示词里
 * 数组字段 / 引用行都是人话。
 *
 * ⚠️ 老板写过的文案（场景名 / 角色简介等）**逐字照搬**，这一份只钉形状与引用行为。
 */
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { lineOf, payloadOf, saveOf, stateLines, treeOf, writableLines } from './support/ref-fixtures.js'
import { loadModule } from './support/load.js'

const SRC = join(dirname(fileURLToPath(import.meta.url)), '..', 'src')
const loadState = () => loadModule('core/statetree.ts', () => import('../src/core/statetree.ts'))
const loadSchema = () => loadModule('core/schema.ts', () => import('../src/core/schema.ts'))
const loadPrompt = () => loadModule('core/prompt.ts', () => import('../src/core/prompt.ts'))
const loadEngine = () => loadModule('core/engine.ts', () => import('../src/core/engine.ts'))

const CJK = /[\u4e00-\u9fff]/

/** 样例卡（每次读盘一份新的，用例之间不共享引用） */
function sampleCard() {
  return JSON.parse(readFileSync(join(SRC, 'data', 'sample-card.json'), 'utf8'))
}

function elementOf(card, code) {
  return card.state.find((item) => item.code === code)
}

function nodeOf(card, id) {
  return card.chain.find((node) => node.id === id)
}

function errorOf(run) {
  try {
    run()
    return null
  } catch (cause) {
    return cause
  }
}

/** 状态段里某个 code 那一行的 payload（`tree` 给了就用它，默认是卡的初始值树） */
async function statePayload(card, code, nodeId = 'output', tree) {
  const { buildPrompt } = await loadPrompt()
  const prompt = buildPrompt({
    card,
    save: saveOf(card, tree === undefined ? {} : { tree }),
    node: nodeOf(card, nodeId),
    action: 'ACT',
    outputs: {},
  })
  const line = lineOf(stateLines(prompt), code)
  expect(line, `状态段里应当有 ${code} 那一行（实际：${JSON.stringify(stateLines(prompt))}）`).toBeTruthy()
  return payloadOf(line)
}

/** 可写段里某个 code 那一行 */
async function writableLine(card, code, nodeId = 'node-1') {
  const { buildPrompt } = await loadPrompt()
  const prompt = buildPrompt({
    card,
    save: saveOf(card),
    node: nodeOf(card, nodeId),
    action: 'ACT',
    outputs: {},
  })
  const line = lineOf(writableLines(prompt), code)
  expect(line, `可写段里应当有 ${code} 那一行（实际：${JSON.stringify(writableLines(prompt))}）`).toBeTruthy()
  return line
}

describe('晨风镇 · 资产形状（引用 / 数组部分）', () => {
  it('过得了 validateCard，问题清单为空', async () => {
    const { validateCard } = await loadSchema()
    const { cardIssues } = await loadState()
    const card = sampleCard()
    expect(card.name).toMatch(CJK)
    expect(() => validateCard(card)).not.toThrow()
    expect(cardIssues(card)).toEqual([])
  })

  it('引用元素 4.5 / 4.6 / 4.7 / 5.5 / 5.6 / 5.7 都在；背包 4.4 是纯数组', () => {
    const card = sampleCard()
    for (const code of ['4.4', '4.5', '4.6', '4.7', '5.5', '5.6', '5.7']) {
      expect(elementOf(card, code), `${code} 必须还在`).toBeTruthy()
    }
    expect(elementOf(card, '4.4')).toMatchObject({ type: 'array', name: '背包' })
    expect(elementOf(card, '4.4.1')).toMatchObject({ type: 'text', name: '物品' })
    expect(elementOf(card, '4.4.2')).toMatchObject({
      type: 'integer',
      name: '数量',
      min: 0,
      max: 999,
    })
  })

  it('4 这棵子树：玩家 / 装备 / 背包 / 三个引用；5 是九个字段的角色字典', async () => {
    const { childrenOf } = await loadState()
    const card = sampleCard()
    expect(childrenOf(card.state, '4').map((item) => item.code)).toEqual([
      '4.1',
      '4.2',
      '4.3',
      '4.4',
      '4.5',
      '4.6',
      '4.7',
    ])
    expect(
      childrenOf(card.state, '4.3').map((item) => item.code),
      '装备是三个标量字段',
    ).toEqual(['4.3.1', '4.3.2', '4.3.3'])
    expect(
      childrenOf(card.state, '4.4').map((item) => item.code),
      '背包是纯数组：物品 + 数量',
    ).toEqual(['4.4.1', '4.4.2'])
    expect(childrenOf(card.state, '5').map((item) => item.code)).toEqual([
      '5.0',
      '5.1',
      '5.2',
      '5.3',
      '5.4',
      '5.5',
      '5.6',
      '5.7',
      '5.8',
    ])
    expect(
      childrenOf(card.state, '5.4').map((item) => item.code),
      '角色装备三个字段',
    ).toEqual(['5.4.1', '5.4.2', '5.4.3'])
  })

  it('4.4 背包是纯数组：初值两条只带 id + 物品 + 数量', () => {
    const card = sampleCard()
    expect(elementOf(card, '4').initial['4.4']).toEqual([
      { id: 'id_4', '4.4.1': '银币', '4.4.2': 10 },
      { id: 'id_5', '4.4.1': '干面包', '4.4.2': 3 },
    ])
  })

  it('4.5 是「玩家当前场景」：源是场景字典、投影场景名、无 min / max / refFilter', () => {
    const card = sampleCard()
    expect(elementOf(card, '4.5')).toMatchObject({
      type: 'ref',
      name: '玩家当前场景',
      refSource: '1.1.2.2',
      refFields: ['1.1.2.2.0'],
    })
    expect(elementOf(card, '4.5'), '阶段 5 起 ref 没有 min / max').not.toHaveProperty('min')
    expect(elementOf(card, '4.5')).not.toHaveProperty('max')
    expect(elementOf(card, '4.5'), 'ref 只保留 refSource / refFields').not.toHaveProperty('refFilter')
  })

  it('4.6 / 4.7 是玩家状态 / 心情引用；5.5 / 5.6 / 5.7 是角色的三个引用', () => {
    const card = sampleCard()
    expect(elementOf(card, '4.6')).toMatchObject({
      type: 'ref',
      name: '玩家当前状态',
      refSource: '2',
      refFields: ['2.1'],
    })
    expect(elementOf(card, '4.7')).toMatchObject({
      type: 'ref',
      name: '玩家当前心情',
      refSource: '3',
      refFields: ['3.1'],
    })
    expect(elementOf(card, '5.5')).toMatchObject({
      type: 'ref',
      name: '当前场景',
      refSource: '1.1.2.2',
      refFields: ['1.1.2.2.0'],
    })
    expect(elementOf(card, '5.6')).toMatchObject({
      type: 'ref',
      name: '当前状态',
      refSource: '2',
      refFields: ['2.1'],
    })
    expect(elementOf(card, '5.7')).toMatchObject({
      type: 'ref',
      name: '当前心情',
      refSource: '3',
      refFields: ['3.1'],
    })
    expect(elementOf(card, '5.8')).toMatchObject({ type: 'integer', min: 0, max: 100, stepMax: 5 })
  })

  it('链的 reads / writable 覆盖新引用；节点提示词不再提旧稿的「主手 / 当前增益」', () => {
    const card = sampleCard()
    const check = nodeOf(card, 'check')
    const roles = nodeOf(card, 'node-1')
    const output = nodeOf(card, 'output')
    for (const code of ['4.5', '5']) {
      expect(check.reads, `check.reads 要含 ${code}`).toContain(code)
      expect(output.reads, `output.reads 要含 ${code}`).toContain(code)
    }
    for (const code of ['4.4', '4.5', '4.6', '4.7', '5']) {
      expect(roles.reads, `node-1.reads 要含 ${code}`).toContain(code)
    }
    for (const code of ['4.4', '4.5', '5']) {
      expect(roles.writable, `node-1.writable 要含 ${code}`).toContain(code)
    }
    for (const node of card.chain) {
      expect(node.prompt, `${node.id} 的文案不许再说「主手」`).not.toContain('主手')
      expect(node.prompt, `${node.id} 的文案不许再说「当前增益」`).not.toContain('当前增益')
    }
    expect(check.prompt, '地点判定的文案说「地点」').toContain('地点')
    expect(roles.prompt, '角色判定的文案说「角色」').toContain('角色')
  })
})

describe('晨风镇 · 隐藏 id 与初始值', () => {
  it('每个数组 / 字典条目都有 id：形状对、容器内唯一', async () => {
    const card = sampleCard()
    const { childrenOf } = await loadState()
    for (const [rootCode, code] of [
      ['2', '2'],
      ['3', '3'],
      ['4', '4.4'],
      ['5', '5'],
    ]) {
      const items = elementOf(card, rootCode).initial[code]
      expect(Array.isArray(items), `${code} 的初始值应当是数组`).toBe(true)
      const ids = items.map((item) => item.id)
      expect(
        ids.every((id) => /^id_\d+$/.test(id)),
        `${code} 的每条都有 id_N`,
      ).toBe(true)
      expect(new Set(ids).size, `${code} 的 id 在容器内唯一`).toBe(ids.length)
      for (const item of items) {
        expect(Object.keys(item).sort(), `${code} 的 item 键 = id + 字段全集`).toEqual(
          ['id', ...childrenOf(card.state, code).map((field) => field.code)].sort(),
        )
      }
    }
  })

  it('初始值：4.4 两条；4.5 / 5.5 同一场景；4.6 / 4.7 指向状态 / 心情', async () => {
    const { initialTreeOf } = await loadState()
    const tree = initialTreeOf(sampleCard())
    expect(tree['4.4']).toEqual([
      { id: 'id_4', '4.4.1': '银币', '4.4.2': 10 },
      { id: 'id_5', '4.4.1': '干面包', '4.4.2': 3 },
    ])
    expect(tree['4.5']).toEqual({ scope: ['id_1', 'id_1'], id: 'id_1' })
    expect(tree['5'][0]['5.5']).toEqual({ scope: ['id_1', 'id_1'], id: 'id_1' })
    expect(tree['4.6']).toBe('id_5')
    expect(tree['5'][0]['5.6']).toBe('id_6')
    expect(tree['4.7']).toBe('id_1')
    expect(tree['5'][0]['5.7']).toBe('id_1')
    expect(tree['2'].map((item) => item['2.1'])).toEqual(['精力充沛', '轻伤', '重伤', '中毒', '疲惫', '正常'])
    expect(tree['3'].map((item) => item['3.1'])).toEqual(['平静', '高兴', '恐惧', '悲伤', '愤怒', '专注'])
  })

  it('存档过得了校验；4.5 的投影是三层名字（区域 / 地点 / 场景）', async () => {
    const { validateSave } = await loadSchema()
    const { saveTreeIssues } = await loadState()
    const card = sampleCard()
    expect(() => validateSave(saveOf(card), card)).not.toThrow()
    expect(saveTreeIssues(card, treeOf(card))).toEqual([])
    const scene = JSON.parse(await statePayload(card, '4.5'))
    expect(scene).toEqual({ ['区域名']: '晨风镇', ['地点名']: '醉猫旅店', ['场景名']: '旅店前台' })
  })
})

describe('晨风镇 · 提示词', () => {
  it('状态段：4.4 每项只带 id + 物品 + 数量；4.5 带三层名字', async () => {
    const card = sampleCard()
    const { buildPrompt } = await loadPrompt()
    const prompt = buildPrompt({
      card,
      save: saveOf(card),
      node: nodeOf(card, 'output'),
      action: 'ACT',
      outputs: {},
    })
    const lines = stateLines(prompt)
    const bag = JSON.parse(payloadOf(lineOf(lines, '4.4')))
    expect(bag[0]).toEqual({ id: 'id_4', ['物品']: '银币', ['数量']: 10 })
    expect(
      bag.some((item) => '可手持' in item),
      '背包行里不许再出现旧字段',
    ).toBe(false)
    const scene = JSON.parse(payloadOf(lineOf(lines, '4.5')))
    expect(scene).toEqual({ ['区域名']: '晨风镇', ['地点名']: '醉猫旅店', ['场景名']: '旅店前台' })
    expect(prompt, '整份提示词里不许再出现旧稿的「主手」').not.toContain('主手')
  })

  it('可写段：4.4 说清物品 / 数量两个字段，4.5「玩家当前场景」行点名源容器', async () => {
    const card = sampleCard()
    const bag = await writableLine(card, '4.4')
    expect(bag, '整表写的字段清单').toContain('物品')
    expect(bag, '整表写的字段清单').toContain('数量')
    expect(bag, '旧字段已删，不许再出现').not.toContain('可手持')

    const scene = await writableLine(card, '4.5')
    expect(scene, '可写文案要点名「玩家当前场景」').toContain('玩家当前场景')
    expect(scene, '引用说明要点名源容器 1.1.2.2').toContain('1.1.2.2')
    expect(scene, '嵌套源要说明 scope 两层').toContain('scope')

    const stale = await writableLine(card, '5')
    expect(stale, '角色整表写要点名「当前场景」').toContain('当前场景')
    expect(stale, '角色整表写要点名「当前状态」').toContain('当前状态')
  })
})

describe('晨风镇 · 引擎那条路', () => {
  it('整表写 4.4 要带回原 id：带回 ⇒ 保留身份、改 id ⇒ 拒绝；没人引用的 item 可以删', async () => {
    const { applyWrite } = await loadEngine()
    const card = sampleCard()
    const node = nodeOf(card, 'node-1')
    const tree = treeOf(card)
    const renamed = tree['4.4'].map((item) => (item.id === 'id_4' ? { ...item, '4.4.1': '金币' } : item))
    const written = applyWrite({ card, node, tree, path: '4.4', value: renamed })
    expect(written['4.4'].map((item) => item.id)).toEqual(['id_4', 'id_5'])
    expect(written['4.4'][0]['4.4.1']).toBe('金币')

    const changed = tree['4.4'].map((item) => (item.id === 'id_4' ? { ...item, id: 'id_9' } : item))
    expect(
      errorOf(() => applyWrite({ card, node, tree, path: '4.4', value: changed })),
      '改 id 被拒',
    ).not.toBeNull()

    // 没有任何元素引用 4.4 的 item ⇒ 删一项不再被引用完整性挡住
    const dropped = tree['4.4'].filter((item) => item.id !== 'id_4')
    const shortened = applyWrite({ card, node, tree, path: '4.4', value: dropped })
    expect(
      shortened['4.4'].map((item) => item.id),
      '没人引用的背包项可以删',
    ).toEqual(['id_5'])
  })

  it('删除正被 4.5 / 5.5 引用的场景 ⇒ 拒绝并点名引用者', async () => {
    const { applyWrite } = await loadEngine()
    const card = sampleCard()
    const node = nodeOf(card, 'check')
    const tree = treeOf(card)
    const regions = tree['1.1'].filter((region) => region.id !== 'id_1')
    const error = errorOf(() => applyWrite({ card, node, tree, path: '1.1', value: regions }))
    expect(error, '删掉 4.5 / 5.5 指着的场景应当被拒').not.toBeNull()
    expect(error.code).toBe('E_VALIDATION')
    expect(error.message, '报文要点名玩家当前场景 4.5').toMatch(/4\.5/)
    expect(error.message, '报文要点名角色的当前场景 5.5').toMatch(/5\.5/)
  })

  it('两个引用指向同一个目标 ⇒ 各自独立：改一个不影响另一个，存档仍合法', async () => {
    const { validateSave } = await loadSchema()
    const { saveTreeIssues } = await loadState()
    const card = sampleCard()
    const tree = treeOf(card)
    // 玩家挪到同地点里的另一间房（醉猫酒馆），角色仍在前台
    const moved = { ...tree, 4.5: { scope: ['id_1', 'id_1'], id: 'id_2' } }
    expect(saveTreeIssues(card, moved)).toEqual([])
    expect(() => validateSave(saveOf(card, { tree: moved }), card)).not.toThrow()
    expect(JSON.parse(await statePayload(card, '4.5', 'output', moved))['场景名']).toBe('醉猫酒馆')
    expect(JSON.parse(await statePayload(card, '5'))[0]['当前场景']['场景名']).toBe('旅店前台')
  })

  it('改源 item 的显示字段 ⇒ 引用读到新值', async () => {
    const card = sampleCard()
    const regions = JSON.parse(JSON.stringify(treeOf(card)['1.1']))
    const tavern = regions[0]['1.1.2'].find((place) => place.id === 'id_1')
    tavern['1.1.2.2'][0]['1.1.2.2.0'] = '新前台'
    const renamed = withInitial(card, '1.1', regions)
    expect(JSON.parse(await statePayload(renamed, '4.5'))['场景名']).toBe('新前台')
  })
})

/** 换一个根元素的初始值表里的一条（样例卡专用） */
function withInitial(card, path, value) {
  const rootCode = path.split('.')[0]
  return {
    ...card,
    state: card.state.map((item) =>
      item.code === rootCode ? { ...item, initial: { ...item.initial, [path]: value } } : item,
    ),
  }
}
