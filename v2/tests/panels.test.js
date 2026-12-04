/**
 * 阶段 7 · 显示面板 · 数据 / 三态 / 上限 / 重映射 —— 第 2 关判据。
 *
 * 契约：`.team/leader/2026-12-01/显示面板-契约.md`（下称「契约」）。§2 数据模型 / §2.3 三态 /
 * §2.4 增删排序 / §2.5 状态树变化后的清理 / §2.6 卡片格式 / §6 函数分层 / §8.1 判据。
 *
 * API（契约 §6；实现落别处就改这一行 import）：
 *
 * ```ts
 * // src/core/panels.ts
 * type PanelList = 'left' | 'right'
 * type PanelTri = 'N' | 'C' | 'E'
 * interface DisplayPanel { id: string; name: string; showNames: boolean; items: string[] }
 * interface PanelTables { left: DisplayPanel[]; right: DisplayPanel[] }
 * panelTablesOf(card): PanelTables                   // 缺 panels ⇒ { left: [], right: [] }
 * nextPanelId(tables): string                        // 两张表里未用的最小编号 panel-N
 * addPanel(card, list): { card, panel }              // 追加到该表末尾；满 5 ⇒ E_VALIDATION
 * removePanel(card, panelId): Card                   // 两张表都找
 * reorderPanel(card, sourceId, targetId, placement): Card    // 同一张表内 before/after
 * movePanel(card, panelId, to, index): Card          // 跨表；目标满 5 ⇒ E_VALIDATION
 * panelStateOf(card, panel, code): PanelTri          // §2.3 + §2.3.1 祖先键链 C
 * togglePanelItem(card, panelId, code): Card         // §2.3 点击矩阵（N/C⇒E、E⇒摘自己）
 * effectivePanelRoots(card, panel): string[]         // E 去祖先覆盖，按 code 数字序
 * remapPanels(tables, mapping): PanelTables          // 状态 code 变化时统一重挂
 * ```
 *
 * `remapPanels` 的映射语义（测试钉死，实现照此）：
 *   · `Map<string, string | undefined>`：**键 = 旧 code**；
 *   · 值是新 code；`undefined` = 已删除 / 不合法 ⇒ 从 items 移除；
 *   · **键缺失 = 不合法**（与「映射不到 ⇒ 移除」同义）—— 所以重排 / 删除的调用方要交**全量**映射
 *     （未动的 code 给恒等项，`reorderStateWithMapping` 本来就是全量的）。
 *
 * `panelTablesOf` / `togglePanelItem` 是契约 §6 清单之外、本判据层补的两个职责单一函数：
 *   · `panelTablesOf` 让「缺 panels ⇒ 空表」有一条可断言的入口；
 *   · `togglePanelItem` 让 §2.3 的点击矩阵落在数据层（编辑器只接线）。
 *
 * 这一份只测纯数据；DOM / 渲染 / 预览 / 游戏页归 `panel-render.test.js` 与 e2e 两壳。
 */
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { loadModule } from './support/load.js'
import {
  midPanelItems,
  panel,
  panelCard,
  panellessCard,
  panelTables,
  shortPanelItems,
  tallPanelItems,
} from './support/panels-fixtures.js'

const SRC = join(dirname(fileURLToPath(import.meta.url)), '..', 'src')
const CJK = /[\u4e00-\u9fff]/

const loadPanels = () => loadModule('core/panels.ts', () => import('../src/core/panels.ts'))
const loadSchema = () => loadModule('core/schema.ts', () => import('../src/core/schema.ts'))
const loadStatetree = () => loadModule('core/statetree.ts', () => import('../src/core/statetree.ts'))
const loadCards = () => loadModule('cards.ts', () => import('../src/cards.ts'))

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

/** 断言一次调用被拒：必须抛错、消息是中文、错误码 E_VALIDATION */
function expectRejected(run, note) {
  const error = errorOf(run)
  expect(error, `${note}：必须抛错`).not.toBeNull()
  expect(error.code, `${note}：错误码`).toBe('E_VALIDATION')
  expect(error.message, `${note}：错误消息必须是中文`).toMatch(CJK)
  return error
}

/** `cardIssues` 里与面板有关的第一条（判 E_VALIDATION + 中文） */
function expectIssueRejected(card, note) {
  return loadStatetree().then(({ cardIssues }) => {
    const issues = cardIssues(card)
    const issue = issues.find((item) => item.errorCode === 'E_VALIDATION')
    expect(issue, `${note}：cardIssues 必须报 E_VALIDATION`).toBeTruthy()
    expect(issue.message, `${note}：问题消息必须是中文`).toMatch(CJK)
    return issue
  })
}

/** 一张带 N 块空面板的表（id 取 `panel-<offset+1..>`，两张表用不同 offset 保全局唯一） */
function manyPanels(count, offset = 0) {
  return Array.from({ length: count }, (_, index) => panel(`panel-${offset + index + 1}`))
}

/** 样例卡（每次读盘一份新的） */
function sampleCard() {
  return JSON.parse(readFileSync(join(SRC, 'data', 'sample-card.json'), 'utf8'))
}

describe('卡片数据 / 形状 / 上限（契约 §2.1 / §2.2 / §2.6）', () => {
  it('样例卡的面板表逐字符合新样例：左 1 块、右 3 块；panel-3 带 5.5/4.5 的取等筛选', () => {
    const card = sampleCard()
    expect(card.panels, '样例卡必须带 panels').toBeTruthy()
    expect(card.panels).toEqual({
      left: [{ id: 'panel-1', name: '地图', showNames: false, items: ['1.1.2.2.0', '1.1.2.1'] }],
      right: [
        { id: 'panel-2', name: '时间', showNames: false, items: ['0'] },
        { id: 'panel-4', name: '玩家', showNames: true, items: ['4'] },
        {
          id: 'panel-3',
          name: '场景中的角色',
          showNames: true,
          items: ['5'],
          // 角色面板只显示与玩家同场景的角色（5.5 与 4.5 同源：场景字典 1.1.2.2）
          filter: { source: '5', field: '5.5', equals: { kind: 'state', code: '4.5' } },
        },
      ],
    })
    expect(card.panels.left, '左表恰好 1 块').toHaveLength(1)
    expect(card.panels.right, '右表恰好 3 块').toHaveLength(3)
  })

  it('样例卡的 panels 合法：validateCard 不抛，panelTablesOf 原样读回', async () => {
    const { validateCard } = await loadSchema()
    const { panelTablesOf } = await loadPanels()
    const card = sampleCard()
    expect(() => validateCard(card), '样例卡（含 panels）必须是一张合法卡').not.toThrow()
    expect(panelTablesOf(card)).toEqual(card.panels)
  })

  it('panels 缺失 ⇒ 读成空表；validateCard 照旧合法（旧卡 / 手写卡）', async () => {
    const { validateCard } = await loadSchema()
    const { panelTablesOf } = await loadPanels()
    const card = panellessCard()
    expect(() => validateCard(card), '缺 panels 的卡合法，不迁移、不报错').not.toThrow()
    expect(panelTablesOf(card)).toEqual({ left: [], right: [] })
    expect(panelTablesOf(card).left, '缺省是新的空数组').not.toBeUndefined()
  })

  it('新卡带 panels: { left: [], right: [] }（契约 §2.6）', async () => {
    const { freshCard } = await loadCards()
    expect(freshCard('c-new', '新卡').panels).toEqual({ left: [], right: [] })
  })

  it('左右各 5 块合法；总量 10 块合法', async () => {
    const { validateCard } = await loadSchema()
    const card = panelCard({
      panels: { left: manyPanels(5, 0), right: manyPanels(5, 5) },
    })
    expect(card.panels.left).toHaveLength(5)
    expect(card.panels.right).toHaveLength(5)
    expect(() => validateCard(card), '5 / 5 是上限内的合法卡').not.toThrow()
  })

  /** 每一格都是一条坏形状；`validateCard` 与 `cardIssues` 都必须报 E_VALIDATION */
  const badShapes = [
    ['panels 是数组', { panels: [] }],
    ['panels 缺 right', { panels: { left: [] } }],
    ['panels.left 不是数组', { panels: { left: {}, right: [] } }],
    ['panels 是 null', { panels: null }],
    ['面板不是对象', { panels: { left: [null], right: [] } }],
    ['面板 id 是空串', { panels: { left: [panel('')], right: [] } }],
    ['两张表 id 重复', { panels: { left: [panel('panel-1')], right: [panel('panel-1')] } }],
    ['showNames 不是布尔', { panels: { left: [{ ...panel('panel-1'), showNames: 'yes' }], right: [] } }],
    ['items 不是数组', { panels: { left: [{ ...panel('panel-1'), items: '1.2' }], right: [] } }],
    ['items 里有非字符串', { panels: { left: [{ ...panel('panel-1'), items: [1.2] }], right: [] } }],
    [
      'items 里的 code 不在当前 state',
      { panels: { left: [panel('panel-1', { items: ['9.9'] })], right: [] } },
    ],
    ['左表 6 块', { panels: { left: manyPanels(6, 0), right: [] } }],
    ['右表 6 块', { panels: { left: [], right: manyPanels(6, 0) } }],
    ['总量超过 10（6 + 5）', { panels: { left: manyPanels(6, 0), right: manyPanels(5, 6) } }],
  ]

  for (const [note, over] of badShapes) {
    it(`坏面板形状 ⇒ E_VALIDATION：${note}`, async () => {
      const { validateCard } = await loadSchema()
      const card = panelCard(over)
      expectRejected(() => validateCard(card), note)
      await expectIssueRejected(card, note)
    })
  }
})

describe('id / 增删 / 排序 / 跨表（契约 §2.4）', () => {
  it('nextPanelId：取两张表里未用的最小编号（有洞先补洞）', async () => {
    const { nextPanelId } = await loadPanels()
    const tables = panelTables({
      left: [panel('panel-1'), panel('panel-3')],
      right: [panel('panel-2')],
    })
    expect(nextPanelId(tables), '1 / 2 / 3 都占了 ⇒ panel-4').toBe('panel-4')
    expect(
      nextPanelId(panelTables({ left: [panel('panel-1'), panel('panel-4')], right: [panel('panel-2')] })),
      '2 号空着 ⇒ panel-3',
    ).toBe('panel-3')
    expect(nextPanelId({ left: [], right: [] }), '空表 ⇒ panel-1').toBe('panel-1')
  })

  it('addPanel：插到所选列表末尾、新面板默认字段逐字符合契约、入参不变', async () => {
    const { addPanel } = await loadPanels()
    const { validateCard } = await loadSchema()
    const card = panelCard({ panels: panelTables({ left: [], right: [panel('panel-2')] }) })
    const before = clone(card)

    const { card: next, panel: added } = addPanel(card, 'left')

    expect(next, '成功必须返回一张新卡').not.toBe(card)
    expect(added.id, 'id 取未用的最小编号').toBe('panel-1')
    expect(added).toEqual({ id: 'panel-1', name: '面板 1', showNames: true, items: [] })
    expect(next.panels.left, '新面板插到该列表末尾').toEqual([added])
    expect(next.panels.right, '另一张表一个字不动').toEqual([panel('panel-2')])
    expect(card, '入参卡一个字都不许改').toEqual(before)
    expect(() => validateCard(next), '新增后的卡仍然合法').not.toThrow()

    const second = addPanel(next, 'left')
    expect(second.panel.id, '再新增 ⇒ panel-3（panel-2 在右表）').toBe('panel-3')
    expect(second.card.panels.left.map((item) => item.id)).toEqual(['panel-1', 'panel-3'])
  })

  it('addPanel：panels 缺失 ⇒ 自动补成 { left: [...], right: [] }', async () => {
    const { addPanel } = await loadPanels()
    const card = panellessCard()
    const { card: next, panel: added } = addPanel(card, 'right')
    expect(next.panels).toEqual({ left: [], right: [added] })
    expect(added.id).toBe('panel-1')
  })

  it('addPanel：该表已有 5 块 ⇒ 拒绝（E_VALIDATION），另一张表不受影响', async () => {
    const { addPanel } = await loadPanels()
    const card = panelCard({ panels: { left: manyPanels(5, 0), right: [] } })
    const before = clone(card)
    expectRejected(() => addPanel(card, 'left'), '左表满 5 块再新增')
    expect(card, '被拒之后草稿一个字不动').toEqual(before)
    expect(addPanel(card, 'right').panel.id, '右表不受左表所限').toBe('panel-6')
  })

  it('removePanel：两张表都找得到；入参不变；面板从所在表移除', async () => {
    const { removePanel } = await loadPanels()
    const card = panelCard({
      panels: { left: [panel('panel-1'), panel('panel-2')], right: [panel('panel-3')] },
    })
    const before = clone(card)

    const leftRemoved = removePanel(card, 'panel-2')
    expect(leftRemoved.panels.left.map((item) => item.id)).toEqual(['panel-1'])
    expect(leftRemoved.panels.right.map((item) => item.id)).toEqual(['panel-3'])

    const rightRemoved = removePanel(card, 'panel-3')
    expect(rightRemoved.panels.right).toEqual([])
    expect(rightRemoved.panels.left.map((item) => item.id)).toEqual(['panel-1', 'panel-2'])
    expect(card, '入参卡一个字都不许改').toEqual(before)
  })

  it('reorderPanel：同一张表内 before / after；入参不变；id / name / items 一个字不动', async () => {
    const { reorderPanel } = await loadPanels()
    const card = panelCard({
      panels: {
        left: [
          panel('panel-1', { name: '一', showNames: false, items: ['1.2'] }),
          panel('panel-2'),
          panel('panel-3'),
        ],
        right: [],
      },
    })
    const before = clone(card)
    const ids = (result) => result.panels.left.map((item) => item.id)

    expect(ids(reorderPanel(card, 'panel-3', 'panel-1', 'before')), '把 3 拖到 1 前面').toEqual([
      'panel-3',
      'panel-1',
      'panel-2',
    ])
    expect(ids(reorderPanel(card, 'panel-1', 'panel-3', 'after')), '把 1 拖到 3 后面').toEqual([
      'panel-2',
      'panel-3',
      'panel-1',
    ])
    const moved = reorderPanel(card, 'panel-3', 'panel-1', 'before')
    expect(moved.panels.left[0], '换序不改字段').toEqual(panel('panel-3'))
    expect(card, '入参卡一个字都不许改').toEqual(before)
  })

  it('movePanel：跨表按 index 插入；id / name / items 不变；两张表数量正确', async () => {
    const { movePanel } = await loadPanels()
    const moving = panel('panel-1', { name: '世界', showNames: false, items: ['1.1', '1.2'] })
    const card = panelCard({
      panels: { left: [moving, panel('panel-2')], right: [panel('panel-3')] },
    })
    const before = clone(card)

    const atHead = movePanel(card, 'panel-1', 'right', 0)
    expect(atHead.panels.left.map((item) => item.id)).toEqual(['panel-2'])
    expect(atHead.panels.right.map((item) => item.id)).toEqual(['panel-1', 'panel-3'])
    expect(atHead.panels.right[0], '跨表不改 id / name / items').toEqual(moving)

    const atTail = movePanel(card, 'panel-1', 'right', 1)
    expect(atTail.panels.right.map((item) => item.id)).toEqual(['panel-3', 'panel-1'])
    expect(card, '入参卡一个字都不许改').toEqual(before)
  })

  it('movePanel：目标表已有 5 块 ⇒ 拒绝，源表不动', async () => {
    const { movePanel } = await loadPanels()
    const card = panelCard({
      panels: { left: [panel('panel-1')], right: manyPanels(5, 5) },
    })
    const before = clone(card)
    expectRejected(() => movePanel(card, 'panel-1', 'right', 0), '目标表满 5 块')
    expect(card, '被拒之后源表 / 目标表都不动').toEqual(before)
  })
})

describe('三态 N / C / E（契约 §2.3）', () => {
  it('勾容器 ⇒ 自己 E、所有后代 C；无关元素 N', async () => {
    const { panelStateOf } = await loadPanels()
    const card = panelCard()
    const current = panel('p', { items: ['2'] })

    expect(panelStateOf(card, current, '2')).toBe('E')
    for (const code of ['2.1', '2.2', '2.4', '2.4.1', '2.6', '2.6.1']) {
      expect(panelStateOf(card, current, code), `2 的后代 ${code} 应为 C`).toBe('C')
    }
    expect(panelStateOf(card, current, '1.2')).toBe('N')
    expect(panelStateOf(card, current, '1.1.0')).toBe('N')
  })

  it('只勾 2.2 / 2.6 ⇒ 它们是 E，容器 2 仍是 N（不向上传染）', async () => {
    const { panelStateOf } = await loadPanels()
    const card = panelCard()
    const current = panel('p', { items: ['2.2', '2.6'] })

    expect(panelStateOf(card, current, '2.2')).toBe('E')
    expect(panelStateOf(card, current, '2.6')).toBe('E')
    expect(panelStateOf(card, current, '2'), '父项保持 N，不是半选').toBe('N')
    expect(panelStateOf(card, current, '2.1')).toBe('N')
    expect(panelStateOf(card, current, '2.4')).toBe('N')
  })

  it('N ⇒ E；C ⇒ E；E ⇒ C 或 N；没有 C ⇒ N', async () => {
    const { panelStateOf, togglePanelItem } = await loadPanels()
    const card = panelCard({
      panels: { left: [panel('p', { items: [] })], right: [] },
    })
    const stateOf = (result, code) => panelStateOf(result, result.panels.left[0], code)
    const itemsOf = (result) => result.panels.left[0].items

    const e2 = togglePanelItem(card, 'p', '2')
    expect(stateOf(e2, '2'), 'N ⇒ E').toBe('E')
    expect(itemsOf(e2), '只写显式 E').toEqual(['2'])

    const c21 = togglePanelItem(e2, 'p', '2.1')
    expect(stateOf(c21, '2.1'), 'C ⇒ E（只加自己）').toBe('E')
    expect(itemsOf(c21), 'C ⇒ E 时容器保留').toEqual(['2', '2.1'])

    const backToC = togglePanelItem(c21, 'p', '2.1')
    expect(stateOf(backToC, '2.1'), 'E ⇒ C（祖先仍覆盖）').toBe('C')
    expect(itemsOf(backToC), 'E ⇒ C 是摘自己，不拆容器').toEqual(['2'])

    const removedParent = togglePanelItem(backToC, 'p', '2')
    expect(stateOf(removedParent, '2'), 'E ⇒ N（没有祖先覆盖）').toBe('N')
    expect(itemsOf(removedParent)).toEqual([])

    // 没有 C → N：C 点击只能变 E
    const covered = togglePanelItem(card, 'p', '2')
    const child = togglePanelItem(covered, 'p', '2.2')
    expect(stateOf(child, '2.2')).toBe('E')
    expect(stateOf(togglePanelItem(child, 'p', '2.2'), '2.2'), '再点回到 C，不是 N').toBe('C')
  })

  it('祖先键链 C（§2.3.1）：选深层 1.1.1.2.1 ⇒ 每层键 C、容器仍 N', async () => {
    const { panelStateOf } = await loadPanels()
    const card = panelCard()
    const current = panel('p', { items: ['1.1.1.2.1'] })

    for (const keyCode of ['1.1.0', '1.1.1.0', '1.1.1.2.0']) {
      expect(panelStateOf(card, current, keyCode), `祖先键 ${keyCode} 应为 C`).toBe('C')
    }
    for (const container of ['1.1', '1.1.1', '1.1.1.2']) {
      expect(panelStateOf(card, current, container), `容器 ${container} 仍是 N`).toBe('N')
    }
    expect(panelStateOf(card, current, '1.1.1.2.1'), '选中元素自己 E').toBe('E')
    expect(panelStateOf(card, current, '1.1.1.1'), '同层别的字段不受影响').toBe('N')
  })

  it('祖先键 C 点击 ⇒ E；取消唯一的后代 E 后键回 N', async () => {
    const { panelStateOf, togglePanelItem } = await loadPanels()
    const card = panelCard({
      panels: { left: [panel('p', { items: ['1.1.1.2.1'] })], right: [] },
    })
    const stateOf = (result, code) => panelStateOf(result, result.panels.left[0], code)

    const keyExplicit = togglePanelItem(card, 'p', '1.1.1.2.0')
    expect(stateOf(keyExplicit, '1.1.1.2.0'), '键 C ⇒ E').toBe('E')
    expect(keyExplicit.panels.left[0].items, '键被显式写进 items').toContain('1.1.1.2.0')

    const cleared = togglePanelItem(card, 'p', '1.1.1.2.1')
    expect(cleared.panels.left[0].items, '唯一 E 被取消').toEqual([])
    for (const code of ['1.1.0', '1.1.1.0', '1.1.1.2.0']) {
      expect(stateOf(cleared, code), `没有 E 带出之后 ${code} 回 N`).toBe('N')
    }
  })

  it('嵌套字典里的字段（3.1）也带出直接父字典的键 C（3.0）', async () => {
    const { panelStateOf } = await loadPanels()
    const card = panelCard()
    const current = panel('p', { items: ['3.1'] })
    expect(panelStateOf(card, current, '3.1')).toBe('E')
    expect(panelStateOf(card, current, '3.0')).toBe('C')
    expect(panelStateOf(card, current, '3')).toBe('N')
  })
})

describe('effectivePanelRoots（契约 §3.1 / §3.3 / §8.1-4）', () => {
  it('去掉被祖先容器覆盖的 E；按 code 数字序（10 排在 2 后面）', async () => {
    const { effectivePanelRoots } = await loadPanels()
    const card = panelCard({
      state: [
        ...panelCard().state,
        { code: '10', name: '十', note: '', type: 'text', initial: { 10: '十' } },
      ],
    })
    const current = panel('p', { items: ['10', '2.6', '2.2', '1.1.1.2.1', '2'] })
    expect(effectivePanelRoots(card, current), '2 覆盖 2.2 / 2.6；数字序').toEqual(['1.1.1.2.1', '2', '10'])
  })

  it('父 E + 子 E 同时存在 ⇒ 只留父（渲染去重的数据前提）', async () => {
    const { effectivePanelRoots } = await loadPanels()
    const card = panelCard()
    expect(effectivePanelRoots(card, panel('p', { items: ['2', '2.2'] }))).toEqual(['2'])
    expect(effectivePanelRoots(card, panel('p', { items: ['3', '3.0', '3.5'] }))).toEqual(['3'])
  })

  it('没有有效根 ⇒ 空数组', async () => {
    const { effectivePanelRoots } = await loadPanels()
    expect(effectivePanelRoots(panelCard(), panel('p', { items: [] }))).toEqual([])
  })
})

describe('remapPanels（契约 §2.5）', () => {
  it('重排 / 类型转换导致的 code 移位 ⇒ items 跟着换；面板本身保留', async () => {
    const { remapPanels } = await loadPanels()
    const tables = {
      left: [panel('panel-1', { name: '世界', showNames: false, items: ['2.4', '1.2', '2.4.1'] })],
      right: [panel('panel-2', { items: ['3.1', '1.1.1.2.1'] })],
    }
    const before = clone(tables)
    const mapping = new Map([
      ['2.4', '3'],
      ['2.4.1', '3.1'],
      ['1.2', '1.3'],
      ['3.1', '3.2'],
      ['1.1.1.2.1', '1.1.1.2.2'],
    ])
    const next = remapPanels(tables, mapping)

    expect(next, '必须返回新表').not.toBe(tables)
    expect(next.left, '被删除 / 不合法的项移除；能映射的换成新 code').toEqual([
      panel('panel-1', { name: '世界', showNames: false, items: ['3', '1.3', '3.1'] }),
    ])
    expect(next.right).toEqual([panel('panel-2', { items: ['3.2', '1.1.1.2.2'] })])
    expect(tables, '入参表一个字都不许改').toEqual(before)
  })

  it('映射不到的项移除；items 清空后面板保留，显示层会回退「未选择显示内容」', async () => {
    const { remapPanels } = await loadPanels()
    const tables = { left: [panel('panel-1', { items: ['9.9'] })], right: [] }
    const mapping = new Map()
    const next = remapPanels(tables, mapping)
    expect(next.left, '面板本身不许删').toHaveLength(1)
    expect(next.left[0]).toEqual(panel('panel-1', { items: [] }))
  })

  it('显式 undefined 也等于已删除', async () => {
    const { remapPanels } = await loadPanels()
    const tables = { left: [panel('panel-1', { items: ['1.2', '1.3'] })], right: [] }
    const mapping = new Map([
      ['1.2', '1.2'],
      ['1.3', undefined],
    ])
    expect(remapPanels(tables, mapping).left[0].items).toEqual(['1.2'])
  })

  it('两张表一起重挂；空表原样是空表', async () => {
    const { remapPanels } = await loadPanels()
    const tables = {
      left: [panel('panel-1', { items: ['1.2'] })],
      right: [panel('panel-2', { items: ['2.2'] })],
    }
    const mapping = new Map([
      ['1.2', '1.3'],
      ['2.2', '2.3'],
    ])
    const next = remapPanels(tables, mapping)
    expect(next.left[0].items).toEqual(['1.3'])
    expect(next.right[0].items).toEqual(['2.3'])
  })
})

describe('夹具自检：面板卡 / 高低三块 items 的取值都真的在 state 里', () => {
  it('panelCard 是一张合法卡（validateCard 不抛）', async () => {
    const { validateCard } = await loadSchema()
    expect(() => validateCard(panelCard())).not.toThrow()
  })

  it('高度用例的三组 items 都是已存在的元素 code，且数量 9 / 5 / 1', async () => {
    const card = panelCard()
    const codes = new Set(card.state.map((item) => item.code))
    for (const list of [tallPanelItems, midPanelItems, shortPanelItems]) {
      for (const code of list) expect(codes.has(code), `${code} 必须在 state 里`).toBe(true)
    }
    expect(tallPanelItems).toHaveLength(9)
    expect(midPanelItems).toHaveLength(5)
    expect(shortPanelItems).toHaveLength(1)
  })
})
