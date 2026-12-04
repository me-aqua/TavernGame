/**
 * 晨风镇样例 · 当前那棵树与初始值（样例是**产品资产** `v2/src/data/sample-card.json`，
 * 玩家第一次打开看到的就是它）。引用相关的判据在 `ref-sample-card.test.js`，
 * 字典目标形状的判据在 `stage5-dict-sample.test.js`，面板筛选在 `sample-card-filter.test.js`。
 *
 * 这一份钉的是**当前**那棵树与初始值：
 *
 * ```text
 * 0 时间（time / year-minute，1024-09-17 18:30）
 * 1 世界地理（text，自身值 1.0 + 孩子）
 *   1.1 区域（dictionary）键 1.1.0 区域名 · 1.1.1 天气氛围（enum）
 *     1.1.2 地点（dictionary）键 1.1.2.0 地点名 · 1.1.2.1 描述
 *       1.1.2.2 场景（dictionary）键 1.1.2.2.0 场景名 · 1.1.2.2.1 描述
 * 2 合法状态列表（array）2.1 状态名称
 * 3 合法心情列表（array）3.1 心情名称
 * 4 玩家（text，自身值 4.0 + 孩子）
 *   4.1 性别（enum）/ 4.2 体力（integer 0..100）/ 4.3 装备（text，自身值 4.3.0 + 4.3.1 衣服 / 4.3.2 武器 / 4.3.3 配饰）
 *   4.4 背包（array）4.4.1 物品 / 4.4.2 数量
 *   4.5 玩家当前场景（ref → 1.1.2.2）/ 4.6 玩家当前状态（ref → 2）/ 4.7 玩家当前心情（ref → 3）
 * 5 主要角色（dictionary）键 5.0 角色名 · 5.1 性别 / 5.2 年龄 / 5.3 简介 / 5.4 装备 / 5.5 当前场景 /
 *   5.6 当前状态 / 5.7 当前心情 / 5.8 好感
 * ```
 *
 * 资产是产品的一部分：这里的树与初始值必须和它逐字对得上。
 * ⚠️ 判据只钉**现在**这一棵，不拿旧稿的 code 当历史对照。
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
  '1.1.2',
  '1.1.2.0',
  '1.1.2.1',
  '1.1.2.2',
  '1.1.2.2.0',
  '1.1.2.2.1',
  '2',
  '2.1',
  '3',
  '3.1',
  '4',
  '4.1',
  '4.2',
  '4.3',
  '4.3.1',
  '4.3.2',
  '4.3.3',
  '4.4',
  '4.4.1',
  '4.4.2',
  '4.5',
  '4.6',
  '4.7',
  '5',
  '5.0',
  '5.1',
  '5.2',
  '5.3',
  '5.4',
  '5.4.1',
  '5.4.2',
  '5.4.3',
  '5.5',
  '5.6',
  '5.7',
  '5.8',
]

describe('晨风镇样例 · 资产形状', () => {
  it('过得了 validateCard（不合法的样例不许被种进玩家存储）', async () => {
    const { validateCard } = await loadSchema()
    const card = sampleCard()
    expect(card.name).toMatch(/[\u4e00-\u9fff]/)
    expect(() => validateCard(card)).not.toThrow()
  })

  it('树就是那一棵：时间 / 世界地理 / 合法列表 / 玩家 / 主要角色，五种类型都出场', async () => {
    const card = sampleCard()
    expect(card.state.map((item) => item.code).sort()).toEqual([...CODES].sort())
    expect(elementOf(card, '0')).toMatchObject({
      type: 'time',
      timeMode: 'year-minute',
      holidays: { international: false, china: false, traditional: false },
      initial: { year: 1024, month: 9, day: 17, hour: 18, minute: 30 },
    })
    // 世界 / 玩家是「text + 自身值 + 子节点」——根 initial 是整棵子树的扁平表
    expect(elementOf(card, '1')).toMatchObject({ type: 'text', name: '世界地理' })
    expect(elementOf(card, '4')).toMatchObject({ type: 'text', name: '玩家' })
    expect(elementOf(card, '1').initial['1.0']).toBe('')
    expect(elementOf(card, '4').initial['4.0']).toBe('无名者')
    // 子元素身上没有 initial：值住在所属根的 initial 里
    expect(elementOf(card, '1.1.1')).toMatchObject({
      type: 'enum',
      name: '天气氛围',
      values: ['舒适', '炎热', '阴森', '下雨', '寒冷', '浓雾'],
    })
    expect(elementOf(card, '4.1')).toMatchObject({ type: 'enum', name: '性别', values: ['男', '女'] })
    expect(elementOf(card, '4.2')).toMatchObject({ type: 'integer', name: '体力', min: 0, max: 100 })
    expect(elementOf(card, '4.2')).not.toHaveProperty('stepMin')
    expect(elementOf(card, '4.2')).not.toHaveProperty('stepMax')
    expect(elementOf(card, '4.3')).toMatchObject({ type: 'text', name: '装备' })
    expect(elementOf(card, '4.3.1')).toMatchObject({ type: 'text', name: '衣服' })
    expect(elementOf(card, '4.3.2')).toMatchObject({ type: 'text', name: '武器' })
    expect(elementOf(card, '4.3.3')).toMatchObject({ type: 'text', name: '配饰' })
    // 合法状态 / 心情是两个顶层数组
    expect(elementOf(card, '2')).toMatchObject({ type: 'array', name: '合法状态列表' })
    expect(elementOf(card, '2.1')).toMatchObject({ type: 'text', name: '状态名称' })
    expect(elementOf(card, '3')).toMatchObject({ type: 'array', name: '合法心情列表' })
    expect(elementOf(card, '3.1')).toMatchObject({ type: 'text', name: '心情名称' })
    // 背包是纯数组：item 只有 id + 物品 + 数量
    expect(elementOf(card, '4.4')).toMatchObject({ type: 'array', name: '背包' })
    expect(elementOf(card, '4.4')).not.toHaveProperty('initial')
    expect(elementOf(card, '4.4.1')).toMatchObject({ type: 'text', name: '物品' })
    expect(elementOf(card, '4.4.2')).toMatchObject({
      type: 'integer',
      name: '数量',
      min: 0,
      max: 999,
    })
    expect(elementOf(card, '4').initial['4.4']).toEqual([
      { id: 'id_4', '4.4.1': '银币', '4.4.2': 10 },
      { id: 'id_5', '4.4.1': '干面包', '4.4.2': 3 },
    ])
    // 三个引用：场景（嵌套源）/ 状态（顶层源）/ 心情（顶层源）
    expect(elementOf(card, '4.5')).toMatchObject({
      type: 'ref',
      name: '玩家当前场景',
      refSource: '1.1.2.2',
      refFields: ['1.1.2.2.0'],
    })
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
    // 字典出场：世界里的区域 / 地点 / 场景，和玩家外面的主要角色
    expect(elementOf(card, '1.1')).toMatchObject({ type: 'dictionary', name: '区域' })
    expect(elementOf(card, '5')).toMatchObject({ type: 'dictionary', name: '主要角色' })
  })

  it('1.1 是「区域」字典：键是区域名，体内是地点 / 场景两层字典', async () => {
    const card = sampleCard()
    expect(elementOf(card, '1.1.0'), '区域名的键元素').toMatchObject({ type: 'text', name: '区域名' })
    expect(elementOf(card, '1.1.2')).toMatchObject({ type: 'dictionary', name: '地点' })
    expect(elementOf(card, '1.1.2.0')).toMatchObject({ type: 'text', name: '地点名' })
    expect(elementOf(card, '1.1.2.1')).toMatchObject({ type: 'text', name: '描述' })
    expect(elementOf(card, '1.1.2.2')).toMatchObject({ type: 'dictionary', name: '场景' })
    expect(elementOf(card, '1.1.2.2.0')).toMatchObject({ type: 'text', name: '场景名' })
    expect(elementOf(card, '1.1.2.2.1')).toMatchObject({ type: 'text', name: '描述' })
    expect(elementOf(card, '1.1'), '字典容器自己不挂 initial（值在根 1 的表里）').not.toHaveProperty(
      'initial',
    )
    const regions = elementOf(card, '1').initial['1.1']
    expect(Array.isArray(regions), '区域的值是条目列表').toBe(true)
    expect(
      regions.map((entry) => entry['1.1.0']),
      '键是区域名',
    ).toEqual(['晨风镇', '北部森林', '谜之地牢'])
    expect(regions.map((entry) => entry.id)).toEqual(['id_1', 'id_2', 'id_3'])
    const town = regions[0]
    expect(town['1.1.2'].map((place) => place['1.1.2.0'])).toEqual([
      '醉猫旅店',
      '冒险者协会',
      '教堂',
      '辉夜家的豪宅',
    ])
    expect(town['1.1.2'][0]['1.1.2.2'].map((scene) => scene['1.1.2.2.0'])).toEqual([
      '旅店前台',
      '醉猫酒馆',
      '二楼客房',
    ])
    expect(town['1.1.2'][0]['1.1.2.2'].map((scene) => scene.id)).toEqual(['id_1', 'id_2', 'id_3'])
    // 字典只有一条值路径：初始值表里没有 1.1.0 / 1.1.2 这种平铺键
    expect(elementOf(card, '1').initial['1.1.0'], '字典键不进值表').toBeUndefined()
    expect(elementOf(card, '1').initial['1.1.2'], '模板字段不进值表').toBeUndefined()
  })

  it('主要角色是独立的根 5（不在 4 的子树里）；字典只有区域链与角色根', async () => {
    const card = sampleCard()
    const names = card.state.map((item) => item.name)
    expect(names).not.toEqual(expect.arrayContaining(['人物', '线索']))
    expect(elementOf(card, '5')).toMatchObject({ type: 'dictionary', name: '主要角色' })
    const roles = elementOf(card, '5').initial['5']
    expect(
      roles.map((entry) => entry['5.0']),
      '键是角色名',
    ).toEqual(['明石'])
    expect(roles[0]).toMatchObject({
      5.1: '女',
      5.2: 25,
      5.5: { scope: ['id_1', 'id_1'], id: 'id_1' },
      5.6: 'id_6',
      5.7: 'id_1',
      5.8: 50,
    })
    expect(
      card.state
        .filter((item) => item.type === 'dictionary')
        .map((item) => item.code)
        .sort(),
      '字典只有区域链与独立的角色根',
    ).toEqual(['1.1', '1.1.2', '1.1.2.2', '5'])
    // 也不许换个 code 偷偷留着：元素个数与那一棵树一致
    expect(card.state).toHaveLength(CODES.length)
  })

  it('链是 time / check / node-1 / output；判定节点读写字典，角色节点读写玩家与角色', async () => {
    const card = sampleCard()
    expect(card.chain.map((node) => node.id)).toEqual(['time', 'check', 'node-1', 'output'])
    expect(card.chain.find((node) => node.id === 'output').readsUpstream).toEqual(['check', 'time', 'node-1'])
    const check = card.chain.find((node) => node.id === 'check')
    for (const code of ['1', '1.1']) {
      expect(check.reads, `check.reads 要含 ${code}`).toContain(code)
      expect(check.writable, `check.writable 要含 ${code}`).toContain(code)
    }
    expect(check.reads, 'check 要读当前场景').toContain('4.5')
    const roles = card.chain.find((node) => node.id === 'node-1')
    for (const code of ['4.5', '5']) {
      expect(roles.reads, `node-1.reads 要含 ${code}`).toContain(code)
      expect(roles.writable, `node-1.writable 要含 ${code}`).toContain(code)
    }
  })
})

describe('晨风镇样例 · 初始值展开', () => {
  it('initialTreeOf 的键与关键值', async () => {
    const { initialTreeOf } = await loadState()
    const tree = initialTreeOf(sampleCard())
    expect(Object.keys(tree).sort(), '扁平值表的键 = 每条值路径（字典只占容器一条）').toEqual(
      [
        '0',
        '1.0',
        '1.1',
        '2',
        '3',
        '4.0',
        '4.1',
        '4.2',
        '4.3.0',
        '4.3.1',
        '4.3.2',
        '4.3.3',
        '4.4',
        '4.5',
        '4.6',
        '4.7',
        '5',
      ].sort(),
    )
    expect(tree['0']).toEqual({ year: 1024, month: 9, day: 17, hour: 18, minute: 30 })
    expect(tree['1.0']).toBe('')
    expect(tree['1.1'].map((entry) => entry['1.1.0'])).toEqual(['晨风镇', '北部森林', '谜之地牢'])
    expect(tree['1.1'][0]['1.1.2'][0]['1.1.2.0']).toBe('醉猫旅店')
    expect(tree['1.1'][0]['1.1.2'][0]['1.1.2.2'][0]['1.1.2.2.0']).toBe('旅店前台')
    expect(tree['2'].map((item) => item['2.1'])).toEqual(['精力充沛', '轻伤', '重伤', '中毒', '疲惫', '正常'])
    expect(tree['3'].map((item) => item['3.1'])).toEqual(['平静', '高兴', '恐惧', '悲伤', '愤怒', '专注'])
    expect(tree['4.0']).toBe('无名者')
    expect(tree['4.1']).toBe('男')
    expect(tree['4.2']).toBe(80)
    expect(tree['4.3.0']).toBe('')
    expect(tree['4.3.1']).toBe('轻便的皮衣')
    expect(tree['4.3.2']).toBe('短剑')
    expect(tree['4.3.3']).toBe('斗篷')
    expect(tree['4.4']).toEqual([
      { id: 'id_4', '4.4.1': '银币', '4.4.2': 10 },
      { id: 'id_5', '4.4.1': '干面包', '4.4.2': 3 },
    ])
    expect(tree['4.5'], '玩家当前场景是一个带 scope 的嵌套引用').toEqual({
      scope: ['id_1', 'id_1'],
      id: 'id_1',
    })
    expect(tree['4.6']).toBe('id_5')
    expect(tree['4.7']).toBe('id_1')
    expect(tree['5'].map((entry) => entry['5.0'])).toEqual(['明石'])
    expect(tree['5'][0]['5.5']).toEqual({ scope: ['id_1', 'id_1'], id: 'id_1' })
    expect(tree['5'][0]['5.6']).toBe('id_6')
    expect(tree['5'][0]['5.7']).toBe('id_1')
  })

  it('世界 / 玩家在初始值里是 1.0 / 4.0，没有 1 / 4 键', async () => {
    const { initialTreeOf } = await loadState()
    const tree = initialTreeOf(sampleCard())
    expect(tree['1.0']).toBe('')
    expect(tree['4.0']).toBe('无名者')
    expect('1' in tree).toBe(false)
    expect('4' in tree).toBe(false)
  })

  it('数组 / 字典的初始值是容器本身：没有 4.4.x / 1.1.x / 5.x 这种平铺键', async () => {
    const { initialTreeOf } = await loadState()
    const tree = initialTreeOf(sampleCard())
    expect(Object.keys(tree).filter((path) => path.startsWith('4.4.'))).toEqual([])
    expect(tree['4.4']).toHaveLength(2)
    expect(Object.keys(tree).filter((path) => path.startsWith('1.1.'))).toEqual([])
    expect(tree['1.1']).toHaveLength(3)
    expect(Object.keys(tree).filter((path) => path.startsWith('5.'))).toEqual([])
    expect(tree['5']).toHaveLength(1)
    expect(Object.keys(tree).filter((path) => path.startsWith('2.'))).toEqual([])
    expect(tree['2']).toHaveLength(6)
    expect(Object.keys(tree).filter((path) => path.startsWith('3.'))).toEqual([])
    expect(tree['3']).toHaveLength(6)
  })
})
