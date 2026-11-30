/**
 * 阶段 5 · 字典类型 · 判据：**值模板与交叉矩阵**（本批契约 D4；草案 §3 / §6）。
 *
 * 字典的每一条 entry 都填**同一份值模板**（`<D>.1 … <D>.n`），模板里可以是
 * text / integer / enum / array / dictionary / ref（不是 time）。这一份把草案 §6
 * 交叉矩阵里「外层或内层是字典」的那几格逐格钉住：
 *
 *   · dictionary→text（`3.3`）· dictionary→有孩子的文本（`4.6.1`）· dictionary→array（`4.4.2.1`）
 *   · dictionary→dictionary（`1.1.1` → `1.1.1.2`）· dictionary→ref（`3.4`）
 *   · array→dictionary（`4.4` item 的 `4.4.2`）· 结构里的 dictionary（`4.3`）
 *   · ref→dictionary（`4.7` 的源是顶层字典 `3`）
 *
 * ⚠️ 这些判据只碰「字典这一层」的语义；ref 自身的结构（恰好一个目标 / scope 规则）归 ref 批，
 *    这里用到 `{ scope, id }` 只是因为它住在字典条目里。
 */
import { describe, expect, it } from 'vitest'
import { elementOf, saveOf, treeOf, withTreeValue } from './support/stage5-ref-fixtures.js'
import { groupRows, layoutEntries, stage5Card } from './support/dict-fixtures.js'
import { loadModule } from './support/load.js'

const loadState = () => loadModule('core/statetree.ts', () => import('../src/core/statetree.ts'))
const loadSchema = () => loadModule('core/schema.ts', () => import('../src/core/schema.ts'))

const CJK = /[\u4e00-\u9fff]/

function errorOf(run) {
  try {
    run()
    return null
  } catch (cause) {
    return cause
  }
}

/** 这份树必须合法（「正控」：目标形状本身过得了存档校验） */
async function expectTreeOk(tree, note) {
  const { validateSave } = await loadSchema()
  const card = stage5Card()
  const error = errorOf(() => validateSave(saveOf(card, { tree }), card))
  expect(error === null ? null : `${error.code} ${error.message}`, `${note}：这份树应当合法`).toBeNull()
}

/** 这份树必须被拒（`E_VALIDATION` + 中文），返回错误 */
async function expectTreeReject(tree, note) {
  const { validateSave } = await loadSchema()
  const card = stage5Card()
  const error = errorOf(() => validateSave(saveOf(card, { tree }), card))
  expect(error, `${note}：应当被拒`).not.toBeNull()
  expect(error.code, `${note}：值错是 E_VALIDATION`).toBe('E_VALIDATION')
  expect(error.message, `${note}：报文必须是中文`).toMatch(CJK)
  return error
}

describe('D4 · 值模板的交叉矩阵（草案 §6）', () => {
  it('dictionary→text：条目值就是模板那一格，改值不改键与 id', async () => {
    const base = treeOf(stage5Card())
    const next = base['3'].map((entry, index) => (index === 0 ? { ...entry, 3.3: '换了一句简介' } : entry))
    const tree = withTreeValue(base, '3', next)
    await expectTreeOk(tree, '改角色简介')
    expect(tree['3'][0]['3.3'], '新值进树').toBe('换了一句简介')
    expect(tree['3'][0]['3.0'], '键不动').toBe(base['3'][0]['3.0'])
    expect(tree['3'][0].id, 'id 不动').toBe(base['3'][0].id)
  })

  it('dictionary→有孩子的文本：条目里那格可读可写（own + 孩子）', async () => {
    const base = treeOf(stage5Card())
    const grown = layoutEntries().map((entry) => ({
      ...entry,
      '4.6.1': { '4.6.1.0': '', '4.6.1.1': 3, '4.6.1.2': 4 },
    }))
    await expectTreeOk(withTreeValue(base, '4.6', grown), '有孩子的文本字段换值')
    const broken = layoutEntries().map((entry) => ({ ...entry, '4.6.1': { '4.6.1.1': 3 } }))
    const error = await expectTreeReject(withTreeValue(base, '4.6', broken), '字段缺自身值那一格')
    expect(`${error.message} ${JSON.stringify(error.detail ?? {})}`, '报文要点到 4.6').toContain('4.6')
  })

  it('dictionary→array：条目里数组可增删项，item id 稳定', async () => {
    const base = treeOf(stage5Card())
    const grown = groupRows().map((row) => ({
      ...row,
      '4.4.2': row['4.4.2'].map((tag) =>
        tag['4.4.2.0'] === '红'
          ? {
              ...tag,
              '4.4.2.1': [...tag['4.4.2.1'], { id: 'id_2', '4.4.2.1.1': '朱' }],
            }
          : tag,
      ),
    }))
    const tree = withTreeValue(base, '4.4', grown)
    await expectTreeOk(tree, '条目里的数组加一项')
    expect(
      tree['4.4'][0]['4.4.2'][0]['4.4.2.1'].map((alias) => alias.id),
      'item id 稳定',
    ).toEqual(['id_1', 'id_2'])
    expect(tree['4.4'][0]['4.4.2'][0]['4.4.2.1'][0]['4.4.2.1.1'], '老 item 内容不动').toBe('赤')
  })

  it('dictionary→dictionary：三层嵌套按同一套规则（内层同样要判条目形状）', async () => {
    const base = treeOf(stage5Card())
    const broken = base['1.1'].map((region) => ({
      ...region,
      '1.1.1': region['1.1.1'].map((place) => ({
        ...place,
        // 场景条目只留键元素，丢掉模板字段 1.1.1.2.1
        '1.1.1.2': place['1.1.1.2'].map((scene) => ({
          id: scene.id,
          '1.1.1.2.0': scene['1.1.1.2.0'],
        })),
      })),
    }))
    const error = await expectTreeReject(withTreeValue(base, '1.1', broken), '内层场景条目缺一个模板字段')
    expect(`${error.message} ${JSON.stringify(error.detail ?? {})}`, '报文要点到 1.1.1.2').toContain(
      '1.1.1.2',
    )
  })

  it('dictionary→ref：条目里的引用是 { scope, id }，指向字典条目', async () => {
    const base = treeOf(stage5Card())
    await expectTreeOk(base, '3.4 的嵌套引用正控')
    const topLevelShape = base['3'].map((entry, index) => (index === 0 ? { ...entry, 3.4: 'id_2' } : entry))
    await expectTreeReject(
      withTreeValue(base, '3', topLevelShape),
      '3.4 的源是嵌套字典 ⇒ 值必须是 { scope, id }，不是裸 id',
    )
    const missing = base['3'].map((entry, index) =>
      index === 0 ? { ...entry, 3.4: { scope: ['id_1'], id: 'id_99' } } : entry,
    )
    await expectTreeReject(withTreeValue(base, '3', missing), '3.4 指向不存在的地点')
  })

  it('array→dictionary：数组 item 的字段是字典', async () => {
    const base = treeOf(stage5Card())
    const row = base['4.4'][0]
    expect(row['4.4.2'], '4.4 的 item 里 4.4.2 是标签字典').toHaveLength(2)
    expect(
      row['4.4.2'].map((tag) => tag['4.4.2.0']),
      '标签字典按 x.0 升序',
    ).toEqual(['红', '蓝'])
    await expectTreeOk(base, '数组 item 里的字典正控')
    const broken = [{ ...row, '4.4.2': [{ id: 'id_1', '4.4.2.0': '红' }] }]
    await expectTreeReject(withTreeValue(base, '4.4', broken), 'item 里的标签条目缺模板字段')
  })

  it('结构里的字典（4.3）：值路径只有它自己一条', async () => {
    const { pathsOf } = await loadState()
    const card = stage5Card()
    const base = treeOf(card)
    expect(pathsOf(card.state, '4.3'), '4.3 是字典容器 ⇒ 只有它自己').toEqual(['4.3'])
    expect(base['4.3'], '4.3 的值是条目列表').toHaveLength(2)
    expect(
      base['4.3'].map((entry) => entry['4.3.0']),
      '整数键按数值升序',
    ).toEqual([1, 2])
    await expectTreeOk(base, '结构里的字典正控')
  })

  it('ref→dictionary：源是顶层字典时按 id 投影出键与字段', async () => {
    const card = stage5Card()
    const base = treeOf(card)
    const { refValueOf } = await loadState()
    const element = elementOf(card, '4.7')
    const projected = refValueOf(card.state, element, base['4.7'], base['3'])
    expect(typeof projected, '投影是一个对象，不是 null / 数组').toBe('object')
    expect(projected, '4.7 应当投影出队长的角色名').toMatchObject({ 角色名: '萨伦' })
  })
})
