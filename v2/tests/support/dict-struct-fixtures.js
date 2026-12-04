/**
 * 字典模板字段「有孩子的标量」（结构体）的共用夹具：**只有卡数据，没有一行产品代码**。
 *
 * 形状（`dictStructCard()`）：
 *
 * ```text
 * 0 时间（time / year-minute）
 * 1..4 填充根（text，各一条自身值）—— 只为满足「根层 1..n 连续」的编号铁律
 * 5 主要角色（dictionary）            initial: { 5: entries() }
 *   5.0 角色名（text，键元素）
 *   5.1 性别（text，**没有孩子**）    ← 控制组：一个字段一个输入框
 *   5.2 年龄（integer）
 *   5.3 装备（text，**有孩子**）      ← 主角：条目里这一格是 { 5.3.0 自身值, 5.3.1 … }
 *     5.3.1 武器 · 5.3.2 衣服 · 5.3.3 配饰
 * ```
 *
 * 条目 `5.3` 那一格是对象：`5.3.0` 是装备自己的值，三个孩子各有自己的 code。
 * 这条形状在**数据层**是合法的（`fieldValueFits` 收它，见 `dict-struct-fixture.test.js`）；
 * 判据守的是**编辑器**把这一格按「自身值那一行 + 孩子行」渲染，而不是把整格对象塞进一个输入框。
 *
 * 文案（萨伦 / 铁剑 …）是测试数据，不是产品文案：判据只拿卡数据里的中文名当锚点。
 *
 * ⚠️ 纯数据 + 纯函数：不 import 产品代码、不碰 DOM、不发网络。
 */
import { element, node } from './stage5-ref-fixtures.js'

/** 时间初值：2024-02-10 周六 08:30 */
export const TIME = { year: 2024, month: 2, day: 10, hour: 8, minute: 30 }

/** 字典根（主要角色）的 code */
export const DICT = '5'
/** 键元素：角色名 */
export const KEY = '5.0'
/** 没有孩子的模板字段（控制组） */
export const PLAIN = '5.1'
/** 年龄（integer 模板字段） */
export const AGE = '5.2'
/** 有孩子的模板字段：装备 */
export const STRUCT = '5.3'
/** 装备自己的值那一格（值路径，不是元素） */
export const OWN = '5.3.0'
/** 装备的三个孩子：武器 / 衣服 / 配饰 */
export const CHILDREN = ['5.3.1', '5.3.2', '5.3.3']

/**
 * `5 主要角色` 的两条条目（按键值升序：`萨伦` 在 `酒保` 之前，code-unit 排序）。
 * `5.3` 那一格是对象：`5.3.0` 自身值 + 三个孩子各一格。
 */
export function entries() {
  return [
    {
      id: 'id_1',
      '5.0': '萨伦',
      5.1: '女',
      5.2: 26,
      5.3: { '5.3.0': '甲胄齐全', '5.3.1': '铁剑', '5.3.2': '皮甲', '5.3.3': '铜护符' },
    },
    {
      id: 'id_2',
      '5.0': '酒保',
      5.1: '男',
      5.2: 40,
      5.3: { '5.3.0': '伙计打扮', '5.3.1': '木棍', '5.3.2': '围裙', '5.3.3': '抹布' },
    },
  ]
}

/** 时间根（与 stage5 夹具同一把尺） */
export function timeElement() {
  return element('0', 'time', {
    name: '时间',
    timeMode: 'year-minute',
    initial: { ...TIME },
    holidays: { international: false, china: false, traditional: false },
  })
}

/** 元素表：0 时间 · 1..4 填充根 · 5 主要角色（键 + 三个模板字段，其中装备有孩子） */
export function dictStructState(over = {}) {
  return [
    timeElement(),
    element('1', 'text', { name: '世界', initial: { 1: '填充一' } }),
    element('2', 'text', { name: '玩家', initial: { 2: '填充二' } }),
    element('3', 'text', { name: '场景', initial: { 3: '填充三' } }),
    element('4', 'text', { name: '物品', initial: { 4: '填充四' } }),
    element(DICT, 'dictionary', { name: '主要角色', initial: { 5: over.entries ?? entries() } }),
    element(KEY, 'text', { name: '角色名' }),
    element(PLAIN, 'text', { name: '性别' }),
    element(AGE, 'integer', { name: '年龄', min: 0, max: 999 }),
    element(STRUCT, 'text', { name: '装备' }),
    element(CHILDREN[0], 'text', { name: '武器' }),
    element(CHILDREN[1], 'text', { name: '衣服' }),
    element(CHILDREN[2], 'text', { name: '配饰' }),
  ]
}

/** 链：时间 / 判定（读并写整个字典根）/ 输出（只读） */
export function dictStructChain() {
  return [
    node('time', 'time', { name: '时间', writable: ['0'] }),
    node('check', 'normal', { name: '判定', reads: [DICT], writable: [DICT] }),
    node('output', 'output', { name: '输出', reads: [DICT], readsUpstream: ['check'], historyTurns: 1 }),
  ]
}

/** 这张卡（`over` 只换整张卡的顶层格子；元素表用 `dictStructState` 另外拼） */
export function dictStructCard(over = {}) {
  return {
    schemaVersion: 1,
    id: 'c-dict-struct',
    name: '字典结构体字段卡',
    state: dictStructState(),
    chain: dictStructChain(),
    prompts: [{ id: 'opening', title: '开场', body: '' }],
    ...over,
  }
}

/** 盘上卡里字典 `5` 的条目列表（e2e 读 localStorage 之后取这一格） */
export function entriesOfCard(card) {
  const dict = card.state.find((item) => item.code === DICT)
  return dict.initial[DICT]
}
