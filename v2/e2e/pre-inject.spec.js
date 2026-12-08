/**
 * 公共提示词「前置注入」（定形 `.team/leader/2026-12-08/定形-前置注入开关.md`）· 界面与游戏请求。
 *
 * 这一层量的是玩家**看得见、点得着**的那几件事（纯函数那一半在 `v2/tests/pre-inject.test.js`
 * 与 `v2/tests/provider-pre-inject.test.js`）：
 *   · 编辑器右栏的固定块：新卡就有、排开场之后；**没有 ×、不可拖**；选中节点时块上有一个
 *     `[data-prompt-inject]`【注入】开关（`data-on` = 当前节点 `reads` 含不含 pre-inject），
 *     其他公共块仍是【读】；开关默认开、点一下关、存盘刷新后仍关、再点回开，别的节点不受影响；
 *   · 旧卡（缺这一块）打开编辑器时**在内存里补上**（排开场之后），并把每个节点的开关补成开；
 *     盘上的字节不动，保存才落下；
 *   · 游戏页发给真 provider 的请求体：当前节点开关开 + 正文非空 ⇒ `messages[0]` 是 system（正文）、
 *     `messages[1]` 是 user（拼好的提示词，**不含**注入正文）；开关关 / 正文空 ⇒ 只有 user 一条。
 *
 * 三条约定（与 `support/app.js` / `drag-gestures.js` 同一套，别重新发明）：
 *   · 找元素只用 `data-*` 钩子（文案随语言变）；拖拽一律在页面里发真的 HTML5 事件；
 *   · 「被拒」类用例带**阳性对照**：同一页随后做一次合法拖拽必须真的生效，否则「没变化」是假绿；
 *   · 游戏页那条臂走**真 provider**（mock 不发请求，量不到 messages）。
 */
import { expect, test } from '@playwright/test'
import {
  APP_PATH,
  boot,
  KEYS,
  makeCard,
  makeSave,
  MOCK_PRESET,
  openAiSse,
  openStory,
  playTurn,
  PRE_INJECT_PROMPT,
  readRaw,
  readStorage,
  route,
  saveCard,
  withPreInjection,
} from './support/app.js'
import { dragRow } from './support/drag-gestures.js'

const CARD_ID = 'c1'
const PRE_INJECT = PRE_INJECT_PROMPT.id
/** 注入正文的记号（只该出现在 system 那一格） */
const PRELUDE = 'PRELUDE_BODY_MARK'
/** 真 provider 回给输出节点的正文 */
const OUTPUT_TEXT = 'OUT_JSON'

const block = (id) => `[data-prompt-block="${id}"]`

/** 右栏现在这几块（按 DOM 顺序） */
function promptIds(page) {
  return page
    .locator('[data-prompt-block]')
    .evaluateAll((blocks) => blocks.map((item) => item.getAttribute('data-prompt-block')))
}

/** 断言右栏的顺序（顺带等它渲染完：先拿到非空才算） */
async function expectPromptIds(page, expected, why) {
  expect(await promptIds(page), why).toEqual(expected)
}

/** 一个真 provider 预设：请求会被 `page.route` 拦掉，不联外网 */
function realPreset() {
  return {
    ...MOCK_PRESET,
    id: 'p-real',
    name: 'real',
    provider: 'openai-compatible',
    baseUrl: 'https://mock.invalid/v1',
    apiKey: 'test-key',
    model: 'fake-model',
    streaming: false,
  }
}

/** 一条 OpenAI 形状的非流式回复（本文件只关心请求体，回包给一段正文就够） */
function plainReply(text) {
  return JSON.stringify({
    id: 'chatcmpl-1',
    object: 'chat.completion',
    created: 1,
    model: 'fake-model',
    choices: [
      {
        index: 0,
        message: { role: 'assistant', content: text },
        finish_reason: 'stop',
      },
    ],
    usage: { prompt_tokens: 3, completion_tokens: 4, total_tokens: 7 },
  })
}

test.describe('编辑器：前置注入是固定块', () => {
  test('新卡：右栏前两块是【开场】【前置注入】；每块注入都有【注入】开关、默认开，注入块没有 ×、不可拖', async ({
    page,
  }) => {
    await boot(page, { storage: { [KEYS.presets]: [MOCK_PRESET] } })
    await page.locator('[data-new-card]').click()
    const cardId = await page.locator('[data-card-id]').first().getAttribute('data-card-id')

    const cards = await readStorage(page, KEYS.cards)
    expect(cards[0].prompts.map((prompt) => prompt.id).slice(0, 2), '新卡的注入块排开场之后').toEqual([
      'opening',
      PRE_INJECT,
    ])
    expect(cards[0].prompts[1].body, '新卡的注入块正文从空开始').toBe('')
    for (const node of cards[0].chain) {
      expect(node.reads, `新卡的 ${node.id} 默认没开前置注入`).toContain(PRE_INJECT)
    }

    await page.goto(`${APP_PATH}${route.edit(cardId)}`)
    await expectPromptIds(page, ['opening', PRE_INJECT], '新卡右栏就是这两块')
    // 标题可见：块上那格名字就是卡上这一块的标题（不空、与数据一致）
    await expect(page.locator(`${block(PRE_INJECT)} [data-prompt-name]`)).toHaveText(
      cards[0].prompts[1].title,
    )
    // 删不掉（与开场同一条规矩）
    await expect(page.locator(`${block('opening')} [data-delete-prompt]`)).toHaveCount(0)
    await expect(
      page.locator(`${block(PRE_INJECT)} [data-delete-prompt]`),
      '注入块不许有删除按钮',
    ).toHaveCount(0)
    // 不可拖（结构判据：钩子与 draggable 都不出现）
    await expect(page.locator(`${block(PRE_INJECT)}[data-prompt-drag]`), '注入块不是拖源').toHaveCount(0)
    await expect(page.locator(`${block(PRE_INJECT)}[draggable="true"]`), '注入块不能 draggable').toHaveCount(
      0,
    )

    // 每个节点各有一枚【注入】开关，默认开；它不用普通读眼睛，其他公共块仍然叫【读】
    for (const node of cards[0].chain) {
      await page.locator(`[data-node-id="${node.id}"]`).click()
      const inject = page.locator(`${block(PRE_INJECT)} [data-prompt-inject]`)
      await expect(inject, `${node.id} 没显示【注入】开关`).toHaveText('注入')
      await expect(inject, `${node.id} 的注入默认必须是开的`).toHaveAttribute('data-on', 'true')
      await expect(
        page.locator(`${block(PRE_INJECT)} [data-prompt-read]`),
        '注入块不该再用普通读眼睛',
      ).toHaveCount(0)
    }
    await expect(page.locator('[data-prompt-read][data-prompt-id="opening"]'), '开场照旧有【读】').toHaveText(
      '读',
    )
    await expect(
      page.locator(`${block('opening')} [data-prompt-inject]`),
      '【注入】只属于注入块',
    ).toHaveCount(0)
  })

  test('点【注入】关掉 ⇒ 保存、刷新后仍关；别的节点不受影响；再点回开也存得下', async ({ page }) => {
    await boot(page, { storage: { [KEYS.presets]: [MOCK_PRESET] } })
    await page.locator('[data-new-card]').click()
    const cardId = await page.locator('[data-card-id]').first().getAttribute('data-card-id')
    await page.goto(`${APP_PATH}${route.edit(cardId)}`)

    const inject = page.locator(`${block(PRE_INJECT)} [data-prompt-inject]`)
    await page.locator('[data-node-id="output"]').click()
    await expect(inject, '新卡 output 的注入默认必须是开的').toHaveAttribute('data-on', 'true')
    await inject.click()
    await expect(inject, '点一下没有关掉').toHaveAttribute('data-on', 'false')

    // 另一个节点不受影响
    await page.locator('[data-node-id="check"]').click()
    await expect(inject, '关掉 output 时把 check 也关掉了').toHaveAttribute('data-on', 'true')
    await page.locator('[data-node-id="output"]').click()
    await expect(inject, '切回 output 后开关不是关的').toHaveAttribute('data-on', 'false')

    await saveCard(page)
    let stored = (await readStorage(page, KEYS.cards))[0]
    expect(stored.chain.find((node) => node.id === 'output').reads, '关掉的开关没有落盘').not.toContain(
      PRE_INJECT,
    )
    expect(stored.chain.find((node) => node.id === 'check').reads, '没动过的节点不该被改').toContain(
      PRE_INJECT,
    )

    // 刷新：读回来的是盘上那一份
    await page.reload()
    await expect(page.locator('[data-page="editor"]')).toBeVisible()
    await page.locator('[data-node-id="output"]').click()
    await expect(inject, '刷新后 output 的注入又被打开了').toHaveAttribute('data-on', 'false')
    await page.locator('[data-node-id="check"]').click()
    await expect(inject, '刷新后 check 的注入丢了').toHaveAttribute('data-on', 'true')

    // 再点回开：同样落盘
    await page.locator('[data-node-id="output"]').click()
    await inject.click()
    await expect(inject, '再点一下没有打开').toHaveAttribute('data-on', 'true')
    await saveCard(page)
    stored = (await readStorage(page, KEYS.cards))[0]
    expect(stored.chain.find((node) => node.id === 'output').reads, '重新打开的开关没有落盘').toContain(
      PRE_INJECT,
    )
  })

  test('注入块正文可编辑：保存落盘、刷新后还在，开场仍在第一位', async ({ page }) => {
    const card = withPreInjection(makeCard())
    await boot(page, { storage: { [KEYS.cards]: [card], [KEYS.presets]: [MOCK_PRESET] } })
    await page.goto(`${APP_PATH}${route.edit(CARD_ID)}`)

    await page.locator(`${block(PRE_INJECT)} [data-prompt-name]`).click()
    await expect(page.locator(block(PRE_INJECT))).toHaveAttribute('data-selected', 'true')
    await page.locator('[data-prompt-body]').fill(PRELUDE)
    await saveCard(page)

    const stored = (await readStorage(page, KEYS.cards))[0]
    expect(
      stored.prompts.find((prompt) => prompt.id === PRE_INJECT),
      '注入块的正文没有落盘',
    ).toMatchObject({ body: PRELUDE })
    expect(stored.prompts.map((prompt) => prompt.id).slice(0, 2), '保存后开场仍在第一位').toEqual([
      'opening',
      PRE_INJECT,
    ])

    // 刷新：改过的正文还在（读回来的是盘上那一份）
    await page.reload()
    await expect(page.locator('[data-page="editor"]')).toBeVisible()
    await page.locator(`${block(PRE_INJECT)} [data-prompt-name]`).click()
    await expect(page.locator('[data-prompt-body]'), '刷新后注入正文丢了').toHaveValue(PRELUDE)
  })

  test('旧卡缺这块：打开编辑器自动出现在开场之后；只是读，保存才落盘', async ({ page }) => {
    const old = makeCard()
    expect(
      old.prompts.map((prompt) => prompt.id),
      '夹具卡是旧卡形状',
    ).toEqual(['opening', 'pr1', 'pr2'])
    const rawBefore = JSON.stringify([old])
    await boot(page, { storage: { [KEYS.cards]: [old], [KEYS.presets]: [MOCK_PRESET] } })
    await page.goto(`${APP_PATH}${route.edit(CARD_ID)}`)

    await expectPromptIds(page, ['opening', PRE_INJECT, 'pr1', 'pr2'], '旧卡读入时补在开场之后')
    expect(await readRaw(page, KEYS.cards), '只是读：盘上的旧卡一个字节都不许动').toBe(rawBefore)

    // 旧卡迁移保留「一直注入」：每个节点的【注入】都显示开
    const inject = page.locator(`${block(PRE_INJECT)} [data-prompt-inject]`)
    for (const node of old.chain) {
      await page.locator(`[data-node-id="${node.id}"]`).click()
      await expect(inject, `旧卡迁移后 ${node.id} 的注入不是开的`).toHaveAttribute('data-on', 'true')
    }

    await saveCard(page)
    const stored = (await readStorage(page, KEYS.cards))[0]
    expect(
      stored.prompts.map((prompt) => prompt.id),
      '保存时这块自然落下',
    ).toEqual(['opening', PRE_INJECT, 'pr1', 'pr2'])
    expect(stored.prompts[1].body, '补出来的是一块空正文').toBe('')
    for (const node of stored.chain) {
      expect(node.reads, `保存时 ${node.id} 的注入开关没落下`).toContain(PRE_INJECT)
    }
  })

  test('别的块插不到注入块前面：零写入；随后合法换序照常生效（阳性对照）', async ({ page }) => {
    const card = withPreInjection(makeCard())
    await boot(page, { storage: { [KEYS.cards]: [card], [KEYS.presets]: [MOCK_PRESET] } })
    await page.goto(`${APP_PATH}${route.edit(CARD_ID)}`)
    await expectPromptIds(page, ['opening', PRE_INJECT, 'pr1', 'pr2'], '起点顺序')
    const raw = await readRaw(page, KEYS.cards)

    await dragRow(page, block('pr1'), block(PRE_INJECT), 'before')
    await expectPromptIds(page, ['opening', PRE_INJECT, 'pr1', 'pr2'], '注入块前面不许插任何块')
    expect(await readRaw(page, KEYS.cards), '被拒的拖拽不能写盘').toBe(raw)

    // 反向也不行：注入块自己不是拖源
    await dragRow(page, block(PRE_INJECT), block('pr1'), 'after')
    await expectPromptIds(page, ['opening', PRE_INJECT, 'pr1', 'pr2'], '注入块不能当拖源')
    expect(await readRaw(page, KEYS.cards), '注入块当不了拖源，也就不能写盘').toBe(raw)

    await saveCard(page)
    expect(await readStorage(page, KEYS.cards), '草稿里不能留半截换序').toEqual([card])

    // 阳性对照：同一条拖拽管线是活的（普通块之间的换序必须真的生效）
    await dragRow(page, block('pr2'), block('pr1'), 'before')
    await expectPromptIds(page, ['opening', PRE_INJECT, 'pr2', 'pr1'], '阳性对照：换序必须真的生效')
  })
})

test.describe('游戏页：注入正文走 system 前置', () => {
  test('真 provider：每个节点的请求都是 [system 正文, user 提示词]，正文不进 user 文本', async ({ page }) => {
    const requests = []
    await page.route('**/chat/completions', async (intercepted) => {
      requests.push(intercepted.request().postDataJSON())
      await intercepted.fulfill({
        status: 200,
        headers: { 'content-type': 'application/json' },
        body: plainReply(OUTPUT_TEXT),
      })
    })

    const card = withPreInjection(makeCard(), PRELUDE)
    await boot(page, {
      storage: {
        [KEYS.cards]: [card],
        [KEYS.saves]: [makeSave(card)],
        [KEYS.presets]: [realPreset()],
      },
    })
    await openStory(page, CARD_ID, 's1')
    await playTurn(page, 'act one', 1)

    expect(requests, '四个节点各一次调用').toHaveLength(4)
    for (const [index, body] of requests.entries()) {
      expect(body.messages, `第 ${index + 1} 跳必须是「前置 + user」两条`).toHaveLength(2)
      expect(body.messages[0], `第 ${index + 1} 跳的 messages[0] 必须是 system 前置`).toEqual({
        role: 'system',
        content: PRELUDE,
      })
      expect(body.messages[1].role, `第 ${index + 1} 跳的 messages[1] 必须是 user`).toBe('user')
      expect(
        body.messages[1].content,
        `第 ${index + 1} 跳把注入正文混进了 user 文本（那样会发两遍）`,
      ).not.toContain(PRELUDE)
    }
    // user 那一格确实是拼好的提示词（不是空串）：输出节点这一跳带着它自己的节点提示词
    expect(requests[3].messages[1].content, 'user 那一格不是拼好的提示词').toContain('NODE_OUT')
    await expect(page.locator('[data-line="narration"]')).toHaveText(OUTPUT_TEXT)
  })

  // 评审 P2-3：上面那条是**非流式**（generateText）。流式那条路（streamText）AI SDK 默认拒绝
  // `messages` 里的 system 消息 —— 少了 `allowSystemInMessages` 请求根本发不出去，必须单独有一条判据。
  test('真 provider + 流式预设：每个节点的请求仍是 [system 正文, user]，正文照样逐段出来', async ({
    page,
  }) => {
    const requests = []
    await page.route('**/chat/completions', async (intercepted) => {
      requests.push(intercepted.request().postDataJSON())
      await intercepted.fulfill({
        status: 200,
        headers: { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' },
        body: openAiSse(['ALPHA', 'BETA']),
      })
    })

    const card = withPreInjection(makeCard(), PRELUDE)
    await boot(page, {
      storage: {
        [KEYS.cards]: [card],
        [KEYS.saves]: [makeSave(card)],
        // 四条预设都开流式 ⇒ 每一跳都走 streamText
        [KEYS.presets]: [{ ...realPreset(), streaming: true }],
      },
    })
    await openStory(page, CARD_ID, 's1')
    await playTurn(page, 'act one', 1)

    expect(requests, '四个节点各一次调用').toHaveLength(4)
    for (const [index, body] of requests.entries()) {
      expect(body.stream, `第 ${index + 1} 跳没走流式`).toBe(true)
      expect(body.messages, `第 ${index + 1} 跳必须是「system + user」两条`).toHaveLength(2)
      expect(body.messages[0], `第 ${index + 1} 跳的 messages[0] 必须是 system 前置`).toEqual({
        role: 'system',
        content: PRELUDE,
      })
      expect(body.messages[1].role, `第 ${index + 1} 跳的 messages[1] 必须是 user`).toBe('user')
      expect(
        body.messages[1].content,
        `第 ${index + 1} 跳把注入正文混进了 user 文本（那样会发两遍）`,
      ).not.toContain(PRELUDE)
    }
    // 流式正文拼起来就是叙事（证明这一回合真的跑完了、不是被 AI SDK 拒了之后吞掉）
    await expect(page.locator('[data-line="narration"]')).toHaveText('ALPHABETA')
  })

  test('真 provider：注入正文是空（旧卡补出来的空块）⇒ 只发 user 一条', async ({ page }) => {
    const requests = []
    await page.route('**/chat/completions', async (intercepted) => {
      requests.push(intercepted.request().postDataJSON())
      await intercepted.fulfill({
        status: 200,
        headers: { 'content-type': 'application/json' },
        body: plainReply(OUTPUT_TEXT),
      })
    })

    // 旧卡：卡与存档快照都没有这块 ⇒ 读入时补一块空正文
    const old = makeCard()
    await boot(page, {
      storage: {
        [KEYS.cards]: [old],
        [KEYS.saves]: [makeSave(old)],
        [KEYS.presets]: [realPreset()],
      },
    })
    await openStory(page, CARD_ID, 's1')
    await playTurn(page, 'act one', 1)

    expect(requests, '四个节点各一次调用').toHaveLength(4)
    for (const [index, body] of requests.entries()) {
      expect(body.messages, `第 ${index + 1} 跳：空正文时只许有 user 一条`).toHaveLength(1)
      expect(body.messages[0].role).toBe('user')
    }
  })

  test('按节点开关：同一个回合里关掉的节点不发 system，开着的节点发；两边 user 都不含正文', async ({
    page,
  }) => {
    const requests = []
    await page.route('**/chat/completions', async (intercepted) => {
      requests.push(intercepted.request().postDataJSON())
      await intercepted.fulfill({
        status: 200,
        headers: { 'content-type': 'application/json' },
        body: plainReply(OUTPUT_TEXT),
      })
    })

    // 同一张卡、同一个回合两跳：time 关掉注入，output 开着
    const base = withPreInjection(makeCard(), PRELUDE)
    const card = {
      ...base,
      chain: [
        { ...base.chain.find((node) => node.id === 'time'), reads: [] },
        { ...base.chain.find((node) => node.id === 'output'), reads: [PRE_INJECT], readsUpstream: ['time'] },
      ],
    }
    await boot(page, {
      storage: {
        [KEYS.cards]: [card],
        [KEYS.saves]: [makeSave(card)],
        [KEYS.presets]: [realPreset()],
      },
    })
    await openStory(page, CARD_ID, 's1')
    await playTurn(page, 'act one', 1)

    expect(requests, '两个节点各一次调用').toHaveLength(2)
    // 两跳的 user 文本都带着各自的节点提示词，靠它认领是哪一跳（不靠请求顺序）
    const contentOf = (body) => body.messages[body.messages.length - 1].content
    const off = requests.find((body) => contentOf(body).includes('NODE_TIME'))
    const on = requests.find((body) => contentOf(body).includes('NODE_OUT'))
    expect(off, '没找到关掉注入的 time 节点那一跳').toBeDefined()
    expect(on, '没找到打开注入的 output 节点那一跳').toBeDefined()

    expect(off.messages, '关掉注入的节点不许拿到 system 消息').toHaveLength(1)
    expect(off.messages[0].role, '关掉注入的节点只剩 user 一条').toBe('user')
    expect(off.messages[0].content, '关掉注入的 user 文本里混进了注入正文').not.toContain(PRELUDE)

    expect(
      on.messages.map((message) => message.role),
      '打开注入的节点必须是 [system, user]',
    ).toEqual(['system', 'user'])
    expect(on.messages[0], '打开注入的 system 消息不是注入正文').toEqual({
      role: 'system',
      content: PRELUDE,
    })
    expect(on.messages[1].content, 'user 文本里混进了注入正文（那样会发两遍）').not.toContain(PRELUDE)
    await expect(page.locator('[data-line="narration"]')).toHaveText(OUTPUT_TEXT)
  })
})
