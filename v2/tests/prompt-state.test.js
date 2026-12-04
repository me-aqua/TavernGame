/**
 * 阶段 2.1 · 提示词里的状态段（v5 契约 §5）。
 *
 * 这一份钉的是**玩家模型真正看到的那几行**：
 *   · 读 **array / dictionary** 元素 ⇒ 输出 item / 条目的 JSON；读**标量**元素（哪怕有孩子）
 *     ⇒ 只输出它自己的值（要读孩子就单独给孩子的 code）；
 *   · **容器读**里标量孩子的自身值住在 `"自身"` 键（`prompt.ownKey`），孩子键用元素的 `name`；
 *   · 读叶子 code ⇒ 输出该字段；
 *   · 时间输出 `YYYY-MM-DD HH:mm:ss（周X）`；
 *   · 行格式 `- <code>「<name>」：<JSON>`；**不输出形状表**（除了这些行没有别的东西）。
 *
 * 判据只认 `- <code>「<name>」：…` 这些行：状态段里除了它们没有别的东西。
 */
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { v5Card, v5Save } from './support/state-fixtures.js'
import { loadModule } from './support/load.js'

const loadPrompt = () => loadModule('core/prompt.ts', () => import('../src/core/prompt.ts'))
const loadState = () => loadModule('core/statetree.ts', () => import('../src/core/statetree.ts'))
const SAMPLE = join(dirname(fileURLToPath(import.meta.url)), '..', 'src', 'data', 'sample-card.json')

/** 把一段提示词切成「`\n\n` 分隔的块」，返回以某个标记开头的块（找不到就是 undefined） */
function blockOf(prompt, marker) {
  return prompt.split('\n\n').find((block) => block.startsWith(marker))
}

/** 状态块里的行（去掉标记行本身）；没有块就是 null */
function stateLines(prompt) {
  const block = blockOf(prompt, '<世界状态树>')
  if (block === undefined) return null
  return block.split('\n').slice(1)
}

/** 从 `- <code>「<name>」：` 后面取正文 */
function payloadOf(line, code, name) {
  const prefix = `- ${code}「${name}」：`
  expect(line.startsWith(prefix), `行格式应为 \`${prefix}…\`，实际是 \`${line}\``).toBe(true)
  return line.slice(prefix.length)
}

describe('提示词 · 状态段（v5 §5）', () => {
  /** 一张小卡：读 1.1（enum 自身值 + text 孩子）、1.2（text 叶子）、0（时间） */
  const card = v5Card()
  const node = {
    id: 'output',
    type: 'output',
    name: 'output',
    reads: ['1.1', '1.2', '0'],
    writable: [],
    readsUpstream: [],
    historyTurns: 3,
    prompt: 'NODE_OUT',
  }

  it('读标量父亲 ⇒ 只有它自己的值；孩子不跟着进来', async () => {
    const { buildPrompt } = await loadPrompt()
    const prompt = buildPrompt({ card, save: v5Save(card), node, action: 'act one', outputs: {} })
    const lines = stateLines(prompt)
    expect(lines, '读了三样，应当有状态块').not.toBeNull()
    const line = lines.find((item) => item.startsWith('- 1.1「'))
    expect(line, '1.1 那一行').toBeTruthy()
    const payload = JSON.parse(payloadOf(line, '1.1', 'region'))
    expect(payload, '1.1 是标量（有孩子也一样）⇒ 只出它自己的值').toBe('A1')
    expect(line, '孩子不跟着标量父亲进来').not.toContain('SITE_X')
  })

  it('读叶子 ⇒ 只有该字段；读时间 ⇒ 公历格式', async () => {
    const { buildPrompt } = await loadPrompt()
    const prompt = buildPrompt({ card, save: v5Save(card), node, action: 'act one', outputs: {} })
    const lines = stateLines(prompt)

    const leaf = lines.find((item) => item.startsWith('- 1.2「'))
    const leafPayload = payloadOf(leaf, '1.2', 'mood')
    expect(leafPayload.startsWith('"') ? JSON.parse(leafPayload) : leafPayload).toBe('MOOD_Y')

    const time = lines.find((item) => item.startsWith('- 0「'))
    expect(payloadOf(time, '0', 'time')).toBe('2024-01-01 08:05（周一）')
  })

  it('读有孩子的文本 code ⇒ 只出自身值（不是子树）', async () => {
    const { buildPrompt } = await loadPrompt()
    const prompt = buildPrompt({
      card,
      save: v5Save(card),
      node: { ...node, reads: ['2.4'] },
      action: 'act one',
      outputs: {},
    })
    const line = stateLines(prompt).find((item) => item.startsWith('- 2.4「'))
    const payload = JSON.parse(payloadOf(line, '2.4', 'bag'))
    expect(payload, '标量只出自身值（孩子要单独读）').toBe('')
    expect(line, '孩子不跟着标量父亲进来').not.toContain('SWORD')
  })

  it('读有孩子的文本根 ⇒ 只出自身值（孩子要单独读）', async () => {
    const { buildPrompt } = await loadPrompt()
    const prompt = buildPrompt({
      card,
      save: v5Save(card),
      node: { ...node, reads: ['1'] },
      action: 'act one',
      outputs: {},
    })
    const line = stateLines(prompt).find((item) => item.startsWith('- 1「'))
    const payload = JSON.parse(payloadOf(line, '1', 'world'))
    expect(payload).toBe('')
    expect(line, '整棵子树的 JSON 不再跟着文本根出来').not.toContain('SITE_X')
  })

  it('只读孩子时不带父亲的自身值；读父亲时不把子孙单独列行', async () => {
    const { buildPrompt } = await loadPrompt()
    const childOnly = buildPrompt({
      card,
      save: v5Save(card),
      node: { ...node, reads: ['1.1.1'] },
      action: 'act one',
      outputs: {},
    })
    const lines = stateLines(childOnly)
    expect(lines).toHaveLength(1)
    expect(payloadOf(lines[0], '1.1.1', 'site').replace(/^"|"$/g, '')).toBe('SITE_X')
    expect(childOnly, '没读父亲，就不该出现它的自身值').not.toContain('A1')

    const parent = buildPrompt({ card, save: v5Save(card), node, action: 'act one', outputs: {} })
    expect(
      stateLines(parent).some((item) => item.startsWith('- 1.1.1「')),
      '父子树只该有父亲那一行',
    ).toBe(false)
  })

  it('状态块只有 `- code「name」：…` 这些行，没有形状表', async () => {
    const { buildPrompt } = await loadPrompt()
    const prompt = buildPrompt({ card, save: v5Save(card), node, action: 'act one', outputs: {} })
    const lines = stateLines(prompt).filter((line) => line.trim() !== '')
    expect(lines).toHaveLength(3)
    for (const line of lines) expect(line.startsWith('- '), `多余的一行：${line}`).toBe(true)
    expect(prompt).not.toContain('类型')
    expect(prompt).not.toContain('values')
    expect(prompt).not.toContain('type:')
  })

  it('眼睛关着 ⇒ 状态段连标记都不出现', async () => {
    const { buildPrompt } = await loadPrompt()
    const prompt = buildPrompt({
      card,
      save: v5Save(card),
      node: { ...node, reads: [] },
      action: 'act one',
      outputs: {},
    })
    expect(prompt).not.toContain('<世界状态树>')
    expect(prompt).not.toContain('A1')
    expect(prompt).not.toContain('SITE_X')
  })

  it('未读的兄弟元素一个字符都不进提示词（历史与节点提示词照旧）', async () => {
    const { buildPrompt } = await loadPrompt()
    const prompt = buildPrompt({ card, save: v5Save(card), node, action: 'act one', outputs: {} })
    expect(stateLines(prompt), '读了三样，状态块必须在').not.toBeNull()
    expect(
      stateLines(prompt).some((line) => line.startsWith('- 1.1「')),
      '读到的 1.1 在',
    ).toBe(true)
    expect(prompt).not.toContain('HERO')
    expect(prompt).not.toContain('SWORD')
    expect(prompt).toContain('<游戏历史记录>')
    // 历史里行动靠标记区分，不再有 `> ` 前缀（2026-11-29）：新存档 ⇒ 第 1 轮就是本轮
    expect(prompt, '本轮行动要带第 1 轮的输入标记').toContain('<第1轮·玩家输入>')
    expect(prompt, '行动正文跟在标记后面').toContain('<第1轮·玩家输入>\nact one')
    expect(prompt, '历史里不再有 `> ` 前缀').not.toContain('> act one')
    expect(prompt).toContain('<节点提示词>\nNODE_OUT')
  })
})

/**
 * 读**自身值路径** `<code>.0`（v5 §4 / §5 修订：reads 里可以有 `.0`）。
 *
 * 行里那个 `<code>` 不钉死（`1.1` 与 `1.1.0` 两种写法都收 —— 契约只规定「只输出这个值」），
 * 但**值与名字**必须对：`.0` 只出自身值，不出孩子；读孩子时不出父亲的自身值。
 */
describe('提示词 · 读自身值路径 <code>.0', () => {
  const card = v5Card()
  const reader = {
    id: 'reader',
    type: 'output',
    name: 'reader',
    reads: [],
    writable: [],
    readsUpstream: [],
    historyTurns: 0,
    prompt: '',
  }

  /** 拼一份提示词，返回状态段的非空行 */
  async function linesFor(reads) {
    const { buildPrompt } = await loadPrompt()
    const prompt = buildPrompt({
      card,
      save: v5Save(card),
      node: { ...reader, reads },
      action: 'act one',
      outputs: {},
    })
    expect(prompt, '读了状态元素，状态块必须在').toContain('<世界状态树>')
    return stateLines(prompt).filter((line) => line.trim() !== '')
  }

  /** 行里 `：` 后面那一格（JSON 引号字符串 / 裸文本两种都收） */
  function payloadOfLine(line) {
    const at = line.indexOf('：')
    expect(at, `状态行缺少全角冒号：${line}`).toBeGreaterThan(0)
    return line.slice(at + 1)
  }

  function plainValue(payload) {
    return payload.startsWith('"') ? JSON.parse(payload) : payload
  }

  it('reads 里是 1.1.0 ⇒ 只输出自己的值（不出孩子、不出整棵子树）', async () => {
    const lines = await linesFor(['1.1.0'])
    expect(lines, '读自身值路径应当恰好一行').toHaveLength(1)
    expect(lines[0]).toContain('「region」')
    expect(plainValue(payloadOfLine(lines[0]))).toBe('A1')
    expect(lines[0], '.0 只出自身值，孩子不许跟着进来').not.toContain('SITE_X')
  })

  it('reads 里是 1.1.1 ⇒ 只输出孩子（不出父亲的自身值）', async () => {
    const lines = await linesFor(['1.1.1'])
    expect(lines, '读孩子应当恰好一行').toHaveLength(1)
    expect(lines[0]).toContain('「site」')
    expect(plainValue(payloadOfLine(lines[0]))).toBe('SITE_X')
    expect(lines[0], '读孩子时不带父亲自身值').not.toContain('A1')
  })

  it('reads 里是父亲 code 1.1 ⇒ 只出它自己的值（标量不覆盖孩子）', async () => {
    const lines = await linesFor(['1.1'])
    expect(lines, '父亲 code 只出一行（子孙不单独出行）').toHaveLength(1)
    expect(plainValue(payloadOfLine(lines[0]))).toBe('A1')
    expect(lines[0], '标量父亲不把孩子的值 / 键带进来').not.toContain('SITE_X')
  })
})

describe('提示词 · 示例卡的 JSON 键是中文名', () => {
  it('读标量根只出自己的值；数组 item 的键是中文名，没有数字键 / 字段 code', async () => {
    const { buildPrompt } = await loadPrompt()
    const { initialTreeOf } = await loadState()
    const sample = JSON.parse(readFileSync(SAMPLE, 'utf8'))
    const save = v5Save(sample, { tree: initialTreeOf(sample) })
    const reader = {
      id: 'reader',
      type: 'output',
      name: 'reader',
      reads: [],
      writable: [],
      readsUpstream: [],
      historyTurns: 0,
      prompt: '',
    }

    /** 读一个引用：返回那一行（`- <code>「<name>」：…`）与 `：` 后面的 JSON */
    function readLine(code) {
      const prompt = buildPrompt({
        card: sample,
        save,
        node: { ...reader, reads: [code] },
        action: 'act one',
        outputs: {},
      })
      const line = stateLines(prompt).find((item) => item.startsWith(`- ${code}「`))
      expect(line, `${code} 那一行`).toBeTruthy()
      return { line, payload: JSON.parse(line.slice(line.indexOf('：') + 1)) }
    }

    // 示例卡的 1 / 4 是「有孩子的标量根」：直接读只给自己的值，孩子一个都不跟进来
    for (const [code, own] of [
      ['1', ''],
      ['4', '无名者'],
    ]) {
      const { line, payload } = readLine(code)
      expect(payload, `${code} 是标量根，只出自身值`).toBe(own)
      expect(line, `${code} 是标量根，孩子不许跟着进来`).not.toMatch(/晨风镇|明石|银币|舒适/)
    }

    // 子元素仍然各自出行、值是自己的那一格（4.1 不在任何容器里 ⇒ 有自己的值路径）
    expect(readLine('4.1').payload, '性别是 4.1 自己的值').toBe('男')

    // 1.1 是**字典**：投影成条目列表（每条带 id + 键元素的中文名），不是标量、也不是按 x.0 作键的对象
    const regions = readLine('1.1').payload
    expect(Array.isArray(regions), '1.1「区域」是字典 ⇒ 条目列表').toBe(true)
    expect(
      regions.map((entry) => entry['区域名']),
      '键值可见（键元素的中文名），按键升序',
    ).toEqual(['北部森林', '晨风镇', '谜之地牢'])
    expect(
      regions.map((entry) => entry.id),
      'entry id 对模型可见（与键序一致）',
    ).toEqual(['id_2', 'id_1', 'id_3'])
    const town = regions.find((entry) => entry['区域名'] === '晨风镇')
    expect(
      town['地点'].map((place) => place['地点名']),
      '嵌套字典同样按键升序',
    ).toEqual(['冒险者协会', '教堂', '辉夜家的豪宅', '醉猫旅店'])
    const tavern = town['地点'].find((place) => place['地点名'] === '醉猫旅店')
    expect(
      tavern['场景'].map((scene) => scene['场景名']),
      '场景也按键升序',
    ).toEqual(['二楼客房', '旅店前台', '醉猫酒馆'])
    expect(JSON.stringify(regions), '字典条目里不许出现字段 code 键').not.toMatch(/"1\.1\.[0-9.]+"\s*:/)

    // 数组 4.4 是容器：整份 item 出来，键是字段的中文名（不是 4.4.1 这种 code，也不是数字键）
    const bag = readLine('4.4').payload
    expect(bag, '数组里是中文键的 item 对象').toEqual([
      { id: 'id_4', ['物品']: '银币', ['数量']: 10 },
      { id: 'id_5', ['物品']: '干面包', ['数量']: 3 },
    ])
    expect(JSON.stringify(bag), '数组里不许出现字段 code 键').not.toMatch(/"4\.4\.[0-9]+"\s*:/)
    expect(JSON.stringify(bag), '数组里不许出现数字键').not.toMatch(/"[0-9]+"\s*:/)
  })
})

/**
 * F8-①（评审缺口）在字典批次之后换了形状：`1.1` 不再是「有孩子的 enum」，而是**字典容器**，
 * 所以「地点单独一行」这件事不存在了 —— `1.1.2` / `1.1.2.0` 是字典的模板字段（没有值路径），
 * 它们的内容住在 `1.1` 那一行的条目里。地点 / 场景要进提示词，读 `1.1` 就够了；
 * 一个 ref 带出三层名字的那一格归 `stage5-dict-sample.test.js`（`4.5`）。
 *
 * 这一份现在钉：真实样例卡的 `check` / `output` 两个节点都
 *   ① 有 `1.1「区域」` 的条目列表行（键值 + id + 嵌套地点 / 场景）；
 *   ② **没有** `1.1.2` / `1.1.2.0` 这种「模板字段单独一行」；
 *   ③ 有 `4.5「玩家当前场景」` 行，且三层名字（区域 / 地点 / 场景）都在（refFields 只投影场景名）。
 */
describe('提示词 · 示例卡真实节点的状态段（字典形状）', () => {
  async function promptOf(nodeId) {
    const { buildPrompt } = await loadPrompt()
    const { initialTreeOf } = await loadState()
    const sample = JSON.parse(readFileSync(SAMPLE, 'utf8'))
    const node = sample.chain.find((item) => item.id === nodeId)
    expect(node, `示例卡应当有 ${nodeId} 节点`).toBeTruthy()
    return buildPrompt({
      card: sample,
      save: v5Save(sample, { tree: initialTreeOf(sample) }),
      node,
      action: '推门走进酒馆',
      outputs: {},
    })
  }

  function expectDictionaryStateLines(prompt, nodeId) {
    const lines = stateLines(prompt)
    expect(lines, `${nodeId} 读了状态，状态块必须在`).not.toBeNull()
    const rows = lines ?? []

    const regionRows = rows.filter((line) => line.startsWith('- 1.1「区域」：'))
    expect(regionRows, `${nodeId} 的 1.1「区域」行`).toHaveLength(1)
    const regions = JSON.parse(regionRows[0].slice(regionRows[0].indexOf('：') + 1))
    expect(Array.isArray(regions), '1.1 是字典 ⇒ 条目列表').toBe(true)
    expect(regions.map((entry) => entry['区域名'])).toEqual(['北部森林', '晨风镇', '谜之地牢'])
    const town = regions.find((entry) => entry['区域名'] === '晨风镇')
    const tavern = town['地点'].find((place) => place['地点名'] === '醉猫旅店')
    expect(
      tavern['场景'].map((scene) => scene['场景名']),
      '嵌套字典按键升序（二 U+4E8C < 旅 U+65C5 < 醉 U+9189）',
    ).toEqual(['二楼客房', '旅店前台', '醉猫酒馆'])

    // 模板字段没有自己的值路径 ⇒ 不许单独出行（「地点单独一行」是旧 enum 形状的读数）
    for (const code of ['1.1.2', '1.1.2.0', '1.1.2.2', '1.1.2.2.0']) {
      expect(
        rows.filter((line) => line.startsWith(`- ${code}「`)),
        `${nodeId} 不该有 ${code} 单独一行（它是字典模板字段，不是值路径）`,
      ).toEqual([])
    }

    const sceneRows = rows.filter((line) => line.startsWith('- 4.5「玩家当前场景」：'))
    expect(sceneRows, `${nodeId} 的 4.5「玩家当前场景」行`).toHaveLength(1)
    for (const name of ['晨风镇', '醉猫旅店', '旅店前台']) {
      expect(sceneRows[0], `${nodeId} 的 4.5 投影里必须有「${name}」`).toContain(name)
    }
    expect(sceneRows[0], 'refFields 只有场景名 ⇒ 场景描述不投影').not.toContain('温馨明亮的接待处')
  }

  it('check 的状态段：1.1 是条目列表、4.5 带三层名字，没有模板字段单独出行', async () => {
    expectDictionaryStateLines(await promptOf('check'), 'check')
  })

  it('output 的状态段：1.1 是条目列表、4.5 带三层名字，没有模板字段单独出行', async () => {
    expectDictionaryStateLines(await promptOf('output'), 'output')
  })
})
