/**
 * 拖拽排序的共用夹具（契约：`.team/leader/2026-11-29/拖拽排序-契约.md`）。
 *
 * 只有卡数据，没有一行产品代码。五张卡各管一件事：
 *   · `textSiblingsCard()` —— 同层三个文字兄弟：量重编号 1..n、值 / `reads` / `writable` 跟着走；
 *   · `dragCard()`         —— 同层混着文字 / 数组 / ref：量整棵子树（`2.4` → `2.1` 时
 *                            `2.4.1` → `2.1.1`）、initial 里的数组 item 键、`refSource` / `refFields` / `refFilter`；
 *   · `rootsCard()`        —— 三个文字根：量顶层兄弟换序（时间 `0` 固定第一）；
 *   · `dictionaryReorderCard()` —— 字典键元素 `.0` + 三个模板字段：量模板字段换序（键固定第一）；
 *   · `promptCard()`       —— 开场 + 三块普通提示词：量右栏换序。
 *
 * ⚠️ **name 是身份**：换序后 code 会变，判据一律按 name 认元素 / 按 id 认提示词。
 */
import { element, holidaysOf, node, TIME_VALUE, v5Card } from './state-fixtures.js'

/** 时间根（`year-minute` 五格 + 三个节日勾选） */
function timeElement() {
  return element('0', 'time', {
    name: 'time',
    timeMode: 'year-minute',
    initial: { ...TIME_VALUE },
    holidays: holidaysOf(),
  })
}

/** 同一个父下三个文字兄弟（`1.1 a` / `1.2 b` / `1.3 c`），初始值 A / B / C */
export function textSiblingsCard() {
  return v5Card({
    id: 'c-reorder-text',
    state: [
      timeElement(),
      element('1', 'text', { name: 'root', initial: { '1.0': '', 1.1: 'A', 1.2: 'B', 1.3: 'C' } }),
      element('1.1', 'text', { name: 'a' }),
      element('1.2', 'text', { name: 'b' }),
      element('1.3', 'text', { name: 'c' }),
    ],
    chain: [
      node('time', 'time', { writable: ['0'] }),
      node('check', 'normal', {
        reads: ['1.1', '1.2', '1.3'],
        writable: ['1.1', '1.2', '1.3'],
      }),
      node('output', 'output', { readsUpstream: ['check'], historyTurns: 3 }),
    ],
  })
}

/**
 * 根 `2 玩家` 下的四个兄弟，用来量「拖一整棵子树 + 引用全跟着改」：
 *
 * ```text
 * 2 玩家（text，自身值 + 孩子，initial: 2.0 / 2.1 / 2.2 / 2.3 / 2.4）
 *   2.1 名字（text）          HERO
 *   2.2 备注（text）          NOTE
 *   2.3 选中（ref → 2.4，投影 2.4.1，筛选 2.4.2 = 1，值 id_1）
 *   2.4 背包（array）         [{ id:'id_1', '2.4.1':'SWORD', '2.4.2':1 }]
 *     2.4.1 物品（text）
 *     2.4.2 数量（integer 0..999）
 * ```
 *
 * 把 `2.4` 拖到 `2.1` 前面之后：`2.4 → 2.1`、`2.4.1 → 2.1.1`、`2.4.2 → 2.1.2`，
 * 其余兄弟顺次后移（`2.1 → 2.2`、`2.2 → 2.3`、`2.3 → 2.4`），ref 的三个格子跟着改名。
 */
export function dragCard() {
  return v5Card({
    id: 'c-reorder-drag',
    state: [
      timeElement(),
      element('1', 'text', { name: 'world', initial: { '1.0': '', 1.1: 'AREA', 1.2: 'WEATHER' } }),
      element('1.1', 'text', { name: 'area' }),
      element('1.2', 'text', { name: 'weather' }),
      element('2', 'text', {
        name: 'player',
        initial: {
          '2.0': '',
          2.1: 'HERO',
          2.2: 'NOTE',
          2.3: 'id_1',
          2.4: [{ id: 'id_1', '2.4.1': 'SWORD', '2.4.2': 1 }],
        },
      }),
      element('2.1', 'text', { name: 'hero' }),
      element('2.2', 'text', { name: 'note' }),
      element('2.3', 'ref', {
        name: 'picked',
        refSource: '2.4',
        refFields: ['2.4.1'],
        refFilter: { field: '2.4.2', value: 1 },
      }),
      element('2.4', 'array', { name: 'bag' }),
      element('2.4.1', 'text', { name: 'item' }),
      element('2.4.2', 'integer', { name: 'count', min: 0, max: 999 }),
    ],
    chain: [
      node('time', 'time', { writable: ['0'] }),
      node('check', 'normal', {
        reads: ['1.1', '1.2', '2.1', '2.2', '2.3', '2.4', '2.4.1'],
        writable: ['1.1', '1.2', '2.1', '2.2', '2.3', '2.4'],
      }),
      node('output', 'output', { reads: ['1.1'], readsUpstream: ['check'], historyTurns: 3 }),
    ],
  })
}

/** 三个文字根（`1 one` / `2 two` / `3 three`）—— 顶层兄弟换序用 */
export function rootsCard() {
  return v5Card({
    id: 'c-reorder-roots',
    state: [
      timeElement(),
      element('1', 'text', { name: 'one', initial: { 1: 'ONE' } }),
      element('2', 'text', { name: 'two', initial: { 2: 'TWO' } }),
      element('3', 'text', { name: 'three', initial: { 3: 'THREE' } }),
    ],
    chain: [
      node('time', 'time', { writable: ['0'] }),
      node('check', 'normal', {
        reads: ['1', '2', '3'],
        writable: ['1', '2', '3'],
      }),
      node('output', 'output', { readsUpstream: ['check'], historyTurns: 3 }),
    ],
  })
}

/**
 * 字典根 `1 角色`：键元素 `1.0 角色名` + 模板字段 `1.1 性别` / `1.2 年龄` / `1.3 备注`。
 * 条目两条（键 ALPHA / BETA，字段 F / M、26 / 40、X / Y）；`2.1` 是指进这本字典的引用
 * （投影 `1.1`、筛选 `1.2 = 26`），量 `refFields` / `refFilter.field` 跟着改名。
 *
 * 拖 `1.1` 到 `1.2` 后面之后：键 `1.0` 仍是第一条，old `1.2` 拿 `1.1`、old `1.1` 拿 `1.2`、
 * old `1.3` 不动；每条 entry 的字段值跟着换位（键值与 id 不动）。
 */
export function dictionaryReorderCard() {
  return v5Card({
    id: 'c-reorder-dictionary',
    state: [
      timeElement(),
      element('1', 'dictionary', {
        name: 'role',
        initial: {
          1: [
            { id: 'id_1', '1.0': 'ALPHA', 1.1: 'F', 1.2: 26, 1.3: 'X' },
            { id: 'id_2', '1.0': 'BETA', 1.1: 'M', 1.2: 40, 1.3: 'Y' },
          ],
        },
      }),
      element('1.0', 'text', { name: 'roleName' }),
      element('1.1', 'enum', { name: 'gender', values: ['F', 'M'] }),
      element('1.2', 'integer', { name: 'age', min: 0, max: 999 }),
      element('1.3', 'text', { name: 'note' }),
      element('2', 'text', { name: 'world', initial: { '2.0': '', 2.1: 'id_1' } }),
      element('2.1', 'ref', {
        name: 'picked',
        refSource: '1',
        refFields: ['1.1'],
        refFilter: { field: '1.2', value: 26 },
      }),
    ],
    chain: [
      node('time', 'time', { writable: ['0'] }),
      node('check', 'normal', {
        reads: ['1.1', '1.2', '1.3', '2.1'],
        writable: ['1.1'],
      }),
      node('output', 'output', { reads: ['1.1'], readsUpstream: ['check'], historyTurns: 3 }),
    ],
  })
}

/** 开场 + 三块普通提示词（id 稳定；body 各不相同，换序后按 id 找得到原块） */
export function promptCard() {
  return v5Card({
    id: 'c-reorder-prompts',
    prompts: [
      { id: 'opening', title: 'opening', body: '' },
      { id: 'pr1', title: 'tone', body: 'BODY_ONE' },
      { id: 'pr2', title: 'style', body: 'BODY_TWO' },
      { id: 'pr3', title: 'lore', body: 'BODY_THREE' },
    ],
  })
}
