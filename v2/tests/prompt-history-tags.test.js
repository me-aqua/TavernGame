/**
 * 提示词 · 历史块的**标签编号**（2026-11-29 老板口述，组长派卡；标签用「轮」）。
 *
 * 形状：历史块里每一格都带一个**自己的标记**，正文跟在标记后面（标记行独立成行）：
 *
 * ```text
 * <游戏历史记录>
 * <开场·故事输出>
 * 傍晚的晨风镇下着细雨……
 * <第1轮·玩家输入>
 * 推门走进酒馆
 * <第1轮·故事输出>
 * 炉火和麦酒的气味一起涌出来。
 * <第2轮·玩家输入>
 * ……
 * ```
 *
 * 规则（这一份逐条钉）：
 *   · 标记串**逐字**就是 `<开场·故事输出>` / `<第N轮·玩家输入>` / `<第N轮·故事输出>`；
 *   · **本轮玩家的行动**用 `第 save.turn + 1 轮·玩家输入`（历史里第 1..k 轮是已经跑完的轮次）；
 *   · **同一轮的多条叙事只出一个** `<第N轮·故事输出>`，正文连着排（不按条数复制标记）；
 *   · 历史里**不再有 `> ` 前缀**（行动 / 叙事靠标记区分，不靠前缀）；
 *   · `historyTurns` 的预算口径**一个字没改**：叙事 ≤ `historyTurns` 条、历史行动 ≤ `historyTurns - 1` 条、
 *     开场白占叙事预算；`historyTurns = 0` ⇒ 只有本轮那条输入标记。
 *
 * 判据只认「标记串 + 标记顺序 + 每段正文」；正文换行 / 段间空行 / 缩进是排版自由，不钉。
 */
import { describe, expect, it } from 'vitest'
import { makeCard, makeSave, turnEvents } from './support/fixtures.js'
import { loadModule } from './support/load.js'

const loadPrompt = () => loadModule('core/prompt.ts', () => import('../src/core/prompt.ts'))

const HISTORY_MARKER = '<游戏历史记录>'
/** 三种标记的**逐字**形状（`第N轮` 后面不许有空格，`·` 是 U+00B7） */
const TAG = /^<(?:开场|第\d+轮)·(?:玩家输入|故事输出)>$/

const outputOf = (card) => card.chain.find((node) => node.id === 'output')

/** 三个已完成回合（记号互不为子串）+ 本轮行动（save.turn = 3 ⇒ 本轮是第 4 轮） */
function saveWithThreeTurns(card) {
  return makeSave(card, {
    turn: 3,
    events: [
      ...turnEvents(1, 'act one', 'NARR_ONE'),
      ...turnEvents(2, 'act two', 'NARR_TWO'),
      ...turnEvents(3, 'act three', 'NARR_THREE'),
    ],
  })
}

/** 拼提示词（默认：三回合存档 + 输出节点 + 本轮行动 `act four`） */
async function promptOf({ card = makeCard(), save, node, action = 'act four', outputs = {} } = {}) {
  const { buildPrompt } = await loadPrompt()
  return buildPrompt({
    card,
    save: save ?? saveWithThreeTurns(card),
    node: node ?? outputOf(card),
    action,
    outputs,
  })
}

/** 历史块（`\n\n` 分段，段以标记开头；没有这一段 ⇒ null） */
function historyBlockOf(prompt) {
  return prompt.split('\n\n').find((block) => block.startsWith(HISTORY_MARKER)) ?? null
}

/**
 * 把历史块解析成 `[{ tag, body }]`：遇到标记就开一格，正文到下一个标记为止。
 * 这样无论实现把正文写在标记同一行还是下一行都判得了（排版归实现，标签归契约）。
 */
function entriesOf(block) {
  const text = block.slice(HISTORY_MARKER.length)
  const hits = [...text.matchAll(/<(?:开场|第\d+轮)·(?:玩家输入|故事输出)>/g)].map((match) => ({
    tag: match[0],
    start: match.index + match[0].length,
    at: match.index,
  }))
  return hits.map((hit, index) => ({
    tag: hit.tag,
    body: text.slice(hit.start, index + 1 < hits.length ? hits[index + 1].at : text.length).trim(),
  }))
}

/** 某一格的正文按行切开（空行丢掉）——「同一轮多条叙事连着排」靠它判 */
function linesOf(body) {
  return body
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '')
}

/** 历史块里不许出现 `> ` 前缀（行动 / 叙事靠标记区分） */
function expectNoPrefix(block, note) {
  expect(block, `${note}：历史块里不许再有 \`> \` 前缀`).not.toMatch(/^> /m)
  for (const entry of entriesOf(block)) {
    expect(entry.body.startsWith('>'), `${note}：${entry.tag} 的正文带上了 \`>\``).toBe(false)
  }
}

describe('历史块标签 · 逐字形状与顺序', () => {
  it('新存档（没有事件）+ historyTurns=1 ⇒ 开场 + 本轮输入，两个标记逐字', async () => {
    const card = makeCard()
    card.prompts = card.prompts.map((prompt) =>
      prompt.id === 'opening' ? { ...prompt, body: 'OPENING_OP' } : prompt,
    )
    const block = historyBlockOf(
      await promptOf({
        card,
        save: makeSave(card),
        node: { ...outputOf(card), historyTurns: 1 },
        action: 'ACT_CURRENT',
      }),
    )
    const entries = entriesOf(block)
    expect(entries.map((entry) => entry.tag)).toEqual(['<开场·故事输出>', '<第1轮·玩家输入>'])
    expect(entries[0].body).toBe('OPENING_OP')
    expect(entries[1].body).toBe('ACT_CURRENT')
    expectNoPrefix(block, '新存档')
  })

  it('三回合 + historyTurns=3 ⇒ 叙事留三条、历史行动只留最近两条，本轮用第 save.turn+1 轮标记', async () => {
    const block = historyBlockOf(await promptOf({}))
    const entries = entriesOf(block)
    expect(
      entries.map((entry) => entry.tag),
      '预算不变：叙事 ≤ turns（n1/n2/n3 都在），历史行动 ≤ turns − 1（a1 不进；a2/a3 在）',
    ).toEqual([
      '<第1轮·故事输出>',
      '<第2轮·玩家输入>',
      '<第2轮·故事输出>',
      '<第3轮·玩家输入>',
      '<第3轮·故事输出>',
      '<第4轮·玩家输入>',
    ])
    expect(entries.map((entry) => entry.body)).toEqual([
      'NARR_ONE',
      'act two',
      'NARR_TWO',
      'act three',
      'NARR_THREE',
      'act four',
    ])
    expect(entries, 'historyTurns = 3 ⇒ 六个标记（五格历史 + 本轮输入）').toHaveLength(6)
    expect(block, '第一个行动（act one）超出 turns − 1 的预算，不许进块').not.toContain('act one')
    for (const entry of entries) expect(entry.tag, `标记形状不对：${entry.tag}`).toMatch(TAG)
    expect(block, '「本轮」是第 save.turn + 1 = 第 4 轮，不许落成第 3 或第 5').toContain('<第4轮·玩家输入>')
    expect(block).not.toContain('<第5轮·玩家输入>')
    expect(block, '本轮还没有故事输出').not.toContain('<第4轮·故事输出>')
    expectNoPrefix(block, '三回合')
  })

  it('同一轮的多条叙事只出一个故事标记，正文连着排', async () => {
    const card = makeCard()
    const save = makeSave(card, {
      turn: 1,
      events: [
        ...turnEvents(1, 'act one', 'NARR_ONE_A'),
        { type: 'narration', text: 'NARR_ONE_B', at: '2026-01-01T00:00:02.000Z' },
      ],
    })
    const block = historyBlockOf(await promptOf({ card, save, action: 'ACT_CURRENT' }))
    const entries = entriesOf(block)
    expect(
      entries.map((entry) => entry.tag),
      '第一条叙事一个标记，第二条**复用**那个标记',
    ).toEqual(['<第1轮·玩家输入>', '<第1轮·故事输出>', '<第2轮·玩家输入>'])
    expect(linesOf(entries[1].body), '两条叙事按时间排在同一个标记下').toEqual(['NARR_ONE_A', 'NARR_ONE_B'])
    expect(block.split('<第1轮·故事输出>').length - 1, '同一轮的故事标记只出一个').toBe(1)
  })

  it('历史里没有 `> ` 前缀（行动 / 叙事都不带）', async () => {
    const block = historyBlockOf(await promptOf({}))
    expect(block, '提示词里应当有历史块').not.toBeNull()
    expect(block, '块里每一行都不许以 `> ` 开头').not.toMatch(/^>\s/m)
    expect(block, '正文里也不许带 `> ` 前缀').not.toContain('> act')
    expect(block).not.toContain('> NARR')
  })
})

describe('历史块标签 · historyTurns 预算不变', () => {
  it('historyTurns=0 ⇒ 只有本轮那条输入标记（没有开场、没有历史）', async () => {
    const card = makeCard()
    card.prompts = card.prompts.map((prompt) =>
      prompt.id === 'opening' ? { ...prompt, body: 'OPENING_OP' } : prompt,
    )
    const block = historyBlockOf(
      await promptOf({
        card,
        node: { ...outputOf(card), historyTurns: 0 },
        action: 'ACT_CURRENT',
      }),
    )
    expect(entriesOf(block).map((entry) => entry.tag)).toEqual(['<第4轮·玩家输入>'])
    expect(block).not.toContain('OPENING_OP')
    expect(block, 'historyTurns=0 也不该带更早的回合').not.toContain('NARR_THREE')
  })

  it('historyTurns=1 ⇒ 最近一条叙事 + 本轮输入；上一个行动不进块', async () => {
    const card = makeCard()
    const node = { ...outputOf(card), historyTurns: 1 }
    const block = historyBlockOf(await promptOf({ card, node }))
    expect(entriesOf(block).map((entry) => entry.tag)).toEqual(['<第3轮·故事输出>', '<第4轮·玩家输入>'])
    expect(block).toContain('NARR_THREE')
    expect(block).not.toContain('act three')
    expect(block).not.toContain('NARR_TWO')
  })

  it('historyTurns=2 ⇒ narr2 → action3 → narr3 → 本轮（按时间、标记各一格）', async () => {
    const card = makeCard()
    const node = { ...outputOf(card), historyTurns: 2 }
    const block = historyBlockOf(await promptOf({ card, node }))
    expect(entriesOf(block).map((entry) => entry.tag)).toEqual([
      '<第2轮·故事输出>',
      '<第3轮·玩家输入>',
      '<第3轮·故事输出>',
      '<第4轮·玩家输入>',
    ])
    for (const gone of ['NARR_ONE', 'act two']) {
      expect(block, `historyTurns=2 不该带 ${gone}`).not.toContain(gone)
    }
  })

  it('开场白占叙事预算：跑完一回合后 historyTurns=1 ⇒ 开场白让位给最近那条叙事', async () => {
    const card = makeCard()
    card.prompts = card.prompts.map((prompt) =>
      prompt.id === 'opening' ? { ...prompt, body: 'OPENING_OP' } : prompt,
    )
    const save = makeSave(card, { turn: 1, events: turnEvents(1, 'act one', 'NARR_ONE') })
    const node = { ...outputOf(card), historyTurns: 1 }
    const block = historyBlockOf(await promptOf({ card, save, node }))
    expect(entriesOf(block).map((entry) => entry.tag)).toEqual(['<第1轮·故事输出>', '<第2轮·玩家输入>'])
    expect(block).not.toContain('OPENING_OP')
  })

  it('开场白正文为空 ⇒ 没有开场那个标记（也不留空条目）', async () => {
    const card = makeCard()
    const node = { ...outputOf(card), historyTurns: 1 }
    const block = historyBlockOf(await promptOf({ card, save: makeSave(card), node }))
    expect(entriesOf(block).map((entry) => entry.tag)).toEqual(['<第1轮·玩家输入>'])
    expect(block).not.toContain('<开场·故事输出>')
  })
})
