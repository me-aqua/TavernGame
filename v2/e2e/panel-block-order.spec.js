/**
 * 显示面板 · 块行拖拽换序 · e2e —— 第 2 关判据。
 *
 * 契约：`.team/test/2026-12-04/panel-block-order.md` §6（UI / 两层持久化 / 游戏页）。
 *
 * 两层顺序（2026-12-04 决定）：
 *   · 卡上的 `DisplayPanel.blockOrder` = **作者默认顺序**（编辑器预览拖拽写它；游戏页没有存档覆盖时用它）；
 *   · 存档上的 `Save.panelOrder[面板 id]` = **玩家这一局**拖出来的顺序（游戏页拖拽立即写它）；
 *   · 生效顺序 = `save.panelOrder?.[面板 id] ?? panel.blockOrder`，两样都没有 ⇒ 自然顺序。
 *
 * 钩子（实现照此挂；判据只按 `data-*` 找元素）：
 *   · `[data-panel-row="<块键>"]` —— 块行（record / group；编辑器预览与游戏页都有）；
 *   · `[data-panel-row-parent="<父块键 | 空串>"]` —— 同级归属（跨父级不许换序）；
 *   · `[data-panel-block="<面板 id>"]` —— **只表示面板本身**（游戏页最外层框；块行不用这个名字）；
 *   · `[data-panel-record]` —— 扁平容器的一条记录（不是块行，没有 `data-panel-row`、不可拖）。
 *
 * 块键（与单测同一份口径）：`<code>:<URI 编码的身份>`，多层用 `/`；字典身份 = 键值。
 *
 * 五条语义：
 *   1. 拖块行 = 只改显示顺序：预览 / 游戏页立刻变；保存后写进对应那一层；状态与快照一个字不动；
 *   2. `blockOrder` / `panelOrder` 是**每个兄弟列表各自**的顺序键列表（不是 DFS）；块行只在自己的槽位里换；
 *   3. 同一 `data-panel-row-parent` 才能落：跨父级 drop 被拒（顺序与顺序表都不变）；
 *   4. 扁平容器的记录不是块行：没有 `data-panel-row`、不可拖、顺序表管不到；
 *   5. 两份存档各存各的 `panelOrder`，互不串。
 *
 * 浏览器侧代码一律写成模板串（这一层没有 DOM 全局，函数式写法会被 lint 的 no-undef 拦下）。
 */
import { expect, test } from '@playwright/test'
import {
  APP_PATH,
  boot,
  createSave,
  KEYS,
  makeSave,
  MOCK_PRESET,
  nodeModelsFor,
  readStorage,
  route,
  saveCard,
  withPreInjection,
} from './support/app.js'
import { dragRow } from './support/drag-gestures.js'
import { panel, panelCard } from '../tests/support/panels-fixtures.js'

const CARD_ID = 'c-block-order'
const FORM = '[data-panel-form]'
const PREVIEW = '[data-panel-preview]'
const PANEL_ROW = '[data-panel-id="panel-1"]'
const PLAY_PANEL = '[data-panel-block="panel-1"]'

/** 块键：`<code>:<URI 编码的身份>`；多层用 `/` 连（与产品同口径，判据独立算） */
const blockKey = (code, identity) => `${code}:${encodeURIComponent(identity)}`
const nestedKey = (...segments) => segments.join('/')

const TOWN = blockKey('1.1', '晨风镇')
const SUBURB = blockKey('1.1', '镇郊')
const SALUN = nestedKey(TOWN, blockKey('1.1.1', '萨伦铁匠铺'))
const ZUIMAO = nestedKey(TOWN, blockKey('1.1.1', '醉猫旅店'))
const WULIN = nestedKey(SUBURB, blockKey('1.1.1', '雾林'))

/** 预览 / 游戏页里某一块行的选择器 */
const row = (key) => `${PREVIEW} [data-panel-row="${key}"]`
const gameRow = (key) => `${PLAY_PANEL} [data-panel-row="${key}"]`

/** 一张测试卡：左表一块面板（`items` / `blockOrder` 由用例给） */
function e2eCard({ items = ['1.1'], blockOrder } = {}) {
  // 按**现在**的卡形状种（含前置注入）：本文件几条判据量「存档写回时卡快照一个字不动」，
  // 缺预置块的老卡会在读入时被补一块，看起来就像存档把卡快照改了
  return withPreInjection(
    panelCard({
      id: CARD_ID,
      name: '块序卡',
      panels: {
        left: [
          panel('panel-1', {
            name: '世界',
            items,
            ...(blockOrder === undefined ? {} : { blockOrder }),
          }),
        ],
        right: [],
      },
    }),
  )
}

/** 进编辑器、选中面板；返回种进去的那份存档（判「存档没被动过」用） */
async function openPanel(page, card) {
  const save = makeSave(card)
  await boot(page, {
    storage: {
      [KEYS.cards]: [card],
      [KEYS.saves]: [save],
      [KEYS.presets]: [MOCK_PRESET],
      // `tg2.nodeModels` 的形状是 `{ [cardId]: { [nodeId]: presetId } }`（game 页读这一层）
      [KEYS.nodeModels]: { [CARD_ID]: nodeModelsFor(card) },
    },
    hash: route.edit(CARD_ID),
  })
  await expect(page.locator('[data-page="editor"]')).toBeVisible()
  await page.locator(PANEL_ROW).click()
  await expect(page.locator(FORM)).toBeVisible()
  return save
}

/** 进游戏页（种好的存档直接打开；用于游戏页拖拽 / 多存档判据） */
async function openPlay(page, card, saves, saveId) {
  await boot(page, {
    storage: {
      [KEYS.cards]: [card],
      [KEYS.saves]: saves,
      [KEYS.presets]: [MOCK_PRESET],
      [KEYS.nodeModels]: { [CARD_ID]: nodeModelsFor(card) },
    },
  })
  await page.goto(`${APP_PATH}${route.play(CARD_ID, saveId)}`)
  await expect(page.locator('[data-page="play"]')).toBeVisible()
  await expect(page.locator(PLAY_PANEL)).toBeVisible()
}

/** 预览里所有块行的块键（DOM 顺序 = 深度优先） */
async function previewOrder(page) {
  return page
    .locator(`${PREVIEW} [data-panel-row]`)
    .evaluateAll((rows) => rows.map((item) => item.getAttribute('data-panel-row')))
}

/** 游戏页里所有块行的块键（DOM 顺序 = 深度优先） */
async function gameOrder(page) {
  return page
    .locator(`${PLAY_PANEL} [data-panel-body] [data-panel-row]`)
    .evaluateAll((rows) => rows.map((item) => item.getAttribute('data-panel-row')))
}

/** 一个容器里的块行：`key` = 这一行的键值，`children` = 直接子块行的键值（判「哪一层动了」） */
async function treeRows(page, root) {
  return page.locator(root).evaluateAll((nodes) =>
    nodes.map((node) => {
      const own = node.querySelector(':scope > .record-key .key-value, :scope > .group-key .key-value')
      const kids = [
        ...node.querySelectorAll(
          ':scope > .record-children > .panel-node, :scope > .group-body > .panel-node',
        ),
      ]
        .map((kid) => {
          const key = kid.querySelector(':scope > .record-key .key-value, :scope > .group-key .key-value')
          return key === null ? null : key.textContent.trim()
        })
        .filter((value) => value !== null)
      return { key: own === null ? '' : own.textContent.trim(), children: kids }
    }),
  )
}

const previewRows = (page) => treeRows(page, `${PREVIEW} [data-panel-body] > .panel-node`)
const gameRows = (page) => treeRows(page, `${PLAY_PANEL} [data-panel-body] > .panel-node`)

/** 盘上这张卡（读不到就抛，失败信息点名） */
async function storedCard(page) {
  const cards = await readStorage(page, KEYS.cards)
  const card = cards.find((item) => item.id === CARD_ID)
  expect(card, `盘上必须有 ${CARD_ID}`).toBeTruthy()
  return card
}

/** 盘上这一份存档 */
async function storedSave(page, saveId) {
  const saves = await readStorage(page, KEYS.saves)
  const save = saves.find((item) => item.id === saveId)
  expect(save, `盘上必须有存档 ${saveId}`).toBeTruthy()
  return save
}

/** 保存后进游戏页：新建一份存档（快照取保存后的卡），返回存档 id */
async function openGame(page) {
  const saveId = await createSave(page, CARD_ID)
  await page.goto(`${APP_PATH}${route.play(CARD_ID, saveId)}`)
  await expect(page.locator('[data-page="play"]')).toBeVisible()
  await expect(page.locator(PLAY_PANEL)).toBeVisible()
  return saveId
}

test.describe('编辑器预览：写卡上的 blockOrder（契约 §6.1 / §6.2）', () => {
  test('拖动第二块到第一块前面：预览换序、保存写 blockOrder、刷新仍在；游戏页无存档覆盖时照它排；state / 存档不动', async ({
    page,
  }) => {
    const card = e2eCard()
    const save = await openPanel(page, card)

    expect(await previewOrder(page), '自然顺序：两个区域 + 各自地点（深度优先）').toEqual([
      TOWN,
      SALUN,
      ZUIMAO,
      SUBURB,
      WULIN,
    ])
    await expect(page.locator(row(TOWN)), '块行带 draggable').toHaveAttribute('draggable', 'true')
    await expect(page.locator(row(TOWN)), '顶层 parentKey 是空串').toHaveAttribute(
      'data-panel-row-parent',
      '',
    )
    await expect(page.locator(row(SALUN)), '嵌套 parentKey 指向父块').toHaveAttribute(
      'data-panel-row-parent',
      TOWN,
    )

    await dragRow(page, row(SUBURB), row(TOWN), 'before')

    expect(await previewOrder(page), '预览立刻换序：镇郊连同它的地点排到前面').toEqual([
      SUBURB,
      WULIN,
      TOWN,
      SALUN,
      ZUIMAO,
    ])
    expect(await previewRows(page), '顶层是镇郊在前；地点各归各的区域').toEqual([
      { key: '镇郊', children: ['雾林'] },
      { key: '晨风镇', children: ['萨伦铁匠铺', '醉猫旅店'] },
    ])

    await saveCard(page)
    const stored = await storedCard(page)
    expect(stored.panels.left[0].blockOrder, 'blockOrder 写进卡：只挪被拖的键，孩子的键原地不动').toEqual([
      SUBURB,
      TOWN,
      SALUN,
      ZUIMAO,
      WULIN,
    ])
    expect(stored.state, '状态树一个字不动').toEqual(card.state)
    expect(await readStorage(page, KEYS.saves), '存档一个字不动（编辑器只写卡）').toEqual([save])

    await page.reload()
    await page.locator(PANEL_ROW).click()
    await expect(page.locator(FORM)).toBeVisible()
    expect(await previewOrder(page), '刷新后从卡上的 blockOrder 读回同一顺序').toEqual([
      SUBURB,
      WULIN,
      TOWN,
      SALUN,
      ZUIMAO,
    ])

    const saveId = await openGame(page)
    expect(await gameOrder(page), '游戏页按保存后的卡块渲染同一顺序').toEqual([
      SUBURB,
      WULIN,
      TOWN,
      SALUN,
      ZUIMAO,
    ])
    expect(
      (await storedSave(page, saveId)).panelOrder,
      '新存档没有玩家覆盖 ⇒ 不写 panelOrder',
    ).toBeUndefined()
  })

  test('嵌套块行独立换序：只动这一层，顶层不动；保存后游戏页也一致', async ({ page }) => {
    const card = e2eCard()
    await openPanel(page, card)

    await dragRow(page, row(ZUIMAO), row(SALUN), 'before')

    expect(await previewOrder(page), '顶层保持自然顺序，只把醉猫旅店挪到萨伦铁匠铺前').toEqual([
      TOWN,
      ZUIMAO,
      SALUN,
      SUBURB,
      WULIN,
    ])
    expect(await previewRows(page)).toEqual([
      { key: '晨风镇', children: ['醉猫旅店', '萨伦铁匠铺'] },
      { key: '镇郊', children: ['雾林'] },
    ])

    await saveCard(page)
    const stored = await storedCard(page)
    expect(stored.panels.left[0].blockOrder).toEqual([TOWN, ZUIMAO, SALUN, SUBURB, WULIN])

    await openGame(page)
    expect(await gameRows(page), '游戏页的嵌套顺序与预览一致').toEqual([
      { key: '晨风镇', children: ['醉猫旅店', '萨伦铁匠铺'] },
      { key: '镇郊', children: ['雾林'] },
    ])
  })

  test('分组行（祖先键链的 group）也是块行：可拖、保存进 blockOrder', async ({ page }) => {
    const card = e2eCard({ items: ['1.1.1.1'] })
    await openPanel(page, card)

    expect(await previewOrder(page), '深层选择 ⇒ 区域 / 地点都是 group 行').toEqual([
      TOWN,
      SALUN,
      ZUIMAO,
      SUBURB,
      WULIN,
    ])
    await expect(page.locator(row(SUBURB)), '分组行同样带 draggable').toHaveAttribute('draggable', 'true')

    await dragRow(page, row(SUBURB), row(TOWN), 'before')

    expect(await previewOrder(page), 'group 行也能换序').toEqual([SUBURB, WULIN, TOWN, SALUN, ZUIMAO])
    expect(await previewRows(page)).toEqual([
      { key: '镇郊', children: ['雾林'] },
      { key: '晨风镇', children: ['萨伦铁匠铺', '醉猫旅店'] },
    ])

    await saveCard(page)
    expect((await storedCard(page)).panels.left[0].blockOrder).toEqual([SUBURB, TOWN, SALUN, ZUIMAO, WULIN])
  })

  test('负控：扁平容器的记录不是块行、拖它不改顺序也不写 blockOrder', async ({ page }) => {
    const card = e2eCard({ items: ['1.1', '2.4'] })
    await openPanel(page, card)

    const flat = `${PREVIEW} [data-panel-body] > .panel-node.flat.columns`
    await expect(page.locator(flat), '背包是顶层扁平容器（宽态 columns）').toHaveCount(1)
    await expect(page.locator(flat), '扁平容器本身不是块行').not.toHaveAttribute('data-panel-row')
    const records = page.locator(`${flat} [data-panel-record]`)
    await expect(records, '三条背包记录各一列').toHaveCount(3)

    const attributes = await records.evaluateAll((items) =>
      items.map((item) => ({
        row: item.getAttribute('data-panel-row'),
        draggable: item.getAttribute('draggable'),
        rowAncestor: item.closest('[data-panel-row]') !== null,
      })),
    )
    expect(attributes, '扁平记录：没有块键、不可拖、也没有块行祖先').toEqual(
      [0, 1, 2].map(() => ({ row: null, draggable: null, rowAncestor: false })),
    )
    const values = await records.evaluateAll((items) =>
      items.map((item) => item.querySelector('[data-panel-field] .field-value').textContent.trim()),
    )
    expect(values, '列内顺序 = 数组顺序（面包 / 匕首 / 银币）').toEqual(['面包', '匕首', '银币'])

    // 块行里的扁平容器（地点下的场景）也一样不是块行；全预览一共 3 + 4 条扁平记录
    const allRecords = page.locator(`${PREVIEW} [data-panel-record]`)
    await expect(allRecords, '背包 3 条 + 四个地点下的场景 4 条').toHaveCount(7)
    const allFlat = await allRecords.evaluateAll((items) =>
      items.map((item) => ({
        row: item.getAttribute('data-panel-row'),
        draggable: item.getAttribute('draggable'),
      })),
    )
    expect(
      allFlat.every((item) => item.row === null && item.draggable === null),
      '所有扁平记录（含块行里的）都没有行钩子、不可拖',
    ).toBe(true)
    await expect(
      page.locator(`${PREVIEW} .panel-node.flat[data-panel-row]`),
      '扁平容器本身也没有行钩子',
    ).toHaveCount(0)

    const before = await previewOrder(page)
    // 从扁平记录起拖（浏览器里它根本不可拖；这里直接发事件，验证应用也不接管）
    await dragRow(page, `${flat} [data-panel-record]`, row(SUBURB), 'before')
    expect(await previewOrder(page), '拖扁平记录不产生任何换序').toEqual(before)

    await saveCard(page)
    expect('blockOrder' in (await storedCard(page)).panels.left[0], '没有换序就不写 blockOrder').toBe(false)
  })

  test('跨父级 drop 被拒：地点拖到别的区域 / 别处的记录上都不换序，blockOrder 原样', async ({ page }) => {
    const seeded = [SUBURB, TOWN]
    const card = e2eCard({ blockOrder: seeded })
    await openPanel(page, card)

    expect(await previewOrder(page), '种子顺序：顶层镇郊在前').toEqual([SUBURB, WULIN, TOWN, SALUN, ZUIMAO])

    // 1) 地点（父 = 晨风镇）拖到顶层区域（父 = 空）上
    await dragRow(page, row(SALUN), row(SUBURB), 'before')
    expect(await previewOrder(page), '跨父级（嵌套 → 顶层）不换序').toEqual([
      SUBURB,
      WULIN,
      TOWN,
      SALUN,
      ZUIMAO,
    ])
    // 2) 地点拖到另一个区域里的地点（父 = 镇郊）上
    await dragRow(page, row(SALUN), row(WULIN), 'before')
    expect(await previewOrder(page), '跨父级（晨风镇 → 镇郊）不换序').toEqual([
      SUBURB,
      WULIN,
      TOWN,
      SALUN,
      ZUIMAO,
    ])
    // 3) 反向再试一次
    await dragRow(page, row(WULIN), row(SALUN), 'after')
    expect(await previewOrder(page), '跨父级（镇郊 → 晨风镇）不换序').toEqual([
      SUBURB,
      WULIN,
      TOWN,
      SALUN,
      ZUIMAO,
    ])
    await expect(page.locator('[data-panel-drop-caret]'), '非法落点不留下插入线').toHaveCount(0)

    await saveCard(page)
    expect((await storedCard(page)).panels.left[0].blockOrder, '被拒的拖拽不写卡').toEqual(seeded)
  })
})

test.describe('旧卡 / stale 键（契约 §6.4）', () => {
  test('没有 blockOrder 的旧卡：自然顺序；保存也不给它补这一格', async ({ page }) => {
    const card = e2eCard()
    await openPanel(page, card)

    expect(await previewOrder(page), '旧卡照自然顺序').toEqual([TOWN, SALUN, ZUIMAO, SUBURB, WULIN])

    await saveCard(page)
    expect('blockOrder' in (await storedCard(page)).panels.left[0], '没拖过就不新增字段').toBe(false)

    await openGame(page)
    expect(await gameRows(page), '游戏页同样自然顺序').toEqual([
      { key: '晨风镇', children: ['萨伦铁匠铺', '醉猫旅店'] },
      { key: '镇郊', children: ['雾林'] },
    ])
  })

  test('blockOrder 里混着 stale 键：不崩、不报错，认得的照常生效；原样留在卡上', async ({ page }) => {
    const stale = '1.1:%E5%B7%B2%E7%BB%8F%E4%B8%8D%E5%AD%98%E5%9C%A8'
    const card = e2eCard({ blockOrder: [stale, SUBURB, TOWN] })
    await openPanel(page, card)

    expect(await previewOrder(page), '两个认得的键反转；stale 被忽略').toEqual([
      SUBURB,
      WULIN,
      TOWN,
      SALUN,
      ZUIMAO,
    ])
    await expect(page.locator(FORM), 'stale 键不拦面板表单').toBeVisible()

    await saveCard(page)
    expect((await storedCard(page)).panels.left[0].blockOrder, '保存不迁移、不删除 stale 键').toEqual([
      stale,
      SUBURB,
      TOWN,
    ])

    await openGame(page)
    expect(await gameRows(page), '游戏页也只认认得的键').toEqual([
      { key: '镇郊', children: ['雾林'] },
      { key: '晨风镇', children: ['萨伦铁匠铺', '醉猫旅店'] },
    ])
  })
})

test.describe('游戏页：写存档的 panelOrder（契约 §6.5 / §6.6）', () => {
  test('没有 panelOrder 的旧存档回落卡的 blockOrder；拖完写面板这一局的顺序，刷新仍在；卡快照 / tree / 卡本身不动', async ({
    page,
  }) => {
    const card = e2eCard({ blockOrder: [SUBURB, TOWN] })
    const save = makeSave(card, { id: 's1' })
    await openPlay(page, card, [save], 's1')

    expect(await gameOrder(page), '旧存档没有 panelOrder ⇒ 回落卡的 blockOrder').toEqual([
      SUBURB,
      WULIN,
      TOWN,
      SALUN,
      ZUIMAO,
    ])
    await expect(page.locator(gameRow(TOWN)), '游戏页块行也可拖').toHaveAttribute('draggable', 'true')
    await expect(page.locator(gameRow(TOWN)), '游戏页顶层 parentKey 是空串').toHaveAttribute(
      'data-panel-row-parent',
      '',
    )
    await expect(page.locator(gameRow(SALUN)), '游戏页嵌套 parentKey 指向父块').toHaveAttribute(
      'data-panel-row-parent',
      TOWN,
    )

    await dragRow(page, gameRow(SUBURB), gameRow(TOWN), 'after')

    expect(await gameOrder(page), '游戏页立刻换序').toEqual([TOWN, SALUN, ZUIMAO, SUBURB, WULIN])
    expect(await gameRows(page)).toEqual([
      { key: '晨风镇', children: ['萨伦铁匠铺', '醉猫旅店'] },
      { key: '镇郊', children: ['雾林'] },
    ])

    const stored = await storedSave(page, 's1')
    expect(stored.panelOrder, 'panelOrder 写进这一份存档：卡上那 2 个键打底 + 补新键，再挪源键').toEqual({
      'panel-1': [TOWN, SUBURB, WULIN, SALUN, ZUIMAO],
    })
    expect(stored.cardSnapshot, '卡快照一个字不动').toEqual(save.cardSnapshot)
    expect(stored.tree, '状态树一个字不动').toEqual(save.tree)
    expect(stored.events, '事件流一个字不动').toEqual([])
    expect(stored.turn, '回合数不动').toBe(0)
    expect((await storedCard(page)).panels.left[0], '玩家拖拽不改卡上的作者顺序').toEqual(card.panels.left[0])

    await page.reload()
    await expect(page.locator(PLAY_PANEL)).toBeVisible()
    expect(await gameOrder(page), '重开后仍按这份存档的 panelOrder 排').toEqual([
      TOWN,
      SALUN,
      ZUIMAO,
      SUBURB,
      WULIN,
    ])
  })

  test('同一张卡的两份存档各存各的顺序（不串）；游戏页跨父级 drop 也被拒', async ({ page }) => {
    const card = e2eCard()
    const first = makeSave(card, { id: 's1' })
    const second = makeSave(card, { id: 's2' })
    await openPlay(page, card, [first, second], 's1')

    expect(await gameOrder(page), 's1 自然顺序').toEqual([TOWN, SALUN, ZUIMAO, SUBURB, WULIN])
    await dragRow(page, gameRow(SUBURB), gameRow(TOWN), 'before')
    expect(await gameOrder(page), 's1 顶层换序').toEqual([SUBURB, WULIN, TOWN, SALUN, ZUIMAO])
    expect((await storedSave(page, 's1')).panelOrder).toEqual({
      'panel-1': [SUBURB, TOWN, SALUN, ZUIMAO, WULIN],
    })

    await page.goto(`${APP_PATH}${route.play(CARD_ID, 's2')}`)
    await expect(page.locator(PLAY_PANEL)).toBeVisible()
    expect(await gameOrder(page), 's2 不受 s1 影响：自然顺序').toEqual([TOWN, SALUN, ZUIMAO, SUBURB, WULIN])

    // s2 里先做一次合法的嵌套换序
    await dragRow(page, gameRow(ZUIMAO), gameRow(SALUN), 'before')
    expect(await gameOrder(page), 's2 嵌套换序').toEqual([TOWN, ZUIMAO, SALUN, SUBURB, WULIN])
    // 再试跨父级：地点（父 = 晨风镇）拖到镇郊的地点（父 = 镇郊）上 ⇒ 拒绝
    await dragRow(page, gameRow(SALUN), gameRow(WULIN), 'before')
    expect(await gameOrder(page), '跨父级 drop 不换序').toEqual([TOWN, ZUIMAO, SALUN, SUBURB, WULIN])
    await expect(page.locator('[data-panel-drop-caret]'), '非法落点不留下插入线').toHaveCount(0)

    const s1 = await storedSave(page, 's1')
    const s2 = await storedSave(page, 's2')
    expect(s1.panelOrder, 's1 只存自己的顺序').toEqual({
      'panel-1': [SUBURB, TOWN, SALUN, ZUIMAO, WULIN],
    })
    expect(s2.panelOrder, 's2 只存自己的顺序').toEqual({
      'panel-1': [TOWN, ZUIMAO, SALUN, SUBURB, WULIN],
    })
    expect(s1.cardSnapshot, '两份快照都没动').toEqual(first.cardSnapshot)
    expect(s2.cardSnapshot).toEqual(second.cardSnapshot)
    expect(s1.tree).toEqual(first.tree)
    expect(s2.tree).toEqual(second.tree)
    expect((await storedCard(page)).panels.left[0], '卡上的 blockOrder 仍没有这一格').toEqual(
      card.panels.left[0],
    )

    await page.goto(`${APP_PATH}${route.play(CARD_ID, 's1')}`)
    await expect(page.locator(PLAY_PANEL)).toBeVisible()
    expect(await gameOrder(page), '重开 s1 仍是它自己的顺序').toEqual([SUBURB, WULIN, TOWN, SALUN, ZUIMAO])
  })

  test('游戏页的扁平容器记录也不是块行：没有 data-panel-row、不可拖、拖它不写 panelOrder', async ({
    page,
  }) => {
    const card = e2eCard({ items: ['1.1', '2.4'] })
    const save = makeSave(card, { id: 's1' })
    await openPlay(page, card, [save], 's1')

    const flat = `${PLAY_PANEL} [data-panel-body] > .panel-node.flat`
    await expect(page.locator(flat), '背包是顶层扁平容器').toHaveCount(1)
    // 游戏页左栏默认 300px ⇒ 扁平形态是 stacked；形态不影响「记录不是块行」这条
    await expect(page.locator(flat)).toHaveAttribute('data-panel-layout', /columns|stacked/)
    await expect(page.locator(flat), '扁平容器本身不是块行').not.toHaveAttribute('data-panel-row')
    const records = page.locator(`${flat} [data-panel-record]`)
    await expect(records, '三条背包记录各一列').toHaveCount(3)
    const attributes = await records.evaluateAll((items) =>
      items.map((item) => ({
        row: item.getAttribute('data-panel-row'),
        draggable: item.getAttribute('draggable'),
        rowAncestor: item.closest('[data-panel-row]') !== null,
      })),
    )
    expect(attributes).toEqual([0, 1, 2].map(() => ({ row: null, draggable: null, rowAncestor: false })))

    // 块行里的扁平容器（地点下的场景）也一样不是块行；全游戏页一共 3 + 4 条扁平记录
    const allRecords = page.locator(`${PLAY_PANEL} [data-panel-record]`)
    await expect(allRecords, '背包 3 条 + 四个地点下的场景 4 条').toHaveCount(7)
    const allFlat = await allRecords.evaluateAll((items) =>
      items.map((item) => ({
        row: item.getAttribute('data-panel-row'),
        draggable: item.getAttribute('draggable'),
      })),
    )
    expect(
      allFlat.every((item) => item.row === null && item.draggable === null),
      '所有扁平记录（含块行里的）都没有行钩子、不可拖',
    ).toBe(true)
    await expect(
      page.locator(`${PLAY_PANEL} .panel-node.flat[data-panel-row]`),
      '扁平容器本身也没有行钩子',
    ).toHaveCount(0)

    const before = await gameOrder(page)
    await dragRow(page, `${flat} [data-panel-record]`, gameRow(SUBURB), 'before')
    expect(await gameOrder(page), '拖扁平记录不产生换序').toEqual(before)
    expect((await storedSave(page, 's1')).panelOrder, '没换序就不写 panelOrder').toBeUndefined()
  })
})
