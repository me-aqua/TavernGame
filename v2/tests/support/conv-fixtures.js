/**
 * 阶段 5 · **字典类型转换**（2026-11-30 第二批 · 最终拍板版）的共用夹具：只有卡数据与纯函数。
 *
 * 最终口径（组长 2026-11-30 最后一版）：
 *   · 类型集只有 6 种：`text` / `integer` / `enum` / `array` / `dictionary` / `ref`（**`object` 已删除**；
 *     旧卡 `type:'object'` ⇒ `E_VALIDATION`；有孩子的文本行显示「文本 · 结构体」，底层仍是 `text`）；
 *   · 四个标量型（文本 / 整数 / 下拉 / 引用）互相转换：**只清空自身值**（目标空值），孩子保留，不做强制转换；
 *   · 它们 → 数组：自身值 → 首字段 `.1`，孩子 → `.2...`；没有孩子 ⇒ 一项、只有 `.1`；
 *   · 它们 → 字典：自身值 → 键 `.0`，孩子 → 模板字段 `.1...`；没有孩子 ⇒ **一条只有键的 entry**；
 *   · 数组 / 字典 → 这四个：目标自身值**恒为空**，键（或首字段）→ 孩子 `.1`，其余字段 → `.2...`，
 *     只留第一条（键序 / 数组序），其余丢弃 + 警告；
 *   · 数组 ↔ 字典：`.1↔.0`、`.2↔.1`……，id 原样；
 *   · 键值空 / 重复 / 超长 / 非标量 ⇒ **自动生成**唯一键（`条目1`…），不丢条目、不拒绝；
 *   · 引用重挂：读 / 写权限、引用字段、引用过滤字段跟着 code 移位走；指向被丢记录 / 源的引用**清成空指针** + 警告；
 *   · 整个转换是一次可撤销的编辑器动作。
 *
 * 卡：
 *
 * ```text
 * 0  时间（time）
 * 1  锚（text，自身值 锚）
 * 2  靶（按 kind 生成：text / integer / enum / ref / array / dictionary）
 *     - 标量型：有孩子版 = 自身值 `2.0` + 孩子 `2.1 备注`；无孩子版 = 只有自身值 `2`
 *     - 数组：字段 2.1 名（text）/ 2.2 数（integer），两项
 *     - 字典：键 2.0 键名（text）/ 模板 2.1 说明（text），两条（存序 甲 / 乙，键序 乙 / 甲）
 * 3  源（array，引用源）：字段 3.1 源名，一项
 * ```
 *
 * ⚠️ 纯数据 + 纯函数：不 import 产品代码、不碰 DOM、不发网络。
 * ⚠️ 通用读法（`element` / `node` / `treeOf` / `patchElement`）复用 `stage5-ref-fixtures.js`。
 */
import { element, node, timeElement } from './stage5-ref-fixtures.js'

/** 6 个类型（顺序就是 6×6 矩阵的行列顺序） */
export const TYPES = ['text', 'integer', 'enum', 'ref', 'array', 'dictionary']

/** 判据名里用的中文（文本 / 整数 / 下拉 / 引用 / 数组 / 字典） */
export const LABELS = {
  text: '文本',
  integer: '整数',
  enum: '下拉',
  ref: '引用',
  array: '数组',
  dictionary: '字典',
}

/** 四个标量型（自身值 + 孩子） */
export const SCALARS = ['text', 'integer', 'enum', 'ref']

/** 标量型的自身值（每个 kind 一份合法值） */
export function ownValueOf(kind) {
  if (kind === 'integer') return 3
  if (kind === 'enum') return '甲'
  if (kind === 'ref') return 'id_1'
  return '甲'
}

/** 标量型的元素声明（引用型带源 `3`） */
export function scalarElementOf(kind, over = {}) {
  if (kind === 'ref') {
    return element('2', 'ref', { name: '靶', refSource: '3', refFields: ['3.1'], ...over })
  }
  if (kind === 'integer') {
    return element('2', 'integer', { name: '靶', min: 0, max: 99, ...over })
  }
  if (kind === 'enum') {
    return element('2', 'enum', { name: '靶', values: ['甲', '乙'], ...over })
  }
  return element('2', 'text', { name: '靶', ...over })
}

/** `3 源` 那一支（引用源的通用靶子） */
export function sourceState() {
  return [
    element('3', 'array', { name: '源', initial: { 3: [{ id: 'id_1', 3.1: '源' }] } }),
    element('3.1', 'text', { name: '源名' }),
  ]
}

/** 一条链（判定读写 `2` / `2.1`；有孩子时才加 `2.1`） */
export function convChain(hasChild) {
  return [
    node('time', 'time', { name: '时间', writable: ['0'] }),
    node('check', 'normal', {
      name: '判定',
      reads: hasChild ? ['1', '2', '2.1'] : ['1', '2'],
      writable: hasChild ? ['1', '2', '2.1'] : ['1', '2'],
    }),
    node('output', 'output', {
      name: '输出',
      reads: ['1', '2'],
      readsUpstream: ['check'],
      historyTurns: 1,
    }),
  ]
}

/** 卡骨架 */
function cardOf(state, chain, id) {
  return {
    schemaVersion: 1,
    id,
    name: '转换矩阵卡',
    state,
    chain,
    prompts: [
      { id: 'opening', title: '开场', body: '' },
      { id: 'pr1', title: '世界观', body: 'BODY_ONE' },
    ],
  }
}

/**
 * 6×6 矩阵的卡：根 `2` 是要转换的元素。
 * - 标量型（文本 / 整数 / 下拉 / 引用）：**带一个孩子** `2.1 备注`；
 * - 数组 / 字典：两项 / 两条（值合法且唯一）。
 */
export function matrixCard(kind) {
  const state = [timeElement(), element('1', 'text', { name: '锚', initial: { 1: '锚' } })]
  if (kind === 'array') {
    state.push(
      element('2', 'array', {
        name: '靶',
        initial: {
          2: [
            { id: 'id_1', 2.1: '甲', 2.2: 1 },
            { id: 'id_2', 2.1: '乙', 2.2: 2 },
          ],
        },
      }),
      element('2.1', 'text', { name: '名' }),
      element('2.2', 'integer', { name: '数', min: 0, max: 99 }),
    )
  } else if (kind === 'dictionary') {
    state.push(
      element('2', 'dictionary', {
        name: '靶',
        initial: {
          2: [
            { id: 'id_1', '2.0': '甲', 2.1: '一' },
            { id: 'id_2', '2.0': '乙', 2.1: '二' },
          ],
        },
      }),
      element('2.0', 'text', { name: '键名' }),
      element('2.1', 'text', { name: '说明' }),
    )
  } else {
    state.push(
      { ...scalarElementOf(kind), initial: { '2.0': ownValueOf(kind), 2.1: '注' } },
      element('2.1', 'text', { name: '备注' }),
    )
  }
  state.push(...sourceState())
  return cardOf(state, convChain(true), `c-conv-${kind}`)
}

/** 无孩子的标量型卡（规则 2：→ 数组 = 一项只有 `.1`；→ 字典 = 一条只有键的 entry） */
export function leafCard(kind) {
  const state = [
    timeElement(),
    element('1', 'text', { name: '锚', initial: { 1: '锚' } }),
    { ...scalarElementOf(kind), initial: { 2: ownValueOf(kind) } },
    ...sourceState(),
  ]
  return cardOf(state, convChain(false), `c-conv-leaf-${kind}`)
}

/** 把某个元素换成给定的「自身值」（标量型卡用） */
export function withOwn(card, value) {
  return {
    ...card,
    state: card.state.map((item) =>
      item.code === '2' ? { ...item, initial: { ...item.initial, '2.0': value } } : item,
    ),
  }
}

/** 换掉根 `2` 的整张初始值表（数组 / 字典的变体用） */
export function withTable(card, value) {
  return {
    ...card,
    state: card.state.map((item) => (item.code === '2' ? { ...item, initial: { 2: value } } : item)),
  }
}

/** 换掉某个元素的若干格 */
export function withFields(card, code, change) {
  return {
    ...card,
    state: card.state.map((item) => (item.code === code ? { ...item, ...change } : item)),
  }
}

/** 数组卡的变体：只换第一列的取值与类型（自动键判据用） */
export function arrayWithFirstValues(values, kind = 'text') {
  const base = matrixCard('array')
  const items = values.map((value, index) => ({ id: `id_${index + 1}`, 2.1: value, 2.2: 1 }))
  const field =
    kind === 'integer'
      ? { type: 'integer', min: 0, max: 99 }
      : kind === 'enum'
        ? { type: 'enum', values: ['甲', '乙'] }
        : { type: 'text' }
  const patched = withFields(withTable(base, items), '2.1', field)
  return withFields(patched, '2', { name: '靶' })
}

/** 数组卡变体：首字段是数组（非标量键来源） */
export function arrayWithArrayFirst() {
  const base = matrixCard('array')
  const state = base.state
    .filter((item) => item.code !== '2.1' && item.code !== '2.2')
    .concat([
      element('2.1', 'array', { name: '标签' }),
      element('2.1.1', 'text', { name: '词' }),
      element('2.2', 'text', { name: '名' }),
    ])
  return withTable({ ...base, state }, [
    { id: 'id_1', 2.1: [{ id: 'id_1', '2.1.1': '红' }], 2.2: '甲' },
    { id: 'id_2', 2.1: [], 2.2: '乙' },
  ])
}

// —— 容器子树里的字段（逐 item / 逐 entry 转换） ——

/** 数组 `2` 的字段卡：`2.1 名`（text）/ `2.2 备注`（text），两项 */
export function fieldArrayCard(entries = null) {
  const items = entries ?? [
    { id: 'id_1', 2.1: '甲', 2.2: '一' },
    { id: 'id_2', 2.1: '乙', 2.2: '二' },
  ]
  return cardOf(
    [
      timeElement(),
      element('1', 'text', { name: '锚', initial: { 1: '锚' } }),
      element('2', 'array', { name: '名单', initial: { 2: items } }),
      element('2.1', 'text', { name: '名' }),
      element('2.2', 'text', { name: '备注' }),
    ],
    convChain(true),
    'c-conv-field-array',
  )
}

/** 数组 `2` 的字段卡：`2.1` 是**有孩子的文本**（`2.1.1 细`），用来判 code 移位 */
export function fieldArrayWithChildrenCard() {
  return cardOf(
    [
      timeElement(),
      element('1', 'text', { name: '锚', initial: { 1: '锚' } }),
      element('2', 'array', {
        name: '名单',
        initial: {
          2: [
            { id: 'id_1', 2.1: { '2.1.0': '甲', '2.1.1': '细一' }, 2.2: '一' },
            { id: 'id_2', 2.1: { '2.1.0': '乙', '2.1.1': '细二' }, 2.2: '二' },
          ],
        },
      }),
      element('2.1', 'text', { name: '名' }),
      element('2.1.1', 'text', { name: '细' }),
      element('2.2', 'text', { name: '备注' }),
    ],
    [
      node('time', 'time', { name: '时间', writable: ['0'] }),
      node('check', 'normal', {
        name: '判定',
        reads: ['1', '2', '2.1', '2.1.1', '2.2'],
        writable: ['1', '2', '2.1', '2.1.1'],
      }),
      node('output', 'output', {
        name: '输出',
        reads: ['1', '2'],
        readsUpstream: ['check'],
        historyTurns: 1,
      }),
    ],
    'c-conv-field-array-child',
  )
}

/** 字典 `2` 的模板字段卡：`2.0 键名`（text）/ `2.1 说明`（text）/ `2.2 备注`（text） */
export function fieldDictCard(entries = null) {
  const rows = entries ?? [
    { id: 'id_1', '2.0': '甲', 2.1: '一', 2.2: 'A' },
    { id: 'id_2', '2.0': '乙', 2.1: '二', 2.2: 'B' },
  ]
  return cardOf(
    [
      timeElement(),
      element('1', 'text', { name: '锚', initial: { 1: '锚' } }),
      element('2', 'dictionary', { name: '表', initial: { 2: rows } }),
      element('2.0', 'text', { name: '键名' }),
      element('2.1', 'text', { name: '说明' }),
      element('2.2', 'text', { name: '备注' }),
    ],
    [
      node('time', 'time', { name: '时间', writable: ['0'] }),
      node('check', 'normal', {
        name: '判定',
        reads: ['1', '2', '2.0', '2.1', '2.2'],
        writable: ['1', '2', '2.0', '2.1'],
      }),
      node('output', 'output', {
        name: '输出',
        reads: ['1', '2'],
        readsUpstream: ['check'],
        historyTurns: 1,
      }),
    ],
    'c-conv-field-dict',
  )
}

/** 引用指向 `2` 那条记录的卡（规则 8：目标被丢 / 源不再是容器 ⇒ 清空 + 警告） */
export function watchedCard(kind = 'array') {
  const base = matrixCard(kind)
  const refElement = element('4', 'ref', {
    name: '看客',
    refSource: '2',
    refFields: [kind === 'dictionary' ? '2.1' : '2.1'],
    initial: { 4: 'id_2' },
  })
  return {
    ...base,
    state: [...base.state, refElement],
    chain: base.chain.map((n) => (n.id === 'check' ? { ...n, reads: [...n.reads, '4'] } : n)),
  }
}

/** 旧卡：`type:'object'`（已从合法类型集删除，必须 E_VALIDATION） */
export function legacyObjectCard() {
  return cardOf(
    [
      timeElement(),
      element('1', 'object', { name: '旧结构体', initial: { 1.1: '甲' } }),
      element('1.1', 'text', { name: '字段' }),
    ],
    [
      node('time', 'time', { name: '时间', writable: ['0'] }),
      node('check', 'normal', { name: '判定', reads: ['1'], writable: ['1'] }),
      node('output', 'output', {
        name: '输出',
        reads: ['1'],
        readsUpstream: ['check'],
        historyTurns: 1,
      }),
    ],
    'c-conv-legacy-object',
  )
}

/** 一个可当靶子的 `2` 数组 + 链里带字段引用的卡（重挂判据用） */
export function remapCard() {
  const base = matrixCard('array')
  const ref = element('4', 'ref', {
    name: '看客',
    refSource: '2',
    refFields: ['2.1'],
    refFilter: { field: '2.2', value: 1 },
    initial: { 4: 'id_1' },
  })
  return {
    ...base,
    state: [...base.state, ref],
    chain: base.chain.map((n) =>
      n.id === 'check' ? { ...n, reads: ['1', '2', '2.1', '2.2', '4'], writable: ['1', '2', '2.1'] } : n,
    ),
  }
}

/** 嵌套字段子树 + 嵌套源引用的卡（数组 → 字典 的重挂判据） */
export function nestedCard() {
  const base = matrixCard('array')
  const state = base.state
    .filter((item) => item.code !== '2.1' && item.code !== '2.2')
    .concat([
      element('2.1', 'text', { name: '名' }),
      element('2.2', 'array', { name: '标签' }),
      element('2.2.1', 'text', { name: '词' }),
      element('2.3', 'ref', { name: '首标', refSource: '2.2', refFields: ['2.2.1'] }),
    ])
  const card = {
    ...base,
    state,
    chain: base.chain.map((n) =>
      n.id === 'check'
        ? { ...n, reads: ['1', '2', '2.1', '2.2', '2.2.1', '2.3'], writable: ['1', '2', '2.1'] }
        : n,
    ),
  }
  return withTable(card, [
    {
      id: 'id_1',
      2.1: '甲',
      2.2: [{ id: 'id_1', '2.2.1': '红' }],
      2.3: { scope: ['id_1'], id: 'id_1' },
    },
    {
      id: 'id_2',
      2.1: '乙',
      2.2: [{ id: 'id_1', '2.2.1': '蓝' }],
      2.3: { scope: ['id_2'], id: 'id_1' },
    },
  ])
}
