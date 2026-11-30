/**
 * 阶段 5 · 字典转换（第二批）· **6×6 类型矩阵**（最终拍板版 · 规则 1–5 / 10）。
 *
 * 类型集：文本 / 整数 / 下拉 / 引用 / 数组 / 字典（`object` 已删除）。
 * 矩阵里的源元素都**带一个孩子**（文本 / 整数 / 下拉 / 引用），数组 / 字典带两条记录：
 *   · 四个标量型 → 四标量型：只清空自身值，孩子与孩子值保留；
 *   · 四标量型 → 数组 / 字典：自身值进 `.1` / `.0`，孩子整体后移；没有孩子的那一档单独测（`leaf*`）；
 *   · 数组 / 字典 → 四标量型：自身值恒空，键（首字段）→ `.1`，其余字段 → `.2...`；只留第一条。
 *
 * `object` 已从合法类型集删除 ⇒ 本文件里**没有任何 object 卡**；旧 object 卡的拒绝在 `stage5-conv-scope`。
 */
import { describe, expect, it } from 'vitest'
import { LABELS, TYPES, leafCard, matrixCard, ownValueOf, SCALARS } from './support/conv-fixtures.js'
import { loadModule } from './support/load.js'

const loadState = () => loadModule('core/statetree.ts', () => import('../src/core/statetree.ts'))

function copy(value) {
  return JSON.parse(JSON.stringify(value))
}

function elementOf(card, code) {
  return card.state.find((item) => item.code === code)
}

function tableOf(card, code) {
  return elementOf(card, code).initial
}

/** 目标元素的孩子 code（矩阵口径） */
function childrenOfTarget(from, to) {
  if (to === 'dictionary') return from === 'array' ? ['2.0', '2.1', '2.2'] : ['2.0', '2.1']
  if (to !== 'array' && from !== 'array' && from !== 'dictionary') return ['2.1']
  return ['2.1', '2.2']
}

/** 四个标量型的目标空值 */
function blankOf(to) {
  if (to === 'integer') return 0
  return ''
}

describe('夹具正控：矩阵卡与叶子卡都合法（`object` 已不在类型集里）', () => {
  it('6 张矩阵卡 + 6 张叶子卡都过 cardIssues 与存档校验', async () => {
    const { cardIssues, initialTreeOf, saveTreeIssues } = await loadState()
    for (const kind of TYPES) {
      const full = matrixCard(kind)
      expect(cardIssues(full), `matrixCard(${kind}) 必须干净`).toEqual([])
      expect(saveTreeIssues(full, initialTreeOf(full)), `matrixCard(${kind}) 的树必须装得下`).toEqual([])
      const leaf = leafCard(kind)
      expect(cardIssues(leaf), `leafCard(${kind}) 必须干净`).toEqual([])
      expect(saveTreeIssues(leaf, initialTreeOf(leaf)), `leafCard(${kind}) 的树必须装得下`).toEqual([])
    }
  })
})

describe('6×6 矩阵（规则 1–4）', () => {
  for (const from of TYPES) {
    for (const to of TYPES) {
      it(`矩阵：${LABELS[from]} → ${LABELS[to]}`, async () => {
        const { setElementType, childrenOf, cardIssues } = await loadState()
        const card = matrixCard(from)
        const before = copy(card)
        const next = setElementType(card, '2', to)

        expect(card, '入参卡一个字不动').toEqual(before)

        // 同类型 = 恒等
        if (from === to) {
          expect(next, '同类型转换必须是恒等').toEqual(before)
          return
        }

        const element = elementOf(next, '2')
        const kids = childrenOf(next.state, '2').map((child) => child.code)
        expect(element.type, '元素类型换成目标类型').toBe(to)
        expect(kids, '孩子 code 按规则映射').toEqual(childrenOfTarget(from, to))

        const values = tableOf(next, '2')
        const fromFour = SCALARS.includes(from)

        if (['text', 'integer', 'enum', 'ref'].includes(to)) {
          // 目标自身值恒为空（规则 1 / 4）
          expect(values['2.0'], '目标自身值 = 空值').toBe(blankOf(to))
          if (fromFour) {
            expect(values['2.1'], '孩子值保留').toBe('注')
          } else if (from === 'array') {
            expect(values['2.1'], '数组首条记录的字段值').toBe('甲')
            expect(values['2.2']).toBe(1)
          } else {
            expect(values['2.1'], '字典键序第一条的键').toBe('乙')
            expect(values['2.2'], '字典键序第一条的模板字段').toBe('二')
          }
          if (to === 'enum') {
            expect(element.values, '非 enum 源 ⇒ 空白名单').toEqual([])
            expect(cardIssues(next).length, '空白名单是草稿态（保存前要补）').toBeGreaterThan(0)
          } else if (to === 'ref') {
            expect(element, '引用目标没有源（source pending）').not.toHaveProperty('refSource')
            expect(cardIssues(next).length, '缺源的引用是草稿态').toBeGreaterThan(0)
          } else {
            expect(cardIssues(next), '其余四型目标必须干净').toEqual([])
          }
          return
        }

        if (to === 'array') {
          const items = values['2']
          expect(Array.isArray(items), '数组值是 item 列表').toBe(true)
          if (fromFour) {
            expect(items, '源没有孩子的那一档另测；这里一条 item').toHaveLength(1)
            expect(items[0]).toEqual({ id: 'id_1', 2.1: ownValueOf(from), 2.2: '注' })
            expect(elementOf(next, '2.1'), '自身值 → 新首字段（承接源的声明）').toMatchObject({
              name: '靶',
              type: from,
            })
            expect(elementOf(next, '2.2'), '孩子整体后移一位').toMatchObject({ name: '备注', type: 'text' })
          } else {
            expect(items, '字典 → 数组：条目按 key 序展开成 item').toEqual([
              { id: 'id_2', 2.1: '乙', 2.2: '二' },
              { id: 'id_1', 2.1: '甲', 2.2: '一' },
            ])
            expect(elementOf(next, '2.1'), '键元素成为首字段').toMatchObject({ name: '键名', type: 'text' })
            expect(elementOf(next, '2.2'), '模板字段后移一位').toMatchObject({ name: '说明', type: 'text' })
          }
          expect(cardIssues(next), '数组目标必须干净').toEqual([])
          return
        }

        // to === 'dictionary'
        const entries = values['2']
        expect(Array.isArray(entries), '字典值是条目列表').toBe(true)
        if (fromFour) {
          expect(entries, '一条 entry（不是 0 条）').toHaveLength(1)
          const keyType = from === 'ref' ? 'text' : from
          expect(elementOf(next, '2.0'), '自身值 → 键元素').toMatchObject({ name: '靶', type: keyType })
          expect(elementOf(next, '2.1'), '孩子留成同 code 的模板字段').toMatchObject({
            name: '备注',
            type: 'text',
          })
          expect(entries[0]).toEqual({ id: 'id_1', '2.0': ownValueOf(from), 2.1: '注' })
        } else {
          expect(
            entries.map((entry) => entry['2.0']),
            '数组 → 字典：键是新生成的 条目N',
          ).toEqual(['条目1', '条目2'])
          expect(
            entries.map((entry) => entry.id),
            'id 原样保留',
          ).toEqual(['id_1', 'id_2'])
          expect(entries[0], '原字段 code / 值一个不动').toEqual({
            id: 'id_1',
            '2.0': '条目1',
            2.1: '甲',
            2.2: 1,
          })
          expect(elementOf(next, '2.0'), '新键元素是文本').toMatchObject({ type: 'text' })
          expect(elementOf(next, '2.1'), '原第一格声明不动').toMatchObject({ name: '名', type: 'text' })
          expect(elementOf(next, '2.2'), '原第二格声明不动').toMatchObject({
            name: '数',
            type: 'integer',
          })
        }
        expect(cardIssues(next), '字典目标必须干净').toEqual([])
      })
    }
  }
})

describe('没有孩子的标量型 → 数组 / 字典（规则 2 的退化形）', () => {
  for (const from of SCALARS) {
    it(`叶子：${LABELS[from]} → 数组：一项、只有 .1`, async () => {
      const { setElementType, childrenOf, cardIssues } = await loadState()
      const next = setElementType(leafCard(from), '2', 'array')
      const element = elementOf(next, '2')
      expect(element.type).toBe('array')
      expect(
        childrenOf(next.state, '2').map((child) => child.code),
        '只长出首字段',
      ).toEqual(['2.1'])
      expect(elementOf(next, '2.1'), '首字段承接源的声明').toMatchObject({ name: '靶', type: from })
      expect(tableOf(next, '2')['2'], '一项、只有 .1').toEqual([{ id: 'id_1', 2.1: ownValueOf(from) }])
      if (from === 'ref') {
        expect(elementOf(next, '2.1'), '引用字段承接源').toMatchObject({
          refSource: '3',
          refFields: ['3.1'],
        })
      }
      expect(cardIssues(next)).toEqual([])
    })

    it(`叶子：${LABELS[from]} → 字典：一条只有键的 entry`, async () => {
      const { setElementType, childrenOf, cardIssues } = await loadState()
      const next = setElementType(leafCard(from), '2', 'dictionary')
      const element = elementOf(next, '2')
      const keyType = from === 'ref' ? 'text' : from
      expect(element.type).toBe('dictionary')
      expect(
        childrenOf(next.state, '2').map((child) => child.code),
        '只有键元素',
      ).toEqual(['2.0'])
      expect(elementOf(next, '2.0'), '键元素承接源的声明（引用源用文本键）').toMatchObject({
        name: '靶',
        type: keyType,
      })
      expect(tableOf(next, '2')['2'], '一条 entry（不是 0 条）').toEqual([
        { id: 'id_1', '2.0': ownValueOf(from) },
      ])
      expect(cardIssues(next)).toEqual([])
    })
  }
})
