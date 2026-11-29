/**
 * 提示词标记 + 历史语义判据（阶段 2 · 提示词结构这一票）。
 *
 * 五段固定顺序，每段带自己的标记：
 *   `<公共提示词·{title}>`（**每块一个**）→ `<世界状态树>` → `<游戏历史记录>` → `<上游输出·{nodeName}>` → `<节点提示词>`
 * 空段连标记一起省略；历史块按 `historyTurns` 取事件：
 *   · `0` ⇒ 只有本回合行动；
 *   · `1` ⇒ 最近一条 narration + 本回合行动（**不含**上一个 action）；
 *   · `2` ⇒ 上一条 action + 最近两条 narration + 本回合行动，按事件时间穿插、不重复。
 *
 * ⚠️ `=2` 的块内顺序在这一份里钉的是：`narr2, action3, narr3, action4`
 * （「previous action」= 紧邻本回合的那一个 action，它在自己的 narration 之前）。
 * 若组长要的是别的穿插方式，改这一条判据即可 —— 别改实现去迁就判据。
 *
 * 断言只认「标记 + 事件正文 + 它们的位置」：行动行的前缀（`> ` 之类）与段间分隔符归实现，不钉。
 */
import { describe, expect, it } from 'vitest'
import { makeCard, makeSave, turnEvents } from './support/fixtures.js'
import { loadModule } from './support/load.js'

const loadPrompt = () => loadModule('core/prompt.ts', () => import('../src/core/prompt.ts'))

/** 三个已完成回合（记号互不为子串）+ 本回合行动 */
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

const outputOf = (card) => card.chain.find((node) => node.id === 'output')

/** 段标记的形状（`{title}` / `{nodeName}` 是变量，用 `[^>]*` 吃） */
const MARKER_PATTERNS = [
  /<公共提示词·[^>]*>/g,
  /<世界状态树>/g,
  /<游戏历史记录>/g,
  /<上游输出·[^>]*>/g,
  /<节点提示词>/g,
]

/** 按出现顺序收集所有标记（带位置） */
function markerHits(text) {
  const hits = []
  for (const pattern of MARKER_PATTERNS) {
    for (const match of text.matchAll(pattern)) {
      hits.push({ marker: match[0], index: match.index })
    }
  }
  return hits.sort((a, b) => a.index - b.index)
}

/** 取某个标记对应的段正文：从标记开始，到**下一个**标记之前（最后一段到结尾） */
function sectionOf(text, marker) {
  const hits = markerHits(text)
  const at = hits.findIndex((hit) => hit.marker === marker)
  if (at < 0) return null
  const start = hits[at].index
  const end = at + 1 < hits.length ? hits[at + 1].index : text.length
  return text.slice(start, end)
}

/** 一次性拼提示词（默认：三个已完成回合的存档、输出节点；`save` 可换成新存档 / 一回合存档） */
async function promptOf({ card = makeCard(), save, node, action = 'act four', outputs } = {}) {
  const { buildPrompt } = await loadPrompt()
  return buildPrompt({
    card,
    save: save ?? saveWithThreeTurns(card),
    node: node ?? outputOf(card),
    action,
    outputs: outputs ?? { check: 'UP_CHECK', extra: 'UP_EXTRA' },
  })
}

describe('提示词标记：每一段都有自己的标记，顺序固定', () => {
  it('七处标记按契约顺序出现（两块公共提示词各一个、上游按节点名各一个）', async () => {
    const text = await promptOf()
    expect(
      markerHits(text).map((hit) => hit.marker),
      '标记不是「每段一个、按固定顺序」',
    ).toEqual([
      '<公共提示词·tone>',
      '<公共提示词·style>',
      '<世界状态树>',
      '<游戏历史记录>',
      '<上游输出·check>',
      '<上游输出·extra>',
      '<节点提示词>',
    ])
  })

  it('标记后面紧跟着自己那一段的正文（不是把正文全堆在最后）', async () => {
    const text = await promptOf()
    const checks = [
      ['<公共提示词·tone>', 'BODY_ONE'],
      ['<公共提示词·style>', 'BODY_TWO'],
      ['<世界状态树>', 'VAL_PLACE_A1'],
      ['<游戏历史记录>', 'act four'],
      ['<上游输出·check>', 'UP_CHECK'],
      ['<上游输出·extra>', 'UP_EXTRA'],
      ['<节点提示词>', 'NODE_OUT'],
    ]
    for (const [marker, body] of checks) {
      const section = sectionOf(text, marker)
      expect(section, `${marker} 没出现在提示词里`).not.toBeNull()
      expect(section, `${marker} 后面不是它自己的正文 ${body}`).toContain(body)
    }
  })

  it('空段连标记一起省略：什么都不读、没有上游输出、节点提示词为空 ⇒ 只剩历史标记', async () => {
    const card = makeCard()
    const node = {
      ...outputOf(card),
      reads: [],
      readsUpstream: [],
      prompt: '',
      historyTurns: 0,
    }
    const text = await promptOf({ card, node, outputs: {} })
    expect(markerHits(text).map((hit) => hit.marker)).toEqual(['<游戏历史记录>'])
    // 历史块本身不为空（有本回合行动）⇒ 它的标记要留着
    expect(sectionOf(text, '<游戏历史记录>')).toContain('act four')
  })

  it('本节点提示词为空 ⇒ `<节点提示词>` 不出现；上游没输出 ⇒ 那个上游标记不出现', async () => {
    const card = makeCard()
    const node = { ...outputOf(card), prompt: '', readsUpstream: ['check', 'extra'] }
    const text = await promptOf({ card, node, outputs: { check: 'UP_CHECK', extra: '' } })
    expect(text).not.toContain('<节点提示词>')
    expect(text).toContain('<上游输出·check>')
    expect(text).not.toContain('<上游输出·extra>')
  })
})

/**
 * 历史条目的**格式与预算**已搬到 `prompt-history-tags.test.js`（2026-11-29：历史块改成
 * `<开场·故事输出>` / `<第N轮·玩家输入>` / `<第N轮·故事输出>` 三套标记，行动不再带 `> ` 前缀）。
 * 这一份只留「五段标记的顺序 + 空段省略」。
 */
