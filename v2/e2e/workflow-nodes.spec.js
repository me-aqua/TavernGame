/**
 * 阶段 6 · 工作流节点增删改 + 拖拽排序 + 保存警告 —— 第 2 关 e2e 判据。
 *
 * 契约：`.team/leader/2026-11-30/阶段6-工作流节点-契约.md`（§4 布局 / §4.1 拖拽 / §5 警告 / §7 钩子）。
 *
 * 只量玩家真的点得出来 / 拖得出来的那几件事；纯函数（add / remove / reorder / saveWarnings）归
 * `v2/tests/chain-edit.test.js` 与 `v2/tests/save-warnings.test.js`，这里不重测。
 *
 * 钩子按契约 §7：`[data-node-add]` / `[data-node-remove="<id>"]` / `[data-node-remove-confirm]` /
 * `[data-read-upstream]` / `[data-node-drag]` / `[data-node-drop-caret]` / `[data-save-warning]` /
 * `[data-warning-kind]` / `[data-warning-code]` / `[data-warning-node]` / `[data-warning-cancel]` /
 * `[data-warning-save]`。
 *
 * 三条约定：
 *   · 找元素只用 `data-*` 钩子；
 *   · 编辑只改草稿 ⇒ 「刷新后还在」一律**先保存再刷新**；
 *   · `[data-node-drag]` 只钉「挂在可拖行上」，不钉它挂在按钮还是行容器上（`dragSource` 两种都认）。
 */
import { expect, test } from '@playwright/test'
import {
  saveCard,
  APP_PATH,
  boot,
  dragSplitter,
  KEYS,
  makeCard,
  makeNode,
  MOCK_PRESET,
  readRaw,
  readStorage,
  route,
  widthOf,
  withPreInjection,
} from './support/app.js'
import { dragRow, dropDrag, endDrag, hoverDrag, startDrag } from './support/drag-gestures.js'

const CARD_ID = 'c1'
const STRIP = '[data-workflow-strip]'

const node = (id) => `[data-node-id="${id}"]`

/** 可拖的节点行：契约只钉钩子，不钉它挂在按钮还是行容器上 —— 三种常见挂法都认 */
const dragSource = (id) =>
  `${node(id)}[data-node-drag], ${node(id)} [data-node-drag], [data-node-drag]:has(${node(id)})`

/**
 * 工作的基线卡：四个节点、状态 0 / 1 / 2 都被读或写、每个节点都有读有写（output 有读）。
 * 保存它**不该**弹警告 —— 这一份卡让 CRUD / 拖拽的判据不被警告层干扰。
 */
function flowCard() {
  const base = makeCard()
  return withPreInjection({
    ...base,
    chain: [
      makeNode('time', 'time', { reads: ['pr1'], writable: ['0'] }),
      makeNode('check', 'normal', { reads: ['1'], writable: ['2'] }),
      makeNode('extra', 'normal', { reads: ['pr1'], writable: ['1'] }),
      makeNode('output', 'output', { reads: ['pr1'], readsUpstream: ['check', 'extra'] }),
    ],
  })
}

/** 细条几何判据的基线：节点名恰好 5 个汉字（最长的合法名字宽度） */
function fiveCharNameCard() {
  const base = flowCard()
  return {
    ...base,
    chain: base.chain.map((item) => (item.id === 'check' ? { ...item, name: '五字节点名' } : item)),
  }
}

/** 去掉 extra 的三节点基线（警告用例从它出发；仍然零警告） */
function threeNodeCard() {
  const base = flowCard()
  return {
    ...base,
    chain: base.chain
      .filter((item) => item.id !== 'extra')
      .map((item) => (item.id === 'output' ? { ...item, readsUpstream: ['check'] } : item)),
  }
}

/** 三节点 + 一个「既不读也不写」的普通节点（保存要弹 node-no-reads + node-no-writes） */
function idleNodeCard() {
  const base = threeNodeCard()
  const chain = base.chain
  return { ...base, chain: [...chain.slice(0, -1), makeNode('idle', 'normal'), chain.at(-1)] }
}

/** 零警告基线 + 一个整数根（把它的初始值改成越界，就得到一条硬错误） */
function hardErrorCard() {
  const base = threeNodeCard()
  return {
    ...base,
    state: [
      ...base.state,
      { code: '3', name: 'score', note: '', type: 'integer', min: 0, max: 10, initial: { 3: 5 } },
    ],
  }
}

async function openEditor(page, card = flowCard()) {
  await boot(page, { storage: { [KEYS.cards]: [card], [KEYS.presets]: [MOCK_PRESET] } })
  await page.goto(`${APP_PATH}${route.edit(CARD_ID)}`)
  await expect(page.locator('[data-page="editor"]')).toBeVisible()
  await expect(page.locator(STRIP)).toBeVisible()
}

/** 当前细条上的节点 id，按 DOM 顺序（= 链的数组顺序） */
async function nodeIds(page) {
  return page
    .locator(`${STRIP} [data-node-id]`)
    .evaluateAll((elements) => elements.map((element) => element.getAttribute('data-node-id')))
}

/** 每个节点行的 `data-node-type` / `data-node-order`（挂在自己、行容器或后代上都认） */
async function nodeMeta(page) {
  return page.evaluate(`(() => {
    const rows = [...document.querySelectorAll('[data-workflow-strip] [data-node-id]')]
    return rows.map((row) => {
      const orderHolder = row.closest('[data-node-order]') ?? row.querySelector('[data-node-order]')
      const typeHolder = row.closest('[data-node-type]') ?? row.querySelector('[data-node-type]')
      return {
        id: row.getAttribute('data-node-id'),
        type: typeHolder?.getAttribute('data-node-type') ?? null,
        order: orderHolder?.getAttribute('data-node-order') ?? null,
      }
    })
  })()`)
}

/** 盘上这张卡（没写盘 ⇒ undefined） */
async function storedCard(page) {
  return (await readStorage(page, KEYS.cards)).find((card) => card.id === CARD_ID)
}

/** 一行的读数：序号（`1`）+ 名字（`time`）→ 显示 `1 time`；读 / × 的相对位置、整行 computed 样式 */
async function measureWorkflowRows(page) {
  return page.evaluate(`(() => {
    const rows = [...document.querySelectorAll('[data-workflow-strip] [data-node-order]')]
    return rows.map((row) => {
      const index = row.querySelector('[data-node-index]')
      const name = row.querySelector('[data-node-id]')
      const read = row.querySelector('[data-read-upstream]')
      const remove = row.querySelector('[data-node-remove]')
      const style = getComputedStyle(row)
      const rowRect = row.getBoundingClientRect()
      const indexRect = index.getBoundingClientRect()
      const nameRect = name.getBoundingClientRect()
      const readRect = read === null ? null : read.getBoundingClientRect()
      const removeRect = remove === null ? null : remove.getBoundingClientRect()
      const buttons = [...row.querySelectorAll('button')]
      const indexText = index.textContent.replace(/\\s+/g, ' ').trim()
      const indexContainsName = index.contains(name)
      // 序号和名字挂在同一个元素上时，data-node-id 的 textContent 也带序号 —— 去掉前缀再当名字
      const nameText = indexContainsName
        ? indexText.replace(/^\\d+\\s*/, '')
        : name.textContent.replace(/\\s+/g, ' ').trim()
      const label = indexContainsName ? indexText : indexText + ' ' + nameText
      return {
        order: Number(row.getAttribute('data-node-order')),
        indexText,
        nameText,
        indexContainsName,
        label,
        // 序号 + 名字（空白归一化后）—— 视觉上两者之间有 gap，文本节点有没有空格都行
        labelKey: label.replace(/\\s+/g, ''),
        indexLeft: indexRect.left,
        indexRight: indexRect.right,
        nameLeft: nameRect.left,
        nameRight: nameRect.right,
        nameScrollWidth: name.scrollWidth,
        nameClientWidth: name.clientWidth,
        rowLeft: rowRect.left,
        rowRight: rowRect.right,
        rowWidth: rowRect.width,
        rowHeight: rowRect.height,
        rowScrollWidth: row.scrollWidth,
        rowClientWidth: row.clientWidth,
        textOverflow: style.textOverflow,
        border: [
          style.borderTopWidth,
          style.borderRightWidth,
          style.borderBottomWidth,
          style.borderLeftWidth,
        ].map((value) => parseFloat(value) || 0),
        radius: parseFloat(style.borderTopLeftRadius) || 0,
        background: style.backgroundColor,
        readLeft: readRect === null ? null : readRect.left,
        readRight: readRect === null ? null : readRect.right,
        removeLeft: removeRect === null ? null : removeRect.left,
        removeRight: removeRect === null ? null : removeRect.right,
        removeIsLastButton: remove !== null && buttons.at(-1) === remove,
      }
    })
  })()`)
}

/** 公共提示词第一个块（PromptList `.block`）的 computed 外形，用来对齐工作流行 */
async function promptBlockShape(page) {
  return page.evaluate(`(() => {
    const block = document.querySelector('[data-prompt-block]')
    const style = getComputedStyle(block)
    const rect = block.getBoundingClientRect()
    return {
      height: rect.height,
      borderWidths: [
        style.borderTopWidth,
        style.borderRightWidth,
        style.borderBottomWidth,
        style.borderLeftWidth,
      ].map((value) => parseFloat(value) || 0),
      radius: parseFloat(style.borderTopLeftRadius) || 0,
      background: style.backgroundColor,
    }
  })()`)
}

/** 选中公共提示词块时的背景（用来对照「选中行 = 深底」） */
async function selectedPromptBackground(page) {
  return page.evaluate(
    `getComputedStyle(document.querySelector('[data-prompt-block][data-selected="true"]')).backgroundColor`,
  )
}

/** 小于 1px 的几何误差（浏览器亚像素） */
const closeEnough = (actual, expected, label) =>
  expect(Math.abs(actual - expected), `${label}：${actual} vs ${expected}`).toBeLessThanOrEqual(1)

test('标题行：＋ 在「工作流」右边；点一下在 output 前加普通节点并自动选中', async ({ page }) => {
  await openEditor(page)
  const title = page.locator(`${STRIP} [data-panel-title]`)
  await expect(title).toContainText('工作流')
  const add = page.locator(`${STRIP} [data-node-add]`)
  await expect(add, '细条标题行要有新增普通节点').toBeVisible()

  const geometry = await page.evaluate(`(() => {
    const title = document.querySelector(${JSON.stringify(`${STRIP} [data-panel-title]`)})
    const span = title.querySelector('span') ?? title
    const range = document.createRange()
    range.selectNodeContents(span)
    const text = range.getBoundingClientRect()
    const add = document.querySelector(${JSON.stringify(`${STRIP} [data-node-add]`)}).getBoundingClientRect()
    return { textRight: text.right, addLeft: add.left, textTop: text.top, textBottom: text.bottom, addTop: add.top, addBottom: add.bottom }
  })()`)
  expect(geometry.addLeft, '＋ 要在「工作流」文字右边').toBeGreaterThanOrEqual(geometry.textRight - 1)
  expect(geometry.addTop, '＋ 要在标题行里（与「工作流」同一行）').toBeLessThan(geometry.textBottom)
  expect(geometry.addBottom).toBeGreaterThan(geometry.textTop)

  expect(await nodeIds(page)).toEqual(['time', 'check', 'extra', 'output'])
  await add.click()
  expect(await nodeIds(page), '新节点插在 output 前一个位置').toEqual([
    'time',
    'check',
    'extra',
    'node-1',
    'output',
  ])
  await expect(page.locator(node('node-1')), '新增后自动选中').toHaveAttribute('data-selected', 'true')
  await expect(page.locator('[data-node-name]')).toHaveValue('新节点')
  await expect(page.locator('[data-node-history]')).toHaveValue('0')
  await expect(page.locator('[data-node-retry]')).toHaveValue('0')
  await expect(page.locator('[data-node-prompt]')).toHaveValue('')

  // 新节点没有任何读 / 写 ⇒ 保存先过警告层；确认后才落盘
  await page.locator('[data-save-card]').click()
  await expect(page.locator('[data-save-warning]')).toBeVisible()
  await page.locator('[data-warning-save]').click()
  await expect(page.locator('[data-save-ok]')).toBeVisible()

  const saved = await storedCard(page)
  expect(saved.chain.map((item) => item.id)).toEqual(['time', 'check', 'extra', 'node-1', 'output'])
  expect(
    saved.chain.find((item) => item.id === 'node-1'),
    '新节点字段逐字落盘（整条对象，不是包含匹配）',
  ).toEqual({
    id: 'node-1',
    type: 'normal',
    name: '新节点',
    reads: [],
    writable: [],
    readsUpstream: [],
    historyTurns: 0,
    retryCount: 0,
    prompt: '',
  })

  await page.reload()
  await expect(page.locator('[data-page="editor"]')).toBeVisible()
  expect(await nodeIds(page), '刷新后新节点还在').toEqual(['time', 'check', 'extra', 'node-1', 'output'])
})

test('节点行带 data-node-type / data-node-order：类型与数组下标对得上', async ({ page }) => {
  await openEditor(page)
  expect(await nodeMeta(page), '初始四节点的类型 / 下标').toEqual([
    { id: 'time', type: 'time', order: '0' },
    { id: 'check', type: 'normal', order: '1' },
    { id: 'extra', type: 'normal', order: '2' },
    { id: 'output', type: 'output', order: '3' },
  ])

  await page.locator(node('extra')).click()
  await page.locator('[data-node-add]').click()
  expect(await nodeMeta(page), '新增后下标顺延，新节点是 normal').toEqual([
    { id: 'time', type: 'time', order: '0' },
    { id: 'check', type: 'normal', order: '1' },
    { id: 'extra', type: 'normal', order: '2' },
    { id: 'node-1', type: 'normal', order: '3' },
    { id: 'output', type: 'output', order: '4' },
  ])
})

test('删除：× 只在所选 normal 右边；time / output / 未选中没有；确认后删除并清 readsUpstream', async ({
  page,
}) => {
  await openEditor(page)

  await expect(page.locator('[data-node-remove]'), '未选中 ⇒ 没有 ×').toHaveCount(0)
  await page.locator(node('time')).click()
  await expect(page.locator('[data-node-remove]'), '选中 time ⇒ 不可删、没有 ×').toHaveCount(0)
  await page.locator(node('output')).click()
  await expect(page.locator('[data-node-remove]'), '选中 output ⇒ 不可删、没有 ×').toHaveCount(0)

  await page.locator(node('check')).click()
  await expect(page.locator('[data-node-remove]'), '只有所选 normal 一颗 ×').toHaveCount(1)
  await expect(page.locator('[data-node-remove="check"]')).toHaveCount(1)
  const geometry = await page.evaluate(`(() => {
    const remove = document.querySelector('[data-node-remove="check"]')
    const label = remove.closest('[data-node-order]').querySelector('[data-node-id]').getBoundingClientRect()
    const removeRect = remove.getBoundingClientRect()
    return { labelRight: label.right, removeLeft: removeRect.left, labelTop: label.top, labelBottom: label.bottom, removeTop: removeRect.top, removeBottom: removeRect.bottom }
  })()`)
  expect(geometry.removeLeft, '× 要在所选节点的名字右边').toBeGreaterThanOrEqual(geometry.labelRight - 1)
  expect(geometry.removeTop, '× 与节点同一行').toBeLessThan(geometry.labelBottom)
  expect(geometry.removeBottom).toBeGreaterThan(geometry.labelTop)

  await page.locator(node('extra')).click()
  await page.locator('[data-node-remove="extra"]').click()
  const confirm = page.locator('[data-node-remove-confirm]')
  await expect(confirm, '删除前先走确认层').toBeVisible()
  await page.locator('[data-node-remove-confirm] [data-confirm-cancel]').click()
  await expect(confirm).toHaveCount(0)
  expect(await nodeIds(page), '取消 ⇒ 节点还在').toEqual(['time', 'check', 'extra', 'output'])
  await expect(page.locator(node('extra')), '取消 ⇒ 选中不动').toHaveAttribute('data-selected', 'true')

  await page.locator('[data-node-remove="extra"]').click()
  await expect(confirm).toBeVisible()
  await page.locator('[data-node-remove-confirm] [data-confirm-ok]').click()
  await expect(confirm).toHaveCount(0)
  expect(await nodeIds(page)).toEqual(['time', 'check', 'output'])
  await expect(page.locator(node('check')), '删除后选中回退到前一个 normal').toHaveAttribute(
    'data-selected',
    'true',
  )

  await saveCard(page)
  const saved = await storedCard(page)
  expect(saved.chain.map((item) => item.id)).toEqual(['time', 'check', 'output'])
  expect(
    saved.chain.find((item) => item.id === 'output').readsUpstream,
    '被删节点的 id 从每个上游名单里清掉',
  ).toEqual(['check'])

  await page.reload()
  await expect(page.locator('[data-page="editor"]')).toBeVisible()
  expect(await nodeIds(page), '刷新后删除结果还在').toEqual(['time', 'check', 'output'])
})

test('上游读按钮：在名字右边、只长在所选节点前面；没选中全都没有；点它不改选中', async ({ page }) => {
  await openEditor(page)

  await expect(page.locator('[data-read-upstream]'), '没选中节点 ⇒ 一个读按钮都没有').toHaveCount(0)

  await page.locator(node('output')).click()
  await expect(page.locator('[data-read-upstream]'), '选中输出节点 ⇒ 三个上游各一颗').toHaveCount(3)
  for (const id of ['time', 'check', 'extra']) {
    const read = page.locator(`[data-read-upstream][data-upstream-id="${id}"]`)
    await expect(read).toHaveCount(1)
    const geometry = await page.evaluate(`(() => {
      const read = document.querySelector('[data-read-upstream][data-upstream-id="${id}"]')
      const label = read.closest('[data-node-order]').querySelector('[data-node-id]').getBoundingClientRect()
      const readRect = read.getBoundingClientRect()
      return { labelRight: label.right, readLeft: readRect.left, labelTop: label.top, labelBottom: label.bottom, readTop: readRect.top, readBottom: readRect.bottom }
    })()`)
    expect(geometry.readLeft, `读按钮要在 ${id} 这个名字右边`).toBeGreaterThanOrEqual(geometry.labelRight - 1)
    expect(geometry.readTop, `读按钮与 ${id} 同一行`).toBeLessThan(geometry.labelBottom)
    expect(geometry.readBottom).toBeGreaterThan(geometry.labelTop)
  }
  await expect(page.locator('[data-read-upstream][data-upstream-id="output"]')).toHaveCount(0)

  await page.locator(node('check')).click()
  await expect(page.locator('[data-read-upstream]'), '选中 check ⇒ 只有 time 一颗').toHaveCount(1)
  await expect(page.locator('[data-read-upstream][data-upstream-id="time"]')).toHaveCount(1)
  await expect(page.locator('[data-read-upstream][data-upstream-id="extra"]')).toHaveCount(0)

  const timeRead = page.locator('[data-read-upstream][data-upstream-id="time"]')
  await expect(timeRead).toHaveAttribute('data-on', 'false')
  await timeRead.click()
  await expect(timeRead).toHaveAttribute('data-on', 'true')
  await expect(page.locator(node('check')), '点读按钮只翻 readsUpstream，不换选中').toHaveAttribute(
    'data-selected',
    'true',
  )
  await expect(page.locator(node('time'))).toHaveAttribute('data-selected', 'false')

  await saveCard(page)
  const saved = await storedCard(page)
  expect(saved.chain.find((item) => item.id === 'check').readsUpstream).toEqual(['time'])
})

test('拖拽：output 不是拖源也不是落点；time / normal 换序；拖到 output 后面链不动', async ({ page }) => {
  await openEditor(page)
  await expect(page.locator('[data-node-drag]'), 'time / check / extra 三行可拖').toHaveCount(3)
  await expect(page.locator(dragSource('output')), 'output 没有拖源钩子').toHaveCount(0)
  await expect(page.locator(dragSource('time'))).toHaveCount(1)

  // 合法：time 拖到 check 后面（dragover 之后、drop 之前要看得见插入线）
  await startDrag(page, dragSource('time'))
  await hoverDrag(page, node('check'), 'after')
  await expect(page.locator('[data-node-drop-caret="after"]'), '合法落点要有插入线').toHaveCount(1)
  await expect(page.locator('[data-node-drop-caret]'), '同一时刻只有一条插入线').toHaveCount(1)
  await dropDrag(page, node('check'), 'after')
  await expect(page.locator('[data-node-drop-caret]'), '落下后清插入线').toHaveCount(0)
  expect(await nodeIds(page), 'time 换到 check 后面').toEqual(['check', 'time', 'extra', 'output'])

  // 非法：拖到 output 上（后 / 前）都没有插入线、链不动
  await startDrag(page, dragSource('extra'))
  await hoverDrag(page, node('output'), 'after')
  await expect(page.locator('[data-node-drop-caret]'), 'output 行不是落点').toHaveCount(0)
  await endDrag(page)
  expect(await nodeIds(page)).toEqual(['check', 'time', 'extra', 'output'])
  await dragRow(page, dragSource('extra'), node('output'), 'after')
  expect(await nodeIds(page), '拖到 output 后面 ⇒ 链不动').toEqual(['check', 'time', 'extra', 'output'])

  // 非法：output 作为拖源
  await dragRow(page, node('output'), node('check'), 'before')
  expect(await nodeIds(page), 'output 拖不动').toEqual(['check', 'time', 'extra', 'output'])

  // 合法：extra 拖到最前 ⇒ 保存后顺序落盘、节点字段逐字不变
  await dragRow(page, dragSource('extra'), node('check'), 'before')
  expect(await nodeIds(page)).toEqual(['extra', 'check', 'time', 'output'])
  await saveCard(page)
  const saved = await storedCard(page)
  expect(saved.chain.map((item) => item.id)).toEqual(['extra', 'check', 'time', 'output'])
  for (const item of flowCard().chain) {
    expect(
      saved.chain.find((candidate) => candidate.id === item.id),
      `节点 ${item.id} 的字段不许被拖拽改掉`,
    ).toEqual(item)
  }

  await page.reload()
  await expect(page.locator('[data-page="editor"]')).toBeVisible()
  expect(await nodeIds(page), '刷新后换序还在').toEqual(['extra', 'check', 'time', 'output'])
})

test('保存警告：未使用状态元素 —— 列出、取消不写盘、确认才保存、刷新还在、再次保存重算', async ({ page }) => {
  await openEditor(page, threeNodeCard())
  const before = await readRaw(page, KEYS.cards)

  // 状态树里加一个没人读写的根元素（3）
  await page.locator('[data-state-item="1"]').click()
  await page.locator('[data-add-state]').click()
  await expect(page.locator('[data-state-item="3"]')).toHaveCount(1)

  await page.locator('[data-save-card]').click()
  const warning = page.locator('[data-save-warning]')
  await expect(warning, '有未使用元素 ⇒ 弹警告层').toBeVisible()
  await expect(page.locator('[data-save-errors]'), '警告不是硬错误').toHaveCount(0)
  await expect(page.locator('[data-warning-kind="unused-state"]')).toHaveCount(1)
  await expect(page.locator('[data-warning-code="3"]')).toHaveCount(1)
  await expect(page.locator('[data-warning-kind="node-no-reads"]'), '这张卡没有无读节点').toHaveCount(0)
  expect(await readRaw(page, KEYS.cards), '弹警告时还没写盘').toBe(before)

  await page.locator('[data-warning-cancel]').click()
  await expect(warning).toHaveCount(0)
  await expect(page.locator('[data-save-ok]')).toHaveCount(0)
  expect(await readRaw(page, KEYS.cards), '取消 ⇒ 盘上不动').toBe(before)
  await expect(page.locator('[data-state-item="3"]'), '取消 ⇒ 草稿保留').toHaveCount(1)

  await page.locator('[data-save-card]').click()
  await expect(page.locator('[data-save-warning]')).toBeVisible()
  await page.locator('[data-warning-save]').click()
  await expect(page.locator('[data-save-ok]')).toBeVisible()
  await expect(page.locator('[data-save-warning]'), '保存后警告层收起').toHaveCount(0)
  expect(
    (await storedCard(page)).state.map((element) => element.code),
    '确认后才写盘',
  ).toContain('3')

  // 没修就再保存 ⇒ 重新计算，仍然弹
  await page.locator('[data-save-card]').click()
  await expect(page.locator('[data-save-warning]')).toBeVisible()
  await expect(page.locator('[data-warning-code="3"]')).toHaveCount(1)
  await page.locator('[data-warning-cancel]').click()

  await page.reload()
  await expect(page.locator('[data-page="editor"]')).toBeVisible()
  await expect(page.locator('[data-state-item="3"]'), '刷新后元素还在').toHaveCount(1)
})

test('保存警告：节点没有读 / 没有写 —— 同层聚合、取消不写盘、确认保存', async ({ page }) => {
  await openEditor(page, idleNodeCard())
  const before = await readRaw(page, KEYS.cards)

  await page.locator('[data-save-card]').click()
  const warning = page.locator('[data-save-warning]')
  await expect(warning, '有无读 / 无写节点 ⇒ 弹警告层').toBeVisible()
  await expect(page.locator('[data-save-errors]'), '警告不是硬错误').toHaveCount(0)
  await expect(page.locator('[data-warning-kind="node-no-reads"]')).toHaveCount(1)
  await expect(page.locator('[data-warning-kind="node-no-writes"]')).toHaveCount(1)
  await expect(page.locator('[data-warning-kind="unused-state"]')).toHaveCount(0)
  await expect(page.locator('[data-warning-kind="node-no-reads"] [data-warning-node="idle"]')).toHaveCount(1)
  await expect(page.locator('[data-warning-kind="node-no-writes"] [data-warning-node="idle"]')).toHaveCount(1)

  await page.locator('[data-warning-cancel]').click()
  await expect(warning).toHaveCount(0)
  expect(await readRaw(page, KEYS.cards), '取消 ⇒ 盘上不动').toBe(before)

  await page.locator('[data-save-card]').click()
  await expect(page.locator('[data-save-warning]')).toBeVisible()
  await page.locator('[data-warning-save]').click()
  await expect(page.locator('[data-save-ok]')).toBeVisible()
  expect((await storedCard(page)).chain.map((item) => item.id)).toEqual(['time', 'check', 'idle', 'output'])
})

test('正向控制：零警告的卡保存不弹警告层', async ({ page }) => {
  await openEditor(page, threeNodeCard())

  // 直接点保存：不许用 saveCard 之类的助手（那会把警告点掉，判据就成了假绿）
  await page.locator('[data-save-card]').click()
  await expect(page.locator('[data-save-ok]'), '零警告 ⇒ 直接保存成功').toBeVisible()
  await expect(page.locator('[data-save-warning]'), '没有可警告的东西 ⇒ 不弹').toHaveCount(0)
  await expect(page.locator('[data-save-errors]')).toHaveCount(0)
  expect((await storedCard(page)).chain.map((item) => item.id)).toEqual(['time', 'check', 'output'])
})

test('硬校验失败：只出错误清单，不弹警告层（§8.3.6）', async ({ page }) => {
  await openEditor(page, hardErrorCard())
  await page.locator('[data-state-item="3"]').click()
  await page.locator('[data-field="initial"]').fill('999')

  await page.locator('[data-save-card]').click()
  await expect(page.locator('[data-save-errors]'), '越界是硬错误').toBeVisible()
  await expect(page.locator('[data-save-warning]'), '硬校验失败时警告层不许出现').toHaveCount(0)
  await expect(page.locator('[data-save-ok]')).toHaveCount(0)
})

test('工作流行 = 公共提示词同款大框；序号 + 名字在左（§4）', async ({ page }) => {
  await openEditor(page)
  const rows = await measureWorkflowRows(page)
  const block = await promptBlockShape(page)

  expect(rows.map((row) => row.order)).toEqual([0, 1, 2, 3])
  expect(
    rows.map((row) => row.labelKey),
    '显示 = 序号 + 名字（顺序固定）',
  ).toEqual(['1time', '2check', '3extra', '4output'])
  for (const row of rows) {
    expect(row.labelKey, `第 ${row.order + 1} 行显示 = n + 名字`).toBe(`${row.order + 1}${row.nameText}`)
    if (row.indexContainsName) {
      expect(row.indexText, `第 ${row.order + 1} 行的序号标签里带名字`).toContain(row.nameText)
      expect(row.nameLeft, `第 ${row.order + 1} 行名字在序号标签内`).toBeGreaterThanOrEqual(row.indexLeft - 1)
    } else {
      expect(row.indexText, `第 ${row.order + 1} 行的序号`).toBe(String(row.order + 1))
      expect(row.indexRight, `第 ${row.order + 1} 行序号在名字左边`).toBeLessThanOrEqual(row.nameLeft + 1)
    }
    closeEnough(row.rowHeight, block.height, `第 ${row.order + 1} 行高 = 提示词块高（row-h）`)
    for (const [index, value] of row.border.entries()) {
      closeEnough(value, block.borderWidths[index], `第 ${row.order + 1} 行 border #${index}`)
    }
    closeEnough(row.radius, block.radius, `第 ${row.order + 1} 行圆角 = 提示词块圆角`)
    expect(row.background, `第 ${row.order + 1} 行未选中背景 = panel`).toBe(block.background)
    closeEnough(row.nameLeft, rows[0].nameLeft, `第 ${row.order + 1} 行名字左缘对齐`)
  }

  // 选中 = 深底：拿公共提示词块的「选中背景」当同一套视觉的对照
  await page.locator('[data-prompt-block="pr1"]').click()
  await expect(page.locator('[data-prompt-block="pr1"]')).toHaveAttribute('data-selected', 'true')
  const selectedBackground = await selectedPromptBackground(page)
  expect(selectedBackground, '提示词块选中后应当换深底').not.toBe(block.background)

  await page.locator(node('check')).click()
  await expect(page.locator(node('check'))).toHaveAttribute('data-selected', 'true')
  const selectedRows = await measureWorkflowRows(page)
  for (const row of selectedRows) {
    expect(row.background, `第 ${row.order + 1} 行背景`).toBe(
      row.order === 1 ? selectedBackground : block.background,
    )
  }
})

test('读 / × 都在名字右边、× 最右；读只给上游、× 只给所选 normal', async ({ page }) => {
  await openEditor(page)
  await expect(page.locator('[data-read-upstream]'), '没选中 ⇒ 没有读').toHaveCount(0)
  await expect(page.locator('[data-node-remove]'), '没选中 ⇒ 没有 ×').toHaveCount(0)

  await page.locator(node('output')).click()
  let rows = await measureWorkflowRows(page)
  expect(
    rows.filter((row) => row.readLeft !== null),
    '选中 output ⇒ 三个上游各一颗',
  ).toHaveLength(3)
  expect(rows[3].readLeft, 'output 自己不是上游').toBeNull()
  for (const row of rows) {
    expect(row.removeLeft, 'output 不是 normal ⇒ 没有 ×').toBeNull()
    if (row.readLeft !== null) {
      expect(row.readLeft, `第 ${row.order + 1} 行读按钮在名字右边`).toBeGreaterThanOrEqual(row.nameRight - 1)
    }
  }

  await page.locator(node('check')).click()
  rows = await measureWorkflowRows(page)
  expect(rows[0].readLeft, '只有 time 是 check 的上游').not.toBeNull()
  expect(rows[1].readLeft, '所选节点自己没有读按钮').toBeNull()
  expect(rows[1].removeLeft, '所选 normal 有 ×').not.toBeNull()
  expect(rows[1].removeLeft, '× 在名字右边').toBeGreaterThanOrEqual(rows[1].nameRight - 1)
  expect(rows[1].removeIsLastButton, '× 是行内最后一个按钮（最右）').toBe(true)
  expect(rows[1].removeRight, '× 的右缘不早于名字右缘').toBeGreaterThanOrEqual(rows[1].nameRight - 1)
  for (const row of rows) {
    if (row.readLeft !== null) {
      expect(row.readLeft, `选中 check 时 ${row.order + 1} 行的读按钮在右边`).toBeGreaterThanOrEqual(
        row.nameRight - 1,
      )
    }
  }

  await page.locator(node('time')).click()
  rows = await measureWorkflowRows(page)
  expect(
    rows.every((row) => row.readLeft === null && row.removeLeft === null),
    '首节点没有上游 / time 不可删',
  ).toBe(true)
})

test('序号自动重算：改名 / 拖拽后仍是 n + 名字；落盘 name 不带编号', async ({ page }) => {
  await openEditor(page)
  const labels = async () => (await measureWorkflowRows(page)).map((row) => row.labelKey)
  expect(await labels()).toEqual(['1time', '2check', '3extra', '4output'])

  await page.locator(node('check')).click()
  await page.locator('[data-node-name]').fill('RENAMED')
  await expect.poll(labels, '改名后序号跟着更新').toEqual(['1time', '2RENAMED', '3extra', '4output'])
  await saveCard(page)
  let saved = await storedCard(page)
  expect(saved.chain.find((item) => item.id === 'check').name).toBe('RENAMED')
  expect(
    saved.chain.every((node) => !/^\s*\d/.test(node.name)),
    'node.name 里不许带序号',
  ).toBe(true)

  // 拖拽换序：extra 拖到 check 前面 ⇒ 序号重算，名字不变
  await dragRow(page, dragSource('extra'), node('check'), 'before')
  expect(await labels()).toEqual(['1time', '2extra', '3RENAMED', '4output'])
  await saveCard(page)
  saved = await storedCard(page)
  expect(saved.chain.map((item) => item.name)).toEqual(['time', 'extra', 'RENAMED', 'output'])
  expect(
    saved.chain.every((node) => !/^\s*\d/.test(node.name)),
    '拖拽后 node.name 也不带序号',
  ).toBe(true)
})

test('细条宽度固定且 ≤152：拖左栏 / 右栏分隔条都不改变细条宽度', async ({ page }) => {
  await openEditor(page)
  const before = await widthOf(page, STRIP)
  expect(before).toBeGreaterThan(0)
  expect(before, '细条必须收窄到 152px 以内（验收后修：168 → 150）').toBeLessThanOrEqual(152)

  await dragSplitter(page, 'left', 60)
  expect(await widthOf(page, STRIP), '拖左栏不动细条').toBe(before)
  await dragSplitter(page, 'right', -60)
  expect(await widthOf(page, STRIP), '拖右栏不动细条').toBe(before)
})

test('细条 ≤152px 仍装得下 5 个汉字的节点名 + 读 / ×（不截断、不溢出）', async ({ page }) => {
  await openEditor(page, fiveCharNameCard())
  expect(await widthOf(page, STRIP), '细条宽度上界').toBeLessThanOrEqual(152)

  // 选中 extra：check（5 个汉字的行）显示「读」，extra 行显示「×」——两种控件各在一条行上
  await page.locator(node('extra')).click()
  const rows = await measureWorkflowRows(page)
  const named = rows.find((row) => row.order === 1)
  expect(named, 'check 节点行').toBeDefined()
  expect(named.nameText, '5 个汉字的节点名逐字显示').toBe('五字节点名')

  // 名字没有触发省略号：内容宽度装得进元素；行也没有横向溢出
  expect(
    named.nameScrollWidth,
    `5 个汉字被截断：scrollWidth=${named.nameScrollWidth} / clientWidth=${named.nameClientWidth}`,
  ).toBeLessThanOrEqual(named.nameClientWidth + 1)
  for (const row of rows) {
    expect(
      row.rowScrollWidth,
      `第 ${row.order + 1} 行横向溢出：scrollWidth=${row.rowScrollWidth} / clientWidth=${row.rowClientWidth}`,
    ).toBeLessThanOrEqual(row.rowClientWidth + 1)
  }

  // 读 / × 都真的排在这一行里（不伸出细条右缘），也不压住名字
  const strip = await page.locator(STRIP).boundingBox()
  const checkRow = named
  const extraRow = rows.find((row) => row.order === 2)
  expect(checkRow.readLeft, 'check 是 extra 的上游 ⇒ 有读按钮').not.toBeNull()
  expect(extraRow.removeLeft, '所选 normal（extra）⇒ 有 ×').not.toBeNull()
  for (const [row, control] of [
    [checkRow, 'read'],
    [extraRow, 'remove'],
  ]) {
    const left = control === 'read' ? row.readLeft : row.removeLeft
    const right = control === 'read' ? row.readRight : row.removeRight
    expect(left, `第 ${row.order + 1} 行 ${control} 左缘`).not.toBeNull()
    expect(left, `第 ${row.order + 1} 行 ${control} 伸出细条左缘`).toBeGreaterThanOrEqual(strip.x - 1)
    expect(right, `第 ${row.order + 1} 行 ${control} 伸出细条右缘`).toBeLessThanOrEqual(
      strip.x + strip.width + 1,
    )
    expect(left, `第 ${row.order + 1} 行 ${control} 压住名字`).toBeGreaterThanOrEqual(row.nameRight - 1)
  }
})
