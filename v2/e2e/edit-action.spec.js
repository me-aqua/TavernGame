/**
 * 回退 / 编辑中间行动（阶段4补充契约 §7；组长 2026-11-29 13:4x 更正：**编辑在故事流里就地展开**）。
 *
 * 口径（与 `.team/test/2026-11-29/契约-回退编辑与权限三态视觉.md` 同一份）：
 *   · 每条 `action` 那一格旁边一颗 `[data-action-edit]`；
 *   · 点它 ⇒ **那一格就地**变成 `[data-action-edit-input]`（textarea，值 = 行动原文）
 *     + `[data-action-resend]` / `[data-action-cancel]`；
 *   · **底部输入区 `[data-action-input]` 不参与编辑**（点编辑 / 改字 / 取消，它都不许被填）；
 *   · `[data-action-cancel]` ⇒ 还原原文、不弹警告、盘上 `tg2.saves` 原始字符串逐字不变；
 *   · `[data-action-resend]` ⇒ 先弹 `[data-edit-warning]`（「此轮之后的所有游戏记录都会被清除」）；
 *     警告上取消 ⇒ 编辑态保留、盘上不动；警告上确认 ⇒ 恢复行动前快照、截断之后的历史、覆盖式重跑。
 *
 * 快照形状（契约 §7）：`save.snapshots = [{ turn, tree, eventCount }]`，`eventCount` = 行动前
 * `events.length`。旧存档没有这一格 ⇒ 编辑按钮 `disabled` + 中文 `title` 提示。
 *
 * mock 提供方的正文逐字可断言（契约 §7）：`[mock] turn <n>: <action>` —— 所以「重跑的是第 N 轮、
 * 用的是新行动」不用读内部状态，直接读最后一条叙事。
 *
 * ⚠️ 这一份**不用底部发送**（`[data-send]`）：编辑态的重发是 `[data-action-resend]`。
 *
 * 编辑框几何（组长 2026-11-29 14:2x 更正）：**整行宽**（≥ 行动行内宽 - 2px）、**没有左右正边距**、
 * `min-height ≥ 110` —— 不用「比行窄 + 左右留白的嵌入式卡片」那一版。
 */
import { expect, test } from '@playwright/test'
import {
  CJK,
  KEYS,
  MOCK_PRESET,
  boot,
  makeCard,
  makeSave,
  openStory,
  readRaw,
  readStorage,
} from './support/app.js'

const CARD_ID = 'c1'
const SAVE_ID = 's1'
/** 夹具卡的节点 id（链顺序）：time → check → extra → output */
const NODE_IDS = ['time', 'check', 'extra', 'output']
const ACTIONS = ['act one', 'act two', 'act three']

/** mock 提供方这一回合的正文（CONTRACT §7，逐字可断言） */
const mockNarration = (turn, action) => `[mock] turn ${turn}: ${action}`

/** 盘上第一份存档（本票的种子只有一份） */
async function storedSave(page) {
  return (await readStorage(page, KEYS.saves))[0]
}

/** 走一个回合，等它的终态：`[data-turn]` = 回合数 + 「停止」已消失 */
async function playTurn(page, action, turn) {
  await page.locator('[data-action-input]').fill(action)
  await page.locator('[data-send]').click()
  await expect(page.locator('[data-turn]')).toHaveText(String(turn), { timeout: 15_000 })
  await expect(page.locator('[data-stop]')).toHaveCount(0)
}

/**
 * 一份「已经跑过 N 轮」的存档：事件流与 `save.events` 同形（action → 每节点一条 trace →
 * narration → turnStats），快照按契约 §7 存**行动前**的 `{ turn, tree, eventCount }`。
 *
 * 树跟着 mock 的写入往前挪（时间 +1 天、`1` 被写成 `mock-t<n>`），与真跑出来的形状一致。
 */
function historySave(turns) {
  const card = makeCard()
  const save = makeSave(card)
  const events = []
  const snapshots = []
  let tree = JSON.parse(JSON.stringify(save.tree))
  for (let turn = 1; turn <= turns; turn += 1) {
    const action = ACTIONS[turn - 1]
    const at = `2026-01-0${turn}T00:00:00.000Z`
    snapshots.push({ turn, tree: JSON.parse(JSON.stringify(tree)), eventCount: events.length })
    events.push({ type: 'action', text: action, at })
    for (const nodeId of NODE_IDS) {
      const nodeType = nodeId === 'output' ? 'output' : nodeId === 'time' ? 'time' : 'normal'
      events.push({
        type: 'trace',
        text: nodeId,
        at,
        detail: {
          nodeId,
          nodeName: nodeId,
          nodeType,
          presetId: MOCK_PRESET.id,
          prompt: '',
          thinking: '',
          toolCalls: [],
          attempts: [],
          output: '',
          usage: null,
          durationMs: 1,
          tps: null,
          turn,
        },
      })
    }
    events.push({ type: 'narration', text: mockNarration(turn, action), at })
    events.push({
      type: 'turnStats',
      text: `turn ${turn}`,
      at,
      detail: { turn, totalMs: 1, usage: null, tps: null },
    })
    tree = { ...tree, 1: `mock-t${turn}`, 0: { ...tree[0], day: tree[0].day + 1 } }
  }
  return { ...save, turn: turns, tree, events, snapshots }
}

/** 种一份存档（卡 / 预设 / 存档三个键；不开示例卡） */
function seeded(save) {
  return {
    [KEYS.cards]: [JSON.parse(JSON.stringify(save.cardSnapshot))],
    [KEYS.presets]: [MOCK_PRESET],
    [KEYS.saves]: [save],
  }
}

/** 故事流里行动 / 叙事的逐条文本 */
const actions = (page) => page.locator('[data-line="action"]')
const narrations = (page) => page.locator('[data-line="narration"]')

test('就地编辑：取消不动盘；重发先弹警告（取消保编辑态）；确认后只留新行动与新叙事，data-turn 回到 1', async ({
  page,
}) => {
  const card = makeCard()
  await boot(page, {
    storage: { [KEYS.cards]: [card], [KEYS.presets]: [MOCK_PRESET], [KEYS.saves]: [makeSave(card)] },
  })
  await openStory(page, CARD_ID, SAVE_ID)
  await playTurn(page, 'act one', 1)
  await playTurn(page, 'act two', 2)

  // 每条行动一颗编辑按钮；真跑出来的存档自带每一轮的快照（不靠种子伪造）
  await expect(actions(page)).toHaveCount(2)
  await expect(page.locator('[data-action-edit]')).toHaveCount(2)
  const played = await storedSave(page)
  expect(
    played.snapshots?.map((snapshot) => snapshot.turn),
    '跑过的回合都要有行动前快照',
  ).toEqual([1, 2])
  for (const snapshot of played.snapshots ?? []) {
    expect(typeof snapshot.eventCount, '快照要记行动前的 events.length').toBe('number')
    expect(typeof snapshot.tree, '快照要存行动前的状态树').toBe('object')
  }
  const before = await readRaw(page, KEYS.saves)

  // 点「编辑」⇒ 那一格就地变 textarea（值 = 行动原文），底部输入区一个字符都不碰
  await page.locator('[data-action-edit]').first().click()
  const editor = page.locator('[data-action-edit-input]')
  await expect(editor).toHaveCount(1)
  await expect(editor).toHaveValue('act one')
  expect(await editor.evaluate((el) => el.tagName), '就地编辑器是 textarea').toBe('TEXTAREA')
  await expect(page.locator('[data-action-resend]')).toHaveCount(1)
  await expect(page.locator('[data-action-cancel]')).toHaveCount(1)
  await expect(page.locator('[data-action-input]'), '底部输入区不参与编辑').toHaveValue('')

  // 取消：还原原文、不弹警告、盘上逐字不变
  await page.locator('[data-action-edit-input]').fill('act one abandoned')
  await page.locator('[data-action-cancel]').click()
  await expect(page.locator('[data-action-edit-input]')).toHaveCount(0)
  await expect(page.locator('[data-edit-warning]')).toHaveCount(0)
  await expect(actions(page)).toHaveText(['act one', 'act two'])
  await expect(page.locator('[data-action-edit]')).toHaveCount(2)
  expect(await readRaw(page, KEYS.saves), '取消编辑不改盘上一个字节').toBe(before)

  // 再编辑、改字、重发 ⇒ 先弹警告（此时还什么都没截断）
  await page.locator('[data-action-edit]').first().click()
  await page.locator('[data-action-edit-input]').fill('act one edited')
  await page.locator('[data-action-resend]').click()
  const warning = page.locator('[data-edit-warning]')
  await expect(warning).toBeVisible()
  await expect(warning).toHaveText(/此轮之后的所有游戏记录都会被清除/)
  await expect(page.locator('[data-turn]')).toHaveText('2')
  expect(await readRaw(page, KEYS.saves), '弹警告时还没动盘').toBe(before)

  // 警告上取消：编辑态保留（刚改的字还在）、盘上不动、不重跑
  await warning.locator('[data-confirm-cancel]').click()
  await expect(page.locator('[data-edit-warning]')).toHaveCount(0)
  await expect(page.locator('[data-action-edit-input]')).toHaveValue('act one edited')
  await expect(page.locator('[data-action-resend]')).toHaveCount(1)
  await expect(page.locator('[data-turn]')).toHaveText('2')
  expect(await readRaw(page, KEYS.saves)).toBe(before)

  // 再重发、这次确认 ⇒ 恢复第 1 轮行动前快照、截断第 2 轮、覆盖式重跑
  await page.locator('[data-action-resend]').click()
  await expect(page.locator('[data-edit-warning]')).toBeVisible()
  await page.locator('[data-edit-warning] [data-confirm-ok]').click()
  await expect
    .poll(
      async () => {
        const save = await storedSave(page)
        return {
          turn: save.turn,
          actions: save.events.filter((event) => event.type === 'action').map((event) => event.text),
          snapshots: (save.snapshots ?? []).map((snapshot) => snapshot.turn),
        }
      },
      { timeout: 15_000 },
    )
    .toEqual({ turn: 1, actions: ['act one edited'], snapshots: [1] })

  await expect(page.locator('[data-edit-warning]')).toHaveCount(0)
  await expect(page.locator('[data-turn]'), 'data-turn 跟着回到重跑的那一轮').toHaveText('1')
  await expect(actions(page)).toHaveText(['act one edited'])
  await expect(narrations(page)).toHaveText([mockNarration(1, 'act one edited')])
  await expect(page.locator('[data-action-edit]')).toHaveCount(1)
  await expect(page.locator('[data-action-edit-input]')).toHaveCount(0)
  await expect(page.locator('[data-action-input]'), '重跑完底部输入区仍是空的').toHaveValue('')
  // 后来那一回合的行动 / 叙事一个字都不留（盘上与界面都看一遍）
  expect(await storedSave(page).then((save) => save.events.map((event) => event.text))).not.toContain(
    'act two',
  )
})

test('快照存档：编辑第 1 轮 ⇒ 第 2 / 3 轮的历史全部丢弃，data-turn 回到 1，快照只剩第 1 轮', async ({
  page,
}) => {
  const save = historySave(3)
  await boot(page, { storage: seeded(save) })
  await openStory(page, CARD_ID, SAVE_ID)
  await expect(actions(page)).toHaveText(ACTIONS)
  await expect(page.locator('[data-action-edit]')).toHaveCount(3)

  // 第 1 轮那颗编辑按钮：就地展开、回填原文，底部输入区不参与
  await page.locator('[data-action-edit]').first().click()
  await expect(page.locator('[data-action-edit-input]')).toHaveValue('act one')
  await expect(page.locator('[data-action-input]')).toHaveValue('')
  await page.locator('[data-action-edit-input]').fill('act one edited')
  await page.locator('[data-action-resend]').click()
  await expect(page.locator('[data-edit-warning]')).toHaveText(/此轮之后的所有游戏记录都会被清除/)
  await page.locator('[data-edit-warning] [data-confirm-ok]').click()

  await expect
    .poll(
      async () => {
        const stored = await storedSave(page)
        return {
          turn: stored.turn,
          actions: stored.events.filter((event) => event.type === 'action').map((event) => event.text),
          narrations: stored.events.filter((event) => event.type === 'narration').map((event) => event.text),
          snapshots: (stored.snapshots ?? []).map((snapshot) => snapshot.turn),
        }
      },
      { timeout: 15_000 },
    )
    .toEqual({
      turn: 1,
      actions: ['act one edited'],
      narrations: [mockNarration(1, 'act one edited')],
      snapshots: [1],
    })

  await expect(page.locator('[data-turn]')).toHaveText('1')
  await expect(actions(page)).toHaveText(['act one edited'])
  await expect(narrations(page)).toHaveText([mockNarration(1, 'act one edited')])
  await expect(page.locator('[data-action-edit]')).toHaveCount(1)
  // 第 2 / 3 轮的行动与叙事都不在故事流里
  await expect(page.locator('[data-line]', { hasText: 'act two' })).toHaveCount(0)
  await expect(page.locator('[data-line]', { hasText: 'act three' })).toHaveCount(0)
  await expect(page.locator('[data-action-input]')).toHaveValue('')
})

test('快照存档：编辑第 2 轮 ⇒ 第 1 轮保留、第 3 轮丢弃，data-turn = 2，快照剩 [1, 2]', async ({ page }) => {
  const save = historySave(3)
  await boot(page, { storage: seeded(save) })
  await openStory(page, CARD_ID, SAVE_ID)
  await expect(actions(page)).toHaveText(ACTIONS)
  await expect(page.locator('[data-action-edit]')).toHaveCount(3)

  // 第 2 轮那颗编辑按钮（DOM 顺序 = 回合顺序）：就地回填的是第 2 轮的行动
  await page.locator('[data-action-edit]').nth(1).click()
  await expect(page.locator('[data-action-edit-input]')).toHaveValue('act two')
  await expect(page.locator('[data-action-input]')).toHaveValue('')
  await page.locator('[data-action-edit-input]').fill('act two edited')
  await page.locator('[data-action-resend]').click()
  await expect(page.locator('[data-edit-warning]')).toHaveText(/此轮之后的所有游戏记录都会被清除/)
  await page.locator('[data-edit-warning] [data-confirm-ok]').click()

  await expect
    .poll(
      async () => {
        const stored = await storedSave(page)
        return {
          turn: stored.turn,
          actions: stored.events.filter((event) => event.type === 'action').map((event) => event.text),
          narrations: stored.events.filter((event) => event.type === 'narration').map((event) => event.text),
          snapshots: (stored.snapshots ?? []).map((snapshot) => snapshot.turn),
        }
      },
      { timeout: 15_000 },
    )
    .toEqual({
      turn: 2,
      actions: ['act one', 'act two edited'],
      narrations: [mockNarration(1, 'act one'), mockNarration(2, 'act two edited')],
      snapshots: [1, 2],
    })

  await expect(page.locator('[data-turn]')).toHaveText('2')
  await expect(actions(page)).toHaveText(['act one', 'act two edited'])
  await expect(narrations(page)).toHaveText([mockNarration(1, 'act one'), mockNarration(2, 'act two edited')])
  await expect(page.locator('[data-action-edit]')).toHaveCount(2)
  // 第 3 轮的行动与叙事都不在故事流里
  await expect(page.locator('[data-line]', { hasText: 'act three' })).toHaveCount(0)
  await expect(page.locator('[data-action-input]')).toHaveValue('')
})

test('就地编辑框几何：整行宽（≥ 行内宽 - 2px）、没有左右正边距、min-height ≥ 110', async ({ page }) => {
  const save = historySave(2)
  await boot(page, { storage: seeded(save) })
  await openStory(page, CARD_ID, SAVE_ID)
  await page.locator('[data-action-edit]').first().click()
  await expect(page.locator('[data-action-edit-input]')).toHaveCount(1)

  const geometry = await page.evaluate(`(() => {
    const input = document.querySelector('[data-action-edit-input]')
    if (!input) return { missing: 'input' }
    const row = input.closest('[data-line="action"]')
    if (!row) return { missing: 'row' }
    const style = getComputedStyle(input)
    const rowStyle = getComputedStyle(row)
    const rowBox = row.getBoundingClientRect()
    const inner =
      rowBox.width -
      parseFloat(rowStyle.borderLeftWidth) -
      parseFloat(rowStyle.borderRightWidth) -
      parseFloat(rowStyle.paddingLeft) -
      parseFloat(rowStyle.paddingRight)
    return {
      width: input.getBoundingClientRect().width,
      inner,
      marginLeft: parseFloat(style.marginLeft) || 0,
      marginRight: parseFloat(style.marginRight) || 0,
      minHeight: parseFloat(style.minHeight) || 0,
    }
  })()`)

  expect(geometry.missing, '编辑框或它所在的行不存在').toBeUndefined()
  expect(geometry.width, '编辑框不是整行宽（比行内宽窄出 2px 以上）').toBeGreaterThanOrEqual(
    geometry.inner - 2,
  )
  expect(geometry.marginLeft, '编辑框有左正边距（不是整行宽）').toBeLessThanOrEqual(0)
  expect(geometry.marginRight, '编辑框有右正边距（不是整行宽）').toBeLessThanOrEqual(0)
  expect(geometry.minHeight, '编辑框最小高度不足 110').toBeGreaterThanOrEqual(110)
  await expect(page.locator('[data-action-input]'), '底部输入区不参与编辑').toHaveValue('')
})

test('旧存档没有 snapshots：编辑按钮 disabled + 中文提示，点了（哪怕合成了 click）什么都不发生', async ({
  page,
}) => {
  const save = historySave(2)
  delete save.snapshots
  await boot(page, { storage: seeded(save) })
  await openStory(page, CARD_ID, SAVE_ID)
  await expect(actions(page)).toHaveText(['act one', 'act two'])
  const before = await readRaw(page, KEYS.saves)

  const buttons = page.locator('[data-action-edit]')
  await expect(buttons, '旧存档的每条行动仍渲染编辑入口').toHaveCount(2)
  for (const button of await buttons.all()) {
    await expect(button, '没有快照 ⇒ 编辑禁用').toBeDisabled()
    expect(await button.getAttribute('title'), '禁用时要有中文提示').toMatch(CJK)
  }

  // 合成 click 也不许开编辑态（按钮真的挂了守卫，不只是变灰）
  await buttons.first().dispatchEvent('click')
  await expect(page.locator('[data-action-edit-input]')).toHaveCount(0)
  await expect(page.locator('[data-edit-warning]')).toHaveCount(0)
  await expect(page.locator('[data-action-input]')).toHaveValue('')
  await expect(page.locator('[data-turn]')).toHaveText('2')
  expect(await readRaw(page, KEYS.saves), '点禁用按钮不动盘').toBe(before)
})
