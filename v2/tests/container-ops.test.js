/**
 * 容器按条增删改（含嵌套）—— 第 2 关判据。
 *
 * 契约：`.team/leader/2026-12-07/定形-容器增删改.md`（下称「定形」）。这一份钉的是**引擎写入口**
 * `applyWrite({ card, node, tree, path, value, id, delete, op, parent_ids })`：
 *
 *   · `op` 缺省 = `set`（整表替换，旧调用逐字兼容）；`op: 'set'` 与省略 op 落出同一棵树；
 *   · `op: 'add'` —— 数组**追加一条完整 item**、id 由机器生成；字典**新增一个带键条目**、按键升序落盘；
 *     `add` 不许带 `id`（实参 id 与 value 里的 id 都算）；
 *   · `op: 'update'` —— `id` + 完整一条，只换那一条（id 不变、别的条目一个字不动）；
 *   · `op: 'delete'` —— 只有 `id`，只删那一条（带 value ⇒ `E_VALIDATION`）；
 *   · 旧写法 `id` + `value` / `id` + `delete: true`（不带 op）必须仍然工作，且与显式 op 落出同一棵树；
 *   · 嵌套容器用 `parent_ids` 寻址：目标容器每一层祖先容器 item / entry 的 id，**外层在前**，
 *     顶层 `[]` 或省略；缺 / 多 / 错 / 非数组 / 顶层给非空 ⇒ `E_VALIDATION`；
 *   · 权限仍只看 `node.writable`（目标容器 code 或**容器**祖先 code；标量祖先不算），
 *     权限先于值（未授权 + 坏值 ⇒ `E_CHAIN`）；地址 / 值不对 ⇒ `E_VALIDATION` 且 tree 一个字不动。
 *
 * 夹具：`array-fixtures.js` 的 `holdCard` / `nestedCard`、`field-ref-fixtures.js` 的
 * `twoOuterNestedCard`、`conv-fixtures.js` 的 `fieldDictCard`；两层以上的地址（外层在前）另用本文件
 * 底部的三层数组卡（`validateCard` 自证合法，红了先怀疑夹具）。
 */
import { describe, expect, it } from 'vitest'
import { element, holdCard, holdItems, holdSave, nestedCard, nestedItems } from './support/array-fixtures.js'
import { fieldDictCard } from './support/conv-fixtures.js'
import { twoOuterNestedCard, twoOuterNestedItems, withArrayValue } from './support/field-ref-fixtures.js'
import { loadModule } from './support/load.js'

const CJK = /[\u4e00-\u9fff]/

const loadEngine = () => loadModule('core/engine.ts', () => import('../src/core/engine.ts'))
const loadSchema = () => loadModule('core/schema.ts', () => import('../src/core/schema.ts'))
const loadState = () => loadModule('core/statetree.ts', () => import('../src/core/statetree.ts'))

/** `check` 节点 + 给定的写权限（判据只动这一格，别的节点不参与） */
function checkNode(card, writable) {
  return { ...card.chain.find((node) => node.id === 'check'), writable }
}

/** 卡摊平成树（夹具侧的独立算法，不 import 产品代码） */
function treeOf(card) {
  return holdSave(card).tree
}

/**
 * 这一条写**应当成功**：返回新 tree，并断言入参 tree 一个字没动。
 * 产品抛错时把它变成一条可读的断言失败（红证要能读出「功能还没做」，不是一摞堆栈）。
 * `tree` 缺省 = 卡的初始值；连写两条时把上一条的结果传进来（判「目标 id 与 parent_ids 是两回事」）。
 */
async function writeWith(card, writable, args, tree = treeOf(card)) {
  const { applyWrite } = await loadEngine()
  const before = JSON.stringify(tree)
  let written
  try {
    written = applyWrite({ card, node: checkNode(card, writable), tree, ...args })
  } catch (cause) {
    expect(cause.code === undefined ? cause : `${cause.code} ${cause.message}`, '这次写应当成功').toBeNull()
    throw cause
  }
  expect(JSON.stringify(tree), '写成功也不许改入参 tree').toBe(before)
  return written
}

/** 这一条写**应当被拒**（缺省 `E_VALIDATION`）：返回 `{ error, tree }`，并断言入参 tree 一个字没动 */
async function writeErrorWith(card, writable, args, code = 'E_VALIDATION') {
  const { applyWrite } = await loadEngine()
  const tree = treeOf(card)
  const before = JSON.stringify(tree)
  let error = null
  try {
    applyWrite({ card, node: checkNode(card, writable), tree, ...args })
  } catch (cause) {
    error = cause
  }
  expect(error, `这次写应当被拒（期望 ${code}）`).not.toBeNull()
  expect(error.code, '拒绝码').toBe(code)
  expect(error.message, '报文必须是中文').toMatch(CJK)
  expect(JSON.stringify(tree), '失败时入参 tree 一个字不动').toBe(before)
  return { error, tree }
}

/** 一条完整物品（顶层数组的 add / update 载荷） */
function item(name, count) {
  return { '2.4.1': name, '2.4.2': count }
}

/** `twoOuterNestedCard` 的初始值补全：它的第二条 item 缺隐式自身值 `2.4.2.0`，
 * 整 item 校验（`arrayValueFits`）会判它坏 —— 改写的判据不能拿一张本来就坏的树当底。 */
function twoOuterItems() {
  return twoOuterNestedItems().map((outer) => ({
    ...outer,
    '2.4.2': { '2.4.2.0': '', ...outer['2.4.2'] },
  }))
}

/** 两个外层 item 的嵌套卡（内层「附魔」分别 1 / 2 项，外层 id_1 / id_2） */
function twoOuterCard() {
  return withArrayValue(twoOuterNestedCard(), twoOuterItems())
}

/** 三层数组：`2.4` → `2.4.1` → `2.4.1.1`，最内层字段 `2.4.1.1.1`（地址要两个 parent id） */
function deepArrayCard(items) {
  const base = holdCard()
  const state = [
    ...base.state.filter((entry) => entry.code !== '2.4' && !entry.code.startsWith('2.4.')),
    element('2.4', 'array', { name: '背包' }),
    element('2.4.1', 'array', { name: '内袋' }),
    element('2.4.1.1', 'array', { name: '夹层' }),
    element('2.4.1.1.1', 'text', { name: '标签' }),
  ].map((entry) => (entry.code === '2' ? { ...entry, initial: { ...entry.initial, 2.4: items } } : entry))
  return { ...base, state }
}

/** 三层初始值：外层 id_1 → 中层 id_2 → 内层 [id_1]（两个祖先 id 故意不同，顺序写错就会被这条判据抓到） */
function deepItems() {
  return [{ id: 'id_1', '2.4.1': [{ id: 'id_2', '2.4.1.1': [{ id: 'id_1', '2.4.1.1.1': 'X' }] }] }]
}

describe('顶层数组 · add / update / delete（定形 §工具形状）', () => {
  it('add：追加一条完整 item，id 由机器生成，原三项逐字不变', async () => {
    const written = await writeWith(holdCard(), ['2.4'], { path: '2.4', op: 'add', value: item('长弓', 7) })
    expect(written['2.4'], 'append：原三项在前 + 新一条在末尾').toEqual([
      ...holdItems(),
      { id: 'id_4', '2.4.1': '长弓', '2.4.2': 7 },
    ])
    expect(written['2.4'].slice(0, 3), '原三项逐字不变').toEqual(holdItems())
  })

  it('顶层容器给空 parent_ids 与省略等价（定形：顶层 = [] 或省略）', async () => {
    const omitted = await writeWith(holdCard(), ['2.4'], {
      path: '2.4',
      op: 'add',
      value: item('长弓', 7),
    })
    const empty = await writeWith(holdCard(), ['2.4'], {
      path: '2.4',
      parent_ids: [],
      op: 'add',
      value: item('长弓', 7),
    })
    expect(empty, '顶层容器的 parent_ids: [] 必须与省略逐字同树').toEqual(omitted)
    expect(omitted['2.4']).toHaveLength(4)
  })

  it('update：只换 id 指到的那一条，别的 item 与 id 都不动', async () => {
    const written = await writeWith(holdCard(), ['2.4'], {
      path: '2.4',
      op: 'update',
      id: 'id_2',
      value: item('厚斗篷', 2),
    })
    expect(written['2.4']).toEqual([
      holdItems()[0],
      { id: 'id_2', '2.4.1': '厚斗篷', '2.4.2': 2 },
      holdItems()[2],
    ])
  })

  it('delete：只删 id 指到的那一条，其余 item 与顺序都不动', async () => {
    const written = await writeWith(holdCard(), ['2.4'], { path: '2.4', op: 'delete', id: 'id_2' })
    expect(written['2.4']).toEqual([holdItems()[0], holdItems()[2]])
  })

  it('set：省略 op 与显式 op:"set" 落出同一棵树（整表替换，不是追加）', async () => {
    const next = [item('长弓', 7)]
    const omitted = await writeWith(holdCard(), ['2.4'], { path: '2.4', value: next })
    const explicit = await writeWith(holdCard(), ['2.4'], { path: '2.4', op: 'set', value: next })
    expect(explicit, 'op:"set" 与省略 op 必须逐字同树').toEqual(omitted)
    expect(omitted['2.4'], 'set 是整表替换（旧三项消失），不许变成追加').toEqual([
      { id: 'id_4', '2.4.1': '长弓', '2.4.2': 7 },
    ])
  })

  it('旧写法不带 op：id + value = update，id + delete:true = delete（与显式 op 同树）', async () => {
    const legacyUpdate = await writeWith(holdCard(), ['2.4'], {
      path: '2.4',
      id: 'id_2',
      value: item('厚斗篷', 2),
    })
    const opUpdate = await writeWith(holdCard(), ['2.4'], {
      path: '2.4',
      op: 'update',
      id: 'id_2',
      value: item('厚斗篷', 2),
    })
    expect(legacyUpdate, '旧 id + value 必须与 op:"update" 逐字同树').toEqual(opUpdate)

    const legacyDelete = await writeWith(holdCard(), ['2.4'], { path: '2.4', id: 'id_2', delete: true })
    const opDelete = await writeWith(holdCard(), ['2.4'], { path: '2.4', op: 'delete', id: 'id_2' })
    expect(legacyDelete, '旧 id + delete:true 必须与 op:"delete" 逐字同树').toEqual(opDelete)
    expect(legacyDelete['2.4']).toEqual([holdItems()[0], holdItems()[2]])
  })
})

describe('数组 · op 与载荷的形状（定形 §工具形状 的「不许」）', () => {
  const badCalls = [
    ['add 带地址 id', { path: '2.4', op: 'add', id: 'id_9', value: item('长弓', 7) }],
    ['add 的 value 里带 id', { path: '2.4', op: 'add', value: { id: 'id_9', ...item('长弓', 7) } }],
    ['add 给整表（数组）', { path: '2.4', op: 'add', value: [item('长弓', 7)] }],
    ['update 缺 id', { path: '2.4', op: 'update', value: item('长弓', 7) }],
    ['update 的 id 不存在', { path: '2.4', op: 'update', id: 'id_9', value: item('长弓', 7) }],
    ['delete 带 value', { path: '2.4', op: 'delete', id: 'id_2', value: item('长弓', 7) }],
    ['delete 缺 id', { path: '2.4', op: 'delete' }],
    ['未知 op', { path: '2.4', op: 'append', value: [item('长弓', 7)] }],
  ]

  it('add 不许带 id；update / delete 缺 id、delete 带 value、未知 op 一律 E_VALIDATION 且 tree 不动', async () => {
    for (const [note, args] of badCalls) {
      const { error } = await writeErrorWith(holdCard(), ['2.4'], args)
      const said = `${error.message} ${JSON.stringify(error.detail ?? {})}`
      expect(said, `${note}：报文要点到路径或 id`).toMatch(/2\.4|id|op/)
    }
  })
})

describe('op 与别的格矛盾 ⇒ E_VALIDATION（每种 op 只收自己那几格）', () => {
  /** 一次合法的整表（`set` 的 value）：拿它当载荷，看矛盾格会不会被静默忽略 */
  const wholeTable = () => [holdItems()[0], holdItems()[2]]
  /** 一次合法的单条（`add` / `update` 的 value） */
  const oneItem = () => item('长弓', 7)

  it('op:"set" 带 id ⇒ E_VALIDATION（不许静默改成按 id 写 / 或把 id 当空气整表替换）', async () => {
    await writeErrorWith(holdCard(), ['2.4'], {
      path: '2.4',
      op: 'set',
      id: 'id_2',
      value: wholeTable(),
    })
  })

  /** 只挂 `delete:true`（不给 id）：钉的是 set 对 delete 这一格自己的拒绝，不是借 id 那条先撞上的 */
  it('op:"set" 带 delete:true（不带 id）⇒ E_VALIDATION，tree 不动', async () => {
    const { error } = await writeErrorWith(holdCard(), ['2.4'], {
      path: '2.4',
      op: 'set',
      delete: true,
    })
    expect(`${error.message} ${JSON.stringify(error.detail ?? {})}`, '报文要点到 delete').toContain('delete')
  })

  it('op:"set" 带非空 parent_ids ⇒ E_VALIDATION（顶层容器没有祖先，静默忽略就是错地址）', async () => {
    await writeErrorWith(holdCard(), ['2.4'], {
      path: '2.4',
      op: 'set',
      parent_ids: ['id_1'],
      value: wholeTable(),
    })
  })

  it('op:"add" 带 delete:true ⇒ E_VALIDATION（add 只有「加一条」这一种意思）', async () => {
    await writeErrorWith(holdCard(), ['2.4'], {
      path: '2.4',
      op: 'add',
      delete: true,
      value: oneItem(),
    })
  })
})

describe('字典 · add / update / delete（fieldDictCard：键 2.0 / 模板 2.1、2.2）', () => {
  /** 夹具前提：存序是 甲(id_1) / 乙(id_2)，按键升序是 乙 / 甲（乙 U+4E59 < 甲 U+7532） */
  const entry = (id, key, text, note) => ({ id, '2.0': key, 2.1: text, 2.2: note })

  it('add：带键新增一条，id 由机器生成，落盘按键升序（不是追加到末尾），原两条逐字不变', async () => {
    const written = await writeWith(fieldDictCard(), ['2'], {
      path: '2',
      op: 'add',
      value: { '2.0': '丁', 2.1: '四', 2.2: 'D' },
    })
    expect(written['2'], '丁（U+4E01）排在 乙 / 甲 之前 ⇒ 新条目在最前').toEqual([
      entry('id_3', '丁', '四', 'D'),
      entry('id_2', '乙', '二', 'B'),
      entry('id_1', '甲', '一', 'A'),
    ])
    expect(
      written['2'].filter((row) => row.id !== 'id_3'),
      '原两条逐字不变（只是顺序按已有的键升序口径排）',
    ).toEqual([entry('id_2', '乙', '二', 'B'), entry('id_1', '甲', '一', 'A')])
  })

  it('add：键重复 / 缺键 / 带 id ⇒ E_VALIDATION，tree 一个字不动', async () => {
    for (const [note, value] of [
      ['键重复（甲已存在）', { '2.0': '甲', 2.1: '又一', 2.2: 'X' }],
      ['缺键值', { 2.1: '四', 2.2: 'D' }],
      ['value 里带 id', { id: 'id_9', '2.0': '丁', 2.1: '四', 2.2: 'D' }],
    ]) {
      const { error } = await writeErrorWith(fieldDictCard(), ['2'], { path: '2', op: 'add', value })
      const said = `${error.message} ${JSON.stringify(error.detail ?? {})}`
      expect(said, `${note}：报文要点到键或 id`).toMatch(/键|id/)
    }
  })

  it('add：value 用中文名字段（模型看到的那一套）与 code 同义', async () => {
    const written = await writeWith(fieldDictCard(), ['2'], {
      path: '2',
      op: 'add',
      value: { 键名: '丁', 说明: '四', 备注: 'D' },
    })
    expect(written['2'][0], '中文名要映射回 2.0 / 2.1 / 2.2').toEqual(entry('id_3', '丁', '四', 'D'))
  })

  it('update：只换那一条（键改了按新键重排），别的条目原点不动', async () => {
    const written = await writeWith(fieldDictCard(), ['2'], {
      path: '2',
      op: 'update',
      id: 'id_1',
      value: { '2.0': '丙', 2.1: '一', 2.2: 'A' },
    })
    expect(written['2'], '丙（U+4E19）< 乙（U+4E59）⇒ 改完仍是键升序').toEqual([
      entry('id_1', '丙', '一', 'A'),
      entry('id_2', '乙', '二', 'B'),
    ])
    expect(written['2'][1], '没被点到的条目逐字不变').toEqual(entry('id_2', '乙', '二', 'B'))
  })

  it('delete：只删 id 指到的那一条，其余不动', async () => {
    const written = await writeWith(fieldDictCard(), ['2'], { path: '2', op: 'delete', id: 'id_2' })
    expect(written['2']).toEqual([entry('id_1', '甲', '一', 'A')])
  })
})

describe('嵌套数组 · parent_ids 寻址（nestedCard：2.4 的 item id_1 里放 2.4.2.2）', () => {
  it('add：目标 2.4.2.2 追加一条，id 由机器生成（该数组自己的最大 + 1），外层其余字段不动', async () => {
    const written = await writeWith(nestedCard(), ['2.4'], {
      path: '2.4.2.2',
      parent_ids: ['id_1'],
      op: 'add',
      value: { '2.4.2.2.1': '灼热', '2.4.2.2.2': 5 },
    })
    expect(written['2.4'][0]['2.4.2']['2.4.2.2']).toEqual([
      { id: 'id_1', '2.4.2.2.1': '锋锐', '2.4.2.2.2': 2 },
      { id: 'id_2', '2.4.2.2.1': '灼热', '2.4.2.2.2': 5 },
    ])
    expect(written['2.4'][0]['2.4.1']).toBe('短剑')
    expect(written['2.4'][0]['2.4.2']['2.4.2.0']).toBe('')
    expect(written['2.4'][0]['2.4.2']['2.4.2.1']).toBe('普通')
    expect(written['2.4'], '外层只有一条 item，不许被增删').toHaveLength(1)
  })

  it('update：只换目标容器里 id 指到的那一条（目标 id 与外层 id 是两个东西）', async () => {
    const card = nestedCard()
    const added = await writeWith(card, ['2.4'], {
      path: '2.4.2.2',
      parent_ids: ['id_1'],
      op: 'add',
      value: { '2.4.2.2.1': '灼热', '2.4.2.2.2': 5 },
    })
    // 目标 id = id_2（附魔那一条），外层 parent id = id_1：两者不同，混用就会写错层
    const written = await writeWith(
      card,
      ['2.4'],
      {
        path: '2.4.2.2',
        parent_ids: ['id_1'],
        op: 'update',
        id: 'id_2',
        value: { '2.4.2.2.1': '霜咬', '2.4.2.2.2': 3 },
      },
      added,
    )
    expect(written['2.4'][0]['2.4.2']['2.4.2.2']).toEqual([
      { id: 'id_1', '2.4.2.2.1': '锋锐', '2.4.2.2.2': 2 },
      { id: 'id_2', '2.4.2.2.1': '霜咬', '2.4.2.2.2': 3 },
    ])
    expect(written['2.4'][0]['2.4.1']).toBe('短剑')
    expect(written['2.4'][0]['2.4.2']['2.4.2.1']).toBe('普通')
  })

  it('delete：只删目标容器里 id 指到的那一条（删空之后是 []，外层 item 还在）', async () => {
    const card = nestedCard()
    const added = await writeWith(card, ['2.4'], {
      path: '2.4.2.2',
      parent_ids: ['id_1'],
      op: 'add',
      value: { '2.4.2.2.1': '灼热', '2.4.2.2.2': 5 },
    })
    // 删 id_2（不是外层 id_1）：只有目标容器那一条消失
    const one = await writeWith(
      card,
      ['2.4'],
      { path: '2.4.2.2', parent_ids: ['id_1'], op: 'delete', id: 'id_2' },
      added,
    )
    expect(one['2.4'][0]['2.4.2']['2.4.2.2']).toEqual([{ id: 'id_1', '2.4.2.2.1': '锋锐', '2.4.2.2.2': 2 }])
    // 只剩一条时删光 ⇒ []（空容器合法），外层 item 照旧
    const empty = await writeWith(card, ['2.4'], {
      path: '2.4.2.2',
      parent_ids: ['id_1'],
      op: 'delete',
      id: 'id_1',
    })
    expect(empty['2.4'][0]['2.4.2']['2.4.2.2']).toEqual([])
    expect(empty['2.4']).toHaveLength(1)
    expect(empty['2.4'][0]['2.4.1']).toBe('短剑')
  })

  it('别的外层 item 一个字不动（两个外层 item 的卡，只动 id_1 里的附魔）', async () => {
    const card = twoOuterCard()
    const before = treeOf(card)
    const written = await writeWith(card, ['2.4'], {
      path: '2.4.2.2',
      parent_ids: ['id_1'],
      op: 'add',
      value: { '2.4.2.2.1': '灼热', '2.4.2.2.2': 5 },
    })
    expect(written['2.4'][1], '另一个外层 item（id_2）逐字不变').toEqual(before['2.4'][1])
    expect(written['2.4'][0]['2.4.1'], '被点到的外层 item 其余字段也不动').toBe(before['2.4'][0]['2.4.1'])
  })

  it('每个数组各自编号：两层数组的 id 空间互不干扰，同层内 id 唯一', async () => {
    const card = twoOuterCard()
    const first = await writeWith(card, ['2.4'], {
      path: '2.4.2.2',
      parent_ids: ['id_1'],
      op: 'add',
      value: { '2.4.2.2.1': '灼热', '2.4.2.2.2': 5 },
    })
    expect(
      first['2.4'][0]['2.4.2']['2.4.2.2'].map((row) => row.id),
      'id_1 里那一层接着 1 往下编',
    ).toEqual(['id_1', 'id_2'])
    expect(
      first['2.4'][1]['2.4.2']['2.4.2.2'].map((row) => row.id),
      '另一层（id_2 里）已经有 id_2 ⇒ 不受影响、也不撞号',
    ).toEqual(['id_1', 'id_2'])

    const second = await writeWith(card, ['2.4'], {
      path: '2.4.2.2',
      parent_ids: ['id_2'],
      op: 'add',
      value: { '2.4.2.2.1': '回响', '2.4.2.2.2': 9 },
    })
    const ids = second['2.4'][1]['2.4.2']['2.4.2.2'].map((row) => row.id)
    expect(ids, '那一层当前最大是 id_2 ⇒ 新的一条是 id_3').toEqual(['id_1', 'id_2', 'id_3'])
    expect(new Set(ids).size, '同层内 id 唯一').toBe(ids.length)
  })

  it('parent_ids 缺 / 空 / 多 / 错 / 非数组 / 顶层给了非空 ⇒ E_VALIDATION，tree 不动', async () => {
    const value = { '2.4.2.2.1': '灼热', '2.4.2.2.2': 5 }
    const badCalls = [
      ['嵌套目标缺 parent_ids', { path: '2.4.2.2', op: 'add', value }],
      ['嵌套目标给空 parent_ids', { path: '2.4.2.2', parent_ids: [], op: 'add', value }],
      ['多给一个 parent id', { path: '2.4.2.2', parent_ids: ['id_1', 'id_1'], op: 'add', value }],
      ['parent id 不存在', { path: '2.4.2.2', parent_ids: ['id_9'], op: 'add', value }],
      ['parent_ids 不是数组', { path: '2.4.2.2', parent_ids: 'id_1', op: 'add', value }],
      ['顶层容器给了 parent_ids', { path: '2.4', parent_ids: ['id_1'], op: 'add', value: item('长弓', 7) }],
    ]
    for (const [note, args] of badCalls) {
      const { error } = await writeErrorWith(nestedCard(), ['2.4'], args)
      const said = `${error.message} ${JSON.stringify(error.detail ?? {})}`
      expect(said, `${note}：报文要点到地址`).toMatch(/parent|2\.4|id/)
    }
  })
})

describe('三层容器 · parent_ids 外层在前（本文件的 deepArrayCard）', () => {
  it('夹具前提：这张三层卡是合法卡（红了先怀疑夹具，不是功能）', async () => {
    const { validateCard } = await loadSchema()
    const card = deepArrayCard(deepItems())
    expect(() => validateCard(card)).not.toThrow()
    expect(treeOf(card)['2.4'], '夹具的初始值确实是三层').toEqual(deepItems())
  })

  it('两个祖先 id 按外层在前寻址：add 落在最内层数组，外层 / 中层一个字节不动', async () => {
    const card = deepArrayCard(deepItems())
    const written = await writeWith(card, ['2.4'], {
      path: '2.4.1.1',
      parent_ids: ['id_1', 'id_2'],
      op: 'add',
      value: { '2.4.1.1.1': 'Y' },
    })
    expect(written['2.4'][0]['2.4.1'][0]['2.4.1.1']).toEqual([
      { id: 'id_1', '2.4.1.1.1': 'X' },
      { id: 'id_2', '2.4.1.1.1': 'Y' },
    ])
    expect(written['2.4'][0].id, '外层 id 不动').toBe('id_1')
    expect(written['2.4'][0]['2.4.1'][0].id, '中层 id 不动').toBe('id_2')
  })

  it('parent_ids 顺序写反 / 少一层 / 多一层 ⇒ E_VALIDATION，tree 不动', async () => {
    const card = deepArrayCard(deepItems())
    const value = { '2.4.1.1.1': 'Y' }
    for (const [note, parentIds] of [
      ['顺序写反（里层在前）', ['id_2', 'id_1']],
      ['少一层', ['id_1']],
      ['多一层', ['id_1', 'id_2', 'id_1']],
    ]) {
      const { error } = await writeErrorWith(card, ['2.4'], {
        path: '2.4.1.1',
        parent_ids: parentIds,
        op: 'add',
        value,
      })
      const said = `${error.message} ${JSON.stringify(error.detail ?? {})}`
      expect(said, `${note}：报文要点到地址`).toMatch(/parent|2\.4|id/)
    }
  })
})

describe('权限 · 只看 node.writable（目标容器或容器祖先），权限先于值', () => {
  const nestedAdd = {
    path: '2.4.2.2',
    parent_ids: ['id_1'],
    op: 'add',
    value: { '2.4.2.2.1': '灼热', '2.4.2.2.2': 5 },
  }

  it('writable 2.4（容器祖先）授权嵌套 2.4.2.2', async () => {
    const written = await writeWith(nestedCard(), ['2.4'], nestedAdd)
    expect(written['2.4'][0]['2.4.2']['2.4.2.2']).toHaveLength(2)
  })

  it('writable 2.4.2.2（目标容器自己）授权它', async () => {
    const written = await writeWith(nestedCard(), ['2.4.2.2'], nestedAdd)
    expect(written['2.4'][0]['2.4.2']['2.4.2.2']).toHaveLength(2)
  })

  it('无关的 2.1 / 标量祖先 2.4.2 都不授权 ⇒ E_CHAIN', async () => {
    await writeErrorWith(nestedCard(), ['2.1'], nestedAdd, 'E_CHAIN')
    await writeErrorWith(nestedCard(), ['2.4.2'], nestedAdd, 'E_CHAIN')
    // 顶层数组同理：字段引用 2.4.1 不授权整表 / 增删
    const { error } = await writeErrorWith(
      holdCard(),
      ['2.4.1'],
      { path: '2.4', op: 'add', value: item('长弓', 7) },
      'E_CHAIN',
    )
    expect(`${error.message} ${JSON.stringify(error.detail ?? {})}`, '报文要点到被拒的路径').toContain('2.4')
  })

  it('权限先于值：未授权 + 坏地址（缺 parent_ids）/ 坏值 ⇒ 都是 E_CHAIN，不是 E_VALIDATION', async () => {
    await writeErrorWith(
      nestedCard(),
      ['2.1'],
      { path: '2.4.2.2', op: 'add', value: { '2.4.2.2.1': '灼热', '2.4.2.2.2': 5 } },
      'E_CHAIN',
    )
    await writeErrorWith(
      nestedCard(),
      ['2.1'],
      {
        path: '2.4.2.2',
        parent_ids: ['id_1'],
        op: 'add',
        value: { '2.4.2.2.1': '灼热', '2.4.2.2.2': 11 },
      },
      'E_CHAIN',
    )
  })

  it('值不对 ⇒ E_VALIDATION 且 tree 不动（嵌套 add 的强度越界 / delete 的 id 不存在）', async () => {
    await writeErrorWith(nestedCard(), ['2.4'], {
      path: '2.4.2.2',
      parent_ids: ['id_1'],
      op: 'add',
      value: { '2.4.2.2.1': '灼热', '2.4.2.2.2': 11 },
    })
    const { error } = await writeErrorWith(nestedCard(), ['2.4'], {
      path: '2.4.2.2',
      parent_ids: ['id_1'],
      op: 'delete',
      id: 'id_9',
    })
    expect(`${error.message} ${JSON.stringify(error.detail ?? {})}`, '报文要点到未知 id').toContain('id_9')
  })

  it('嵌套 update / delete 也要同一份权限（writable 2.4 可写可删，writable 2.1 一律 E_CHAIN）', async () => {
    const updated = await writeWith(nestedCard(), ['2.4'], {
      path: '2.4.2.2',
      parent_ids: ['id_1'],
      op: 'update',
      id: 'id_1',
      value: { '2.4.2.2.1': '霜咬', '2.4.2.2.2': 3 },
    })
    expect(updated['2.4'][0]['2.4.2']['2.4.2.2'][0]['2.4.2.2.2']).toBe(3)
    await writeErrorWith(
      nestedCard(),
      ['2.1'],
      { path: '2.4.2.2', parent_ids: ['id_1'], op: 'delete', id: 'id_1' },
      'E_CHAIN',
    )
  })
})

describe('夹具自检（红了先怀疑这里）', () => {
  it('nestedCard 的初始值就是文档里那个形状；holdCard 的三项是 id_1..id_3', () => {
    expect(nestedItems()).toEqual([
      {
        id: 'id_1',
        '2.4.1': '短剑',
        '2.4.2': {
          '2.4.2.0': '',
          '2.4.2.1': '普通',
          '2.4.2.2': [{ id: 'id_1', '2.4.2.2.1': '锋锐', '2.4.2.2.2': 2 }],
        },
      },
    ])
    expect(holdItems().map((row) => row.id)).toEqual(['id_1', 'id_2', 'id_3'])
  })

  it('twoOuterCard：补全后的两个外层 item 是合法值（原样的第二条缺 2.4.2.0）', async () => {
    const { arrayValueFits } = await loadState()
    expect(
      twoOuterItems().map((row) => row.id),
      '外层 id_1 / id_2',
    ).toEqual(['id_1', 'id_2'])
    expect(
      arrayValueFits(twoOuterNestedCard().state, '2.4', treeOf(twoOuterCard())['2.4']),
      '补全之后两层数组的值都能过整 item 校验',
    ).toBe(true)
  })
})
