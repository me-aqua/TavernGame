/**
 * 验收后修 · 工具调用的「前 / 后」快照（第 2 关契约）。
 *
 * 契约：每次成功执行的工具调用，进 `trace.toolCalls` 时除 `result` 之外还带
 *   · `before` = 执行前**被寻址那一格**的状态值；
 *   · `after`  = 执行后同一格的状态值。
 * `advance_time` 的前 / 后是**格式化后的时间串**；`write_state` 的前 / 后是目标值 ——
 * **数组字段引用**（`4.4.1`）不是值路径，前 / 后取它所属的**整个容器列表**，不是那一列。
 *
 * 🔴 模型的回复由 `vi.mock('../src/core/mock.ts')` 按节点脚本化：真 mock 只会写
 *   `writable` 里的第一个文字值路径，造不出「写数组字段列」这条地址；引擎、提示词、
 *   工具执行、存档校验都走产品原路。
 */
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { nestedCard } from './support/array-fixtures.js'
import { MOCK_PRESET, nodeModelsFor } from './support/fixtures.js'
import { loadModule } from './support/load.js'

const model = vi.hoisted(() => ({ queue: [] }))

vi.mock('../src/core/mock.ts', () => ({
  mockReply: async ({ node }) => {
    if (node.id === 'output') return { text: 'OUT', reasoning: '', toolCalls: [], usage: null }
    const next = model.queue.shift()
    if (!next) throw new Error(`模型调用超出脚本：${node.id}`)
    return next
  },
}))

const SAMPLE = join(dirname(fileURLToPath(import.meta.url)), '..', 'src', 'data', 'sample-card.json')

const loadEngine = () => loadModule('core/engine.ts', () => import('../src/core/engine.ts'))
const loadState = () => loadModule('core/statetree.ts', () => import('../src/core/statetree.ts'))

function sampleCard() {
  return JSON.parse(readFileSync(SAMPLE, 'utf8'))
}

/** 一次脚本化的模型回复 */
function reply(toolCalls = [], text = '') {
  return { text, reasoning: '', toolCalls, usage: null }
}

/** 跑一回合；返回可按节点找 trace 的结果 */
async function turn(card) {
  const { initialTreeOf } = await loadState()
  const { runTurn } = await loadEngine()
  const save = {
    schemaVersion: 1,
    id: 's-before-after',
    cardId: card.id,
    cardSnapshot: JSON.parse(JSON.stringify(card)),
    name: 'save one',
    turn: 0,
    tree: initialTreeOf(card),
    events: [],
    updatedAt: '2026-01-01T00:00:00.000Z',
  }
  return runTurn({
    card,
    save,
    presets: [MOCK_PRESET],
    nodePresets: nodeModelsFor(card),
    action: 'act one',
  })
}

function traceOf(result, nodeId) {
  const trace = result.events.find((event) => event.type === 'trace' && event.detail.nodeId === nodeId)
  if (!trace) throw new Error(`没有 ${nodeId} 的 trace 事件`)
  return trace.detail
}

describe('引擎 trace：工具调用的前 / 后快照', () => {
  beforeEach(() => {
    model.queue.length = 0
  })

  it('advance_time：前 / 后都是格式化时间串（旧 / 新），不是只留推进后的结果', async () => {
    const card = sampleCard()
    model.queue.push(
      reply([{ name: 'advance_time', args: { amount: 2, unit: 'hour' } }]),
      reply([]),
      reply([]),
    )

    const result = await turn(card)
    const time = traceOf(result, 'time')
    expect(time.toolCalls).toEqual([
      {
        name: 'advance_time',
        args: { amount: 2, unit: 'hour' },
        result: '1024-09-17 20:30（周五）',
        before: '1024-09-17 18:30（周五）',
        after: '1024-09-17 20:30（周五）',
      },
    ])
    expect(result.save.tree['0'], '存档里的时间真的推进了').toMatchObject({ hour: 20, minute: 30 })
  })

  it('write_state（直接值路径）：前 = 旧值、后 = 新值，与 result 同值', async () => {
    const card = sampleCard()
    model.queue.push(
      reply([]),
      reply([]),
      reply([{ name: 'write_state', args: { path: '4.1', value: '女' } }]),
    )

    const result = await turn(card)
    const node = traceOf(result, 'node-1')
    expect(node.toolCalls).toEqual([
      {
        name: 'write_state',
        args: { path: '4.1', value: '女' },
        result: '女',
        before: '男',
        after: '女',
      },
    ])
    expect(result.save.tree['4.1']).toBe('女')
  })

  it('write_state（数组字段引用 4.4.1）：前 / 后取整个容器列表，不是那一列', async () => {
    const card = sampleCard()
    const values = ['新银币', '新干面包']
    model.queue.push(
      reply([]),
      reply([]),
      reply([{ name: 'write_state', args: { path: '4.4.1', value: values } }]),
    )

    const result = await turn(card)
    const node = traceOf(result, 'node-1')
    expect(node.toolCalls).toHaveLength(1)
    const call = node.toolCalls[0]

    expect(call.name).toBe('write_state')
    expect(call.result, 'result 仍是这一列的值').toBe(JSON.stringify(values))
    expect(Array.isArray(call.before), '字段引用的前快照必须是整个列表').toBe(true)
    expect(Array.isArray(call.after), '字段引用的后快照必须是整个列表').toBe(true)
    expect(call.before).toHaveLength(2)
    expect(call.after).toHaveLength(2)
    expect(call.before.map((item) => item['4.4.1'])).toEqual(['银币', '干面包'])
    expect(call.after.map((item) => item['4.4.1'])).toEqual(values)
    // 只改这一格：条数 / item 身份 / 别的字段一个字不动
    expect(call.after.map((item) => item.id)).toEqual(call.before.map((item) => item.id))
    expect(call.after.map((item) => item['4.4.2'])).toEqual(call.before.map((item) => item['4.4.2']))
    expect(call.before, '前快照不是 result 的副本').not.toEqual(call.result)
    expect(result.save.tree['4.4'], '存档里的列表就是后快照').toEqual(call.after)
  })

  /**
   * 🔴 按条写的地址**不是值路径**：`2.4.2.2` 住在 `2.4` 的 item 里，`tree['2.4.2.2']` 根本不存在。
   * 前后快照与 `write` 事件都必须取**目标容器自己的列表**（引擎重试 / 调试面板读的就是这三格）。
   */
  it('write_state（嵌套容器 op:add）：前 / 后 = 目标嵌套列表，write 事件的值 = 后', async () => {
    const card = nestedCard()
    const args = {
      path: '2.4.2.2',
      parent_ids: ['id_1'],
      op: 'add',
      value: { '2.4.2.2.1': '灼热', '2.4.2.2.2': 5 },
    }
    model.queue.push(reply([]), reply([{ name: 'write_state', args }]))

    const result = await turn(card)
    const node = traceOf(result, 'check')
    const call = node.toolCalls[0]
    const before = [{ id: 'id_1', '2.4.2.2.1': '锋锐', '2.4.2.2.2': 2 }]
    const after = [...before, { id: 'id_2', '2.4.2.2.1': '灼热', '2.4.2.2.2': 5 }]

    expect(call.name).toBe('write_state')
    expect(call.before, '前快照 = 目标嵌套列表（不是不存在的 tree["2.4.2.2"]）').toEqual(before)
    expect(call.after, '后快照 = 目标嵌套列表（多了一条）').toEqual(after)
    expect(call.result, 'result 是后快照的 JSON').toBe(JSON.stringify(after))

    const written = result.events.filter((event) => event.type === 'write')
    expect(written, '一次 write_state 落一条 write 事件').toHaveLength(1)
    expect(written[0].detail.value, 'write 事件记的是后快照，不是 undefined / 单条 item').toEqual(after)

    expect(result.save.tree['2.4.2.2'], '容器路径不是 tree 的键').toBeUndefined()
    expect(result.save.tree['2.4'][0]['2.4.2']['2.4.2.2'], '存档里就是后快照').toEqual(after)
  })
})
