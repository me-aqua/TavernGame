/**
 * 阶段 7 · 显示面板 · 渲染模型（纯数据）—— 第 2 关判据。
 *
 * 契约：`.team/leader/2026-12-01/显示面板-契约.md` §3（渲染规则）、§5.1.3（响应式）、
 * §6（`renderPanelModel` 只做模型：行 / 块 / 列 / labels / values，不碰 DOM / CSS）、§8.2。
 *
 * API（契约 §6；实现落别处就改这一行 import）：
 *
 * ```ts
 * // src/core/panels.ts
 * renderPanelModel(card, panel, tree, options?: { width?: number }): PanelModel
 *
 * interface PanelModel {
 *   panelId: string
 *   name: string            // panel.name 原样（渲染层负责空串回退「面板」）
 *   showNames: boolean      // 名字留在节点里，渲染层按这一格决定显不显示
 *   empty: boolean          // 没有有效根 ⇒ true（渲染层显示「未选择显示内容」）
 *   nodes: PanelNode[]
 * }
 *
 * type PanelNode =
 *   | { kind: 'field'; code: string; name: string; value: string }              // 标量：一行
 *   | { kind: 'record'; code: string; name: string; key?: string; keyName?: string; own?: string;
 *       children: PanelNode[] }                                                 // 嵌套容器：每条记录一块
 *   | { kind: 'columns' | 'stacked'; code: string; name: string; minWidth: number; recordWidth: number;
 *       records: { key?: string; keyName?: string; own?: string; ownName?: string;
 *                  fields: { code: string; name: string; value: string }[] }[] } // 扁平容器：宽=列 / 窄=块
 *   | { kind: 'group'; keyName: string; keyValue: string; children: PanelNode[] } // 祖先键链分组
 *   | { kind: 'empty'; code: string; name: string }                            // 空数组 / 空字典
 * ```
 *
 * 四处对契约的实现口径（测试钉死，实现照此）：
 *   1. **宽度输入**：`options.width` 是**可用内容宽度（px）**；不传 = 宽态（`columns`）。
 *      扁平节点的 `minWidth` = **整行**记录并排所需的最小宽度（估算口径不变）；
 *      `recordWidth` = **最宽一条记录**单独成行所需的宽度（同一把尺，含容器内边距）。
 *      `width >= recordWidth` ⇒ `columns`（渲染层 `flex-wrap: wrap` 换行）；`width < recordWidth` ⇒ `stacked`。
 *      同一条扁平容器在两种宽度下 `records` / `minWidth` / `recordWidth` 逐字相同（只换形态，不换数据）。
 *   2. **祖先键链分组**：深层标量的根按字典祖先链分组（区域 → 地点 → 场景）；同一条记录下的
 *      多个选中字段合并进同一个组（不重复写祖先键），不同区域不串组。
 *      嵌套容器的键 `<D>.0` 也按这条走（容器有嵌套孩子 ⇒ 不压平）。
 *   3. **值一律是字符串**：数字 `String(value)`；时间按 `formatTime`（与编辑器当前值 / 提示词同一份）；
 *      引用给投影文字（字典源先键值、再投影字段，与 `ref-support.rowTextOf` 同口径，不出现裸 id）；
 *      缺值 `—`。`showNames` 只决定渲染层显不显示 `name`，模型里 `name` 永远在。
 *   4. **只勾扁平容器的键**：`<D>.0`（不带内容字段）与选容器同一形状 —— 每条记录一列 / 一块、
 *      键值是记录头、内容字段为空；有嵌套孩子的容器仍按第 2 条分组。
 *
 * 渲染模型只做数据；DOM / CSS / 实时切换 / 水填高度归 e2e（`panel-display.spec.js`）。
 */
import { describe, expect, it } from 'vitest'
import { loadModule } from './support/load.js'
import { literalFilter } from './support/panel-filter-fixtures.js'
import { panel, panelCard } from './support/panels-fixtures.js'

const loadPanels = () => loadModule('core/panels.ts', () => import('../src/core/panels.ts'))
const loadStatetree = () => loadModule('core/statetree.ts', () => import('../src/core/statetree.ts'))

/** 深拷贝：判「入参一个字都没改」用 */
const clone = (value) => JSON.parse(JSON.stringify(value))

/** 卡片初始值树（渲染判据的输入） */
async function treeOf(card) {
  const { initialTreeOf } = await loadStatetree()
  return initialTreeOf(card)
}

/** 递归展开所有节点（含 records 里的字段不再是 PanelNode，只走 children） */
function allNodes(nodes) {
  const out = []
  for (const node of nodes) {
    out.push(node)
    if (node.kind === 'record' || node.kind === 'group') out.push(...allNodes(node.children))
  }
  return out
}

/** 按 code 找节点（required 时找不到就抛，失败信息点名 code） */
function nodeOf(model, code) {
  const found = allNodes(model.nodes).find((node) => node.code === code)
  expect(found, `模型里必须有 code=${code} 的节点`).toBeTruthy()
  return found
}

/** 渲染模型的薄壳：默认用卡片的初始值树 */
async function modelOf(currentPanel, { card = panelCard(), tree, width } = {}) {
  const { renderPanelModel } = await loadPanels()
  const values = tree ?? (await treeOf(card))
  return renderPanelModel(card, currentPanel, values, width === undefined ? undefined : { width })
}

/** 一条扁平记录的「值排排座」文本：`面包 · 3`（判据不依赖渲染层的分隔符，自己拼） */
const recordValues = (record) => record.fields.map((field) => field.value).join(' · ')

describe('标量 / showNames（契约 §3.1 / §3.6 / §8.2-1）', () => {
  it('标量根 ⇒ 一行 field；名字留在节点里，showNames 只是模型上的一格', async () => {
    const shown = await modelOf(panel('p', { showNames: true, items: ['1.2'] }))
    expect(shown.showNames).toBe(true)
    expect(shown.nodes).toHaveLength(1)
    expect(shown.nodes[0]).toEqual({ kind: 'field', code: '1.2', name: '天气', value: '雨' })

    const hidden = await modelOf(panel('p', { showNames: false, items: ['1.2'] }))
    expect(hidden.showNames, 'showNames 原样带到模型').toBe(false)
    expect(hidden.nodes, '模型不替渲染层删名字').toEqual(shown.nodes)
  })

  it('时间根也是标量：值按 formatTime（与编辑器 / 提示词同一份）', async () => {
    const { formatTime } = await loadStatetree()
    const card = panelCard()
    const tree = await treeOf(card)
    const model = await modelOf(panel('p', { showNames: true, items: ['0'] }), { card, tree })
    expect(model.nodes[0].kind).toBe('field')
    expect(model.nodes[0].name).toBe('时间')
    expect(model.nodes[0].value).toBe(formatTime(tree['0'], 'year-minute'))
    expect(model.nodes[0].value, '时间不是 [object Object]').not.toContain('[object')
  })
})

describe('嵌套容器（契约 §3.1 / §3.2 / §8.2-2）', () => {
  it('1.1 → 1.1.1 → 1.1.1.2：每条记录一块，块里带键值（区域 / 地点）', async () => {
    const model = await modelOf(panel('p', { showNames: true, items: ['1.1'] }))
    expect(model.nodes, '两个区域 ⇒ 两块').toHaveLength(2)

    const [first, second] = model.nodes
    expect(first).toMatchObject({
      kind: 'record',
      code: '1.1',
      name: '区域',
      keyName: '区域',
      key: '晨风镇',
    })
    expect(second).toMatchObject({ kind: 'record', key: '镇郊' })

    const locations = first.children.filter((node) => node.kind === 'record')
    expect(
      locations.map((node) => node.key),
      '地点按键值升序',
    ).toEqual(['萨伦铁匠铺', '醉猫旅店'])
    expect(locations[0].name).toBe('地点')

    const tavern = locations.find((node) => node.key === '醉猫旅店')
    const tavernField = tavern.children.find((node) => node.code === '1.1.1.1')
    expect(tavernField).toMatchObject({ kind: 'field', name: '描述', value: '壁炉一直烧着，木地板有点潮。' })

    const scenes = tavern.children.find((node) => node.code === '1.1.1.2')
    expect(scenes.kind, '场景字典的直接孩子全是标量 ⇒ 扁平容器').toBe('columns')
    expect(scenes.name).toBe('场景')
    expect(
      scenes.records.map((record) => record.key),
      '场景按键值升序',
    ).toEqual(['二楼客房', '旅店大堂'])
    expect(scenes.records[1].fields).toEqual([
      { code: '1.1.1.2.1', name: '描述', value: '几张旧桌子，靠门那张空着。' },
    ])
  })

  it('嵌套容器在窄宽度下不会变成 stacked（只有扁平容器响应式）', async () => {
    const wide = await modelOf(panel('p', { items: ['1.1'] }), { width: 1200 })
    const scene = allNodes(wide.nodes).find((node) => node.code === '1.1.1.2')
    // 窄宽度取「一条场景记录都放不下」那一档（整行放不下只是换行，不是 stacked）
    const narrow = await modelOf(panel('p', { items: ['1.1'] }), { width: scene.recordWidth - 1 })
    const records = (model) => allNodes(model.nodes).filter((node) => node.kind === 'record')
    expect(records(narrow), '记录块的数量不随宽度改').toHaveLength(records(wide).length)
    expect(records(narrow).length).toBeGreaterThan(0)
    expect(scene.kind, '宽态场景是 columns').toBe('columns')
    expect(scene.recordWidth, '扁平场景要给出「一条记录」的阈值').toBeGreaterThan(0)
    expect(
      allNodes(narrow.nodes).find((node) => node.code === '1.1.1.2').kind,
      '窄于 recordWidth ⇒ 场景退成 stacked（嵌套记录块本身不响应）',
    ).toBe('stacked')
  })
})

describe('扁平容器：宽态每条记录一列、窄态每条记录一块（契约 §3.1 / §3.4 / §8.2-3/7/9）', () => {
  it('数组 2.4：三条记录、每条一列；列内字段同排；没有 #n、没有 key', async () => {
    const model = await modelOf(panel('p', { showNames: false, items: ['2.4'] }))
    const flat = nodeOf(model, '2.4')
    expect(flat.kind, '不传宽度 = 宽态 columns').toBe('columns')
    expect(flat.name).toBe('背包')
    expect(flat.minWidth, '必须给出并排所需的最小宽度').toBeGreaterThan(0)
    expect(flat.records).toHaveLength(3)
    expect(flat.records.map(recordValues), '面包 · 3 / 匕首 · 1 / 银币 · 12').toEqual([
      '面包 · 3',
      '匕首 · 1',
      '银币 · 12',
    ])
    for (const record of flat.records) {
      expect(record.key, '数组不显示序号 / 列头').toBeUndefined()
      expect(
        record.fields.map((field) => field.name),
        '字段按 code 数字序',
      ).toEqual(['物品', '数量'])
    }
    expect(JSON.stringify(model), '数组不出现 #1 / #2').not.toMatch(/#\d/)
  })

  it('整行放不下 ⇒ 仍是一列列（换行）；窄于最宽一条 ⇒ stacked；records 内容一个字不变', async () => {
    const wide = await modelOf(panel('p', { items: ['2.4'] }))
    const flatWide = nodeOf(wide, '2.4')
    expect(flatWide.recordWidth, '扁平容器要给出「一条记录」的阈值').toBeGreaterThan(0)
    expect(flatWide.recordWidth, '一条记录必须比整行窄').toBeLessThan(flatWide.minWidth)

    const wrapped = await modelOf(panel('p', { items: ['2.4'] }), { width: flatWide.minWidth - 1 })
    const flatWrapped = nodeOf(wrapped, '2.4')
    expect(flatWrapped.kind, '整行放不下只是换行，不是每条一块').toBe('columns')
    expect(flatWrapped.records, '换形态不换数据').toEqual(flatWide.records)

    const stacked = await modelOf(panel('p', { items: ['2.4'] }), { width: flatWide.recordWidth - 1 })
    const flatNarrow = nodeOf(stacked, '2.4')
    expect(flatNarrow.kind, '窄于最宽一条 ⇒ 退成 stacked').toBe('stacked')
    expect(flatNarrow.minWidth).toBe(flatWide.minWidth)
    expect(flatNarrow.recordWidth).toBe(flatWide.recordWidth)
    expect(flatNarrow.records, '换形态不换数据').toEqual(flatWide.records)

    const exact = await modelOf(panel('p', { items: ['2.4'] }), { width: flatWide.recordWidth })
    expect(nodeOf(exact, '2.4').kind, '恰好等于 recordWidth ⇒ 仍然并排').toBe('columns')
    const exactTotal = await modelOf(panel('p', { items: ['2.4'] }), { width: flatWide.minWidth })
    expect(nodeOf(exactTotal, '2.4').kind, '恰好等于 minWidth ⇒ 仍然并排').toBe('columns')
  })

  it('扁平字典 4：键值当列头（showNames=false 也在模型里）；条目按键值升序', async () => {
    const model = await modelOf(panel('p', { showNames: false, items: ['4'] }))
    const flat = nodeOf(model, '4')
    expect(flat.kind).toBe('columns')
    expect(
      flat.records.map((record) => record.key),
      '受伤 / 微醺 / 潮湿（code-unit 升序）',
    ).toEqual(['受伤', '微醺', '潮湿'])
    expect(flat.records[0].keyName).toBe('状态表')
    expect(flat.records[0].fields).toEqual([{ code: '4.1', name: '描述', value: '肋下隐隐作痛' }])
  })

  it('嵌套在记录块里的扁平容器也按宽度切换（场景字典）', async () => {
    const wide = await modelOf(panel('p', { items: ['1.1'] }), { width: 1200 })
    // 一条记录的容器没有「换行」形状（minWidth === recordWidth）⇒ 取有 2 场戏的那一个
    const scenes = (model) =>
      allNodes(model.nodes).find((node) => node.code === '1.1.1.2' && node.records.length > 1)
    const scene = scenes(wide)
    expect(scene.kind).toBe('columns')
    expect(scene.recordWidth, '两条记录：一条比整行窄').toBeLessThan(scene.minWidth)

    const wrapped = scenes(await modelOf(panel('p', { items: ['1.1'] }), { width: scene.minWidth - 1 }))
    expect(wrapped.kind, '整行放不下 ⇒ 换行，仍是 columns').toBe('columns')
    expect(wrapped.records, '换形态不换数据').toEqual(scene.records)

    const narrow = scenes(await modelOf(panel('p', { items: ['1.1'] }), { width: scene.recordWidth - 1 }))
    expect(narrow.kind, '窄于最宽一条场景 ⇒ 同一份数据退成 stacked').toBe('stacked')
    expect(narrow.records).toEqual(scene.records)
  })
})

describe('祖先键链分组（契约 §2.3.1 / §3.5 / §8.2-10）', () => {
  it('深层 1.1.1.2.1：区域 → 地点 两层分组；场景是扁平容器，只列选中的描述字段', async () => {
    const model = await modelOf(panel('p', { showNames: true, items: ['1.1.1.2.1'] }))
    const regions = model.nodes.filter((node) => node.kind === 'group')
    expect(
      regions.map((node) => node.keyValue),
      '不同区域不并组',
    ).toEqual(['晨风镇', '镇郊'])
    expect(regions.map((node) => node.keyName)).toEqual(['区域', '区域'])
    const [town, country] = regions

    const townLocations = town.children.filter((node) => node.kind === 'group')
    expect(
      townLocations.map((node) => node.keyValue),
      '地点按键值升序',
    ).toEqual(['萨伦铁匠铺', '醉猫旅店'])
    expect(townLocations.every((node) => node.keyName === '地点')).toBe(true)

    const tavern = townLocations.find((node) => node.keyValue === '醉猫旅店')
    const scenes = tavern.children.find((node) => node.code === '1.1.1.2')
    expect(scenes.kind, '场景是扁平容器（不是第三层 group）').toBe('columns')
    expect(scenes.name).toBe('场景')
    expect(
      scenes.records.map((record) => [record.keyName, record.key]),
      '场景按键值升序；键值是记录头',
    ).toEqual([
      ['场景', '二楼客房'],
      ['场景', '旅店大堂'],
    ])
    expect(
      scenes.records.map((record) => record.fields),
      '只列选中的描述字段（键不当字段）',
    ).toEqual([
      [{ code: '1.1.1.2.1', name: '描述', value: '走廊尽头那间，窗子关不严。' }],
      [{ code: '1.1.1.2.1', name: '描述', value: '几张旧桌子，靠门那张空着。' }],
    ])

    const grove = country.children.find((node) => node.keyValue === '雾林')
    expect(
      grove.children.map((node) => node.code),
      '镇郊的场景不串进晨风镇',
    ).toEqual(['1.1.1.2'])
    expect(
      allNodes(model.nodes)
        .filter((node) => node.kind === 'group')
        .map((node) => node.keyName),
      '祖先键链只到地点，场景不再是 group',
    ).toEqual(['区域', '地点', '地点', '区域', '地点'])
  })

  it('同一记录下的多个选中字段合并进同一个组（不重复写祖先键）', async () => {
    const model = await modelOf(panel('p', { showNames: true, items: ['3.1', '3.2'] }))
    const roles = model.nodes.filter((node) => node.kind === 'group')
    expect(
      roles.map((node) => node.keyValue),
      '两个角色 ⇒ 两个组，不是四个',
    ).toEqual(['萨伦', '酒保'])
    expect(roles.every((node) => node.keyName === '主要角色')).toBe(true)
    expect(roles[0].children, '两条选中字段落在同一个组里').toEqual([
      { kind: 'field', code: '3.1', name: '性别', value: '女' },
      { kind: 'field', code: '3.2', name: '年龄', value: '26' },
    ])
  })

  it('多个根共享祖先时按同一棵键树合并（3.1 + 3.4 同组）', async () => {
    const model = await modelOf(panel('p', { showNames: true, items: ['3.1', '3.4'] }))
    const roles = model.nodes.filter((node) => node.kind === 'group')
    expect(roles.map((node) => node.keyValue)).toEqual(['萨伦', '酒保'])
    expect(
      roles[0].children.map((node) => node.code),
      '同一个角色的两个字段只写一次角色键',
    ).toEqual(['3.1', '3.4'])
  })

  it('顶层元素不生成祖先分组', async () => {
    const model = await modelOf(panel('p', { items: ['1.2', '2.2'] }))
    expect(model.nodes.map((node) => node.kind)).toEqual(['field', 'field'])
  })
})

describe('顺序 / 去重 / 空值（契约 §3.3）', () => {
  it('多根按 code 数字序；祖先覆盖后代只渲染一次', async () => {
    const model = await modelOf(panel('p', { items: ['2.2', '1.2', '1.1.1.2.1'] }))
    expect(model.nodes.map((node) => (node.kind === 'group' ? `group:${node.keyValue}` : node.code))).toEqual(
      ['group:晨风镇', 'group:镇郊', '1.2', '2.2'],
    )

    const covered = await modelOf(panel('p', { items: ['1.1', '1.1.1.2.1'] }))
    const plain = await modelOf(panel('p', { items: ['1.1'] }))
    expect(covered.nodes, '1.1 覆盖 1.1.1.2.1 ⇒ 模型与只选 1.1 逐字相同').toEqual(plain.nodes)
    expect(covered.nodes).toHaveLength(2)
  })

  it('没有有效根 ⇒ empty: true、nodes 为空', async () => {
    const model = await modelOf(panel('p', { items: [] }))
    expect(model.empty).toBe(true)
    expect(model.nodes).toEqual([])
  })

  it('空数组 / 空字典 ⇒ empty 节点；缺值 / null ⇒ —', async () => {
    const card = panelCard()
    const tree = await treeOf(card)
    tree['1.4'] = []
    tree['3'] = []
    const model = await modelOf(panel('p', { items: ['1.4', '3'] }), { card, tree })
    expect(model.nodes.map((node) => node.kind)).toEqual(['empty', 'empty'])
    expect(model.empty).toBe(false)

    const missing = { ...tree, 1.3: null }
    const nullModel = await modelOf(panel('p', { items: ['1.2', '1.3'] }), { card, tree: missing })
    expect(nullModel.nodes.map((node) => node.value)).toEqual(['雨', '—'])
  })

  it('引用给投影文字，不出现裸 id / [object Object]', async () => {
    const model = await modelOf(panel('p', { items: ['2.6'] }))
    const flat = nodeOf(model, '2.6')
    expect(flat.kind).toBe('columns')
    const values = flat.records.map((record) => record.fields[0].value)
    expect(values[0], '投影出状态名称 + 描述').toContain('微醺')
    expect(values[0]).toContain('脚步有点飘')
    expect(values[1]).toContain('潮湿')
    expect(values[1]).toContain('衣服贴在身上')
    expect(JSON.stringify(model), '不出现源 item 的裸 id').not.toMatch(/\bid_\d+\b/)
    expect(JSON.stringify(model)).not.toContain('[object')

    const roles = await modelOf(panel('p', { showNames: true, items: ['3'] }))
    const field = allNodes(roles.nodes).find((node) => node.code === '3.4')
    expect(field, '字典记录里的嵌套引用也要渲染').toBeTruthy()
    expect(field.value).toContain('萨伦铁匠铺')
    expect(field.value).toContain('炉火旺')
    expect(field.value).not.toMatch(/\bid_\d+\b/)
  })
})

describe('只勾字典键（总契约 §3.1 / §11.2-7）', () => {
  // 口径：扁平容器的键（如 1.1.1.2.0）与选容器同形（columns / stacked，只有键头）；
  // 有嵌套孩子的容器（1.1 / 1.1.1）仍按祖先键链分组。
  /** 模型里所有分组节点（祖先键链：区域 / 地点；扁平场景不是 group） */
  const groupsOf = (model) => allNodes(model.nodes).filter((node) => node.kind === 'group')

  it('只选 1.1.1.0（地点名；1.1.1 有嵌套孩子）⇒ 区域 → 地点分组头都在，键值是地点名；不是「无」', async () => {
    const model = await modelOf(panel('p', { showNames: true, items: ['1.1.1.0'] }))
    expect(model.empty, '有有效根 ⇒ 不是「未选择显示内容」').toBe(false)
    expect(
      allNodes(model.nodes).filter((node) => node.kind === 'empty'),
      '只勾键不许退化成「无」',
    ).toEqual([])

    const regions = model.nodes
    expect(regions.map((node) => [node.kind, node.keyName, node.keyValue])).toEqual([
      ['group', '区域', '晨风镇'],
      ['group', '区域', '镇郊'],
    ])
    expect(
      regions[0].children.map((node) => [node.kind, node.keyName, node.keyValue]),
      '地点键逐条成组；组体可以为空',
    ).toEqual([
      ['group', '地点', '萨伦铁匠铺'],
      ['group', '地点', '醉猫旅店'],
    ])
    expect(regions[1].children.map((node) => [node.keyName, node.keyValue])).toEqual([['地点', '雾林']])

    const childless = groupsOf(model).filter((node) => node.children.length === 0)
    expect(
      childless.map((node) => [node.keyName, node.keyValue]),
      '只有键自己被勾中的地点组是叶子；区域组不能空',
    ).toEqual([
      ['地点', '萨伦铁匠铺'],
      ['地点', '醉猫旅店'],
      ['地点', '雾林'],
    ])
    expect(
      allNodes(model.nodes).filter((node) => node.kind === 'field'),
      '键值不单独成字段行',
    ).toEqual([])
    expect(
      allNodes(model.nodes).some((node) => node.kind === 'columns' || node.kind === 'stacked'),
      '1.1.1 有嵌套孩子（场景字典）⇒ 非扁平容器不许被压平',
    ).toBe(false)
  })

  it('1.1.1.0 + 1.1.1.2.0 ⇒ 地点仍按祖先键链分组；扁平场景收成一个 columns，只留键头', async () => {
    const model = await modelOf(panel('p', { showNames: true, items: ['1.1.1.0', '1.1.1.2.0'] }))

    const regions = model.nodes
    expect(regions.map((node) => [node.keyName, node.keyValue])).toEqual([
      ['区域', '晨风镇'],
      ['区域', '镇郊'],
    ])
    const townPlaces = regions[0].children
    expect(townPlaces.map((node) => [node.kind, node.keyName, node.keyValue])).toEqual([
      ['group', '地点', '萨伦铁匠铺'],
      ['group', '地点', '醉猫旅店'],
    ])
    const sceneOf = (place) => place.children.find((node) => node.code === '1.1.1.2')
    const scenes = townPlaces.map(sceneOf)
    expect(
      scenes.map((node) => [node.kind, node.code, node.name]),
      '扁平场景是 columns，不是第三层 group',
    ).toEqual([
      ['columns', '1.1.1.2', '场景'],
      ['columns', '1.1.1.2', '场景'],
    ])
    expect(scenes.map((node) => node.records)).toEqual([
      [{ key: '铺面', keyName: '场景', fields: [] }],
      [
        { key: '二楼客房', keyName: '场景', fields: [] },
        { key: '旅店大堂', keyName: '场景', fields: [] },
      ],
    ])
    expect(sceneOf(regions[1].children[0]).records).toEqual([
      { key: '林间空地', keyName: '场景', fields: [] },
    ])

    const groups = groupsOf(model)
    expect(
      [...new Set(groups.map((node) => node.keyName))],
      '区域 / 地点两层键标题；场景不再是 group',
    ).toEqual(['区域', '地点'])
    expect(
      groups.filter((node) => node.children.length === 0).map((node) => [node.keyName, node.keyValue]),
      '地点组里住着扁平场景节点，没有空组',
    ).toEqual([])
    expect(allNodes(model.nodes).filter((node) => node.kind === 'empty')).toEqual([])
    expect(
      allNodes(model.nodes).filter((node) => node.kind === 'field'),
      '键值不单独成一行',
    ).toEqual([])
  })

  it('只勾键 + 筛选命中一条支 ⇒ 没勾键的空分支仍整块剪掉（P1-2 回归）', async () => {
    const filter = literalFilter('1.1.1.2', '1.1.1.2.0', '二楼客房')
    const model = await modelOf(panel('p', { showNames: true, items: ['1.1.1.2.0'], filter }))

    const groups = groupsOf(model)
    expect(groups.map((node) => [node.keyName, node.keyValue])).toEqual([
      ['区域', '晨风镇'],
      ['地点', '醉猫旅店'],
    ])
    expect(
      groups.filter((node) => node.children.length === 0).map((node) => node.keyName),
      '被筛掉的分支整块剪掉；命中的地点组里有扁平场景，不留空标题',
    ).toEqual([])
    const scene = allNodes(model.nodes).find((node) => node.code === '1.1.1.2')
    expect(scene.kind, '场景与选容器同形：扁平容器').toBe('columns')
    expect(scene.records, '只留命中的一条记录；只勾键 ⇒ 字段为空').toEqual([
      { key: '二楼客房', keyName: '场景', fields: [] },
    ])
    expect(allNodes(model.nodes).filter((node) => node.kind === 'empty')).toEqual([])

    const serialized = JSON.stringify(model)
    for (const gone of ['萨伦铁匠铺', '镇郊', '雾林', '铺面', '旅店大堂', '林间空地']) {
      expect(serialized, `被筛掉的「${gone}」整块不许出现`).not.toContain(gone)
    }
  })

  it('只勾键 + 筛选 0 命中 ⇒ 恰好一个 empty 节点（「无」），一条键标题都不留', async () => {
    const filter = literalFilter('1.1.1.2', '1.1.1.2.0', '不存在的地方')
    const model = await modelOf(panel('p', { showNames: true, items: ['1.1.1.2.0'], filter }))

    expect(model.empty, '「筛掉了」不是「没选内容」').toBe(false)
    expect(groupsOf(model), '0 命中不许留一屏键标题').toEqual([])
    const empty = allNodes(model.nodes)
    expect(empty, '整块收敛成一条占位').toHaveLength(1)
    expect(empty[0].kind, '占位必须是「无」那一格').toBe('empty')
    const serialized = JSON.stringify(model)
    for (const gone of ['晨风镇', '醉猫旅店', '二楼客房', '雾林']) {
      expect(serialized, `0 命中时「${gone}」不许出现`).not.toContain(gone)
    }
  })

  it('showNames 只决定键名显不显示：true 键名 + 键值都在；false 键值照旧、模型不删键名', async () => {
    const shown = await modelOf(panel('p', { showNames: true, items: ['1.1.1.2.0'] }))
    const hidden = await modelOf(panel('p', { showNames: false, items: ['1.1.1.2.0'] }))

    expect(shown.showNames).toBe(true)
    expect(hidden.showNames).toBe(false)
    expect(hidden.nodes, '模型不替渲染层删键名（与标量同一条口径）').toEqual(shown.nodes)

    const groups = groupsOf(shown)
    expect(groups.length).toBeGreaterThan(0)
    expect(
      groups.every((node) => node.keyName.length > 0 && node.keyValue.length > 0),
      '每组都带键名 + 键值',
    ).toBe(true)
    expect([...new Set(groups.map((node) => node.keyName))], '只有区域 / 地点两层分组').toEqual([
      '区域',
      '地点',
    ])
    const scenes = allNodes(shown.nodes).filter((node) => node.code === '1.1.1.2')
    expect(scenes.length, '有非空场景字典').toBeGreaterThan(0)
    expect(scenes.every((node) => node.kind === 'columns')).toBe(true)
    expect(
      scenes.flatMap((node) => node.records.map((record) => [record.keyName, record.key])),
      '扁平记录的键名 / 键值都在模型里',
    ).toContainEqual(['场景', '旅店大堂'])
    expect(
      scenes.flatMap((node) => node.records.flatMap((record) => record.fields)),
      '只勾键 ⇒ 没有内容字段',
    ).toEqual([])
    expect(JSON.stringify(hidden.nodes), 'showNames=false 只藏键名，键值仍在').toContain('旅店大堂')
    expect(
      allNodes(hidden.nodes).filter((node) => node.kind === 'field'),
      '键值不单独成字段行',
    ).toEqual([])
  })

  it('老行为不动：数组 2.4 仍是 3 条 columns（无 key / 无序号）；非扁平字典的键 + 孩子仍是键头 + 字段', async () => {
    const model = await modelOf(panel('p', { showNames: true, items: ['1.1.1.0', '1.1.1.1', '2.4'] }))

    expect(model.nodes.map((node) => (node.kind === 'group' ? `group:${node.keyValue}` : node.code))).toEqual(
      ['group:晨风镇', 'group:镇郊', '2.4'],
    )
    const flat = nodeOf(model, '2.4')
    expect(flat.kind, '数组记录照旧是 columns').toBe('columns')
    expect(flat.records.map(recordValues)).toEqual(['面包 · 3', '匕首 · 1', '银币 · 12'])
    for (const record of flat.records) expect(record.key, '数组不显示序号 / 列头').toBeUndefined()
    expect(JSON.stringify(model), '数组不出现 #n').not.toMatch(/#\d/)

    const tavern = model.nodes[0].children.find((node) => node.keyValue === '醉猫旅店')
    expect(tavern.keyName).toBe('地点')
    expect(tavern.children).toEqual([
      { kind: 'field', code: '1.1.1.1', name: '描述', value: '壁炉一直烧着，木地板有点潮。' },
    ])
    expect(
      allNodes(model.nodes).some((node) => node.kind === 'field' && node.code === '1.1.1.0'),
      '键值已经是分组头，不许再重复成字段',
    ).toBe(false)
    expect(allNodes(model.nodes).filter((node) => node.kind === 'empty')).toEqual([])
  })
})

describe('模型是纯的（契约 §6）', () => {
  it('入参卡 / 面板 / 值树一个字都不改', async () => {
    const card = panelCard()
    const tree = await treeOf(card)
    const current = panel('p', { items: ['1.1', '2.4', '1.1.1.2.1'] })
    const before = clone({ card, current, tree })
    await modelOf(current, { card, tree })
    expect({ card, current, tree }, '渲染模型不许改入参').toEqual(before)
  })
})
