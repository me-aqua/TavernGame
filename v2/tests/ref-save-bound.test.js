/**
 * 阶段 4 补充 · 存档绑定后的 ref 定义自由度（`.team/leader/2026-11-29/阶段4补充-契约.md` §4）。
 *
 * 🔴 **「绑定存档」的口径（组长 2026-11-29 修正）**：从某个存档进入它的游戏卡编辑页
 * （编辑的是那个存档的 `cardSnapshot`），**不是**「这张卡曾经创建过存档」。
 * 活卡（卡库里的那张）编辑不受旧存档限制 —— 改活卡只影响新存档，旧存档看自己的快照。
 * ⇒ 这一份只走**存档快照编辑**那一侧（`EditorPage` 存档模式的闸：`cardIssues(draft, {initial:false})`
 *   + `saveTreeIssues(draft, save.tree)`），**不对活卡断言任何冻结**。
 *
 * 🔴 **这一份里哪些是护栏、哪些红**：
 *   · §一–§三 那一半（`cardIssues` + `saveTreeIssues`）钉的是「实现不许把放行的一侧收得比契约更死」：
 *     移除筛选 / 放宽上下限 / 收紧但当前值仍满足 ⇒ 必须放行；收紧到当前值不满足 ⇒ 必须拒绝。
 *   · **冻结那一半**由 `refChangeIssues(prevCard, nextCard, save)` 承担（§四–§六）：
 *     改 `refSource` / `refFields` / 类型 / 子元素 schema / 单↔多 ⇒ 一律拒绝；拒绝要点名存档 id / 元素 / 当前值 / 新约束。
 *     ⚠️ **item 级引用（样例卡的 `2.6.1`）的「当前值」住在 item 里**，`save.tree[路径]` 那一条不存在 ——
 *     判据要求报文用的是**每个 item 的真实值**，不许退化成「空（null）」或因此误放行 / 误拦。
 *   · ⚠️ 跨界：`max` 从 1 调到 >1 会**改值形状**（单 id → id 列表），所以它归「冻结」那一格，不归「放宽」。
 *   · ⚠️ **活卡（卡模式）不受这些限制**：同一批改动在 `cardIssues` 上照过（下面 §七）。
 */
import { describe, expect, it } from 'vitest'
import { t } from '../src/i18n.ts'
import {
  activeBuffs,
  patchElement,
  refCard,
  refChildCard,
  refElement,
  saveOf,
  withElement,
  withInitialValue,
} from './support/ref-fixtures.js'
import { loadModule } from './support/load.js'

const loadState = () => loadModule('core/statetree.ts', () => import('../src/core/statetree.ts'))
const loadSchema = () => loadModule('core/schema.ts', () => import('../src/core/schema.ts'))

const CJK = /[\u4e00-\u9fff]/

/** 存档快照编辑模式的闸（与 `EditorPage.saveCard` 同一份调用）：卡级问题 + 新快照容不容得下这一份 tree */
async function savingIssues(draft, save) {
  const { cardIssues, saveTreeIssues } = await loadState()
  return [...cardIssues(draft, { initial: false }), ...saveTreeIssues(draft, save.tree)]
}

/** 存档模式那一侧「落盘成不成」：问题清单空 ⇒ 再走 `validateSave`（`writeSave` 里那一关） */
async function canWrite(draft, save) {
  const issues = await savingIssues(draft, save)
  if (issues.length > 0) return { ok: false, issues }
  const { validateSave } = await loadSchema()
  try {
    validateSave({ ...save, cardSnapshot: draft }, draft)
  } catch (cause) {
    return { ok: false, issues: [], error: cause }
  }
  return { ok: true, issues: [] }
}

/** 这张卡的某一份存档（tree 就是卡的初始值 ⇒ 「当前值」= 初始值） */
function saveOfCard(card = refCard()) {
  return saveOf(card)
}

/** 三个人的队伍（`3.2` 是 2..4 的多引用，候选池 `1.5` 有 id_1..id_3） */
function threeInParty() {
  return withInitialValue(refCard(), '3.2', ['id_1', 'id_2', 'id_3'])
}

describe('存档快照编辑 · 放宽永远允许（§4）', () => {
  it('移除 refFilter：当前值指向「可手持 = 否」的银币也放行', async () => {
    const base = refCard()
    // 先把主手指到银币：这要求**当前卡**没有筛选（否则卡本身就不合法）
    const unfiltered = patchElement(base, '2.5', { refFilter: undefined })
    const withCoins = withInitialValue(unfiltered, '2.5', 'id_3')
    const save = saveOfCard(withCoins)
    const result = await canWrite(withCoins, save)
    expect(result.ok, `移除筛选是放宽，必须放行（实际：${JSON.stringify(result.issues)}）`).toBe(true)
    // 再往回收一层：把筛选加回去就成了收紧，必须拒绝（对照，见下一组）
    const restricted = patchElement(withCoins, '2.5', {
      refFilter: { field: '2.4.3', value: '是' },
    })
    expect((await canWrite(restricted, save)).ok, '把筛选取回来 ⇒ 当前引用不满足，拒绝').toBe(false)
  })

  it('min 调小 / max 调大：永远放行', async () => {
    const card = threeInParty()
    const save = saveOfCard(card)
    const loosened = patchElement(card, '3.2', { min: 0, max: 9 })
    expect((await canWrite(loosened, save)).ok, 'min↓ / max↑ 是放宽').toBe(true)
    const halfLoosened = patchElement(card, '3.2', { min: 1 })
    expect((await canWrite(halfLoosened, save)).ok, '只把 min 调小也是放宽').toBe(true)
  })

  it('改筛选字段值，但当前引用仍满足新筛选 ⇒ 放行', async () => {
    const card = withInitialValue(refCard(), '2.5', 'id_2')
    const save = saveOfCard(card)
    // 斗篷（id_2）也是「可手持 = 是」⇒ 把筛选值换个写法仍满足
    const next = patchElement(card, '2.5', { refFilter: { field: '2.4.1', value: '斗篷' } })
    expect((await canWrite(next, save)).ok, '新筛选当前值仍满足 ⇒ 放行').toBe(true)
  })
})

describe('存档快照编辑 · 收紧只在当前值仍满足时允许（§4）', () => {
  it('收紧但仍满足：min 2→3 / max 4→3（队伍正好三条）⇒ 放行', async () => {
    const card = threeInParty()
    const save = saveOfCard(card)
    const tightened = patchElement(card, '3.2', { min: 3, max: 3 })
    expect((await canWrite(tightened, save)).ok, '三条队伍正好满足 3..3').toBe(true)
  })

  it('收紧到当前值不满足：队伍两条却把 min 提到 3 ⇒ 拒绝，并点名元素与数量', async () => {
    const card = refCard()
    const save = saveOfCard(card)
    const result = await canWrite(patchElement(card, '3.2', { min: 3 }), save)
    expect(result.ok, '当前只有两条 ⇒ 必须拒绝').toBe(false)
    const text = JSON.stringify(result.issues)
    expect(text, '报文必须点名元素 3.2').toContain('3.2')
    expect(
      result.issues.every((issue) => CJK.test(issue.message)),
      '报文必须是中文',
    ).toBe(true)
    expect(text, '报文要点名当前数量或新下限').toMatch(/2|3/)
  })

  it('收紧到当前值不满足：max 从 4 降到 1（队伍两条）⇒ 拒绝', async () => {
    const card = refCard()
    const save = saveOfCard(card)
    const result = await canWrite(patchElement(card, '3.2', { max: 1 }), save)
    expect(result.ok, 'max = 1 已不再是多引用：两条 id 塞不进单个 id').toBe(false)
  })

  it('收紧筛选：当前主手指银币（筛选改成「可手持 = 否」前先去掉旧筛选）⇒ 受筛选字段限制', async () => {
    const unfiltered = withInitialValue(
      patchElement(refCard(), '2.5', { refFilter: undefined }),
      '2.5',
      'id_3',
    )
    const save = saveOfCard(unfiltered)
    const next = patchElement(unfiltered, '2.5', { refFilter: { field: '2.4.3', value: '否' } })
    expect((await canWrite(next, save)).ok, '银币满足「可手持 = 否」⇒ 放行').toBe(true)
    const tighter = patchElement(unfiltered, '2.5', { refFilter: { field: '2.4.1', value: '短剑' } })
    const result = await canWrite(tighter, save)
    expect(result.ok, '银币不是短剑 ⇒ 拒绝').toBe(false)
    expect(JSON.stringify(result.issues), '报文要点名当前 id 与新筛选').toMatch(/id_3|短剑/)
  })
})

describe('活卡编辑 · 不受旧存档限制（组长 2026-11-29 修正）', () => {
  it('活卡换 refSource / 换投影字段：卡自己的校验放行（不看任何存档）', async () => {
    const { cardIssues } = await loadState()
    const moved = patchElement(refCard(), '2.5', {
      refSource: '1.5',
      refFields: ['1.5.1'],
      refFilter: undefined,
    })
    const card = withInitialValue(moved, '2.5', 'id_1')
    expect(
      cardIssues(card),
      '活卡换源只影响新存档：卡校验不许去看旧存档（`cardIssues` 本来也不收存档）',
    ).toEqual([])
  })

  it('旧存档的快照一个字都不动：活卡改了，旧存档仍按自己的 `cardSnapshot` 合法', async () => {
    const { validateSave } = await loadSchema()
    const old = refCard()
    const oldSave = saveOfCard(old)
    const edited = withInitialValue(
      patchElement(old, '2.5', { refSource: '1.5', refFields: ['1.5.1'], refFilter: undefined }),
      '2.5',
      'id_1',
    )
    expect(edited.state, '正控：活卡真的改了').not.toBe(old.state)
    expect(() => validateSave(oldSave, oldSave.cardSnapshot), '旧存档仍按自己的快照合法').not.toThrow()
  })
})

// —— 下面是「冻结」那一半：入口是 `refChangeIssues(prevCard, nextCard, save)` ——

/** 一条 `refChangeIssues` 的结果拼成文本（报文带 code / path，判「有没有点名」都读这一份） */
function textOf(issues) {
  return issues.map((issue) => `${issue.code}|${issue.path}|${issue.message}`).join('\n')
}

/** 存档模式那一侧的定义闸（`EditorPage.saveCard` 的第三份调用；`save` 缺省取 prev 的初始值） */
async function changeIssues(prev, next, save) {
  const { refChangeIssues } = await loadState()
  return refChangeIssues(prev, next, save ?? saveOf(prev))
}

/** 期望被拒绝：中文 + 点名存档 id / 元素 / 当前值 / 新约束（§4 末条） */
async function expectFrozen(prev, next, { note, contains = [], current }) {
  const save = saveOf(prev)
  const issues = await changeIssues(prev, next, save)
  expect(issues.length, `${note}：应当拒绝`).toBeGreaterThan(0)
  for (const issue of issues) expect(issue.message, `${note}：报文必须是中文`).toMatch(CJK)
  const text = textOf(issues)
  expect(text, `${note}：要点名存档 id`).toContain(save.id)
  for (const needle of contains) expect(text, `${note}：要点名 ${needle}`).toContain(needle)
  if (current !== undefined) {
    expect(text, `${note}：要点名当前值 ${current}`).toContain(current)
    expect(text, `${note}：当前值不是空，不许说「${t('issue.refBoundEmpty')}」`).not.toContain(
      t('issue.refBoundEmpty'),
    )
  }
  return issues
}

/** 期望放行（不许过度封锁） */
async function expectFree(prev, next, note) {
  const issues = await changeIssues(prev, next)
  expect(issues, `${note}：不许拦（实际：${JSON.stringify(issues)}）`).toEqual([])
}

/** item 级单引用 `2.6.3`（→ `1.4`，投影 `1.4.1`，0..1）：每个 item 一个指针 */
function itemSingleCard(values) {
  const items = activeBuffs().map((item, index) => ({ ...item, '2.6.3': values[index] }))
  return withInitialValue(
    withElement(
      refCard(),
      refElement('2.6.3', '来源三', { refSource: '1.4', refFields: ['1.4.1'], min: 0, max: 1 }),
    ),
    '2.6',
    items,
  )
}

/**
 * item 级引用的「当前值」住在每个 item 里（`save.tree` 没有 `2.6.1` 这一格）。
 *
 * 🔴 这一组里**有能翻面的**：在「只按顶层路径取当前值」的实现上（2026-11-29 12:15 之前）实测过三种坏样子 ——
 *   · `min` 收紧但每个 item 都满足 ⇒ 被误拦，报文还写成「空（null）」；
 *   · 加筛选而某个 item 不满足 ⇒ **一条都不报**（该拦的没拦）；
 *   · item 级单↔多的「当前值」写成「空（null）」而不是 item 里的真实指针。
 * 其余两条（item 是 null 时要报 / 全都满足时放行）是**护栏**：它们两头都绿，防的是反向改坏。
 */
describe('refChangeIssues · item 级引用的当前值（§4）', () => {
  it('min 收紧但每个 item 都满足 ⇒ 放行（不许因为「顶层没有这一格」误拦）', async () => {
    const prev = itemSingleCard(['id_1', 'id_2'])
    await expectFree(prev, patchElement(prev, '2.6.3', { min: 1 }), '每个 item 都有 1 个指针')
  })

  it('min 收紧而某个 item 是 null ⇒ 拒绝并点名元素 / 存档 / 新下限', async () => {
    const prev = itemSingleCard(['id_1', null])
    const issues = await changeIssues(prev, patchElement(prev, '2.6.3', { min: 1 }))
    expect(issues.length, '有一条 item 是 null ⇒ 必须拒').toBeGreaterThan(0)
    const text = textOf(issues)
    expect(text, '要点名元素 2.6.3').toContain('2.6.3')
    expect(text, '要点名存档 id').toContain(saveOf(prev).id)
    expect(text, '要点名新下限').toMatch(/至少|下限|min/)
    for (const issue of issues) expect(issue.message).toMatch(CJK)
  })

  it('加筛选而某个 item 的指针不满足 ⇒ 拒绝并点名那个真实 id（不是「空」）', async () => {
    // 2.6 的两条 item 分别指 id_1（微醺）/ id_2（潮湿）
    const prev = refCard()
    const next = patchElement(prev, '2.6.1', { refFilter: { field: '1.4.1', value: '潮湿' } })
    await expectFrozen(prev, next, {
      note: 'item 1 指微醺，不满足新筛选',
      contains: ['2.6.1', 'id_1', '潮湿'],
      current: 'id_1',
    })
  })

  it('加筛选而每个 item 都满足 ⇒ 放行', async () => {
    const prev = withInitialValue(
      refCard(),
      '2.6',
      activeBuffs().map((item) => ({ ...item, '2.6.1': 'id_1' })),
    )
    await expectFree(
      prev,
      patchElement(prev, '2.6.1', { refFilter: { field: '1.4.2', value: '脚步有点飘' } }),
      '两条 item 都指 id_1（微醺）',
    )
  })

  it('item 级引用把单引用换成多引用 ⇒ 冻结，当前值取的是 item 里的真实指针', async () => {
    const prev = refCard()
    await expectFrozen(prev, patchElement(prev, '2.6.1', { max: 2 }), {
      note: 'item 级单引用 → 多引用',
      contains: ['2.6.1'],
      current: 'id_1',
    })
  })
})

describe('refChangeIssues · 冻结（§4 第一行）', () => {
  it('单引用 → 多引用：顶层 2.5 的 max 1 → 3 被拒，点名当前 id 与新上限', async () => {
    const prev = refCard()
    await expectFrozen(prev, patchElement(prev, '2.5', { max: 3 }), {
      note: '顶层单 → 多',
      contains: ['2.5', '3'],
      current: 'id_1',
    })
  })

  it('多引用 → 单引用：3.2 的 max 4 → 1 被拒，点名当前条数与 id', async () => {
    const prev = refCard()
    await expectFrozen(prev, patchElement(prev, '3.2', { max: 1 }), {
      note: '多 → 单',
      contains: ['3.2', 'id_1'],
      current: 'id_1',
    })
  })

  it('改 refSource / refFields ⇒ 拒绝（新源里同样有 id_1 也照拒）', async () => {
    const prev = refCard()
    await expectFrozen(prev, patchElement(prev, '2.5', { refSource: '1.5', refFields: ['1.5.1'] }), {
      note: '换源（1.5 里也有 id_1）',
      contains: ['2.5', '1.5'],
      current: 'id_1',
    })
    await expectFrozen(prev, patchElement(prev, '2.5', { refFields: ['2.4.2'] }), {
      note: '换投影字段',
      contains: ['2.5', '2.4.2'],
      current: 'id_1',
    })
  })

  it('ref 改成别的类型 ⇒ 冻结并点名类型', async () => {
    const prev = refCard()
    await expectFrozen(prev, patchElement(prev, '2.5', { type: 'text' }), {
      note: 'ref → text',
      contains: ['2.5', 'text'],
      current: 'id_1',
    })
  })

  it('子元素 schema 变了 ⇒ 冻结（加孩子 / 改孩子的白名单），只改名字不算', async () => {
    const { addChild } = await loadState()
    const prev = refCard()
    await expectFrozen(prev, addChild(prev, '2.5'), {
      note: '给 2.5 加孩子',
      contains: ['2.5'],
      current: 'id_1',
    })

    const childCard = refChildCard()
    const retyped = {
      ...childCard,
      state: childCard.state.map((item) =>
        item.code === '2.5.1' ? { ...item, values: ['单手', '双手', '腰挂'] } : item,
      ),
    }
    await expectFrozen(childCard, retyped, {
      note: '改子元素 2.5.1 的白名单',
      contains: ['2.5', '2.5.1'],
      current: 'id_1',
    })

    // 只改显示名不是 schema 变更：名字不是「这一局的值怎么解释」的一部分
    const renamed = {
      ...childCard,
      state: childCard.state.map((item) => (item.code === '2.5.1' ? { ...item, name: '握持方式' } : item)),
    }
    await expectFree(childCard, renamed, '只改子元素的名字')
  })

  it('什么都没改 ⇒ 一条问题都没有（正控）', async () => {
    const prev = refCard()
    await expectFree(prev, JSON.parse(JSON.stringify(prev)), '原样保存')
  })
})

describe('活卡（卡模式）不受 refChangeIssues 限制（§4 第二段）', () => {
  it('同一笔换源：存档模式被拒，活卡校验照过（两条路分开）', async () => {
    const { cardIssues } = await loadState()
    const prev = refCard()
    const next = withInitialValue(
      patchElement(prev, '2.5', { refSource: '1.5', refFields: ['1.5.1'], refFilter: undefined }),
      '2.5',
      'id_1',
    )
    await expectFrozen(prev, next, { note: '存档模式：换源冻结', contains: ['2.5'], current: 'id_1' })
    expect(cardIssues(next), '活卡照过：改活卡只影响新存档').toEqual([])
  })
})
