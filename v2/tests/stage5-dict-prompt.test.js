/**
 * 阶段 5 · 字典类型 · 判据：**提示词 / 投影**（本批契约 D12；草案 §4「读取/投影」+ §5.3）。
 *
 * 模型看到的状态段里：
 *   · 字典是**条目列表**：每条 `{ id, "<键元素中文名>": 键值, "<模板字段中文名>": 值, … }`，顺序 = 键升序；
 *   · **键值可见**（不能用 code 当键，模型读的是人话）；
 *   · **entry id 可见**（ref 值写的是 id，模型要按 id 定位）；
 *   · **嵌套 ref 自动带出祖先层名字**：一个 `2.7` 就能看到区域名 / 地点名 / 场景名 / 场景描述；
 *   · `refFields` 为空时**至少**输出键值；
 *   · 按 id 写之后，下一次提示词看到的是新值（投影读「此刻的 tree」）。
 *
 * ⚠️ ref 的结构语义归 ref 批；这一份只用「源 / 目标是字典」的那几个 ref（`2.7` / `2.8` / `1.5`）。
 */
import { describe, expect, it } from 'vitest'
import { nodeOf, saveOf, treeOf } from './support/stage5-ref-fixtures.js'
import {
  regions,
  roles,
  stage5Card,
  stateLineOf,
  statePayloadOf,
  withTableValue,
} from './support/dict-fixtures.js'
import { writeWith } from './support/dict-write-helpers.js'
import { loadModule } from './support/load.js'

const loadPrompt = () => loadModule('core/prompt.ts', () => import('../src/core/prompt.ts'))

/** 用一张卡的当前树拼「判定」节点的提示词（`tree` 缺省 = 卡的初始值） */
async function promptOf(card, tree = treeOf(card)) {
  const { buildPrompt } = await loadPrompt()
  return buildPrompt({
    card,
    save: saveOf(card, { tree }),
    node: nodeOf(card, 'check'),
    action: 'ACT',
    outputs: {},
  })
}

/** 状态段里某个 code 那一行的 payload（先断言那一行存在），再 JSON 解析 */
async function payloadOf(card, code, tree) {
  const prompt = await promptOf(card, tree)
  const line = stateLineOf(prompt, code)
  expect(line, `状态段里应当有 ${code} 那一行（实际提示词：\n${prompt}）`).toBeTruthy()
  const payload = statePayloadOf(prompt, code)
  return { line, payload, prompt }
}

/** payload 必须是一段 JSON **数组**（字典 = 条目列表）；不是就先在断言层红掉，不把 SyntaxError 当红证 */
function parseArray(payload, note) {
  expect(payload, `${note}：应当有 payload`).toBeTruthy()
  expect(payload.slice(0, 1), `${note}：字典必须投影成 JSON 数组（条目列表）`).toBe('[')
  return JSON.parse(payload)
}

/** payload 必须是一段 JSON **对象**（ref 投影恒为一个对象） */
function parseObject(payload, note) {
  expect(payload, `${note}：应当有 payload`).toBeTruthy()
  expect(payload.slice(0, 1), `${note}：投影必须是 JSON 对象（不是数组 / null）`).toBe('{')
  return JSON.parse(payload)
}

describe('D12.1 – D12.3 · 字典在状态段里的形状', () => {
  it('字典在状态段里是条目列表：每条带 id 与键值', async () => {
    const card = stage5Card()
    const { payload } = await payloadOf(card, '3')
    const entries = parseArray(payload, '3 主要角色')
    expect(entries, '两条角色').toHaveLength(2)
    expect(
      entries.map((entry) => entry.id),
      'entry id 对模型可见（ref 写的是 id）',
    ).toEqual(['id_1', 'id_2'])
    expect(entries[0]['角色名'], '键值可见（键元素的中文名承载）').toBe('萨伦')
    expect(entries[1]['角色名']).toBe('酒保')
  })

  it('投影用中文名而不是 code 键', async () => {
    const card = stage5Card()
    const { payload } = await payloadOf(card, '3')
    const [entry] = parseArray(payload, '3 主要角色')
    expect(
      Object.keys(entry).filter((key) => /^\d/.test(key)),
      `条目里不许出现 code 键（实际：${JSON.stringify(entry)}）`,
    ).toEqual([])
    expect(Object.keys(entry), '模板字段都用中文名').toEqual(
      expect.arrayContaining(['id', '角色名', '性别', '年龄', '简介', '当前地点', '角色状态']),
    )
    expect(payload, 'payload 里不出现 3.1 这类 code').not.toContain('"3.1"')
  })

  it('嵌套字典也按条目列表投影：区域里能看到两个地点、每个地点的场景', async () => {
    const card = stage5Card()
    const { payload } = await payloadOf(card, '1.1')
    const regions = parseArray(payload, '1.1 区域')
    expect(regions.map((region) => region['区域名'])).toEqual(['晨风镇', '镇郊'])
    const [town] = regions
    const places = town['地点']
    expect(places, '区域条目里是它自己的地点字典').toHaveLength(2)
    expect(
      places.map((place) => place['地点名']),
      '投影按键升序（萨 U+8428 < 醉 U+9189）',
    ).toEqual(['萨伦铁匠铺', '醉猫旅店'])
    const tavern = places.find((place) => place['地点名'] === '醉猫旅店')
    expect(
      tavern['场景'].map((scene) => scene['场景名']),
      '嵌套字典同样按键升序（二 U+4E8C < 旅 U+65C5）',
    ).toEqual(['二楼客房', '旅店大堂'])
    expect(tavern['场景'][0].id, '嵌套条目也带 id').toBe('id_2')
  })

  it('乱序存储的字典：投影仍按键升序（顺序不是存储顺序）', async () => {
    const card = withTableValue(stage5Card(), '1.1', [...regions()].reverse())
    expect(
      treeOf(card)['1.1'].map((entry) => entry['1.1.0']),
      '夹具前提：存储顺序是 [镇郊, 晨风镇]',
    ).toEqual(['镇郊', '晨风镇'])
    const { payload } = await payloadOf(card, '1.1')
    expect(
      parseArray(payload, '1.1 区域').map((region) => region['区域名']),
      '读入的乱序存档照收（D8.3），投影按键升序（D12.1）',
    ).toEqual(['晨风镇', '镇郊'])
  })
})

describe('D12.4 / D12.5 · 嵌套 ref 的投影', () => {
  it('嵌套 ref 自动带出祖先层名字：2.7 的投影里有区域名 / 地点名 / 场景名 / 场景描述', async () => {
    const card = stage5Card()
    const { payload } = await payloadOf(card, '2.7')
    const projected = parseObject(payload, '2.7 当前场景')
    const text = JSON.stringify(projected)
    for (const name of ['晨风镇', '醉猫旅店', '二楼客房', '走廊尽头那间，窗子关不严。']) {
      expect(text, `2.7 的投影里必须有「${name}」（实际：${text}）`).toContain(name)
    }
  })

  it('refFields 为空 ⇒ 至少输出键值（2.8 只看见场景名）', async () => {
    const card = stage5Card()
    const { payload } = await payloadOf(card, '2.8')
    const projected = parseObject(payload, '2.8 当前场景简写')
    expect(projected, '至少有一个键，不能是空对象').not.toEqual({})
    expect(JSON.stringify(projected), 'refFields 为空时输出条目的 x.0').toContain('旅店大堂')
  })
})

describe('D12.6 · 按 id 写之后提示词看到新值', () => {
  it('按 id 写之后，下一次提示词看到新值', async () => {
    const card = stage5Card()
    const changed = { ...roles()[0], 3.3: '改过的简介' }
    const tree = await writeWith(card, ['3'], { path: '3', id: 'id_1', value: changed })
    const { payload } = await payloadOf(card, '3', tree)
    expect(payload, '提示词读到的是写之后的值').toContain('改过的简介')
    expect(payload, '旧值不该再出现').not.toContain('红头发，话不多，手稳。')
    expect(parseArray(payload, '3 主要角色')[0]['角色名'], '键与 id 都没被这次写动过').toBe('萨伦')
  })
})
