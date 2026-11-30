/**
 * 阶段 4 / 阶段 5 · ref 的类型转换（引用契约 §九 · 验收 24；最终 6 型矩阵）。
 *
 * 统一规则（`ref` ↔ `text` / `integer` / `enum` / 有孩子的文本 / `array`）：
 *   · **四标量互转只清空自身值**，孩子（含孩子值）一个字不动；
 *   · 四标量 → 数组 / 字典：自身值进 `.1` / `.0`，孩子后移 / 留成模板，值 = 一条记录；
 *   · 数组 / 字典 → 四标量：自身值恒空，字段留成孩子，值取第 1 条记录；
 *   · 旧类型专属配置（`refSource` / `refFields` / `refFilter`、白名单、上下限）随类型退场；
 *   · `ref` ↔ `time` **拒绝**；`object` 已从类型集删除（「结构体」就是「有孩子」）。
 *
 * 全部走 `setElementType`（编辑器换类型的数据层唯一入口）与 `cardIssues`（能不能保存）。
 */
import { describe, expect, it } from 'vitest'
import {
  bagItems,
  element,
  elementOf,
  patchElement,
  refCard,
  refChildCard,
  withElement,
  withInitialValue,
} from './support/ref-fixtures.js'
import { nestedSourceCard } from './support/stage5-ref-fixtures.js'
import { loadModule } from './support/load.js'

const loadState = () => loadModule('core/statetree.ts', () => import('../src/core/statetree.ts'))

const CJK = /[\u4e00-\u9fff]/

function errorOf(run) {
  try {
    run()
    return null
  } catch (cause) {
    return cause
  }
}

/** 某个根元素的初始值表 */
function tableOf(card, rootCode) {
  return elementOf(card, rootCode).initial
}

/** 期望这次换类型被拒：E_VALIDATION + 中文 */
async function expectReject(card, code, type, note) {
  const { setElementType } = await loadState()
  const error = errorOf(() => setElementType(card, code, type))
  expect(error, `${note}：${code} → ${type} 应当被拒`).not.toBeNull()
  expect(error.code, `${note}：换类型的错是 E_VALIDATION`).toBe('E_VALIDATION')
  expect(error.message, `${note}：错误消息必须是中文`).toMatch(CJK)
  return error
}

/** 期望 `cardIssues` 有一条指到这个 code（转换后配置不完整） */
async function expectIssue(card, code, note) {
  const { cardIssues } = await loadState()
  const issues = cardIssues(card)
  expect(issues.length, `${note}：应当报错`).toBeGreaterThan(0)
  for (const issue of issues) expect(issue.message, `${note}：message 必须是中文`).toMatch(CJK)
  expect(
    issues.some((issue) => issue.code === code || issue.path === code || issue.path?.startsWith(`${code}.`)),
    `${note}：没有一条 issue 指到 ${code}（实际：${JSON.stringify(issues)}）`,
  ).toBe(true)
}

describe('转换 · ref → 标量 / 结构（§9.1）', () => {
  it('ref → text：丢配置、清自身值、不搬运 id', async () => {
    const { setElementType } = await loadState()
    const next = setElementType(refCard(), '2.5', 'text')
    const element = elementOf(next, '2.5')
    expect(element.type).toBe('text')
    for (const key of ['refSource', 'refFields', 'refFilter', 'min', 'max']) {
      expect(element, `旧类型专属配置 ${key} 应当被移除`).not.toHaveProperty(key)
    }
    expect(tableOf(next, '2')['2.5'], '目标类型写自己的默认值').toBe('')
    // 作用域只看被转换的这一格：别的数组（2.4 / 2.6）本来就带 id，不该被这条断言牵连
    expect(tableOf(next, '2')['2.5'], '不许把 id 写成文字搬过来').not.toContain('id_1')
    expect(tableOf(next, '2')['2.5.0'], '带子元素时自身值也不许搬 id').toBeUndefined()
  })

  it('ref → integer：自身值 0（不是 id）', async () => {
    const { setElementType } = await loadState()
    const next = setElementType(refCard(), '2.5', 'integer')
    expect(elementOf(next, '2.5').type).toBe('integer')
    expect(tableOf(next, '2')['2.5']).toBe(0)
  })

  it('ref → enum：自身值取白名单第一项，白名单原样留着（空白名单由卡校验拦）', async () => {
    const { setElementType } = await loadState()
    const enumSource = patchElement(refCard(), '2.5', { values: ['甲', '乙'] })
    const next = setElementType(enumSource, '2.5', 'enum')
    expect(elementOf(next, '2.5')).toMatchObject({ type: 'enum', values: ['甲', '乙'] })
    expect(tableOf(next, '2')['2.5']).toBe('甲')
  })

  it('ref → 结构（有子元素）：子元素结构保留、子元素值一个字不动、自身值清空', async () => {
    const { setElementType } = await loadState()
    const next = setElementType(refChildCard(), '2.5', 'text')
    expect(elementOf(next, '2.5.1'), '子元素一个都不许丢').toBeTruthy()
    expect(elementOf(next, '2.5.2')).toBeTruthy()
    expect(elementOf(next, '2.5').type).toBe('text')
    const table = tableOf(next, '2')
    expect(table['2.5.0'], '自身值清成目标类型的默认值').toBe('')
    expect(table['2.5.1'], '孩子值不动（四标量互转只清自身值）').toBe('双手')
    expect(table['2.5.2'], '孩子值不动').toBe('火')
  })
})

describe('转换 · 标量 / 结构 → ref（§9.1；阶段 5：默认值是占位，不是 null）', () => {
  it('text → ref：自身值是占位（不是 id）、旧值不搬运、配置要重选', async () => {
    const { setElementType, refIdOf } = await loadState()
    const next = setElementType(refCard(), '2.1', 'ref')
    const element = elementOf(next, '2.1')
    expect(element.type).toBe('ref')
    expect(refIdOf(tableOf(next, '2')['2.1']), '占位不是合法指针（ref 恰好一个目标）').toBeUndefined()
    expect(JSON.stringify(tableOf(next, '2')), '不许把旧文字搬成 id').not.toContain('旅人')
    await expectIssue(next, '2.1', '刚转成 ref、还没选源 / 字段 ⇒ 保存被拦')
  })

  it('enum → ref：白名单（旧类型专属配置）被丢弃', async () => {
    const { setElementType } = await loadState()
    const next = setElementType(refCard(), '2.3', 'ref')
    expect(elementOf(next, '2.3')).not.toHaveProperty('values')
    expect(elementOf(next, '2.3').type).toBe('ref')
  })

  it('结构 → ref：子元素保留，成为关系子元素（自身值是占位）', async () => {
    const { setElementType, refIdOf } = await loadState()
    const scalar = setElementType(refChildCard(), '2.5', 'text')
    const next = setElementType(scalar, '2.5', 'ref')
    expect(elementOf(next, '2.5.1'), '子元素结构保留').toBeTruthy()
    expect(elementOf(next, '2.5.2')).toBeTruthy()
    expect(refIdOf(tableOf(next, '2')['2.5.0']), '自身值是占位、不是 id').toBeUndefined()
    await expectIssue(next, '2.5', '刚转成 ref、还没选源 / 字段 ⇒ 保存被拦')
  })
})

describe('转换 · 结构 / 数组（有孩子）→ ref：自身值那一格只放引用值', () => {
  /**
   * 回归（阶段 5 字典批次修掉的生产 bug）：换成 `ref` 时，元素自己的值那一格
   * （`<code>.0`）必须写**引用值本身** —— 顶层源是空串占位、嵌套源是 `{ scope, id }` 占位 ——
   * 而不是 `fieldDefaultOf` 拼出来的**整条 item 结构**（`{ '<code>.0': 指针, '<code>.N': 孩子 }`）。
   * 值路径 `<code>.0` 只放指针；放了对象，保存校验 / 引擎写入按 ref 形状判必然对不上。
   */
  it('结构 → ref：<code>.0 是字符串占位，不是 item 形状的对象', async () => {
    const { setElementType } = await loadState()
    const scalar = setElementType(refChildCard(), '2.5', 'text')
    const next = setElementType(scalar, '2.5', 'ref')
    const table = tableOf(next, '2')
    expect(typeof table['2.5.0'], '自身值那一格只放引用值本身（不是对象）').toBe('string')
    expect(table['2.5.0'], '顶层源的占位是空串').toBe('')
    expect(
      Object.values(table).filter((value) => value !== null && typeof value === 'object' && '2.5.0' in value),
      '没有任何一格是「整条 item 结构」',
    ).toEqual([])
  })

  it('数组（有孩子）→ ref：<code>.0 同样是字符串占位', async () => {
    const { setElementType, refIdOf } = await loadState()
    const next = setElementType(refCard(), '2.4', 'ref')
    const table = tableOf(next, '2')
    expect(typeof table['2.4.0'], '自身值那一格只放引用值本身（不是对象）').toBe('string')
    expect(table['2.4.0'], '占位是空串').toBe('')
    expect(refIdOf(table['2.4.0']), '空串不是合法指针（ref 恰好一个目标）').toBeUndefined()
    expect(
      Object.values(table).filter((value) => value !== null && typeof value === 'object' && '2.4.0' in value),
      '没有任何一格是「整条 item 结构」',
    ).toEqual([])
  })

  it('嵌套源的占位形状是 { scope, id }（同一个来源，不是 item 结构）', async () => {
    const { fieldDefaultOf } = await loadState()
    const nested = nestedSourceCard()
    expect(
      fieldDefaultOf(nested.state, elementOf(nested, '2.8')),
      '源在地点字典里 ⇒ scope 一层、id 空串',
    ).toEqual({ scope: [''], id: '' })
  })
})

describe('转换 · ref ↔ array（§9.1）', () => {
  it('ref → array：own 进新首字段 `.1`、孩子整体后移，值 = 一条 item', async () => {
    const { setElementType } = await loadState()
    const next = setElementType(refChildCard(), '2.5', 'array')
    expect(elementOf(next, '2.5').type).toBe('array')
    expect(
      next.state.filter((item) => item.code.startsWith('2.5.')).map((item) => item.code),
      '新首字段 2.5.1 + 原孩子后移成 2.5.2 / 2.5.3',
    ).toEqual(['2.5.1', '2.5.2', '2.5.3'])
    const table = tableOf(next, '2')
    expect(table['2.5'], '一条 item：指针进 .1、孩子值进 .2/.3').toEqual([
      { id: 'id_1', '2.5.1': 'id_1', '2.5.2': '双手', '2.5.3': '火' },
    ])
    expect(
      Object.keys(table).filter((path) => path.startsWith('2.5.')),
      'ref 自身值不再摊在根表里',
    ).toEqual([])
  })

  it('ref（无子元素）→ array：一条只有 `.1` 的 item（指针进 `.1`，不是 []）', async () => {
    const { setElementType } = await loadState()
    const next = setElementType(refCard(), '2.5', 'array')
    expect(tableOf(next, '2')['2.5']).toEqual([{ id: 'id_1', '2.5.1': 'id_1' }])
  })

  it('array → ref：字段留成子元素，第 1 项的值铺进孩子，自身值是占位', async () => {
    const { setElementType, refIdOf } = await loadState()
    const next = setElementType(refCard(), '2.4', 'ref')
    expect(elementOf(next, '2.4').type).toBe('ref')
    expect(elementOf(next, '2.4.1'), '字段变关系子元素').toBeTruthy()
    expect(elementOf(next, '2.4.3')).toBeTruthy()
    const table = tableOf(next, '2')
    // 字段留成子元素 ⇒ 自身值住 2.4.0（不是裸 2.4）
    expect(refIdOf(table['2.4.0']), '空指针占位').toBeUndefined()
    expect('2.4' in table, '有子元素时裸 2.4 不放自身值').toBe(false)
    expect(table['2.4.1'], '第 1 项的字段值铺进孩子').toBe('短剑')
    expect(table['2.4.2']).toBe(1)
    expect(table['2.4.3']).toBe('是')
    await expectIssue(next, '2.4', '刚转成 ref、还没选源 / 字段 ⇒ 保存被拦')
  })
})

describe('转换 · 拒绝的两类（§9.1 / §9.2）', () => {
  it('ref ↔ time 双向都拒（不做转换）', async () => {
    await expectReject(refCard(), '2.5', 'time', 'ref → time')
    await expectReject(refCard(), '0', 'ref', 'time → ref')
  })
})

describe('转换 · 转换后配置不完整（§9.2）', () => {
  it('array → ref 之后没选源 / 字段 ⇒ 保存被拦、点名 2.4（值是占位）', async () => {
    const { setElementType, cardIssues, refIdOf } = await loadState()
    const converted = setElementType(refCard(), '2.4', 'ref')
    expect(cardIssues(converted), '缺 refSource / refFields ⇒ 保存被拦').not.toHaveLength(0)
    expect(
      cardIssues(converted).some((issue) => issue.code === '2.4' || issue.path === '2.4'),
      '点名的必须是 2.4',
    ).toBe(true)
    expect(refIdOf(tableOf(converted, '2')['2.4.0']), '转换完的自身值是占位').toBeUndefined()
    expect(bagItems(), '正控：源卡没被动过').toHaveLength(3)
  })
})

describe('转换 · item 里的 array → ref：默认指针是占位', () => {
  it('2.4.4 数组字段换成 ref ⇒ 每个 item 的指针是占位；补源 + 选目标后合法', async () => {
    const { setElementType, cardIssues, refIdOf } = await loadState()
    const base = refCard()
    const items = base.state
      .find((item) => item.code === '2')
      .initial['2.4'].map((item, index) => ({
        ...item,
        '2.4.4': index === 0 ? [{ id: 'id_1', '2.4.4.1': '药膏' }] : [],
      }))
    const withArray = withInitialValue(
      withElement(
        withElement(base, element('2.4.4', 'array', { name: '内袋' })),
        element('2.4.4.1', 'text', { name: '物品' }),
      ),
      '2.4',
      items,
    )
    const converted = setElementType(withArray, '2.4.4', 'ref')
    expect(elementOf(converted, '2.4.4').type).toBe('ref')
    const values = converted.state.find((item) => item.code === '2').initial['2.4']
    for (const [index, item] of values.entries()) {
      expect(refIdOf(item['2.4.4']['2.4.4.0']), `第 ${index + 1} 个 item 的指针应为占位`).toBeUndefined()
    }
    // 补上源之后仍然不合法：ref 恰好一个目标，占位不是目标（旧契约「补上源就合法」已退役）
    const ready = patchElement(patchElement(converted, '2.4.4', { refSource: '1.4' }), '2.4.4', {
      refFields: ['1.4.1'],
    })
    expect(cardIssues(ready), '指针还是占位 ⇒ 仍然拦').not.toHaveLength(0)
    expect(
      cardIssues(ready).some((issue) => issue.code === '2.4.4' || issue.path === '2.4'),
      '点名的必须是 2.4.4',
    ).toBe(true)
    // 每个 item 选上真实目标 ⇒ 合法
    const chosen = withInitialValue(
      ready,
      '2.4',
      values.map((item) => ({
        ...item,
        '2.4.4': { ...item['2.4.4'], '2.4.4.0': 'id_1' },
      })),
    )
    expect(cardIssues(chosen), '选上目标后合法').toEqual([])
  })
})
