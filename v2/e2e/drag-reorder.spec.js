/**
 * 编辑器拖拽排序（左栏状态树 / 右栏公共提示词）—— 第 2 关的 e2e 判据。
 *
 * 票面：`.team/leader/2026-11-29/拖拽排序-契约.md`。这一层量的是**玩家用鼠标真的能拖出来的那几件事**
 * （纯函数那一半归 `v2/tests/`，不在这里重测）：
 *   · 左栏同父换序：DOM 顺序与 code 一起变（同层重编号 `1..n`、被拖子树的整段 code 跟着走）；
 *     `initial` / `reads` / `writable` / `refSource` / `refFields` / `refFilter.field` 全部跟到新 code；
 *     保存后刷新仍保持；
 *   · 左栏跨父 / 跨根拖拽被拒：一个字节都不写（DOM、`tg2.cards` 原始字节、保存后的卡都不变）；
 *   · 置顶：`0 时间` 不是拖源，别的根也不能插到它前面；
 *   · 选中跟随：被拖的行（根 / 嵌套）与被挤动但没被拖的行，换序后选中的都是**新 code**
 *     （`[data-selected="true"]` 恰好一行）；被拒的跨父拖拽一个字都不动选中；
 *   · 右栏整列换序、id 不变；`开场` 固定第一（不是拖源，别的块也不能插到它前面）；保存后刷新仍保持；
 *   · 存档编辑器 `#/edit-save/:id`（结构锁死）：左栏状态行**一个拖源都没有**、真拖一次 `cardSnapshot`
 *     逐字不变；右栏提示词同一页里**仍然可拖**，换序只进这一份 `cardSnapshot`（`tg2.cards` 一个字不动）。
 *
 * 判据钉的两条实现接口：
 *   1. **HTML5 DnD**：可拖的行带 `draggable="true"`（契约允许的另一支 pointer 不在本判据内）；
 *   2. **钩子**：可拖的行同时带 `[data-state-drag="<code>"]` / `[data-prompt-drag="<id>"]`，
 *      **置顶行不带**（`0` / `opening`）—— 「不可拖」有结构判据，不靠「拖了没反应」去反推；
 *      状态行另有 `[data-selected="true"|"false"]`（与右栏块同一套），选中跟随靠它读。
 *
 * 拖拽一律在页面里发**真的 HTML5 事件**（`dragstart` → `dragenter` / `dragover` → `drop` → `dragend`，
 * 五次共用一个 `DataTransfer`）：落点在目标行上半 = 插到它前面、下半 = 插到它后面（契约按中线判）。
 * 浏览器侧代码写成模板串 —— `v2/e2e/*.spec.js` 这一层没有 DOM 全局，写成函数会被 lint 的 `no-undef` 拦下。
 *
 * ⚠️ 「刷新仍保持」一律**先点 `[data-save-card]` 再刷新**：编辑器的口径是「改动只进内存草稿，
 *    保存才落盘」（CONTRACT §8）。先存后刷这条判据对「拖完即时落盘」的实现同样成立。
 *
 * ⚠️ 三个拒绝类用例都带**阳性对照**：同一页随后再做一次合法的拖拽，必须真的换序 ——
 *    否则「拖拽根本没实现」也会让「没变化」的断言全绿，那种绿是假绿。
 */
import { expect, test } from '@playwright/test'
import { boot, KEYS, makeSave, MOCK_PRESET, readRaw, readStorage, route } from './support/app.js'
import { DRAG_CARD_ID, dragCard } from './support/drag-card.js'
import { elementOf, rootInitialOf } from '../tests/support/state-fixtures.js'

const CARD_ID = DRAG_CARD_ID
const SAVE_ID = 's-drag'

/** 状态树的一行 / 右栏的一块 */
const row = (code) => `[data-state-item="${code}"]`
const block = (id) => `[data-prompt-block="${id}"]`

/** 同父换序（落点在上半，`1.1.3` 插到 `1.1.1` 前面）：wind 变 1.1.1，site 变 1.1.2（招牌跟到 1.1.2.1） */
const ROWS_BEFORE = [
  ['0', 'time'],
  ['1', 'world'],
  ['1.1', 'region'],
  ['1.1.1', 'wind'],
  ['1.1.2', 'site'],
  ['1.1.2.1', 'sign'],
  ['1.1.3', 'rumor'],
  ['1.2', 'weather'],
  ['1.3', 'air'],
  ['1.4', 'status'],
  ['1.4.1', 'label'],
  ['1.4.2', 'desc'],
  ['2', 'player'],
  ['2.1', 'name'],
  ['2.1.1', 'nick'],
  ['2.2', 'stamina'],
  ['2.6', 'statuses'],
  ['2.6.1', 'source'],
  ['2.6.2', 'severity'],
]

const INITIAL_BEFORE = {
  '1.1.0': 'A1',
  '1.1.1': 'WIND',
  '1.1.2.0': 'SITE_X',
  '1.1.2.1': 'SIGN',
  '1.1.3': 'RUMOR',
  1.2: 'RAIN',
  1.3: 'STILL',
  1.4: [{ id: 'id_1', '1.4.1': 'LABEL_ONE', '1.4.2': 'WARM' }],
}

/** 同父换序（落点在下半，`1.1.1` 插到 `1.1.3` 后面）：rumor 变 1.1.1，wind 变 1.1.2，site 变 1.1.3 */
const ROWS_AFTER = [
  ['0', 'time'],
  ['1', 'world'],
  ['1.1', 'region'],
  ['1.1.1', 'rumor'],
  ['1.1.2', 'wind'],
  ['1.1.3', 'site'],
  ['1.1.3.1', 'sign'],
  ['1.2', 'weather'],
  ['1.3', 'air'],
  ['1.4', 'status'],
  ['1.4.1', 'label'],
  ['1.4.2', 'desc'],
  ['2', 'player'],
  ['2.1', 'name'],
  ['2.1.1', 'nick'],
  ['2.2', 'stamina'],
  ['2.6', 'statuses'],
  ['2.6.1', 'source'],
  ['2.6.2', 'severity'],
]

const INITIAL_AFTER = {
  '1.1.0': 'A1',
  '1.1.1': 'RUMOR',
  '1.1.2': 'WIND',
  '1.1.3.0': 'SITE_X',
  '1.1.3.1': 'SIGN',
  1.2: 'RAIN',
  1.3: 'STILL',
  1.4: [{ id: 'id_1', '1.4.1': 'LABEL_ONE', '1.4.2': 'WARM' }],
}

/** 根换序（`2 玩家` 拖到 `1 世界` 前面）：玩家变根 1、世界变根 2，两边子树整段改名 */
const ROWS_ROOT = [
  ['0', 'time'],
  ['1', 'player'],
  ['1.1', 'name'],
  ['1.1.1', 'nick'],
  ['1.2', 'stamina'],
  ['1.6', 'statuses'],
  ['1.6.1', 'source'],
  ['1.6.2', 'severity'],
  ['2', 'world'],
  ['2.1', 'region'],
  ['2.1.1', 'site'],
  ['2.1.1.1', 'sign'],
  ['2.1.2', 'rumor'],
  ['2.1.3', 'wind'],
  ['2.2', 'weather'],
  ['2.3', 'air'],
  ['2.4', 'status'],
  ['2.4.1', 'label'],
  ['2.4.2', 'desc'],
]

/** 根 1（原来的玩家）：数组 `2.6` 跟着根走成 `1.6`，item 里的字段键也一起改 */
const INITIAL_ROOT_PLAYER = {
  '1.1.0': 'HERO',
  '1.1.1': 'NICK',
  1.2: 80,
  1.6: [{ id: 'id_1', '1.6.1': 'id_1', '1.6.2': 'LIGHT' }],
}

/** 根 2（原来的世界）：数组 `1.4` 成 `2.4`，值原样跟着走 */
const INITIAL_ROOT_WORLD = {
  '2.1.0': 'A1',
  '2.1.1.0': 'SITE_X',
  '2.1.1.1': 'SIGN',
  '2.1.2': 'RUMOR',
  '2.1.3': 'WIND',
  2.2: 'RAIN',
  2.3: 'STILL',
  2.4: [{ id: 'id_1', '2.4.1': 'LABEL_ONE', '2.4.2': 'WARM' }],
}

/** 开卡编辑器（种夹具卡 + mock 预设，直接进 `#/edit/:cardId`）；返回种下去的那张卡 */
async function openEditor(page) {
  const card = dragCard()
  await boot(page, {
    storage: { [KEYS.cards]: [card], [KEYS.presets]: [MOCK_PRESET] },
    hash: route.edit(CARD_ID),
  })
  await expect(page.locator('[data-page="editor"]')).toBeVisible()
  await expect(page.locator('[data-state-tree]')).toBeVisible()
  return card
}

/**
 * 开存档编辑器（`#/edit-save/:saveId`）：卡与它的快照各一份种下去。
 * 存档的 `tree` 由 `makeSave` 按根 `initial` 摊平（与「新建存档」同一个口径），`cardSnapshot` 是卡的深拷贝。
 */
async function openSaveEditor(page) {
  const card = dragCard()
  const save = makeSave(card, { id: SAVE_ID, name: 'drag save' })
  await boot(page, {
    storage: { [KEYS.cards]: [card], [KEYS.saves]: [save], [KEYS.presets]: [MOCK_PRESET] },
    hash: route.editSave(SAVE_ID),
  })
  await expect(page.locator('[data-page="editor"]')).toBeVisible()
  await expect(page.locator('[data-state-tree]')).toBeVisible()
  return { card, save }
}

/** 当前带 `data-selected="true"` 的行 code（按 DOM 顺序；没有就空数组） */
async function selectedCodes(page) {
  return page
    .locator('[data-state-item][data-selected="true"]')
    .evaluateAll((rows) => rows.map((row) => row.getAttribute('data-state-item')))
}

/** 选中的必须**恰好**是这一行（0 行 / 多行都算错） */
async function expectSelected(page, code) {
  await expect.poll(() => selectedCodes(page), { message: `选中的行应该恰好是 ${code}` }).toEqual([code])
}

/**
 * 在页面里发一轮 HTML5 拖拽事件。`place = 'before'` 落在目标行 25% 高度处（中线以上），
 * `'after'` 落在 75% 处（中线以下）—— 契约按落点中线判前后，这两个位置分别落在中线两侧。
 * 返回前等两帧：让 Vue 把重排后的 DOM 画出来，后面的读数是新的。
 */
async function dragRow(page, from, to, place) {
  const ratio = place === 'before' ? 0.25 : 0.75
  const result = await page.evaluate(`(() => {
    const source = document.querySelector(${JSON.stringify(from)})
    const target = document.querySelector(${JSON.stringify(to)})
    if (source === null || target === null) return 'missing'
    const rect = target.getBoundingClientRect()
    const clientX = rect.left + rect.width / 2
    const clientY = rect.top + rect.height * ${ratio}
    const dataTransfer = new DataTransfer()
    const fire = (element, type) =>
      element.dispatchEvent(
        new DragEvent(type, {
          bubbles: true,
          cancelable: true,
          composed: true,
          dataTransfer,
          clientX,
          clientY,
        }),
      )
    fire(source, 'dragstart')
    fire(target, 'dragenter')
    fire(target, 'dragover')
    fire(target, 'drop')
    fire(source, 'dragend')
    return new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve('ok'))))
  })()`)
  expect(result, `拖拽源 / 目标必须存在：${from} -> ${to}`).toBe('ok')
}

/** 左栏当前行清单：`[code, name]` 按 DOM 顺序（名字是夹具里的 ASCII 记号） */
async function treeRows(page) {
  return page
    .locator('[data-state-item]')
    .evaluateAll((rows) =>
      rows.map((item) => [
        item.getAttribute('data-state-item'),
        item.querySelector('[data-state-name]').textContent.trim(),
      ]),
    )
}

/** 右栏当前块 id 清单（按 DOM 顺序；提示词 id 换序后不变） */
async function promptIds(page) {
  return page
    .locator('[data-prompt-block]')
    .evaluateAll((blocks) => blocks.map((item) => item.getAttribute('data-prompt-block')))
}

/** 等左栏行清单变成期望值（Vue 重排在微任务里，`expect.poll` 自动重试） */
async function expectRows(page, expected, message) {
  await expect.poll(() => treeRows(page), { message }).toEqual(expected)
}

/** 等右栏块顺序变成期望值 */
async function expectPromptIds(page, expected, message) {
  await expect.poll(() => promptIds(page), { message }).toEqual(expected)
}

/** 点保存并断言没有被拦下来（成功提示出现、错误清单为空） */
async function saveCard(page) {
  await page.locator('[data-save-card]').click()
  await expect(page.locator('[data-save-ok]')).toBeVisible({ timeout: 5_000 })
  await expect(page.locator('[data-save-error]')).toHaveCount(0)
}

/** 刷新编辑器（不重新种数据：`boot` 只在首次导航写 localStorage） */
async function reloadEditor(page) {
  await page.reload()
  await expect(page.locator('[data-page="editor"]')).toBeVisible()
  await expect(page.locator('[data-state-tree]')).toBeVisible()
}

/** 盘上的这一张卡（保存后读；= 草稿写下去的那一份） */
async function cardOf(page) {
  const [card] = await readStorage(page, KEYS.cards)
  return card
}

/** 某个节点（链上的 `check`） */
function nodeOf(card, id) {
  return card.chain.find((item) => item.id === id)
}

/** 一张卡的状态 code 清单（= DOM 顺序，判据用它声明「顺序与编号一起变」） */
const codesOf = (rows) => rows.map(([code]) => code)

test.describe('左栏状态树 · 同父拖拽换序', () => {
  test('夹具卡能打开；可拖的行带钩子 + draggable，`0 时间` 置顶不是拖源', async ({ page }) => {
    await openEditor(page)
    await expect(page.locator('[data-error]'), '夹具卡必须是合法卡').toHaveCount(0)

    // 置顶：`0` 既不带拖源钩子、也不是 draggable —— 「不可拖」是结构判据，不靠拖了没反应去反推
    await expect(page.locator(`${row('0')}[data-state-drag]`), '0 时间 不可拖').toHaveCount(0)
    await expect(page.locator(`${row('0')}[draggable="true"]`), '0 时间 不可拖').toHaveCount(0)

    for (const code of ['1', '1.1', '1.1.1', '1.1.2', '1.1.3', '2', '2.1.1']) {
      await expect(
        page.locator(`${row(code)}[data-state-drag="${code}"][draggable="true"]`),
        `${code} 应该是拖源`,
      ).toHaveCount(1)
    }

    await expectRows(
      page,
      dragCard().state.map((item) => [item.code, item.name]),
      '初始行清单',
    )
  })

  test('落点在上半：插到兄弟前面，同层重编号、子树跟着走，reads / writable 跟到新 code，刷新保持', async ({
    page,
  }) => {
    await openEditor(page)
    await dragRow(page, row('1.1.3'), row('1.1.1'), 'before')
    await expectRows(page, ROWS_BEFORE, 'wind 应该插到 site 前面，三个兄弟重编号 1..3')

    await saveCard(page)
    const saved = await cardOf(page)
    expect(codesOf(ROWS_BEFORE), '保存后的 state[] 顺序与 code 必须是屏幕上那一份').toEqual(
      saved.state.map((item) => item.code),
    )
    expect(rootInitialOf(saved, '1'), '初始值表按新 code 搬（含 .0 自身值那一格）').toEqual(INITIAL_BEFORE)
    expect(nodeOf(saved, 'check'), 'reads / writable 跟到新 code').toMatchObject({
      reads: ['1.1.2', '1.1.2.1', '1.4.1'],
      writable: ['1.1.3', '1.4'],
    })

    await reloadEditor(page)
    await expectRows(page, ROWS_BEFORE, '刷新后顺序与 code 仍保持')
  })

  test('落点在下半：插到兄弟后面，同层重编号、子树跟着走，reads / writable 跟到新 code，刷新保持', async ({
    page,
  }) => {
    await openEditor(page)
    await dragRow(page, row('1.1.1'), row('1.1.3'), 'after')
    await expectRows(page, ROWS_AFTER, 'site 应该插到 wind 后面，三个兄弟重编号 1..3')

    await saveCard(page)
    const saved = await cardOf(page)
    expect(codesOf(ROWS_AFTER), '保存后的 state[] 顺序与 code 必须是屏幕上那一份').toEqual(
      saved.state.map((item) => item.code),
    )
    expect(rootInitialOf(saved, '1'), '初始值表按新 code 搬（含 .0 自身值那一格）').toEqual(INITIAL_AFTER)
    expect(nodeOf(saved, 'check'), 'reads / writable 跟到新 code').toMatchObject({
      reads: ['1.1.3', '1.1.3.1', '1.4.1'],
      writable: ['1.1.1', '1.4'],
    })

    await reloadEditor(page)
    await expectRows(page, ROWS_AFTER, '刷新后顺序与 code 仍保持')
  })

  test('根换序：顶层重编号，refSource / refFields / refFilter.field 与两边的 initial 一起改，刷新保持', async ({
    page,
  }) => {
    await openEditor(page)
    await dragRow(page, row('2'), row('1'), 'before')
    await expectRows(page, ROWS_ROOT, '玩家应该排到世界前面并成为根 1')

    await saveCard(page)
    const saved = await cardOf(page)
    expect(codesOf(ROWS_ROOT), '保存后的 state[] 顺序与 code 必须是屏幕上那一份').toEqual(
      saved.state.map((item) => item.code),
    )
    expect(rootInitialOf(saved, '1'), '玩家那棵树的初始值表整段改名').toEqual(INITIAL_ROOT_PLAYER)
    expect(rootInitialOf(saved, '2'), '世界那棵树的初始值表整段改名').toEqual(INITIAL_ROOT_WORLD)
    expect(
      elementOf(saved, '1.6.1'),
      '引用元素自己也跟着重编号，源 / 投影 / 筛选字段改到新 code',
    ).toMatchObject({
      type: 'ref',
      refSource: '2.4',
      refFields: ['2.4.1', '2.4.2'],
      refFilter: { field: '2.4.2', value: 'WARM' },
    })
    expect(nodeOf(saved, 'check'), 'reads / writable 里的数组容器与字段引用跟到新 code').toMatchObject({
      reads: ['2.1.1', '2.1.1.1', '2.4.1'],
      writable: ['2.1.2', '2.4'],
    })

    await reloadEditor(page)
    await expectRows(page, ROWS_ROOT, '刷新后根顺序仍保持')
  })
})

test.describe('左栏状态树 · 被拒的拖拽不许写', () => {
  test('跨父（1.1.1 → 1.2）：零写入；随后同父换序照常生效（阳性对照）', async ({ page }) => {
    const card = await openEditor(page)
    const rows = await treeRows(page)
    const raw = await readRaw(page, KEYS.cards)

    await dragRow(page, row('1.1.1'), row('1.2'), 'before')
    await expectRows(page, rows, '跨父拖拽不能换序 / 改 code')
    expect(await readRaw(page, KEYS.cards), '跨父拖拽不能写盘').toBe(raw)

    // 拒绝也不能在草稿里留半截：保存下去的还是原来那张卡
    await saveCard(page)
    expect(await readStorage(page, KEYS.cards), '草稿里不能留半截换序').toEqual([card])

    // 阳性对照：同一页换一次合法的同父顺序 —— 证明拖拽机制本身是活的
    await dragRow(page, row('1.1.3'), row('1.1.1'), 'before')
    await expectRows(page, ROWS_BEFORE, '阳性对照：同父换序必须真的生效')
  })

  test('跨根（1.1.1 → 2.1.1）：零写入；随后根换序照常生效（阳性对照）', async ({ page }) => {
    const card = await openEditor(page)
    const rows = await treeRows(page)
    const raw = await readRaw(page, KEYS.cards)

    await dragRow(page, row('1.1.1'), row('2.1.1'), 'before')
    await expectRows(page, rows, '跨根拖拽不能换序 / 改 code')
    expect(await readRaw(page, KEYS.cards), '跨根拖拽不能写盘').toBe(raw)

    await saveCard(page)
    expect(await readStorage(page, KEYS.cards), '草稿里不能留半截换序').toEqual([card])

    await dragRow(page, row('2'), row('1'), 'before')
    await expectRows(page, ROWS_ROOT, '阳性对照：根换序必须真的生效')
  })

  test('置顶：别的根插不到 `0 时间` 前面；随后合法根换序照常生效（阳性对照）', async ({ page }) => {
    const card = await openEditor(page)
    const rows = await treeRows(page)
    const raw = await readRaw(page, KEYS.cards)

    await dragRow(page, row('1'), row('0'), 'before')
    await expectRows(page, rows, '0 时间 必须一直是第一位')
    expect(await readRaw(page, KEYS.cards), '被拒的拖拽不能写盘').toBe(raw)

    // 反向也不行：置顶行自己不是拖源
    await dragRow(page, row('0'), row('1'), 'after')
    await expectRows(page, rows, '0 时间 不能当拖源')
    expect(await readRaw(page, KEYS.cards), '0 时间 当不了拖源，也就不能写盘').toBe(raw)

    await saveCard(page)
    expect(await readStorage(page, KEYS.cards), '草稿里不能留半截换序').toEqual([card])

    await dragRow(page, row('2'), row('1'), 'before')
    await expectRows(page, ROWS_ROOT, '阳性对照：根换序必须真的生效')
  })
})

test.describe('右栏公共提示词 · 拖拽换序', () => {
  test('`开场` 固定第一、不是拖源；其余块带钩子 + draggable', async ({ page }) => {
    await openEditor(page)
    await expectPromptIds(page, ['opening', 'pr1', 'pr2'], '开场必须排第一')

    await expect(page.locator(`${block('opening')}[data-prompt-drag]`), '开场不可拖').toHaveCount(0)
    await expect(page.locator(`${block('opening')}[draggable="true"]`), '开场不可拖').toHaveCount(0)

    for (const id of ['pr1', 'pr2']) {
      await expect(
        page.locator(`${block(id)}[data-prompt-drag="${id}"][draggable="true"]`),
        `${id} 应该是拖源`,
      ).toHaveCount(1)
    }
  })

  test('换序：pr2 拖到 pr1 前面，id 不变、开场仍在第一；保存后刷新保持', async ({ page }) => {
    await openEditor(page)
    await dragRow(page, block('pr2'), block('pr1'), 'before')
    await expectPromptIds(page, ['opening', 'pr2', 'pr1'], 'pr2 应该排到 pr1 前面，开场不动')

    await saveCard(page)
    const saved = await cardOf(page)
    expect(
      saved.prompts.map((item) => item.id),
      '提示词 id 换序后不变',
    ).toEqual(['opening', 'pr2', 'pr1'])

    await reloadEditor(page)
    await expectPromptIds(page, ['opening', 'pr2', 'pr1'], '刷新后顺序仍保持')
  })

  test('别的块插不到 `开场` 前面：零写入；随后合法换序照常生效（阳性对照）', async ({ page }) => {
    const card = await openEditor(page)
    const order = await promptIds(page)
    const raw = await readRaw(page, KEYS.cards)

    await dragRow(page, block('pr1'), block('opening'), 'before')
    await expectPromptIds(page, order, '开场必须一直是第一块')
    expect(await readRaw(page, KEYS.cards), '被拒的拖拽不能写盘').toBe(raw)

    // 反向也不行：开场自己不是拖源
    await dragRow(page, block('opening'), block('pr1'), 'after')
    await expectPromptIds(page, order, '开场不能当拖源')
    expect(await readRaw(page, KEYS.cards), '开场当不了拖源，也就不能写盘').toBe(raw)

    await saveCard(page)
    expect(await readStorage(page, KEYS.cards), '草稿里不能留半截换序').toEqual([card])

    await dragRow(page, block('pr2'), block('pr1'), 'before')
    await expectPromptIds(page, ['opening', 'pr2', 'pr1'], '阳性对照：换序必须真的生效')
  })
})

test.describe('存档编辑器 · 状态树锁死、提示词仍可拖', () => {
  test('状态行不是拖源：0 个 `[data-state-drag]`，真拖一次 cardSnapshot 逐字不变', async ({ page }) => {
    const { card } = await openSaveEditor(page)
    const rawSaves = await readRaw(page, KEYS.saves)
    const rawCards = await readRaw(page, KEYS.cards)
    const rows = await treeRows(page)

    // 结构锁死的旁证：选中一行之后，新元素 / 加子元素 / 删除都不渲染
    await page.locator(row('1.1.1')).click()
    await expect(page.locator('[data-add-state]'), '存档编辑器不能新增元素').toHaveCount(0)
    await expect(page.locator('[data-add-child]'), '存档编辑器不能加子元素').toHaveCount(0)
    await expect(page.locator('[data-delete-state]'), '存档编辑器不能删元素').toHaveCount(0)

    // 状态行一个拖源都没有：结构判据
    await expect(page.locator('[data-state-item][data-state-drag]'), '状态行不是拖源').toHaveCount(0)
    await expect(page.locator('[data-state-item][draggable="true"]'), '状态行不能 draggable').toHaveCount(0)

    // 真拖一次（卡编辑器里合法的同父落点）：DOM 不动、两个键的原始字节都不动
    await dragRow(page, row('1.1.3'), row('1.1.1'), 'before')
    await expectRows(page, rows, '存档编辑器里状态行不能换序')
    expect(await readRaw(page, KEYS.saves), 'cardSnapshot 所在那一键一个字节都不能动').toBe(rawSaves)
    expect(await readRaw(page, KEYS.cards), '存档编辑器不碰 tg2.cards').toBe(rawCards)

    // 被拒的拖拽也不能在草稿里留半截：存下去的快照还是原来那一份
    await saveCard(page)
    const [saved] = await readStorage(page, KEYS.saves)
    expect(saved.cardSnapshot, '草稿里不能留半截换序').toEqual(card)
    expect(await readRaw(page, KEYS.cards), '存档编辑器不写 tg2.cards').toBe(rawCards)

    // 阳性对照：同一页的拖拽管线是活的（右栏提示词可拖）—— 状态行的「没动」不是「JS 没跑」
    await dragRow(page, block('pr2'), block('pr1'), 'before')
    await expectPromptIds(page, ['opening', 'pr2', 'pr1'], '阳性对照：同一页的提示词拖拽必须生效')
  })

  test('提示词块仍可拖：换序只进这一份 cardSnapshot，刷新保持', async ({ page }) => {
    await openSaveEditor(page)
    const rawCards = await readRaw(page, KEYS.cards)

    await expect(page.locator(`${block('opening')}[data-prompt-drag]`), '开场不可拖').toHaveCount(0)
    for (const id of ['pr1', 'pr2']) {
      await expect(
        page.locator(`${block(id)}[data-prompt-drag="${id}"][draggable="true"]`),
        `${id} 在存档编辑器里仍然可拖`,
      ).toHaveCount(1)
    }

    await expectPromptIds(page, ['opening', 'pr1', 'pr2'], '开场必须排第一')
    await dragRow(page, block('pr2'), block('pr1'), 'before')
    await expectPromptIds(page, ['opening', 'pr2', 'pr1'], 'pr2 应该排到 pr1 前面')

    await saveCard(page)
    const [saved] = await readStorage(page, KEYS.saves)
    expect(
      saved.cardSnapshot.prompts.map((item) => item.id),
      '换序写进这一份快照',
    ).toEqual(['opening', 'pr2', 'pr1'])
    expect(
      saved.cardSnapshot.state.map((item) => item.code),
      '提示词换序不该动状态树',
    ).toEqual(dragCard().state.map((item) => item.code))
    expect(await readRaw(page, KEYS.cards), '存档编辑器不写 tg2.cards').toBe(rawCards)

    await reloadEditor(page)
    await expectPromptIds(page, ['opening', 'pr2', 'pr1'], '刷新后顺序仍保持')
  })
})

test.describe('选中跟随（`data-selected`）', () => {
  test('嵌套行：被拖的那一行选中跟着走到新 code', async ({ page }) => {
    await openEditor(page)
    await page.locator(row('1.1.1')).click()
    await expectSelected(page, '1.1.1')

    await dragRow(page, row('1.1.1'), row('1.1.3'), 'after')
    await expectRows(page, ROWS_AFTER, 'site 应该插到 wind 后面')
    await expectSelected(page, '1.1.3')
  })

  test('根行：被拖的那一行选中跟着走到新 code', async ({ page }) => {
    await openEditor(page)
    await page.locator(row('2')).click()
    await expectSelected(page, '2')

    await dragRow(page, row('2'), row('1'), 'before')
    await expectRows(page, ROWS_ROOT, '玩家应该排到世界前面并成为根 1')
    await expectSelected(page, '1')
  })

  test('被挤动、没被拖的那一行也跟：选中跟着重编号', async ({ page }) => {
    await openEditor(page)
    await page.locator(row('1.1.2')).click()
    await expectSelected(page, '1.1.2')

    await dragRow(page, row('1.1.3'), row('1.1.1'), 'before')
    await expectRows(page, ROWS_BEFORE, 'wind 应该插到 site 前面')
    await expectSelected(page, '1.1.3')
  })

  test('跨父拖拽被拒：选中一个字不动', async ({ page }) => {
    await openEditor(page)
    await page.locator(row('1.1.1')).click()
    await expectSelected(page, '1.1.1')
    const rows = await treeRows(page)

    await dragRow(page, row('1.1.1'), row('1.2'), 'before')
    await expectRows(page, rows, '跨父拖拽不能换序')
    await expectSelected(page, '1.1.1')
  })
})
