/**
 * 阶段 7.5 · 显示面板 · 取等筛选的求值与渲染模型 —— 第 2 关判据。
 *
 * 契约：`.team/leader/2026-12-01/面板-总契约.md`（下称「总契约」）§8.1（过滤只作用于 source 的条目）/
 * §8.2（两种右侧来源）/ §11.5（筛选判据 1–4/6）/ §3（四种形态：标量 / 扁平容器 / 嵌套容器 / 结构体）。
 *
 * 落点（判据按这个断言）：`renderPanelModel(card, panel, tree, options?)` —— 筛选住在面板上，
 * 所以渲染入口不变：`panel.filter` 有就求值，没有就是阶段 7 的行为。
 *
 * 两处「契约没写死、本判据层定下来」的口径：
 *   1. **筛选求值发生在「记录 / 条目」这一层**，与这块面板是怎么选中这个集合无关：
 *      `items: ['3']`（选根）和 `items: ['3.0', …]`（选字段、根被祖先键链带出）都必须只留下命中的条目。
 *      依据：§8.1「过滤只作用于 source 的条目」+ §9.2 的样例面板正是**选字段**的写法。
 *   2. **0 命中与「空集合」同一形态**：都产出恰好一个 `{ kind: 'empty' }` 节点 ⇒ 渲染层都显示「无」；
 *      与「没有有效根」的 `model.empty === true`（「未选择显示内容」）是**两回事**。
 */
import { describe, expect, it } from 'vitest'
import { loadModule } from './support/load.js'
import { panel } from './support/panels-fixtures.js'
import {
  ROLE_NAME,
  SCENE_FORGE,
  SCENE_GROVE,
  SCENE_NAME,
  SCENE_TAVERN_ROOM,
  filterCard,
  filterState,
  literalFilter,
  stateFilter,
} from './support/panel-filter-fixtures.js'

const loadPanels = () => loadModule('core/panels.ts', () => import('../src/core/panels.ts'))
const loadStatetree = () => loadModule('core/statetree.ts', () => import('../src/core/statetree.ts'))

/** 深拷贝：判「入参一个字都没改」与造互不干扰的树用 */
const clone = (value) => JSON.parse(JSON.stringify(value))

/** 卡片初始值树（可覆盖：`{ '2.7': … }` 这种顶层覆盖最常用） */
async function treeOf(card, over = {}) {
  const { initialTreeOf } = await loadStatetree()
  return { ...clone(initialTreeOf(card)), ...over }
}

/** 一块面板（默认选中角色字典根 `3`），`filter` 由用例给 */
function panelOf(items, filter, over = {}) {
  return panel('panel-1', { items, ...(filter === undefined ? {} : { filter }), ...over })
}

/** 渲染模型：默认用夹具卡的初始值树 */
async function modelOf(currentPanel, { card = filterCard(), tree } = {}) {
  const { renderPanelModel } = await loadPanels()
  const values = tree ?? (await treeOf(card))
  return renderPanelModel(card, currentPanel, values)
}

/** 递归展开所有节点（`records` 里的字段不是 PanelNode，只走 children） */
function allNodes(nodes) {
  const out = []
  for (const node of nodes) {
    out.push(node)
    if (node.kind === 'record' || node.kind === 'group') out.push(...allNodes(node.children))
  }
  return out
}

/** 字典条目在模型里的名字（嵌套容器是 `record.key`，祖先键链分组是 `group.keyValue`） */
function entryNames(model) {
  return allNodes(model.nodes)
    .filter((node) => node.kind === 'record' || node.kind === 'group')
    .map((node) => node.key ?? node.keyValue)
}

/** 一个 code 的节点（找不到就红，失败信息点名 code） */
function nodeOf(model, code) {
  const found = allNodes(model.nodes).find((node) => node.code === code)
  expect(found, `模型里必须有 code=${code} 的节点`).toBeTruthy()
  return found
}

describe('状态值筛选：按目标身份比（总契约 §8.2-1 / §11.5-1）', () => {
  it('角色 3.4 场景 == 玩家 2.7 场景 ⇒ 只留命中的条目（选根：record 节点）', async () => {
    const model = await modelOf(panelOf(['3'], stateFilter('3', '3.4', '2.7')))
    expect(entryNames(model), '只有同场景的萨伦').toEqual([ROLE_NAME.female])
    expect(JSON.stringify(model), '不同场景的酒保不许出现在模型里').not.toContain(ROLE_NAME.male)
    expect(nodeOf(model, '3').kind, '3 是嵌套容器（孩子里有数组）').toBe('record')
  })

  it('同一块筛选，选字段（根被祖先键链带出）时也必须只留命中的条目（group 节点）', async () => {
    const model = await modelOf(panelOf(['3.0', '3.1', '3.4'], stateFilter('3', '3.4', '2.7')))
    expect(
      model.nodes.map((node) => node.kind),
      '选字段 ⇒ 每条记录一个祖先键分组',
    ).toEqual(['group'])
    expect(entryNames(model)).toEqual([ROLE_NAME.female])
    expect(JSON.stringify(model), '酒保那一条整块都不渲染').not.toContain(ROLE_NAME.male)
  })

  it('不同场景 ⇒ 不命中；换成玩家在另一个场景时结果翻面（证明判的是值不是名字）', async () => {
    const card = filterCard()
    const away = await treeOf(card, { 2.7: { ...SCENE_FORGE } })
    const model = await modelOf(panelOf(['3'], stateFilter('3', '3.4', '2.7')), { card, tree: away })
    expect(entryNames(model), '玩家在铁匠铺 ⇒ 只剩酒保').toEqual([ROLE_NAME.male])
  })

  it('投影文字相同、目标 id 不同 ⇒ 不命中（按身份，不按文字）', async () => {
    const card = filterCard()
    const tree = await treeOf(card)
    // 把「萨伦铁匠铺 / 铺面」改名改描述，做得和「醉猫旅店 / 旅店大堂」逐字相同
    const tavernScene = tree['1.1'][0]['1.1.1'][0]['1.1.1.2'][0]
    const forgeScene = tree['1.1'][0]['1.1.1'][1]['1.1.1.2'][0]
    forgeScene['1.1.1.2.0'] = tavernScene['1.1.1.2.0']
    forgeScene['1.1.1.2.1'] = tavernScene['1.1.1.2.1']
    expect(
      [forgeScene['1.1.1.2.0'], forgeScene['1.1.1.2.1']],
      '这一条的前提：两个场景的投影文字逐字相同',
    ).toEqual([tavernScene['1.1.1.2.0'], tavernScene['1.1.1.2.1']])

    // 玩家与萨伦都在旅店大堂；酒保在铁匠铺的那个「同名同描述」场景（id 相同、scope 不同）
    tree['2.7'] = { scope: ['id_1', 'id_1'], id: 'id_1' }
    tree['3'][0]['3.4'] = { scope: ['id_1', 'id_1'], id: 'id_1' }
    tree['3'][1]['3.4'] = { scope: ['id_1', 'id_2'], id: 'id_1' }
    const model = await modelOf(panelOf(['3'], stateFilter('3', '3.4', '2.7')), { card, tree })
    expect(entryNames(model), '投影文字一样、目标身份不同 ⇒ 不命中').toEqual([ROLE_NAME.female])
  })

  it('投影文字不同、目标身份相同 ⇒ 命中（3.6 只投影场景名）', async () => {
    const card = filterCard()
    const model = await modelOf(panelOf(['3'], stateFilter('3', '3.6', '2.7')), { card })
    expect(entryNames(model), '同一个场景 ⇒ 命中，哪怕投影出来的字不一样').toEqual([ROLE_NAME.female])
    const record = nodeOf(model, '3')
    const sceneName = record.children.find((node) => node.code === '3.6')
    const sceneFull = record.children.find((node) => node.code === '3.4')
    expect(sceneName.value, '3.6 投影里有场景名（祖先键链 + 它自己那一个字段）').toContain(
      SCENE_NAME.tavernRoom,
    )
    expect(sceneName.value, '3.6 不投影描述').not.toContain('走廊尽头')
    expect(sceneFull.value, '3.4 投影场景名 + 描述（同一个目标、文字不同）').toContain('走廊尽头')
    expect(sceneName.value, '两边投影文字确实不同').not.toBe(sceneFull.value)
  })
})

describe('字面量筛选（总契约 §8.2-2 / §11.5-2）', () => {
  it("3.1 性别 == '女' ⇒ 只显示女性角色", async () => {
    const model = await modelOf(panelOf(['3'], literalFilter('3', '3.1', '女')))
    expect(entryNames(model)).toEqual([ROLE_NAME.female])
    const record = nodeOf(model, '3')
    const gender = record.children.find((node) => node.code === '3.1')
    expect(gender.value, 'enum 比的是存储值').toBe('女')
  })

  it('enum 按原始值比：筛选值必须是该元素声明的取值之一，命中项的存储值就是它', async () => {
    const card = filterCard()
    const values = card.state.find((element) => element.code === '3.1').values
    expect(values, 'enum 有白名单（夹具前提）').toEqual(['男', '女'])
    for (const value of values) {
      const model = await modelOf(panelOf(['3'], literalFilter('3', '3.1', value)), { card })
      const record = nodeOf(model, '3')
      expect(record.children.find((node) => node.code === '3.1').value).toBe(value)
      expect(entryNames(model), `值 ${value} 只命中一条`).toHaveLength(1)
    }
  })

  it('integer 按数字比：3.2 == 26 只命中萨伦，== 40 只命中酒保', async () => {
    const young = await modelOf(panelOf(['3'], literalFilter('3', '3.2', 26)))
    expect(entryNames(young)).toEqual([ROLE_NAME.female])
    const old = await modelOf(panelOf(['3'], literalFilter('3', '3.2', 40)))
    expect(entryNames(old)).toEqual([ROLE_NAME.male])
  })

  it('text 按字符串比：3.0 == 酒保 只命中酒保', async () => {
    const model = await modelOf(panelOf(['3'], literalFilter('3', '3.0', ROLE_NAME.male)))
    expect(entryNames(model)).toEqual([ROLE_NAME.male])
  })

  it('扁平字典按键叶子筛：4.0 == 微醺 ⇒ 恰好一条记录', async () => {
    const model = await modelOf(panelOf(['4'], literalFilter('4', '4.0', '微醺')))
    const flat = nodeOf(model, '4')
    expect(flat.kind, '扁平容器').toBe('columns')
    expect(flat.records).toHaveLength(1)
    expect(flat.records[0].key).toBe('微醺')
    expect(flat.records[0].fields.map((field) => field.value)).toEqual(['脚步有点飘'])
  })
})

describe('筛选只动自己的根（总契约 §8.1 / §11.5-3）', () => {
  it('同一块面板里的别的标量根照旧渲染、不受筛选影响', async () => {
    const model = await modelOf(panelOf(['1.2', '3'], stateFilter('3', '3.4', '2.7')))
    expect(nodeOf(model, '1.2'), '天气照旧').toEqual({
      kind: 'field',
      code: '1.2',
      name: '天气',
      value: '雨',
    })
    expect(entryNames(model)).toEqual([ROLE_NAME.female])
  })

  it('同一块面板里的另一个集合根整份保留（4 的三条都在）', async () => {
    const model = await modelOf(panelOf(['3', '4'], stateFilter('3', '3.4', '2.7')))
    expect(nodeOf(model, '4').records, '状态表不受角色筛选影响').toHaveLength(3)
    expect(entryNames(model).filter((name) => name === ROLE_NAME.female)).toHaveLength(1)
  })

  it('有筛选时四种形态都还落位：标量 / 扁平容器 / 嵌套容器 / 结构体（扁+嵌各一份）', async () => {
    const model = await modelOf(panelOf(['1.2', '2.4', '1.1', '2', '5', '3'], stateFilter('3', '3.4', '2.7')))

    expect(nodeOf(model, '1.2').kind, '标量 ⇒ 一行').toBe('field')

    const flat = nodeOf(model, '2.4')
    expect(flat.kind, '扁平容器 ⇒ columns').toBe('columns')
    expect(flat.records, '背包三条都在').toHaveLength(3)

    const nested = nodeOf(model, '1.1')
    expect(nested.kind, '嵌套容器 ⇒ 每条记录一块').toBe('record')
    expect(
      model.nodes.filter((node) => node.code === '1.1'),
      '两个区域两块',
    ).toHaveLength(2)

    const structure = nodeOf(model, '2')
    expect(structure.kind, '有孩子的结构体 ⇒ 一条记录的容器').toBe('record')
    expect(
      model.nodes.filter((node) => node.code === '2'),
      '结构体恰好一条记录',
    ).toHaveLength(1)

    const flatStructure = nodeOf(model, '5')
    expect(flatStructure.kind, '孩子全是标量 ⇒ 扁平形态（一条记录一列）').toBe('columns')
    expect(flatStructure.records, '结构体 = 只有一条记录的容器').toHaveLength(1)
    expect(flatStructure.records[0].own, '自身值在 5.0').toBe('北门')
    expect(flatStructure.records[0].ownName, '父元素名也从元素来（5 据点）').toBe('据点')
    expect(
      flatStructure.records[0].fields.map((field) => field.value),
      '两个孩子都在',
    ).toEqual(['守军', '3'])

    expect(
      entryNames(model).filter((name) => name === ROLE_NAME.female),
      '命中的角色还在',
    ).toHaveLength(1)
    expect(entryNames(model), '不同场景的酒保一条都不许剩').not.toContain(ROLE_NAME.male)
  })
})
describe('缺失 / 悬空 / 空值 / 0 命中（总契约 §3.1 / §8.6 / §11.5-4）', () => {
  it('玩家场景缺失 ⇒ 一条都不命中，不抛；0 命中 = 恰好一个 empty 节点（显示「无」）', async () => {
    const card = filterCard()
    const tree = await treeOf(card)
    delete tree['2.7']
    const model = await modelOf(panelOf(['3'], stateFilter('3', '3.4', '2.7')), { card, tree })
    expect(model.nodes).toEqual([{ kind: 'empty', code: '3', name: '主要角色' }])
    expect(model.empty, '「无」不是「未选择显示内容」').toBe(false)
  })

  it('玩家场景悬空（指到不存在的场景）⇒ 不命中、不抛', async () => {
    const card = filterCard()
    const tree = await treeOf(card, { 2.7: { scope: ['id_1', 'id_9'], id: 'id_1' } })
    const model = await modelOf(panelOf(['3'], stateFilter('3', '3.4', '2.7')), { card, tree })
    expect(model.nodes).toEqual([{ kind: 'empty', code: '3', name: '主要角色' }])
  })

  it('玩家场景是 null ⇒ 不命中、不抛', async () => {
    const card = filterCard()
    const tree = await treeOf(card, { 2.7: null })
    const model = await modelOf(panelOf(['3'], stateFilter('3', '3.4', '2.7')), { card, tree })
    expect(model.nodes).toEqual([{ kind: 'empty', code: '3', name: '主要角色' }])
  })

  it('0 命中的形态与「空集合」逐字相同（同一条「无」的入口）', async () => {
    const card = filterCard()
    const emptyTree = await treeOf(card, { 3: [] })
    const zeroHitTree = await treeOf(card, { 2.7: { ...SCENE_GROVE } })
    const filter = stateFilter('3', '3.4', '2.7')
    const zeroHit = await modelOf(panelOf(['3'], filter), { card, tree: zeroHitTree })
    const empty = await modelOf(panelOf(['3'], undefined), { card, tree: emptyTree })
    expect(zeroHit.nodes).toEqual(empty.nodes)
    expect(zeroHit.nodes).toEqual([{ kind: 'empty', code: '3', name: '主要角色' }])
  })

  it('某条记录的筛选字段缺失 ⇒ 只有它不命中，别的照常命中（不崩、不整块清空）', async () => {
    const card = filterCard()
    const tree = await treeOf(card)
    delete tree['3'][1]['3.4']
    const model = await modelOf(panelOf(['3'], stateFilter('3', '3.4', '2.7')), { card, tree })
    expect(entryNames(model), '酒保缺 3.4 ⇒ 不命中；萨伦仍在').toEqual([ROLE_NAME.female])
  })

  it('某条记录的筛选字段是坏形状（字符串代替引用对象）⇒ 只有它不命中', async () => {
    const card = filterCard()
    const tree = await treeOf(card)
    tree['3'][1]['3.4'] = '二楼客房'
    const model = await modelOf(panelOf(['3'], stateFilter('3', '3.4', '2.7')), { card, tree })
    expect(entryNames(model)).toEqual([ROLE_NAME.female])
  })

  it('命中记录里别的字段缺值 ⇒ 那格仍是「—」', async () => {
    const card = filterCard()
    const tree = await treeOf(card)
    tree['3'][0]['3.2'] = null
    const model = await modelOf(panelOf(['3'], stateFilter('3', '3.4', '2.7')), { card, tree })
    const record = nodeOf(model, '3')
    const age = record.children.find((node) => node.code === '3.2')
    expect(age.value, '缺值占位').toBe('—')
  })

  it('一块有效根都没有 ⇒ empty: true（「未选择显示内容」），与 0 命中的「无」不是一回事', async () => {
    // 草稿里残留一块筛选、但 items 已经空了：渲染器不抛，按「没选内容」出空态
    const model = await modelOf(panelOf([], stateFilter('3', '3.4', '2.7')))
    expect(model.empty, '没有有效根 ⇒ 「未选择显示内容」').toBe(true)
    expect(model.nodes, '一个节点都不产出').toEqual([])
  })
})

describe('没有 filter 时就是阶段 7 的渲染（回归护栏）', () => {
  it('同一块面板：没有 filter ⇒ 两条都在；加上 filter ⇒ 只剩一条（证明砍掉条目的是筛选本身）', async () => {
    const plain = await modelOf(panelOf(['3'], undefined))
    const filtered = await modelOf(panelOf(['3'], stateFilter('3', '3.4', '2.7')))
    expect(entryNames(plain)).toEqual([ROLE_NAME.female, ROLE_NAME.male])
    expect(entryNames(filtered)).toEqual([ROLE_NAME.female])
    expect(plain.empty).toBe(false)
    expect(plain.showNames, '别的一格都不动').toBe(filtered.showNames)
  })

  it('选字段的写法：没有 filter ⇒ 两个分组都在', async () => {
    const plain = await modelOf(panelOf(['3.0', '3.1'], undefined))
    expect(entryNames(plain)).toEqual([ROLE_NAME.female, ROLE_NAME.male])
  })
})

describe('渲染模型是纯的（总契约 §8.1「不写状态、不进存档、不改 items」）', () => {
  it('入参卡 / 面板（含 filter）/ 值树一个字都不改；items 原样', async () => {
    const card = filterCard()
    const tree = await treeOf(card)
    const current = panelOf(['3'], stateFilter('3', '3.4', '2.7'))
    const before = clone({ card, tree, current })
    await modelOf(current, { card, tree })
    expect({ card, tree, current }, '渲染模型不许改入参').toEqual(before)
    expect(current.items, '筛选不改 items').toEqual(['3'])
  })

  it('模型里不出现运行时的裸 item id（引用给投影文字）', async () => {
    const model = await modelOf(panelOf(['3'], stateFilter('3', '3.4', '2.7')))
    expect(JSON.stringify(model), '不出现 id_1 这类运行时 id').not.toMatch(/\bid_\d+\b/)
  })
})

describe('夹具前提自检（红的时候先分清是夹具坏了还是实现没做）', () => {
  it('萨伦在玩家的场景、酒保在另一个场景', async () => {
    const card = filterCard()
    const tree = await treeOf(card)
    const [female, male] = tree['3']
    expect(female['3.4']).toEqual(SCENE_TAVERN_ROOM)
    expect(male['3.4']).toEqual(SCENE_FORGE)
    expect(tree['2.7']).toEqual(SCENE_TAVERN_ROOM)
    expect(SCENE_TAVERN_ROOM).not.toEqual(SCENE_FORGE)
    expect(filterState().find((element) => element.code === '3.4').refSource).toBe(
      filterState().find((element) => element.code === '2.7').refSource,
    )
  })
})
