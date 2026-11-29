/**
 * 阶段 4 补充 · **从存档进入编辑**时 ref 定义的自由度（契约 `.team/leader/2026-11-29/阶段4补充-契约.md` §4，
 * 2026-11-29 组长修正后的口径）。
 *
 * 「绑定」= **从某一份存档进它的编辑页**（`#/edit-save/:saveId`，改的是那份存档的 `cardSnapshot`），
 * 不是「这张活卡建过存档」。**活卡不受旧存档限制**：卡模式（`#/edit/:cardId`）改 ref 定义一律照存，
 * 只影响新存档；旧存档看自己的 `cardSnapshot`。
 *
 * §4 那张表逐行落成判据，每一条都与「这一局的当前值」（`save.tree`）核对：
 *   · 冻结：改 `refSource` / `refFields` ⇒ 拒绝（**即使当前 id 在新源里同样存在**——语义已经变了，
 *     这正是冻结存在的理由）；
 *   · 筛选：改字段 / 改值 ⇒ 当前引用不满足就拒绝；**移除筛选永远允许**；当前仍满足 ⇒ 允许；
 *   · 上下限：`min` 调小 / `max` 调大永远允许；`min` 调大 / `max` 调小且当前值违反 ⇒ 拒绝；
 *   · 每次拒绝都必须点名（§4 末条）：**存档 id / 引用元素 / 当前值 / 新约束**。
 *
 * 为什么「点名存档 id」是硬判据：拒绝的话术里不写存档 id，玩家就不知道是哪一局挡住了他；
 * §4 把它写成了拒绝的必要条件。当前值三种现成写法都收 —— `id_N` / 投影文字 / 「当前 N 个」
 * （`issue.refAboveMax` 一类文案本来就说「当前 {count} 个」）—— 判的是**有没有点名**，不是句式。
 *
 * 🔴 钩子：这一票**没有新钩子**，全部走既有约定（定义层 `[data-ref-*]`、保存结果 `[data-save-errors]` /
 *    `[data-save-error]` / `[data-save-ok]`）。因此不发明选择器；「界面上显示是哪一份存档绑着」
 *    若要做，那是另一次钩子约定，不在这份判据里（缺口写在交付说明）。
 * 🔴 拒绝发生在**保存**（`[data-save-card]`）而不是控件置灰：§4 要求拒绝时点名「存档 / 当前值 / 新约束」，
 *    只有保存那一步说得清。控件一旦置灰，这份判据会以「点不动」红给你看。
 */
import { expect, test } from '@playwright/test'
import { KEYS, MOCK_PRESET, boot, readStorage, route } from './support/app.js'
import { ID, refCard, refSave } from './support/ref-fixtures.js'

const row = (code) => `[data-state-item="${code}"]`
const source = '[data-ref-source]'
const filterField = '[data-ref-filter-field]'
const filterValue = '[data-ref-filter-value]'
const minInput = '[data-ref-min]'
const maxInput = '[data-ref-max]'
const fieldBox = (code) => `[data-ref-field="${code}"]`

/** 当前值的三种现成措辞：id / 投影文字 / 「当前 N 个」（判「有没有点名当前值」，不判句式） */
const CURRENT = /(id_\d+|当前\s*\d+\s*个)/

/** 2.5 这一局的当前值（id_1 = 短剑）—— 冻结那两条也收投影文字 */
const CURRENT_HAND = /(id_1|短剑|当前\s*1\s*个)/

/** 开存档编辑器（存档模式：改的是这份存档的 `cardSnapshot`） */
async function openSaveEditor(page, card, save) {
  await boot(page, {
    storage: { [KEYS.cards]: [card], [KEYS.saves]: [save], [KEYS.presets]: [MOCK_PRESET] },
    hash: route.editSave(save.id),
  })
  await expect(page.locator('[data-page="editor"]')).toBeVisible()
  await expect(page.locator('[data-state-tree]')).toBeVisible()
}

/** 开卡编辑器（卡模式：活卡编辑；盘上同时放着这份存档） */
async function openCardEditor(page, card, saves) {
  await boot(page, {
    storage: { [KEYS.cards]: [card], [KEYS.saves]: saves, [KEYS.presets]: [MOCK_PRESET] },
    hash: route.edit(card.id),
  })
  await expect(page.locator('[data-page="editor"]')).toBeVisible()
  await expect(page.locator('[data-state-tree]')).toBeVisible()
}

async function select(page, code) {
  await page.locator(row(code)).click()
  await expect(page.locator(`${row(code)}.selected, ${row(code)}[data-selected]`)).toHaveCount(1)
}

/** 点保存并等结果出现；返回错误清单条数（0 = 存下去了） */
async function savePage(page) {
  await page.locator('[data-save-card]').click()
  await expect(page.locator('[data-save-errors], [data-save-ok]')).toBeVisible({ timeout: 5_000 })
  return page.locator('[data-save-error]').count()
}

/** 保存被拦，且错误清单点名：存档 id / 引用元素 / 当前值 / 新约束（§4 末条） */
async function expectRejected(page, { saveId, code, current = CURRENT, next, why }) {
  expect(await savePage(page), `保存应当被拦（${why}）`).toBeGreaterThan(0)
  const text = await page.locator('[data-save-errors]').innerText()
  expect(text, `拒绝要点名存档 id：${saveId}`).toContain(saveId)
  expect(text, `拒绝要点名引用元素：${code}`).toContain(code)
  expect(text, '拒绝要点名当前值（id 或条数）').toMatch(current)
  if (typeof next === 'string') expect(text, `拒绝要点名新约束：${next}`).toContain(next)
  else expect(text, '拒绝要点名新约束').toMatch(next)
}

/** 盘上那一份存档 */
async function saveOnDisk(page, saveId) {
  return (await readStorage(page, KEYS.saves)).find((item) => item.id === saveId)
}

/** 盘上那一张卡 */
async function cardOnDisk(page, cardId) {
  return (await readStorage(page, KEYS.cards)).find((item) => item.id === cardId)
}

/** 某个 ref 元素的定义（从给定的 state 表里取） */
function refOf(state, code) {
  return state.find((element) => element.code === code)
}

test.describe('存档模式 · 冻结：refSource / refFields（§4 第一行）', () => {
  test('换 refSource：新源里同样有 id_1 也必须拒（语义变了），盘上不动', async ({ page }) => {
    const card = refCard()
    const save = refSave(card)
    await openSaveEditor(page, card, save)
    await select(page, '2.5')

    // 先证明这份定义 + 这一局当前值是干净的：拦下来才归因得到「换源」这一件事
    expect(await savePage(page), '没改动的定义不该被拦').toBe(0)
    await expect(page.locator(source)).toHaveValue('2.4')

    // 换到 1.2（词条表）：它的 id_1 是另一条记录 —— 值形状完全合法，只有冻结规则能挡住
    await page.locator(source).selectOption('1.2')
    await page.locator(fieldBox('1.2.1')).check()
    await expectRejected(page, {
      saveId: save.id,
      code: '2.5',
      current: CURRENT_HAND,
      next: '1.2',
      why: 'refSource 冻结',
    })
    expect(refOf((await saveOnDisk(page, save.id)).cardSnapshot.state, '2.5').refSource, '盘上不许动').toBe(
      '2.4',
    )
  })

  test('改 refFields：当前 id 仍在新投影里也必须拒', async ({ page }) => {
    const card = refCard()
    const save = refSave(card)
    await openSaveEditor(page, card, save)
    await select(page, '2.5')

    expect(await savePage(page), '没改动的定义不该被拦').toBe(0)
    // 投影从「物品」换成「数量」：id_1 仍是合法 id，判不出错的只有冻结规则
    await page.locator(fieldBox('2.4.1')).uncheck()
    await page.locator(fieldBox('2.4.2')).check()
    await expectRejected(page, {
      saveId: save.id,
      code: '2.5',
      current: CURRENT_HAND,
      next: '2.4.2',
      why: 'refFields 冻结',
    })
    expect(
      refOf((await saveOnDisk(page, save.id)).cardSnapshot.state, '2.5').refFields,
      '盘上不许动',
    ).toEqual(['2.4.1'])
  })
})

test.describe('存档模式 · 筛选：不满足才拒、移除永远允许（§4 第二 / 三行）', () => {
  test('改筛选值（当前引用不满足）：拦住并点名存档', async ({ page }) => {
    const card = refCard()
    const save = refSave(card) // 当前 2.5 = id_1（短剑，可手持 = 是）
    await openSaveEditor(page, card, save)
    await select(page, '2.5')

    expect(await savePage(page), '没改动的定义不该被拦').toBe(0)
    await page.locator(filterValue).selectOption('否')
    await expectRejected(page, { saveId: save.id, code: '2.5', next: '否', why: '筛选值改为否' })
  })

  test('改筛选字段（当前值不满足）：拦住并点名存档', async ({ page }) => {
    const card = refCard()
    const save = refSave(card) // id_1 的数量是 1，不是 0
    await openSaveEditor(page, card, save)
    await select(page, '2.5')

    expect(await savePage(page), '没改动的定义不该被拦').toBe(0)
    await page.locator(filterField).selectOption('2.4.2')
    await page.locator(filterValue).fill('0')
    await expectRejected(page, { saveId: save.id, code: '2.5', next: '2.4.2', why: '筛选字段改为数量' })
  })

  test('移除筛选：永远允许（放宽），存档快照里 refFilter 没了、活卡不动', async ({ page }) => {
    const card = refCard()
    const save = refSave(card)
    await openSaveEditor(page, card, save)
    await select(page, '2.5')

    await page.locator(filterField).selectOption('')
    expect(await savePage(page), '移除筛选是放宽，不许拦').toBe(0)
    await expect(page.locator('[data-save-ok]')).toBeVisible()
    const written = refOf((await saveOnDisk(page, save.id)).cardSnapshot.state, '2.5')
    expect('refFilter' in written, '存档快照里的筛选条件要真没了').toBe(false)
    expect(refOf((await cardOnDisk(page, card.id)).state, '2.5').refFilter, '存档编辑器不许动活卡').toEqual({
      field: '2.4.3',
      value: '是',
    })
  })

  test('改筛选（当前引用仍满足）：允许', async ({ page }) => {
    const card = refCard()
    const save = refSave(card) // id_1 的数量 = 1 ⇒ 新筛选 2.4.2 = 1 仍满足
    await openSaveEditor(page, card, save)
    await select(page, '2.5')

    await page.locator(filterField).selectOption('2.4.2')
    await page.locator(filterValue).fill('1')
    expect(await savePage(page), '当前值仍满足新筛选 ⇒ 允许').toBe(0)
    await expect(page.locator('[data-save-ok]')).toBeVisible()
    expect(refOf((await saveOnDisk(page, save.id)).cardSnapshot.state, '2.5').refFilter).toEqual({
      field: '2.4.2',
      value: 1,
    })
  })
})

test.describe('存档模式 · 上下限：放宽永远允许、收紧看当前值（§4 第四 / 五行）', () => {
  test('min 调小 / max 调大：永远允许（放宽）', async ({ page }) => {
    const card = refCard()
    const save = refSave(card) // 2.7 min 2 max 4，当前 [id_1, id_3] 两条
    await openSaveEditor(page, card, save)
    await select(page, '2.7')

    await expect(page.locator(minInput)).toHaveValue('2')
    await expect(page.locator(maxInput)).toHaveValue('4')
    await page.locator(minInput).fill('1')
    await page.locator(maxInput).fill('5')
    expect(await savePage(page), '放宽不许拦').toBe(0)
    await expect(page.locator('[data-save-ok]')).toBeVisible()
    expect(refOf((await saveOnDisk(page, save.id)).cardSnapshot.state, '2.7')).toMatchObject({
      min: 1,
      max: 5,
    })
  })

  test('min 调大且当前条数不够：拦住并点名存档', async ({ page }) => {
    const card = refCard()
    const save = refSave(card) // 2.7 当前两条 ⇒ min 3 不满足
    await openSaveEditor(page, card, save)
    await select(page, '2.7')

    expect(await savePage(page), '没改动的定义不该被拦').toBe(0)
    await page.locator(minInput).fill('3')
    await expectRejected(page, {
      saveId: save.id,
      code: '2.7',
      next: /(至少|min)[^\d]{0,12}3/,
      why: 'min 2 → 3',
    })
    expect(refOf((await saveOnDisk(page, save.id)).cardSnapshot.state, '2.7').min, '盘上不许动').toBe(2)
  })

  test('max 调小且当前条数超了：拦住并点名存档', async ({ page }) => {
    // 2.6 当前改成三条（都在这一局的 2.4 里：短剑 / 长弓 / 银币）⇒ max 3 调 2 时超了。
    // 只调一格（3 → 2）：仍是多引用，拦下来的理由只能是「当前值超了新上限」，
    // 不是 max=1 那种「多引用被改成单引用」的形状问题 —— 那会红得莫名其妙。
    const card = refCard()
    const base = refSave(card)
    const save = refSave(card, { tree: { ...base.tree, 2.6: [ID.sword, ID.bow, ID.coin] } })
    await openSaveEditor(page, card, save)
    await select(page, '2.6')

    expect(await savePage(page), '没改动的定义不该被拦').toBe(0)
    await page.locator(maxInput).fill('2')
    await expectRejected(page, {
      saveId: save.id,
      code: '2.6',
      next: /(最多|max)[^\d]{0,12}2/,
      why: 'max 3 → 2',
    })
    expect(refOf((await saveOnDisk(page, save.id)).cardSnapshot.state, '2.6').max, '盘上不许动').toBe(3)
  })
})

test.describe('活卡（卡模式）不受旧存档限制（§4 第二段）', () => {
  test('盘上有这张卡的存档，卡模式改 refSource / refFields 照存，旧存档快照不动', async ({ page }) => {
    const card = refCard()
    const save = refSave(card)
    await openCardEditor(page, card, [save])
    await select(page, '2.5')

    await page.locator(source).selectOption('1.2')
    await page.locator(fieldBox('1.2.1')).check()
    expect(await savePage(page), '活卡改动只影响新存档，不许拦').toBe(0)
    await expect(page.locator('[data-save-ok]')).toBeVisible()

    const written = refOf((await cardOnDisk(page, card.id)).state, '2.5')
    expect(written.refSource, '活卡要真的改了').toBe('1.2')
    expect(written.refFields).toEqual(['1.2.1'])
    // 旧存档看自己的 cardSnapshot：一个字节都不该跟着变
    expect(refOf((await saveOnDisk(page, save.id)).cardSnapshot.state, '2.5').refSource, '旧存档不动').toBe(
      '2.4',
    )
  })
})
