/**
 * 显示面板 · 块行换序（`DisplayPanel.blockOrder`）—— 第 2 关判据。
 *
 * 契约：`.team/test/2026-12-04/panel-block-order.md`（本票技术契约）§1 数据 / §2 块键 / §3 渲染 /
 * §4 校验 / §5 复制与重挂。
 *
 * API（落点 `v2/src/core/panel-order.ts` + `v2/src/core/panels.ts`）：
 *
 * ```ts
 * interface DisplayPanel { id; name; showNames; items; filter?; blockOrder?: string[] }
 *
 * // core/panel-order.ts
 * blockPathOf(container, record, parentKey): { orderKey, parentKey }
 * structPathOf(element, parentKey): { orderKey, parentKey }
 * isBlockOrder(value): boolean                  // 非空字符串数组
 * orderBlockNodes(nodes, blockOrder): PanelNode[]
 * orderPanelNodes(nodes, blockOrder?): PanelNode[]   // 逐层
 * blockOrderOf(nodes): string[]                 // 深度优先的全部块键（自然顺序）
 * moveBlockKey(order, source, target, placement): string[]
 * reorderedBlockOrder(current, nodes, source, target, placement): string[] | undefined
 *
 * // core/panels.ts
 * renderPanelModel(card, panel, tree, options?)      // 收尾按 panel.blockOrder 逐层重排
 * panelIssues(card): CardIssue[]                     // blockOrder 形状校验
 * ```
 *
 * 两层持久化（2026-12-04 决定）：卡上的 `DisplayPanel.blockOrder` 是**作者默认顺序**；
 * 存档上的 `Save.panelOrder`（`{ [面板 id]: 块键[] }`）是**玩家这一局**拖出来的顺序。
 * 生效顺序 = `save.panelOrder?.[面板 id] ?? panel.blockOrder`（游戏页与存档编辑器都用这一把尺）；
 * 两样都没有 ⇒ 自然顺序。`validateSave` 判存档那一层的形状（缺省合法；出现就必须是
 * 「非空字符串数组」的对象），**不判面板 id 在不在现卡上**（卡改过的旧存档不算坏）。
 *
 * **块行**只有 `record` 与 `group`；`field` / `columns` / `stacked` / `empty` 都不是，也不带块键。
 *
 * 块键规则（判据按它写期望；实现照此产出）：
 *   · `<code>:<身份>`：字典记录的身份 = 键值；数组记录的身份 = 隐藏 id 的编号（`id_7` ⇒ `7`）；
 *   · 单记录容器（结构体）：`<code>:`（没有别的身份，容器 code 就是它）；
 *   · 多层：父块键在前，`/` 连接；身份段做 URI 编码（键值里有 `/`、`#` 也不会撞分隔符）；
 *   · 顶层块行的 `parentKey` = 空串；嵌套块行 = 父块的 `orderKey`。
 *
 * 排序规则（每个兄弟列表各自排）：
 *   · 只有块行参与换序；非块行（标量 / 扁平容器 / 空占位）**留在自己的位置**上不动；
 *   · 块行的新位置 = 它们原来的槽位按 `blockOrder` 里的下标升序填回；
 *   · `blockOrder` 里没有的块键排在已列出的之后，彼此保持自然顺序（稳定）；
 *   · 认不出的键（记录没了 / 手改过）忽略，不抛错、不迁移；
 *   · `blockOrder` 缺省或 `[]` ⇒ 与加这一格之前逐字相同（旧卡兼容）。
 *
 * 复制 / 重挂（`panelTablesOf` / `remapPanels`）：`blockOrder` **原样保留**（不解析、不改写）。
 */
import { describe, expect, it } from 'vitest'
import { makeSave } from './support/fixtures.js'
import { loadModule } from './support/load.js'
import { panel, panelCard } from './support/panels-fixtures.js'

const loadOrder = () => loadModule('core/panel-order.ts', () => import('../src/core/panel-order.ts'))
const loadPanels = () => loadModule('core/panels.ts', () => import('../src/core/panels.ts'))
const loadSchema = () => loadModule('core/schema.ts', () => import('../src/core/schema.ts'))
const loadStatetree = () => loadModule('core/statetree.ts', () => import('../src/core/statetree.ts'))

const CJK = /[\u4e00-\u9fff]/

/** 深拷贝：判「入参一个字都没改」用 */
const clone = (value) => JSON.parse(JSON.stringify(value))

/** 抓一个同步调用抛出的错误（没抛就是 `null`） */
function errorOf(run) {
  try {
    run()
    return null
  } catch (cause) {
    return cause
  }
}

/** 块键：`<code>:<URI 编码的身份>`；多层用 `/` 连（判据独立算，不调产品函数） */
const blockKey = (code, identity) => `${code}:${encodeURIComponent(identity)}`
const nestedKey = (...segments) => segments.join('/')

/** 卡片初始值树（渲染判据的输入） */
async function treeOf(card) {
  const { initialTreeOf } = await loadStatetree()
  return initialTreeOf(card)
}

/** 渲染一块面板：默认用卡片的初始值树、宽态 */
async function modelOf(currentPanel, card = panelCard()) {
  const { renderPanelModel } = await loadPanels()
  return renderPanelModel(card, currentPanel, await treeOf(card))
}

/** 一块带 `blockOrder` 的面板（items 默认 `1.1`：两个区域记录，各自带地点记录） */
function orderedPanel(blockOrder, items = ['1.1']) {
  return panel('panel-1', { name: '世界', items, ...(blockOrder === undefined ? {} : { blockOrder }) })
}

/** 兄弟列表里的块键（按当前顺序） */
function orderKeysOf(nodes) {
  return nodes.map((node) => node.orderKey)
}

/** 兄弟列表里的键值（记录 / 分组都用 key-value 文本；判据不依赖节点 kind 以外的形状） */
function keysOf(nodes) {
  return nodes.map((node) => node.key ?? node.keyValue)
}

/** 一组面板表（左表一块，`items` 可覆盖） */
function tablesWith(panelOver = {}) {
  return { left: [panel('panel-1', { name: '世界', items: ['1.1'], ...panelOver })], right: [] }
}

describe('块键（契约 §2）', () => {
  it('blockPathOf：字典取键值、数组取 id 编号；嵌套拼父键；身份做 URI 编码', async () => {
    const { blockPathOf } = await loadOrder()
    const dictionary = { code: '1.1', type: 'dictionary' }
    const array = { code: '2.4', type: 'array' }

    expect(blockPathOf(dictionary, { '1.1.0': '晨风镇' }, ''), '顶层字典记录').toEqual({
      orderKey: '1.1:%E6%99%A8%E9%A3%8E%E9%95%87',
      parentKey: '',
    })
    expect(blockPathOf(dictionary, { '1.1.0': 'a/b#c' }, '').orderKey, '键值里的分隔符被编码掉').toBe(
      '1.1:a%2Fb%23c',
    )
    expect(blockPathOf(array, { id: 'id_7' }, 'p').orderKey, '数组记录取 id 编号（运行时 id 不进模型）').toBe(
      'p/2.4:7',
    )
    expect(blockPathOf(array, { id: 'id_7' }, 'p').parentKey, '嵌套的 parentKey = 父块键').toBe('p')
  })

  it('structPathOf：单记录容器只有一条记录，块键 = `<code>:`', async () => {
    const { structPathOf } = await loadOrder()
    expect(structPathOf({ code: '1', type: 'text' }, '')).toEqual({ orderKey: '1:', parentKey: '' })
    expect(structPathOf({ code: '3', type: 'text' }, 'p')).toEqual({ orderKey: 'p/3:', parentKey: 'p' })
  })

  it('isBlockOrder：非空字符串数组；空串 / 非字符串 / 非数组都不合法（缺省不算它管）', async () => {
    const { isBlockOrder } = await loadOrder()
    expect(isBlockOrder([]), '空数组合法（= 自然顺序）').toBe(true)
    expect(isBlockOrder(['1.1:x', '2.4:7']), '非空字符串数组合法').toBe(true)
    expect(isBlockOrder(['']), '空串不是块键').toBe(false)
    expect(isBlockOrder(['1.1:x', 1]), '非字符串不合法').toBe(false)
    expect(isBlockOrder([null]), 'null 不合法').toBe(false)
    expect(isBlockOrder('1.1:x'), '字符串不是数组').toBe(false)
    expect(isBlockOrder({ 0: 'x' }), '对象不是数组').toBe(false)
    expect(isBlockOrder(undefined), 'undefined 不归它管（缺省由 schema 放行）').toBe(false)
  })

  it('blockOrderOf：深度优先的全部块键（自然顺序）；标量 / 扁平容器不出现', async () => {
    const { blockOrderOf } = await loadOrder()
    const model = await modelOf(orderedPanel(undefined, ['1.1', '2.4']))
    const town = blockKey('1.1', '晨风镇')
    const suburb = blockKey('1.1', '镇郊')

    expect(blockOrderOf(model.nodes), '先父后子、深度优先').toEqual([
      town,
      nestedKey(town, blockKey('1.1.1', '萨伦铁匠铺')),
      nestedKey(town, blockKey('1.1.1', '醉猫旅店')),
      suburb,
      nestedKey(suburb, blockKey('1.1.1', '雾林')),
    ])
    expect(blockOrderOf([]), '空模型 ⇒ 空数组').toEqual([])
  })

  it('reorderedBlockOrder：生效顺序打底 + 补模型里新出现的键；没挪动 ⇒ undefined；入参不改', async () => {
    const { blockOrderOf, reorderedBlockOrder } = await loadOrder()
    const model = await modelOf(orderedPanel(undefined))
    const natural = blockOrderOf(model.nodes)
    const town = blockKey('1.1', '晨风镇')
    const suburb = blockKey('1.1', '镇郊')
    const salun = nestedKey(town, blockKey('1.1.1', '萨伦铁匠铺'))
    const zuimao = nestedKey(town, blockKey('1.1.1', '醉猫旅店'))
    const wulin = nestedKey(suburb, blockKey('1.1.1', '雾林'))

    expect(natural, '自然顺序（深度优先）').toEqual([town, salun, zuimao, suburb, wulin])
    expect(
      reorderedBlockOrder(undefined, model.nodes, suburb, town, 'before'),
      '没有现成顺序 ⇒ 用模型自然顺序当种子',
    ).toEqual([suburb, town, salun, zuimao, wulin])
    expect(
      reorderedBlockOrder([suburb, town], model.nodes, town, suburb, 'before'),
      '部分顺序打底：模型里出现、表里没有的键按自然顺序补在后面',
    ).toEqual([town, suburb, salun, zuimao, wulin])
    expect(reorderedBlockOrder(natural, model.nodes, zuimao, salun, 'before'), '嵌套换序').toEqual([
      town,
      zuimao,
      salun,
      suburb,
      wulin,
    ])
    expect(reorderedBlockOrder(natural, model.nodes, salun, salun, 'before'), '自己拖自己').toBeUndefined()
    expect(
      reorderedBlockOrder(natural, model.nodes, 'missing', salun, 'before'),
      '源不在表里',
    ).toBeUndefined()
    expect(
      reorderedBlockOrder(natural, model.nodes, salun, 'missing', 'after'),
      '目标不在表里',
    ).toBeUndefined()
    expect(natural, '入参数组一个字不动').toEqual([town, salun, zuimao, suburb, wulin])
  })

  it('moveBlockKey：只挪一个键；前 / 后 / 自己 / 找不到都不改入参', async () => {
    const { moveBlockKey } = await loadOrder()
    const order = ['a', 'b', 'c']

    expect(moveBlockKey(order, 'c', 'a', 'before'), 'c 挪到 a 前').toEqual(['c', 'a', 'b'])
    expect(moveBlockKey(order, 'a', 'c', 'after'), 'a 挪到 c 后').toEqual(['b', 'c', 'a'])
    expect(moveBlockKey(order, 'b', 'b', 'before'), '自己拖自己 ⇒ 不变').toEqual(order)
    expect(moveBlockKey(order, 'x', 'a', 'before'), '源不在表里 ⇒ 不变').toEqual(order)
    expect(moveBlockKey(order, 'a', 'x', 'after'), '目标不在表里 ⇒ 不变').toEqual(order)
    expect(order, '入参数组一个字不动').toEqual(['a', 'b', 'c'])
  })
})

describe('blockOrder 形状校验（契约 §4）', () => {
  it('缺省 / 空数组 / 字符串数组（含 stale 键）都合法；认不出的键不是校验错', async () => {
    const { validateCard } = await loadSchema()
    const { cardIssues } = await loadStatetree()

    for (const blockOrder of [undefined, [], ['1.1:%E6%99%A8%E9%A3%8E%E9%95%87', '已经不存在了']]) {
      const card = panelCard({ panels: tablesWith(blockOrder === undefined ? {} : { blockOrder }) })
      expect(() => validateCard(card), `合法 blockOrder：${JSON.stringify(blockOrder)}`).not.toThrow()
      expect(
        cardIssues(card).filter((issue) => issue.path === 'card.panels'),
        '没有面板问题',
      ).toEqual([])
    }
  })

  /** 每一格都是坏形状；`validateCard` 与 `cardIssues` 都必须报 E_VALIDATION */
  const badShapes = [
    ['blockOrder 是字符串', '1.1:x'],
    ['blockOrder 是对象', { 0: '1.1:x' }],
    ['blockOrder 里有空串', ['']],
    ['blockOrder 里有数字', [1]],
    ['blockOrder 里有 null', [null]],
    ['blockOrder 里有对象', [{ key: '1.1:x' }]],
  ]

  for (const [note, blockOrder] of badShapes) {
    it(`坏 blockOrder 形状 ⇒ E_VALIDATION：${note}`, async () => {
      const { validateCard } = await loadSchema()
      const { cardIssues } = await loadStatetree()
      const card = panelCard({ panels: tablesWith({ blockOrder }) })

      const error = errorOf(() => validateCard(card))
      expect(error, `${note}：validateCard 必须抛错`).not.toBeNull()
      expect(error.code, `${note}：错误码`).toBe('E_VALIDATION')
      expect(error.message, `${note}：错误消息必须是中文`).toMatch(CJK)

      const issue = cardIssues(card).find((item) => item.errorCode === 'E_VALIDATION')
      expect(issue, `${note}：cardIssues 必须报 E_VALIDATION`).toBeTruthy()
      expect(issue.message, `${note}：问题消息必须是中文`).toMatch(CJK)
    })
  }
})

describe('存档 panelOrder（契约 §4.2）', () => {
  const card = () => panelCard()
  const save = () => makeSave(card())

  it('缺省 / 空对象 / 合法块键数组都合法；面板 id 不在现卡上也不判坏（卡改过的旧存档）', async () => {
    const { validateSave } = await loadSchema()
    const valid = [
      undefined,
      {},
      { 'panel-1': [blockKey('1.1', '镇郊'), blockKey('1.1', '晨风镇')] },
      { 'panel-9': ['1.1:已经不存在了'] },
    ]
    for (const panelOrder of valid) {
      expect(
        () => validateSave({ ...save(), panelOrder }, card()),
        `合法 panelOrder：${JSON.stringify(panelOrder)}`,
      ).not.toThrow()
    }
  })

  /** 每一格都是坏形状；必须是 E_VALIDATION + 中文 */
  const badShapes = [
    ['panelOrder 是数组', []],
    ['panelOrder 是 null', null],
    ['panelOrder 是字符串', 'panel-1'],
    ['面板 id 是空串', { '': ['1.1:x'] }],
    ['某一格不是数组', { 'panel-1': '1.1:x' }],
    ['某一格里有空串', { 'panel-1': [''] }],
    ['某一格里有数字', { 'panel-1': [1] }],
    ['某一格里有 null', { 'panel-1': [null] }],
  ]

  for (const [note, panelOrder] of badShapes) {
    it(`坏 panelOrder 形状 ⇒ E_VALIDATION：${note}`, async () => {
      const { validateSave } = await loadSchema()
      const error = errorOf(() => validateSave({ ...save(), panelOrder }, card()))
      expect(error, `${note}：validateSave 必须抛错`).not.toBeNull()
      expect(error.code, `${note}：错误码`).toBe('E_VALIDATION')
      expect(error.message, `${note}：错误消息必须是中文`).toMatch(CJK)
    })
  }
})

describe('renderPanelModel：自然顺序与块键（契约 §3.1）', () => {
  it('没有 blockOrder ⇒ 自然顺序逐字不变；记录 / 分组行带块键，标量 / 扁平 / 空不带', async () => {
    const current = orderedPanel(undefined)
    const before = clone(current)
    const model = await modelOf(current)

    expect(
      model.nodes.map((node) => node.kind),
      '顶层两块区域记录',
    ).toEqual(['record', 'record'])
    expect(keysOf(model.nodes), '字典按键值升序').toEqual(['晨风镇', '镇郊'])
    expect(orderKeysOf(model.nodes), '顶层块键').toEqual([blockKey('1.1', '晨风镇'), blockKey('1.1', '镇郊')])
    expect(
      model.nodes.map((node) => node.parentKey),
      '顶层块行的 parentKey 是空串',
    ).toEqual(['', ''])

    const town = model.nodes[0]
    expect(
      town.children.map((node) => node.kind),
      '区域里两个地点记录',
    ).toEqual(['record', 'record'])
    expect(keysOf(town.children), '地点按键值升序').toEqual(['萨伦铁匠铺', '醉猫旅店'])
    expect(orderKeysOf(town.children), '嵌套块键 = 父块键 / 本层块键').toEqual([
      nestedKey(blockKey('1.1', '晨风镇'), blockKey('1.1.1', '萨伦铁匠铺')),
      nestedKey(blockKey('1.1', '晨风镇'), blockKey('1.1.1', '醉猫旅店')),
    ])
    expect(
      town.children.map((node) => node.parentKey),
      '嵌套块行的 parentKey = 父块键',
    ).toEqual([blockKey('1.1', '晨风镇'), blockKey('1.1', '晨风镇')])

    const fields = town.children[0].children
    const field = fields.find((node) => node.kind === 'field')
    expect(field, '地点里的描述是标量行').toBeTruthy()
    expect('orderKey' in field, '标量行不是块行：没有块键').toBe(false)
    const scenes = fields.find((node) => node.kind === 'columns' || node.kind === 'stacked')
    expect(scenes, '场景是扁平容器').toBeTruthy()
    expect('orderKey' in scenes, '扁平容器不是块行：没有块键').toBe(false)

    expect(current, '渲染不许改面板（blockOrder 缺省也不许补上）').toEqual(before)
  })

  it('单实例结构体记录也是块行：块键 = `<code>:`', async () => {
    const model = await modelOf(orderedPanel(undefined, ['1']))
    expect(model.nodes, '世界根是一块结构体记录').toHaveLength(1)
    expect(model.nodes[0].kind).toBe('record')
    expect(model.nodes[0].orderKey, '单实例记录没有键值，块键是容器 code + 空身份').toBe('1:')
    expect(model.nodes[0].parentKey).toBe('')
  })
})

describe('renderPanelModel：blockOrder 换序（契约 §3.2–§3.5）', () => {
  it('blockOrder 反转顶层兄弟：只动顶层，嵌套各层保持自然顺序', async () => {
    const town = blockKey('1.1', '晨风镇')
    const suburb = blockKey('1.1', '镇郊')
    const model = await modelOf(orderedPanel([suburb, town]))

    expect(keysOf(model.nodes), '顶层反转').toEqual(['镇郊', '晨风镇'])
    expect(keysOf(model.nodes.find((node) => node.key === '晨风镇').children), '晨风镇里的地点不动').toEqual([
      '萨伦铁匠铺',
      '醉猫旅店',
    ])
    expect(keysOf(model.nodes.find((node) => node.key === '镇郊').children), '镇郊里的地点不动').toEqual([
      '雾林',
    ])
  })

  it('blockOrder 反转嵌套兄弟：只动那一层，顶层保持自然顺序', async () => {
    const town = blockKey('1.1', '晨风镇')
    const model = await modelOf(
      orderedPanel([
        nestedKey(town, blockKey('1.1.1', '醉猫旅店')),
        nestedKey(town, blockKey('1.1.1', '萨伦铁匠铺')),
      ]),
    )
    expect(keysOf(model.nodes), '顶层不动').toEqual(['晨风镇', '镇郊'])
    expect(keysOf(model.nodes[0].children), '晨风镇里的地点反转').toEqual(['醉猫旅店', '萨伦铁匠铺'])
    expect(keysOf(model.nodes[1].children), '另一支不受影响').toEqual(['雾林'])
  })

  it('同一份 blockOrder 可以同时反转两层（各层独立结算）', async () => {
    const town = blockKey('1.1', '晨风镇')
    const suburb = blockKey('1.1', '镇郊')
    const model = await modelOf(
      orderedPanel([
        suburb,
        town,
        nestedKey(town, blockKey('1.1.1', '醉猫旅店')),
        nestedKey(town, blockKey('1.1.1', '萨伦铁匠铺')),
      ]),
    )
    expect(keysOf(model.nodes), '顶层反转').toEqual(['镇郊', '晨风镇'])
    expect(keysOf(model.nodes[1].children), '晨风镇里的地点也反转').toEqual(['醉猫旅店', '萨伦铁匠铺'])
  })

  it('stale / 未知块键：忽略，不抛错；已知的那些照常生效', async () => {
    const town = blockKey('1.1', '晨风镇')
    const suburb = blockKey('1.1', '镇郊')
    const model = await modelOf(
      orderedPanel(['1.1:不存在的区域', suburb, 'nonsense', nestedKey(town, '1.1.1:也不存在')]),
    )
    expect(keysOf(model.nodes), '两个已知块键反转；未知的被忽略').toEqual(['镇郊', '晨风镇'])
    expect(
      keysOf(model.nodes.find((node) => node.key === '晨风镇').children),
      '没有已知嵌套键 ⇒ 自然顺序',
    ).toEqual(['萨伦铁匠铺', '醉猫旅店'])
  })

  it('blockOrder 只列一部分：列出的排前面（按列出的顺序），没列出的按自然顺序跟在后面', async () => {
    const model = await modelOf(orderedPanel([blockKey('1.1', '镇郊')]))
    expect(keysOf(model.nodes), '镇郊被提到最前，晨风镇自然顺序跟在后面').toEqual(['镇郊', '晨风镇'])
  })

  it('非块行留在自己的槽位：标量行不参与换序，也不被挤到最后', async () => {
    const town = blockKey('1.1', '晨风镇')
    const suburb = blockKey('1.1', '镇郊')
    const model = await modelOf(orderedPanel([suburb, town], ['0', '1.1']))
    expect(
      model.nodes.map((node) => node.kind),
      '时间是标量行，仍在第一位',
    ).toEqual(['field', 'record', 'record'])
    expect(model.nodes[0].name).toBe('时间')
    expect(keysOf(model.nodes.slice(1)), '两个块行在剩下的槽位里反转').toEqual(['镇郊', '晨风镇'])
  })

  it('缺省 / 空数组 blockOrder：与没有这一格逐字相同', async () => {
    const natural = await modelOf(orderedPanel(undefined))
    const empty = await modelOf(orderedPanel([]))
    expect(empty.nodes, 'blockOrder: [] = 自然顺序').toEqual(natural.nodes)
  })
})

describe('renderPanelModel：扁平容器不受 blockOrder 影响（契约 §3.6）', () => {
  it('扁平容器的记录顺序不变；节点与记录都不是块行（没有块键）', async () => {
    const flatPanel = orderedPanel(
      [blockKey('2.4', '3'), blockKey('2.4', '1'), blockKey('2.4', '2')],
      ['2.4'],
    )
    const model = await modelOf(flatPanel)
    expect(model.nodes, '顶层就是一个扁平容器').toHaveLength(1)
    const node = model.nodes[0]
    expect(node.kind).toBe('columns')
    expect('orderKey' in node, '扁平容器不是块行：没有块键').toBe(false)
    expect(
      node.records.map((record) => record.fields.map((field) => field.value).join(' · ')),
      '数组记录按原数组顺序，blockOrder 管不到',
    ).toEqual(['面包 · 3', '匕首 · 1', '银币 · 12'])
  })
})

describe('renderPanelModel：分组行（祖先键链）也是块行（契约 §3.7）', () => {
  it('深层选择的 group 行带块键；顶层 / 嵌套都能各自换序', async () => {
    const town = blockKey('1.1', '晨风镇')
    const suburb = blockKey('1.1', '镇郊')
    const natural = await modelOf(orderedPanel(undefined, ['1.1.1.1']))
    expect(
      natural.nodes.map((node) => node.kind),
      '顶层是两个区域分组',
    ).toEqual(['group', 'group'])
    expect(keysOf(natural.nodes)).toEqual(['晨风镇', '镇郊'])
    expect(orderKeysOf(natural.nodes)).toEqual([town, suburb])
    expect(
      natural.nodes[0].children.map((node) => node.kind),
      '区域里是地点分组',
    ).toEqual(['group', 'group'])
    expect(keysOf(natural.nodes[0].children)).toEqual(['萨伦铁匠铺', '醉猫旅店'])
    expect(orderKeysOf(natural.nodes[0].children)).toEqual([
      nestedKey(town, blockKey('1.1.1', '萨伦铁匠铺')),
      nestedKey(town, blockKey('1.1.1', '醉猫旅店')),
    ])
    expect(
      natural.nodes[0].children.map((node) => node.parentKey),
      '分组行的 parentKey 也指向父块键',
    ).toEqual([town, town])

    const top = await modelOf(orderedPanel([suburb, town], ['1.1.1.1']))
    expect(keysOf(top.nodes), '顶层分组反转').toEqual(['镇郊', '晨风镇'])
    expect(keysOf(top.nodes[1].children), '嵌套分组保持自然顺序').toEqual(['萨伦铁匠铺', '醉猫旅店'])

    const nested = await modelOf(
      orderedPanel(
        [nestedKey(town, blockKey('1.1.1', '醉猫旅店')), nestedKey(town, blockKey('1.1.1', '萨伦铁匠铺'))],
        ['1.1.1.1'],
      ),
    )
    expect(keysOf(nested.nodes), '顶层不动').toEqual(['晨风镇', '镇郊'])
    expect(keysOf(nested.nodes[0].children), '嵌套分组反转').toEqual(['醉猫旅店', '萨伦铁匠铺'])
  })
})

describe('复制 / 重挂保留 blockOrder（契约 §5）', () => {
  const tokens = [blockKey('1.1', '镇郊'), blockKey('1.1', '晨风镇')]

  it('panelTablesOf：抄一份时 blockOrder 原样保留；入参卡一个字不动', async () => {
    const { panelTablesOf } = await loadPanels()
    const card = panelCard({ panels: tablesWith({ blockOrder: tokens }) })
    const before = clone(card)

    const tables = panelTablesOf(card)
    expect(tables.left[0].blockOrder).toEqual(tokens)
    expect(tables.left[0].items).toEqual(['1.1'])
    expect(card, '抄一份不改入参').toEqual(before)
  })

  it('remapPanels：items 照映射改，blockOrder 原样保留（不解析块键）', async () => {
    const { panelTablesOf, remapPanels } = await loadPanels()
    const card = panelCard({
      panels: tablesWith({
        items: ['1.1', '1.2'],
        blockOrder: [...tokens, nestedKey(blockKey('1.1', '晨风镇'), blockKey('1.1.1', '醉猫旅店'))],
      }),
    })
    const tables = panelTablesOf(card)
    const mapping = new Map([
      ['1.1', '2.1'],
      ['1.2', '2.2'],
    ])

    const remapped = remapPanels(tables, mapping)
    expect(remapped.left[0].items, 'items 走映射').toEqual(['2.1', '2.2'])
    expect(remapped.left[0].blockOrder, 'blockOrder 逐字保留（旧 code 的块键变 stale）').toEqual([
      ...tokens,
      nestedKey(blockKey('1.1', '晨风镇'), blockKey('1.1.1', '醉猫旅店')),
    ])
    expect(tables.left[0].items, '重挂不改入参').toEqual(['1.1', '1.2'])
    expect(tables.left[0].blockOrder).toEqual([
      ...tokens,
      nestedKey(blockKey('1.1', '晨风镇'), blockKey('1.1.1', '醉猫旅店')),
    ])
  })
})
