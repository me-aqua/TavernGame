/**
 * 阶段 7.5 · 显示面板 · 取等筛选（数据 / 校验）—— 第 2 关判据。
 *
 * 契约：`.team/leader/2026-12-01/面板-总契约.md`（下称「总契约」）§8.1（数据形状）/ §8.3（左侧白名单）/
 * §8.4（右侧白名单 + 类型兼容）/ §8.6（校验）。
 *
 * 落点（判据按这个断言；实现落在别处就改这一份的调用面）：
 *   · `DisplayPanel.filter?: PanelFilter`（`src/core/types.ts`）；
 *   · `validateCard(card)` 抛中文 `E_VALIDATION`；
 *   · `cardIssues(card)` 报同一条 `E_VALIDATION`（保存按钮与 `validateCard` 共用一份清单，
 *     与阶段 7 的 `panelIssues` 同一条路）。
 *
 * 三处「契约没写死、本判据层定下来」的口径（实现照此；要改先改契约）：
 *   1. **「source 已选中」包含「被选中的字段带出来的根」**：样例卡 §9.2 的 `panel-3` 选的是
 *      `3.0/3.1/3.2/3.4/3.5` 五个字段，`filter.source` 却是 `3` —— 若按「source 必须在 items 里」
 *      判，样例卡自己就是坏的。所以口径是：source 是 `items` 里某项的祖先（或自己就在 items 里），
 *      且它是 array / dictionary。**完全不相干**的根（items 里没有它的任何后代）仍然 `E_VALIDATION`。
 *   2. **`filter: null` 是坏形状**（不是「缺省」）：JSON 里 `null` 与「没有这一格」是两回事，
 *      与阶段 7 的 `panels: null` 同一条尺。
 *   3. **`time` 左侧字段在合法卡里不可达**：状态树只许有一个时间元素、且它必须是根 `0`
 *      （`issue.timeUnique` / `issue.timeField`），而 source 必须是集合根 ⇒ 集合里不可能存在时间字段。
 *      所以 `time` 那一半只在**右侧目标**（`equals.state.code = '0'`）与 UI 选择器上判；这一条写在这里，
 *      免得下一班以为漏了。
 */
import { describe, expect, it } from 'vitest'
import { loadModule } from './support/load.js'
import { panel } from './support/panels-fixtures.js'
import { filterCard, literalFilter, stateFilter } from './support/panel-filter-fixtures.js'

const CJK = /[\u4e00-\u9fff]/

const loadSchema = () => loadModule('core/schema.ts', () => import('../src/core/schema.ts'))
const loadIssues = () => loadModule('core/state-issues.ts', () => import('../src/core/state-issues.ts'))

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

/** 一块带筛选的面板（默认选中角色字典根 `3`） */
function panelWith(filter, items = ['3'], over = {}) {
  return panel('panel-1', { items, filter, ...over })
}

/** 一张卡 + 一块面板（右侧空表，判据只关心这一块） */
function cardWith(filter, items = ['3'], over = {}) {
  return filterCard({ panels: { left: [panelWith(filter, items)], right: [] }, ...over })
}

/** 断言一次调用被拒：必须抛错、消息是中文、错误码 E_VALIDATION */
function expectRejected(run, note) {
  const error = errorOf(run)
  expect(error, `${note}：必须抛错`).not.toBeNull()
  expect(error.code, `${note}：错误码`).toBe('E_VALIDATION')
  expect(error.message, `${note}：错误消息必须是中文`).toMatch(CJK)
  return error
}

/** `cardIssues` 里必须有一条 `E_VALIDATION`（中文），且不许冒出别的错误码 */
async function expectIssueRejected(card, note) {
  const { cardIssues } = await loadIssues()
  const issues = cardIssues(card)
  const rejected = issues.filter((issue) => issue.errorCode === 'E_VALIDATION')
  expect(
    rejected.length,
    `${note}：cardIssues 必须报 E_VALIDATION；实际 ${JSON.stringify(issues)}`,
  ).toBeGreaterThan(0)
  expect(
    issues.every((issue) => issue.errorCode === 'E_VALIDATION'),
    `${note}：这张卡除了筛选之外都是合法的，不许冒别的错误码`,
  ).toBe(true)
  expect(rejected[0].message, `${note}：问题消息必须是中文`).toMatch(CJK)
  return rejected[0]
}

describe('合法形状：filter 缺省 / 状态值 / 字面量（总契约 §8.1 / §8.3 / §8.4）', () => {
  it('filter 缺省 ⇒ 合法（旧卡不迁移、不报错）', async () => {
    const { validateCard } = await loadSchema()
    const { cardIssues } = await loadIssues()
    const card = cardWith(undefined)
    expect(() => validateCard(card), '没有 filter 的卡就是阶段 7 的合法卡').not.toThrow()
    expect(cardIssues(card), '干净卡不许冒出问题条目').toEqual([])
  })

  it('状态值筛选：source 3（选中根）/ field 3.4（直接叶子 ref）/ equals 2.7 ⇒ 合法', async () => {
    const { validateCard } = await loadSchema()
    const { cardIssues } = await loadIssues()
    const card = cardWith(stateFilter('3', '3.4', '2.7'))
    expect(() => validateCard(card)).not.toThrow()
    expect(cardIssues(card)).toEqual([])
  })

  it('样例卡那种选法（items 是字段、source 是它们所属的集合根）⇒ 合法', async () => {
    const { validateCard } = await loadSchema()
    const card = cardWith(stateFilter('3', '3.4', '2.7'), ['3.0', '3.1', '3.2', '3.4', '3.5'])
    expect(
      () => validateCard(card),
      'items 里没有 3 本身、但选的都是 3 的字段 ⇒ source 3 仍是「已选中的集合根」',
    ).not.toThrow()
  })

  it('字面量：字典键叶子 3.0 是 text ⇒ 合法', async () => {
    const { validateCard } = await loadSchema()
    expect(() => validateCard(cardWith(literalFilter('3', '3.0', '萨伦')))).not.toThrow()
  })

  it('字面量：enum 3.1 / integer 3.2 都合法（值类型与字段类型一致）', async () => {
    const { validateCard } = await loadSchema()
    expect(() => validateCard(cardWith(literalFilter('3', '3.1', '女')))).not.toThrow()
    expect(() => validateCard(cardWith(literalFilter('3', '3.2', 26)))).not.toThrow()
  })

  it('扁平字典的键叶子 4.0 可以当左侧字段 ⇒ 合法', async () => {
    const { validateCard } = await loadSchema()
    expect(() => validateCard(cardWith(literalFilter('4', '4.0', '微醺'), ['4']))).not.toThrow()
  })

  it('右侧是「单值结构体里的直接标量字段」（2.2 在 2 里、路径唯一）⇒ 合法', async () => {
    const { validateCard } = await loadSchema()
    // 左侧 integer ↔ 右侧 integer：同一张卡里 3.2 与 2.2 都是 integer
    expect(() => validateCard(cardWith(stateFilter('3', '3.2', '2.2')))).not.toThrow()
  })
})

describe('坏形状 ⇒ E_VALIDATION（总契约 §8.6）', () => {
  /** 每一格都是一条坏筛选；`items` 缺省是 `['3']`（左侧来源都选好了） */
  const badFilters = [
    ['filter 不是对象（字符串）', 'x'],
    ['filter 是 null', null],
    ['filter 是数组', []],
    ['filter 是数字', 42],
    ['source 不是字符串', { source: 3, field: '3.4', equals: { kind: 'state', code: '2.7' } }],
    ['source 是空串', { source: '', field: '3.4', equals: { kind: 'state', code: '2.7' } }],
    ['source 不在状态树里', { source: '9', field: '3.4', equals: { kind: 'state', code: '2.7' } }],
    [
      'source 不是集合（enum 1.2）',
      { source: '1.2', field: '1.2', equals: { kind: 'literal', value: '雨' } },
      ['1.2'],
    ],
    [
      'source 不是该面板选中的根',
      { source: '3', field: '3.4', equals: { kind: 'state', code: '2.7' } },
      ['1.2'],
    ],
    ['field 缺省', { source: '3', equals: { kind: 'state', code: '2.7' } }],
    ['field 不是字符串', { source: '3', field: 3.4, equals: { kind: 'state', code: '2.7' } }],
    ['field 不是 source 的直接孩子', { source: '3', field: '1.2', equals: { kind: 'literal', value: '雨' } }],
    [
      'field 是深层字段（3.5.1 在数组里）',
      { source: '3', field: '3.5.1', equals: { kind: 'state', code: '2.7' } },
    ],
    ['field 是数组整体（3.5）', { source: '3', field: '3.5', equals: { kind: 'state', code: '2.7' } }],
    [
      'field 是字典整体（1.1.1）',
      { source: '1.1', field: '1.1.1', equals: { kind: 'literal', value: '醉猫旅店' } },
      ['1.1'],
    ],
    ['equals 缺省', { source: '3', field: '3.4' }],
    ['equals 不是对象', { source: '3', field: '3.4', equals: '2.7' }],
    ['equals.kind 不是 state / literal', { source: '3', field: '3.4', equals: { kind: 'gt', code: '2.7' } }],
    ['equals.state 缺 code', { source: '3', field: '3.4', equals: { kind: 'state' } }],
    ['equals.state.code 不是字符串', { source: '3', field: '3.4', equals: { kind: 'state', code: 27 } }],
    ['equals.literal 缺 value', { source: '3', field: '3.1', equals: { kind: 'literal' } }],
    ['equals.literal 是布尔', { source: '3', field: '3.1', equals: { kind: 'literal', value: true } }],
    ['equals.literal 是对象', { source: '3', field: '3.1', equals: { kind: 'literal', value: {} } }],
    ['equals.literal 是 null', { source: '3', field: '3.1', equals: { kind: 'literal', value: null } }],
    ['左侧 ref 用字面量比', { source: '3', field: '3.4', equals: { kind: 'literal', value: '二楼客房' } }],
    [
      '左侧 enum 与数字字面量类型不匹配',
      { source: '3', field: '3.1', equals: { kind: 'literal', value: 26 } },
    ],
    [
      '左侧 integer 与字符串字面量类型不匹配',
      { source: '3', field: '3.2', equals: { kind: 'literal', value: '26' } },
    ],
    [
      '左侧 text 与数字字面量类型不匹配',
      { source: '3', field: '3.0', equals: { kind: 'literal', value: 26 } },
    ],
    ['右侧不是单值元素（数组 2.4）', { source: '3', field: '3.2', equals: { kind: 'state', code: '2.4' } }],
    ['右侧不是单值元素（字典 1.1）', { source: '3', field: '3.0', equals: { kind: 'state', code: '1.1' } }],
    [
      '右侧是集合内的字段（多值：3.1）',
      { source: '3', field: '3.1', equals: { kind: 'state', code: '3.1' } },
    ],
    [
      '右侧是集合内的 ref（多值：3.4）',
      { source: '3', field: '3.4', equals: { kind: 'state', code: '3.4' } },
    ],
    [
      '右侧是有孩子的容器整体（结构体 2）',
      { source: '3', field: '3.0', equals: { kind: 'state', code: '2' } },
    ],
    ['右侧是 time（0）', { source: '3', field: '3.0', equals: { kind: 'state', code: '0' } }],
    [
      'ref 左右不同源（3.4 → 1.1.1.2 vs 2.8 → 1.4）',
      { source: '3', field: '3.4', equals: { kind: 'state', code: '2.8' } },
    ],
  ]

  for (const [note, filter, items] of badFilters) {
    it(`坏筛选 ⇒ E_VALIDATION：${note}`, async () => {
      const { validateCard } = await loadSchema()
      const card = cardWith(filter, items ?? ['3'])
      expectRejected(() => validateCard(card), note)
      await expectIssueRejected(card, note)
    })
  }
})

describe('校验不许改写入参（总契约 §8.1「过滤是显示时计算」）', () => {
  it('合法筛选：validateCard / cardIssues 跑完，卡一个字都不改', async () => {
    const { validateCard } = await loadSchema()
    const { cardIssues } = await loadIssues()
    const card = cardWith(stateFilter('3', '3.4', '2.7'))
    const before = clone(card)
    validateCard(card)
    cardIssues(card)
    expect(card, '校验不许改入参').toEqual(before)
    expect(card.panels.left[0].filter, 'filter 原样留在卡上（不迁移、不规范化）').toEqual(
      stateFilter('3', '3.4', '2.7'),
    )
  })

  it('坏筛选被拒之后，入参卡也一个字都不改', async () => {
    const { validateCard } = await loadSchema()
    const card = cardWith(literalFilter('3', '3.1', 26))
    const before = clone(card)
    expect(errorOf(() => validateCard(card))).not.toBeNull()
    expect(card).toEqual(before)
  })
})

describe('夹具自检：7.5 的筛选夹具卡本身是一张合法卡', () => {
  it('filterCard() 通过 validateCard，且带 7.5 四处覆盖（2.7 / 2.8 / 3.4 / 3.6）与扁平结构体 5', async () => {
    const { validateCard } = await loadSchema()
    const card = filterCard()
    expect(() => validateCard(card), '夹具坏了要先修夹具，别去猜实现').not.toThrow()
    const element = (code) => card.state.find((item) => item.code === code)
    expect(element('2.7').refSource, '玩家 2.7 是场景引用').toBe('1.1.1.2')
    expect(element('2.8').refSource, '2.8 是另一个引用源（判 ref 同源）').toBe('1.4')
    expect(element('3.4').name, '角色 3.4 是「当前场景」').toBe('当前场景')
    expect(element('3.4').refSource).toBe('1.1.1.2')
    expect(element('3.6').refFields, '3.6 只投影场景名').toEqual(['1.1.1.2.0'])
    expect(element('5').type, '根 5 是扁平结构体（text + 两个标量孩子）').toBe('text')
    expect(element('5.1').type).toBe('text')
    expect(element('5.2').type).toBe('integer')
  })

  it('面板夹具 helper 产出的 filter 与契约 §8.1 逐字同形', () => {
    expect(stateFilter('3', '3.4', '2.7')).toEqual({
      source: '3',
      field: '3.4',
      equals: { kind: 'state', code: '2.7' },
    })
    expect(literalFilter('3', '3.1', '女')).toEqual({
      source: '3',
      field: '3.1',
      equals: { kind: 'literal', value: '女' },
    })
  })
})
