/**
 * 阶段 4 补充 · 晨风镇样例简化（`.team/leader/2026-11-29/阶段4补充-契约.md` §3）。
 *
 * 样例卡是**产品资产**（`v2/src/data/sample-card.json`），玩家第一次打开看到的就是它。
 * 这一票把它收窄成「一层状态 + 一个引用」：
 *
 * ```text
 * 1 世界
 *   1.4 状态（array）      item: id + 1.4.1 名称 / 1.4.2 描述；items: 微醺 / 潮湿 / 受伤
 * 2 玩家
 *   2.3 状态（enum，名字与 1.4 相同、代码不同；原代码与原值一个不动）
 *   2.4 背包（array）      item: id + 2.4.1 物品 / 2.4.2 数量（纯数组，没有 2.4.3）
 *   2.6 当前状态（array）  item: id + 2.6.1 来源（ref → 1.4，投影 名称 + 描述，1..1）/ 2.6.2 严重程度
 * ```
 *
 * 钉的几件事：`2.4.3 可手持` 与 `2.5 主手` **整格消失**（元素表里不许再有这两个 code，
 * chain 的 reads / writable / 节点提示词也不许再提主手）；`1.4` / `2.6` 改名后**代码不变**；
 * `1.4` 多一项 `受伤`；`2.4` 的 item 只剩 id + 物品 + 数量；chain 的可写文案说「当前状态」。
 *
 * ⚠️ 老板写过的文案（微醺 / 潮湿 的描述、开场白、世界观、风格）**逐字照搬**，这一份只钉形状与名字。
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

/** 阶段 4 补充的样例卡（每次读盘一份新的，用例之间不共享引用） */
function sampleCard() {
  return JSON.parse(readFileSync(join(SRC, 'data', 'sample-card.json'), 'utf8'))
}

function elementOf(card, code) {
  return card.state.find((item) => item.code === code)
}

function nodeOf(card, id) {
  return card.chain.find((item) => item.id === id)
}

function errorOf(run) {
  try {
    run()
    return null
  } catch (cause) {
    return cause
  }
}

/** 状态段里某个 code 那一行的 payload */
async function statePayload(card, code, nodeId = 'output') {
  const { buildPrompt } = await loadPrompt()
  const prompt = buildPrompt({
    card,
    save: saveOf(card),
    node: nodeOf(card, nodeId),
    action: 'ACT',
    outputs: {},
  })
  const line = lineOf(stateLines(prompt), code)
  expect(line, `状态段里应当有 ${code} 那一行（实际：${JSON.stringify(stateLines(prompt))}）`).toBeTruthy()
  return payloadOf(line)
}

/** 可写段里某个 code 那一行 */
async function writableLine(card, code, nodeId = 'check') {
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

describe('晨风镇补充 · 资产形状（§3）', () => {
  it('过得了 validateCard，问题清单为空', async () => {
    const { validateCard } = await loadSchema()
    const { cardIssues } = await loadState()
    const card = sampleCard()
    expect(card.name).toMatch(CJK)
    expect(() => validateCard(card)).not.toThrow()
    expect(cardIssues(card)).toEqual([])
  })

  it('元素表里没有 2.4.3、没有 2.5（全量 code 清单归 sample-card-v5.test.js）', async () => {
    const card = sampleCard()
    // 元素 code 全集（19 个）是阶段 4 简化时的读数；字典批次让样例卡变成 34 个 code，
    // 那份全量清单由 `sample-card-v5.test.js` 的 CODES 负责。这里只留引用相关的两条护栏。
    expect(elementOf(card, '2.4.3'), '2.4.3 可手持 整格删掉').toBeUndefined()
    expect(elementOf(card, '2.5'), '2.5 主手 整格删掉').toBeUndefined()
    const codes = card.state.map((item) => item.code)
    expect(codes.filter((code) => code === '2.5' || code.startsWith('2.5.'))).toEqual([])
    // 引用相关的元素都还在（字典化之后它们一个都没被搬走）
    for (const code of ['1.4', '2.6.1', '2.7', '3.4', '3.5.1']) {
      expect(elementOf(card, code), `${code} 必须还在`).toBeTruthy()
    }
  })

  it('2 这棵子树只剩名字 / 体力 / 状态 / 背包（物品·数量）/ 当前状态 / 当前场景', async () => {
    const { childrenOf } = await loadState()
    const card = sampleCard()
    expect(childrenOf(card.state, '2').map((item) => item.code)).toEqual([
      '2.1',
      '2.2',
      '2.3',
      '2.4',
      '2.6',
      '2.7',
    ])
    expect(
      childrenOf(card.state, '2.4').map((item) => item.code),
      '背包是纯数组：物品 + 数量',
    ).toEqual(['2.4.1', '2.4.2'])
    expect(childrenOf(card.state, '2.6').map((item) => item.code)).toEqual(['2.6.1', '2.6.2'])
    expect(childrenOf(card.state, '1.4').map((item) => item.code)).toEqual(['1.4.1', '1.4.2'])
  })

  it('1.4 改名「状态」并加入「受伤」：三项、描述都是中文', async () => {
    const card = sampleCard()
    expect(elementOf(card, '1.4')).toMatchObject({ type: 'array', name: '状态' })
    expect(elementOf(card, '1.4.1')).toMatchObject({ type: 'text', name: '名称' })
    expect(elementOf(card, '1.4.2')).toMatchObject({ type: 'text', name: '描述' })
    const items = elementOf(card, '1').initial['1.4']
    expect(
      items.map((item) => item['1.4.1']),
      '1.4 的三项',
    ).toEqual(['微醺', '潮湿', '受伤'])
    // 老板写过的描述照搬，新增那项的文案不钉具体字，但必须是中文、非空
    expect(items[0]['1.4.2']).toBe('脚步有点飘')
    expect(items[1]['1.4.2']).toBe('衣服贴在身上')
    expect(typeof items[2]['1.4.2'], '受伤也要有描述').toBe('string')
    expect(items[2]['1.4.2'].length).toBeGreaterThan(0)
    expect(items[2]['1.4.2']).toMatch(CJK)
  })

  it('2.3 仍是「状态」：原代码、原类型、原白名单一个字都不动', async () => {
    const card = sampleCard()
    expect(elementOf(card, '2.3')).toMatchObject({
      type: 'enum',
      name: '状态',
      values: ['正常', '受伤', '疲惫', '中毒'],
    })
    expect(elementOf(card, '2').initial['2.3']).toBe('正常')
    expect(elementOf(card, '2.3').name, '2.3 与 1.4 名字相同（代码不同）').toBe(elementOf(card, '1.4').name)
  })

  it('2.4 背包是纯数组：物品 / 数量，初值三条只带 id + 这两个字段', async () => {
    const card = sampleCard()
    expect(elementOf(card, '2.4')).toMatchObject({ type: 'array', name: '背包' })
    expect(elementOf(card, '2.4.1')).toMatchObject({ type: 'text', name: '物品' })
    expect(elementOf(card, '2.4.2')).toMatchObject({ type: 'integer', name: '数量', min: 0, max: 999 })
    expect(elementOf(card, '2').initial['2.4']).toEqual([
      { id: 'id_1', '2.4.1': '短剑', '2.4.2': 1 },
      { id: 'id_2', '2.4.1': '斗篷', '2.4.2': 1 },
      { id: 'id_3', '2.4.1': '银币', '2.4.2': 3 },
    ])
  })

  it('2.6 改名「当前状态」：来源是 1.4 的**恰好一个目标**引用（投影名称 + 描述），严重程度是枚举', async () => {
    const card = sampleCard()
    expect(elementOf(card, '2.6')).toMatchObject({ type: 'array', name: '当前状态' })
    expect(elementOf(card, '2.6.1')).toMatchObject({
      type: 'ref',
      name: '来源',
      refSource: '1.4',
      refFields: ['1.4.1', '1.4.2'],
    })
    expect(elementOf(card, '2.6.1'), '阶段 5 起 ref 没有 min / max').not.toHaveProperty('min')
    expect(elementOf(card, '2.6.1')).not.toHaveProperty('max')
    expect(elementOf(card, '2.6.2')).toMatchObject({
      type: 'enum',
      name: '严重程度',
      values: ['轻', '中', '重'],
    })
    expect(elementOf(card, '2.6.1'), 'ref 只保留 2.6.1 这一个').not.toHaveProperty('refFilter')
  })

  it('链的 reads / writable 去掉 2.5，节点提示词改说「当前状态」、不再提主手', async () => {
    const card = sampleCard()
    const check = nodeOf(card, 'check')
    const output = nodeOf(card, 'output')
    for (const node of [check, output]) {
      const refs = [...node.reads, ...node.writable]
      expect(
        refs.filter((ref) => ref === '2.5' || ref.startsWith('2.5.')),
        `${node.id} 还留着 2.5`,
      ).toEqual([])
    }
    for (const code of ['1.4', '2.4', '2.6']) {
      expect(check.reads, `check.reads 要含 ${code}`).toContain(code)
      expect(check.writable, `check.writable 要含 ${code}`).toContain(code)
      expect(output.reads, `output.reads 要含 ${code}`).toContain(code)
    }
    expect(check.prompt, '节点提示词不许再提主手').not.toContain('主手')
    expect(check.prompt, '节点提示词要说「当前状态」').toContain('当前状态')
    expect(check.prompt, '节点提示词也不许提可手持').not.toContain('可手持')
  })
})

describe('晨风镇补充 · 隐藏 id 与初始值（§3）', () => {
  it('每个数组 item 都有 id：各自从 id_1 起、数组内唯一', async () => {
    const card = sampleCard()
    const { childrenOf } = await loadState()
    for (const code of ['1.4', '2.4', '2.6']) {
      const items = elementOf(card, code.split('.')[0]).initial[code]
      expect(Array.isArray(items), `${code} 的初始值应当是数组`).toBe(true)
      expect(
        items.map((item) => item.id),
        `${code} 各自从 id_1 起`,
      ).toEqual(items.map((_, index) => `id_${index + 1}`))
      for (const item of items) {
        expect(Object.keys(item).sort(), `${code} 的 item 键 = id + 字段全集`).toEqual(
          ['id', ...childrenOf(card.state, code).map((field) => field.code)].sort(),
        )
      }
    }
  })

  it('初始值：2.4 三条纯数组；2.6 两条各自指向 1.4 的 id_1 / id_2', async () => {
    const { initialTreeOf } = await loadState()
    const tree = initialTreeOf(sampleCard())
    expect(tree['2.4']).toEqual([
      { id: 'id_1', '2.4.1': '短剑', '2.4.2': 1 },
      { id: 'id_2', '2.4.1': '斗篷', '2.4.2': 1 },
      { id: 'id_3', '2.4.1': '银币', '2.4.2': 3 },
    ])
    expect(tree['2.6']).toEqual([
      { id: 'id_1', '2.6.1': 'id_1', '2.6.2': '轻' },
      { id: 'id_2', '2.6.1': 'id_2', '2.6.2': '中' },
    ])
    expect(tree['1.4']).toEqual([
      { id: 'id_1', '1.4.1': '微醺', '1.4.2': '脚步有点飘' },
      { id: 'id_2', '1.4.1': '潮湿', '1.4.2': '衣服贴在身上' },
      { id: 'id_3', '1.4.1': '受伤', '1.4.2': tree['1.4'][2]['1.4.2'] },
    ])
    expect(tree['2.5'], '初始值里不许再有 2.5').toBeUndefined()
  })

  it('存档过得了校验；2.6 的每条来源各自投影到 1.4 的那一项', async () => {
    const { validateSave } = await loadSchema()
    const { saveTreeIssues } = await loadState()
    const card = sampleCard()
    expect(() => validateSave(saveOf(card), card)).not.toThrow()
    expect(saveTreeIssues(card, treeOf(card))).toEqual([])
    const buffs = JSON.parse(await statePayload(card, '2.6'))
    expect(buffs).toEqual([
      { id: 'id_1', ['来源']: { ['名称']: '微醺', ['描述']: '脚步有点飘' }, ['严重程度']: '轻' },
      { id: 'id_2', ['来源']: { ['名称']: '潮湿', ['描述']: '衣服贴在身上' }, ['严重程度']: '中' },
    ])
  })
})

describe('晨风镇补充 · 提示词（§3）', () => {
  it('状态段：2.4 每项只带 id + 物品 + 数量；2.6 每条来源递归投影；没有 2.5 那一行', async () => {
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
    const bag = JSON.parse(payloadOf(lineOf(lines, '2.4')))
    expect(bag[0]).toEqual({ id: 'id_1', ['物品']: '短剑', ['数量']: 1 })
    expect(
      bag.some((item) => '可手持' in item),
      '背包行里不许再出现可手持',
    ).toBe(false)
    expect(lineOf(lines, '2.5'), '状态段里不许有 2.5 那一行').toBeUndefined()
    expect(prompt, '整份提示词里不许再出现主手').not.toContain('主手')
  })

  it('可写段：2.4 说清物品 / 数量两个字段，2.6「当前状态」行在、没有 2.5 行', async () => {
    const card = sampleCard()
    const bag = await writableLine(card, '2.4')
    expect(bag, '整表写的字段清单').toContain('物品')
    expect(bag, '整表写的字段清单').toContain('数量')
    expect(bag, '可手持已删，不许再出现').not.toContain('可手持')

    const status = await writableLine(card, '2.6')
    expect(status, '可写文案要点名「当前状态」').toContain('当前状态')
    expect(status, '引用说明要点名源数组 1.4').toContain('1.4')

    const { buildPrompt } = await loadPrompt()
    const prompt = buildPrompt({
      card,
      save: saveOf(card),
      node: nodeOf(card, 'check'),
      action: 'ACT',
      outputs: {},
    })
    expect(lineOf(writableLines(prompt), '2.5'), '可写段里不许有 2.5 那一行').toBeUndefined()
  })
})

describe('晨风镇补充 · 引擎那条路（§3）', () => {
  it('整表写 2.4 要带回原 id：带回 ⇒ 保留身份、改 id ⇒ 拒绝；没人引用的 item 可以删', async () => {
    const { applyWrite } = await loadEngine()
    const card = sampleCard()
    const node = nodeOf(card, 'check')
    const tree = treeOf(card)
    const renamed = tree['2.4'].map((item) => (item.id === 'id_1' ? { ...item, '2.4.1': '长剑' } : item))
    const written = applyWrite({ card, node, tree, path: '2.4', value: renamed })
    expect(written['2.4'].map((item) => item.id)).toEqual(['id_1', 'id_2', 'id_3'])
    expect(written['2.4'][0]['2.4.1']).toBe('长剑')

    const changed = tree['2.4'].map((item) => (item.id === 'id_1' ? { ...item, id: 'id_7' } : item))
    expect(
      errorOf(() => applyWrite({ card, node, tree, path: '2.4', value: changed })),
      '改 id 被拒',
    ).not.toBeNull()

    // §3 删掉 2.5 之后没有任何元素引用 2.4 的 item ⇒ 删一项不再被引用完整性挡住
    const dropped = tree['2.4'].filter((item) => item.id !== 'id_1')
    const shortened = applyWrite({ card, node, tree, path: '2.4', value: dropped })
    expect(
      shortened['2.4'].map((item) => item.id),
      '没人引用的背包项可以删',
    ).toEqual(['id_2', 'id_3'])
  })

  it('删除正被 2.6.1 引用的状态定义 ⇒ 拒绝并点名 2.6（§3 没动引用语义）', async () => {
    const { applyWrite } = await loadEngine()
    const card = sampleCard()
    const node = nodeOf(card, 'check')
    const tree = treeOf(card)
    const dropped = tree['1.4'].filter((item) => item.id !== 'id_1')
    const error = errorOf(() => applyWrite({ card, node, tree, path: '1.4', value: dropped }))
    expect(error, '删掉 2.6.1 指着的状态定义应当被拒').not.toBeNull()
    expect(error.code).toBe('E_VALIDATION')
    expect(`${error.message} ${JSON.stringify(error.detail ?? {})}`).toMatch(/2\.6/)
  })

  it('同一种状态挂两条：两条都指向 1.4 的 id_1，严重程度各自独立', async () => {
    const { validateSave } = await loadSchema()
    const { saveTreeIssues } = await loadState()
    const card = sampleCard()
    const twice = {
      ...treeOf(card),
      2.6: [
        { id: 'id_1', '2.6.1': 'id_1', '2.6.2': '轻' },
        { id: 'id_2', '2.6.1': 'id_1', '2.6.2': '重' },
      ],
    }
    expect(saveTreeIssues(card, twice)).toEqual([])
    expect(() => validateSave(saveOf(card, { tree: twice }), card)).not.toThrow()
  })

  it('改源 item 的显示字段 ⇒ 引用读到新值', async () => {
    const buffs = JSON.parse(JSON.stringify(treeOf(sampleCard())['1.4']))
    const card = withInitial(
      sampleCard(),
      '1.4',
      buffs.map((buff) => (buff.id === 'id_1' ? { ...buff, '1.4.1': '暖意' } : buff)),
    )
    expect(JSON.parse(await statePayload(card, '2.6'))[0]['来源']['名称']).toBe('暖意')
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
