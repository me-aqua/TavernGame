/**
 * 容器按条增删改 · 提示词与工具声明 —— 第 2 关判据（定形 §提示词 / §工具形状）。
 *
 * 钉三件事：
 *   · `<可写状态>` 里必须逐字说明四种 op 的语义（set = 整表 / add = 新增一条 / update / delete 用 id），
 *     以及嵌套容器的 `parent_ids`（外层在前），并给一个 `2.4.2.2` + `["id_1"]` 的例子；
 *     旧的「只能整表 / 不是追加」口径必须消失（它现在会骗模型不去用 add / update / delete）；
 *   · `write_state` 的工具声明里有 `op` 枚举（set / add / update / delete）与 `parent_ids` 字符串数组，
 *     描述把语义讲清楚；两者**仍是可选参数**（旧调用只给 path / value / id 不许坏）；
 *   · 执行器读的实参名与声明同名（`writeStateArgsOf` 透传 op / parent_ids）——
 *     声明了却读不到，等于模型永远用不上。
 *
 * 断言只认标记、token 与例子本身；段落位置 / 行内格式归实现，不钉。
 */
import { describe, expect, it } from 'vitest'
import { holdSave, nestedCard } from './support/array-fixtures.js'
import { fieldDictCard } from './support/conv-fixtures.js'
import { cardWithRefs } from './support/field-ref-fixtures.js'
import { loadModule } from './support/load.js'

const MARKER = '<可写状态>'
const GUIDANCE_PREFIX = '正确值形状：'

const loadPrompt = () => loadModule('core/prompt.ts', () => import('../src/core/prompt.ts'))
const loadTools = () =>
  loadModule('core/tool-definitions.ts', () => import('../src/core/tool-definitions.ts'))
const loadRetry = () => loadModule('core/retry-prompt.ts', () => import('../src/core/retry-prompt.ts'))

/** 拿 `check` 节点、把写权限换成给定清单（读权限清空，状态段不干扰断言） */
function nodeWithWritable(card, writable) {
  return { ...card.chain.find((node) => node.id === 'check'), reads: [], writable }
}

/** 拼一个节点的提示词（存档树按卡的初始值摊平） */
async function promptOf(card, writable) {
  const { buildPrompt } = await loadPrompt()
  return buildPrompt({
    card,
    save: holdSave(card),
    node: nodeWithWritable(card, writable),
    action: 'act one',
    outputs: {},
  })
}

/** 可写状态块的正文（从标记到下一个 `\n\n<…>` 之前） */
function writableBlock(prompt) {
  const at = prompt.indexOf(MARKER)
  expect(at, `提示词里没有 ${MARKER} 标记`).toBeGreaterThanOrEqual(0)
  const after = prompt.slice(at + MARKER.length)
  const next = after.search(/\n\n(?=<[^>]+>)/)
  return (next < 0 ? after : after.slice(0, next)).trim()
}

/** 一段文字里 `needle` 附近的一段（判「例子把这几样放在一起」，容错行内格式） */
function windowAround(text, needle, radius = 300) {
  const at = text.indexOf(needle)
  expect(at, `可写状态块里没有「${needle}」`).toBeGreaterThanOrEqual(0)
  return text.slice(Math.max(0, at - radius), at + radius)
}

/** 可写状态块里以 `- <code>「<name>」` 开头的那一行（行级断言用） */
function lineOf(block, code, name) {
  const prefix = `- ${code}「${name}」`
  const line = block.split('\n').find((row) => row.trimStart().startsWith(prefix))
  expect(line, `可写状态块里没有「${prefix}」这一行`).toBeTruthy()
  return line
}

/** 四种 op 的说明 + parent_ids + set 是整表：逐字出现（token 只可能来自这段说明） */
function expectWriteOps(block, label) {
  for (const token of ['op', 'set', 'add', 'update', 'delete', 'parent_ids', '整表']) {
    expect(block, `${label} 的可写状态块没有说明「${token}」`).toContain(token)
  }
}

/** 旧的「只能整表 / 不能追加」口径必须消失：它会让模型以为增删改不存在 */
function expectNoWholeTableOnlyWording(block, label) {
  for (const wording of ['不是追加或局部修改', '只能整表']) {
    expect(block, `${label} 还留着旧口径「${wording}」`).not.toContain(wording)
  }
}

describe('提示词 · 可写状态块说明四种 op 与 parent_ids', () => {
  it('数组容器行（writable 2.4）：op / set / add / update / delete / parent_ids 都在，旧口径消失', async () => {
    const block = writableBlock(await promptOf(nestedCard(), ['2.4']))
    expectWriteOps(block, 'writable 2.4')
    expectNoWholeTableOnlyWording(block, 'writable 2.4')
    expect(block, '数组容器行本身还在、仍然是 JSON 数组口径').toContain('JSON 数组')
  })

  it('嵌套容器行（writable 2.4.2.2）：同样说明 op 这套（否则模型不知道能用 parent_ids 进去）', async () => {
    const block = writableBlock(await promptOf(nestedCard(), ['2.4.2.2']))
    expectWriteOps(block, 'writable 2.4.2.2')
    expectNoWholeTableOnlyWording(block, 'writable 2.4.2.2')
    const example = windowAround(block, '["id_1"]')
    expect(example, '嵌套容器行这里也要能看到目标路径 2.4.2.2').toContain('2.4.2.2')
    expect(example, '嵌套容器行这里也要能看到 parent_ids').toContain('parent_ids')
  })

  it('例子：2.4.2.2 与 parent_ids / ["id_1"] 出现在同一处（外层 item id_1 里的附魔）', async () => {
    const block = writableBlock(await promptOf(nestedCard(), ['2.4']))
    const example = windowAround(block, '["id_1"]')
    expect(example, '例子里要出现目标路径 2.4.2.2').toContain('2.4.2.2')
    expect(example, '例子里要出现 parent_ids').toContain('parent_ids')
  })

  it('字典容器行（writable 2）：说明里有 op 这套，旧的「不是追加」消失，按键升序口径保留', async () => {
    const block = writableBlock(await promptOf(fieldDictCard(), ['2']))
    expectWriteOps(block, 'writable 2（字典）')
    expectNoWholeTableOnlyWording(block, 'writable 2（字典）')
    expect(block, '字典行仍要说明落盘按键值升序').toContain('按键值升序')
  })

  it('容器行**本身**（2.4「背包」）就写 add / update / delete，不是只靠下面那段全局说明', async () => {
    const block = writableBlock(await promptOf(nestedCard(), ['2.4']))
    const line = lineOf(block, '2.4', '背包')
    for (const token of ['add', 'update', 'delete']) {
      expect(line, `2.4「背包」这一行本身没有说明「${token}」`).toContain(token)
    }
  })

  it('嵌套容器字段行（2.4.2.2「附魔」）不再说「不能增删项目」，并点到 add / update / delete', async () => {
    const block = writableBlock(await promptOf(nestedCard(), ['2.4.2.2']))
    const line = lineOf(block, '2.4.2.2', '附魔')
    expect(
      line,
      '2.4.2.2 是能按条写的嵌套容器，行里不许再说「不能增删项目」（它只对纯字段列成立）',
    ).not.toContain('不能增删项目')
    for (const token of ['add', 'update', 'delete']) {
      expect(line, `2.4.2.2 行本身要点到「${token}」（否则模型只看得到字段列口径）`).toContain(token)
    }
  })
})

describe('工具声明 · write_state 的 op / parent_ids（定形 §工具形状）', () => {
  it('op：枚举恰是 set / add / update / delete，描述逐个解释', async () => {
    const { TOOL_DEFINITIONS } = await loadTools()
    const op = TOOL_DEFINITIONS.write_state.inputSchema.properties.op
    expect(op, 'schema 必须有 op 参数').toBeTruthy()
    expect(op.type, 'op 是字符串枚举').toBe('string')
    expect([...op.enum].sort(), 'op 只能是这四种').toEqual(['add', 'delete', 'set', 'update'])
    for (const name of ['set', 'add', 'update', 'delete']) {
      expect(op.description ?? '', `op 的描述要解释 ${name}`).toContain(name)
    }
  })

  it('parent_ids：id 字符串数组，描述说明「祖先容器 + 外层在前 + 顶层可省略」', async () => {
    const { TOOL_DEFINITIONS } = await loadTools()
    const parentIds = TOOL_DEFINITIONS.write_state.inputSchema.properties.parent_ids
    expect(parentIds, 'schema 必须有 parent_ids 参数').toBeTruthy()
    expect(parentIds.type, 'parent_ids 是数组').toBe('array')
    expect(parentIds.items?.type, 'parent_ids 的元素是 id 字符串').toBe('string')
    const description = parentIds.description ?? ''
    expect(description, '要说清它是祖先容器的 id').toMatch(/ancestor|parent/i)
    expect(description, '要说清外层在前').toMatch(/outer|first|order/i)
    expect(description, '要说清顶层容器可以省略 / 给空').toMatch(/top|omit|empty|\[\]/i)
  })

  it('id：描述说清 add 不许带 id', async () => {
    const { TOOL_DEFINITIONS } = await loadTools()
    const id = TOOL_DEFINITIONS.write_state.inputSchema.properties.id
    expect(id, 'schema 必须有 id 参数').toBeTruthy()
    expect(id.description ?? '', 'id 的描述要点到 add').toContain('add')
  })

  it('op / parent_ids 仍是可选参数：旧调用只给 path / value / id 不许坏', async () => {
    const { TOOL_DEFINITIONS } = await loadTools()
    const schema = TOOL_DEFINITIONS.write_state.inputSchema
    expect(schema.required, 'path 仍是唯一必填').toContain('path')
    for (const optional of ['op', 'parent_ids', 'value', 'id', 'delete']) {
      expect(schema.required, `${optional} 不许进 required（旧调用不带它）`).not.toContain(optional)
    }
  })

  it('按时间模式生成的那一份工具表也带 op / parent_ids（真 provider 拿到的是那一份）', async () => {
    const { toolDefinitionsOf } = await loadTools()
    const properties = toolDefinitionsOf('year-minute').write_state.inputSchema.properties
    expect(properties.op, '按模式生成的表缺 op').toBeTruthy()
    expect(properties.parent_ids, '按模式生成的表缺 parent_ids').toBeTruthy()
  })

  it('执行器读到的实参名与声明同名（writeStateArgsOf 透传 op / parent_ids）', async () => {
    const { writeStateArgsOf } = await loadTools()
    const args = writeStateArgsOf({
      path: '2.4.2.2',
      op: 'add',
      parent_ids: ['id_1'],
      value: { '2.4.2.2.1': '锋锐' },
    })
    expect(args, 'op 必须原样传到执行器').toMatchObject({ op: 'add', parent_ids: ['id_1'] })
    expect(args.path).toBe('2.4.2.2')
  })
})

describe('重试失败块 · 容器按条写的指引（引擎重试时追加的最后一块）', () => {
  /** 一次「嵌套容器 add 被值层拒」的失败调用：与引擎重试时喂给失败块的那一份同形 */
  const NESTED_ADD_CALL = {
    name: 'write_state',
    args: {
      path: '2.4.2.2',
      parent_ids: ['id_1'],
      op: 'add',
      value: { '2.4.2.2.1': '灼热', '2.4.2.2.2': 11 },
    },
  }
  const VALUE_ERROR = {
    tool: 'write_state',
    path: '2.4.2.2',
    code: 'E_VALIDATION',
    message: '写进 2.4.2.2 的值和它的类型或范围对不上',
  }

  /** 拼 `<工具执行失败>` 块（`failureBlockOf` 是引擎重试路径的唯一那一块） */
  async function blockOf(card, writable, call, error) {
    const { failureBlockOf } = await loadRetry()
    const withRefs = cardWithRefs(card, { writable })
    return failureBlockOf({
      card: withRefs,
      node: withRefs.chain.find((node) => node.id === 'check'),
      error: error ?? VALUE_ERROR,
      call: call ?? NESTED_ADD_CALL,
    })
  }

  /** 失败块里「正确值形状：」那一行的正文（它就是重试时给模型的指引） */
  function guidanceOf(block) {
    const line = block.split('\n').find((row) => row.trimStart().startsWith(GUIDANCE_PREFIX))
    expect(line, `失败块里没有「${GUIDANCE_PREFIX}」那一行`).toBeTruthy()
    return line.slice(line.indexOf(GUIDANCE_PREFIX) + GUIDANCE_PREFIX.length)
  }

  it('嵌套容器 add 的失败块点名 parent_ids，且不再是字段列口径', async () => {
    for (const writable of [['2.4.2.2'], ['2.4']]) {
      const block = await blockOf(nestedCard(), writable)
      expect(block, '失败块必须以 <工具执行失败> 开头').toMatch(/^<工具执行失败>/)
      expect(block, '失败块必须是最后一块（闭合标记在末尾）').toMatch(/<\/工具执行失败>$/)
      const guidance = guidanceOf(block)
      expect(guidance, `writable ${writable}：容器 op 的指引要点名 parent_ids`).toContain('parent_ids')
      expect(
        guidance,
        '指引不许再带「不能增删 / 不增删外层项目」（字段列口径：容器 op 明明能增删）',
      ).not.toContain('增删')
      expect(guidance, '指引不许再说「只改这一格」（那是字段列写的说法）').not.toContain('只改这一格')
      expect(guidance, '指引不许再以「字段；」开头（那正是 fieldWriteRuleOf 的原文）').not.toMatch(/^字段；/)
    }
  })

  it('指引要说清 op / add / update / delete 三种按条写（模型要知道下一步用什么）', async () => {
    const guidance = guidanceOf(await blockOf(nestedCard(), ['2.4.2.2']))
    for (const token of ['op', 'add', 'update', 'delete']) {
      expect(guidance, `失败块的指引没有说明「${token}」`).toContain(token)
    }
  })

  it('负控：标量字段列的重试指引仍是字段列口径，不串进 parent_ids', async () => {
    const call = { name: 'write_state', args: { path: '2.4.2.2.1', value: [['锋锐']] } }
    const error = {
      tool: 'write_state',
      path: '2.4.2.2.1',
      code: 'E_VALIDATION',
      message: '写进 2.4.2.2.1 的值和它的类型或范围对不上',
    }
    const guidance = guidanceOf(await blockOf(nestedCard(), ['2.4.2.2.1'], call, error))
    expect(guidance, '标量字段列的重试指引仍要说清它是「一列」').toContain('只改这一格')
    expect(guidance, '标量字段列没有容器地址，不许提 parent_ids').not.toContain('parent_ids')
  })

  /**
   * 旧写法（`op` 缺省、`id` + `value` / `id` + `delete:true`）落在**嵌套容器**上：
   * 这种调用缺的正是 `parent_ids`（地址那一层），指引必须把它点出来 —— 不能退回「字段列」那张纸。
   */
  const LEGACY_ADDRESS_ERROR = {
    tool: 'write_state',
    path: '2.4.2.2',
    code: 'E_VALIDATION',
    message: '写进 2.4.2.2：parent_ids 指不到那一层容器（每层祖先容器的 id，外层在前）',
  }
  const legacyCalls = [
    [
      '旧 id + value',
      {
        name: 'write_state',
        args: { path: '2.4.2.2', id: 'id_1', value: { '2.4.2.2.1': '霜咬', '2.4.2.2.2': 3 } },
      },
    ],
    ['旧 id + delete:true', { name: 'write_state', args: { path: '2.4.2.2', id: 'id_1', delete: true } }],
  ]

  it('旧写法（无 op、按 id）落在嵌套容器上：指引给 parent_ids / id 的容器口径，不是字段列', async () => {
    for (const [note, call] of legacyCalls) {
      const guidance = guidanceOf(await blockOf(nestedCard(), ['2.4.2.2'], call, LEGACY_ADDRESS_ERROR))
      expect(guidance, `${note}：指引要点名 parent_ids（缺的就是它）`).toContain('parent_ids')
      expect(guidance, `${note}：指引要点名 id（按条写的身份）`).toContain('id')
      expect(guidance, `${note}：指引不许再说「不能增删项目」`).not.toContain('不能增删项目')
      expect(guidance, `${note}：指引不许再说「只改这一格」`).not.toContain('只改这一格')
    }
  })

  /**
   * 同一族、顶层容器（`2.4`）：旧写法给的也是「整表」那张纸（`retryGuidanceArray`），
   * 而模型这一步用的是 `id` —— 指引同样要给容器按条写的口径。
   */
  const TOP_LEVEL_LEGACY_CALLS = [
    [
      '顶层旧 id + value',
      { name: 'write_state', args: { path: '2.4', id: 'id_2', value: { '2.4.1': '厚斗篷', '2.4.2': 2 } } },
    ],
    ['顶层旧 id + delete:true', { name: 'write_state', args: { path: '2.4', id: 'id_2', delete: true } }],
  ]

  it('旧写法（无 op、按 id）落在顶层容器上：指引同样给 parent_ids / id 的容器口径', async () => {
    for (const [note, call] of TOP_LEVEL_LEGACY_CALLS) {
      const error = {
        tool: 'write_state',
        path: '2.4',
        code: 'E_VALIDATION',
        message: '写进 2.4：按 id 写 / 删要走按条写',
      }
      const guidance = guidanceOf(await blockOf(nestedCard(), ['2.4'], call, error))
      expect(guidance, `${note}：指引要点名 parent_ids（按条写的地址）`).toContain('parent_ids')
      expect(guidance, `${note}：指引要点名 id（按条写的身份）`).toContain('id')
    }
  })
})
