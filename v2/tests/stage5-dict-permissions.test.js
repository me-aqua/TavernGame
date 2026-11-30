/**
 * 阶段 5 · 字典类型 · 判据：**权限闭包**（本批契约 D11；草案 §4.1 表 A / 表 B）。
 *
 * 三态：`N` 无权限 · `E` 显式 code 在 `writable` 里 · `C` 由容器祖先 / ref 源带出。
 * 字典那几行的要点：
 *   · 容器 E/C ⇒ 整表写 / 字段列写 / 按 id 写 / 按 id 删 / `x.0` 列写**全都行**；
 *   · 容器 E **必然包含** `x.0`（能写整个字典就能改名），`x.0` E **不反推**容器；
 *   · `x.0` 列写只改已有条目的键值，不增删条目；只有字段 code E 时**不能**增删条目；
 *   · ref 源是字典时，源容器写权限**只派生 ref 自身值**；反向不派生（写 ref 不获得写源容器）；
 *   · 判序：**先权限（`E_CHAIN`）再值（`E_VALIDATION`）**。
 *
 * ⚠️ 与 ref 批 `stage5-ref-write-matrix.test.js` 的关系：那一份管**数组**的同一张表；
 *    这一份只补字典（`x.0` / 字典容器 / 字典当 ref 源）那几行，不重测数组。
 */
import { describe, expect, it } from 'vitest'
import { regions, roles, stage5Card } from './support/dict-fixtures.js'
import { writeErrorWith, writeWith } from './support/dict-write-helpers.js'

/** 「只改键值」的一列（按新键升序后的顺序：alpha / beta） */
const ROLE_KEYS = ['alpha', 'beta']

describe('D11.1 · 容器权限（E）覆盖整张表', () => {
  it('容器权限 ⇒ 整表写 / 按 id 写 / 按 id 删 / 键列写都行', async () => {
    const card = stage5Card()
    const whole = await writeWith(card, ['3'], { path: '3', value: roles() })
    expect(
      whole['3'].map((entry) => entry.id),
      '整表写：条目还在',
    ).toEqual(['id_1', 'id_2'])

    const byId = await writeWith(card, ['3'], {
      path: '3',
      id: 'id_1',
      value: { ...roles()[0], 3.3: '改过的简介' },
    })
    expect(byId['3'][0]['3.3']).toBe('改过的简介')
    expect(byId['3'][1], '另一条一个字不动').toEqual(roles()[1])

    const deleted = await writeWith(card, ['3'], { path: '3', id: 'id_2', delete: true })
    expect(deleted['3'].map((entry) => entry.id)).toEqual(['id_1'])

    const column = await writeWith(card, ['3'], { path: '3.0', value: ROLE_KEYS })
    expect(
      column['3'].map((entry) => entry['3.0']),
      '容器权限包含键列',
    ).toEqual(ROLE_KEYS)
  })

  it('容器权限 ⇒ x.0 列可写（容器包含键）：只改键值，id 与其余字段不动', async () => {
    const card = stage5Card()
    const written = await writeWith(card, ['3'], { path: '3.0', value: ROLE_KEYS })
    expect(written['3'].map((entry) => entry['3.0'])).toEqual(ROLE_KEYS)
    expect(
      written['3'].map((entry) => entry.id),
      '条目身份不变',
    ).toEqual(['id_1', 'id_2'])
    expect(written['3'][0]['3.1'], '别的字段不动').toBe(roles()[0]['3.1'])
    expect(written['3'][0]['3.5'], '嵌套数组不动').toEqual(roles()[0]['3.5'])
  })

  it('祖先字典容器权限（1.1）⇒ 嵌套字典字段写可以（C）', async () => {
    const card = stage5Card()
    const written = await writeWith(card, ['1.1'], {
      path: '1.1.1',
      value: [regions()[0]['1.1.1'], regions()[1]['1.1.1']],
    })
    expect(
      written['1.1'].map((entry) => entry['1.1.1'].map((place) => place['1.1.1.0'])),
      '每条区域的地点表按外层条目各写一份',
    ).toEqual([['醉猫旅店', '萨伦铁匠铺'], ['雾林']])
  })
})

describe('D11.1 · 键列 E 不反推容器', () => {
  it('只有 3.0 ⇒ 整表写 / 按 id 写 / 按 id 删 ⇒ E_CHAIN', async () => {
    const card = stage5Card()
    await writeErrorWith(card, ['3.0'], { path: '3', value: roles() }, 'E_CHAIN')
    await writeErrorWith(
      card,
      ['3.0'],
      { path: '3', id: 'id_1', value: { ...roles()[0], 3.3: '改' } },
      'E_CHAIN',
    )
    await writeErrorWith(card, ['3.0'], { path: '3', id: 'id_2', delete: true }, 'E_CHAIN')
  })

  it('只有 3.0 ⇒ 普通字段列（3.1）⇒ E_CHAIN', async () => {
    await writeErrorWith(stage5Card(), ['3.0'], { path: '3.1', value: ['女', '男'] }, 'E_CHAIN')
  })
})

describe('D11.1 · 字段 code E 只授权那一列', () => {
  it('字段 code E（3.1）⇒ 那一列可写；整表写仍 E_CHAIN', async () => {
    const card = stage5Card()
    const written = await writeWith(card, ['3.1'], { path: '3.1', value: ['男', '女'] })
    expect(
      written['3'].map((entry) => entry['3.1']),
      '只改性别这一列',
    ).toEqual(['男', '女'])
    expect(
      written['3'].map((entry) => entry.id),
      '条目不增删',
    ).toEqual(['id_1', 'id_2'])
    await writeErrorWith(card, ['3.1'], { path: '3', value: roles() }, 'E_CHAIN')
  })
})

describe('D11.3 · 源是字典的 ref：只派生自身值', () => {
  it('写源容器（1.1.1.2）⇒ 派生 ref 自身值可写（2.8）', async () => {
    const card = stage5Card()
    const written = await writeWith(card, ['1.1.1.2'], {
      path: '2.8',
      value: { scope: ['id_1', 'id_1'], id: 'id_1' },
    })
    expect(written['2.8'], '源容器权限派生 ref 自身值').toEqual({
      scope: ['id_1', 'id_1'],
      id: 'id_1',
    })
  })

  it('写 ref（2.7）不派生写源容器 ⇒ E_CHAIN', async () => {
    await writeErrorWith(stage5Card(), ['2.7'], { path: '1.1.1.2', value: [] }, 'E_CHAIN')
  })

  it('判序：越权 + 坏值 ⇒ 先报 E_CHAIN', async () => {
    await writeErrorWith(stage5Card(), [], { path: '3', id: 'id_99', value: { 坏: 1 } }, 'E_CHAIN')
  })
})
