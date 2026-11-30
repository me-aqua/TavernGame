/**
 * 阶段 5 · **字典类型**（第 2 关）的共用夹具：**只有卡 / 存档数据与纯函数，没有一行产品代码**。
 *
 * 形状照 `.team/leader/2026-11-29/阶段5-字典-全量契约草案.md`（下称「字典契约」）与
 * `.team/test/2026-11-30/CONTRACT-stage5-dict.md`（下称「本批契约」）：
 *   · `dictionary` 是独立类型：`<D>.0` 是**键元素**（schema-only，text / integer / enum，不能有孩子），
 *     `<D>.1 … <D>.n` 是**条目模板字段**（每条 entry 都按它填）；
 *   · 值住在 `tree[<D>]`：`[{ id: 'id_N', '<D>.0': 键, '<D>.1': … }]`，`[]` 合法，写盘按 `<D>.0` 升序；
 *   · `x.0` 只是 entry 的一个字段值，**不是**值路径、不进 code 路径（定位用隐藏 `id`）；
 *   · ref 恰好一个目标：顶层源 = 单个 id 字符串，嵌套源 = `{ scope: id[], id }`（ref 批的语义，
 *     这里只用在「源是字典 / 目标是字典条目」的那几格）。
 *
 * 这张卡（`stage5Card()`）就是「晨风镇」的目标形状，供数据层判据用：
 *
 * ```text
 * 0 时间（time, year-minute）
 * 1 世界（text，自身值 + 孩子）      initial: 1.0 / 1.1 / 1.2 / 1.3 / 1.4 / 1.5.0 / 1.5.1
 *   1.1 区域（dictionary）           键 1.1.0 区域名
 *     1.1.1 地点（dictionary）       键 1.1.1.0 地点名 · 1.1.1.1 描述
 *       1.1.1.2 场景（dictionary）   键 1.1.1.2.0 场景名 · 1.1.1.2.1 描述
 *   1.2 天气（enum）· 1.3 氛围（text）
 *   1.4 状态（array）                item: id + 1.4.1 名称 / 1.4.2 描述  ← 顶层源
 *   1.5 关注场景（ref → 1.1.1.2，投影 1.1.1.2.0）· 1.5.1 备注（text）  ← 带关系子元素的 ref
 * 2 玩家（text，自身值 + 孩子）      initial: 2.0 / 2.1 / 2.2 / 2.3 / 2.6 / 2.7 / 2.8
 *   2.6 当前状态（array）            item: id + 2.6.1 来源（ref → 1.4）/ 2.6.2 严重程度
 *   2.7 当前场景（ref → 1.1.1.2）    scope 2 层（区域 → 地点），投影 场景名 + 描述
 *   2.8 当前场景简写（ref → 1.1.1.2，refFields 为空）← §5.3「refFields 为空时至少输出 x.0」
 * 3 主要角色（dictionary）           键 3.0 角色名 · 3.1 性别 / 3.2 年龄 / 3.3 简介
 *   3.4 当前地点（ref → 1.1.1）      scope 1 层（区域）
 *   3.5 当前状态（array）            3.5.1 状态（ref → 1.4）← 多引用 = 数组装单引用
 * 4 编组（text，自身值 + 孩子）      initial: 4.0 / 4.1 / 4.2 / 4.3 / 4.4 / 4.5 / 4.6 / 4.7
 *   4.1 名称（text）
 *   4.2 成员（array）                4.2.1 状态（ref → 1.4）← 多个引用 = 数组装单引用
 *   4.3 编号表（dictionary）         键 4.3.0 编号（integer）· 4.3.1 名字（text）
 *   4.4 分组（array）                4.4.1 名字（text）
 *     4.4.2 标签（dictionary）       键 4.4.2.0 标签名 · 4.4.2.1 别名（array）← array → dictionary
 *   4.5 天气名册（dictionary）       键 4.5.0 天气（enum 晴 / 雨）· 4.5.1 说明 ← enum 键
 *   4.6 布局（dictionary）           键 4.6.0 布局名 · 4.6.1 格（有孩子的文本）
 *   4.7 队长（ref → 3，投影 3.0）    ← ref 源是**顶层字典**
 * ```
 *
 * ⚠️ 这是同一份形状的一份可执行副本，不是第二份真源：判据与契约冲突时先怀疑它。
 * ⚠️ 这里只有纯数据与纯函数：不 import 产品代码、不碰 DOM、不发网络。
 * ⚠️ 通用的读法（`element` / `node` / `treeOf` / `saveOf` / `withTreeValue` …）复用
 *    `stage5-ref-fixtures.js`；旧夹具 `ref-fixtures.js` 已随 ref 批冻结，本批不再引用它。
 */
import { element, node } from './stage5-ref-fixtures.js'

/** 时间初值（2024-02-10 周六 08:30） */
export const TIME = { year: 2024, month: 2, day: 10, hour: 8, minute: 30 }

/** `1.4 状态` 的三项（顶层数组，引用源） */
export function statusDefs() {
  return [
    { id: 'id_1', '1.4.1': '微醺', '1.4.2': '脚步有点飘' },
    { id: 'id_2', '1.4.1': '潮湿', '1.4.2': '衣服贴在身上' },
    { id: 'id_3', '1.4.1': '受伤', '1.4.2': '肋下隐隐作痛' },
  ]
}

/**
 * `1.1 区域` 的条目列表（区域 → 地点 → 场景三层字典）。
 * 存储按 `x.0` 排序：区域「晨风镇」在「镇郊」之前，地点「醉猫旅店」在「萨伦铁匠铺」之前。
 */
export function regions() {
  return [
    {
      id: 'id_1',
      '1.1.0': '晨风镇',
      '1.1.1': [
        {
          id: 'id_1',
          '1.1.1.0': '醉猫旅店',
          '1.1.1.1': '壁炉一直烧着，木地板有点潮。',
          '1.1.1.2': [
            { id: 'id_1', '1.1.1.2.0': '旅店大堂', '1.1.1.2.1': '几张旧桌子，靠门那张空着。' },
            { id: 'id_2', '1.1.1.2.0': '二楼客房', '1.1.1.2.1': '走廊尽头那间，窗子关不严。' },
          ],
        },
        {
          id: 'id_2',
          '1.1.1.0': '萨伦铁匠铺',
          '1.1.1.1': '炉火旺，墙上挂满旧铁器。',
          '1.1.1.2': [{ id: 'id_1', '1.1.1.2.0': '铺面', '1.1.1.2.1': '铁砧边堆着待修的犁头。' }],
        },
      ],
    },
    {
      id: 'id_2',
      '1.1.0': '镇郊',
      '1.1.1': [
        {
          id: 'id_1',
          '1.1.1.0': '雾林',
          '1.1.1.1': '树很密，下午也像傍晚。',
          '1.1.1.2': [{ id: 'id_1', '1.1.1.2.0': '林间空地', '1.1.1.2.1': '地上有旧火堆的痕迹。' }],
        },
      ],
    },
  ]
}

/** `3 主要角色` 的条目列表：字典的条目模板 = 3.1 … 3.5 */
export function roles() {
  return [
    {
      id: 'id_1',
      '3.0': '萨伦',
      3.1: '女',
      3.2: 26,
      3.3: '红头发，话不多，手稳。',
      3.4: { scope: ['id_1'], id: 'id_2' },
      3.5: [{ id: 'id_1', '3.5.1': 'id_3' }],
    },
    {
      id: 'id_2',
      '3.0': '酒保',
      3.1: '男',
      3.2: 40,
      3.3: '知道很多镇上的旧事。',
      3.4: { scope: ['id_1'], id: 'id_1' },
      3.5: [{ id: 'id_1', '3.5.1': 'id_1' }],
    },
  ]
}

/** `4.2 成员` 的 item：每条 item 里恰好一个单引用（多引用 = 数组装单引用） */
export function groupItems() {
  return [
    { id: 'id_1', '4.2.1': 'id_1' },
    { id: 'id_2', '4.2.1': 'id_3' },
  ]
}

/** `4.3 编号表` 的条目：整数键，按 `x.0` 升序存储（`1` 在 `2` 前面） */
export function slotEntries() {
  return [
    { id: 'id_1', '4.3.0': 1, '4.3.1': '甲' },
    { id: 'id_2', '4.3.0': 2, '4.3.1': '乙' },
  ]
}

/** `4.4 分组` 的 item：item 里的 `4.4.2` 是字典，字典条目的 `4.4.2.1` 又是数组 */
export function groupRows() {
  return [
    {
      id: 'id_1',
      '4.4.1': '前锋',
      '4.4.2': [
        { id: 'id_1', '4.4.2.0': '红', '4.4.2.1': [{ id: 'id_1', '4.4.2.1.1': '赤' }] },
        { id: 'id_2', '4.4.2.0': '蓝', '4.4.2.1': [] },
      ],
    },
  ]
}

/** `4.5 天气名册` 的条目：enum 键（白名单 晴 / 雨） */
export function weatherEntries() {
  return [
    { id: 'id_1', '4.5.0': '晴', '4.5.1': '晒' },
    { id: 'id_2', '4.5.0': '雨', '4.5.1': '湿' },
  ]
}

/** `4.6 布局` 的条目：值模板里是 `4.6.1 格`（有孩子的文本） */
export function layoutEntries() {
  return [{ id: 'id_1', '4.6.0': '单列', '4.6.1': { '4.6.1.0': '', '4.6.1.1': 1, '4.6.1.2': 2 } }]
}

/** `1` 这棵子树的初始值表（扁平，键是完整 code；`x.0` 不进表） */
export function worldInitial(over = {}) {
  return {
    '1.0': '',
    1.1: regions(),
    1.2: '雨',
    1.3: '炉火噼啪，麦酒和湿羊毛的味道',
    1.4: statusDefs(),
    '1.5.0': { scope: ['id_1', 'id_1'], id: 'id_2' },
    '1.5.1': '记着这间屋子',
    ...over,
  }
}

/** `2` 这棵子树的初始值表 */
export function playerInitial(over = {}) {
  return {
    '2.0': '',
    2.1: '旅人',
    2.2: 80,
    2.3: '正常',
    2.6: [
      { id: 'id_1', '2.6.1': 'id_1', '2.6.2': '轻' },
      { id: 'id_2', '2.6.1': 'id_3', '2.6.2': '重' },
    ],
    2.7: { scope: ['id_1', 'id_1'], id: 'id_2' },
    2.8: { scope: ['id_1', 'id_1'], id: 'id_1' },
    ...over,
  }
}

/** 阶段 5 的元素表（`extra` 给派生卡追加格子，放在最后） */
export function stage5State(extra = []) {
  return [
    element('0', 'time', {
      name: '时间',
      timeMode: 'year-minute',
      initial: { ...TIME },
      holidays: { international: false, china: false, traditional: false },
    }),
    element('1', 'text', { name: '世界', initial: worldInitial() }),
    element('1.1', 'dictionary', { name: '区域' }),
    element('1.1.0', 'text', { name: '区域名' }),
    element('1.1.1', 'dictionary', { name: '地点' }),
    element('1.1.1.0', 'text', { name: '地点名' }),
    element('1.1.1.1', 'text', { name: '描述' }),
    element('1.1.1.2', 'dictionary', { name: '场景' }),
    element('1.1.1.2.0', 'text', { name: '场景名' }),
    element('1.1.1.2.1', 'text', { name: '描述' }),
    element('1.2', 'enum', { name: '天气', values: ['晴', '雨'] }),
    element('1.3', 'text', { name: '氛围' }),
    element('1.4', 'array', { name: '状态' }),
    element('1.4.1', 'text', { name: '名称' }),
    element('1.4.2', 'text', { name: '描述' }),
    element('1.5', 'ref', { name: '关注场景', refSource: '1.1.1.2', refFields: ['1.1.1.2.0'] }),
    element('1.5.1', 'text', { name: '备注' }),
    element('2', 'text', { name: '玩家', initial: playerInitial() }),
    element('2.1', 'text', { name: '名字' }),
    element('2.2', 'integer', { name: '体力', min: 0, max: 100 }),
    element('2.3', 'enum', { name: '状态', values: ['正常', '受伤'] }),
    element('2.6', 'array', { name: '当前状态' }),
    element('2.6.1', 'ref', { name: '来源', refSource: '1.4', refFields: ['1.4.1', '1.4.2'] }),
    element('2.6.2', 'enum', { name: '严重程度', values: ['轻', '中', '重'] }),
    element('2.7', 'ref', { name: '当前场景', refSource: '1.1.1.2', refFields: ['1.1.1.2.0', '1.1.1.2.1'] }),
    element('2.8', 'ref', { name: '当前场景简写', refSource: '1.1.1.2', refFields: [] }),
    element('3', 'dictionary', { name: '主要角色', initial: { 3: roles() } }),
    element('3.0', 'text', { name: '角色名' }),
    element('3.1', 'enum', { name: '性别', values: ['男', '女'] }),
    element('3.2', 'integer', { name: '年龄', min: 0, max: 999 }),
    element('3.3', 'text', { name: '简介' }),
    element('3.4', 'ref', { name: '当前地点', refSource: '1.1.1', refFields: ['1.1.1.0', '1.1.1.1'] }),
    element('3.5', 'array', { name: '角色状态' }),
    element('3.5.1', 'ref', { name: '状态', refSource: '1.4', refFields: ['1.4.1', '1.4.2'] }),
    element('4', 'text', {
      name: '编组',
      initial: {
        '4.0': '',
        4.1: '远征队',
        4.2: groupItems(),
        4.3: slotEntries(),
        4.4: groupRows(),
        4.5: weatherEntries(),
        4.6: layoutEntries(),
        4.7: 'id_1',
      },
    }),
    element('4.1', 'text', { name: '名称' }),
    element('4.2', 'array', { name: '成员' }),
    element('4.2.1', 'ref', { name: '状态', refSource: '1.4', refFields: ['1.4.1', '1.4.2'] }),
    element('4.3', 'dictionary', { name: '编号表' }),
    element('4.3.0', 'integer', { name: '编号' }),
    element('4.3.1', 'text', { name: '名字' }),
    element('4.4', 'array', { name: '分组' }),
    element('4.4.1', 'text', { name: '名字' }),
    element('4.4.2', 'dictionary', { name: '标签' }),
    element('4.4.2.0', 'text', { name: '标签名' }),
    element('4.4.2.1', 'array', { name: '别名' }),
    element('4.4.2.1.1', 'text', { name: '名' }),
    element('4.5', 'dictionary', { name: '天气名册' }),
    element('4.5.0', 'enum', { name: '天气', values: ['晴', '雨'] }),
    element('4.5.1', 'text', { name: '说明' }),
    element('4.6', 'dictionary', { name: '布局' }),
    element('4.6.0', 'text', { name: '布局名' }),
    element('4.6.1', 'text', { name: '格' }),
    element('4.6.1.1', 'integer', { name: '宽', min: 0, max: 99 }),
    element('4.6.1.2', 'integer', { name: '高', min: 0, max: 99 }),
    element('4.7', 'ref', { name: '队长', refSource: '3', refFields: ['3.0'] }),
    ...extra,
  ]
}

/** 阶段 5 的链：时间 / 判定 / 输出；判定读写整棵样例（权限判据自己换 `writable`） */
export function stage5Chain() {
  return [
    node('time', 'time', { name: '时间', writable: ['0'] }),
    node('check', 'normal', {
      name: '判定',
      reads: ['1', '1.1', '1.4', '1.5', '2', '2.6', '2.7', '2.8', '3', '3.4', '3.5', '4'],
      writable: ['1', '1.1', '1.4', '2', '2.6', '2.7', '3', '3.4', '3.5', '4'],
    }),
    node('output', 'output', {
      name: '输出',
      reads: ['1', '1.1', '1.4', '1.5', '2', '2.6', '2.7', '2.8', '3', '4'],
      readsUpstream: ['check'],
      historyTurns: 3,
    }),
  ]
}

/** 阶段 5 的卡 */
export function stage5Card(over = {}) {
  return {
    schemaVersion: 1,
    id: 'c-stage5-dict',
    name: '阶段五字典卡',
    state: stage5State(),
    chain: stage5Chain(),
    prompts: [
      { id: 'opening', title: '开场', body: '' },
      { id: 'pr1', title: '世界观', body: 'BODY_ONE' },
    ],
    ...over,
  }
}

/**
 * 「旧形状」的卡：`1.1 区域` 还是 enum、`1.1.1 地点` 还是 text、整张卡没有 dictionary。
 * 本批契约 D14.1：照旧合法、**不**被自动升级成字典、初始值里不出现任何字典条目列表。
 */
export function legacyCard(over = {}) {
  return {
    schemaVersion: 1,
    id: 'c-legacy-no-dict',
    name: '旧形状卡',
    state: [
      element('0', 'time', {
        name: '时间',
        timeMode: 'year-minute',
        initial: { ...TIME },
        holidays: { international: false, china: false, traditional: false },
      }),
      element('1', 'text', {
        name: '世界',
        initial: { '1.0': '', '1.1.0': '晨风镇', '1.1.1': '醉猫旅店', 1.2: '雨' },
      }),
      element('1.1', 'enum', { name: '区域', values: ['晨风镇', '镇郊'] }),
      element('1.1.1', 'text', { name: '地点' }),
      element('1.2', 'enum', { name: '天气', values: ['晴', '雨'] }),
    ],
    chain: [
      node('time', 'time', { name: '时间', writable: ['0'] }),
      node('check', 'normal', {
        name: '判定',
        reads: ['1.1', '1.1.1', '1.2'],
        writable: ['1.1', '1.1.1', '1.2'],
      }),
      node('output', 'output', {
        name: '输出',
        reads: ['1.1', '1.1.1', '1.2'],
        readsUpstream: ['check'],
        historyTurns: 3,
      }),
    ],
    prompts: [{ id: 'opening', title: '开场', body: '' }],
    ...over,
  }
}

/** 换掉某个数组 / 字典的整份值（写进所属根元素的初始值表） */
export function withTableValue(card, path, value) {
  const rootCode = path.split('.')[0]
  return {
    ...card,
    state: card.state.map((item) =>
      item.code === rootCode ? { ...item, initial: { ...item.initial, [path]: value } } : item,
    ),
  }
}

/** 追加一个元素（其余原样） */
export function withElement(card, item) {
  return { ...card, state: [...card.state, item] }
}

/**
 * 摘掉若干元素（连同它们在所属根 initial 表里的值、以及 chain 的 reads / writable 引用）。
 *
 * 用途：**空字典**那两条判据要清空 `1.1` / `3`，而本卡里的 `1.5` / `2.7` / `2.8` / `4.7` 正指着
 * 这些容器里的条目 —— 契约要求「ref 不许指向不存在的条目」，所以那张卡**必须**先把这些 ref 摘掉，
 * 否则「空字典合法」与「ref 完整性」两条会互相打架（那不是产品的错，是判据的夹具错）。
 */
export function withoutElements(card, codes) {
  const drop = new Set(codes)
  const dropped = (path) => [...drop].some((code) => path === code || path.startsWith(`${code}.`))
  const state = card.state
    .filter((item) => !drop.has(item.code))
    .map((item) => {
      if (item.code.includes('.') || !item.initial) return item
      const initial = Object.fromEntries(Object.entries(item.initial).filter(([path]) => !dropped(path)))
      return { ...item, initial }
    })
  const chain = card.chain.map((node) => ({
    ...node,
    reads: node.reads.filter((ref) => !drop.has(ref)),
    writable: node.writable.filter((ref) => !drop.has(ref)),
  }))
  return { ...card, state, chain }
}

// —— 提示词那一侧的读法（`\n\n` 分隔的块，块以标记开头；口径同 `CONTRACT.md` §5） ——

/** 状态段里某个 code 那一行（`- <code>「<name>」：<payload>`）；找不到 ⇒ undefined */
export function stateLineOf(prompt, code) {
  const block = prompt.split('\n\n').find((part) => part.startsWith('<世界状态树>'))
  if (block === undefined) return undefined
  return block.split('\n').find((line) => line.startsWith(`- ${code}「`))
}

/** 一行里 `：` 后面那一格（JSON / 约束）；没有全角冒号 ⇒ 抛错（判据自己会先断言这一行存在） */
export function payloadOf(line) {
  const at = line.indexOf('：')
  if (at <= 0) throw new Error(`行里缺少全角冒号：${line}`)
  return line.slice(at + 1)
}

/** 状态段里某个 code 那一行的 payload（找不到那一行 ⇒ undefined） */
export function statePayloadOf(prompt, code) {
  const line = stateLineOf(prompt, code)
  return line === undefined ? undefined : payloadOf(line)
}
