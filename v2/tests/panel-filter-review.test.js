/**
 * 阶段 7.5 · 独立评审回归判据（复审 P1-1 / P1-2 / P2-C）—— 第 2 关判据。
 *
 * 来源：`.team/review/2026-12-01/复审-面板.md`（判词 🟠 打回 · 修）。
 * 每条都要能单独翻面：P1-1 / P1-2 落回冻结的 `509ec4d` 副本会红；P2-C 的实现在 `509ec4d` 已有，
 * 靠**反向注入**（remap 忽略映射 + 取消勾选不摘筛选）证明它会红（读数见判据记录 §十）。
 *
 *   · **P1-1**：换一次类型之后，筛选可能整块不成立（两侧类型不兼容 / 来源不再是集合根 /
 *     字段不再是直接叶子）。它必须在**同一次重挂**里被摘掉，而不是留给保存去拦。
 *     路径与编辑器同一条：`setElementTypeWithMapping` → `useEditorPanels.remapForState`；
 *     判据落在「重挂后的卡」上：`filter` 整格不见、`validateCard` 不抛、`cardIssues` 为空、
 *     面板本身（items）保留。
 *   · **P1-2**：`filter.source` 比面板选中的根更深时，祖先容器在每一层都先建了分组草稿；
 *     被筛掉的记录必须在模型里整块剪掉，否则玩家看到一屏**空标题**。
 *     判据：模型里没有 `children` 为空的分组；0 命中恰好收敛成一个 `{ kind: 'empty' }`（渲染成「无」）。
 *   · **P2-C**：`remapPanels` 的筛选重挂（source / field / equals.code 一起换码；缺一段 ⇒ 整块摘掉）
 *     与 `togglePanelItem` 取消勾选来源时**同一次更新**摘筛选 —— 三层里原先一条判据都没有。
 *
 * 契约：`.team/leader/2026-12-01/面板-总契约.md` §5.4（映射不到 / 失效项静默清理，不阻塞）·
 * §3.1（容器自己与孩子都空 ⇒ 「无」，不要只留空标题）· §8.1（过滤是显示时计算）· §8.5（勾选联动）。
 */
import { describe, expect, it } from 'vitest'
import { ref } from 'vue'
import { loadModule } from './support/load.js'
import { panel } from './support/panels-fixtures.js'
import { filterCard, literalFilter, stateFilter } from './support/panel-filter-fixtures.js'

const loadPanels = () => loadModule('core/panels.ts', () => import('../src/core/panels.ts'))
const loadStatetree = () => loadModule('core/statetree.ts', () => import('../src/core/statetree.ts'))
const loadSchema = () => loadModule('core/schema.ts', () => import('../src/core/schema.ts'))
const loadIssues = () => loadModule('core/state-issues.ts', () => import('../src/core/state-issues.ts'))
const loadConvert = () => loadModule('core/state-convert.ts', () => import('../src/core/state-convert.ts'))
const loadEditorPanels = () =>
  loadModule('composables/useEditorPanels.ts', () => import('../src/composables/useEditorPanels.ts'))

/** 深拷贝：判「入参一个字都没改」用 */
const clone = (value) => JSON.parse(JSON.stringify(value))

/** 一张卡：左表一块带筛选的「主要角色」（选集合根 `3`），右表空 */
function cardWithFilter(filter) {
  return filterCard({
    panels: { left: [panel('panel-1', { name: '主要角色', items: ['3'], filter })], right: [] },
  })
}

/**
 * 走编辑器那条路做一次「换类型 → 重挂」：`setElementTypeWithMapping` 给新卡与全量映射，
 * `remapForState` 把两张面板表补上（与 `EditorPage.applyRetype` 同一个调用面）。
 * `update` 一被调用就红：这一步只算新卡，写回撤销栈是页面的事。
 */
async function retypeForEditor(card, code, type) {
  const { setElementTypeWithMapping } = await loadConvert()
  const { useEditorPanels } = await loadEditorPanels()
  const { card: converted, mapping } = setElementTypeWithMapping(card, code, type)
  const composable = useEditorPanels({
    current: () => converted,
    update: () => {
      throw new Error('remapForState 只算新卡，不许自己写回（一次 updateCard 由页面发起）')
    },
    selected: ref('panel-1'),
    clearOthers: () => {},
    fail: (cause) => {
      throw cause
    },
  })
  return { next: composable.remapForState(converted, mapping), converted, mapping }
}

/** 递归展开模型节点（`group` / `record` 的 children 才是 PanelNode） */
function allNodes(nodes) {
  const out = []
  for (const node of nodes) {
    out.push(node)
    if (node.kind === 'group' || node.kind === 'record') out.push(...allNodes(node.children))
  }
  return out
}

/** 模型里所有分组节点（祖先键链：区域 / 地点 / 场景） */
function groupsOf(nodes) {
  return allNodes(nodes).filter((node) => node.kind === 'group')
}

/** 卡片初始值树（与编辑器预览 / 游戏页同一份入口） */
async function treeOf(card) {
  const { initialTreeOf } = await loadStatetree()
  return clone(initialTreeOf(card))
}

describe('P1-1 换类型之后，不成立的筛选当场摘掉（复审 P1-1 · 总契约 §5.4）', () => {
  it('目标 2.7 ref→text：filter 整格摘掉，validateCard 不抛、cardIssues 为空、面板本身保留', async () => {
    const card = cardWithFilter(stateFilter('3', '3.4', '2.7'))
    // 前提：这条判据只有在「筛选本来合法、且这次转换不换 code」时才有咬合力
    expect(card.panels.left[0].filter, '前提：卡上带着一块筛选').toEqual(stateFilter('3', '3.4', '2.7'))

    const { next, converted, mapping } = await retypeForEditor(card, '2.7', 'text')
    expect(converted.state.find((element) => element.code === '2.7').type, '前提：类型真的换了').toBe('text')
    expect(mapping.get('2.7'), '前提：code 没变（否则旧的 remap 也能摘掉，判据咬不住 P1-1）').toBe('2.7')

    const saved = next.panels.left[0]
    expect(saved.items, '面板本身保留，只摘筛选').toEqual(['3'])
    expect(saved.filter, '重挂后这块筛选两侧类型不兼容 ⇒ 必须整格摘掉').toBeUndefined()
    expect(Object.keys(saved), '卡上不许留 filter 键').not.toContain('filter')

    const { validateCard } = await loadSchema()
    const { cardIssues } = await loadIssues()
    expect(() => validateCard(next), '摘掉筛选之后这张卡必须能过形状校验').not.toThrow()
    expect(cardIssues(next), '保存清单也不许再报这条面板问题').toEqual([])

    expect(card.panels.left[0].filter, '入参卡不许被就地改').toEqual(stateFilter('3', '3.4', '2.7'))
  })

  it('字段 3.4 ref→text：同样摘掉（不是只复查 equals.code 那一格）', async () => {
    const card = cardWithFilter(stateFilter('3', '3.4', '2.7'))
    const { next, converted, mapping } = await retypeForEditor(card, '3.4', 'text')
    expect(converted.state.find((element) => element.code === '3.4').type).toBe('text')
    expect(mapping.get('3.4'), '前提：字段 code 没变，失效的是它的类型').toBe('3.4')

    expect(next.panels.left[0].items).toEqual(['3'])
    expect(next.panels.left[0].filter).toBeUndefined()

    const { validateCard } = await loadSchema()
    const { cardIssues } = await loadIssues()
    expect(() => validateCard(next)).not.toThrow()
    expect(cardIssues(next)).toEqual([])
  })

  it('与筛选无关的类型变化：筛选照样保留（别把「重挂时一律删筛选」当成修法）', async () => {
    const card = cardWithFilter(stateFilter('3', '3.4', '2.7'))
    const { next } = await retypeForEditor(card, '2.2', 'text')
    expect(next.state.find((element) => element.code === '2.2').type).toBe('text')

    expect(next.panels.left[0].filter, '3.4 / 2.7 都没动 ⇒ 筛选仍然成立').toEqual(
      stateFilter('3', '3.4', '2.7'),
    )
    const { validateCard } = await loadSchema()
    const { cardIssues } = await loadIssues()
    expect(() => validateCard(next)).not.toThrow()
    expect(cardIssues(next)).toEqual([])
  })
})

describe('P1-2 深层来源筛空之后，不留空标题（复审 P1-2 · 总契约 §3.1）', () => {
  /** 面板选的是场景里的两个**字段**（根 `1.1.1.2` 比选中项更深，只被祖先键链带出） */
  function deepScenePanel(filter) {
    return panel('panel-1', { items: ['1.1.1.2.0', '1.1.1.2.1'], filter })
  }

  it('只命中一个嵌套分支：没有 children 为空的 group，祖先标题只留命中的那一支', async () => {
    const card = filterCard()
    const current = deepScenePanel(literalFilter('1.1.1.2', '1.1.1.2.0', '二楼客房'))
    // 前提：这是复审点名的「来源比选中的根更深」那种选法
    expect(current.items).not.toContain('1.1.1.2')

    const { renderPanelModel } = await loadPanels()
    const model = renderPanelModel(card, current, await treeOf(card))

    expect(
      groupsOf(model.nodes).filter((node) => node.children.length === 0),
      '被筛掉的区域 / 地点 / 场景不许留成空标题',
    ).toEqual([])
    expect(
      groupsOf(model.nodes).map((node) => node.keyValue),
      '祖先键链只留命中的那一支（晨风镇 → 醉猫旅店）；场景是扁平容器，不是第三个分组',
    ).toEqual(['晨风镇', '醉猫旅店'])
    const scene = allNodes(model.nodes).find((node) => node.code === '1.1.1.2')
    expect(scene.kind, '场景与选容器同形：扁平容器').toBe('columns')
    expect(scene.records.map((record) => record.key)).toEqual(['二楼客房'])
    expect(scene.records[0].fields, '命中记录的非键字段照常渲染').toEqual([
      { code: '1.1.1.2.1', name: '描述', value: '走廊尽头那间，窗子关不严。' },
    ])

    const serialized = JSON.stringify(model)
    expect(serialized, '没命中的地点整块不许出现').not.toContain('萨伦铁匠铺')
    expect(serialized, '没命中的区域整块不许出现').not.toContain('镇郊')
  })

  it('0 命中：整个模型恰好一个 { kind: "empty" }，一个 group 都不留（渲染成「无」）', async () => {
    const card = filterCard()
    const current = deepScenePanel(literalFilter('1.1.1.2', '1.1.1.2.0', '不存在的地方'))

    const { renderPanelModel } = await loadPanels()
    const model = renderPanelModel(card, current, await treeOf(card))

    const nodes = allNodes(model.nodes)
    expect(nodes, '0 命中收敛成一条占位，不是一屏空标题').toHaveLength(1)
    expect(nodes[0].kind, '占位必须是「无」那一格（empty），不是 group / record').toBe('empty')
    expect(groupsOf(model.nodes), '模型里不许再有分组节点').toEqual([])
    expect(model.empty, '「筛掉了」不是「没选内容」').toBe(false)
  })
})

describe('P2-C remapPanels / togglePanelItem 的筛选联动（复审 P2-C · 总契约 §5.4 / §8.5）', () => {
  it('全量映射：source / field / equals.code 一起换成新码', async () => {
    const tables = {
      left: [panel('panel-1', { items: ['3', '3.4'], filter: stateFilter('3', '3.4', '2.7') })],
      right: [],
    }
    const mapping = new Map([
      ['3', '4'],
      ['3.4', '4.4'],
      ['2.7', '2.8'],
    ])

    const { remapPanels } = await loadPanels()
    const next = remapPanels(tables, mapping)

    expect(next.left[0].items, 'items 与筛选走同一张映射').toEqual(['4', '4.4'])
    expect(next.left[0].filter, '筛选三段都得换码').toEqual(stateFilter('4', '4.4', '2.8'))
    expect(tables.left[0].filter, '入参表不许被就地改').toEqual(stateFilter('3', '3.4', '2.7'))
  })

  it('映射缺一段（键缺失 / 值为 undefined）⇒ 整块筛选摘掉，面板保留', async () => {
    const tables = {
      left: [panel('panel-1', { items: ['3', '3.4'], filter: stateFilter('3', '3.4', '2.7') })],
      right: [],
    }
    const { remapPanels } = await loadPanels()

    const missingField = remapPanels(tables, new Map([['3', '3']]))
    expect(missingField.left[0], '缺字段那一格 ⇒ 整块筛选不见').toEqual(panel('panel-1', { items: ['3'] }))
    expect(Object.keys(missingField.left[0])).not.toContain('filter')

    const droppedSource = remapPanels(
      tables,
      new Map([
        ['3', undefined],
        ['3.4', '3.4'],
        ['2.7', '2.7'],
      ]),
    )
    expect(droppedSource.left[0].filter, '来源被删掉（值为 undefined）⇒ 整块筛选摘掉').toBeUndefined()
  })

  it('togglePanelItem 取消勾选来源：同一次更新的返回卡里筛选已经不在', async () => {
    const card = cardWithFilter(stateFilter('3', '3.4', '2.7'))

    const { togglePanelItem } = await loadPanels()
    const next = togglePanelItem(card, 'panel-1', '3')

    const saved = next.panels.left[0]
    expect(saved.items, '取消勾选来源 ⇒ items 为空').toEqual([])
    expect(saved.filter, '来源不再是已选集合根 ⇒ 同一次更新里摘掉（不留给保存）').toBeUndefined()
    expect(Object.keys(saved)).not.toContain('filter')
    expect(card.panels.left[0].filter, '入参卡不许被就地改').toEqual(stateFilter('3', '3.4', '2.7'))
  })

  it('取消勾选别的项：筛选不动（摘筛选只跟来源有关）', async () => {
    const card = filterCard({
      panels: {
        left: [panel('panel-1', { items: ['3', '1.2'], filter: stateFilter('3', '3.4', '2.7') })],
        right: [],
      },
    })

    const { togglePanelItem } = await loadPanels()
    const saved = togglePanelItem(card, 'panel-1', '1.2').panels.left[0]

    expect(saved.items).toEqual(['3'])
    expect(saved.filter, '来源 3 还在 ⇒ 筛选照旧').toEqual(stateFilter('3', '3.4', '2.7'))
  })
})
