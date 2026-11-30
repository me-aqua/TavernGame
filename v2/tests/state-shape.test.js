/**
 * 阶段 2.1 · 状态树形状与整卡校验（v5 契约 §1 / §2 / §6.1）。
 *
 * 这一份量三件事：
 *   1. **六种类型**（`text` / `integer` / `enum` / `array` / `dictionary` / `ref`，外加只住根的时间）
 *      各按自己的字段被接受；
 *   2. **编号铁律**：`0` 只给时间、自身值是隐式 `.0`（不进 `state[]`）、孩子从 `.1` 起连续、
 *      父 code 必须存在、深度 ≤ 5、标量节点可以有孩子；
 *   3. **保存按钮要用的错误清单**：`cardIssues(card)` 给出「哪一格、什么毛病」的中文清单，
 *      `validateCard(card)` 对同一份卡抛 `E_VALIDATION`（第一个毛病）。
 *
 * 读法：每条判据都连着 v5 契约的一节；本文没写的东西不断言。
 */
import { describe, expect, it } from 'vitest'
import { elementOf, deepCard, tooDeepCard, v5Card, withState } from './support/state-fixtures.js'
import { loadModule } from './support/load.js'

const loadState = () => loadModule('core/statetree.ts', () => import('../src/core/statetree.ts'))
const loadSchema = () => loadModule('core/schema.ts', () => import('../src/core/schema.ts'))

const CJK = /[\u4e00-\u9fff]/

/** 抓一个同步调用抛出的错误（不吞错：没抛就是 `null`） */
function errorOf(run) {
  try {
    run()
    return null
  } catch (cause) {
    return cause
  }
}

/** 改一格（其余元素原样） */
function patch(state, code, change) {
  return state.map((item) => (item.code === code ? { ...item, ...change } : item))
}

/** 从 v5 的合法状态表出发，派一份变体 */
function variant(change) {
  return withState(v5Card(), change(v5Card().state))
}

/** 2.2：把一条值路径上的值换掉（写进所属根的 initial 表） */
function withValue(state, path, value) {
  const rootCode = path.includes('.') ? path.slice(0, path.indexOf('.')) : path
  return state.map((item) =>
    item.code === rootCode ? { ...item, initial: { ...item.initial, [path]: value } } : item,
  )
}

/** 只换 state、把链的引用摘空：编号 / 坏 code 类用例的红只该来自结构，不该来自悬空引用 */
function bareCard(state) {
  const card = v5Card()
  return {
    ...card,
    state,
    chain: card.chain.map((node) => ({
      ...node,
      reads: [],
      writable: node.type === 'time' ? ['0'] : [],
    })),
  }
}

/** 期望「至少一条 issue 落在这些 code / path 上」（归因两种写法都收，见契约 §6.1） */
async function expectIssue(card, codes, note) {
  const { cardIssues } = await loadState()
  const wanted = Array.isArray(codes) ? codes : [codes]
  const issues = cardIssues(card)
  expect(issues.length, `${note}：应当报错`).toBeGreaterThan(0)
  for (const issue of issues) expect(issue.message, `${note}：message 必须是中文`).toMatch(CJK)
  const hit = issues.some((issue) =>
    wanted.some((code) => issue.code === code || issue.path === code || issue.path?.startsWith(`${code}.`)),
  )
  expect(hit, `${note}：没有一条 issue 指到 ${wanted.join(' / ')}（实际：${JSON.stringify(issues)}）`).toBe(
    true,
  )
  return issues
}

/** 只要求「有中文错误清单」（归因由实现定：卡级问题没有单一 code） */
async function expectIssues(card, note) {
  const { cardIssues } = await loadState()
  const issues = cardIssues(card)
  expect(issues.length, `${note}：应当报错`).toBeGreaterThan(0)
  for (const issue of issues) expect(issue.message, `${note}：message 必须是中文`).toMatch(CJK)
  return issues
}

/** 期望 validateCard 也拒同一份卡（保存按钮与引擎走的是同一个校验器） */
async function expectReject(card, note) {
  const { validateCard } = await loadSchema()
  const error = errorOf(() => validateCard(card))
  expect(error, `${note}：validateCard 应当抛错`).not.toBeNull()
  expect(error.code, `${note}：结构错是 E_VALIDATION`).toBe('E_VALIDATION')
  expect(error.message, `${note}：错误消息必须是中文`).toMatch(CJK)
}

describe('状态树 v5 · 合法形状', () => {
  it('v5 的卡过得了 validateCard，而且 cardIssues 是空的（正控）', async () => {
    const { validateCard } = await loadSchema()
    const { cardIssues } = await loadState()
    expect(() => validateCard(v5Card())).not.toThrow()
    expect(cardIssues(v5Card())).toEqual([])
  })

  it('深度 5（1.1.1.1.1）合法、深度 6 被拦', async () => {
    const { validateCard } = await loadSchema()
    expect(() => validateCard(deepCard())).not.toThrow()
    await expectIssue(tooDeepCard(), '1.1.1.1.1.1', '深度 6')
    await expectReject(tooDeepCard(), '深度 6')
  })

  it('标量节点可以有孩子：type 描述自身值', async () => {
    const { validateCard } = await loadSchema()
    const card = v5Card()
    expect(elementOf(card, '1.1').type, '1.1 是 enum（自身值）').toBe('enum')
    expect(elementOf(card, '1.1.1').type, '1.1.1 是它下面的 text').toBe('text')
    expect(() => validateCard(card)).not.toThrow()
  })
})

describe('状态树 v5 · 编号铁律', () => {
  it('state[0] 必须是时间元素 0；只有它能是 time', async () => {
    await expectIssues(
      variant((state) => state.slice(1).concat(state[0])),
      '时间不在第一格',
    )
    await expectIssue(
      variant((state) => patch(state, '0', { type: 'text' })),
      '0',
      '0 不是时间',
    )
    await expectIssue(
      variant((state) => patch(state, '1', { type: 'time', initial: state[0].initial })),
      ['1', '0'],
      '第二个 time',
    )
  })

  it('时间元素不能有孩子（0.1 被拦）', async () => {
    const card = variant((state) => [
      ...state,
      { code: '0.1', name: 'bad', note: '', type: 'text', initial: 'X' },
    ])
    await expectIssue(card, ['0.1', '0'], '时间的孩子')
  })

  it('.0 是保留槽：state[] 里不许出现 1.1.0 这样的元素', async () => {
    const card = variant((state) => [
      ...state,
      { code: '1.1.0', name: 'bad', note: '', type: 'text', initial: 'X' },
    ])
    await expectIssue(card, ['1.1.0', '1.1'], 'state 里出现 .0')
  })

  it('code 必须是点分数字（x / 1. / .1 / 1..2 都被拦）', async () => {
    for (const bad of ['x', '1.', '.1', '1..2']) {
      const card = bareCard(patch(v5Card().state, '1.2', { code: bad }))
      await expectIssue(card, bad, `坏 code ${bad}`)
    }
  })

  it('父 code 必须存在（3.1 没有 3 被拦）', async () => {
    const card = variant((state) => [
      ...state,
      { code: '3.1', name: 'bad', note: '', type: 'text', initial: 'X' },
    ])
    await expectIssue(card, ['3.1', '3'], '父不存在')
  })

  it('同级孩子从 1 起、严格升序、不重复，但**允许断号**（删掉中间一格后的正常形态）', async () => {
    const { validateCard } = await loadSchema()
    const { cardIssues } = await loadState()
    // 正控：断号 + 自洽的初始值 ⇒ 一条问题都没有（这正是样例卡 2.4 / 2.6 的形状：
    // 删掉 2.5 之后，后面的 code 不重排）
    const gap = bareCard(
      v5Card().state.map((item) => {
        if (item.code === '1')
          return { ...item, initial: { '1.0': '', '1.1.0': 'A1', '1.1.1': 'SITE_X', 1.3: 'MOOD_Y' } }
        if (item.code === '1.2') return { ...item, code: '1.3' }
        return item
      }),
    )
    expect(cardIssues(gap), `断号不该报问题（实际：${JSON.stringify(cardIssues(gap))}）`).toEqual([])
    expect(() => validateCard(gap), '断号的卡过得了校验').not.toThrow()

    // 断号到两位数也一样：2 的孩子是 2.1 / 2.2 / 2.3 / 2.6（中间缺 2.4、2.5）
    const wideGap = bareCard(
      v5Card().state.map((item) => {
        if (item.code === '2')
          return {
            ...item,
            initial: { '2.0': '', 2.1: 'HERO', 2.2: 80, 2.3: 'OK', '2.6.0': '', '2.6.1': 'SWORD' },
          }
        if (item.code === '2.4') return { ...item, code: '2.6' }
        if (item.code === '2.4.1') return { ...item, code: '2.6.1' }
        return item
      }),
    )
    expect(cardIssues(wideGap), '2.1/2.2/2.3/2.6 的断号合法').toEqual([])
    expect(() => validateCard(wideGap)).not.toThrow()
  })

  it('第一个孩子必须从 .1 起：只有 1.2 的孩子 ⇒ 拒绝并点名父元素', async () => {
    const card = bareCard(
      v5Card()
        .state.filter((item) => !['1.1', '1.1.1'].includes(item.code))
        .map((item) => (item.code === '1' ? { ...item, initial: { 1.2: 'MOOD_Y' } } : item)),
    )
    await expectIssue(card, '1', '孩子不从 1 起')
    await expectReject(card, '孩子不从 1 起')
  })

  it('同一编号不许重复：孩子 1.2 出现两次、根 2 出现两次都被拦', async () => {
    const dupChild = bareCard([...v5Card().state, { code: '1.2', name: 'dup', note: '', type: 'text' }])
    await expectIssue(dupChild, '1.2', '孩子编号重复')
    await expectReject(dupChild, '孩子编号重复')

    const dupRoot = bareCard([
      ...v5Card().state,
      { code: '2', name: 'dup', note: '', type: 'text', initial: { 2: '' } },
    ])
    await expectIssue(dupRoot, '2', '根编号重复')
    await expectReject(dupRoot, '根编号重复')
  })

  it('state[] 的书写顺序不参与编号判定：兄弟在表里写反了也不算错', async () => {
    const { cardIssues } = await loadState()
    const state = v5Card().state
    const swapped = [...state]
    const atSite = swapped.findIndex((item) => item.code === '1.1.1')
    const atNext = swapped.findIndex((item) => item.code === '1.2')
    ;[swapped[atSite], swapped[atNext]] = [swapped[atNext], swapped[atSite]]
    // `childrenOf` 按 code 升序枚举孩子 ⇒ 「降序的兄弟表」在卡里根本不存在；
    // 这个顺序换位只是把 state[] 的行位置写反，编号判定读的是 code，不是行号
    expect(cardIssues(bareCard(swapped)), '换行位置不是编号错误').toEqual([])
  })

  it('顶层根号也必须从 1 起连续：0/1/3 被拦，0/1/2 合法', async () => {
    const time = v5Card().state[0]
    const roots = (codes) =>
      bareCard([
        time,
        ...codes.map((code) => ({
          code,
          name: `n${code}`,
          note: '',
          type: 'text',
          initial: { [code]: `V${code}` },
        })),
      ])
    await expectReject(roots(['1', '3']), '顶层断号（缺 2）')
    const { validateCard } = await loadSchema()
    expect(() => validateCard(roots(['1', '2'])), '0/1/2 是合法的根编号').not.toThrow()
  })

  it('空文本叶元素合法；子元素带 initial 仍是坏卡', async () => {
    const empty = variant((state) => [
      ...state,
      { code: '3', name: 'empty', note: '', type: 'text', initial: { 3: '' } },
    ])
    const { cardIssues } = await loadState()
    expect(cardIssues(empty), '空文本叶元素').toEqual([])
    const withInitial = variant((state) => patch(state, '2.4', { initial: 'X' }))
    await expectIssue(withInitial, '2.4', '子元素带 initial')
  })

  it('2.2：根元素必须有 initial；子元素**不许**带 initial（哪怕它自己有孩子）', async () => {
    const missingRoot = variant((state) =>
      state.map((item) => {
        if (item.code !== '1') return item
        const rest = { ...item }
        delete rest.initial
        return rest
      }),
    )
    await expectIssue(missingRoot, '1', '根元素缺 initial')

    const childInitial = variant((state) => patch(state, '1.1', { initial: 'A1' }))
    await expectIssue(childInitial, '1.1', '子元素带 initial')
  })

  it('旧形状（type: "string"）被拒：2.1 不做迁移', async () => {
    const old = variant((state) => patch(state, '1.2', { type: 'string' }))
    await expectIssue(old, '1.2', '旧类型 string')
    await expectReject(old, '旧类型 string')
  })
})

describe('状态树 v5 · 各类型的值与约束（§2.1 / §2.2）', () => {
  it('enum：values 非空、不重复、都是字符串，初始值必须是其中一项', async () => {
    await expectIssue(
      variant((state) => patch(state, '1.1', { values: [] })),
      '1.1',
      '空 values',
    )
    await expectIssue(
      variant((state) => patch(state, '1.1', { values: ['A1', 'A1'] })),
      '1.1',
      '重复 values',
    )
    await expectIssue(
      variant((state) => patch(state, '1.1', { values: ['A1', 7] })),
      '1.1',
      '非字符串 values',
    )
    await expectIssue(
      variant((state) => withValue(state, '1.1.0', 'A9')),
      '1.1',
      '初值不在白名单',
    )
  })

  it('integer：min ≤ max、stepMin ≤ stepMax、非负步幅、整数且 abs ≤ 1e9', async () => {
    const cases = [
      [{ min: 50, max: 10 }, 'min > max'],
      [{ stepMin: 10, stepMax: 1 }, 'stepMin > stepMax'],
      [{ stepMin: -1 }, '负步幅'],
      [{ min: 0.5 }, '非整数下限'],
      [{ max: 1e9 + 1 }, '上限越界'],
    ]
    for (const [change, note] of cases) {
      await expectIssue(
        variant((state) => patch(state, '2.2', change)),
        '2.2',
        note,
      )
    }
    for (const [value, note] of [
      [101, '初值超上限'],
      [1.5, '初值非整数'],
      ['80', '初值是字符串'],
    ]) {
      await expectIssue(
        variant((state) => withValue(state, '2.2', value)),
        '2.2',
        note,
      )
    }
    await expectReject(
      variant((state) => patch(state, '2.2', { min: 50, max: 10 })),
      'min > max',
    )
  })

  it('text：初始值必须是字符串', async () => {
    await expectIssue(
      variant((state) => withValue(state, '1.2', 7)),
      '1.2',
      'text 初值不是字符串',
    )
  })
})

describe('状态树 v5 · 时间（§3）', () => {
  it('时间值必须是该模式的合法公历（月份 13 / 2 月 30 / 24 点 / 60 分 / 年份 0 / 越界 / 缺字段 / 多字段都被拦）', async () => {
    const cases = [
      [{ month: 13 }, '月份 13'],
      [{ day: 32 }, '日 32'],
      [{ month: 2, day: 30 }, '2 月 30'],
      [{ month: 2, day: 31 }, '2 月 31'],
      [{ hour: 24 }, '24 点'],
      [{ minute: 60 }, '60 分'],
      [{ year: 0 }, '年份 0'],
      [{ year: 10000 }, '年份 10000'],
    ]
    for (const [change, note] of cases) {
      await expectIssue(
        variant((state) => patch(state, '0', { initial: { ...state[0].initial, ...change } })),
        '0',
        note,
      )
    }
    const missing = variant((state) => {
      const rest = { ...state[0].initial }
      delete rest.minute
      return patch(state, '0', { initial: rest })
    })
    await expectIssue(missing, '0', '缺 minute 字段')
    const extra = variant((state) => patch(state, '0', { initial: { ...state[0].initial, second: 0 } }))
    await expectIssue(extra, '0', '多 second 字段（六格旧形状）')
  })
})

describe('状态树 v5 · 错误清单（保存按钮靠它）', () => {
  it('一份卡里多处坏 ⇒ 清单逐条给出，每条都带中文与可点回的 code', async () => {
    const { cardIssues } = await loadState()
    const card = variant((state) => patch(patch(state, '1.1', { values: [] }), '2.2', { min: 500, max: 10 }))
    const issues = cardIssues(card)
    expect(issues.length, '两处坏应当至少两条').toBeGreaterThanOrEqual(2)
    expect(issues.map((issue) => issue.code)).toEqual(expect.arrayContaining(['1.1', '2.2']))
    for (const issue of issues) expect(issue.message).toMatch(CJK)
  })
})

/**
 * `.0` 引用 = 节点自己的值（v5 §4 修订：reads / writable 里可以有 `<code>.0`）。
 *
 * 合法性只有一条：**那个 code 存在、而且它真的有自身值**（有孩子的标量 / 时间 / 叶子都不是 `.0`；
 * 叶子自己的值就是它的 code）。`state[]` 里永远没有 `.0` 元素 —— 那是 §1 的事。
 */
describe('状态树 v5 · <code>.0 引用（自身值）', () => {
  /** 把 `check` 节点的引用换成给定清单（另一侧清空，避免两条规则互相借力） */
  function cardWithRefs(refs, field) {
    const card = v5Card()
    card.chain[1] = {
      ...card.chain[1],
      reads: field === 'reads' ? refs : [],
      writable: field === 'writable' ? refs : [],
    }
    return card
  }

  async function refError(ref, field) {
    const { validateCard } = await loadSchema()
    return errorOf(() => validateCard(cardWithRefs([ref], field)))
  }

  it('reads / writable 可以含 1.1.0：1.1 有孩子、自己的值就住在 1.1.0', async () => {
    const { validateCard } = await loadSchema()
    const card = v5Card()
    card.chain[1] = { ...card.chain[1], reads: ['1.1.0'], writable: ['1.1.0'] }
    expect(() => validateCard(card), 'reads / writable 里的 .0 应当被接受').not.toThrow()
  })

  it('`.0` 只给有自身值的节点：叶子 / 不存在的 code / 时间 0 的 .0 都拒', async () => {
    for (const field of ['reads', 'writable']) {
      for (const ref of ['2.1.0', '9.0', '0.0']) {
        const error = await refError(ref, field)
        expect(error, `${field} 里的 ${ref} 应当被拒`).not.toBeNull()
        expect(error.code, `${ref} 是结构 / 引用错`).toBe('E_VALIDATION')
        expect(error.message, `${ref} 的报错必须是中文`).toMatch(CJK)
      }
    }
    // 正控：有孩子的文本（2.4）自己的值路径 `2.4.0` 是合法引用
    for (const field of ['reads', 'writable']) {
      expect(await refError('2.4.0', field), `${field} 里的 2.4.0 应当合法`).toBeNull()
    }
  })
})
