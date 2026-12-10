/**
 * 生成中计时 + 节点进度圈（2026-12-10 定形）· 五节点刻度与「首字之后仍在跑」。
 *
 * 为什么单独一份（play.spec.js 里那条 4 节点闸门判据也在）：
 *   · play.spec 那条盯的是 **4 节点 / 25% 一格**（输出节点卡住 ⇒ 75）；
 *   · 这里要 **5 节点 / 20% 一格** 的整条刻度（0/20/40/60/80/100），
 *     还要一条**真的在流式中的回合**（`mockChunkDelayMs`）—— 两种夹具都得自己造，
 *     塞回 play.spec 会把那份顶过 800 行的文件长度闸。
 *
 * 🔴 两条路各自只能量一半（与 preset-streaming.spec.js 同一个理由）：
 *   · `page.route` 的 `fulfill` 是一次性把整段 SSE 交给浏览器 ⇒ 看不见「首字到了、回合还在跑」；
 *   · mock 的 `mockChunkDelayMs` 能看见流式中 ⇒ 但不能让指定节点停在原地。
 * 所以：节点刻度走 route 闸门，流式中走 mock。
 */
import { expect, test } from '@playwright/test'
import {
  boot,
  KEYS,
  makeCard,
  makeNode,
  makeSave,
  openAiSse,
  openStory,
  seenProgress,
  slowMock,
  watchProgress,
} from './support/app.js'

const CARD_ID = 'c1'
const NODE_COUNT = 5

/** 5 节点卡：time → check → extra → aux → output（输出节点必须在最后一个） */
function fiveNodeCard() {
  const card = makeCard()
  card.chain = [
    makeNode('time', 'time', { writable: ['0'], prompt: 'NODE_TIME' }),
    makeNode('check', 'normal', { writable: ['1', '2'], prompt: 'NODE_CHECK' }),
    makeNode('extra', 'normal', { prompt: 'NODE_EXTRA' }),
    makeNode('aux', 'normal', { prompt: 'NODE_AUX' }),
    makeNode('output', 'output', {
      reads: ['pr1', 'pr2', '1', '2'],
      readsUpstream: ['check', 'extra', 'aux'],
      historyTurns: 3,
      prompt: 'NODE_OUT',
    }),
  ]
  return card
}

/** 真 provider 预设：请求会被 `page.route` 拦掉，不联外网 */
const REAL_PRESET = {
  ...slowMock(0),
  id: 'p-real',
  name: 'real',
  provider: 'openai-compatible',
  baseUrl: 'https://mock.invalid/v1',
  apiKey: 'test-key',
  model: 'fake-model',
}

/** 五个节点各一道门：第 i 个请求停在 `gates[i]` 后面，直到用例 `release(i)` */
async function stubNodeGates(page) {
  const gates = Array.from({ length: NODE_COUNT }, () => {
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
        body: openAiSse([`NODE_TEXT_${index}`]),
      })
    } catch {
      // 回合被取消之后 fulfill 会失败：那是预期，不是产品错
    }
  })
  return { requests, release: (index) => gates[index].release() }
}

/** 空开场 + 五节点卡 + 一条真预设（SSE 走 route） */
function gatedStorage(card) {
  return {
    [KEYS.cards]: [card],
    [KEYS.saves]: [makeSave(card)],
    [KEYS.presets]: [REAL_PRESET],
    // 这条判据走流式那条路（SSE + 增量）：默认已改成非流式，必须显式打开
    [KEYS.settings]: { streaming: true },
  }
}

test.describe('对话页：生成中计时 + 节点进度圈', () => {
  test('5 节点卡：每完成一个节点进度 +20（0/20/40/60/80）；输出释放后到 100、成功后整行消失（调试关着也照常计数）', async ({
    page,
  }) => {
    const card = fiveNodeCard()
    const { requests, release } = await stubNodeGates(page)
    await boot(page, { storage: gatedStorage(card) })
    // 调试关着：进度不是从 trace 卡片里数出来的，这一条必须独立成立
    await openStory(page, CARD_ID, 's1')
    await watchProgress(page)

    await page.locator('[data-action-input]').fill('act one')
    await page.locator('[data-send]').click()

    const generating = page.locator('[data-generating]')
    const ring = generating.locator('[data-progress-ring]')
    await expect(generating).toBeVisible()
    await expect(generating.locator('[data-generating-elapsed]'), '计时从 0 开始').toHaveText('已用 0 秒')
    await expect(ring, '刚发送时进度是 0').toHaveAttribute('data-progress', '0')

    // 逐个放行前四个节点：每完成一个，进度正好 +20
    for (let index = 0; index < NODE_COUNT - 1; index += 1) {
      await expect.poll(() => requests.length, { timeout: 10_000 }).toBeGreaterThan(index)
      release(index)
      await expect(ring, `完成 ${index + 1} 个节点后进度应是 ${(index + 1) * 20}`).toHaveAttribute(
        'data-progress',
        String((index + 1) * 20),
      )
    }
    // 调试关着：屏上一张 trace 卡片都没有 —— 可进度已经走到 80
    await expect(page.locator('[data-trace]'), '调试关着时不该有 trace 卡片').toHaveCount(0)
    await expect(ring).toHaveAttribute('data-progress', '80')

    // 输出节点还卡着 ⇒ 多等一会儿也不许涨
    await expect.poll(() => requests.length, { timeout: 10_000 }).toBe(NODE_COUNT)
    await page.waitForTimeout(400)
    await expect(ring, '输出节点没完成，进度不许提前跳到 100').toHaveAttribute('data-progress', '80')

    release(NODE_COUNT - 1)
    await expect(page.locator('[data-turn]'), '回合成功').toHaveText('1', { timeout: 15_000 })
    await expect(generating, '成功后生成行要撤掉').toHaveCount(0)
    await expect(page.locator('[data-progress-ring]')).toHaveCount(0)

    // 整条刻度一次不少：0 → 20 → 40 → 60 → 80 → 100（100 只活到成功之前）
    expect(await seenProgress(page), '5 节点卡：整条刻度一次不少，且每次只加 20').toEqual([
      '0',
      '20',
      '40',
      '60',
      '80',
      '100',
    ])
  })

  test('首字到达之后生成行仍挂着（整回合都在）、进度停在 75；成功才撤掉；再发送时计时归零', async ({
    page,
  }) => {
    const card = makeCard()
    /** 每块间隔 400ms：首字之后这个回合还要跑 2.8 秒，「还在跑」有足够长的观察窗口 */
    const preset = { ...slowMock(400), id: 'p-mock-stream', name: 'mock-stream', streaming: true }
    await boot(page, {
      storage: { [KEYS.cards]: [card], [KEYS.saves]: [makeSave(card)], [KEYS.presets]: [preset] },
    })
    await openStory(page, CARD_ID, 's1')

    const generating = page.locator('[data-generating]')
    const ring = generating.locator('[data-progress-ring]')
    const narration = page.locator('[data-line="narration"]')
    const full = '[mock] turn 1: act one'

    await page.locator('[data-action-input]').fill('act one')
    await page.locator('[data-send]').click()

    // ① 首字到达：正文开始长、停止按钮还在（回合没结束）⇒ 生成行必须还挂着
    await expect(narration).toHaveCount(1)
    await expect.poll(async () => ((await narration.textContent()) ?? '').length).toBeGreaterThan(0)
    await expect(page.locator('[data-stop]'), '首字到了，但回合还在跑').toBeVisible()
    const partial = (await narration.textContent()) ?? ''
    expect(full.startsWith(partial), `首字之后的正文必须是整段的前缀：${partial}`).toBe(true)
    expect(partial.length, '这一刻正文应该还没长完').toBeLessThan(full.length)
    await expect(generating, '首字一到就撤掉生成行 = 旧行为').toBeVisible()
    await expect(ring, '前三个节点已完成、输出节点还在跑 ⇒ 停在 75').toHaveAttribute('data-progress', '75')

    // ② 回合成功：生成行与进度圈才撤掉，正文是完整那句
    await expect(page.locator('[data-turn]'), '回合成功').toHaveText('1', { timeout: 15_000 })
    await expect(narration).toHaveText(full)
    await expect(generating).toHaveCount(0)
    await expect(page.locator('[data-progress-ring]')).toHaveCount(0)

    // ③ 再发送：计时从头开始（不是接着上一回合的数字）
    await page.locator('[data-action-input]').fill('act two')
    await page.locator('[data-send]').click()
    await expect(page.locator('[data-generating]'), '第二回合也要有生成行').toBeVisible()
    await expect(page.locator('[data-generating-elapsed]'), '新回合的计时从 0 起').toHaveText('已用 0 秒')

    // 让第二回合跑完，别把「还在跑」留给后面的用例
    await expect(page.locator('[data-turn]'), '第二回合成功').toHaveText('2', { timeout: 15_000 })
    await expect(page.locator('[data-generating]')).toHaveCount(0)
  })
})
