/**
 * 阶段 5 · 字典转换 · **嵌套字典的键元素换类型**（2026-11-30 · 实现岗 `log.md` §4 新发现）。
 *
 * 这一份只钉一件事：**键元素住在嵌套字典里时**（字典是另一个字典的模板字段），换类型的「值那一半」
 * 必须落进**每个字典实例自己的条目列表**，而不是落成条目上的一个新键。
 *
 * 形状（样例卡 / `stage5Card()`）：
 *
 * ```text
 * 1.1 区域（dictionary）           键 1.1.0
 *   1.1.1 地点（dictionary）        键 1.1.1.0 · 1.1.1.1 描述
 *     1.1.1.2 场景（dictionary）   键 1.1.1.2.0 · 1.1.1.2.1 描述
 * ```
 *
 * 两档嵌套都钉：
 *   · 一格：`1.1.1.0`（地点名，字典套在**顶层字典的条目**里）；
 *   · 两格：`1.1.1.2.0`（场景名，字典套在两层的条目里）。
 *
 * 期望（6 型矩阵 + C6）：键值按矩阵清成整数空值、**在每个字典实例内部**去重；
 * 条目**不许**多出 `1.1.1` / `1.1.1.2` 这样的键；`cardIssues === []`；入参卡一个字节不动。
 */
import { describe, expect, it } from 'vitest'
import { regions, stage5Card } from './support/dict-fixtures.js'
import { treeOf } from './support/stage5-ref-fixtures.js'
import { loadModule } from './support/load.js'

const loadState = () => loadModule('core/statetree.ts', () => import('../src/core/statetree.ts'))

/** 一个 code 的声明（找不到 ⇒ 判据红，不静默跳过） */
function elementOf(card, code) {
  const element = card.state.find((item) => item.code === code)
  expect(element, `卡里应当有元素 ${code}`).toBeTruthy()
  return element
}

/** 某个区域的每个地点条目：键值 + 键集合 */
function placesOf(region) {
  return region['1.1.1'].map((place) => ({
    key: place['1.1.1.0'],
    keys: Object.keys(place).sort(),
    describe: place['1.1.1.1'],
  }))
}

describe('嵌套字典的键元素换类型（实现岗 log.md §4）', () => {
  it('1.1.1.0（字典套在顶层字典的条目里）→ 整数：键值逐个实例清成整数键，条目不许被塞进多余的键', async () => {
    const { setElementType, cardIssues } = await loadState()
    const card = stage5Card()
    const before = JSON.stringify(card)

    const next = setElementType(card, '1.1.1.0', 'integer')

    expect(JSON.stringify(card), '成功转换不改入参（C8）').toBe(before)
    expect(next, '成功的转换返回新卡').not.toBe(card)
    expect(elementOf(next, '1.1.1.0').type, '键元素的 schema 换成整数').toBe('integer')
    expect(elementOf(next, '1.1.1').type, '字典本身的类型不动').toBe('dictionary')

    const tree = treeOf(next)
    const regionsNow = tree['1.1']
    // 每个**字典实例内部**去重：区域 1 有两个地点 ⇒ 0 / 1；区域 2 只有一个 ⇒ 0
    expect(
      regionsNow.map((region) => placesOf(region).map((place) => place.key)),
      '键值按矩阵清成整数空值，并在每个字典实例内部去重',
    ).toEqual([[0, 1], [0]])

    // 条目形状：恰好 id + 键元素 + 模板字段（多一个 `1.1.1` 就是这条 bug 的样子）
    for (const [index, region] of regionsNow.entries()) {
      for (const place of placesOf(region)) {
        expect(place.keys, `区域 ${index} 的地点条目键集合 = id + 1.1.1.0 / .1 / .2`).toEqual([
          '1.1.1.0',
          '1.1.1.1',
          '1.1.1.2',
          'id',
        ])
      }
    }

    // 键以外的格一个字不动（描述 / 场景字典）
    expect(
      regionsNow.flatMap((region) => placesOf(region).map((place) => place.describe)).sort(),
      '描述值一个都不许丢 / 不许串',
    ).toEqual(
      regions()
        .flatMap((region) => region['1.1.1'].map((place) => place['1.1.1.1']))
        .sort(),
    )
    expect(
      regionsNow
        .flatMap((region) =>
          region['1.1.1'].flatMap((place) => place['1.1.1.2'].map((scene) => scene['1.1.1.2.0'])),
        )
        .sort(),
      '场景字典原样留着',
    ).toEqual(['二楼客房', '旅店大堂', '林间空地', '铺面'].sort())

    expect(cardIssues(next), '转换出来的卡必须仍然合法（存得进去）').toEqual([])
  })

  it('1.1.1.2.0（字典套在两层的条目里）→ 整数：同样逐实例清键，条目不许被塞进多余的键', async () => {
    const { setElementType, cardIssues } = await loadState()
    const card = stage5Card()
    const before = JSON.stringify(card)

    const next = setElementType(card, '1.1.1.2.0', 'integer')

    expect(JSON.stringify(card), '更深一层也不许改入参').toBe(before)
    expect(elementOf(next, '1.1.1.2.0').type, '键元素的 schema 换成整数').toBe('integer')

    const tree = treeOf(next)
    const sceneLists = tree['1.1'].flatMap((region) => region['1.1.1'].map((place) => place['1.1.1.2']))
    // 每个地点实例自己的场景列表各自从 0 起：旅店两个 ⇒ 0 / 1；铁匠铺一个 ⇒ 0；雾林一个 ⇒ 0
    expect(
      sceneLists.map((scenes) => scenes.map((scene) => scene['1.1.1.2.0'])),
      '键值逐实例清成整数并去重',
    ).toEqual([[0, 1], [0], [0]])
    for (const scenes of sceneLists) {
      for (const scene of scenes) {
        expect(Object.keys(scene).sort(), '场景条目键集合 = id + 1.1.1.2.0 / .1').toEqual([
          '1.1.1.2.0',
          '1.1.1.2.1',
          'id',
        ])
      }
    }
    expect(
      sceneLists.flatMap((scenes) => scenes.map((scene) => scene['1.1.1.2.1'])).sort(),
      '场景描述原样留着',
    ).toEqual(
      regions()
        .flatMap((region) => region['1.1.1'])
        .flatMap((place) => place['1.1.1.2'])
        .map((scene) => scene['1.1.1.2.1'])
        .sort(),
    )

    expect(cardIssues(next), '转换出来的卡必须仍然合法（存得进去）').toEqual([])
  })

  it('嵌套键元素的探针同样是纯函数：conversionWarningsOf 算完，入参卡逐字不变', async () => {
    const { conversionWarningsOf } = await loadState()
    for (const code of ['1.1.1.0', '1.1.1.2.0']) {
      const card = stage5Card()
      const before = JSON.stringify(card)
      const warnings = conversionWarningsOf(card, code, 'integer')
      expect(Array.isArray(warnings), `${code}：探针返回警告清单`).toBe(true)
      expect(JSON.stringify(card), `${code}：探针只读（编辑器可能点「取消」）`).toBe(before)
    }
  })
})
