/**
 * 对话页（CONTRACT §8.3）—— 老板 2026-11-25 的新口径：
 *
 *   ① **没有封面、没有开始按钮**：打开存档直接看见故事流，第一段是「开场」那块提示词的**正文**；
 *   ② 消息里只有输入框 + `[data-send]`；
 *   ③ 调试读数**内联在故事流里**（右侧面板与 `[data-turn-ms]` 表头都已删除）：
 *      默认 = 只剩故事 + 每回合一行合计 `[data-turn-stats]`（回合 / 总 token / 总耗时 / t/s）；
 *      点某一轮自己的 `[data-turn-details-toggle]` = 只展开那一轮，每个节点一张 `[data-trace]` 卡片
 *      （提示词 / 思考 / 工具 / 输出 / token / t/s / 耗时 / 预设）。2026-12-11 起**没有全局开关**，
 *      `?debug=1` 也不再展开任何东西。
 *
 * 为什么单独一份：这三条都是「界面在不在」的事，单测看不见；而 trace 卡片是**唯一**
 * 能看见「这一步到底用了哪个预设 / 拼了什么提示词」的地方 —— 它的每轮展开、以及
 * **加载旧存档后再点那一轮也要补出历史回合**（读数落在 `save.events`，不是内存里那一回合），
 * 都必须能翻面。
 *
 * 🔴 这一份**不用 `playTurn(page, action, n)`**：`n` 数的是「故事流里正文的条数」，
 *    而「开场」的正文也是 story 里的一条 narration —— 带开场正文的卡跑一回合到底算 2 条还是 3 条，
 *    会把判据钉在计数口径上（措辞一变就红）。这里改成等**这一回合的终态**：
 *    `[data-turn]` = 第几回合 + 最后一条 narration 的正文 —— 那才是玩家看得见的事实。
 */
import { expect, test } from '@playwright/test'
import {
  boot,
  CJK,
  elapsedSeconds,
  expandTurnDetails,
  KEYS,
  makeCard,
  makeSave,
  MOCK_PRESET,
  openAiSse,
  openStory,
  readRaw,
  readStorage,
  seenProgress,
  slowMock,
  traceCard,
  turnStatsRow,
  watchProgress,
} from './support/app.js'

const CARD_ID = 'c1'
/** 夹具卡的节点 id（链顺序）：time → check → extra → output */
const NODE_IDS = ['time', 'check', 'extra', 'output']

/** 一个「真」预设：请求会被 `page.route` 拦掉，不联外网 */
const REAL_PRESET = {
  ...slowMock(0),
  id: 'p-real',
  name: 'real',
  provider: 'openai-compatible',
  baseUrl: 'https://mock.invalid/v1',
  apiKey: 'test-key',
  model: 'fake-model',
}

/** 带「开场正文」的卡：这条正文必须是故事流的第一段（§8.3） */
function cardWithOpening(body = 'OPENING_LINE') {
  const card = makeCard()
  card.prompts = card.prompts.map((prompt) => (prompt.id === 'opening' ? { ...prompt, body } : prompt))
  return card
}

function seeded() {
  const card = cardWithOpening()
  return {
    [KEYS.cards]: [card],
    [KEYS.presets]: [MOCK_PRESET],
    [KEYS.saves]: [makeSave(card)],
  }
}

/**
 * 走一个回合，等它的终态：`[data-turn]` = `turn`、最后一条 narration = `narrationText`、
 * 「停止」已经消失。**不依赖故事流里正文的条数**（开场算不算一条与这条判据无关）。
 */
async function playOneTurn(page, { action, turn, narrationText }) {
  await page.locator('[data-action-input]').fill(action)
  await page.locator('[data-send]').click()
  await expect(page.locator('[data-turn]')).toHaveText(String(turn), { timeout: 15_000 })
  await expect(page.locator('[data-stop]')).toHaveCount(0)
  await expect(page.locator('[data-line="narration"]').last()).toHaveText(narrationText)
}

/** mock 提供方这一回合的正文（CONTRACT §7，逐字可断言） */
const mockNarration = (turn, action) => `[mock] turn ${turn}: ${action}`

test.describe('对话页：没有封面、开场是故事第一段', () => {
  test('打开存档就直接看见故事流：没有封面 / 开始按钮，第一段是开场正文', async ({ page }) => {
    await boot(page, { storage: seeded() })
    await openStory(page, CARD_ID, 's1')

    await expect(page.locator('[data-cover]')).toHaveCount(0)
    await expect(page.locator('[data-start]')).toHaveCount(0)
    const lines = page.locator('[data-line="narration"]')
    await expect(lines).toHaveCount(1)
    await expect(lines.first()).toHaveText('OPENING_LINE')
    // 输入区在（消息里只有输入框 + 发送）
    await expect(page.locator('[data-action-input]')).toBeVisible()
    await expect(page.locator('[data-send]')).toBeVisible()
  })

  test('开场正文为空 ⇒ 不硬塞一个空段落', async ({ page }) => {
    const card = cardWithOpening('')
    await boot(page, {
      storage: { [KEYS.cards]: [card], [KEYS.presets]: [MOCK_PRESET], [KEYS.saves]: [makeSave(card)] },
    })
    await openStory(page, CARD_ID, 's1')
    await expect(page.locator('[data-line="narration"]')).toHaveCount(0)
  })

  test('有回合之后：开场在最前，其后是 action / narration 交替', async ({ page }) => {
    await boot(page, { storage: seeded() })
    await openStory(page, CARD_ID, 's1')
    await playOneTurn(page, { action: 'act one', turn: 1, narrationText: mockNarration(1, 'act one') })

    // 开场 + 本回合的行动 + 本回合的正文
    const lines = page.locator('[data-line]')
    await expect(lines).toHaveCount(3)
    await expect(lines.nth(0)).toHaveText('OPENING_LINE')
    expect(await lines.nth(1).getAttribute('data-line'), '开场之后第一条是玩家的行动').toBe('action')
    await expect(page.locator('[data-line="action"]').first()).toHaveText('act one')
    await expect(page.locator('[data-line="narration"]').last()).toHaveText(mockNarration(1, 'act one'))
  })
})

test.describe('对话页：每轮详情（读数内联在故事流里）', () => {
  test('关着：没有 trace 卡片，每回合一行 [data-turn-stats]（回合 / token / 耗时 / 速率）', async ({
    page,
  }) => {
    await boot(page, { storage: seeded() })
    await openStory(page, CARD_ID, 's1')
    await playOneTurn(page, { action: 'act one', turn: 1, narrationText: mockNarration(1, 'act one') })
    await playOneTurn(page, { action: 'act two', turn: 2, narrationText: mockNarration(2, 'act two') })

    // 旧的调试面板钩子按老板口径整块删除 —— 一个都不许回来；全局开关也没有了
    await expect(page.locator('[data-trace]')).toHaveCount(0)
    await expect(page.locator('[data-debug-toggle]'), '全局调试开关必须删掉').toHaveCount(0)
    for (const gone of ['[data-debug]', '[data-debug-node]', '[data-debug-prompt]', '[data-turn-ms]']) {
      await expect(page.locator(gone), `${gone} 已被删除`).toHaveCount(0)
    }

    // 合计读数永远在：两回合各一行；每行里有自己的详情按钮（默认收起）
    await expect(page.locator('[data-turn-stats]')).toHaveCount(2)
    for (const turn of [1, 2]) {
      const row = page.locator(turnStatsRow(turn))
      await expect(
        row.locator('[data-turn-details-toggle]'),
        `第 ${turn} 回合缺自己的详情按钮`,
      ).toHaveAttribute('data-on', 'false')
      await expect(row.locator('[data-turn-stats-turn]')).toContainText(String(turn))
      // mock 不给用量 / 速率 ⇒ 说「没有」，不拿 0 冒充（CONTRACT §8.3）。
      // ⚠️ 不能拿 `CJK` 当「没有用量」的证据：Playwright 对正则是**搜索**语义，
      //    「共 0 tokens」也含汉字，照样绿（评审 §6 第 2 条）。这里同时钉两样：含「没有」、且**不带任何数字**。
      await expect(row.locator('[data-turn-stats-tokens]'), '没有用量时不许写数字').toContainText('没有')
      await expect(row.locator('[data-turn-stats-tokens]'), '没有用量时不许写 0').not.toHaveText(/\d/)
      await expect(row.locator('[data-turn-stats-ms]')).toHaveText(/\d+\s*ms/)
      await expect(row.locator('[data-turn-stats-tps]'), '没有速率时不许写数字').toContainText('没有')
      await expect(row.locator('[data-turn-stats-tps]'), '没有速率时不许写 0').not.toHaveText(/\d/)
    }
  })

  test('关着：故事流只有 output 那条正文 —— 上游节点的返回一个字符都不许漏进去', async ({ page }) => {
    // 用真 provider 路径按请求顺序回不同正文：1 time / 2 check / 3 extra / 4 output
    const texts = { 0: 'TIME_TEXT', 1: 'CHECK_TEXT', 2: 'EXTRA_TEXT', 3: 'OUTPUT_TEXT' }
    const requests = []
    await page.route('**/chat/completions', async (intercepted) => {
      const body = openAiSse([texts[requests.length]])
      requests.push(body)
      await intercepted.fulfill({
        status: 200,
        headers: { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' },
        body,
      })
    })
    const card = cardWithOpening()
    await boot(page, {
      storage: {
        [KEYS.cards]: [card],
        [KEYS.saves]: [makeSave(card)],
        [KEYS.presets]: [REAL_PRESET],
        // 这条走流式那条路（SSE + 增量）：默认已改成非流式，必须显式打开
        [KEYS.settings]: { streaming: true },
      },
    })
    await openStory(page, CARD_ID, 's1')
    await playOneTurn(page, { action: 'act one', turn: 1, narrationText: 'OUTPUT_TEXT' })
    expect(requests, '四个节点各要一次调用（才可能漏正文）').toHaveLength(4)

    const narrations = page.locator('[data-line="narration"]')
    await expect(narrations).toHaveCount(2) // 开场 + 本回合 output 正文
    await expect(narrations.first()).toHaveText('OPENING_LINE')
    await expect(narrations.last()).toHaveText('OUTPUT_TEXT')
    // 其余三个节点的返回只许住在 trace 卡片里（默认收起 ⇒ 屏上任何地方都不该有）
    const screen = (await page.locator('[data-page="play"]').textContent()) ?? ''
    for (const mark of ['TIME_TEXT', 'CHECK_TEXT', 'EXTRA_TEXT']) {
      expect(screen.includes(mark), `${mark} 漏进了故事流（只有 output 能进）`).toBe(false)
    }
  })

  test('打开：每个节点一张 trace 卡片，按链顺序；提示词 / 工具 / 输出 / 读数都在', async ({ page }) => {
    await boot(page, { storage: seeded() })
    await openStory(page, CARD_ID, 's1')
    await playOneTurn(page, { action: 'act one', turn: 1, narrationText: mockNarration(1, 'act one') })
    // 2026-12-11 起没有全局开关：点这一轮自己的「展开详情」
    await expandTurnDetails(page, 1)

    const cards = page.locator('[data-trace]')
    await expect(cards, '四个节点 = 四张卡片').toHaveCount(4)
    const nodeIds = await cards.evaluateAll((elements) =>
      elements.map((element) => element.getAttribute('data-trace-node')),
    )
    expect(nodeIds, '卡片必须按链顺序排').toEqual(['time', 'check', 'extra', 'output'])
    const turns = await cards.evaluateAll((elements) =>
      elements.map((element) => element.getAttribute('data-trace-turn')),
    )
    expect(turns).toEqual(['1', '1', '1', '1'])

    for (const nodeId of ['time', 'check', 'extra', 'output']) {
      const card = page.locator(traceCard(nodeId))
      await expect(card, `缺少 ${nodeId} 的 trace 卡片`).toHaveCount(1)
      // 五样读数一个不少：提示词 / 耗时 / token / t/s / 预设
      await expect(card.locator('[data-trace-prompt]')).not.toHaveText('')
      await expect(card.locator('[data-trace-ms]')).toHaveText(/\d+\s*ms/)
      // mock 的 usage / tps 是 null ⇒ 只许说「没有」，不许拿 0 冒充（同上面那条，不用 CJK 兜底）
      await expect(card.locator('[data-trace-tokens]')).toContainText('没有')
      await expect(card.locator('[data-trace-tokens]')).not.toHaveText(/\d/)
      await expect(card.locator('[data-trace-tps]')).toContainText('没有')
      await expect(card.locator('[data-trace-tps]')).not.toHaveText(/\d/)
      await expect(card.locator('[data-trace-preset]')).toContainText(MOCK_PRESET.id)
    }

    // 输出节点：提示词与正文逐字在；没有工具调用 / 思考 ⇒ 不画空框
    const outputCard = page.locator(traceCard('output'))
    await expect(outputCard.locator('[data-trace-prompt]')).toContainText('NODE_OUT')
    await expect(outputCard.locator('[data-trace-output]')).toHaveText(mockNarration(1, 'act one'))
    await expect(outputCard.locator('[data-trace-tools]')).toHaveCount(0)
    await expect(outputCard.locator('[data-trace-thinking]')).toHaveCount(0)

    // 时间节点：工具调用带着执行结果；这一节点没有正文
    const timeCard = page.locator(traceCard('time'))
    await expect(timeCard.locator('[data-trace-tool]')).toHaveCount(1)
    // v5 契约没规定工具结果那一行的文案（只规定了 advance_time 的参数与时间格式），
    // 所以这里只钉「结果真的画出来了」，不钉具体措辞。
    await expect(timeCard.locator('[data-trace-tool-result]')).not.toHaveText('')
    await expect(timeCard.locator('[data-trace-output]')).toHaveCount(0)

    // 开关开着时合计行照样在（不是「表头让位给面板」那套旧口径）
    await expect(page.locator(turnStatsRow(1))).toBeVisible()
  })

  test('历史回合：点哪一轮展开哪一轮；刷新回到全部收起，再点还能从存档里补出来', async ({ page }) => {
    await boot(page, { storage: seeded() })
    await openStory(page, CARD_ID, 's1')
    await playOneTurn(page, { action: 'act one', turn: 1, narrationText: mockNarration(1, 'act one') })
    await playOneTurn(page, { action: 'act two', turn: 2, narrationText: mockNarration(2, 'act two') })
    await expect(page.locator('[data-trace]'), '默认一张卡片都不该有').toHaveCount(0)

    // 第 1 轮：按钮在它自己的合计行里，点开只出第 1 轮的四个节点
    await expandTurnDetails(page, 1)
    await expect(page.locator('[data-trace]')).toHaveCount(4)
    await expect(page.locator('[data-trace][data-trace-turn="2"]')).toHaveCount(0)
    await expect(page.locator(traceCard('output', 1)).locator('[data-trace-prompt]')).toContainText('act one')

    // 第 2 轮再点：两轮各四张，按链顺序（第 1 轮在前）
    await expandTurnDetails(page, 2)
    const cards = page.locator('[data-trace]')
    await expect(cards, '两回合 × 四节点 = 八张卡片').toHaveCount(8)
    await expect(cards.first()).toHaveAttribute('data-trace-node', 'time')
    await expect(cards.first()).toHaveAttribute('data-trace-turn', '1')
    await expect(cards.last()).toHaveAttribute('data-trace-node', 'output')
    await expect(cards.last()).toHaveAttribute('data-trace-turn', '2')
    await expect(page.locator('[data-turn-stats]')).toHaveCount(2)
    await expect(page.locator(traceCard('output', 2)).locator('[data-trace-prompt]')).toContainText('act two')

    // 刷新：读数来自存档，但展开状态不持久化 ⇒ 回到全部收起；再点两轮，历史 trace 一步不少
    await page.reload()
    await expect(page.locator('[data-page="play"]')).toBeVisible()
    await expect(page.locator('[data-trace]'), '刷新后必须回到全部收起').toHaveCount(0)
    await expandTurnDetails(page, 1)
    await expandTurnDetails(page, 2)
    const afterReload = page.locator('[data-trace]')
    await expect(afterReload, '重新展开后历史回合的 trace 不许丢').toHaveCount(8)
    const nodeIds = await afterReload.evaluateAll((elements) =>
      elements.map((element) => element.getAttribute('data-trace-node')),
    )
    expect(nodeIds).toEqual([...NODE_IDS, ...NODE_IDS])
    const turns = await afterReload.evaluateAll((elements) =>
      elements.map((element) => element.getAttribute('data-trace-turn')),
    )
    expect(turns).toEqual(['1', '1', '1', '1', '2', '2', '2', '2'])
    await expect(page.locator('[data-turn-stats]')).toHaveCount(2)
  })

  test('?debug=1 不再展开任何东西：打开是 0 张 trace，点详情才有；刷新又回到收起', async ({ page }) => {
    await boot(page, { storage: seeded() })
    await openStory(page, CARD_ID, 's1', { query: '?debug=1' })
    await playOneTurn(page, { action: 'act one', turn: 1, narrationText: mockNarration(1, 'act one') })

    await expect(page.locator('[data-debug-toggle]'), '全局调试开关必须删掉').toHaveCount(0)
    await expect(page.locator('[data-trace]'), '?debug=1 不许再展开存档里的读数').toHaveCount(0)
    // 有合计行、有它自己的详情按钮 —— 但默认是收起的
    await expect(page.locator('[data-turn-stats]')).toHaveCount(1)
    await expect(page.locator(turnStatsRow(1)).locator('[data-turn-details-toggle]')).toHaveAttribute(
      'data-on',
      'false',
    )

    // 点这一轮自己的按钮才有 trace；再点收起
    await expandTurnDetails(page, 1)
    await expect(page.locator('[data-trace]')).toHaveCount(4)
    await page.locator(turnStatsRow(1)).locator('[data-turn-details-toggle]').click()
    await expect(page.locator('[data-trace]')).toHaveCount(0)

    // 刷新（URL 里仍有 ?debug=1）⇒ 还是全部收起
    await page.reload()
    await expect(page.locator('[data-page="play"]')).toBeVisible()
    await expect(page.locator('[data-trace]')).toHaveCount(0)
    await expect(page.locator(turnStatsRow(1)).locator('[data-turn-details-toggle]')).toHaveAttribute(
      'data-on',
      'false',
    )
  })

  test('展开状态不写盘（它是看板，不是设置）', async ({ page }) => {
    await boot(page, { storage: seeded() })
    await openStory(page, CARD_ID, 's1')
    await playOneTurn(page, { action: 'act one', turn: 1, narrationText: mockNarration(1, 'act one') })
    await expandTurnDetails(page, 1)
    await expect(page.locator('[data-trace]')).toHaveCount(4)

    const settings = await readStorage(page, KEYS.settings)
    expect(Object.keys(settings)).not.toContain('debug')
    expect(Object.keys(settings)).not.toContain('expandedTurns')

    // ⚠️ 这里必须 `reload()`：goto 同一个 hash URL 是**同文档导航**，SPA 不会重挂组件，状态还在。
    await page.reload()
    await expect(page.locator('[data-trace]'), '刷新后必须回到全部收起').toHaveCount(0)
  })
})

test.describe('对话页：发送即见（乐观行动 / 生成中）', () => {
  /**
   * 「首字延迟」的服务商替身（CONTRACT §8.3）：**四个节点全卡在各自的 gate 上**，
   * 由用例逐个 `release(i)` 放行 —— 于是「刚发送 = 0 / 一个节点 = 25 / …」每一格都停在原地。
   * 只闸输出节点不够：前三个瞬间回完时，50 会在「进度 0」的两条断言之间混进来（真浏览器里实测过）。
   *
   * 为什么不用 mock：mock 几百毫秒就跑完了，「生成中」与「首字之后」这两个中间态根本看不见。
   * 为什么用 gate 而不是 `setTimeout`：定时器会把判据钉在「机器多快」上；gate 让中间态**停在原地**，
   * 断言完再放行。
   */
  async function stubGatedOutput(page) {
    const gates = Array.from({ length: 4 }, () => {
      let release
      const promise = new Promise((resolve) => {
        release = resolve
      })
      return { promise, release }
    })
    const requests = []
    const texts = ['TIME_TEXT', 'CHECK_TEXT', 'EXTRA_TEXT', 'OUTPUT_TEXT']
    const reply = (intercepted, text) =>
      intercepted.fulfill({
        status: 200,
        headers: { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' },
        body: openAiSse([text]),
      })

    await page.route('**/chat/completions', async (intercepted) => {
      const index = requests.length
      requests.push(index)
      await gates[index].promise
      try {
        await reply(intercepted, texts[index] ?? 'TAIL_TEXT')
      } catch {
        // 停止之后这次请求已被取消：fulfill 失败是预期（不是产品错）
      }
    })
    return {
      requests,
      release: (index) => gates[index].release(),
      releaseAll: () => gates.forEach((gate) => gate.release()),
    }
  }

  /** 空开场 + 一个真预设：故事流里不会多出「开场」那条 narration，计数才干净 */
  function gatedStorage() {
    const card = cardWithOpening('')
    return {
      [KEYS.cards]: [card],
      [KEYS.saves]: [makeSave(card)],
      [KEYS.presets]: [REAL_PRESET],
      // 这条判据盯的是「首字到达那一刻」：流式必须显式打开（默认已改成非流式）
      [KEYS.settings]: { streaming: true },
    }
  }

  test('行动气泡立刻上屏 + 生成中（计时 0 / 进度 0）；三个节点跑完进度 75 且输出卡着不涨；解除成功后整行消失', async ({
    page,
  }) => {
    const { requests, release } = await stubGatedOutput(page)
    await boot(page, { storage: gatedStorage() })
    // 展开本轮详情：输出节点还卡着时，前三个节点的 trace 卡片已经会先出来
    await openStory(page, CARD_ID, 's1', { debug: true })
    await expect(page.locator('[data-turn]')).toHaveText('0')
    // 100 那一格在成功前只活几毫秒（最后一次 IndexedDB 写之前）：轮询抓不到，只能采样
    await watchProgress(page)

    await page.locator('[data-action-input]').fill('act one')
    await page.locator('[data-send]').click()

    // ① 点下去当场：行动气泡（pending 副本）+「生成中……」+ 计时从 0 起 + 进度圈 0
    const pending = page.locator('[data-line="action"][data-pending-action]')
    const generating = page.locator('[data-generating]')
    const ring = generating.locator('[data-progress-ring]')
    await expect(pending, '发送后行动要立刻上屏').toHaveText('act one')
    await expect(generating, '生成行里仍要有「生成中……」').toContainText('生成中……')
    await expect(generating.locator('[data-generating-elapsed]'), '计时从 0 开始').toHaveText('已用 0 秒')
    await expect(ring, '刚发送时进度是 0').toHaveAttribute('data-progress', '0')
    await expect(ring).toHaveAttribute('role', 'progressbar')
    await expect(ring).toHaveAttribute('aria-valuenow', '0')
    await expect(page.locator('[data-turn]')).toHaveText('0')
    await expect(page.locator('[data-line="narration"]')).toHaveCount(0)

    // ② 逐个放行前三个节点：每完成一个进度 +25，trace 卡片逐张出现；输出节点仍卡着
    for (let index = 0; index < 3; index += 1) {
      release(index)
      await expect(ring, `完成 ${index + 1} 个节点后进度应是 ${(index + 1) * 25}`).toHaveAttribute(
        'data-progress',
        String((index + 1) * 25),
      )
    }
    await expect(page.locator('[data-trace]'), 'time/check/extra 的 trace 先到').toHaveCount(3, {
      timeout: 10_000,
    })
    await expect(generating, '输出节点没完成之前，生成行要一直挂着').toBeVisible()
    await expect(ring, '4 节点卡完成 3 个 ⇒ 75').toHaveAttribute('data-progress', '75')
    await expect(ring).toHaveAttribute('aria-valuenow', '75')
    await expect.poll(() => elapsedSeconds(page), { timeout: 5_000 }).toBeGreaterThanOrEqual(1)
    // 输出节点卡着 ⇒ 多等一会儿进度也不许自己涨（进度只按节点 trace 走，不按时间走）
    await page.waitForTimeout(600)
    await expect(ring).toHaveAttribute('data-progress', '75')
    await expect(page.locator('[data-line="action"][data-pending-action]'), '行动气泡也还在').toBeVisible()
    await expect(page.locator('[data-turn]')).toHaveText('0')

    // ③ 放行输出：最后一个节点的 trace 让进度到 100，随后回合成功 ⇒ 生成行与进度圈一起消失。
    //    ⚠️ `fulfill` 是一次性把整段 SSE 交给浏览器，这里看不到「首字到了、回合还在跑」的中间态；
    //    那一条由 generating-progress.spec.js 的流式用例（mockChunkDelayMs）钉。
    release(3)
    await expect(page.locator('[data-turn]'), '回合成功').toHaveText('1', { timeout: 15_000 })
    await expect(generating, '成功后生成行要撤掉').toHaveCount(0)
    await expect(page.locator('[data-progress-ring]'), '成功后进度圈也不能留在屏上').toHaveCount(0)
    await expect(page.locator('[data-generating-elapsed]')).toHaveCount(0)
    await expect(page.locator('[data-line="action"]'), '行动气泡不许随首字一起消失').toHaveCount(1)
    await expect(page.locator('[data-line="action"]')).toHaveText('act one')

    // ④ 收尾：正好一条 action 气泡、没有 pending 副本、正文是 output 的、存档里也只有一条 action
    await expect(page.locator('[data-stop]')).toHaveCount(0)
    await expect(page.locator('[data-pending-action]'), '成功后乐观副本要撤掉（不许两个气泡）').toHaveCount(0)
    await expect(page.locator('[data-line="narration"]').last()).toHaveText('OUTPUT_TEXT')
    expect(requests, '四个节点各一次调用').toHaveLength(4)

    const save = (await readStorage(page, KEYS.saves))[0]
    expect(save.turn).toBe(1)
    expect(save.events.filter((event) => event.type === 'action').map((event) => event.text)).toEqual([
      'act one',
    ])
    expect(save.events.filter((event) => event.type === 'narration')).toHaveLength(1)

    // ⑤ 进度刻度：四个节点全闸住 ⇒ 每一格都停在原地；0 → 25 → 50 → 75 → 100 一次不少
    expect(await seenProgress(page), '4 节点卡的进度刻度必须是 0/25/50/75/100').toEqual([
      '0',
      '25',
      '50',
      '75',
      '100',
    ])
  })

  test('首字之前停止：乐观气泡与生成中都撤掉、故事流回到回合前、草稿回来、存档一个字节没动', async ({
    page,
  }) => {
    const { releaseAll } = await stubGatedOutput(page)
    await boot(page, { storage: gatedStorage() })
    await openStory(page, CARD_ID, 's1')
    const before = await readRaw(page, KEYS.saves)

    await page.locator('[data-action-input]').fill('act one')
    await page.locator('[data-send]').click()
    await expect(page.locator('[data-line="action"][data-pending-action]')).toHaveText('act one')
    await expect(page.locator('[data-generating]')).toBeVisible()

    await page.locator('[data-stop]').click()

    // 气泡与「生成中」一起撤掉（计时与进度圈也在这一行里，一起没了）；
    // 故事流回到本轮开始前（空开场 ⇒ 两条都是 0）
    await expect(page.locator('[data-pending-action]')).toHaveCount(0)
    await expect(page.locator('[data-generating]')).toHaveCount(0)
    await expect(page.locator('[data-generating-elapsed]'), '停止后计时也要撤掉').toHaveCount(0)
    await expect(page.locator('[data-progress-ring]'), '停止后进度圈也要撤掉').toHaveCount(0)
    await expect(page.locator('[data-line="action"]')).toHaveCount(0)
    await expect(page.locator('[data-line="narration"]')).toHaveCount(0)
    await expect(page.locator('[data-turn]')).toHaveText('0')
    // 草稿回来、输入框可用、停止按钮消失
    await expect(page.locator('[data-stop]')).toHaveCount(0)
    await expect(page.locator('[data-action-input]')).toBeEnabled()
    await expect(page.locator('[data-action-input]')).toHaveValue('act one')
    // 存档一个字节都没写：比原始字符串，不是比解析后的对象
    expect(await readRaw(page, KEYS.saves), '停止不许写存档').toBe(before)
    releaseAll()
  })

  test('发送即清空输入框（Enter 也算）：首字没到之前是空串，停止后把发出去的那句还回来', async ({ page }) => {
    const { releaseAll } = await stubGatedOutput(page)
    await boot(page, { storage: gatedStorage() })
    await openStory(page, CARD_ID, 's1')
    const input = page.locator('[data-action-input]')

    await input.fill('act one')
    await input.press('Enter')
    // ① 发出去的当场：输入框空（不是等回合结束才清），气泡与「生成中」都在
    await expect(input, '发送后输入框要立刻清空').toHaveValue('')
    await expect(page.locator('[data-line="action"][data-pending-action]')).toHaveText('act one')
    await expect(page.locator('[data-generating]')).toBeVisible()

    await page.locator('[data-stop]').click()
    await expect(page.locator('[data-stop]')).toHaveCount(0)
    // ② 停止 = 这一句没发出去 ⇒ 还回输入框（不然玩家得重打一遍）
    await expect(input, '停止后要把发出去的那句还回来').toHaveValue('act one')
    await expect(input).toBeEnabled()
    releaseAll()
  })

  test('上游出错：发送即清空输入框，错误条出现后把发出去的那句还回来', async ({ page }) => {
    let release
    const gate = new Promise((resolve) => {
      release = resolve
    })
    await page.route('**/chat/completions', async (intercepted) => {
      await gate
      try {
        await intercepted.fulfill({
          status: 500,
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ error: { message: 'upstream boom' } }),
        })
      } catch {
        // 请求可能已被取消：fulfill 失败是预期
      }
    })
    await boot(page, { storage: gatedStorage() })
    await openStory(page, CARD_ID, 's1')
    const input = page.locator('[data-action-input]')

    await input.fill('act one')
    await page.locator('[data-send]').click()
    await expect(input, '发送后输入框要立刻清空').toHaveValue('')

    release()
    await expect(page.locator('[data-error]')).toBeVisible()
    await expect(page.locator('[data-error-code]')).toHaveText('E_PROVIDER')
    await expect(input, '出错后要把发出去的那句还回来').toHaveValue('act one')
    await expect(page.locator('[data-pending-action]')).toHaveCount(0)
    await expect(page.locator('[data-generating]')).toHaveCount(0)
    await expect(page.locator('[data-generating-elapsed]'), '出错后计时也要撤掉').toHaveCount(0)
    await expect(page.locator('[data-progress-ring]'), '出错后进度圈也要撤掉').toHaveCount(0)
  })
})

test.describe('对话页：玩家行动不是气泡（左对齐 / 虚线分隔）', () => {
  test('行动与叙事同一套左对齐、没有气泡底色与圆角；行动 / 叙事 / trace 卡片之间是虚线上边', async ({
    page,
  }) => {
    await boot(page, { storage: seeded() })
    await openStory(page, CARD_ID, 's1', { debug: true })
    await playOneTurn(page, { action: 'act one', turn: 1, narrationText: mockNarration(1, 'act one') })

    const styles = await page.evaluate(
      `(() => {
        const read = (element) => {
          const computed = getComputedStyle(element)
          return {
            textAlign: computed.textAlign,
            alignSelf: computed.alignSelf,
            background: computed.backgroundColor,
            radius: computed.borderTopLeftRadius,
            borderTopStyle: computed.borderTopStyle,
            borderTopWidth: parseFloat(computed.borderTopWidth),
          }
        }
        const narrations = [...document.querySelectorAll('[data-line="narration"]')]
        return {
          action: read(document.querySelector('[data-line="action"]')),
          narration: read(narrations[narrations.length - 1]),
          trace: read(document.querySelector('[data-trace]')),
        }
      })()`,
    )

    // ① 左对齐：与叙事同一套（不是靠右的气泡）
    expect(styles.action.textAlign, '行动的文字对齐与叙事不一致').toBe(styles.narration.textAlign)
    expect(['start', 'left'], `行动不是左对齐：${styles.action.textAlign}`).toContain(styles.action.textAlign)
    expect(styles.action.alignSelf, '行动又被推回右边了').not.toBe('flex-end')
    expect(styles.action.alignSelf, '行动与叙事的 align-self 不一致').toBe(styles.narration.alignSelf)

    // ② 没有气泡：底色与圆角都跟叙事一致（透明 / 0）
    expect(styles.action.background, '行动还带着气泡底色').toBe(styles.narration.background)
    expect(styles.action.radius, '行动还带着气泡圆角').toBe(styles.narration.radius)

    // ③ 相邻块之间是虚线上边：行动、叙事、trace 卡片都要有
    for (const [name, block] of Object.entries(styles)) {
      expect(block.borderTopStyle, `${name} 的上边不是虚线`).toBe('dashed')
      expect(block.borderTopWidth, `${name} 的虚线上边宽度为 0`).toBeGreaterThan(0)
    }
  })
})

/**
 * 写盘失败（评审 P2-2）：回合"跑完"不等于"存上了"。
 * 模拟办法：在页面里把 `IDBObjectStore.prototype.put` 对 `saves` store 改成抛
 * `QuotaExceededError`（浏览器写 IndexedDB 满时就是这条），然后照常发一句话。
 * 判据：**界面上不许前进**（回合数、故事流、状态行）、盘上还是上一回合、草稿放回、错误条是中文。
 * 旧实现先 `save.value = result.save` 再写盘，写失败也只弹一句错 —— 这条会在那三格上红。
 */
test.describe('写盘失败：回合不能算成功', () => {
  test('存档写不进去 ⇒ 中文错误、回合数不动、故事流不进、盘上还是上一回合', async ({ page }) => {
    await boot(page, { storage: seeded() })
    await openStory(page, CARD_ID, 's1')

    // 只让存档库写失败（卡片 / 预设的 localStorage 写不受影响）
    await page.evaluate(`(() => {
      const original = IDBObjectStore.prototype.put
      IDBObjectStore.prototype.put = function (...args) {
        if (this.name === 'saves') {
          throw new DOMException('quota exceeded', 'QuotaExceededError')
        }
        return original.apply(this, args)
      }
    })()`)

    await page.locator('[data-action-input]').fill('act one')
    await page.locator('[data-send]').click()

    await expect(page.locator('[data-error]'), '写盘失败必须报错').toBeVisible({ timeout: 15_000 })
    await expect(page.locator('[data-error]')).toHaveText(CJK)
    await expect(page.locator('[data-turn]'), '写盘失败却把回合数推进了').toHaveText('0')
    await expect(page.locator('[data-status]'), '写盘失败却说「已保存」').toHaveText('')
    await expect(page.locator('[data-line="action"]'), '写盘失败却把行动留在故事流里').toHaveCount(0)
    // 故事流里只该剩「开场」那一条（这张卡的开场正文是 OPENING_LINE），本回合正文不许进
    await expect(page.locator('[data-line="narration"]'), '故事流里只该剩开场那一条').toHaveCount(1)
    await expect(page.locator('[data-line="narration"]')).not.toContainText('[mock]')
    await expect(page.locator('[data-turn-stats]'), '写盘失败却留下本回合的合计行').toHaveCount(0)
    await expect(page.locator('[data-action-input]'), '写盘失败要把刚才那句放回输入框').toHaveValue('act one')
    await expect(page.locator('[data-stop]')).toHaveCount(0)
    expect((await readStorage(page, KEYS.saves))[0].turn, '写盘失败却把存档写进去了').toBe(0)
  })
})
