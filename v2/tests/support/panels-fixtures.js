/**
 * 阶段 7 · 显示面板的共用夹具（纯数据；单测与 e2e 共用同一份）。
 *
 * 形状照 `.team/leader/2026-12-01/显示面板-契约.md`：
 *   · `panels: { left: DisplayPanel[], right: DisplayPanel[] }`，面板只存显式 `E`（`items`）；
 *   · 状态树要能同时验三种渲染原语：
 *       - **嵌套容器**：`1.1 区域` → `1.1.1 地点` → `1.1.1.2 场景`（字典套字典）；
 *       - **扁平容器**：`2.4 背包`（数组，直接字段全是标量）；
 *       - **标量**：`1.2 天气` / `2.2 体力` / `2.4.1 物品` …
 *   · 引用（`2.6.1` / `3.4` / `3.5.1`）与样例卡同形，面板预览 / 游戏页都要能显示成人话。
 *
 * 值与样例卡同源（晨风镇 / 醉猫旅店 / 萨伦 …），但这是**测试夹具**，不是第二份真源：
 * 契约改了形状，先改这里，再改判据。夹具自检（`panels.test.js` 第一组）会跑 `validateCard`。
 *
 * ⚠️ 这里只有纯数据与纯函数：不 import 产品代码、不碰 DOM、不发网络。
 */
import { makeNode, OPENING_PROMPT } from './fixtures.js'
import { TIME_VALUE } from './state-fixtures.js'

/** 时间初值：2024-01-01 08:05（有确定答案的星期几；渲染判据不依赖它） */
export const PANEL_TIME = { ...TIME_VALUE }

/** 一个状态元素（默认 name 用 code） */
function element(code, name, type, over = {}) {
  return { code, name, note: '', type, ...over }
}

/** 世界根 `1` 的初始值表（扁平：键是完整 code） */
export function worldInitial() {
  return {
    '1.0': '',
    1.1: [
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
    ],
    1.2: '雨',
    1.3: '炉火噼啪，麦酒和湿羊毛的味道',
    1.4: [
      { id: 'id_1', '1.4.1': '微醺', '1.4.2': '脚步有点飘' },
      { id: 'id_2', '1.4.1': '潮湿', '1.4.2': '衣服贴在身上' },
      { id: 'id_3', '1.4.1': '受伤', '1.4.2': '肋下隐隐作痛' },
    ],
  }
}

/** 玩家根 `2` 的初始值表（含背包三条 + 两个引用实例 + 五个标量） */
export function playerInitial() {
  return {
    '2.0': '',
    2.1: '旅人',
    2.2: 80,
    2.3: '正常',
    2.4: [
      { id: 'id_1', '2.4.1': '面包', '2.4.2': 3 },
      { id: 'id_2', '2.4.1': '匕首', '2.4.2': 1 },
      { id: 'id_3', '2.4.1': '银币', '2.4.2': 12 },
    ],
    2.5: '旧伤',
    2.6: [
      { id: 'id_1', '2.6.1': 'id_1' },
      { id: 'id_2', '2.6.1': 'id_2' },
    ],
    2.7: '晨风镇',
    2.8: '边境',
    2.9: '',
  }
}

/** 主要角色根 `3` 的初始值表（两条 entry；`3.4` 是嵌套源的引用、`3.5` 是数组装单引用） */
export function rolesInitial() {
  return {
    3: [
      {
        id: 'id_1',
        '3.0': '萨伦',
        3.1: '女',
        3.2: 26,
        3.4: { scope: ['id_1'], id: 'id_2' },
        3.5: [{ id: 'id_1', '3.5.1': 'id_3' }],
      },
      {
        id: 'id_2',
        '3.0': '酒保',
        3.1: '男',
        3.2: 40,
        3.4: { scope: ['id_1'], id: 'id_1' },
        3.5: [{ id: 'id_1', '3.5.1': 'id_1' }],
      },
    ],
  }
}

/** 状态元素表：0 时间 / 1 世界（三层字典）/ 2 玩家（数组 + 引用）/ 3 主要角色（字典 + 嵌套引用） */
export function panelState() {
  return [
    element('0', '时间', 'time', {
      timeMode: 'year-minute',
      holidays: { international: false, china: false, traditional: false },
      initial: { ...PANEL_TIME },
    }),
    element('1', '世界', 'text', { initial: worldInitial() }),
    element('1.1', '区域', 'dictionary'),
    element('1.1.0', '区域名', 'text'),
    element('1.1.1', '地点', 'dictionary'),
    element('1.1.1.0', '地点名', 'text'),
    element('1.1.1.1', '描述', 'text'),
    element('1.1.1.2', '场景', 'dictionary'),
    element('1.1.1.2.0', '场景名', 'text'),
    element('1.1.1.2.1', '描述', 'text'),
    element('1.2', '天气', 'enum', { values: ['晴', '雨'] }),
    element('1.3', '氛围', 'text'),
    element('1.4', '状态', 'array'),
    element('1.4.1', '名称', 'text'),
    element('1.4.2', '描述', 'text'),
    element('2', '玩家', 'text', { initial: playerInitial() }),
    element('2.1', '名字', 'text'),
    element('2.2', '体力', 'integer', { min: 0, max: 100, stepMin: 1, stepMax: 10 }),
    element('2.3', '状态', 'enum', { values: ['正常', '受伤', '疲惫'] }),
    element('2.4', '背包', 'array'),
    element('2.4.1', '物品', 'text'),
    element('2.4.2', '数量', 'integer', { min: 0, max: 999 }),
    element('2.5', '备注', 'text'),
    element('2.6', '当前状态', 'array'),
    element('2.6.1', '来源', 'ref', { refSource: '1.4', refFields: ['1.4.1', '1.4.2'] }),
    element('2.7', '称号', 'text'),
    element('2.8', '故乡', 'text'),
    element('2.9', '口头禅', 'text'),
    element('3', '主要角色', 'dictionary', { initial: rolesInitial() }),
    element('3.0', '角色名', 'text'),
    element('3.1', '性别', 'enum', { values: ['男', '女'] }),
    element('3.2', '年龄', 'integer', { min: 0, max: 999 }),
    element('3.4', '当前地点', 'ref', { refSource: '1.1.1', refFields: ['1.1.1.0', '1.1.1.1'] }),
    element('3.5', '角色状态', 'array'),
    element('3.5.1', '状态', 'ref', { refSource: '1.4', refFields: ['1.4.1', '1.4.2'] }),
    element('4', '状态表', 'dictionary', {
      initial: {
        4: [
          { id: 'id_1', '4.0': '微醺', 4.1: '脚步有点飘' },
          { id: 'id_2', '4.0': '潮湿', 4.1: '衣服贴在身上' },
          { id: 'id_3', '4.0': '受伤', 4.1: '肋下隐隐作痛' },
        ],
      },
    }),
    element('4.0', '名称', 'text'),
    element('4.1', '描述', 'text'),
  ]
}

/** 卡上的工作流：时间 / 判定 / 输出（面板判据不碰链，但卡要能过 `validateCard`） */
export function panelChain() {
  return [
    makeNode('time', 'time', { writable: ['0'] }),
    makeNode('check', 'normal', { reads: ['1.2', '2.1'], writable: ['1.2', '2.1'] }),
    makeNode('output', 'output', { reads: ['1.2', '2.1'] }),
  ]
}

/** 一块显示面板；默认 name = id、showNames = true、items 为空 */
export function panel(id, over = {}) {
  return { id, name: id, showNames: true, items: [], ...over }
}

/** 左右两张面板表（默认：左「世界」一块、右「时间」一块） */
export function panelTables(over = {}) {
  return {
    left: [panel('panel-1', { name: '世界', showNames: false, items: ['1.1', '1.2', '1.3'] })],
    right: [panel('panel-2', { name: '时间', items: ['0'] })],
    ...over,
  }
}

/**
 * 一张卡，带 `panels`（可覆盖）。
 *
 * 高度用例要「三块不同自然高度」：`tallPanelItems()` / `midPanelItems()` / `shortPanelItems()`
 * 分别给 9 / 5 / 1 个标量根，渲染出来就是高 / 中 / 矮三块（不依赖文案或像素）。
 */
export function panelCard(over = {}) {
  return {
    schemaVersion: 1,
    id: 'c-panels',
    name: '面板卡',
    state: panelState(),
    prompts: [{ ...OPENING_PROMPT }],
    chain: panelChain(),
    panels: panelTables(),
    ...over,
  }
}

/**
 * 天气结构体卡：阶段 7 那张状态表 + 一根扁平结构体 `5 天气`（自身值 `晴朗`，孩子 `5.1 气温` = 18）。
 *
 * 直接孩子全是标量 ⇒ 渲染成一条记录的扁平容器；面板「天气」选它、`showNames:true`。
 * 这一份只给「扁平结构体的父元素名」那一组判据用（单测与 e2e 共用）。
 */
export function weatherCard(over = {}) {
  return panelCard({
    state: [
      ...panelState(),
      element('5', '天气', 'text', { initial: { '5.0': '晴朗', 5.1: 18 } }),
      element('5.1', '气温', 'integer', { min: -50, max: 60 }),
    ],
    panels: {
      left: [panel('panel-1', { name: '天气', showNames: true, items: ['5'] })],
      right: [],
    },
    ...over,
  })
}

/** 不显示任何面板的卡：`panels` 整格缺失（旧卡 / 手写卡） */
export function panellessCard(over = {}) {
  const card = panelCard(over)
  delete card.panels
  return card
}

/** 高 / 中 / 矮三块面板用的 items（都是**单行标量**，行数不同 ⇒ 自然高度不同） */
export const tallPanelItems = ['1.2', '1.3', '2.1', '2.2', '2.3', '2.5', '2.7', '2.8', '2.9']
export const midPanelItems = tallPanelItems.slice(0, 5)
export const shortPanelItems = tallPanelItems.slice(0, 1)
