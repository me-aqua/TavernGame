/**
 * 阶段 4 补充 · 上游工具调用进提示词（`.team/leader/2026-11-29/阶段4补充-契约.md` §5）。
 *
 * 契约一句话：节点 `readsUpstream` 点名了某个上游 ⇒ 除 `<上游输出·{name}>` 外，再拼一段
 * `<上游工具调用·{name}>`，内容是该上游**本回合最终成功执行**的调用（按执行顺序、紧凑 JSON 参数、
 * 前 / 后 = 引擎落进 trace 的状态快照；旧 trace 缺前 / 后 ⇒ 分别退回 args / result）；没有调用就不出这一段；
 * **只认 `readsUpstream`**。
 *
 * 🔴 **API 假设（契约没点名入口）**：`buildPrompt` 多收一个
 * `toolCalls: Record<string, TraceToolCall[]>` —— 键与 `outputs` 同构（上游节点 id），
 * 值是**这个节点本回合最终成功那张表**（= `trace.toolCalls`，见 `types.ts` 的 `TraceDetail`）。
 * 为什么是「再加一格」而不是改 `outputs`：`outputs` 的键值都是纯文本，二十来份既有判据都在用；
 * 把文本换成对象等于为这一票重写所有提示词判据。若实现选了别的形状（例如 `upstreams` 一格装
 * `{ text, toolCalls }`），下面这些**行为**判据不变，只需把这一层的调用点对一遍 —— 那不算功能做错。
 *
 * 🔴 第二组（`引擎到提示词那一跳`）钉的是「只取最终成功」这条**在引擎里真的成立**：
 * 模型的回复由替身按队列脚本化（真 mock 是确定性的，造不出「第一次失败、第二次成功」）。
 * 这个替身只替换**模型回复**，引擎、提示词、工具执行、存档校验都走产品原路。
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { makeCard, makeNode, makeSave, MOCK_PRESET, nodeModelsFor } from './support/fixtures.js'
import { loadModule } from './support/load.js'

const model = vi.hoisted(() => ({ calls: [], queue: [] }))

vi.mock('../src/core/mock.ts', () => ({
  mockReply: async ({ node, prompt, action }) => {
    // 阶段 6：链上必须有恰好一个 time 节点；它先跑，但不进本文件的调用脚本
    if (node.id === 'time') return { text: '', reasoning: '', toolCalls: [], usage: null }
    model.calls.push({ nodeId: node.id, prompt })
    if (node.id === 'output') return { text: `[up] ${action}`, reasoning: '', toolCalls: [], usage: null }
    const next = model.queue.shift()
    if (!next) throw new Error(`模型调用超出脚本：${node.id}`)
    return next
  },
}))

const loadPrompt = () => loadModule('core/prompt.ts', () => import('../src/core/prompt.ts'))
const loadEngine = () => loadModule('core/engine.ts', () => import('../src/core/engine.ts'))

const MARKER = /<上游工具调用·[^>]*>/g

/** 输出节点（夹具卡的 `output`） */
const outputOf = (card) => card.chain.find((node) => node.id === 'output')

/** 一次 `write_state` 调用 */
function write(path, value) {
  return { name: 'write_state', args: { path, value } }
}

/** 一条脚本化的模型回复（工具调用 + 可选正文） */
function reply(toolCalls = [], text = '') {
  return { text, reasoning: '', toolCalls, usage: null }
}

/** 拼提示词（默认：夹具卡的 output 节点，两个上游各给一段正文） */
async function promptOf({
  card = makeCard(),
  node,
  outputs = { check: 'UP_CHECK', extra: 'UP_EXTRA' },
  toolCalls = {},
} = {}) {
  const { buildPrompt } = await loadPrompt()
  return buildPrompt({
    card,
    save: makeSave(card),
    node: node ?? outputOf(card),
    action: 'ACT',
    outputs,
    toolCalls,
  })
}

/** `<上游工具调用·{name}>` 那一段的正文行（没有这一段 ⇒ null） */
function callsBlockOf(prompt, name) {
  const marker = `<上游工具调用·${name}>`
  const block = prompt.split('\n\n').find((item) => item.startsWith(marker))
  if (block === undefined) return null
  return block.split('\n').slice(1)
}

/** 提示词里所有上游段的标记，按出现顺序 */
function upstreamMarkers(prompt) {
  return [...prompt.matchAll(/<上游(?:输出|工具调用)·[^>]*>/g)].map((match) => match[0])
}

describe('上游工具调用 · 段的形状（§5）', () => {
  it('契约例子的两行逐字：紧凑 JSON 参数 + 前 / 后（旧调用缺前 / 后 ⇒ 退回 args / result）', async () => {
    const text = await promptOf({
      toolCalls: {
        check: [
          { name: 'write_state', args: { path: '2.2', value: 65 }, result: '65' },
          { name: 'advance_time', args: { amount: 30, unit: 'minute' }, result: '2024-02-10 09:30' },
        ],
        extra: [],
      },
    })
    expect(callsBlockOf(text, 'check'), 'check 的调用段正文').toEqual([
      '- write_state({"path":"2.2","value":65}) 前：{"path":"2.2","value":65} 后：65',
      '- advance_time({"amount":30,"unit":"minute"}) 前：{"amount":30,"unit":"minute"} 后：2024-02-10 09:30',
    ])
  })

  it('引擎给了前 / 后 ⇒ 逐字用状态值，不再退回参数 / 结果', async () => {
    const text = await promptOf({
      toolCalls: {
        check: [
          {
            name: 'write_state',
            args: { path: '2.2', value: 65 },
            result: '65',
            before: 60,
            after: 65,
          },
          {
            name: 'advance_time',
            args: { amount: 30, unit: 'minute' },
            result: '2024-02-10 09:30',
            before: '2024-02-10 09:00',
            after: '2024-02-10 09:30',
          },
        ],
      },
    })
    expect(callsBlockOf(text, 'check')).toEqual([
      '- write_state({"path":"2.2","value":65}) 前：60 后：65',
      '- advance_time({"amount":30,"unit":"minute"}) 前：2024-02-10 09:00 后：2024-02-10 09:30',
    ])
    const line = callsBlockOf(text, 'check')[0]
    expect(line, '前 / 后是旧值 / 新值，不是只重复执行结果').not.toContain('前：65 后：65')
  })

  it('对象快照按 JSON 写（字段引用的前后是整个容器列表）', async () => {
    const text = await promptOf({
      toolCalls: {
        check: [
          {
            name: 'write_state',
            args: { path: '2.4.1', value: ['A'] },
            result: '["A"]',
            before: [{ id: 'id_1', '2.4.1': 'OLD' }],
            after: [{ id: 'id_1', '2.4.1': 'A' }],
          },
        ],
      },
    })
    expect(callsBlockOf(text, 'check')).toEqual([
      '- write_state({"path":"2.4.1","value":["A"]}) 前：[{"id":"id_1","2.4.1":"OLD"}] 后：[{"id":"id_1","2.4.1":"A"}]',
    ])
  })

  it('段序：每个上游的调用段紧跟在它自己的上游输出段后面，上游之间按链顺序', async () => {
    const card = makeCard()
    // 名单顺序故意反过来：段序跟**链**走（check 在 extra 之前），不跟名单走
    const node = { ...outputOf(card), readsUpstream: ['extra', 'check'] }
    const text = await promptOf({
      card,
      node,
      toolCalls: {
        check: [write('2.2', 65)],
        extra: [{ name: 'advance_time', args: { amount: 30, unit: 'minute' }, result: '09:30' }],
      },
    })
    expect(upstreamMarkers(text), '上游段的顺序').toEqual([
      '<上游输出·check>',
      '<上游工具调用·check>',
      '<上游输出·extra>',
      '<上游工具调用·extra>',
    ])
    expect(text, '调用段必须紧贴在自己的输出段后面（中间只隔段落分隔）').toContain(
      '<上游输出·check>\nUP_CHECK\n\n<上游工具调用·check>',
    )
  })

  it('调用按执行顺序成行（不排序、不按工具名分组）', async () => {
    const text = await promptOf({
      toolCalls: {
        check: [
          write('1', 'B'),
          { name: 'advance_time', args: { amount: 1, unit: 'day' }, result: '2024-02-11' },
          write('2', 'A'),
        ],
      },
    })
    expect(callsBlockOf(text, 'check').map((line) => line.split('(')[0])).toEqual([
      '- write_state',
      '- advance_time',
      '- write_state',
    ])
  })

  it('没有 result 的调用：只留「前」，不拼「后」', async () => {
    const text = await promptOf({ toolCalls: { check: [write('2.2', 65)] } })
    expect(callsBlockOf(text, 'check')).toEqual([
      '- write_state({"path":"2.2","value":65}) 前：{"path":"2.2","value":65}',
    ])
    expect(callsBlockOf(text, 'check').join('\n'), '没有结果就不许凭空补一个「后」').not.toContain('后：')
  })

  it('上游输出是空串（普通节点本来就不产正文）：调用段仍然出现', async () => {
    const text = await promptOf({
      outputs: { check: '', extra: '' },
      toolCalls: { check: [write('2.2', 65)] },
    })
    expect(text, '输出段没有正文 ⇒ 不出这一块').not.toContain('<上游输出·check>')
    expect(callsBlockOf(text, 'check'), '没有正文时调用段是这一段唯一的内容').toEqual([
      '- write_state({"path":"2.2","value":65}) 前：{"path":"2.2","value":65}',
    ])
  })
})

describe('上游工具调用 · 什么时候不出这一段（§5）', () => {
  it('上游没有工具调用 ⇒ 连标记都不出现（空数组与缺键都一样）', async () => {
    const withEmpty = await promptOf({ toolCalls: { check: [], extra: [] } })
    expect(withEmpty.match(MARKER), '没调用就不出段').toBeNull()
    expect(withEmpty, '上游输出段照旧在').toContain('<上游输出·check>')

    const withoutKey = await promptOf({ toolCalls: {} })
    expect(withoutKey.match(MARKER)).toBeNull()
  })

  it('没被 readsUpstream 点名的上游：它的调用一个字都不出现', async () => {
    const card = makeCard()
    const node = { ...outputOf(card), readsUpstream: ['extra'] }
    const text = await promptOf({
      card,
      node,
      toolCalls: { check: [write('2.2', 65)], extra: [] },
    })
    expect(text, '没点名 check ⇒ 不许把它的调用带进来').not.toContain('<上游工具调用·check>')
    expect(text, '也不许出现它那一格的值').not.toContain('"path":"2.2"')
    expect(text).toContain('<上游输出·extra>')
  })

  it('只认 readsUpstream：节点有状态读权限、但不点名上游 ⇒ 一个调用都不带', async () => {
    const card = makeCard()
    const node = { ...outputOf(card), reads: ['pr1', '1', '2'], readsUpstream: [] }
    const text = await promptOf({
      card,
      node,
      outputs: { check: 'UP_CHECK', extra: 'UP_EXTRA' },
      toolCalls: { check: [write('1', 'VAL')], extra: [write('2', 'VAL2')] },
    })
    expect(text.match(MARKER), '`reads` 是状态权限，不是「带上游调用」的开关').toBeNull()
    expect(text, '正控：上游输出段也跟着没有').not.toContain('<上游输出·check>')
  })
})

describe('上游工具调用 · 引擎到提示词那一跳', () => {
  beforeEach(() => {
    model.calls.length = 0
    model.queue.length = 0
  })

  /** time（只为满足「恰好一个时间节点」）→ worker（普通节点，可写文本根 1，重试 1 次）→ output（读 worker 的输出） */
  function workerCard() {
    const base = makeCard()
    return {
      ...base,
      chain: [
        makeNode('time', 'time'),
        makeNode('worker', 'normal', { writable: ['1'], retryCount: 1, prompt: 'NODE_WORKER' }),
        makeNode('output', 'output', {
          readsUpstream: ['worker'],
          historyTurns: 0,
          prompt: 'NODE_OUT',
        }),
      ],
    }
  }

  async function turn(card) {
    const { runTurn } = await loadEngine()
    return runTurn({
      card,
      save: makeSave(card),
      presets: [MOCK_PRESET],
      nodePresets: nodeModelsFor(card),
      action: 'act one',
    })
  }

  /** 下游（output）真正收到的那一份提示词 */
  function downstreamPrompt() {
    const call = model.calls.find((item) => item.nodeId === 'output')
    if (!call) throw new Error('output 节点没被调用')
    return call.prompt
  }

  it('失败尝试里的调用不进提示词：只留最终成功那一条', async () => {
    const card = workerCard()
    model.queue.push(
      // 第一次尝试：先成功写一条，后一条失败（整次尝试作废）
      reply([write('1', 'ATTEMPT1'), write('99', 'boom')], 'UP_ATTEMPT1'),
      // 第二次尝试：成功
      reply([write('1', 'FINAL')], 'UP_FINAL'),
    )

    const result = await turn(card)
    const worker = result.events.find((event) => event.type === 'trace' && event.detail.nodeId === 'worker')
    expect(worker, 'worker 要有 trace').toBeTruthy()
    expect(worker.detail.attempts, '正控：这一回合真的失败过一次').toHaveLength(2)
    expect(worker.detail.attempts[0].toolCalls, '失败尝试里成功的那一条只用于排障').toEqual([
      {
        name: 'write_state',
        args: { path: '1', value: 'ATTEMPT1' },
        result: 'ATTEMPT1',
        before: 'VAL_PLACE_A1',
        after: 'ATTEMPT1',
      },
    ])

    const text = downstreamPrompt()
    expect(callsBlockOf(text, 'worker'), '只留最终成功那一条调用').toEqual([
      '- write_state({"path":"1","value":"FINAL"}) 前：VAL_PLACE_A1 后：FINAL',
    ])
    expect(text, '失败尝试的调用（ATTEMPT1）不许进提示词').not.toContain('ATTEMPT1')
    expect(text, '失败尝试的正文也不许进提示词').not.toContain('UP_ATTEMPT1')
    expect(text, '正控：最终正文在').toContain('UP_FINAL')
    expect(text, '段序：调用段紧跟在它自己的输出段后面').toContain(
      '<上游输出·worker>\nUP_FINAL\n\n<上游工具调用·worker>',
    )
  })

  it('上游没调用工具 ⇒ 下游提示词里没有这一段（但有输出段）', async () => {
    const card = workerCard()
    model.queue.push(reply([], 'UP_SILENT'))

    await turn(card)
    const text = downstreamPrompt()
    expect(text, '上游输出照旧在').toContain('<上游输出·worker>\nUP_SILENT')
    expect(text.match(MARKER), '上游一次工具都没调 ⇒ 不出调用段').toBeNull()
  })
})
