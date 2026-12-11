/**
 * 每轮详情（2026-12-11 定形：调试详情改为每轮单独展开）· 对话页。
 *
 * 旧行为是右上角一个 `[data-debug-toggle]` / `?debug=1`，一开就把整份存档所有回合的
 * trace 卡片全部塞进 DOM。这一份钉的是新口径：
 *   · 全局开关**不存在**；`?debug=1` 什么都不展开；
 *   · 有 trace 的已完成回合，在它自己的 `[data-turn-stats]` 行里挂
 *     `[data-turn-details-toggle][data-details-turn="N"]`，默认收起，文案 / `aria-expanded` / `data-on` 跟着翻面；
 *   · 生成中的回合在 `[data-generating]` 行里挂同一个按钮（`data-details-turn = save.turn + 1`），
 *     第一张 trace 之前就可见，展开后新到的 trace 实时出现；
 *   · 只有展开那一轮的 trace 进 DOM（收起 = 不在 DOM，不是 `display:none`）；
 *   · 当前回合完成时展开状态保留，下一回合默认收起；
 *   · 失败回合有自己的 `[data-failed-details-toggle]`，默认收起，与回合详情互不影响。
 *
 * 这一份**不用** `openStory(debug=true)`：那个选项是给「只想读 trace」的旧用例用的批量展开，
 * 这里要量的是按钮本身与默认状态，所以一律走普通打开 + 自己点。
 */
import { expect, test } from '@playwright/test'
import {
  boot,
  CJK,
  KEYS,
  makeCard,
  makeSave,
  MOCK_PRESET,
  openAiSse,
  openStory,
  slowMock,
  turnStatsRow,
} from './support/app.js'

const CARD_ID = 'c1'
const SAVE_ID = 's1'
const AT = '2026-12-11T00:00:00.000Z'
const COLLAPSED = '展开详情'
const EXPANDED = '收起详情'

const detailsToggle = (turn) => `[data-turn-details-toggle][data-details-turn="${turn}"]`
const statsToggle = (turn) => `${turnStatsRow(turn)} ${detailsToggle(turn)}`
const storyTrace = (selector = '') => `[data-story] [data-trace]${selector}`

/** 一条 trace 事件（形状与引擎落进 `save.events` 的一致） */
function traceEvent(nodeId, turn, nodeType = 'normal') {
  return {
    type: 'trace',
    text: nodeId,
    at: AT,
    detail: {
      nodeId,
      nodeName: nodeId,
      nodeType,
      presetId: 'p-mock',
      prompt: `PROMPT_${nodeId}`,
      thinking: '',
      toolCalls: [],
      attempts: [],
      output: '',
      usage: null,
      durationMs: 1,
      tps: null,
      turn,
    },
  }
}

/** 一条 turnStats 事件（详情按钮挂在它的那一行里） */
function statsEvent(turn) {
  return {
    type: 'turnStats',
    text: `turn ${turn}`,
    at: AT,
    detail: { turn, totalMs: 1, usage: null, tps: null },
  }
}

/** 一个已完成的回合：行动 → 逐节点 trace → 正文 → 合计行 */
function completedTurn(turn, action, nodeIds) {
  return [
    { type: 'action', text: action, at: AT },
    ...nodeIds.map((nodeId) => traceEvent(nodeId, turn, nodeId === 'output' ? 'output' : 'normal')),
    { type: 'narration', text: `NARR_${turn}_${action}`, at: AT },
    statsEvent(turn),
  ]
}

/** 两回合都有 trace 的存档：第 1 回合 time/check，第 2 回合 extra/output（节点名不重样） */
function twoTurnStorage({ turn = 2, secondNodes = ['extra', 'output'], events } = {}) {
  const card = makeCard()
  const save = makeSave(card, {
    id: SAVE_ID,
    turn,
    events: events ?? [
      ...completedTurn(1, 'act one', ['time', 'check']),
      ...completedTurn(2, 'act two', secondNodes),
    ],
  })
  return { [KEYS.cards]: [card], [KEYS.saves]: [save], [KEYS.presets]: [MOCK_PRESET] }
}

/** 真预设：请求会被 `page.route` 拦掉，不联外网 */
const REAL_PRESET = {
  ...slowMock(0),
  id: 'p-real',
  name: 'real',
  provider: 'openai-compatible',
  baseUrl: 'https://mock.invalid/v1',
  apiKey: 'test-key',
  model: 'fake-model',
}

/** 每个模型请求各停一道门：`release(i)` 放行第 i 个 */
async function stubGatedNodes(page, count) {
  const gates = Array.from({ length: count }, () => {
    let release
    const promise = new Promise((resolve) => {
      release = resolve
    })
    return { promise, release }
  })
  const requests = []
  await page.route('**/chat/completions', async (intercepted) => {
    const index = requests.length
    requests.push(index)
    await gates[index].promise
    try {
      await intercepted.fulfill({
        status: 200,
        headers: { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' },
        body: openAiSse([`TEXT_${index}`]),
      })
    } catch {
      // 回合被取消之后 fulfill 会失败：预期，不是产品错
    }
  })
  return { requests, release: (index) => gates[index].release() }
}

/** 生成中那一行的详情按钮 */
const generatingToggle = (turn) => `[data-generating] ${detailsToggle(turn)}`

/** 走一个回合，等它的终态（`[data-turn]` 到达这一轮 + 「停止」消失） */
async function playTurn(page, action, turn) {
  await page.locator('[data-action-input]').fill(action)
  await page.locator('[data-send]').click()
  await expect(page.locator('[data-turn]')).toHaveText(String(turn), { timeout: 15_000 })
  await expect(page.locator('[data-stop]')).toHaveCount(0)
}

/**
 * `[data-story]` 里几段 DOM 的先后（`compareDocumentPosition`，不是可见性）：
 * 返回 `[{ name, ok }]`，`ok = true` 表示「A 在 B 前面」。展开后 trace 段也一起量。
 */
async function storyOrder(page) {
  return page.evaluate(`(() => {
    const story = document.querySelector('[data-story]')
    const actions = [...story.querySelectorAll('[data-line="action"]')]
    const narrations = [...story.querySelectorAll('[data-line="narration"]')]
    const stats = (turn) => story.querySelector('[data-turn-stats][data-turn-stats-turn="' + turn + '"]')
    const traces = (turn) => [...story.querySelectorAll('[data-trace][data-trace-turn="' + turn + '"]')]
    const before = (a, b) =>
      Boolean(a && b && (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING))
    const rows = []
    for (const turn of [1, 2]) {
      rows.push({
        name: 'turn ' + turn + ': action -> stats',
        ok: before(actions[turn - 1], stats(turn)),
      })
      rows.push({
        name: 'turn ' + turn + ': stats -> narration',
        ok: before(stats(turn), narrations[turn - 1]),
      })
    }
    const turnOneTraces = traces(1)
    if (turnOneTraces.length > 0) {
      rows.push({ name: 'turn 1: stats -> first trace', ok: before(stats(1), turnOneTraces[0]) })
      rows.push({
        name: 'turn 1: last trace -> narration',
        ok: before(turnOneTraces[turnOneTraces.length - 1], narrations[0]),
      })
    }
    return rows
  })()`)
}

test.describe('每轮详情：默认收起，只展开点中的那一轮', () => {
  test('右上角没有全局调试开关；?debug=1 不再展开任何回合（含失败详情）', async ({ page }) => {
    const storage = twoTurnStorage()
    // 再挂一个失败回合：`?debug=1` 也不许把失败详情一起展开
    storage[KEYS.saves][0].failedTurn = {
      action: 'act failed',
      at: AT,
      error: { code: 'E_PROVIDER', message: '鉴权失败' },
      events: [traceEvent('extra', 3)],
      text: '',
    }
    await boot(page, { storage })
    await openStory(page, CARD_ID, SAVE_ID, { query: '?debug=1' })

    await expect(page.locator('[data-debug-toggle]'), '全局调试开关必须删掉').toHaveCount(0)
    await expect(page.locator('[data-trace]'), '?debug=1 不许再展开整份存档').toHaveCount(0)
    await expect(page.locator('[data-failed-turn]'), '?debug=1 不许展开失败详情').toHaveCount(0)
    await expect(page.locator('[data-failed-details-toggle]')).toHaveAttribute('data-on', 'false')
    await expect(page.locator('[data-turn-stats]')).toHaveCount(2)
    for (const turn of [1, 2]) {
      await expect(page.locator(statsToggle(turn))).toHaveAttribute('data-on', 'false')
      await expect(page.locator(statsToggle(turn))).toHaveAttribute('aria-expanded', 'false')
    }
  })

  test('有 trace 的回合各自一颗按钮：默认收起；点第 1 轮只出第 1 轮，点第 2 轮互不影响', async ({ page }) => {
    await boot(page, { storage: twoTurnStorage() })
    await openStory(page, CARD_ID, SAVE_ID)

    // 按钮用独立的 `data-details-turn`：页栏那颗 `[data-turn]` 必须仍是全页唯一（不许被详情按钮撞上）
    await expect(page.locator('[data-turn]'), '页栏的回合钩子必须唯一').toHaveCount(1)
    await expect(page.locator('[data-turn]')).toHaveText('2')

    // ① 两个已完成回合各一颗，都挂在**自己的**合计行里，默认收起
    await expect(page.locator('[data-turn-details-toggle]')).toHaveCount(2)
    for (const turn of [1, 2]) {
      const toggle = page.locator(statsToggle(turn))
      await expect(toggle, `第 ${turn} 回合的详情按钮不在它的 [data-turn-stats] 行里`).toHaveCount(1)
      await expect(toggle).toHaveAttribute('data-on', 'false')
      await expect(toggle).toHaveAttribute('aria-expanded', 'false')
      await expect(toggle).toHaveText(COLLAPSED)
    }
    await expect(page.locator('[data-trace]')).toHaveCount(0)

    // ② 点第 1 轮：按钮翻面，只出现第 1 轮的 trace
    await page.locator(statsToggle(1)).click()
    await expect(page.locator(statsToggle(1))).toHaveAttribute('data-on', 'true')
    await expect(page.locator(statsToggle(1))).toHaveAttribute('aria-expanded', 'true')
    await expect(page.locator(statsToggle(1))).toHaveText(EXPANDED)
    await expect(page.locator(storyTrace())).toHaveCount(2)
    await expect(page.locator(storyTrace('[data-trace-turn="1"]'))).toHaveCount(2)
    await expect(page.locator(storyTrace('[data-trace-turn="2"]')), '第 2 轮没点却展开了').toHaveCount(0)
    expect(
      await page
        .locator('[data-story] [data-trace]')
        .evaluateAll((elements) => elements.map((element) => element.getAttribute('data-trace-node'))),
      '第 1 轮的卡片必须是它自己的两个节点',
    ).toEqual(['time', 'check'])

    // ③ 点第 2 轮：两轮各自的卡片都在，数量不串
    await page.locator(statsToggle(2)).click()
    await expect(page.locator(storyTrace())).toHaveCount(4)
    await expect(page.locator(storyTrace('[data-trace-turn="1"]'))).toHaveCount(2)
    await expect(page.locator(storyTrace('[data-trace-turn="2"]'))).toHaveCount(2)
    expect(
      await page
        .locator(storyTrace('[data-trace-turn="2"]'))
        .evaluateAll((elements) => elements.map((element) => element.getAttribute('data-trace-node'))),
    ).toEqual(['extra', 'output'])

    // ④ 收起第 1 轮：只撤第 1 轮，第 2 轮原样
    await page.locator(statsToggle(1)).click()
    await expect(page.locator(statsToggle(1))).toHaveAttribute('data-on', 'false')
    await expect(page.locator(statsToggle(1))).toHaveText(COLLAPSED)
    await expect(page.locator(storyTrace()), '收起第 1 轮把第 2 轮也撤了').toHaveCount(2)
    await expect(page.locator(storyTrace('[data-trace-turn="1"]'))).toHaveCount(0)
    await expect(page.locator(storyTrace('[data-trace-turn="2"]'))).toHaveCount(2)
  })

  test('收起 = trace 卡片从 DOM 里整个消失（不是 display:none）', async ({ page }) => {
    await boot(page, { storage: twoTurnStorage() })
    await openStory(page, CARD_ID, SAVE_ID)

    const turnOne = page.locator(statsToggle(1))
    await expect(turnOne, '第 1 回合缺详情按钮').toHaveCount(1)
    await turnOne.click()
    await expect(page.locator(storyTrace())).toHaveCount(2)
    await page.locator(statsToggle(1)).click()
    await expect(page.locator(statsToggle(1))).toHaveAttribute('data-on', 'false')

    // 数量 0 就是「不在 DOM」；再补两条同义的读数：`data-trace` 的节点一个不剩、提示词记号也不在页面文本里
    expect(
      await page.evaluate(`document.querySelectorAll('[data-story] [data-trace]').length`),
      '收起的回合 trace 不许留在 DOM 里',
    ).toBe(0)
    await expect(page.getByText('PROMPT_time', { exact: false }), 'trace 的内容还留在 DOM 里').toHaveCount(0)
  })

  test('没有 trace 的已完成回合不挂详情按钮（按钮只属于真有读数的回合）', async ({ page }) => {
    await boot(page, {
      storage: twoTurnStorage({
        events: [
          ...completedTurn(1, 'act one', ['time', 'check']),
          // 第 2 回合只有行动 + 正文 + 合计，没有任何 trace
          { type: 'action', text: 'act two', at: AT },
          { type: 'narration', text: 'NARR_2_act two', at: AT },
          statsEvent(2),
        ],
      }),
    })
    await openStory(page, CARD_ID, SAVE_ID)

    await expect(page.locator(statsToggle(1))).toHaveCount(1)
    await expect(page.locator(statsToggle(2)), '没有 trace 的回合不该有详情按钮').toHaveCount(0)
  })

  test('展开状态不写盘：刷新回到全部收起', async ({ page }) => {
    await boot(page, { storage: twoTurnStorage() })
    await openStory(page, CARD_ID, SAVE_ID)
    for (const turn of [1, 2]) {
      await expect(page.locator(statsToggle(turn)), `第 ${turn} 回合缺详情按钮`).toHaveCount(1)
    }
    await page.locator(statsToggle(1)).click()
    await page.locator(statsToggle(2)).click()
    await expect(page.locator(storyTrace())).toHaveCount(4)

    await page.reload()
    await expect(page.locator('[data-page="play"]')).toBeVisible()
    await expect(page.locator(storyTrace()), '刷新后必须回到全部收起').toHaveCount(0)
    for (const turn of [1, 2]) {
      await expect(page.locator(statsToggle(turn))).toHaveAttribute('data-on', 'false')
    }
  })
})

test.describe('每轮详情：生成中的回合', () => {
  test('按钮在第一张 trace 之前就可见；展开后 trace 实时出现；完成后保持展开、下一轮默认收起', async ({
    page,
  }) => {
    const card = makeCard()
    const { requests, release } = await stubGatedNodes(page, 8)
    await boot(page, {
      storage: {
        [KEYS.cards]: [card],
        [KEYS.saves]: [makeSave(card)],
        [KEYS.presets]: [REAL_PRESET],
        [KEYS.settings]: { streaming: true },
      },
    })
    await openStory(page, CARD_ID, SAVE_ID)

    const input = page.locator('[data-action-input]')
    const send = page.locator('[data-send]')
    const generating = page.locator('[data-generating]')

    // ① 刚发送：生成行里已经有按钮（data-details-turn = save.turn + 1 = 1），且还没有任何 trace
    await input.fill('act one')
    await send.click()
    await expect(generating).toBeVisible()
    const turnOneToggle = page.locator(generatingToggle(1))
    await expect(turnOneToggle, '生成行里要有本轮详情按钮').toBeVisible()
    await expect(turnOneToggle).toHaveAttribute('data-on', 'false')
    await expect(turnOneToggle).toHaveAttribute('aria-expanded', 'false')
    await expect(turnOneToggle).toHaveText(COLLAPSED)
    await expect(page.locator('[data-trace]')).toHaveCount(0)

    // ② 点开：还没有 trace 也不报错；之后每到一个节点就实时多一张卡片
    await turnOneToggle.click()
    await expect(page.locator(generatingToggle(1))).toHaveAttribute('data-on', 'true')
    await expect(page.locator(generatingToggle(1))).toHaveAttribute('aria-expanded', 'true')
    await expect(page.locator(generatingToggle(1))).toHaveText(EXPANDED)
    await expect(page.locator('[data-trace]')).toHaveCount(0)

    for (let index = 0; index < 4; index += 1) {
      await expect.poll(() => requests.length, { timeout: 10_000 }).toBeGreaterThan(index)
      release(index)
      await expect(page.locator('[data-trace]'), `第 ${index + 1} 个节点到了`).toHaveCount(index + 1, {
        timeout: 10_000,
      })
    }
    await expect(page.locator('[data-trace][data-trace-turn="1"]')).toHaveCount(4)

    // ③ 回合完成：生成行撤掉，按钮回到第 1 回合的合计行里，**展开状态保留**
    await expect(page.locator('[data-turn]'), '第一回合成功').toHaveText('1', { timeout: 15_000 })
    await expect(generating).toHaveCount(0)
    await expect(page.locator(statsToggle(1))).toHaveAttribute('data-on', 'true')
    await expect(page.locator(statsToggle(1))).toHaveAttribute('aria-expanded', 'true')
    await expect(page.locator(storyTrace('[data-trace-turn="1"]'))).toHaveCount(4)

    // ④ 下一回合：生成行的按钮 data-details-turn = 2，默认收起；第 1 回合的卡片一个不少
    await input.fill('act two')
    await send.click()
    await expect(generating).toBeVisible()
    await expect(page.locator(generatingToggle(2)), '第二回合的按钮要带 data-details-turn=2').toBeVisible()
    await expect(page.locator(generatingToggle(2))).toHaveAttribute('data-on', 'false')
    await expect(page.locator(generatingToggle(2))).toHaveText(COLLAPSED)
    await expect(page.locator(storyTrace('[data-trace-turn="1"]')), '第 1 回合自己收起了').toHaveCount(4)

    // ⑤ 第二回合不点按钮就跑完：它的 trace 不进 DOM；第 1 回合仍然展开
    for (let index = 4; index < 8; index += 1) {
      await expect.poll(() => requests.length, { timeout: 10_000 }).toBeGreaterThan(index)
      release(index)
    }
    await expect(page.locator('[data-turn]'), '第二回合成功').toHaveText('2', { timeout: 15_000 })
    await expect(generating).toHaveCount(0)
    await expect(page.locator(statsToggle(2))).toHaveAttribute('data-on', 'false')
    await expect(
      page.locator(storyTrace('[data-trace-turn="2"]')),
      '没展开的第 2 回合 trace 进了 DOM',
    ).toHaveCount(0)
    await expect(page.locator(storyTrace('[data-trace-turn="1"]'))).toHaveCount(4)
  })
})

test.describe('每轮详情：回退重发后清掉过期的展开状态', () => {
  test('展开第 3 轮后改第 2 轮重发：新跑出的第 3 轮必须默认收起（旧的展开不许留下）', async ({ page }) => {
    const card = makeCard()
    await boot(page, {
      storage: {
        [KEYS.cards]: [card],
        [KEYS.saves]: [makeSave(card)],
        [KEYS.presets]: [MOCK_PRESET],
      },
    })
    await openStory(page, CARD_ID, SAVE_ID)
    await playTurn(page, 'act one', 1)
    await playTurn(page, 'act two', 2)
    await playTurn(page, 'act three', 3)

    // 只展开第 3 轮：它的 trace 进 DOM，第 1 / 2 轮仍然收起
    await page.locator(statsToggle(3)).click()
    await expect(page.locator(statsToggle(3))).toHaveAttribute('data-on', 'true')
    await expect(page.locator('[data-trace][data-trace-turn="3"]')).toHaveCount(4)
    await expect(page.locator('[data-trace][data-trace-turn="1"]')).toHaveCount(0)

    // 改第 2 轮并重发：先倒回第 2 轮行动前（第 3 轮被截掉），再覆盖式重跑第 2 轮
    await page.locator('[data-action-edit]').nth(1).click()
    await expect(page.locator('[data-action-edit-input]')).toHaveValue('act two')
    await page.locator('[data-action-edit-input]').fill('act two edited')
    await page.locator('[data-action-resend]').click()
    await expect(page.locator('[data-edit-warning]')).toBeVisible()
    await page.locator('[data-edit-warning] [data-confirm-ok]').click()
    await expect(page.locator('[data-edit-warning]')).toHaveCount(0)
    await expect(page.locator('[data-turn]')).toHaveText('2', { timeout: 15_000 })
    await expect(page.locator('[data-stop]')).toHaveCount(0)
    await expect(
      page.locator('[data-trace][data-trace-turn="3"]'),
      '重发后旧的第 3 轮必须整轮消失',
    ).toHaveCount(0)

    // 再跑一个新的第 3 轮：旧第 3 轮的展开状态已经被剪掉 ⇒ 新第 3 轮默认收起
    await playTurn(page, 'act three again', 3)
    const newTurn = page.locator(statsToggle(3))
    await expect(newTurn, '新第 3 轮应当有详情按钮').toHaveCount(1)
    await expect(newTurn, '过期的展开状态没被剪掉：新第 3 轮自动展开了').toHaveAttribute('data-on', 'false')
    await expect(newTurn).toHaveAttribute('aria-expanded', 'false')
    await expect(newTurn).toHaveText(COLLAPSED)
    await expect(page.locator('[data-trace]'), '新第 3 轮收起时一张 trace 都不许有').toHaveCount(0)
  })
})

test.describe('每轮详情：失败回合', () => {
  test('失败回合有自己的详情按钮，默认收起；展开才画详情，且不影响回合详情', async ({ page }) => {
    const card = makeCard()
    const save = makeSave(card, {
      id: SAVE_ID,
      turn: 1,
      events: completedTurn(1, 'past action', ['time', 'check']),
      failedTurn: {
        action: 'act failed',
        at: AT,
        error: { code: 'E_PROVIDER', message: '鉴权失败', nextStep: '去设置里检查 Key' },
        events: [traceEvent('output', 2, 'output')],
        text: 'PARTIAL_TEXT',
      },
    })
    await boot(page, {
      storage: { [KEYS.cards]: [card], [KEYS.saves]: [save], [KEYS.presets]: [MOCK_PRESET] },
    })
    await openStory(page, CARD_ID, SAVE_ID)

    // ① 默认收起：失败卡不画、也没有全局开关
    const failedToggle = page.locator('[data-failed-details-toggle]')
    await expect(failedToggle, '失败回合要有自己的详情按钮').toHaveCount(1)
    await expect(failedToggle).toHaveAttribute('data-on', 'false')
    await expect(failedToggle).toHaveAttribute('aria-expanded', 'false')
    await expect(failedToggle).toHaveText(COLLAPSED)
    await expect(page.locator('[data-failed-turn]')).toHaveCount(0)
    await expect(page.locator('[data-debug-toggle]')).toHaveCount(0)
    await expect(page.locator(storyTrace())).toHaveCount(0)

    // ② 展开失败详情：失败卡与它的 trace 出现，故事流里的回合详情仍然收起
    await failedToggle.click()
    await expect(page.locator('[data-failed-details-toggle]')).toHaveAttribute('data-on', 'true')
    await expect(page.locator('[data-failed-details-toggle]')).toHaveText(EXPANDED)
    await expect(page.locator('[data-failed-turn]')).toHaveCount(1)
    await expect(page.locator('[data-failed-action]')).toHaveText('act failed')
    await expect(page.locator('[data-failed-error]')).toContainText('E_PROVIDER')
    await expect(page.locator('[data-failed-error]')).toContainText('鉴权失败')
    await expect(page.locator('[data-failed-error]')).toHaveText(CJK)
    await expect(page.locator('[data-failed-next]')).toHaveText('去设置里检查 Key')
    await expect(page.locator('[data-failed-text]')).toHaveText('PARTIAL_TEXT')
    await expect(page.locator('[data-failed-turn] [data-trace]')).toHaveCount(1)
    await expect(page.locator(storyTrace()), '失败详情把故事流的回合也展开了').toHaveCount(0)

    // ③ 再展开第 1 回合：故事流 trace 出现，失败卡原样还在
    await page.locator(statsToggle(1)).click()
    await expect(page.locator(storyTrace())).toHaveCount(2)
    await expect(page.locator('[data-failed-turn]')).toHaveCount(1)
  })
})

test.describe('每轮详情：行序', () => {
  /** 跑两轮（两轮都有 trace 与合计行），用于量 `[data-story]` 里的 DOM 先后 */
  async function twoPlayedTurns(page) {
    const card = makeCard()
    await boot(page, {
      storage: {
        [KEYS.cards]: [card],
        [KEYS.saves]: [makeSave(card)],
        [KEYS.presets]: [MOCK_PRESET],
      },
    })
    await openStory(page, CARD_ID, SAVE_ID)
    await playTurn(page, 'act one', 1)
    await playTurn(page, 'act two', 2)
    await expect(page.locator('[data-line="narration"]')).toHaveCount(2)
    await expect(page.locator('[data-turn-stats]')).toHaveCount(2)
  }

  test('收起时：行动 → 合计行 → 正文（第 1、2 轮都要）', async ({ page }) => {
    await twoPlayedTurns(page)
    const collapsed = await storyOrder(page)
    expect(
      collapsed.filter((row) => !row.ok).map((row) => row.name),
      '收起时这些段的 DOM 顺序反了',
    ).toEqual([])
  })

  test('展开第 1 轮：行动 → 合计行 → trace 卡片 → 正文（trace 不许跑到合计行上面）', async ({ page }) => {
    await twoPlayedTurns(page)
    await page.locator(statsToggle(1)).click()
    await expect(page.locator('[data-trace][data-trace-turn="1"]')).toHaveCount(4)

    const expanded = await storyOrder(page)
    expect(
      expanded.filter((row) => !row.ok).map((row) => row.name),
      '展开后这些段的 DOM 顺序反了',
    ).toEqual([])
  })
})
