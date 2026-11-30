/**
 * 阶段 5 · ref 结构改造（2026-11-30）的共用夹具：**只有卡 / 存档数据与纯函数，没有一行产品代码**。
 *
 * 形状照 `.team/leader/2026-11-29/阶段5-字典-全量契约草案.md` §5.1 / §5.3 与
 * `.team/test/2026-11-30/CONTRACT-stage5-ref.md`（下称「本批契约」）：
 *   · ref **恰好一个目标**：顶层源的值是单个 id 字符串；**没有 `min` / `max` / `null` / id 数组**；
 *   · 嵌套源（数组 item 里的数组字段）的值是 `{ scope: string[], id: string }`；
 *   · 「暂时没有」用**外层数组为空**表达（`2.6` 可以是 `[]`），ref 自己不能是空。
 *
 * 与旧夹具 `ref-fixtures.js` 的关系：那一份逐字写着旧形状（`min` / `max` / `null` / 多引用），
 * 已冻结；**新判据一律用这一份**（本批契约 §4 的退役表）。
 *
 * 三张卡：
 *
 * ```text
 * 0 时间（time / year-minute）
 * 1 世界（text，自身值 + 孩子）
 *   1.1 区域（enum）· 1.2 天气（enum）· 1.3 氛围（text）
 *   1.4 增益定义（array）    item: id + 1.4.1 名称 / 1.4.2 描述
 *   1.5 角色（array）        item: id + 1.5.1 角色名
 * 2 玩家（text，自身值 + 孩子）
 *   2.1 名字（text）· 2.4 背包（array）item: id + 2.4.1 物品 / 2.4.2 数量 / 2.4.3 可手持
 *   2.5 主手（ref → 2.4，投影 2.4.1）值 = 'id_1'
 *   2.6 当前增益（array）item: id + 2.6.1 来源（ref → 1.4，投影 1.4.1）/ 2.6.2 严重程度
 *   2.7 副手（ref → 2.4，投影 2.4.1）值 = 'id_2'
 * ```
 *
 *   · `refCard()` —— 上面这张（顶层源的单引用）；
 *   · `refChildCard()` —— `2.5` 带子元素 `2.5.1 握法`（text）⇒ 自身值住 `2.5.0`；
 *   · `nestedSourceCard()` —— `2.4` 的 item 里多一个数组字段 `2.4.4 内袋`
 *     （item: id + `2.4.4.1 物品` / `2.4.4.2 数量`），`2.8 内袋主手` 的源就是它，
 *     值是 `{ scope: [外层 item id], id: 内袋 item id }`。外层第 4 件 `id_4` 只用来给
 *     「删 scope 里的 item」当靶子（它没被 `2.5` / `2.7` 引用）。
 *
 * ⚠️ 这是同一份形状的一份可执行副本，不是第二份真源：判据与契约冲突时先怀疑它。
 * ⚠️ 纯数据 + 纯函数：不 import 产品代码、不碰 DOM、不发网络。
 */

/** 时间初值：1024-09-17 18:30 */
export const TIME = { year: 1024, month: 9, day: 17, hour: 18, minute: 30 }

/** 一个状态元素；缺省 name 用 code（判据不依赖文案） */
export function element(code, type, over = {}) {
  return { code, name: code, note: '', type, ...over }
}

/** 一个引用元素：本批契约 R1.1 —— **不写 `min` / `max`** */
export function refElement(code, name, over = {}) {
  return { code, name, note: '', type: 'ref', ...over }
}

/** 一条链节点（缺省 = 最简合法列） */
export function node(id, type, over = {}) {
  return {
    id,
    type,
    name: id,
    reads: [],
    writable: [],
    readsUpstream: [],
    historyTurns: 0,
    prompt: '',
    ...over,
  }
}

/** 时间根 */
export function timeElement() {
  return element('0', 'time', {
    name: '时间',
    timeMode: 'year-minute',
    initial: { ...TIME },
    holidays: { international: false, china: false, traditional: false },
  })
}

/** 背包三项（`2.4.3 可手持`：短剑 / 斗篷 = 是，银币 = 否） */
export function bagItems() {
  return [
    { id: 'id_1', '2.4.1': '短剑', '2.4.2': 1, '2.4.3': '是' },
    { id: 'id_2', '2.4.1': '斗篷', '2.4.2': 1, '2.4.3': '是' },
    { id: 'id_3', '2.4.1': '银币', '2.4.2': 3, '2.4.3': '否' },
  ]
}

/** 增益定义两项（另一个数组 ⇒ 它的 `id_1` 与背包的 `id_1` 是两条不同记录） */
export function buffDefs() {
  return [
    { id: 'id_1', '1.4.1': '微醺', '1.4.2': '脚步有点飘' },
    { id: 'id_2', '1.4.1': '潮湿', '1.4.2': '衣服贴在身上' },
  ]
}

/** 玩家当前的增益实例：`2.6.1 来源` 指向 `1.4` 的 id（每个 item 恰好一个引用） */
export function activeBuffs() {
  return [
    { id: 'id_1', '2.6.1': 'id_1', '2.6.2': '轻' },
    { id: 'id_2', '2.6.1': 'id_2', '2.6.2': '中' },
  ]
}

/** 玩家根那张扁平表（键是完整 code） */
export function playerInitial() {
  return {
    '2.0': '',
    2.1: '旅人',
    2.4: bagItems(),
    2.5: 'id_1',
    2.6: activeBuffs(),
    2.7: 'id_2',
  }
}

/** 一条链：时间 / 判定 / 输出；判定读写引用与源数组 */
export function refChain(over = {}) {
  return [
    node('time', 'time', { name: '时间', writable: ['0'] }),
    node('check', 'normal', {
      name: '判定',
      reads: ['1.1', '1.4', '2.1', '2.4', '2.5', '2.6', '2.7'],
      writable: ['1.1', '1.4', '2.1', '2.4', '2.5', '2.6', '2.7'],
      ...over,
    }),
    node('output', 'output', {
      name: '输出',
      reads: ['1.1', '2.1', '2.4', '2.5', '2.7'],
      readsUpstream: ['check'],
      historyTurns: 3,
    }),
  ]
}

/** 元素表；`extra` 给派生卡追加格子 / 换初始值 */
export function refState(over = {}) {
  const { mainHandChildren = false, extraElements = [], extraPlayerInitial = {} } = over
  const mainHandChildrenState = mainHandChildren ? [element('2.5.1', 'text', { name: '握法' })] : []
  const playerInitialOf = () => {
    const initial = { ...playerInitial(), ...extraPlayerInitial }
    if (!mainHandChildren) return initial
    // 带子元素时自身值住 2.5.0、子元素住 2.5.1：扁平表里没有裸 2.5
    delete initial['2.5']
    return { '2.5.0': 'id_1', '2.5.1': '双手', ...initial }
  }
  return [
    timeElement(),
    element('1', 'text', {
      name: '世界',
      initial: {
        '1.0': '',
        1.1: '晨风镇',
        1.2: '雨',
        1.3: '炉火噼啪，麦酒和湿羊毛的味道',
        1.4: buffDefs(),
        1.5: [
          { id: 'id_1', '1.5.1': '艾琳' },
          { id: 'id_2', '1.5.1': '阿拉贡' },
        ],
      },
    }),
    element('1.1', 'enum', { name: '区域', values: ['晨风镇', '镇郊'] }),
    element('1.2', 'enum', { name: '天气', values: ['晴', '雨'] }),
    element('1.3', 'text', { name: '氛围' }),
    element('1.4', 'array', { name: '增益定义' }),
    element('1.4.1', 'text', { name: '名称' }),
    element('1.4.2', 'text', { name: '描述' }),
    element('1.5', 'array', { name: '角色' }),
    element('1.5.1', 'text', { name: '角色名' }),
    element('2', 'text', { name: '玩家', initial: playerInitialOf() }),
    element('2.1', 'text', { name: '名字' }),
    element('2.4', 'array', { name: '背包' }),
    element('2.4.1', 'text', { name: '物品' }),
    element('2.4.2', 'integer', { name: '数量', min: 0, max: 999 }),
    element('2.4.3', 'enum', { name: '可手持', values: ['是', '否'] }),
    refElement('2.5', '主手', { refSource: '2.4', refFields: ['2.4.1'] }),
    ...mainHandChildrenState,
    element('2.6', 'array', { name: '当前增益' }),
    refElement('2.6.1', '来源', { refSource: '1.4', refFields: ['1.4.1', '1.4.2'] }),
    element('2.6.2', 'enum', { name: '严重程度', values: ['轻', '中', '重'] }),
    refElement('2.7', '副手', { refSource: '2.4', refFields: ['2.4.1'] }),
    ...extraElements,
  ]
}

/** 主卡：顶层源的单引用（`2.5` / `2.7` 都恰好一个目标，值是可用的 id） */
export function refCard(over = {}) {
  return {
    schemaVersion: 1,
    id: 'c-stage5-ref',
    name: 'stage5 ref card',
    state: refState(),
    chain: refChain(),
    prompts: [
      { id: 'opening', title: '开场', body: '' },
      { id: 'pr1', title: '世界观', body: 'BODY_ONE' },
    ],
    ...over,
  }
}

/** `2.5` 带子元素 ⇒ 自身值住 `2.5.0`、子元素住 `2.5.1`（本批契约 R4.3 的靶子） */
export function refChildCard(over = {}) {
  return {
    ...refCard(),
    id: 'c-stage5-ref-child',
    name: 'stage5 ref child card',
    state: refState({ mainHandChildren: true }),
    ...over,
  }
}

/** 嵌套源卡：`2.8` 的源是 `2.4` item 里的数组字段 `2.4.4` */
export function nestedSourceCard(over = {}) {
  const outer = bagItems().map((item) => ({ ...item, '2.4.4': [] }))
  outer[0]['2.4.4'] = [
    { id: 'id_1', '2.4.4.1': '药膏', '2.4.4.2': 1 },
    { id: 'id_2', '2.4.4.1': '绷带', '2.4.4.2': 2 },
  ]
  outer[2]['2.4.4'] = [{ id: 'id_1', '2.4.4.1': '火绒', '2.4.4.2': 1 }]
  outer.push({
    id: 'id_4',
    '2.4.1': '药囊',
    '2.4.2': 1,
    '2.4.3': '否',
    '2.4.4': [{ id: 'id_1', '2.4.4.1': '药囊内衬', '2.4.4.2': 1 }],
  })
  const state = refState({
    extraElements: [
      element('2.4.4', 'array', { name: '内袋' }),
      element('2.4.4.1', 'text', { name: '物品' }),
      element('2.4.4.2', 'integer', { name: '数量', min: 0, max: 999 }),
      refElement('2.8', '内袋主手', { refSource: '2.4.4', refFields: ['2.4.4.1'] }),
    ],
    extraPlayerInitial: { 2.4: outer, 2.8: { scope: ['id_1'], id: 'id_2' } },
  })
  return {
    ...refCard(),
    id: 'c-stage5-ref-nested',
    name: 'stage5 nested source card',
    state,
    chain: refChain({ reads: ['1.1', '1.4', '2.1', '2.4', '2.5', '2.6', '2.7', '2.8'] }),
    ...over,
  }
}

/** 从卡摊平成树（夹具侧的独立算法；数组 / 对象都深拷贝） */
export function treeOf(card) {
  const tree = {}
  for (const root of card.state) {
    if (root.code.includes('.')) continue
    if (root.type === 'time') tree[root.code] = { ...root.initial }
    else Object.assign(tree, JSON.parse(JSON.stringify(root.initial ?? {})))
  }
  return tree
}

/** 一份存档（`tree` 用夹具自己的算法展开；`cardSnapshot` 是卡的深拷贝） */
export function saveOf(card = refCard(), over = {}) {
  return {
    schemaVersion: 1,
    id: 's-stage5-ref',
    cardId: card.id,
    cardSnapshot: JSON.parse(JSON.stringify(card)),
    name: 'stage5 ref save',
    turn: 0,
    tree: over.tree ?? treeOf(card),
    events: [],
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...over,
  }
}

/** 按 code 找元素（找不到 ⇒ undefined，判据自己断言它存在） */
export function elementOf(card, code) {
  return card.state.find((item) => item.code === code)
}

/** 改一个元素的字段（其余原样） */
export function patchElement(card, code, change) {
  return { ...card, state: card.state.map((item) => (item.code === code ? { ...item, ...change } : item)) }
}

/** 换一条链节点的字段（其余原样） */
export function patchNode(card, id, change) {
  return { ...card, chain: card.chain.map((node) => (node.id === id ? { ...node, ...change } : node)) }
}

/** 某个链节点 */
export function nodeOf(card, id) {
  return card.chain.find((node) => node.id === id)
}

/** 把一条值写进所属根元素的 initial 表（旧形状的回填用） */
export function withInitialValue(card, path, value) {
  const rootCode = path.split('.')[0]
  return {
    ...card,
    state: card.state.map((item) =>
      item.code === rootCode ? { ...item, initial: { ...item.initial, [path]: value } } : item,
    ),
  }
}

/** 树里换一条值（不动卡；深拷贝，避免判据之间互相污染） */
export function withTreeValue(tree, path, value) {
  return { ...JSON.parse(JSON.stringify(tree)), [path]: value }
}

/** 给 ref 元素加旧格 `min` / `max`（本批契约 R5：旧卡必须响亮失败） */
export function withRefMinMax(card, code, min = 0, max = 1) {
  return patchElement(card, code, { min, max })
}
