/**
 * 阶段 5 · 字典类型（本批契约 D1 / D2 / D3 / D5 / D6（定义层与树形状）· 验收「类型校验 / x.0 规则 / 嵌套」）。
 *
 * 这一份钉**形状**这一层，两条尺分工明确：
 *   · 定义层（元素表）走 `cardIssues` / `validateCard`；
 *   · 值层（条目列表）走 `saveTreeIssues` / `validateSave`。
 *
 * 钉的几件事：
 *   · `dictionary` 是**独立类型**（不是 `object` 的模式），整张阶段 5 卡合法；
 *   · 键元素 `<D>.0` 是**合法 code**（不再报「自身值槽」），只能是 text / integer / enum、不能有孩子、
 *     而且「缺键元素」是卡问题；**非字典父下的 `.0` 仍然非法**（豁免只给字典键元素）；
 *   · 值路径只有容器自己一条（`pathsOf('1.1') === ['1.1']`），`x.0` 与模板字段都不是值路径；
 *   · 条目 = `id` + `x.0` + 模板字段（键集合恰好相等），缺键 / 多键 / 缺 id 都是坏值；
 *   · 空字典 `[]` 合法；字典套字典按同一套规则；字典算一层深度（5 层合法、第 6 层拒绝）。
 *
 * ⚠️ 键值规则（非空 / 唯一 / ≤64 / 无控制字符 / 整数与 enum 键）在 `stage5-dict-keys.test.js`；
 *    容器写在 `stage5-dict-write.test.js`；权限在 `stage5-dict-permissions.test.js`；
 *    提示词在 `stage5-dict-prompt.test.js`；样例卡在 `stage5-dict-sample.test.js`。
 */
import { describe, expect, it } from 'vitest'
import { saveOf, treeOf, withTreeValue } from './support/stage5-ref-fixtures.js'
import { roles, stage5Card, withElement, withTableValue, withoutElements } from './support/dict-fixtures.js'
import { loadModule } from './support/load.js'

const loadState = () => loadModule('core/statetree.ts', () => import('../src/core/statetree.ts'))
const loadSchema = () => loadModule('core/schema.ts', () => import('../src/core/schema.ts'))

const CJK = /[\u4e00-\u9fff]/
/** 键元素 / 键规则的报文必须出现「键」字（本批契约 DC10）：判据靠它分辨「坏在哪一层」 */
const KEY_WORD = /键/

function errorOf(run) {
  try {
    run()
    return null
  } catch (cause) {
    return cause
  }
}

/** 一条问题的身份（差集用；消息也算进去，避免同码不同因被当成同一条） */
const keyOf = (issue) => `${issue.code}|${issue.path}|${issue.message}`

/** 相对基线卡**新增**的问题（基线自己的问题不算这一条判据的账） */
async function newIssuesOf(mutate = (base) => base) {
  const { cardIssues } = await loadState()
  const base = cardIssues(stage5Card())
  const next = cardIssues(mutate(stage5Card()))
  const known = new Set(base.map(keyOf))
  return next.filter((issue) => !known.has(keyOf(issue)))
}

/** 值层：这份树必须被拒（`E_VALIDATION` + 中文），并把错误返回给调用方 */
async function expectTreeReject(card, tree, note) {
  const { validateSave } = await loadSchema()
  const error = errorOf(() => validateSave(saveOf(card, { tree }), card))
  expect(error, `${note}：存档校验应当拒绝`).not.toBeNull()
  expect(error.code, `${note}：值错是 E_VALIDATION`).toBe('E_VALIDATION')
  expect(error.message, `${note}：错误消息必须是中文`).toMatch(CJK)
  return error
}

describe('字典 · 类型与值路径（D1 / D4.1）', () => {
  it('dictionary 是独立类型：整张阶段 5 卡过得了 validateCard，问题清单为空', async () => {
    const { validateCard } = await loadSchema()
    const { cardIssues } = await loadState()
    const issues = cardIssues(stage5Card()).map((issue) => `${issue.code}: ${issue.message}`)
    expect(issues, '基线卡自己一条问题都不该有').toEqual([])
    expect(() => validateCard(stage5Card()), '整卡也应当过').not.toThrow()
  })

  it('值路径只有容器自己一条：x.0 与模板字段都不是值路径', async () => {
    const { pathsOf, elementOfPath } = await loadState()
    const state = stage5Card().state
    expect(pathsOf(state, '1.1'), '1.1 是字典容器 ⇒ 只有它自己').toEqual(['1.1'])
    expect(pathsOf(state, '3'), '3 是字典容器 ⇒ 只有它自己').toEqual(['3'])
    expect(pathsOf(state, '1.1.0'), '键元素不是值路径').toEqual([])
    expect(pathsOf(state, '1.1.1'), '模板字段不是值路径').toEqual([])
    expect(elementOfPath(state, '1.1.0'), '元素查表也认不出键元素').toBeUndefined()
    expect(elementOfPath(state, '3.1'), '元素查表也认不出模板字段').toBeUndefined()
    expect(elementOfPath(state, '1.1')?.code, '容器自己有值路径').toBe('1.1')
  })
})

describe('字典 · 键元素（D2）', () => {
  it('目标形状的树本身合法（正控基线）', async () => {
    const { validateSave } = await loadSchema()
    const { saveTreeIssues } = await loadState()
    const card = stage5Card()
    expect(saveTreeIssues(card, treeOf(card)), '目标形状的初始树必须是干净的').toEqual([])
    expect(() => validateSave(saveOf(card), card), '存档校验也应当过').not.toThrow()
  })

  it('键元素 <D>.0 是合法 code（不再报「自身值槽」），text / integer 都行', async () => {
    const issues = await newIssuesOf()
    expect(issues, '阶段 5 卡不该有任何新问题（含 1.1.0 / 4.3.0 两个键元素）').toEqual([])
    const { validateCard } = await loadSchema()
    expect(() => validateCard(stage5Card()), '两个键元素都不该把卡打成坏卡').not.toThrow()
  })

  it('键元素不能有孩子：给 1.1.0 加一个孩子 ⇒ 定义层报在键元素上', async () => {
    const issues = await newIssuesOf((base) =>
      withElement(base, { code: '1.1.0.1', name: '别名', note: '', type: 'text' }),
    )
    expect(
      issues.some(
        (issue) => (issue.code === '1.1.0' || issue.code === '1.1.0.1') && KEY_WORD.test(issue.message),
      ),
      `键元素有孩子必须被拒、且报在键这一层（实际：${JSON.stringify(issues)}）`,
    ).toBe(true)
  })

  it('键元素只允许 text / integer / enum', async () => {
    for (const type of ['array', 'dictionary', 'ref', 'time']) {
      const issues = await newIssuesOf((base) => withKeyType(base, type))
      expect(
        issues.some((issue) => issue.code === '1.1.0' && KEY_WORD.test(issue.message)),
        `键元素类型 ${type} 必须被拒（实际：${JSON.stringify(issues)}）`,
      ).toBe(true)
    }
  })

  it('字典必须有键元素 x.0；缺了是卡问题', async () => {
    const { cardIssues } = await loadState()
    const card = {
      ...stage5Card(),
      state: stage5Card().state.filter((item) => item.code !== '1.1.0'),
    }
    const issues = cardIssues(card)
    expect(
      issues.some((issue) => issue.code === '1.1' && KEY_WORD.test(issue.message)),
      `字典少了键元素必须报在字典上（实际：${JSON.stringify(issues)}）`,
    ).toBe(true)
  })

  it('非字典父下的 .0 仍然非法（豁免只给键元素）', async () => {
    const { cardIssues } = await loadState()
    const card = withElement(stage5Card(), { code: '1.2.0', name: '自身值槽', note: '', type: 'text' })
    const issues = cardIssues(card)
    expect(
      issues.some((issue) => issue.code === '1.2.0'),
      `1.2 是 enum、不是字典 ⇒ 1.2.0 仍要报（实际：${JSON.stringify(issues)}）`,
    ).toBe(true)
  })

  it('每个字典只有一个键元素，各自的孩子从 0 起', async () => {
    const { childrenOf } = await loadState()
    const state = stage5Card().state
    for (const dict of ['1.1', '1.1.1', '1.1.1.2', '3', '4.3', '4.5', '4.6']) {
      const children = childrenOf(state, dict).map((item) => item.code)
      expect(children, `${dict} 的第一个孩子必须是键元素 ${dict}.0`).toContain(`${dict}.0`)
      expect(
        children.filter((code) => code.endsWith('.0')),
        `${dict} 只能有一个键元素`,
      ).toEqual([`${dict}.0`])
    }
  })
})

describe('字典 · 删模板字段（重排：键元素 .0 不动）', () => {
  it('删 <D>.1：键元素留在 .0，其余模板字段从 .1 起重排，卡仍合法', async () => {
    const { removeNode, childrenOf, elementAt, cardIssues } = await loadState()
    const next = removeNode(stage5Card(), '3.1')

    expect(
      childrenOf(next.state, '3').map((item) => item.code),
      '键元素仍是 3.0，其余模板字段从 .1 起重排',
    ).toEqual(['3.0', '3.1', '3.2', '3.3', '3.4'])
    expect(elementAt(next.state, '3.0'), '键元素一个字节都不该动').toMatchObject({
      code: '3.0',
      name: '角色名',
      type: 'text',
    })
    expect(elementAt(next.state, '3.1'), '原 3.2 年龄前移成 3.1').toMatchObject({ name: '年龄' })
    expect(
      next.state.some((item) => item.code === '3.5'),
      '末位模板字段跟着重排（旧 3.5 不该还留着）',
    ).toBe(false)

    const entries = treeOf(next)['3']
    // 键集合按字典序（`.sort()`）：`3.0` … `3.4` 排在 `id` 之前
    const template = ['3.0', '3.1', '3.2', '3.3', '3.4', 'id']
    for (const entry of entries) {
      expect(Object.keys(entry).sort(), '条目键集合跟着模板一起重排').toEqual(template)
    }
    expect(
      entries.map((entry) => entry['3.1']),
      '原 3.2 的值挪到 3.1（值也跟着模板走）',
    ).toEqual([26, 40])
    expect(cardIssues(next), '删完之后必须仍是合法卡（字典不能没有键元素）').toEqual([])
  })
})

/** 把 `1.1.0` 换成别的类型（`1.1.0` 上的旧类型字段要清掉，避免残留 `values` 干扰） */
function withKeyType(card, type) {
  return {
    ...card,
    state: card.state.map((item) => {
      if (item.code !== '1.1.0') return item
      const next = { ...item, type }
      delete next.values
      delete next.min
      delete next.max
      delete next.timeMode
      delete next.holidays
      return next
    }),
  }
}

describe('字典 · 条目形状（D3）', () => {
  it('条目形状 = id + x.0 + 模板字段：缺键 / 多键 / 缺 id 都是坏值', async () => {
    const card = stage5Card()
    const { validateSave } = await loadSchema()
    const base = treeOf(card)
    const [first] = base['1.1']
    const good = [{ ...first, '1.1.0': '码头' }]
    expect(
      () => validateSave(saveOf(card, { tree: withTreeValue(base, '1.1', good) }), card),
      '正控：只换键值的条目仍然合法',
    ).not.toThrow()

    const missingKey = [{ id: 'id_1', '1.1.1': first['1.1.1'] }]
    const missingKeyError = await expectTreeReject(card, withTreeValue(base, '1.1', missingKey), '条目缺 x.0')
    expect(missingKeyError.message, '报文要点出缺的是键').toMatch(KEY_WORD)

    const extraKey = [{ ...first, '1.1.9': '多余' }]
    const extraKeyError = await expectTreeReject(card, withTreeValue(base, '1.1', extraKey), '条目多一个键')
    expect(extraKeyError.message, '报文要点出多了一个键').toMatch(KEY_WORD)

    const noId = [{ '1.1.0': first['1.1.0'], '1.1.1': first['1.1.1'] }]
    const noIdError = await expectTreeReject(card, withTreeValue(base, '1.1', noId), '条目缺隐藏 id')
    expect(noIdError.message, '报文要点出缺 id').toMatch(/id/)
  })
})

describe('字典 · 空字典与嵌套（D5 / D6）', () => {
  /**
   * 这两条要先摘掉 `1.5` / `2.7` / `2.8` / `4.7` —— 它们指着 `1.1` / `3` 里的条目，
   * 而「ref 不许指向不存在的条目」是 ref 批的护栏：不摘就变成「空字典合法」与「引用完整性」
   * 两条判据互相打架（夹具错，不是产品错）。
   */
  const withoutRefsIntoDictionaries = () =>
    withoutElements(stage5Card(), ['1.5', '1.5.1', '2.7', '2.8', '4.7'])

  it('空字典合法：区域 0 条、角色 0 条，卡与存档都过', async () => {
    const { validateCard } = await loadSchema()
    const { cardIssues, saveTreeIssues } = await loadState()
    const card = withoutRefsIntoDictionaries()
    expect(saveTreeIssues(card, treeOf(card)), '正控：摘掉 ref 之后基线树仍然干净').toEqual([])
    const empty = withTableValue(withTableValue(card, '1.1', []), '3', [])
    expect(cardIssues(empty), '空字典不是坏卡').toEqual([])
    expect(() => validateCard(empty), '空字典的卡也过').not.toThrow()
    const tree = treeOf(empty)
    expect(tree['1.1'], '区域是 0 条').toEqual([])
    expect(tree['3'], '角色是 0 条').toEqual([])
    expect(saveTreeIssues(empty, tree), '空字典的树也干净').toEqual([])
  })

  it('嵌套空字典合法：地点里场景 0 条', async () => {
    const { validateSave } = await loadSchema()
    const card = withoutRefsIntoDictionaries()
    const tree = treeOf(card)
    const withoutScenes = tree['1.1'].map((region) => ({
      ...region,
      '1.1.1': region['1.1.1'].map((place) => ({ ...place, '1.1.1.2': [] })),
    }))
    expect(
      () => validateSave(saveOf(card, { tree: withTreeValue(tree, '1.1', withoutScenes) }), card),
      '场景字典 0 条是合法值',
    ).not.toThrow()
  })

  it('字典套字典：1.1 → 1.1.1 → 1.1.1.2 三层，每层各自是独立的条目列表', async () => {
    const card = stage5Card()
    const tree = treeOf(card)
    const [region] = tree['1.1']
    expect(region['1.1.1'], '区域条目的 1.1.1 是它自己的地点字典').toHaveLength(2)
    const [tavern] = region['1.1.1']
    expect(tavern['1.1.1.2'], '地点条目的 1.1.1.2 是它自己的场景字典').toHaveLength(2)
    expect(
      tavern['1.1.1.2'].concat(region['1.1.1'][1]['1.1.1.2']).map((scene) => scene['1.1.1.2.0']),
      '两个地点各自从 id_1 起（互不冲突）',
    ).toEqual(['旅店大堂', '二楼客房', '铺面'])
    expect(tavern['1.1.1.2'].map((scene) => scene.id)).toEqual(['id_1', 'id_2'])
    expect(
      region['1.1.1'][1]['1.1.1.2'].map((scene) => scene.id),
      '另一个地点自己的编号',
    ).toEqual(['id_1'])
  })

  it('字典算一层深度：1.1.1.2.1 是第 5 层（合法），再深一层就拒绝', async () => {
    const { cardIssues } = await loadState()
    expect(
      cardIssues(stage5Card()).filter((issue) => issue.code.startsWith('1.1.1.2')),
      '第 5 层的场景描述字段合法',
    ).toEqual([])
    const deep = withElement(stage5Card(), {
      code: '1.1.1.2.1.1',
      name: '更细',
      note: '',
      type: 'text',
    })
    const issues = cardIssues(deep)
    expect(
      issues.some((issue) => issue.code === '1.1.1.2.1.1'),
      `第 6 层必须被拒（实际：${JSON.stringify(issues)}）`,
    ).toBe(true)
  })
})

describe('字典 · 角色字典那一份形状（草案 §4.4）', () => {
  it('3 的条目模板是 3.1 … 3.5：entries 的键集合恰好是 id + 3.0 + 模板字段', async () => {
    const { childrenOf } = await loadState()
    const card = stage5Card()
    const template = childrenOf(card.state, '3').map((field) => field.code)
    expect(template, '3 的孩子 = 键元素 + 4 个模板字段 + 1 个嵌套数组字段').toEqual([
      '3.0',
      '3.1',
      '3.2',
      '3.3',
      '3.4',
      '3.5',
    ])
    for (const entry of roles()) {
      expect(Object.keys(entry).sort(), '每条角色的键 = id + 模板').toEqual(['id', ...template].sort())
    }
  })

  it('角色条目里 3.4 是嵌套 ref、3.5 是单引用数组；3.5 为空数组也合法', async () => {
    const { validateSave } = await loadSchema()
    const card = stage5Card()
    const tree = treeOf(card)
    expect(tree['3'][0]['3.4'], '3.4 是 { scope, id }').toEqual({ scope: ['id_1'], id: 'id_2' })
    expect(tree['3'][0]['3.5'], '3.5 是数组装单引用').toEqual([{ id: 'id_1', '3.5.1': 'id_3' }])
    const empty = tree['3'].map((entry) => ({ ...entry, 3.5: [] }))
    expect(
      () => validateSave(saveOf(card, { tree: withTreeValue(tree, '3', empty) }), card),
      '没有状态的角色（3.5 = []）合法',
    ).not.toThrow()
  })
})
