/**
 * 阶段 5 · 晨风镇样例（v5 那棵树 + 字典批次的形状；引用相关的判据在 `ref-sample-card.test.js`，
 * 字典目标形状的判据在 `stage5-dict-sample.test.js`）。
 *
 * 样例是**产品资产**（`v2/src/data/sample-card.json`），玩家第一次打开看到的就是它。
 * 这一份钉的是**当前**那棵树与初始值：
 *
 * ```text
 * 0 时间（time / year-minute）
 * 1 世界（text，自身值 + 孩子）
 *   1.1 区域（dictionary）键 1.1.0 区域名
 *     1.1.1 地点（dictionary）键 1.1.1.0 地点名 · 1.1.1.1 描述
 *       1.1.1.2 场景（dictionary）键 1.1.1.2.0 场景名 · 1.1.1.2.1 描述
 *   1.2 天气（enum）· 1.3 氛围（text）
 *   1.4 状态（array）1.4.1 名称 / 1.4.2 描述
 * 2 玩家（text，自身值 + 孩子）
 *   2.1 名字 / 2.2 体力（integer 0..100，步长 1..10）/ 2.3 状态（enum）
 *   2.4 背包（array）2.4.1 物品（text）/ 2.4.2 数量（integer 0..999）
 *   2.6 当前状态（array）2.6.1 来源（ref → 1.4）/ 2.6.2 严重程度（enum）
 *   2.7 当前场景（ref → 1.1.1.2，值 { scope: [区域 id, 地点 id], id: 场景 id }）
 * 3 主要角色（dictionary）键 3.0 角色名 · 3.1 性别 / 3.2 年龄 / 3.3 简介
 *   3.4 当前场景（ref → 1.1.1.2，值 { scope: [区域 id, 地点 id], id: 场景 id }）· 3.5 角色状态（array，3.5.1 ref → 1.4）
 * ```
 *
 * 资产是产品的一部分：这里的树与初始值必须和它逐字对得上。
 * ⚠️ 形状变化的历史（阶段 4 简化、阶段 5 字典化）不看旧版：判据只钉**现在**这一棵。
 */
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { loadModule } from './support/load.js'

const SRC = join(dirname(fileURLToPath(import.meta.url)), '..', 'src')
const loadSchema = () => loadModule('core/schema.ts', () => import('../src/core/schema.ts'))
const loadState = () => loadModule('core/statetree.ts', () => import('../src/core/statetree.ts'))

function sampleCard() {
  return JSON.parse(readFileSync(join(SRC, 'data', 'sample-card.json'), 'utf8'))
}

function elementOf(card, code) {
  return card.state.find((item) => item.code === code)
}

const CODES = [
  '0',
  '1',
  '1.1',
  '1.1.0',
  '1.1.1',
  '1.1.1.0',
  '1.1.1.1',
  '1.1.1.2',
  '1.1.1.2.0',
  '1.1.1.2.1',
  '1.2',
  '1.3',
  '1.4',
  '1.4.1',
  '1.4.2',
  '2',
  '2.1',
  '2.2',
  '2.3',
  '2.4',
  '2.4.1',
  '2.4.2',
  '2.6',
  '2.6.1',
  '2.6.2',
  '2.7',
  '3',
  '3.0',
  '3.1',
  '3.2',
  '3.3',
  '3.4',
  '3.5',
  '3.5.1',
]

describe('晨风镇 v5 · 资产形状', () => {
  it('过得了 validateCard（不合法的样例不许被种进玩家存储）', async () => {
    const { validateCard } = await loadSchema()
    const card = sampleCard()
    expect(card.name).toMatch(/[\u4e00-\u9fff]/)
    expect(() => validateCard(card)).not.toThrow()
  })

  it('树就是那一棵：时间 / 世界 / 玩家 / 主要角色，作者可选类型都出场（含数组与字典）', async () => {
    const card = sampleCard()
    expect(card.state.map((item) => item.code).sort()).toEqual([...CODES].sort())
    expect(elementOf(card, '0')).toMatchObject({
      type: 'time',
      timeMode: 'year-minute',
      holidays: { international: false, china: false, traditional: false },
      initial: { year: 1024, month: 9, day: 17, hour: 18, minute: 30 },
    })
    // 世界 / 玩家是「text + 空自身值 + 子节点」——根 initial 是整棵子树的扁平表（2.2）
    expect(elementOf(card, '1')).toMatchObject({ type: 'text' })
    expect(elementOf(card, '2')).toMatchObject({ type: 'text' })
    expect(elementOf(card, '1').initial['1.0']).toBe('')
    expect(elementOf(card, '2').initial['2.0']).toBe('')
    // 子元素身上没有 initial：值住在所属根的 initial 里
    expect(elementOf(card, '1.2')).toMatchObject({ type: 'enum', values: ['晴', '阴', '雨', '雪', '雾'] })
    expect(elementOf(card, '1').initial['1.2']).toBe('雨')
    expect(elementOf(card, '1.3')).toMatchObject({ type: 'text' })
    expect(elementOf(card, '2.1')).toMatchObject({ type: 'text' })
    expect(elementOf(card, '2').initial['2.1']).toBe('旅人')
    expect(elementOf(card, '2.2')).toMatchObject({
      type: 'integer',
      min: 0,
      max: 100,
      stepMin: 1,
      stepMax: 10,
    })
    expect(elementOf(card, '2').initial['2.2']).toBe(80)
    expect(elementOf(card, '2.3')).toMatchObject({
      type: 'enum',
      name: '状态',
      values: ['正常', '受伤', '疲惫', '中毒'],
    })
    expect(elementOf(card, '2').initial['2.3']).toBe('正常')
    // 背包是纯数组：item 只有 id + 物品 + 数量
    expect(elementOf(card, '2.4')).toMatchObject({ type: 'array', name: '背包' })
    expect(elementOf(card, '2.4')).not.toHaveProperty('initial')
    expect(elementOf(card, '2.4.1')).toMatchObject({ type: 'text', name: '物品' })
    expect(elementOf(card, '2.4.2')).toMatchObject({
      type: 'integer',
      name: '数量',
      min: 0,
      max: 999,
    })
    expect(elementOf(card, '2').initial['2.4']).toEqual([
      { id: 'id_1', '2.4.1': '短剑', '2.4.2': 1 },
      { id: 'id_2', '2.4.1': '斗篷', '2.4.2': 1 },
      { id: 'id_3', '2.4.1': '银币', '2.4.2': 3 },
    ])
    // 字典出场：世界里的区域、玩家外面的主要角色
    expect(elementOf(card, '1.1')).toMatchObject({ type: 'dictionary', name: '区域' })
    expect(elementOf(card, '3')).toMatchObject({ type: 'dictionary', name: '主要角色' })
  })

  it('1.1 是「区域」字典：键是区域名，体内是地点 / 场景两层字典', async () => {
    const card = sampleCard()
    expect(elementOf(card, '1.1.0'), '区域名的键元素').toMatchObject({ type: 'text', name: '区域名' })
    expect(elementOf(card, '1.1.1')).toMatchObject({ type: 'dictionary', name: '地点' })
    expect(elementOf(card, '1.1.1.0')).toMatchObject({ type: 'text', name: '地点名' })
    expect(elementOf(card, '1.1.1.1')).toMatchObject({ type: 'text', name: '描述' })
    expect(elementOf(card, '1.1.1.2')).toMatchObject({ type: 'dictionary', name: '场景' })
    expect(elementOf(card, '1.1.1.2.0')).toMatchObject({ type: 'text', name: '场景名' })
    expect(elementOf(card, '1.1.1.2.1')).toMatchObject({ type: 'text', name: '描述' })
    expect(elementOf(card, '1.1'), '字典容器自己不挂 initial（值在根 1 的表里）').not.toHaveProperty(
      'initial',
    )
    const regions = elementOf(card, '1').initial['1.1']
    expect(Array.isArray(regions), '区域的值是条目列表').toBe(true)
    expect(
      regions.map((entry) => entry['1.1.0']),
      '键是区域名',
    ).toEqual(['晨风镇', '镇郊'])
    expect(regions.map((entry) => entry.id)).toEqual(['id_1', 'id_2'])
    const downtown = regions[0]
    expect(downtown['1.1.1'].map((place) => place['1.1.1.0'])).toEqual(['醉猫旅店', '萨伦铁匠铺'])
    expect(downtown['1.1.1'][0]['1.1.1.2'].map((scene) => scene['1.1.1.2.0'])).toEqual([
      '旅店大堂',
      '二楼客房',
    ])
    // 字典只有一条值路径：初始值表里没有 1.1.0 / 1.1.1 这种平铺键
    expect(elementOf(card, '1').initial['1.1.0'], '字典键不进值表').toBeUndefined()
    expect(elementOf(card, '1').initial['1.1.1'], '模板字段不进值表').toBeUndefined()
  })

  it('主要角色是独立的根 3（不在 2 的子树里）；旧稿的「线索」整块仍然没有', async () => {
    const card = sampleCard()
    const names = card.state.map((item) => item.name)
    expect(names).not.toEqual(expect.arrayContaining(['人物', '线索']))
    expect(elementOf(card, '3')).toMatchObject({ type: 'dictionary', name: '主要角色' })
    const roles = elementOf(card, '3').initial['3']
    expect(
      roles.map((entry) => entry['3.0']),
      '键是角色名',
    ).toEqual(['萨伦', '酒保'])
    expect(
      card.state
        .filter((item) => item.type === 'dictionary')
        .map((item) => item.code)
        .sort(),
      '字典只有这两个根（P1 的世界区域、独立的角色根）',
    ).toEqual(['1.1', '1.1.1', '1.1.1.2', '3'])
    // 也不许换个 code 偷偷留着：元素个数与那一棵树一致
    expect(card.state).toHaveLength(CODES.length)
  })

  it('链仍是那三个固定节点（时间 / 判定 / 输出），判定能读也能写字典与当前场景', async () => {
    const card = sampleCard()
    expect(card.chain.map((node) => node.id)).toEqual(['time', 'check', 'output'])
    expect(card.chain.find((node) => node.id === 'output').readsUpstream).toEqual(['check'])
    const check = card.chain.find((node) => node.id === 'check')
    for (const code of ['1.1', '2.7', '3']) {
      expect(check.reads, `check.reads 要含 ${code}`).toContain(code)
      expect(check.writable, `check.writable 要含 ${code}`).toContain(code)
    }
  })
})

describe('晨风镇 v5 · 初始值展开', () => {
  it('initialTreeOf 的键与关键值（1.4 单独判：每一项的描述文案不逐字钉）', async () => {
    const { initialTreeOf } = await loadState()
    const { 1.4: statuses, ...rest } = initialTreeOf(sampleCard())
    expect(Object.keys(rest).sort(), '扁平值表的键 = 每条值路径（字典只占容器一条）').toEqual(
      ['0', '1.0', '1.1', '1.2', '1.3', '2.0', '2.1', '2.2', '2.3', '2.4', '2.6', '2.7', '3'].sort(),
    )
    expect(rest['0']).toEqual({ year: 1024, month: 9, day: 17, hour: 18, minute: 30 })
    expect(rest['1.0']).toBe('')
    expect(rest['1.1'].map((entry) => entry['1.1.0'])).toEqual(['晨风镇', '镇郊'])
    expect(rest['1.1'][0]['1.1.1'][1]['1.1.1.0']).toBe('萨伦铁匠铺')
    expect(rest['1.2']).toBe('雨')
    expect(rest['1.3']).toBe('炉火噼啪，麦酒和湿羊毛的味道')
    expect(rest['2.0']).toBe('')
    expect(rest['2.1']).toBe('旅人')
    expect(rest['2.2']).toBe(80)
    expect(rest['2.3']).toBe('正常')
    expect(rest['2.4']).toEqual([
      { id: 'id_1', '2.4.1': '短剑', '2.4.2': 1 },
      { id: 'id_2', '2.4.1': '斗篷', '2.4.2': 1 },
      { id: 'id_3', '2.4.1': '银币', '2.4.2': 3 },
    ])
    expect(rest['2.6']).toEqual([
      { id: 'id_1', '2.6.1': 'id_1', '2.6.2': '轻' },
      { id: 'id_2', '2.6.1': 'id_2', '2.6.2': '中' },
    ])
    expect(rest['2.7'], '当前场景是一个带 scope 的嵌套引用').toEqual({
      scope: ['id_1', 'id_1'],
      id: 'id_2',
    })
    expect(rest['3'].map((entry) => entry['3.0'])).toEqual(['萨伦', '酒保'])
    expect(statuses.map((item) => item.id)).toEqual(['id_1', 'id_2', 'id_3'])
    expect(statuses.map((item) => item['1.4.1'])).toEqual(['微醺', '潮湿', '受伤'])
    expect(statuses.slice(0, 2), '老板写过的两条描述照搬').toEqual([
      { id: 'id_1', '1.4.1': '微醺', '1.4.2': '脚步有点飘' },
      { id: 'id_2', '1.4.1': '潮湿', '1.4.2': '衣服贴在身上' },
    ])
    expect(typeof statuses[2]['1.4.2'], '受伤也要有描述').toBe('string')
    expect(statuses[2]['1.4.2'].length).toBeGreaterThan(0)
  })

  it('世界 / 玩家在初始值里是 1.0 / 2.0 空串，没有 1 / 2 键', async () => {
    const { initialTreeOf } = await loadState()
    const tree = initialTreeOf(sampleCard())
    expect(tree['1.0']).toBe('')
    expect(tree['2.0']).toBe('')
    expect('1' in tree).toBe(false)
    expect('2' in tree).toBe(false)
  })

  it('数组 / 字典的初始值是容器本身：没有 2.4.0 / 2.4.1，也没有 1.1.0 / 3.0 这种平铺键', async () => {
    const { initialTreeOf } = await loadState()
    const tree = initialTreeOf(sampleCard())
    expect(Object.keys(tree).filter((path) => path.startsWith('2.4.'))).toEqual([])
    expect(tree['2.4']).toHaveLength(3)
    expect(Object.keys(tree).filter((path) => path.startsWith('1.1.'))).toEqual([])
    expect(Object.keys(tree).filter((path) => path.startsWith('3.'))).toEqual([])
    expect(tree['1.1']).toHaveLength(2)
    expect(tree['3']).toHaveLength(2)
  })
})
