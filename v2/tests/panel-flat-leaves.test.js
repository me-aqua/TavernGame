/**
 * 显示面板 · 字典叶子选中后仍保持扁平容器（场景 bug · 2026-12-06）—— 第 2 关判据。
 *
 * 现象（用户截图）：选字典容器 `1.2.2`（场景）⇒ 地点分组里是扁平容器（每条记录一列）；
 * 改选它的标量叶子 `1.2.2.0` + `1.2.2.1` ⇒ 变成按每条场景竖排的 group / record 块。
 *
 * 口径（这一份钉死）：
 *   · 扁平容器（直接孩子全是标量）的叶子被选中时，仍渲染**同一个扁平容器**：每条记录一列、
 *     只列选中的字段、键照旧是记录头；只选一个叶子也一样平。
 *   · 只勾键 `<D>.0`（不带内容字段）与选容器**同一形状**：同一个扁平容器、每条记录一列、
 *     只有键头（内容字段为空）；键 + 内容字段仍只列选中的内容字段。
 *   · 嵌套容器（有孩子）不压平；祖先键链（地点等）照旧分组，扁平节点住在组里。
 *     键根若落在非扁平容器上（`<D>.0`、D 有嵌套孩子），仍按祖先键链分组。
 *   · 筛空一支的剪枝口径不变（由 `panel-filter-review.test.js` 的 P1-2 钉着，这一份不重复）。
 *
 * 形状夹具见 `shapeCard()`；样例卡判据读的是产品资产 `src/data/sample-card.json`。
 * 渲染层 DOM 另有一条 e2e：`e2e/panel-flat-leaves.spec.js`。
 */
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { loadModule } from './support/load.js'
import { panel } from './support/panels-fixtures.js'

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

/** 渲染模型的薄壳：默认用卡片的初始值树 */
async function modelOf(currentPanel, { card = shapeCard(), tree, width } = {}) {
  const { renderPanelModel } = await loadPanels()
  const values = tree ?? (await treeOf(card))
  return renderPanelModel(card, currentPanel, values, width === undefined ? undefined : { width })
}

/** 一个状态元素（形状夹具用；与 `panels-fixtures.js` 的 element 同形） */
const shapeElement = (code, name, type, over = {}) => ({ code, name, note: '', type, ...over })

/**
 * 本票专用的最小卡夹具：
 *   · `6 场景表`（顶层字典 D）：`6.0` 键 / `6.1` 名称 / `6.2` 描述；
 *   · `9 地图表`（顶层字典 N）：`9.0` 键 / `9.1 区域`（子容器 N.1）/ `9.2` 备注（与容器同层的标量）；
 *   · `1 世界` → `1.2 地点`（字典）→ `1.2.2 场景`（字典）：地点分组里套场景的祖先链。
 * 渲染判据只认 `state`（`initialTreeOf` + `renderPanelModel`），别的一格不造。
 */
function shapeCard() {
  return {
    state: [
      shapeElement('1', '世界', 'text', {
        initial: {
          '1.0': '',
          1.2: [
            {
              id: 'place-1',
              '1.2.0': '萨伦铁匠铺',
              '1.2.1': '炉火旺，墙上挂满旧铁器。',
              '1.2.2': [{ id: 'scene-1', '1.2.2.0': '铺面', '1.2.2.1': '铁砧边堆着待修的犁头。' }],
            },
            {
              id: 'place-2',
              '1.2.0': '醉猫旅店',
              '1.2.1': '壁炉一直烧着，木地板有点潮。',
              '1.2.2': [
                { id: 'scene-2', '1.2.2.0': '二楼客房', '1.2.2.1': '走廊尽头那间，窗子关不严。' },
                { id: 'scene-3', '1.2.2.0': '旅店大堂', '1.2.2.1': '几张旧桌子，靠门那张空着。' },
              ],
            },
          ],
        },
      }),
      shapeElement('1.2', '地点', 'dictionary'),
      shapeElement('1.2.0', '地点名', 'text'),
      shapeElement('1.2.1', '描述', 'text'),
      shapeElement('1.2.2', '场景', 'dictionary'),
      shapeElement('1.2.2.0', '场景名', 'text'),
      shapeElement('1.2.2.1', '描述', 'text'),
      shapeElement('6', '场景表', 'dictionary', {
        initial: {
          6: [
            { id: 'dict-1', '6.0': 'alpha', 6.1: 'NameA', 6.2: 'DescA' },
            { id: 'dict-2', '6.0': 'beta', 6.1: 'NameB', 6.2: 'DescB' },
          ],
        },
      }),
      shapeElement('6.0', '场景名', 'text'),
      shapeElement('6.1', '名称', 'text'),
      shapeElement('6.2', '描述', 'text'),
      shapeElement('9', '地图表', 'dictionary', {
        initial: {
          9: [
            {
              id: 'map-1',
              '9.0': '镇内',
              9.1: [{ id: 'area-1', '9.1.0': '大堂', '9.1.1': '几张旧桌子' }],
              9.2: '备注A',
            },
            {
              id: 'map-2',
              '9.0': '镇外',
              9.1: [{ id: 'area-2', '9.1.0': '铺面', '9.1.1': '铁砧边' }],
              9.2: '备注B',
            },
          ],
        },
      }),
      shapeElement('9.0', '地图名', 'text'),
      shapeElement('9.1', '区域', 'dictionary'),
      shapeElement('9.1.0', '区域名', 'text'),
      shapeElement('9.1.1', '描述', 'text'),
      shapeElement('9.2', '备注', 'text'),
    ],
  }
}

const SRC = join(dirname(fileURLToPath(import.meta.url)), '..', 'src')

/** 产品资产：晨风镇样例卡（玩家第一次打开看到的就是它） */
function sampleCard() {
  return JSON.parse(readFileSync(join(SRC, 'data', 'sample-card.json'), 'utf8'))
}

/** 样例卡的场景节点：区域分组 → 地点分组 → `1.1.2.2`（flat 或 empty） */
function sampleSceneNodes(model) {
  const out = []
  for (const region of model.nodes) {
    for (const place of region.children) {
      out.push({ place: place.keyValue, scene: place.children.find((node) => node.code === '1.1.2.2') })
    }
  }
  return out
}

/** 场景扁平节点里的记录总数（空场景节点没有 records） */
function sceneRecordCount(entries) {
  return entries.reduce(
    (sum, entry) => sum + (entry.scene.kind === 'columns' ? entry.scene.records.length : 0),
    0,
  )
}

describe('字典叶子选中后仍保持扁平容器（场景 bug · 2026-12-06）', () => {
  it('选 D.1 + D.2 与选整个字典 D 同形：顶层 columns、每条记录一列、只列选中字段', async () => {
    const card = shapeCard()
    const whole = await modelOf(panel('p', { items: ['6'] }), { card })
    const leaves = await modelOf(panel('p', { items: ['6.1', '6.2'] }), { card })

    expect(whole.nodes, '夹具前提：D 是顶层扁平字典').toHaveLength(1)
    expect(whole.nodes[0].kind).toBe('columns')
    expect(whole.nodes[0].records).toHaveLength(2)
    expect(leaves.nodes, '选 D 的两个字段 ⇒ 与选 D 逐字同形').toEqual(whole.nodes)

    const flat = leaves.nodes[0]
    expect(flat.code).toBe('6')
    expect(flat.name).toBe('场景表')
    expect(flat.kind, '默认宽度 = columns').toBe('columns')
    expect(flat.minWidth, '扁平容器必须给出并排最小宽度').toBeGreaterThan(0)
    expect(flat.records.map((record) => record.key)).toEqual(['alpha', 'beta'])
    expect(flat.records.map((record) => record.keyName)).toEqual(['场景表', '场景表'])
    expect(flat.records.map((record) => record.fields.map((field) => field.code))).toEqual([
      ['6.1', '6.2'],
      ['6.1', '6.2'],
    ])
    expect(flat.records[0].fields).toEqual([
      { code: '6.1', name: '名称', value: 'NameA' },
      { code: '6.2', name: '描述', value: 'DescA' },
    ])
    expect(JSON.stringify(flat), '键 6.0 只当记录键，不当字段').not.toContain('6.0')
    expect(
      allNodes(leaves.nodes).filter((node) => node.kind === 'group' || node.kind === 'record'),
      '不再是按键值竖排的 group / record',
    ).toEqual([])
  })

  it('只选 D.1 ⇒ 仍是扁平 columns，每条记录一个字段；键照旧是记录键', async () => {
    const card = shapeCard()
    const whole = await modelOf(panel('p', { items: ['6'] }), { card })
    const only = await modelOf(panel('p', { items: ['6.1'] }), { card })

    expect(only.nodes).toHaveLength(1)
    const flat = only.nodes[0]
    expect(flat.kind, '单个叶子也保持扁平').toBe('columns')
    expect(flat.records.map((record) => record.key)).toEqual(['alpha', 'beta'])
    expect(flat.records.map((record) => record.fields)).toEqual([
      [{ code: '6.1', name: '名称', value: 'NameA' }],
      [{ code: '6.1', name: '名称', value: 'NameB' }],
    ])
    expect(flat.minWidth, '少一个字段 ⇒ 最小宽度更小（不是照抄整个容器的宽度）').toBeLessThan(
      whole.nodes[0].minWidth,
    )
    expect(JSON.stringify(only.nodes), '没选的 D.2 一个字都不显示').not.toContain('6.2')
    expect(JSON.stringify(only.nodes)).not.toContain('DescA')
  })

  it('只选字典键 D.0 ⇒ 扁平 columns：每条记录一列、只有键头、字段为空', async () => {
    const card = shapeCard()
    const whole = await modelOf(panel('p', { items: ['6'] }), { card })
    const keyOnly = await modelOf(panel('p', { items: ['6.0'] }), { card })

    expect(keyOnly.nodes, '顶层只有一个扁平节点（不是每条记录一个 group）').toHaveLength(1)
    const flat = keyOnly.nodes[0]
    expect(flat.kind).toBe('columns')
    expect(flat.code).toBe('6')
    expect(flat.name).toBe('场景表')
    expect(flat.minWidth, '只有键头也要给出并排最小宽度').toBeGreaterThan(0)
    expect(flat.records).toHaveLength(2)
    expect(flat.records.map((record) => record.key)).toEqual(['alpha', 'beta'])
    expect(flat.records.map((record) => record.keyName)).toEqual(['场景表', '场景表'])
    expect(
      flat.records.map((record) => record.fields),
      '内容字段一个都不显示',
    ).toEqual([[], []])
    expect(
      allNodes(keyOnly.nodes).filter((node) => node.kind === 'group' || node.kind === 'record'),
      '不再是按键值竖排的 group / record',
    ).toEqual([])
    expect(JSON.stringify(keyOnly.nodes), '没勾的内容字段一个字都不显示').not.toContain('NameA')
    expect(JSON.stringify(keyOnly.nodes)).not.toContain('DescA')
    expect(
      flat.records.map((record) => record.key),
      '与选容器同形：记录顺序 / 键头一致',
    ).toEqual(whole.nodes[0].records.map((record) => record.key))
  })

  it('D.0 + D.1 ⇒ 仍扁平，只列 D.1；选整个 D ⇒ 扁平并列出全部内容字段', async () => {
    const card = shapeCard()
    const partial = await modelOf(panel('p', { items: ['6.0', '6.1'] }), { card })
    const whole = await modelOf(panel('p', { items: ['6'] }), { card })

    expect(partial.nodes).toHaveLength(1)
    const flat = partial.nodes[0]
    expect(flat.kind).toBe('columns')
    expect(flat.records.map((record) => record.key)).toEqual(['alpha', 'beta'])
    expect(flat.records.map((record) => record.fields)).toEqual([
      [{ code: '6.1', name: '名称', value: 'NameA' }],
      [{ code: '6.1', name: '名称', value: 'NameB' }],
    ])
    expect(JSON.stringify(flat), '没选的 D.2 不上表').not.toContain('6.2')
    expect(JSON.stringify(flat)).not.toContain('DescA')

    const all = whole.nodes[0]
    expect(all.kind).toBe('columns')
    expect(all.records.map((record) => record.key)).toEqual(['alpha', 'beta'])
    expect(all.records.map((record) => record.fields)).toEqual([
      [
        { code: '6.1', name: '名称', value: 'NameA' },
        { code: '6.2', name: '描述', value: 'DescA' },
      ],
      [
        { code: '6.1', name: '名称', value: 'NameB' },
        { code: '6.2', name: '描述', value: 'DescB' },
      ],
    ])
    expect(
      all.records.map((record) => [record.key, record.keyName]),
      '键 6.0 只当记录头，不当字段',
    ).toEqual([
      ['alpha', '场景表'],
      ['beta', '场景表'],
    ])
    expect(JSON.stringify(all), '键 6.0 不当字段').not.toContain('6.0')
  })

  it('键根落在非扁平容器上 ⇒ 不压平（9.0）；扁平内层仍压平、外层照旧分组（9.1.0）', async () => {
    const card = shapeCard()
    const nested = await modelOf(panel('p', { items: ['9.0'] }), { card })
    expect(
      nested.nodes.map((node) => node.kind),
      '9 有嵌套孩子 9.1 ⇒ 每条记录一个 group',
    ).toEqual(['group', 'group'])
    expect(nested.nodes.map((node) => [node.keyName, node.keyValue])).toEqual([
      ['地图表', '镇内'],
      ['地图表', '镇外'],
    ])
    expect(
      nested.nodes.map((node) => node.children),
      '只勾键：组体为空',
    ).toEqual([[], []])
    expect(
      allNodes(nested.nodes).some((node) => node.kind === 'columns' || node.kind === 'stacked'),
      '非扁平容器不许被压平',
    ).toBe(false)

    const inner = await modelOf(panel('p', { items: ['9.1.0'] }), { card })
    expect(
      inner.nodes.map((node) => node.kind),
      '外层 9 仍是分组',
    ).toEqual(['group', 'group'])
    const areas = inner.nodes.map((node) => node.children)
    expect(areas.map((children) => children.map((node) => [node.kind, node.code, node.name]))).toEqual([
      [['columns', '9.1', '区域']],
      [['columns', '9.1', '区域']],
    ])
    expect(areas.map((children) => children[0].records)).toEqual([
      [{ key: '大堂', keyName: '区域', fields: [] }],
      [{ key: '铺面', keyName: '区域', fields: [] }],
    ])
  })

  it('用户口径的 2.2.2.0 / 2.2.2（结构体下的场景字典）⇒ 只勾场景名称与选容器同形', async () => {
    const card = {
      state: [
        shapeElement('2', '世界', 'text', {
          initial: {
            '2.0': '',
            '2.2.0': '',
            '2.2.2': [
              { id: 'scene-1', '2.2.2.0': '前台', '2.2.2.1': '明亮' },
              { id: 'scene-2', '2.2.2.0': '客房', '2.2.2.1': '安静' },
            ],
          },
        }),
        shapeElement('2.2', '场景区', 'text'),
        shapeElement('2.2.2', '场景', 'dictionary'),
        shapeElement('2.2.2.0', '场景名称', 'text'),
        shapeElement('2.2.2.1', '描述', 'text'),
      ],
    }
    const whole = await modelOf(panel('p', { items: ['2.2.2'] }), { card })
    const keyOnly = await modelOf(panel('p', { items: ['2.2.2.0'] }), { card })

    expect(whole.nodes.map((node) => [node.kind, node.code, node.name])).toEqual([
      ['columns', '2.2.2', '场景'],
    ])
    expect(keyOnly.nodes.map((node) => [node.kind, node.code, node.name])).toEqual([
      ['columns', '2.2.2', '场景'],
    ])
    expect(keyOnly.nodes[0].records).toEqual([
      { key: '前台', keyName: '场景', fields: [] },
      { key: '客房', keyName: '场景', fields: [] },
    ])
    expect(
      keyOnly.nodes[0].records.map((record) => record.key),
      '记录数与选容器一致',
    ).toEqual(whole.nodes[0].records.map((record) => record.key))
    expect(whole.nodes[0].records.map((record) => record.fields.map((field) => field.code))).toEqual([
      ['2.2.2.1'],
      ['2.2.2.1'],
    ])
  })

  it('N 有嵌套孩子 N.1 ⇒ N 仍是分组块；叶子在 N.1 里时，压平的只有 N.1（外层不动）', async () => {
    const card = shapeCard()

    const direct = await modelOf(panel('p', { items: ['9.2'] }), { card })
    expect(
      direct.nodes.map((node) => node.kind),
      'N 有嵌套孩子 ⇒ 每条记录一块',
    ).toEqual(['group', 'group'])
    expect(direct.nodes.map((node) => node.keyValue)).toEqual(['镇内', '镇外'])
    expect(direct.nodes.map((node) => node.keyName)).toEqual(['地图表', '地图表'])
    expect(direct.nodes.map((node) => node.children)).toEqual([
      [{ kind: 'field', code: '9.2', name: '备注', value: '备注A' }],
      [{ kind: 'field', code: '9.2', name: '备注', value: '备注B' }],
    ])
    expect(
      allNodes(direct.nodes).some((node) => node.kind === 'columns' || node.kind === 'stacked'),
      'N 自己不许被压成 columns',
    ).toBe(false)

    const leaf = await modelOf(panel('p', { items: ['9.1.1'] }), { card })
    expect(
      leaf.nodes.map((node) => node.kind),
      '外层 N 仍是分组块',
    ).toEqual(['group', 'group'])
    const areas = leaf.nodes.map((node) => node.children.find((child) => child.code === '9.1'))
    expect(
      areas.map((node) => node.kind),
      'N.1 才是扁平节点',
    ).toEqual(['columns', 'columns'])
    expect(areas.map((node) => node.name)).toEqual(['区域', '区域'])
    expect(areas.map((node) => node.records.map((record) => record.key))).toEqual([['大堂'], ['铺面']])
    expect(areas.map((node) => node.records[0].fields)).toEqual([
      [{ code: '9.1.1', name: '描述', value: '几张旧桌子' }],
      [{ code: '9.1.1', name: '描述', value: '铁砧边' }],
    ])
  })

  it('1.2.2（场景）的叶子 vs 容器：都是地点分组里的扁平节点；字段是子集、记录数一致、宽窄按契约切换', async () => {
    const card = shapeCard()
    const whole = await modelOf(panel('p', { items: ['1.2.2'] }), { card })
    const leaves = await modelOf(panel('p', { items: ['1.2.2.0', '1.2.2.1'] }), { card })

    expect(leaves.nodes, '选场景的两个字段 ⇒ 与选场景容器逐字同形').toEqual(whole.nodes)

    const places = leaves.nodes
    expect(places.map((node) => node.kind)).toEqual(['group', 'group'])
    expect(
      places.map((node) => node.keyValue),
      '地点按键值升序',
    ).toEqual(['萨伦铁匠铺', '醉猫旅店'])
    const scenes = places.map((place) => place.children.find((node) => node.code === '1.2.2'))
    expect(scenes.map((node) => node.kind)).toEqual(['columns', 'columns'])
    expect(scenes.map((node) => node.name)).toEqual(['场景', '场景'])
    expect(scenes.map((node) => node.records.length)).toEqual([1, 2])
    expect(scenes[1].records.map((record) => [record.keyName, record.key])).toEqual([
      ['场景', '二楼客房'],
      ['场景', '旅店大堂'],
    ])
    for (const scene of scenes) {
      for (const record of scene.records) {
        expect(
          record.fields.map((field) => field.code),
          '只显示选中的描述字段',
        ).toEqual(['1.2.2.1'])
      }
    }
    expect(JSON.stringify(leaves.nodes), '没选的地点描述不许出现').not.toContain('1.2.1')
    expect(JSON.stringify(leaves.nodes)).not.toContain('壁炉一直烧着')

    // 一条记录的容器没有「换行」形状（minWidth === recordWidth）⇒ 阈值判据用有 2 场戏的醉猫旅店
    const wide = scenes[1]
    expect(wide.records.length, '夹具前提：这个地点有 2 场戏').toBe(2)
    expect(wide.minWidth, '扁平容器必须给出并排最小宽度').toBeGreaterThan(0)
    expect(wide.recordWidth, '扁平容器必须给出「一条记录」的阈值').toBeGreaterThan(0)
    expect(wide.recordWidth, '两条记录：一条比整行窄').toBeLessThan(wide.minWidth)

    const sceneAt = (model, place) => model.nodes[place].children.find((node) => node.code === '1.2.2')
    const place = scenes.indexOf(wide)

    const wrapped = await modelOf(panel('p', { items: ['1.2.2.0', '1.2.2.1'] }), {
      card,
      width: wide.minWidth - 1,
    })
    const wrappedScene = sceneAt(wrapped, place)
    expect(wrappedScene.kind, '整行放不下 ⇒ 换行，仍是 columns').toBe('columns')
    expect(wrappedScene.records, '换形态不换数据').toEqual(wide.records)

    const narrow = await modelOf(panel('p', { items: ['1.2.2.0', '1.2.2.1'] }), {
      card,
      width: wide.recordWidth - 1,
    })
    const narrowScene = sceneAt(narrow, place)
    expect(narrowScene.kind, '窄于一条记录 ⇒ stacked').toBe('stacked')
    expect(narrowScene.records, '换形态不换数据').toEqual(wide.records)

    const exact = await modelOf(panel('p', { items: ['1.2.2.0', '1.2.2.1'] }), {
      card,
      width: wide.recordWidth,
    })
    expect(sceneAt(exact, place).kind, '恰好等于 recordWidth ⇒ 仍然并排').toBe('columns')

    // 对照：单条记录的容器两个阈值重合（没有换行形状），差 1px 就 stacked
    const single = scenes[0]
    expect(single.records.length, '夹具前提：另一个地点只有 1 场戏').toBe(1)
    expect(single.recordWidth, '单条记录：一条记录就是整行').toBe(single.minWidth)
    const singleNarrow = await modelOf(panel('p', { items: ['1.2.2.0', '1.2.2.1'] }), {
      card,
      width: single.minWidth - 1,
    })
    expect(sceneAt(singleNarrow, scenes.indexOf(single)).kind, '单条记录：差 1px ⇒ stacked').toBe('stacked')
  })

  it('产品样例卡：选 1.1.2.2.0 + 1.1.2.2.1 与选 1.1.2.2 同形（含空场景的地点）', async () => {
    const card = sampleCard()
    const whole = await modelOf(panel('p', { items: ['1.1.2.2'] }), { card })
    const leaves = await modelOf(panel('p', { items: ['1.1.2.2.0', '1.1.2.2.1'] }), { card })

    expect(leaves.nodes, '样例卡上选叶子和选容器逐字同形').toEqual(whole.nodes)

    const wholeScenes = sampleSceneNodes(whole)
    const leafScenes = sampleSceneNodes(leaves)
    expect(leafScenes.map((entry) => entry.place)).toEqual(wholeScenes.map((entry) => entry.place))
    const flatScenes = wholeScenes.filter((entry) => entry.scene.kind === 'columns')
    expect(flatScenes.length, '样例里有非空场景字典').toBeGreaterThan(0)
    expect(sceneRecordCount(leafScenes), '记录数与选容器一致').toBe(sceneRecordCount(wholeScenes))
    expect(sceneRecordCount(wholeScenes)).toBeGreaterThan(0)
    for (const entry of leafScenes) {
      if (entry.scene.kind !== 'columns') continue
      for (const record of entry.scene.records) {
        expect(
          record.fields.map((field) => field.code),
          '只显示勾中的描述字段',
        ).toEqual(['1.1.2.2.1'])
      }
    }
    expect(
      wholeScenes.filter((entry) => entry.scene.kind === 'empty').length,
      '样例里有空场景的地点（夹具前提）',
    ).toBeGreaterThan(0)
    expect(
      leafScenes.filter((entry) => entry.scene.kind === 'empty').length,
      '空场景的地点也保持同形（不是整块剪掉）',
    ).toBe(wholeScenes.filter((entry) => entry.scene.kind === 'empty').length)

    const first = flatScenes[0]
    const wholeScene = first.scene
    expect(wholeScene.minWidth, '扁平容器必须给出并排最小宽度').toBeGreaterThan(0)
    expect(wholeScene.recordWidth, '扁平容器必须给出「一条记录」的阈值').toBeGreaterThan(0)

    const wrapped = await modelOf(panel('p', { items: ['1.1.2.2.0', '1.1.2.2.1'] }), {
      card,
      width: wholeScene.minWidth - 1,
    })
    const wrappedScene = sampleSceneNodes(wrapped).find((entry) => entry.place === first.place).scene
    expect(wrappedScene.kind, '整行放不下 ⇒ 换行，仍是 columns').toBe('columns')
    expect(wrappedScene.records, '换形态不换数据').toEqual(wholeScene.records)

    const narrow = await modelOf(panel('p', { items: ['1.1.2.2.0', '1.1.2.2.1'] }), {
      card,
      width: wholeScene.recordWidth - 1,
    })
    const narrowScene = sampleSceneNodes(narrow).find((entry) => entry.place === first.place).scene
    expect(narrowScene.kind, '窄于一条记录 ⇒ stacked').toBe('stacked')
    expect(narrowScene.records, '换形态不换数据').toEqual(wholeScene.records)
  })

  it('产品样例卡：选场景键 1.1.2.2.0 与选容器 1.1.2.2 同形 —— 同一个扁平容器、同样的记录；键根只留键头', async () => {
    // 用户口径里的 `2.2.2.0` / `2.2.2` 在样例卡上是 `1.1.2.2.0` / `1.1.2.2`（区域 → 地点 → 场景，同一形状）。
    const card = sampleCard()
    const whole = await modelOf(panel('p', { items: ['1.1.2.2'] }), { card })
    const keyOnly = await modelOf(panel('p', { items: ['1.1.2.2.0'] }), { card })

    const wholeScenes = sampleSceneNodes(whole)
    const keyScenes = sampleSceneNodes(keyOnly)
    expect(
      keyScenes.map((entry) => entry.place),
      '场景仍在同样的地点分组里（祖先键链不动）',
    ).toEqual(wholeScenes.map((entry) => entry.place))
    expect(
      keyScenes.map((entry) => entry.scene.kind),
      '选容器是 columns / empty，选键也必须是同一个形状（不是 group）',
    ).toEqual(wholeScenes.map((entry) => entry.scene.kind))

    const flatKeyScenes = keyScenes.filter((entry) => entry.scene.kind === 'columns')
    expect(flatKeyScenes.length, '样例里有非空场景字典').toBeGreaterThan(0)
    expect(sceneRecordCount(keyScenes), '记录数与选容器一致').toBe(sceneRecordCount(wholeScenes))
    expect(sceneRecordCount(wholeScenes)).toBeGreaterThan(0)
    expect(
      keyScenes.filter((entry) => entry.scene.kind === 'empty').length,
      '空场景地点与选容器同形（保留「无」）',
    ).toBe(wholeScenes.filter((entry) => entry.scene.kind === 'empty').length)

    for (let at = 0; at < keyScenes.length; at += 1) {
      const keyScene = keyScenes[at].scene
      if (keyScene.kind !== 'columns') continue
      const wholeScene = wholeScenes[at].scene
      expect(keyScene.code).toBe('1.1.2.2')
      expect(
        keyScene.records.map((record) => record.key),
        '记录顺序与选容器一致',
      ).toEqual(wholeScene.records.map((record) => record.key))
      expect(
        keyScene.records.map((record) => record.keyName),
        '键名仍由字典元素名给出',
      ).toEqual(wholeScene.records.map((record) => record.keyName))
      expect(
        keyScene.records.map((record) => record.fields),
        '只留键头：每条记录没有内容字段',
      ).toEqual(keyScene.records.map(() => []))
      expect(
        wholeScene.records.map((record) => record.fields.map((field) => field.code)),
        '选容器仍列出全部内容字段',
      ).toEqual(wholeScene.records.map(() => ['1.1.2.2.1']))
    }

    const first = flatKeyScenes[0]
    expect(first.scene.minWidth, '键头也要有并排最小宽度').toBeGreaterThan(0)
    expect(first.scene.recordWidth, '键头也要有「一条记录」的阈值').toBeGreaterThan(0)
    expect(first.scene.minWidth, '没有内容字段 ⇒ 比选容器窄（minWidth 按实际列宽算）').toBeLessThan(
      wholeScenes.find((entry) => entry.place === first.place).scene.minWidth,
    )

    const wrapped = await modelOf(panel('p', { items: ['1.1.2.2.0'] }), {
      card,
      width: first.scene.minWidth - 1,
    })
    const wrappedScene = sampleSceneNodes(wrapped).find((entry) => entry.place === first.place).scene
    expect(wrappedScene.kind, '整行放不下 ⇒ 换行，仍是 columns').toBe('columns')
    expect(wrappedScene.records, '换形态不换数据').toEqual(first.scene.records)

    const narrow = await modelOf(panel('p', { items: ['1.1.2.2.0'] }), {
      card,
      width: first.scene.recordWidth - 1,
    })
    const narrowScene = sampleSceneNodes(narrow).find((entry) => entry.place === first.place).scene
    expect(narrowScene.kind, '窄于一条记录 ⇒ stacked').toBe('stacked')
    expect(narrowScene.records, '换形态不换数据').toEqual(first.scene.records)
  })

  it('renderPanelModel 不改 panel.items（选容器 / 选叶子 / 选键都一样）', async () => {
    const card = shapeCard()
    for (const items of [['1.2.2'], ['1.2.2.0', '1.2.2.1'], ['1.2.2.0'], ['6'], ['6.0'], ['6.1']]) {
      const current = panel('p', { items: [...items] })
      const before = clone(current)
      await modelOf(current, { card })
      expect(current, `items=${items.join('+')} 不许被渲染改掉`).toEqual(before)
      expect(current.items).toEqual(items)
    }
  })
})
