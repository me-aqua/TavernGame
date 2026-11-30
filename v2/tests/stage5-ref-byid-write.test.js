/**
 * 阶段 5 · ref 结构改造 · 判据 3：**数组按 id 写 / 按 id 删**（`CONTRACT-stage5-ref.md` R3；草案 §4.2）。
 *
 * 新增入口（现在**不存在**，所以这一份按契约是红的）：
 *   · 写：`{ path: '2.4', id: 'id_2', value: <完整 item> }` —— 只换那一条；
 *   · 删：`{ path: '2.4', id: 'id_2', delete: true }`；
 *   · 按 id 写与整表写落出的树**逐字相同**（同一条数据、同一组字段）；
 *   · 不能新增（未知 id ⇒ `E_VALIDATION`）、不能改 id；删除走与整表删 item 同一套引用级联；
 *   · 工具面：`write_state` 的 schema 声明 `id` / `delete`，执行器读同名实参。
 *
 * ⚠️ 今天 `applyWrite({ id })` 会把 `id` 当空气（整表写路径）⇒ 断言在「按 id 只动一条」那一步红。
 */
import { describe, expect, it } from 'vitest'
import { bagItems, nodeOf, refCard, treeOf } from './support/stage5-ref-fixtures.js'
import { loadModule } from './support/load.js'

const loadEngine = () => loadModule('core/engine.ts', () => import('../src/core/engine.ts'))
const loadTools = () =>
  loadModule('core/tool-definitions.ts', () => import('../src/core/tool-definitions.ts'))

const CJK = /[\u4e00-\u9fff]/

function errorOf(run) {
  try {
    run()
    return null
  } catch (cause) {
    return cause
  }
}

/** 用给定 writable 写一条路径（`args` 里可以带 id / delete） */
async function writeWith(card, writable, args) {
  const { applyWrite } = await loadEngine()
  const node = { ...nodeOf(card, 'check'), writable }
  try {
    return applyWrite({ card, node, tree: treeOf(card), ...args })
  } catch (cause) {
    // 这一条写应当成功：把产品抛的错变成一条断言失败（红证要能读出「功能还没做」，不是堆栈）
    expect(cause.code === undefined ? cause : `${cause.code} ${cause.message}`, '这次写应当成功').toBeNull()
    throw cause
  }
}

/** 同上，但期望被拒；返回抛出来的错误（没抛 ⇒ null） */
async function writeErrorWith(card, writable, args) {
  const { applyWrite } = await loadEngine()
  const node = { ...nodeOf(card, 'check'), writable }
  return errorOf(() => applyWrite({ card, node, tree: treeOf(card), ...args }))
}

/** 改过的斗篷（数量 1 ⇒ 2），按 id 写 / 整表写共用同一份数据 */
function cloakWithCount(count) {
  return { '2.4.1': '斗篷', '2.4.2': count, '2.4.3': '是' }
}

describe('R3.1 / R3.6 · 按 id 写只动那一条，且与整表写同树', () => {
  it('按 id 写只换那一条，其余 item 顺序 / 内容不动', async () => {
    const card = refCard()
    const written = await writeWith(card, ['2.4'], {
      path: '2.4',
      id: 'id_2',
      value: cloakWithCount(2),
    })
    expect(written['2.4']).toHaveLength(3)
    expect(written['2.4'][0], 'id_1 一个字不动').toEqual(bagItems()[0])
    expect(written['2.4'][2], 'id_3 一个字不动').toEqual(bagItems()[2])
    expect(written['2.4'][1]).toEqual({ id: 'id_2', ...cloakWithCount(2) })
  })

  it('按 id 写与整表写落出逐字相同的树', async () => {
    const card = refCard()
    const byId = await writeWith(card, ['2.4'], {
      path: '2.4',
      id: 'id_2',
      value: cloakWithCount(2),
    })
    const list = bagItems().map((item) => (item.id === 'id_2' ? { ...item, '2.4.2': 2 } : item))
    const wholeTable = await writeWith(card, ['2.4'], { path: '2.4', value: list })
    expect(JSON.stringify(byId), '按 id 写与整表写必须是同一棵树').toBe(JSON.stringify(wholeTable))
  })

  it('value.id 与地址 id 一致时也照收（幂等）', async () => {
    const card = refCard()
    const written = await writeWith(card, ['2.4'], {
      path: '2.4',
      id: 'id_2',
      value: { id: 'id_2', ...cloakWithCount(2) },
    })
    expect(written['2.4'][1]).toEqual({ id: 'id_2', ...cloakWithCount(2) })
  })
})

describe('R3.2 / R3.7 · 按 id 删', () => {
  it('按 id 删：那一条消失，其余不动', async () => {
    const card = refCard()
    const written = await writeWith(card, ['2.4'], { path: '2.4', id: 'id_3', delete: true })
    expect(written['2.4'].map((item) => item.id)).toEqual(['id_1', 'id_2'])
  })

  it('删被 ref 指向的 item ⇒ E_VALIDATION 点名 2.5，tree 不动', async () => {
    const card = refCard()
    const error = await writeErrorWith(card, ['2.4'], { path: '2.4', id: 'id_1', delete: true })
    expect(error, '2.5 正指着 id_1 ⇒ 不能删').not.toBeNull()
    expect(error.code).toBe('E_VALIDATION')
    expect(error.message, '报文要点名引用者').toContain('2.5')
    expect(error.message).toMatch(CJK)
  })

  it('删没被指向的 item ⇒ 成功；新 item 只走整表写（id 从当前最大 + 1 生成）', async () => {
    const card = refCard()
    const deleted = await writeWith(card, ['2.4'], { path: '2.4', id: 'id_3', delete: true })
    expect(deleted['2.4'].map((item) => item.id)).toEqual(['id_1', 'id_2'])
    const appended = await writeWith(card, ['2.4'], {
      path: '2.4',
      value: [...bagItems().slice(0, 2), { '2.4.1': '火把', '2.4.2': 1, '2.4.3': '是' }],
    })
    expect(
      appended['2.4'].map((item) => item.id),
      '新增 item 由整表写生成 id',
    ).toEqual(['id_1', 'id_2', 'id_3'])
    expect(appended['2.4'][2]['2.4.1']).toBe('火把')
  })
})

describe('R3.3 / R3.4 / R3.5 · 拒绝的形状', () => {
  it('value.id 与地址 id 不一致 ⇒ E_VALIDATION', async () => {
    const error = await writeErrorWith(refCard(), ['2.4'], {
      path: '2.4',
      id: 'id_2',
      value: { id: 'id_3', ...cloakWithCount(2) },
    })
    expect(error, '不能借按 id 写改 id').not.toBeNull()
    expect(error.code).toBe('E_VALIDATION')
  })

  it('未知 id ⇒ E_VALIDATION（不新增 item），tree 不变、条数不变', async () => {
    const { applyWrite } = await loadEngine()
    const card = refCard()
    const tree = treeOf(card)
    const before = JSON.stringify(tree)
    const node = { ...nodeOf(card, 'check'), writable: ['2.4'] }
    const error = errorOf(() =>
      applyWrite({ card, node, tree, path: '2.4', id: 'id_99', value: cloakWithCount(2) }),
    )
    expect(error, '按 id 写不能新增').not.toBeNull()
    expect(error.code).toBe('E_VALIDATION')
    expect(error.detail?.id, '报文详情要点名 id').toBe('id_99')
    expect(JSON.stringify(tree), '失败不改进参 tree').toBe(before)
  })

  it('path 不是容器（字段 code）⇒ E_VALIDATION', async () => {
    const error = await writeErrorWith(refCard(), ['2.4'], {
      path: '2.4.1',
      id: 'id_2',
      value: '斗篷',
    })
    expect(error, '按 id 写的地址必须是容器 code').not.toBeNull()
    expect(error.code).toBe('E_VALIDATION')
  })

  it('delete 与 value 同时给 ⇒ E_VALIDATION（歧义不猜）', async () => {
    const error = await writeErrorWith(refCard(), ['2.4'], {
      path: '2.4',
      id: 'id_2',
      value: cloakWithCount(2),
      delete: true,
    })
    expect(error, '两种意图不能同时给').not.toBeNull()
    expect(error.code).toBe('E_VALIDATION')
  })
})

describe('R3.8 · 工具面声明 id / delete', () => {
  it('write_state 的 schema 声明 id / delete，执行器同名透传', async () => {
    const { TOOL_DEFINITIONS, writeStateArgsOf } = await loadTools()
    const properties = TOOL_DEFINITIONS.write_state.inputSchema.properties
    expect(properties.id, 'schema 必须有 id 参数').toBeTruthy()
    expect(properties.delete, 'schema 必须有 delete 参数').toBeTruthy()
    const args = writeStateArgsOf({ path: '2.4', id: 'id_2', delete: true })
    expect(args, '执行器读到的实参名与 schema 同名').toMatchObject({ path: '2.4', id: 'id_2', delete: true })
  })
})
