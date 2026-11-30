/**
 * 阶段 5 · 引用（ref）的 e2e 夹具：**只有卡 / 存档数据，没有一行产品代码**。
 *
 * 形状照 `.team/leader/2026-11-29/阶段5-字典-全量契约草案.md` §5 与
 * `.team/test/2026-11-30/CONTRACT-stage5-ref.md`：
 *   · **一个 ref 恰好一个目标**：值是**一个** `id_N`；**没有 `min` / `max` / `null` / id 数组**；
 *   · 源可以是任意层级的容器；顶层源的值是裸 id，嵌套源的值是 `{ scope, id }`；
 *   · 值可以**暂时没有**（元素声明了、`initial` 里没有那一格）—— 界面显示「选择引用」；
 *   · 「多个引用」= **数组装单引用**（`2.7 任务链` 就是这种形状），数组本身可以为空。
 *
 * 卡（`refCard()`）：
 *
 * ```text
 * 0 时间（time）
 * 1 世界（text，自身值 + 孩子）  initial: 1.0 / 1.1 / 1.2
 *   1.1 区域（text）
 *   1.2 增益定义（array）    item: id + 1.2.1 名称 / 1.2.2 描述
 * 2 玩家（text，自身值 + 孩子）  initial: 2.0 / 2.1 / 2.2 / 2.3 / 2.4 / 2.5 / 2.6 / 2.7 / 2.9.*
 *   2.1 名字（text）  2.2 体力（integer）  2.3 状态（enum）
 *   2.4 背包（array）      item: id + 2.4.1 物品 / 2.4.2 数量 / 2.4.3 可手持
 *   2.5 主手（ref → 2.4，筛选 2.4.3 = 是，投影 2.4.1）      值 id_1（短剑）
 *   2.6 副手（ref → 2.4，无筛选，投影 2.4.1）               值 id_2（斗篷）
 *   2.7 任务链（array）    2.7.1 目标（ref → 2.4，投影 2.4.1）
 *                          两条 item，各恰好一个目标 —— 多引用 = 数组装单引用
 *   2.8 待选（ref → 2.4，筛选 2.4.3 = 是，投影 2.4.1）      **没有初始值**（作者还没选）
 *   2.9 主手关系（ref → 2.4，筛选，投影 2.4.1）
 *     2.9.1 握法（text）   2.9.2 临时附魔（text）          自身值住 2.9.0
 *   2.10 混合容器（array，空）   2.10.1 名称 / 2.10.2 数字 / 2.10.3 下拉 /
 *                                2.10.4 属性（有孩子的文本） / 2.10.5 附魔（array） / 2.10.6 来源（ref → 1.2）
 *   2.11 试选（ref → 2.10，投影 2.10.1）                   **没有初始值**（源是空容器 ⇒ 没有候选）
 * ```
 *
 * 判定节点 `check` 读 `2.1 / 2.4 / 2.5 / 2.6`、写 `2.1 / 2.4`：
 * `2.5` 的写权限由 `refSource: 2.4` 带出（派生 C），`2.11` 的源 `2.10` 不在写权限里（派生标记的负控）。
 *
 * 另一张卡 `defCard()` 只给定义层用（没有 ref 元素）：让红的基线精确落在「类型下拉里有没有那一档」，
 * 而不是「卡一打开就坏」。
 *
 * ⚠️ 这是同一份形状的一份可执行副本，不是第二份真源：判据与契约冲突时先怀疑它。
 * ⚠️ 这里只有纯数据与纯函数：不 import 产品代码、不碰 DOM、不发网络。
 */
import { element, holdSave, holidays, timeElement, TIME } from '../../tests/support/array-fixtures.js'

export { TIME, element, holdSave, holidays, timeElement }

/** 背包三项的隐藏 id（数组内唯一；`1.2` 里另有一组同号 id，靠源数组区分） */
export const ID = { sword: 'id_1', cloak: 'id_2', coin: 'id_3', bow: 'id_9' }

/** 背包三项（`2.4`）：可手持 = 是 的只有短剑 / 斗篷 */
export function bagItems() {
  return [
    { id: ID.sword, '2.4.1': '短剑', '2.4.2': 1, '2.4.3': '是' },
    { id: ID.cloak, '2.4.1': '斗篷', '2.4.2': 1, '2.4.3': '是' },
    { id: ID.coin, '2.4.1': '银币', '2.4.2': 3, '2.4.3': '否' },
  ]
}

/** 增益定义两项（根 `1` 的 `1.2`）：与 `2.4` 的 id 号相同，值完全不同 */
export function gainDefs() {
  return [
    { id: 'id_1', '1.2.1': '微醺', '1.2.2': '脚步有点飘' },
    { id: 'id_2', '1.2.1': '潮湿', '1.2.2': '衣服贴在身上' },
  ]
}

/**
 * 定义层用的卡（没有 ref 元素 ⇒ 任何阶段的契约下都合法）：
 *
 * ```text
 * 0 时间（time）
 * 1 世界（text，自身值 + 孩子）  1.1 区域（text）
 * 2 玩家（text，自身值 + 孩子）
 *   2.1 名字（text）  2.2 体力（integer）  2.3 状态（enum）
 *   2.4 背包（array，空）
 *     2.4.1 物品（text） 2.4.2 数量（integer） 2.4.3 可手持（enum 是/否）
 *     2.4.4 属性（text，自身值 + 孩子）  2.4.4.1 品质（enum）
 *     2.4.5 附魔（array）   2.4.5.1 词条（text）
 *   2.5 主手（text，准备改成 ref）
 *   2.6 增益定义（array，空） 2.6.1 名称（text）
 *   2.7 队伍（array，空）     2.7.1 成员（text）
 *   2.8 队伍槽（array，空）   2.8.1 成员（text）   ← 用来验「源不能是自己所在的数组」
 * ```
 */
export function defCard(over = {}) {
  return {
    schemaVersion: 1,
    id: 'c-ref-def',
    name: 'ref definition card',
    state: [
      timeElement(),
      element('1', 'text', { name: '世界', initial: { '1.0': '', 1.1: '晨风镇' } }),
      element('1.1', 'text', { name: '区域' }),
      element('2', 'text', {
        name: '玩家',
        initial: {
          '2.0': '',
          2.1: '旅人',
          2.2: 80,
          2.3: '正常',
          2.4: [],
          2.5: '',
          2.6: [],
          2.7: [],
          2.8: [],
        },
      }),
      element('2.1', 'text', { name: '名字' }),
      element('2.2', 'integer', { name: '体力', min: 0, max: 100, stepMin: 1, stepMax: 10 }),
      element('2.3', 'enum', { name: '状态', values: ['正常', '受伤'] }),
      element('2.4', 'array', { name: '背包', note: '身上的东西' }),
      element('2.4.1', 'text', { name: '物品' }),
      element('2.4.2', 'integer', { name: '数量', min: 0, max: 999 }),
      element('2.4.3', 'enum', { name: '可手持', values: ['是', '否'] }),
      element('2.4.4', 'text', { name: '属性' }),
      element('2.4.4.1', 'enum', { name: '品质', values: ['普通', '稀有'] }),
      element('2.4.5', 'array', { name: '附魔' }),
      element('2.4.5.1', 'text', { name: '词条' }),
      element('2.5', 'text', { name: '主手' }),
      element('2.6', 'array', { name: '增益定义' }),
      element('2.6.1', 'text', { name: '名称' }),
      element('2.7', 'array', { name: '队伍' }),
      element('2.7.1', 'text', { name: '成员' }),
      element('2.8', 'array', { name: '队伍槽' }),
      element('2.8.1', 'text', { name: '成员' }),
    ],
    chain: [
      {
        id: 'time',
        type: 'time',
        name: '时间',
        reads: [],
        writable: ['0'],
        readsUpstream: [],
        historyTurns: 0,
        prompt: '',
      },
      {
        id: 'check',
        type: 'normal',
        name: '判定',
        reads: ['2.1', '2.4'],
        writable: ['2.1', '2.4'],
        readsUpstream: [],
        historyTurns: 0,
        prompt: '',
      },
      {
        id: 'output',
        type: 'output',
        name: '输出',
        reads: ['2.4'],
        writable: [],
        readsUpstream: ['check'],
        historyTurns: 3,
        prompt: '',
      },
    ],
    prompts: [
      { id: 'opening', title: '开场', body: '' },
      { id: 'pr1', title: '世界观', body: 'BODY_ONE' },
    ],
    ...over,
  }
}

/** 玩家根 `2` 的初始值表（扁平：键是完整 code） */
export function playerInitial() {
  return {
    '2.0': '',
    2.1: '旅人',
    2.2: 80,
    2.3: '正常',
    2.4: bagItems(),
    2.5: ID.sword,
    2.6: ID.cloak,
    2.8: ID.cloak,
    // 多个引用 = 数组装单引用：两条 item，各恰好一个目标
    2.7: [
      { id: 'id_1', '2.7.1': ID.sword },
      { id: 'id_2', '2.7.1': ID.coin },
    ],
    // 带子元素的 ref：自身值住 `2.9.0`，子元素住 `2.9.1` / `2.9.2`（扁平表）
    '2.9.0': ID.sword,
    '2.9.1': '双手',
    '2.9.2': '',
    // 混合容器只有一条 item ⇒ `2.11` 选走它之后候选就空了（`[data-ref-empty]` 那一格）
    '2.10': [
      {
        id: 'id_1',
        '2.10.1': '甲板',
        '2.10.2': 1,
        '2.10.3': '甲',
        '2.10.4': { '2.10.4.0': '', '2.10.4.1': '普通' },
        '2.10.5': [],
        '2.10.6': 'id_1',
      },
    ],
    2.11: 'id_1',
  }
}

/** 值编辑器用的卡（阶段 5 契约下合法：一个 ref 恰好一个目标，没有 min / max / null） */
export function refCard(over = {}) {
  return {
    schemaVersion: 1,
    id: 'c-ref',
    name: 'ref card',
    state: [
      timeElement(),
      element('1', 'text', { name: '世界', initial: { '1.0': '', 1.1: '晨风镇', 1.2: gainDefs() } }),
      element('1.1', 'text', { name: '区域' }),
      element('1.2', 'array', { name: '增益定义' }),
      element('1.2.1', 'text', { name: '名称' }),
      element('1.2.2', 'text', { name: '描述' }),
      element('2', 'text', { name: '玩家', initial: playerInitial() }),
      element('2.1', 'text', { name: '名字' }),
      element('2.2', 'integer', { name: '体力', min: 0, max: 100, stepMin: 1, stepMax: 10 }),
      element('2.3', 'enum', { name: '状态', values: ['正常', '受伤'] }),
      element('2.4', 'array', { name: '背包', note: '身上的东西' }),
      element('2.4.1', 'text', { name: '物品' }),
      element('2.4.2', 'integer', { name: '数量', min: 0, max: 999 }),
      element('2.4.3', 'enum', { name: '可手持', values: ['是', '否'] }),
      element('2.5', 'ref', {
        name: '主手',
        refSource: '2.4',
        refFilter: { field: '2.4.3', value: '是' },
        refFields: ['2.4.1'],
      }),
      element('2.6', 'ref', { name: '副手', refSource: '2.4', refFields: ['2.4.1'] }),
      element('2.7', 'array', { name: '任务链' }),
      element('2.7.1', 'ref', { name: '目标', refSource: '2.4', refFields: ['2.4.1'] }),
      element('2.8', 'ref', {
        name: '备用主手',
        refSource: '2.4',
        refFilter: { field: '2.4.3', value: '是' },
        refFields: ['2.4.1'],
      }),
      element('2.9', 'ref', {
        name: '主手关系',
        refSource: '2.4',
        refFilter: { field: '2.4.3', value: '是' },
        refFields: ['2.4.1'],
      }),
      element('2.9.1', 'text', { name: '握法' }),
      element('2.9.2', 'text', { name: '临时附魔' }),
      element('2.10', 'array', { name: '混合容器' }),
      element('2.10.1', 'text', { name: '名称' }),
      element('2.10.2', 'integer', { name: '数字', min: 0, max: 99 }),
      element('2.10.3', 'enum', { name: '下拉', values: ['甲', '乙'] }),
      element('2.10.4', 'text', { name: '属性' }),
      element('2.10.4.1', 'enum', { name: '品质', values: ['普通', '稀有'] }),
      element('2.10.5', 'array', { name: '附魔' }),
      element('2.10.5.1', 'text', { name: '词条' }),
      element('2.10.6', 'ref', { name: '来源', refSource: '1.2', refFields: ['1.2.1'] }),
      element('2.11', 'ref', { name: '试选', refSource: '2.10', refFields: ['2.10.1'] }),
    ],
    chain: [
      {
        id: 'time',
        type: 'time',
        name: '时间',
        reads: [],
        writable: ['0'],
        readsUpstream: [],
        historyTurns: 0,
        prompt: '',
      },
      {
        id: 'check',
        type: 'normal',
        name: '判定',
        reads: ['2.1', '2.4', '2.5', '2.6'],
        writable: ['2.1', '2.4'],
        readsUpstream: [],
        historyTurns: 0,
        prompt: '',
      },
      {
        id: 'output',
        type: 'output',
        name: '输出',
        reads: ['2.4', '2.5'],
        writable: [],
        readsUpstream: ['check'],
        historyTurns: 3,
        prompt: '',
      },
    ],
    prompts: [
      { id: 'opening', title: '开场', body: '' },
      { id: 'pr1', title: '世界观', body: 'BODY_ONE' },
    ],
    ...over,
  }
}

/** 改一个元素的字段（其余原样） */
export function patchElement(card, code, change) {
  return { ...card, state: card.state.map((item) => (item.code === code ? { ...item, ...change } : item)) }
}

/** 换一条链节点的字段（其余原样） */
export function patchNode(card, id, change) {
  return { ...card, chain: card.chain.map((node) => (node.id === id ? { ...node, ...change } : node)) }
}

/**
 * 存档里的**当前**背包：与卡快照初值故意不同 ——
 * 没有「斗篷」，多了一把「长弓」（`id_9`）；`id_1` 仍是短剑、`id_3` 仍是银币。
 * 当前值选择器若读错了来源（读卡初值），会列出斗篷、列不出长弓 —— 判据就是靠这两条翻面。
 */
export function currentBagItems() {
  return [
    { id: ID.sword, '2.4.1': '短剑', '2.4.2': 1, '2.4.3': '是' },
    { id: ID.bow, '2.4.1': '长弓', '2.4.2': 1, '2.4.3': '是' },
    { id: ID.coin, '2.4.1': '银币', '2.4.2': 3, '2.4.3': '否' },
  ]
}

/**
 * 一份合法存档：当前树的 `2.4` 换成 `currentBagItems()`、`2.5` 仍指 `id_1`、
 * `2.7` 是**空数组**（多个引用 = 数组装单引用 ⇒ 没有引用就是空数组，不是 null）。
 */
export function refSave(card = refCard(), over = {}) {
  const save = holdSave(card, { id: 's-ref', name: 'ref save' })
  const tree = {
    0: { ...TIME },
    '1.0': '',
    1.1: '晨风镇',
    1.2: gainDefs(),
    ...playerInitial(),
    // 当前背包与卡快照不同（长弓在、斗篷不在）⇒ 引用当前值也必须改成当前数组里真有的 id
    2.4: currentBagItems(),
    2.5: ID.sword,
    2.6: ID.bow,
    2.8: ID.sword,
    2.7: [],
    ...(over.tree ?? {}),
  }
  return { ...save, ...over, tree }
}
