/**
 * 拖拽排序那一票的夹具卡（e2e 与「可绿性自检」共用这一份，不各写一份）。
 *
 * 形状（所有名字都是 ASCII 记号：判据不钉本地化文案）：
 *
 * ```text
 * 0 时间
 * 1 世界（object）        initial: 1.1.0 / 1.1.1.0 / 1.1.1.1 / 1.1.2 / 1.1.3 / 1.2 / 1.3 / 1.4
 *   1.1 区域（enum，自身值）
 *     1.1.1 地点（text，带孩子 —— 被拖时子树要一起重编号）
 *       1.1.1.1 招牌（text）
 *     1.1.2 传闻（text）
 *     1.1.3 风向（text）
 *   1.2 天气（enum）
 *   1.3 氛围（text）
 *   1.4 状态（array）     1.4.1 名称 / 1.4.2 描述
 * 2 玩家（object）        initial: 2.1.0 / 2.1.1 / 2.2 / 2.6
 *   2.1 名字（text，带孩子）
 *     2.1.1 昵称（text）
 *   2.2 体力（integer）
 *   2.6 当前状态（array）
 *     2.6.1 来源（ref → 1.4，投影 1.4.1 + 1.4.2，筛选 1.4.2 = WARM）
 *     2.6.2 严重程度（enum）
 * ```
 *
 * 链 `check` 的 `reads` / `writable` 各挂一个会被重编号的 code，`2.6.1` 的 `refSource` 指向顶层数组 `1.4` ——
 * 于是「同父换序」量 `reads` / `writable`，「根换序」量 `refSource` / `refFields` / `refFilter.field`。
 */
import { TIME_VALUE, element, holidaysOf, node, v5Card } from '../../tests/support/state-fixtures.js'

export const DRAG_CARD_ID = 'c-drag'

export function dragCard() {
  return v5Card({
    id: DRAG_CARD_ID,
    name: 'drag card',
    state: [
      element('0', 'time', {
        name: 'time',
        timeMode: 'year-minute',
        initial: { ...TIME_VALUE },
        holidays: holidaysOf(),
      }),
      element('1', 'object', {
        name: 'world',
        initial: {
          '1.1.0': 'A1',
          '1.1.1.0': 'SITE_X',
          '1.1.1.1': 'SIGN',
          '1.1.2': 'RUMOR',
          '1.1.3': 'WIND',
          1.2: 'RAIN',
          1.3: 'STILL',
          1.4: [{ id: 'id_1', '1.4.1': 'LABEL_ONE', '1.4.2': 'WARM' }],
        },
      }),
      element('1.1', 'enum', { name: 'region', values: ['A1', 'A2'] }),
      element('1.1.1', 'text', { name: 'site' }),
      element('1.1.1.1', 'text', { name: 'sign' }),
      element('1.1.2', 'text', { name: 'rumor' }),
      element('1.1.3', 'text', { name: 'wind' }),
      element('1.2', 'enum', { name: 'weather', values: ['SUN', 'RAIN'] }),
      element('1.3', 'text', { name: 'air' }),
      element('1.4', 'array', { name: 'status' }),
      element('1.4.1', 'text', { name: 'label' }),
      element('1.4.2', 'text', { name: 'desc' }),
      element('2', 'object', {
        name: 'player',
        initial: {
          '2.1.0': 'HERO',
          '2.1.1': 'NICK',
          2.2: 80,
          2.6: [{ id: 'id_1', '2.6.1': 'id_1', '2.6.2': 'LIGHT' }],
        },
      }),
      element('2.1', 'text', { name: 'name' }),
      element('2.1.1', 'text', { name: 'nick' }),
      element('2.2', 'integer', { name: 'stamina', min: 0, max: 100, stepMin: 1, stepMax: 10 }),
      element('2.6', 'array', { name: 'statuses' }),
      element('2.6.1', 'ref', {
        name: 'source',
        refSource: '1.4',
        refFields: ['1.4.1', '1.4.2'],
        refFilter: { field: '1.4.2', value: 'WARM' },
        min: 1,
        max: 1,
      }),
      element('2.6.2', 'enum', { name: 'severity', values: ['LIGHT', 'HEAVY'] }),
    ],
    chain: [
      node('time', 'time', { writable: ['0'] }),
      node('check', 'normal', { reads: ['1.1.1', '1.1.1.1', '1.4.1'], writable: ['1.1.2', '1.4'] }),
      node('output', 'output', { reads: ['pr1'], readsUpstream: ['check'], historyTurns: 3 }),
    ],
    prompts: [
      { id: 'opening', title: 'opening', body: '' },
      { id: 'pr1', title: 'tone', body: 'BODY_ONE' },
      { id: 'pr2', title: 'style', body: 'BODY_TWO' },
    ],
  })
}
