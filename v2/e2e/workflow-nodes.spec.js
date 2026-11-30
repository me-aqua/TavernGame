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
  return {
    ...base,
    chain: [
      makeNode('time', 'time', { reads: ['pr1'], writable: ['0'] }),
      makeNode('check', 'normal', { reads: ['1'], writable: ['2'] }),
      makeNode('extra', 'normal', { reads: ['pr1'], writable: ['1'] }),
      makeNode('output', 'output', { reads: ['pr1'], readsUpstream: ['check', 'extra'] }),
    ],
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

/**
 * 每一行的三段几何：行内容区左 / 右到节点按钮的距离（= 槽宽 + gap）、节点框、行宽。
 * 不要求实现给空槽挂钩子：空槽是否保留，用「节点离行内容区左右边距」量。
 */
async function measureWorkflowRows(page) {
  return page.evaluate(`(() => {
    const rows = [...document.querySelectorAll('[data-workflow-strip] [data-node-order]')]
    return rows.map((row) => {
      const node = row.querySelector('[data-node-id]')
      const read = row.querySelector('[data-read-upstream]')
      const remove = row.querySelector('[data-node-remove]')
      const style = getComputedStyle(row)
      const rowRect = row.getBoundingClientRect()
      const nodeRect = node.getBoundingClientRect()
      const contentLeft = rowRect.left + (parseFloat(style.paddingLeft) || 0)
      const contentRight = rowRect.right - (parseFloat(style.paddingRight) || 0)
      return {
        id: node.getAttribute('data-node-id'),
        selected: node.getAttribute('data-selected') === 'true',
        gap: parseFloat(style.columnGap) || 0,
        leftOffset: nodeRect.left - contentLeft,
        rightOffset: contentRight - nodeRect.right,
        nodeLeft: nodeRect.left,
        nodeWidth: nodeRect.width,
        readWidth: read === null ? null : read.getBoundingClientRect().width,
        removeWidth: remove === null ? null : remove.getBoundingClientRect().width,
        rowWidth: contentRight - contentLeft,
      }
    })
  })()`)
}

/** 小于 1px 的几何误差（浏览器亚像素） */
const closeEnough = (actual, expected, label) =>
  expect(Math.abs(actual - expected), `${label}：${actual} vs ${expected}`).toBeLessThanOrEqual(1)

/** 固定三槽：每行 = [读 A][节点 B][× A]；空槽仍占 A；B 与节点左缘不随选中变 */
async function expectFixedThreeSlots(page, label) {
  const rows = await measureWorkflowRows(page)
  expect(rows, `${label}：细条上四个节点行`).toHaveLength(4)

  const { gap } = rows[0]
  const slotSpan = rows[0].leftOffset // A + gap
  const nodeWidth = rows[0].nodeWidth
  const nodeLeft = rows[0].nodeLeft
  const slotWidth = slotSpan - gap // A

  expect(slotWidth, `${label}：读 / 删槽宽 A > 0`).toBeGreaterThan(0)
  for (const row of rows) {
    expect(row.leftOffset, `${label} ${row.id}：左槽宽 = A + gap`).toBeGreaterThan(0)
    closeEnough(row.leftOffset, slotSpan, `${label} ${row.id}：左槽宽`)
    closeEnough(row.rightOffset, slotSpan, `${label} ${row.id}：右槽宽`)
    closeEnough(row.nodeWidth, nodeWidth, `${label} ${row.id}：节点宽 B`)
    closeEnough(row.nodeLeft, nodeLeft, `${label} ${row.id}：节点左缘`)
    closeEnough(row.rowWidth, slotSpan * 2 + nodeWidth, `${label} ${row.id}：行宽 = A+gap+B+gap+A`)
    // 按钮在槽里（槽宽由左右偏移量出；× 是 24px 的 icon，读 chip 30px，都可以小于等于 A）
    if (row.readWidth !== null) {
      expect(row.readWidth, `${label} ${row.id}：读按钮要装进左槽`).toBeLessThanOrEqual(slotWidth + 1)
    }
    if (row.removeWidth !== null) {
      expect(row.removeWidth, `${label} ${row.id}：× 要装进右槽`).toBeLessThanOrEqual(slotWidth + 1)
    }
  }
  return rows
}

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
    const node = document.querySelector(${JSON.stringify(node('check'))}).getBoundingClientRect()
    const remove = document.querySelector('[data-node-remove="check"]').getBoundingClientRect()
    return { nodeRight: node.right, removeLeft: remove.left, nodeTop: node.top, nodeBottom: node.bottom, removeTop: remove.top, removeBottom: remove.bottom }
  })()`)
  expect(geometry.removeLeft, '× 要在所选节点右边').toBeGreaterThanOrEqual(geometry.nodeRight - 1)
  expect(geometry.removeTop, '× 与节点同一行').toBeLessThan(geometry.nodeBottom)
  expect(geometry.removeBottom).toBeGreaterThan(geometry.nodeTop)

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

test('上游读按钮：在节点左边、只长在所选节点前面；没选中全都没有；点它不改选中', async ({ page }) => {
  await openEditor(page)

  await expect(page.locator('[data-read-upstream]'), '没选中节点 ⇒ 一个读按钮都没有').toHaveCount(0)

  await page.locator(node('output')).click()
  await expect(page.locator('[data-read-upstream]'), '选中输出节点 ⇒ 三个上游各一颗').toHaveCount(3)
  for (const id of ['time', 'check', 'extra']) {
    const read = page.locator(`[data-read-upstream][data-upstream-id="${id}"]`)
    await expect(read).toHaveCount(1)
    const geometry = await page.evaluate(`(() => {
      const node = document.querySelector(${JSON.stringify(node(id))}).getBoundingClientRect()
      const read = document.querySelector('[data-read-upstream][data-upstream-id="${id}"]').getBoundingClientRect()
      return { nodeLeft: node.left, readRight: read.right, nodeTop: node.top, nodeBottom: node.bottom, readTop: read.top, readBottom: read.bottom }
    })()`)
    expect(geometry.readRight, `读按钮要在 ${id} 这个节点左边`).toBeLessThanOrEqual(geometry.nodeLeft + 1)
    expect(geometry.readTop, `读按钮与 ${id} 同一行`).toBeLessThan(geometry.nodeBottom)
    expect(geometry.readBottom).toBeGreaterThan(geometry.nodeTop)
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

test('固定三槽：[读][节点][×] 的槽宽 / 节点框不随选中变化（§4）', async ({ page }) => {
  await openEditor(page)
  const unselected = await expectFixedThreeSlots(page, '未选中的链')

  for (const [selectedId, removable] of [
    ['time', false],
    ['check', true],
    ['output', false],
  ]) {
    await page.locator(node(selectedId)).click()
    const rows = await expectFixedThreeSlots(page, `选中 ${selectedId}`)
    const selected = rows.find((row) => row.id === selectedId)
    expect(selected.selected, `${selectedId}：选中的那一行`).toBe(true)

    // 选中普通节点：× 出现且宽度 = A；time / output 没有 ×（空槽仍占 A）
    if (removable) {
      expect(selected.removeWidth, '选中 normal ⇒ × 出现').not.toBeNull()
      await expect(page.locator(`[data-node-remove="${selectedId}"]`)).toHaveCount(1)
    } else {
      expect(selected.removeWidth, `${selectedId} 不可删 ⇒ × 不渲染`).toBeNull()
    }

    // 与未选中那一跑逐行对照：节点框宽 / 左缘都不许因为选中而变
    for (const row of rows) {
      const baseline = unselected.find((item) => item.id === row.id)
      closeEnough(row.nodeWidth, baseline.nodeWidth, `选中 ${selectedId} 后 ${row.id} 节点宽`)
      closeEnough(row.nodeLeft, baseline.nodeLeft, `选中 ${selectedId} 后 ${row.id} 节点左缘`)
    }
  }
})

test('细条宽度固定：拖左栏 / 右栏分隔条都不改变细条宽度', async ({ page }) => {
  await openEditor(page)
  const before = await widthOf(page, STRIP)
  expect(before).toBeGreaterThan(0)

  await dragSplitter(page, 'left', 60)
  expect(await widthOf(page, STRIP), '拖左栏不动细条').toBe(before)
  await dragSplitter(page, 'right', -60)
  expect(await widthOf(page, STRIP), '拖右栏不动细条').toBe(before)
})
