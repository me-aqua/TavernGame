/**
 * 本机配图 · 生图节点的历史窗口（2026-12-16 第 2 关 · 纯函数）。
 *
 * 契约：`.team/test/2026-12-16/契约与测试.md` §3。
 * 口径：story n + 最近 N 条行动（n..n-N+1）+ 前 N 条故事（n-1..n-N）；
 * 缺失的更早数据省略。N=0 只有 story n（**不含 action n**）。
 *
 * 和普通对话节点的 `historyTurns` 不是同一把尺（那条是叙事 N 条 + 历史行动 N-1 条），
 * 别把 `prompt.ts` 的 `historyLines` 直接当成生图窗口。
 */
import { describe, expect, it } from 'vitest'
import { loadModule } from './support/load.js'

const loadImage = () => loadModule('core/image.ts', () => import('../src/core/image.ts'))

/** 一轮 = 一条 action + 若干 narration（默认一条）；轮号 = action 在事件流里的次序（1 基） */
function eventsOf(turns, narrationsByTurn = {}) {
  const events = []
  for (const turn of turns) {
    const at = `2026-01-01T00:00:${String(turn).padStart(2, '0')}.000Z`
    events.push({ type: 'action', text: `A${turn}`, at })
    for (const text of narrationsByTurn[turn] ?? [`N${turn}`]) {
      events.push({ type: 'narration', text, at })
    }
  }
  return events
}

const labelOf = (entry) => `${entry.type}:${entry.turn}:${entry.text}`

async function windowOf({ turn, historyTurns, events = eventsOf([1, 2, 3, 4]) }) {
  const { imageHistoryWindow } = await loadImage()
  return imageHistoryWindow({ events, turn, historyTurns }).map(labelOf)
}

describe('生图历史窗口：N=0 / N=1 / N=2（契约给的三条口径）', () => {
  it('N=0 ⇒ 只有 story n（不含 action n）', async () => {
    expect(await windowOf({ turn: 3, historyTurns: 0 })).toEqual(['narration:3:N3'])
  })

  it('N=1 ⇒ story n-1 + action n + story n', async () => {
    expect(await windowOf({ turn: 3, historyTurns: 1 })).toEqual([
      'narration:2:N2',
      'action:3:A3',
      'narration:3:N3',
    ])
  })

  it('N=2 ⇒ story n-2 + action n-1 + story n-1 + action n + story n', async () => {
    expect(await windowOf({ turn: 3, historyTurns: 2 })).toEqual([
      'narration:1:N1',
      'action:2:A2',
      'narration:2:N2',
      'action:3:A3',
      'narration:3:N3',
    ])
  })
})

describe('生图历史窗口：一般式与边界', () => {
  it('N=3、n=3 ⇒ 最近 3 条行动（A1..A3）+ 前 3 条故事（缺 story 0 ⇒ 省略）+ story 3', async () => {
    expect(await windowOf({ turn: 3, historyTurns: 3 })).toEqual([
      'action:1:A1',
      'narration:1:N1',
      'action:2:A2',
      'narration:2:N2',
      'action:3:A3',
      'narration:3:N3',
    ])
  })

  it('N 大于已有历史 ⇒ 取现有的，不补空条目', async () => {
    expect(await windowOf({ turn: 3, historyTurns: 5 })).toEqual([
      'action:1:A1',
      'narration:1:N1',
      'action:2:A2',
      'narration:2:N2',
      'action:3:A3',
      'narration:3:N3',
    ])
  })

  it('更早的故事缺失 ⇒ 省略；目标 2、N=3 只出 A1/N1/A2/N2', async () => {
    expect(await windowOf({ turn: 2, historyTurns: 3 })).toEqual([
      'action:1:A1',
      'narration:1:N1',
      'action:2:A2',
      'narration:2:N2',
    ])
  })

  it('第 1 轮的任何 N 都只出 A1/N1（没有更早的历史）', async () => {
    expect(await windowOf({ turn: 1, historyTurns: 2 })).toEqual(['action:1:A1', 'narration:1:N1'])
  })

  it('目标之后的事件不参与窗口（只到 story n）', async () => {
    expect(await windowOf({ turn: 2, historyTurns: 2 })).toEqual([
      'action:1:A1',
      'narration:1:N1',
      'action:2:A2',
      'narration:2:N2',
    ])
  })

  it('同一轮多条叙事都在窗口里（story 按轮选，不按条数）', async () => {
    const events = eventsOf([1, 2], { 1: ['N1a', 'N1b'] })
    expect(await windowOf({ turn: 2, historyTurns: 1, events })).toEqual([
      'narration:1:N1a',
      'narration:1:N1b',
      'action:2:A2',
      'narration:2:N2',
    ])
  })

  it('目标 story 缺失 ⇒ 不补空条目（缺失的轮省略）', async () => {
    expect(await windowOf({ turn: 4, historyTurns: 1, events: eventsOf([1, 2, 3]) })).toEqual([
      'narration:3:N3',
    ])
  })

  it('纯函数：不改入参事件数组', async () => {
    const events = eventsOf([1, 2, 3])
    const before = JSON.stringify(events)
    await windowOf({ turn: 3, historyTurns: 2, events })
    expect(JSON.stringify(events)).toBe(before)
  })
})
