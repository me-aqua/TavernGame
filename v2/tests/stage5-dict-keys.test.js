/**
 * 阶段 5 · 字典类型 · 判据：**键规则**（本批契约 D7；草案 §2）。
 *
 * 键值（`<D>.0`）是条目的业务身份，四条硬约束都在**值层**（`saveTreeIssues` / `validateSave` / 写入共用一把尺）：
 *   · 非空（去首尾空白后非空）；同一字典内唯一；长度 ≤ 64；不许控制字符；
 *   · 键的类型由键元素的 `type` 决定（text / integer / enum），整数键按数值判重；
 *   · 不同字典之间同名合法（`id` 才是全局身份），同一字典内重复 ⇒ `E_VALIDATION`；
 *   · 键值改名**不影响引用**：ref 指向 entry `id`，不指向键值（草案 §5.3）。
 *
 * ⚠️ 这一份只判「存档校验」这一侧；写入侧同一把尺的判据在 `stage5-dict-write.test.js`。
 */
import { describe, expect, it } from 'vitest'
import { saveOf, treeOf, withTreeValue } from './support/stage5-ref-fixtures.js'
import { regions, slotEntries, stage5Card, weatherEntries } from './support/dict-fixtures.js'
import { loadModule } from './support/load.js'

const loadState = () => loadModule('core/statetree.ts', () => import('../src/core/statetree.ts'))
const loadSchema = () => loadModule('core/schema.ts', () => import('../src/core/schema.ts'))

const CJK = /[\u4e00-\u9fff]/
/** 键规则的报文必须出现「键」字（本批契约 DC10） */
const KEY_WORD = /键/

function errorOf(run) {
  try {
    run()
    return null
  } catch (cause) {
    return cause
  }
}

/** 把区域条目列表换成一份只改键值的版本（下标对不上就用原键） */
function withKeys(...keys) {
  return regions().map((entry, index) => ({ ...entry, '1.1.0': keys[index] ?? entry['1.1.0'] }))
}

/** 换掉 `1.1` 那一份树值 */
function withRegionTree(tree, list) {
  return withTreeValue(tree, '1.1', list)
}

/** 期望这份树被拒；返回错误（`E_VALIDATION` + 中文 + 点名键） */
async function expectKeyReject(tree, note) {
  const { validateSave } = await loadSchema()
  const card = stage5Card()
  const error = errorOf(() => validateSave(saveOf(card, { tree }), card))
  expect(error, `${note}：应当被拒`).not.toBeNull()
  expect(error.code, `${note}：值错是 E_VALIDATION`).toBe('E_VALIDATION')
  expect(error.message, `${note}：报文必须是中文`).toMatch(CJK)
  return error
}

describe('D7 · 键规则', () => {
  it('目标形状的树本身合法（键规则的正控基线）', async () => {
    const { validateSave } = await loadSchema()
    const { saveTreeIssues } = await loadState()
    const card = stage5Card()
    expect(saveTreeIssues(card, treeOf(card)), '基线树必须干净').toEqual([])
    expect(() => validateSave(saveOf(card), card), '基线存档也应当过').not.toThrow()
  })

  it('键值非空：空串 / 只含空白 ⇒ 存档被拒（报文点名键）', async () => {
    for (const key of ['', '   ', '\u3000']) {
      const error = await expectKeyReject(
        withRegionTree(treeOf(stage5Card()), withKeys(key)),
        `键值 ${JSON.stringify(key)}`,
      )
      expect(error.message, `报文要点出键值不合法（${JSON.stringify(key)}）`).toMatch(KEY_WORD)
    }
  })

  it('键值同字典内唯一：两条同名 ⇒ 存档被拒（报文点名重复的键）', async () => {
    const error = await expectKeyReject(
      withRegionTree(treeOf(stage5Card()), withKeys('晨风镇', '晨风镇')),
      '两条同名区域',
    )
    expect(error.message, '报文要点名重复的键值').toContain('晨风镇')
    expect(`${error.message} ${JSON.stringify(error.detail ?? {})}`, '报文要点名字典 1.1').toContain('1.1')
  })

  it('键值长度上限 64：64 字符合法，65 字符被拒', async () => {
    const { validateSave } = await loadSchema()
    const card = stage5Card()
    const base = treeOf(card)
    const ok = '甲'.repeat(64)
    expect(
      () => validateSave(saveOf(card, { tree: withRegionTree(base, withKeys(ok)) }), card),
      '64 字符合法',
    ).not.toThrow()
    const error = await expectKeyReject(withRegionTree(base, withKeys('甲'.repeat(65))), '65 字符')
    expect(error.message, '报文要点出上限 64').toContain('64')
  })

  it('键值不许有控制字符：中文 / 空格 / 标点都合法，控制字符被拒', async () => {
    const { validateSave } = await loadSchema()
    const card = stage5Card()
    const base = treeOf(card)
    for (const ok of ['北 门 · 码头', '北门 (旧)', 'North Gate', 'a b c']) {
      expect(
        () => validateSave(saveOf(card, { tree: withRegionTree(base, withKeys(ok)) }), card),
        `${JSON.stringify(ok)} 应当合法`,
      ).not.toThrow()
    }
    for (const bad of ['北\u0001门', '北\u0000门', '北\u007f门']) {
      const error = await expectKeyReject(
        withRegionTree(base, withKeys(bad)),
        `键值带控制字符 ${JSON.stringify(bad)}`,
      )
      expect(error.message, '报文要点出键值不合法').toMatch(KEY_WORD)
    }
  })

  it('不同字典里同名合法；同一字典内嵌套条目各自判重', async () => {
    const { validateSave } = await loadSchema()
    const card = stage5Card()
    const tree = treeOf(card)
    // 同名**只跨字典**：区域 0 的「地点字典」与区域 1 的「地点字典」是两份字典 ⇒ 各有一个「同名地点」合法。
    // （每个区域内部仍然各自唯一：区域 0 余下那个地点、区域 1 唯一那个地点都不同名。）
    const sameNameAcross = tree['1.1'].map((region) => ({
      ...region,
      '1.1.1': region['1.1.1'].map((place, index) =>
        index === 0 ? { ...place, '1.1.1.0': '同名地点' } : place,
      ),
    }))
    expect(
      sameNameAcross[0]['1.1.1'].map((place) => place['1.1.1.0']),
      '区域 0 自己的地点名仍各自唯一',
    ).toEqual(['同名地点', '萨伦铁匠铺'])
    expect(
      sameNameAcross[1]['1.1.1'].map((place) => place['1.1.1.0']),
      '区域 1 自己的地点名仍然唯一',
    ).toEqual(['同名地点'])
    expect(
      () => validateSave(saveOf(card, { tree: withRegionTree(tree, sameNameAcross) }), card),
      '不同地点字典里的同名键互不影响',
    ).not.toThrow()
    // 同一个地点字典里两条同名 ⇒ 拒（区域 0 的两个地点都叫「同名地点」）
    const sameNameWithin = tree['1.1'].map((region, index) =>
      index === 0
        ? {
            ...region,
            '1.1.1': region['1.1.1'].map((place) => ({ ...place, '1.1.1.0': '同名地点' })),
          }
        : region,
    )
    await expectKeyReject(withRegionTree(tree, sameNameWithin), '同一个地点字典里两条同名')
  })

  it('整数键按数值判重与比较：1 与 1 重复，字符串 1 不是整数键', async () => {
    const { validateSave } = await loadSchema()
    const card = stage5Card()
    const tree = treeOf(card)
    expect(
      () => validateSave(saveOf(card, { tree: withTreeValue(tree, '4.3', slotEntries()) }), card),
      '整数键的正控',
    ).not.toThrow()
    const duplicate = [
      { id: 'id_1', '4.3.0': 1, '4.3.1': '甲' },
      { id: 'id_2', '4.3.0': 1, '4.3.1': '乙' },
    ]
    const dupError = await expectKeyReject(withTreeValue(tree, '4.3', duplicate), '整数键重复')
    expect(dupError.message, '报文要点出键值重复').toMatch(KEY_WORD)
    const stringKey = [
      { id: 'id_1', '4.3.0': '1', '4.3.1': '甲' },
      { id: 'id_2', '4.3.0': 2, '4.3.1': '乙' },
    ]
    const typeError = await expectKeyReject(withTreeValue(tree, '4.3', stringKey), '整数键写成字符串')
    expect(typeError.message, '报文要点出键的类型不对').toMatch(KEY_WORD)
  })

  it('enum 键必须在白名单里', async () => {
    const { validateSave } = await loadSchema()
    const card = stage5Card()
    const tree = treeOf(card)
    expect(
      () => validateSave(saveOf(card, { tree: withTreeValue(tree, '4.5', weatherEntries()) }), card),
      'enum 键的正控（晴 / 雨）',
    ).not.toThrow()
    const outside = [
      { id: 'id_1', '4.5.0': '雪', '4.5.1': '冷' },
      { id: 'id_2', '4.5.0': '雨', '4.5.1': '湿' },
    ]
    const error = await expectKeyReject(withTreeValue(tree, '4.5', outside), '键值不在白名单里')
    expect(error.message, '报文要点出键值不在白名单').toMatch(KEY_WORD)
  })

  it('键值改名不影响引用：ref 指向 entry id，不指向键值', async () => {
    const { validateSave } = await loadSchema()
    const card = stage5Card()
    const base = treeOf(card)
    const renamed = withRegionTree(base, withKeys('晨风镇改名', '镇郊改名'))
    expect(
      () => validateSave(saveOf(card, { tree: renamed }), card),
      '改键值之后树仍然合法（引用看的是 id）',
    ).not.toThrow()
    expect(renamed['2.7'], '2.7 的值一个字不动').toEqual(base['2.7'])
    expect(renamed['3'][0]['3.4'], '3.4 的值一个字不动').toEqual(base['3'][0]['3.4'])
    expect(renamed['1.1'][0].id, '条目 id 不变').toBe(base['1.1'][0].id)
  })
})
