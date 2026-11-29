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
 *   · 下面这些判据**今天应当全绿** —— 它们钉的是「实现不许把放行的一侧收得比契约更死」：
 *     移除筛选 / 放宽上下限 / 收紧但当前值仍满足 ⇒ 必须放行；收紧到当前值不满足 ⇒ 必须拒绝（这条今天也绿）。
 *   · **冻结那一半**（改 `refSource` / `refFields` / ref 类型 / 子元素 schema ⇒ 一律拒绝）**没有可调用的入口**：
 *     现有闸只有 `(新快照, 这个存档的 tree)` 两格，判不了「定义被换过」这件事（换到一个 id 同样存在的源数组时，
 *     值仍然合法）。⇒ 这一半**没有写判据**（不发明 API）。两个候选落点：
 *       ① 核里加一条纯函数（例如 `refDefinitionChangeIssues(prevSnapshot, nextSnapshot, save)`），
 *          存档模式在 `saveTreeIssues` 之外再并一份 ⇒ 单测可直接钉；
 *       ② 规则只住在 `EditorPage`（Vue 层）⇒ 那它只能由 e2e 钉
 *          （`v2/e2e/ref-bound-save.spec.js` 已经写了 12 条，含冻结与「拒绝点名存档 id」）。
 *   · ⚠️ 跨界不在这一份里判：`max` 从 1 调到 >1 会**改值形状**（单 id → id 列表），
 *     这一份的「放宽」判据都留在同一种形状内（多引用 → 更松的多引用）。跨界的口径归契约。
 */
import { describe, expect, it } from 'vitest'
import { patchElement, refCard, saveOf, withInitialValue } from './support/ref-fixtures.js'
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
