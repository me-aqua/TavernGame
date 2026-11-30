/**
 * 阶段 5 · 字典类型 · 判据：**容器写**（本批契约 D8 / D9 / D10；草案 §4 / §4.2）。
 *
 * 字典与数组共用同一个写入口（`applyWrite({ card, node, tree, path, value, id, delete })`）：
 *   · 整表写 `{ path: '<D>', value: [entry…] }` —— 可增删条目，新条目由机器生成 `id_N`；
 *   · 字段列写 `{ path: '<D>.k', value: [...] }` —— 按键升序逐条写这一格，不增删条目；
 *   · 按 id 写 `{ path: '<D>', id, value: <完整 entry> }` —— 只换那一条；
 *   · 按 id 删 `{ path: '<D>', id, delete: true }` —— 走同一套引用级联检查。
 *
 * 四条硬判据：**写盘按键升序**（D8）、**按 id 写与整表写逐字同树**（D9.5）、
 * **新增只走整表写**（D9.6）、**坏形状一律 `E_VALIDATION` 且 tree 不动**（D10）。
 */
import { describe, expect, it } from 'vitest'
import { saveOf, treeOf, withTreeValue } from './support/stage5-ref-fixtures.js'
import { regions, roles, stage5Card, withTableValue } from './support/dict-fixtures.js'
import { writeErrorWith, writeWith } from './support/dict-write-helpers.js'
import { loadModule } from './support/load.js'

const loadSchema = () => loadModule('core/schema.ts', () => import('../src/core/schema.ts'))

function errorOf(run) {
  try {
    run()
    return null
  } catch (cause) {
    return cause
  }
}

/** 一份只改键值的区域列表（`1.1.1` 原样） */
function regionsWithKeys(...keys) {
  return regions().map((entry, index) => ({
    ...entry,
    '1.1.0': keys[index] ?? entry['1.1.0'],
  }))
}

/** 只有键、没有地点的区域条目（**会删掉被引用的地点 / 场景** ⇒ 只给「本来就该被拒」的判据用） */
function bareRegion(id, key) {
  return { id, '1.1.0': key, '1.1.1': [] }
}

describe('D9.1 / D9.6 · 整表写（新增只走这一条）', () => {
  /**
   * 整表写如果删掉被 ref 指着的条目，引用级联**必须**先拒（ref 批的护栏，不许为了写得进去而削弱）。
   * 所以这几条「写应当成功」的判据用**保留全部老条目**的数据：只改键值 / 只追加一条新区域。
   */
  it('整表写：新条目不带 id 由机器生成，老条目保留身份', async () => {
    const card = stage5Card()
    const [downtown, outskirts] = regionsWithKeys('alpha', 'beta')
    const written = await writeWith(card, ['1.1'], {
      path: '1.1',
      value: [outskirts, downtown, { '1.1.0': 'gamma', '1.1.1': [] }],
    })
    expect(written['1.1'], '整表替换：老两条 + 新一条').toHaveLength(3)
    expect(
      written['1.1'].map((entry) => entry['1.1.0']),
      '按键升序（alpha / beta / gamma）',
    ).toEqual(['alpha', 'beta', 'gamma'])
    expect(
      written['1.1'].map((entry) => entry.id),
      '老条目保留身份，新条目 id = 当前最大 + 1',
    ).toEqual(['id_1', 'id_2', 'id_3'])
    expect(written['1.1'][0]['1.1.1'], '老条目的地点字典原样（引用完整性没被破坏）').toEqual(
      downtown['1.1.1'],
    )
  })

  it('整表写：落盘按键升序（与给的顺序无关）', async () => {
    const card = stage5Card()
    const [downtown, outskirts] = regionsWithKeys('alpha', 'beta')
    // 故意把 beta 放在 alpha 前面；两条老条目的地点 / 场景一份不少
    const written = await writeWith(card, ['1.1'], {
      path: '1.1',
      value: [outskirts, downtown],
    })
    expect(
      written['1.1'].map((entry) => entry['1.1.0']),
      '按键升序',
    ).toEqual(['alpha', 'beta'])
    expect(
      written['1.1'].map((entry) => entry.id),
      'id 跟着条目走',
    ).toEqual(['id_1', 'id_2'])
  })

  it('整表写的条目形状走同一把尺：缺键 / 多键 / 坏 id ⇒ E_VALIDATION', async () => {
    const card = stage5Card()
    await writeErrorWith(card, ['1.1'], {
      path: '1.1',
      value: [{ id: 'id_1', '1.1.1': [] }],
    })
    await writeErrorWith(card, ['1.1'], {
      path: '1.1',
      value: [{ id: 'id_1', '1.1.0': 'alpha', '1.1.1': [], '1.1.9': '多余' }],
    })
    await writeErrorWith(card, ['1.1'], {
      path: '1.1',
      value: [{ id: 'x_1', '1.1.0': 'alpha', '1.1.1': [] }],
    })
  })
})

describe('D9.2 · 字段列写', () => {
  it('字段列写：按键升序逐条写这一格，不增删条目', async () => {
    const card = stage5Card()
    const written = await writeWith(card, ['1.1'], {
      path: '1.1.0',
      value: ['阿尔', '贝塔'],
    })
    expect(written['1.1'], '条数不变').toHaveLength(2)
    expect(
      written['1.1'].map((entry) => entry['1.1.0']),
      '改完仍按键升序',
    ).toEqual(['贝塔', '阿尔'])
    expect(
      written['1.1'].map((entry) => entry.id),
      '下标按旧顺序，id 跟着条目走',
    ).toEqual(['id_2', 'id_1'])
    expect(written['1.1'][1]['1.1.1'], '别的字段一个字不动').toEqual(regions()[0]['1.1.1'])
  })

  it('字段列写的长度必须等于条数（借它增删条目 ⇒ E_VALIDATION）', async () => {
    const card = stage5Card()
    await writeErrorWith(card, ['1.1'], { path: '1.1.0', value: ['只有一条'] })
    await writeErrorWith(card, ['1.1'], {
      path: '1.1.0',
      value: ['一', '二', '三'],
    })
  })

  it('乱序存储的字典：字段列写的下标仍按「键升序后的条目」落（不是存储顺序）', async () => {
    // 存序 = [酒保, 萨伦]，键升序 = [萨伦, 酒保]（萨 U+8428 < 酒 U+9152）
    const card = withTableValue(stage5Card(), '3', [...roles()].reverse())
    expect(
      treeOf(card)['3'].map((entry) => entry['3.0']),
      '夹具前提：存储顺序与键升序相反',
    ).toEqual(['酒保', '萨伦'])

    const written = await writeWith(card, ['3'], { path: '3.2', value: [26, 40] })
    expect(
      written['3'].map((entry) => [entry['3.0'], entry['3.2']]),
      'value[0] = 键升序第 1 条（萨伦 26），value[1] = 第 2 条（酒保 40）',
    ).toEqual([
      ['萨伦', 26],
      ['酒保', 40],
    ])
    expect(
      written['3'].map((entry) => [entry['3.0'], entry['3.1']]),
      '别的字段跟着自己那一条走，不换条目',
    ).toEqual([
      ['萨伦', '女'],
      ['酒保', '男'],
    ])
  })
})

describe('D9.3 – D9.5 · 按 id 写', () => {
  it('按 id 写：只换那一条，其余条目的顺序与内容一个字不动', async () => {
    const card = stage5Card()
    const base = treeOf(card)
    const changed = { ...regions()[1], '1.1.0': '镇郊新区' }
    const written = await writeWith(card, ['1.1'], { path: '1.1', id: 'id_2', value: changed })
    expect(written['1.1'], '条数不变').toHaveLength(2)
    expect(written['1.1'][0], 'id_1 一个字不动').toEqual(base['1.1'][0])
    expect(written['1.1'][1]).toEqual({ ...changed, id: 'id_2' })
  })

  it('按 id 写与整表写落出逐字相同的树（含键排序）', async () => {
    const card = stage5Card()
    const base = treeOf(card)
    const renamed = { ...regions()[0], '1.1.0': '阿尔镇' }
    const byId = await writeWith(card, ['1.1'], { path: '1.1', id: 'id_1', value: renamed })
    const wholeTable = await writeWith(card, ['1.1'], {
      path: '1.1',
      value: [renamed, regions()[1]],
    })
    expect(JSON.stringify(byId), '按 id 写与整表写必须是同一棵树（含按键升序）').toBe(
      JSON.stringify(wholeTable),
    )
    expect(
      byId['1.1'].map((entry) => entry['1.1.0']),
      '改名之后按新键重排',
    ).toEqual(['镇郊', '阿尔镇'])
    expect(base['1.1'][1]['1.1.1'], '夹具本身没被改（判据不共享可变数据）').toEqual(regions()[1]['1.1.1'])
  })

  it('按 id 写：value.id 与地址一致时也照收（幂等）', async () => {
    const card = stage5Card()
    const written = await writeWith(card, ['1.1'], {
      path: '1.1',
      id: 'id_2',
      value: { ...regions()[1], id: 'id_2' },
    })
    expect(written['1.1'][1]).toEqual({ ...regions()[1], id: 'id_2' })
  })

  it('value.id 与地址 id 不一致 ⇒ E_VALIDATION（不能借按 id 写改 id）', async () => {
    const card = stage5Card()
    const { error } = await writeErrorWith(card, ['1.1'], {
      path: '1.1',
      id: 'id_2',
      value: { ...regions()[0], id: 'id_1' },
    })
    expect(`${error.message} ${JSON.stringify(error.detail ?? {})}`, '报文要点到 id').toMatch(/id/)
  })

  it('未知 id ⇒ E_VALIDATION（不新增条目），tree 不变、条数不变', async () => {
    const { error } = await writeErrorWith(stage5Card(), ['1.1'], {
      path: '1.1',
      id: 'id_99',
      value: bareRegion('id_99', 'alpha'),
    })
    expect(error.detail?.id, '报文详情要点名 id').toBe('id_99')
  })

  it('重复 id（整表写里两条同 id）⇒ E_VALIDATION', async () => {
    const { error } = await writeErrorWith(stage5Card(), ['1.1'], {
      path: '1.1',
      value: [bareRegion('id_1', 'alpha'), bareRegion('id_1', 'beta')],
    })
    expect(`${error.message} ${JSON.stringify(error.detail ?? {})}`, '报文要点名重复的 id').toContain('id_1')
  })

  it('delete 与 value 同时给 / 都不给 ⇒ E_VALIDATION（歧义不猜）', async () => {
    await writeErrorWith(stage5Card(), ['1.1'], {
      path: '1.1',
      id: 'id_2',
      value: regions()[1],
      delete: true,
    })
    await writeErrorWith(stage5Card(), ['1.1'], { path: '1.1', id: 'id_2' })
  })

  it('path 不是容器（字段 code）⇒ E_VALIDATION', async () => {
    const { error } = await writeErrorWith(stage5Card(), ['1.1'], {
      path: '1.1.0',
      id: 'id_1',
      value: 'alpha',
    })
    expect(`${error.message} ${JSON.stringify(error.detail ?? {})}`, '报文要点到容器 1.1').toContain('1.1')
  })

  it('按 id 写撞上同字典另一条的键 ⇒ E_VALIDATION 且与整表写同一条报文，tree 不动', async () => {
    const card = stage5Card()
    const duplicated = { ...regions()[0], '1.1.0': '镇郊' } // 撞 id_2 已有的键
    expect(
      regions().map((entry) => entry['1.1.0']),
      '夹具前提：写之前两条键互不相同',
    ).toEqual(['晨风镇', '镇郊'])

    const { error: byId } = await writeErrorWith(card, ['1.1'], {
      path: '1.1',
      id: 'id_1',
      value: duplicated,
    })
    const { error: whole } = await writeErrorWith(card, ['1.1'], {
      path: '1.1',
      value: [duplicated, regions()[1]],
    })

    expect(byId.message, '报文要说清坏在键上').toMatch(/键/)
    expect(byId.message, '报文要点名重复的那个键值').toContain('镇郊')
    expect(byId.message, '两条写入口必须报同一句（D9.5 / D10：按 id 写与整表写等价）').toBe(whole.message)
  })
})

describe('D9.4 · 按 id 删', () => {
  it('按 id 删：那一条消失，其余不动', async () => {
    const card = stage5Card()
    const base = treeOf(card)
    const written = await writeWith(card, ['1.1'], { path: '1.1', id: 'id_2', delete: true })
    expect(written['1.1'], '只剩一条').toHaveLength(1)
    expect(written['1.1'][0]).toEqual(base['1.1'][0])
  })

  it('删被 ref 指到的条目 ⇒ E_VALIDATION 点名 2.7，tree 不动', async () => {
    const { error } = await writeErrorWith(stage5Card(), ['1.1'], {
      path: '1.1',
      id: 'id_1',
      delete: true,
    })
    expect(error.message, '报文要点名引用者 2.7').toContain('2.7')
  })
})

describe('D8.3 · 读入的形状', () => {
  it('乱序的存档照常读（顺序不是语义，取值按键升序）', async () => {
    const { validateSave } = await loadSchema()
    const card = stage5Card()
    const base = treeOf(card)
    const reversed = withTreeValue(base, '1.1', [...regions()].reverse())
    const error = errorOf(() => validateSave(saveOf(card, { tree: reversed }), card))
    expect(error === null ? null : `${error.code} ${error.message}`, '乱序不是坏值').toBeNull()
    expect(
      reversed['1.1'].map((entry) => entry['1.1.0']),
      '夹具确实倒过来了',
    ).toEqual(['镇郊', '晨风镇'])
  })

  it('写过的树仍然合法（写入之后再过一遍存档校验）', async () => {
    const { validateSave } = await loadSchema()
    const card = stage5Card()
    const written = await writeWith(card, ['1.1'], {
      path: '1.1',
      value: regionsWithKeys('甲镇', '乙镇'),
    })
    // 存储顺序 = 键值的 **code-unit 升序**（D8.1 / DC3）：乙 U+4E59 < 甲 U+7532
    expect(
      written['1.1'].map((entry) => entry['1.1.0']),
      '键改了，并按 code-unit 升序重排',
    ).toEqual(['乙镇', '甲镇'])
    expect(
      written['1.1'].map((entry) => entry.id),
      'id 跟着条目走',
    ).toEqual(['id_2', 'id_1'])
    const error = errorOf(() => validateSave(saveOf(card, { tree: written }), card))
    expect(error === null ? null : `${error.code} ${error.message}`, '写出的树必须合法').toBeNull()
  })
})
