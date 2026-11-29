/**
 * 回退 / 编辑中间行动 —— 回合快照（阶段 4 补充契约 §7）。
 *
 * 本文件只钉 `Save.snapshots` 的可观察行为：
 *   · 可选字段：旧存档没有它照旧合法，有它必须是 `{ turn, tree, eventCount }[]`；
 *   · `runTurn` 在**成功**回合把「行动前」的树与事件数落进快照，最多留最近 50 条（丢最旧）；
 *   · 快照树是**深拷贝**，不跟存档 / 结果树共用嵌套对象；
 *   · `restoreTurn(save, turn)` 把存档退回第 N 轮行动前（树 / 事件 / 回合 / 失败槽 / 快照），
 *     之后重跑第 N 轮时新快照重新入列；
 *   · 没有对应快照（旧存档 / 已被 50 条上限挤掉的轮次）⇒ 编辑不可用。
 *
 * 🔴 **API 假设（实现岗请照这份契约落）**：
 *   `v2/src/core/snapshots.ts` 导出两个纯函数：
 *     · `snapshotForTurn(save, turn)` ⇒ 命中的 `TurnSnapshot`，没有就 `undefined`（编辑按钮据此禁用）；
 *     · `restoreTurn(save, turn)` ⇒ 新的 `Save`（深拷贝树、截断事件、`turn = N - 1`、清 `failedTurn`、
 *       丢掉 turn >= N 的快照）；没有快照 ⇒ 抛中文 `E_VALIDATION`，不返回半成品。
 *   两个函数都不许改入参。
 *   `runTurn` 的成功返回值里追加 `save.snapshots`（第 N 轮快照的 `turn` = N，`eventCount` = 行动前
 *   `save.events.length`）。
 *   ⚠️ 如果实现把这两个函数放进别的模块 / 换名字，先改这份测试的加载器与调用点，不要另造第二套行为。
 *
 * 基线：本文件写于 2026-11-29；`v2/src` 尚无 `snapshots.ts`，所以本文件按第 2 关的规矩**先红**。
 * ⚠️ 票面缺项（照报）：派工卡卡首没有 `票类:` / `构案:` 两行；`账本/产品/INDEX.md` 与
 *    `账本/构案/INDEX.md` 现量都是 0 条（只有表头与分隔行）。编号我没有替组长补。
 */
import { describe, expect, it } from 'vitest'
import {
  fakeBackend,
  makeCard,
  makeSave,
  MOCK_PRESET,
  nodeModelsFor,
  TIME_VALUE,
} from './support/fixtures.js'
import { holdCard } from './support/array-fixtures.js'
import { loadModule } from './support/load.js'

const CJK = /[\u4e00-\u9fff]/
const AT = '2026-11-29T00:00:00.000Z'
const CAP = 50

const loadEngine = () => loadModule('core/engine.ts', () => import('../src/core/engine.ts'))
const loadSchema = () => loadModule('core/schema.ts', () => import('../src/core/schema.ts'))
const loadStorage = () => loadModule('core/storage.ts', () => import('../src/core/storage.ts'))
const loadSnapshots = () => loadModule('core/snapshots.ts', () => import('../src/core/snapshots.ts'))

/** 深复制一份测试期望值（不借用产品代码的克隆工具） */
const copy = (value) => JSON.parse(JSON.stringify(value))

function errorOf(run) {
  try {
    run()
    return null
  } catch (cause) {
    return cause
  }
}

/**
 * 跑一回合。默认用 mock 预设；`preset` 换成 openai-compatible + 空 Key 就是一条**注定失败**的回合
 * （provider 在发请求之前抛 E_PROVIDER，不碰网络）。
 */
async function turn({ card, save, action, preset = MOCK_PRESET }) {
  const { runTurn } = await loadEngine()
  return runTurn({
    card,
    save,
    presets: [preset],
    nodePresets: nodeModelsFor(card, preset.id),
    action,
  })
}

/** 从开场存档开始连跑 count 回合；`saves[0]` 是开场，`saves[n]` 是第 n 回合之后 */
async function runTurns(card, count) {
  let save = makeSave(card)
  const saves = [save]
  const results = []
  for (let index = 1; index <= count; index += 1) {
    const result = await turn({ card, save, action: `act ${index}` })
    results.push(result)
    saves.push(result.save)
    save = result.save
  }
  return { save, saves, results }
}

/** 一条合法的 failedTurn（restore 必须把它清掉） */
function failedTurn(over = {}) {
  return {
    action: 'act failed',
    at: AT,
    error: { code: 'E_PROVIDER', message: '连不上', nextStep: '检查 Key' },
    events: [],
    text: '',
    ...over,
  }
}

describe('回退快照 · Save.snapshots 字段（§7）', () => {
  it('U1 旧存档没有 snapshots：存档照旧合法，查询接口报「不可用」', async () => {
    const { validateSave } = await loadSchema()
    const card = makeCard()
    const old = makeSave(card)
    expect('snapshots' in old, '夹具本身不该带这一格').toBe(false)
    expect(() => validateSave(old, card), '旧存档不能因为缺新字段变坏').not.toThrow()

    const { snapshotForTurn } = await loadSnapshots()
    expect(snapshotForTurn(old, 1), '没有快照的轮次必须明确报不可用').toBeUndefined()
  })

  it('U2 snapshots 可为空数组，也可带一条合法快照', async () => {
    const { validateSave } = await loadSchema()
    const card = makeCard()
    const old = makeSave(card)
    const one = { turn: 1, tree: copy(old.tree), eventCount: 0 }
    for (const [note, snapshots] of [
      ['空数组', []],
      ['一条合法快照', [one]],
      ['两条合法快照', [one, { turn: 2, tree: copy(old.tree), eventCount: 0 }]],
    ]) {
      expect(() => validateSave({ ...old, snapshots }, card), note).not.toThrow()
    }
  })

  it('U3 快照形状坏了 ⇒ E_VALIDATION + 中文，不许静默收下', async () => {
    const { validateSave } = await loadSchema()
    const card = makeCard()
    const old = makeSave(card)
    const okTree = copy(old.tree)
    for (const [note, snapshots] of [
      ['不是数组（字符串）', 'snapshots'],
      ['不是数组（对象）', { turn: 1 }],
      ['null', null],
      ['元素不是对象', [null]],
      ['缺 turn', [{ tree: okTree, eventCount: 0 }]],
      ['缺 tree', [{ turn: 1, eventCount: 0 }]],
      ['缺 eventCount', [{ turn: 1, tree: okTree }]],
      ['turn 不是整数', [{ turn: 1.5, tree: okTree, eventCount: 0 }]],
      ['turn 不是数字', [{ turn: '1', tree: okTree, eventCount: 0 }]],
      ['tree 不是对象', [{ turn: 1, tree: [], eventCount: 0 }]],
      ['tree 是 null', [{ turn: 1, tree: null, eventCount: 0 }]],
      ['eventCount 不是整数', [{ turn: 1, tree: okTree, eventCount: 1.5 }]],
      ['eventCount 是负数', [{ turn: 1, tree: okTree, eventCount: -1 }]],
      ['eventCount 不是数字', [{ turn: 1, tree: okTree, eventCount: '0' }]],
    ]) {
      const error = errorOf(() => validateSave({ ...old, snapshots }, card))
      expect(error?.code, note).toBe('E_VALIDATION')
      expect(error?.message, note).toMatch(CJK)
    }
  })
})

describe('回退快照 · 成功回合落快照（§7）', () => {
  it('U4 第一回合：快照记的是行动前的树与事件数（turn=1 / eventCount=0）', async () => {
    const card = makeCard()
    const before = makeSave(card)
    const result = await turn({ card, save: before, action: 'act one' })

    const snapshots = result.save.snapshots
    expect(snapshots, '成功回合必须追加一条快照').toHaveLength(1)
    const snapshot = snapshots[0]
    expect(snapshot.turn, '快照的 turn = 即将执行的轮次').toBe(1)
    expect(snapshot.eventCount, 'eventCount = 行动前的 events.length').toBe(before.events.length)
    expect(snapshot.eventCount).toBe(0)
    expect(snapshot.tree, '快照的 tree = 行动前一刻的树').toEqual(before.tree)
    expect(snapshot.tree, '快照树不能是行动前树的同一个对象').not.toBe(before.tree)
    expect(result.save.turn).toBe(1)
  })

  it('U5 连续三回合：每回合一条，eventCount / tree 都卡在「行动前」那一刻', async () => {
    const card = makeCard()
    let save = makeSave(card)
    for (let n = 1; n <= 3; n += 1) {
      const expected = { turn: n, eventCount: save.events.length, tree: copy(save.tree) }
      const result = await turn({ card, save, action: `act ${n}` })
      save = result.save
      const snapshots = save.snapshots
      expect(snapshots, `第 ${n} 回合之后`).toHaveLength(n)
      expect(snapshots.at(-1).turn, `第 ${n} 回合快照`).toBe(expected.turn)
      expect(snapshots.at(-1).eventCount, `第 ${n} 回合快照的事件边界`).toBe(expected.eventCount)
      expect(snapshots.at(-1).tree, `第 ${n} 回合快照的树`).toEqual(expected.tree)
    }
    // 第 2 轮快照必须是第 1 轮写进去的值，而不是第 2 轮刚写进去的值
    expect(save.snapshots[1].tree['1']).toBe('mock-t1')
    expect(save.tree['1']).toBe('mock-t3')

    const { snapshotForTurn } = await loadSnapshots()
    expect(snapshotForTurn(save, 2), '按 turn 取快照（不是按下标）').toEqual(save.snapshots[1])
  })

  it('U6 快照树是深拷贝：改动快照不许污染行动前的树或结果树', async () => {
    const card = holdCard()
    const before = makeSave(card)
    const result = await turn({ card, save: before, action: 'act one' })
    const snapshot = result.save.snapshots[0]

    expect(snapshot.tree['2.4'], '数组值必须深拷贝，不能与行动前的树共用').not.toBe(before.tree['2.4'])
    expect(snapshot.tree['2.4'][0], '嵌套 item 也必须深拷贝').not.toBe(before.tree['2.4'][0])
    expect(snapshot.tree['2.4']).toEqual(before.tree['2.4'])

    snapshot.tree['2.4'][0]['2.4.1'] = 'MUTATED_SNAPSHOT'
    expect(before.tree['2.4'][0]['2.4.1'], '入参存档一个字不许动').toBe('短剑')
    expect(result.save.tree['2.4'][0]['2.4.1'], '结果树不许被快照改动带偏').toBe('短剑')
  })

  it('U7 最多留 50 条：第 51 回合把最旧的一条挤掉', async () => {
    const card = makeCard()
    let save = makeSave(card)
    for (let n = 1; n <= CAP + 1; n += 1) {
      save = (await turn({ card, save, action: `act ${n}` })).save
    }

    const snapshots = save.snapshots
    expect(snapshots, '快照上限是 50 条').toHaveLength(CAP)
    expect(
      snapshots.map((snapshot) => snapshot.turn),
      '丢掉最旧的，保留 turn 2..51',
    ).toEqual(Array.from({ length: CAP }, (_, index) => index + 2))
    expect(snapshots[0].tree['1'], '第 2 轮快照记的是第 1 轮之后的值').toBe('mock-t1')

    const { snapshotForTurn } = await loadSnapshots()
    expect(snapshotForTurn(save, 1), '被上限挤掉的第 1 轮不再可编辑').toBeUndefined()
  })

  it('U8 失败回合不落快照：runTurn 拒绝后入参存档与快照一条不动', async () => {
    const card = makeCard()
    const first = await turn({ card, save: makeSave(card), action: 'act one' })
    const save = first.save
    expect(save.snapshots).toHaveLength(1)

    const before = JSON.stringify(save)
    const noKey = {
      ...MOCK_PRESET,
      provider: 'openai-compatible',
      baseUrl: 'http://127.0.0.1:1/v1',
      apiKey: '',
    }
    await expect(turn({ card, save, action: 'act two', preset: noKey })).rejects.toMatchObject({
      code: 'E_PROVIDER',
    })

    expect(JSON.stringify(save), '失败回合不许改入参存档（含快照）').toBe(before)
    expect(save.snapshots, '失败回合不追加第二条快照').toHaveLength(1)

    // 播放页失败时写盘的是 `{ ...save, failedTurn }`：这一份里也只有一个快照
    const failedShape = { ...save, failedTurn: failedTurn({ action: 'act two' }) }
    expect(failedShape.snapshots).toHaveLength(1)
  })
})

describe('回退快照 · 编辑第 N 轮（§7）', () => {
  it('U9 编辑第 2 轮：树 / 事件 / 回合回到行动前，failedTurn 清掉，N 起的快照丢掉', async () => {
    const card = makeCard()
    const { saves } = await runTurns(card, 3)
    const third = saves[3]
    const withFailure = { ...third, failedTurn: failedTurn({ action: 'act three' }) }

    const { validateSave } = await loadSchema()
    expect(() => validateSave(withFailure, withFailure.cardSnapshot)).not.toThrow()

    const { restoreTurn } = await loadSnapshots()
    const restored = restoreTurn(withFailure, 2)

    expect(restored.turn, 'turn = N - 1').toBe(1)
    expect(restored.tree, 'tree = 第 2 轮快照里的树（深拷贝值相等）').toEqual(saves[1].tree)
    expect(restored.events, 'events 截断到 eventCount').toEqual(saves[1].events)
    expect(restored.failedTurn, 'failedTurn 必须清掉').toBeUndefined()
    expect(
      restored.snapshots.map((snapshot) => snapshot.turn),
      '第 2 轮及之后的快照丢掉',
    ).toEqual([1])
    expect(restored.cardSnapshot, 'cardSnapshot 不动').toEqual(third.cardSnapshot)
    expect(restored.nodeModels, 'nodeModels 不动').toEqual(third.nodeModels)
    expect(restored.name).toBe(third.name)
    expect(restored.id).toBe(third.id)

    // 入参一个字节不许改
    expect(withFailure.turn).toBe(3)
    expect(withFailure.snapshots).toHaveLength(3)
    expect(withFailure.failedTurn).toEqual(failedTurn({ action: 'act three' }))

    expect(() => validateSave(restored, restored.cardSnapshot), '恢复后的存档必须合法').not.toThrow()
  })

  it('U10 恢复后重跑第 2 轮：新快照重新入列，第 3 轮的事件不回来', async () => {
    const card = makeCard()
    const { saves } = await runTurns(card, 3)
    const { restoreTurn } = await loadSnapshots()
    const restored = restoreTurn(saves[3], 2)

    const result = await turn({ card, save: restored, action: 'edited two' })

    expect(result.save.turn, '重跑的就是第 2 轮').toBe(2)
    expect(
      result.save.snapshots.map((snapshot) => snapshot.turn),
      '新第 2 轮快照重新入列',
    ).toEqual([1, 2])
    const fresh = result.save.snapshots[1]
    expect(fresh.turn).toBe(2)
    expect(fresh.eventCount, '新快照记的是重跑前的 events.length').toBe(restored.events.length)
    expect(fresh.tree, '新快照记的是重跑前的树').toEqual(restored.tree)

    const narrations = result.save.events.filter((event) => event.type === 'narration')
    expect(narrations.at(-1).text).toBe('[mock] turn 2: edited two')
    expect(result.save.events.length, '总事件数 = 恢复时的事件 + 本次重跑；第 3 轮的旧事件没有回来').toBe(
      restored.events.length + result.events.length,
    )
    expect(result.save.tree['0'], '时间从第 1 轮之后继续推进').toEqual({ ...TIME_VALUE, day: 3 })
  })

  it('U11 编辑第 1 轮：恢复开场状态（初值树 / 空事件 / turn 0 / 快照清空），再跑就是新第 1 轮', async () => {
    const card = makeCard()
    const opening = makeSave(card)
    const { save } = await runTurns(card, 2)
    const { restoreTurn } = await loadSnapshots()
    const restored = restoreTurn(save, 1)

    expect(restored.turn).toBe(0)
    expect(restored.tree, '第 1 轮快照 = 开场后、第一次行动前的树').toEqual(opening.tree)
    expect(restored.events).toEqual([])
    expect(restored.snapshots).toEqual([])

    const result = await turn({ card, save: restored, action: 'new first action' })
    expect(result.save.turn).toBe(1)
    expect(result.save.snapshots.map((snapshot) => snapshot.turn)).toEqual([1])
    expect(result.save.snapshots[0].eventCount).toBe(0)
    expect(result.save.snapshots[0].tree).toEqual(opening.tree)
    expect(result.save.tree['0']).toEqual({ ...TIME_VALUE, day: 2 })
  })

  it('U12 旧存档 / 空快照 ⇒ 编辑不可用：restoreTurn 抛中文 E_VALIDATION，报文点名那一轮，不返回半成品', async () => {
    const card = makeCard()
    const old = makeSave(card)
    const { snapshotForTurn, restoreTurn } = await loadSnapshots()

    expect(snapshotForTurn(old, 1)).toBeUndefined()
    for (const [note, save] of [
      ['旧存档（没有这一格）', old],
      ['空快照数组', { ...old, snapshots: [] }],
    ]) {
      // 报文要**点名被请求的那一轮**（`error.turnSnapshotMissing` 的 {turn} 必须插进去）：
      // 只判「中文」时，写死「第 1 轮」也能过 —— 换成第 2 轮才判得出它是插值而不是常量。
      for (const [turn, wanted] of [
        [1, '第 1 轮'],
        [2, '第 2 轮'],
      ]) {
        const error = errorOf(() => restoreTurn(save, turn))
        expect(error?.code, `${note} / 第 ${turn} 轮`).toBe('E_VALIDATION')
        expect(error?.message, `${note} / 第 ${turn} 轮：报文必须是中文`).toMatch(CJK)
        expect(error?.message, `${note} / 第 ${turn} 轮：报文要点名「${wanted}」`).toContain(wanted)
      }
      expect(save.turn, `${note}：入参不许动`).toBe(0)
    }
  })

  it('U13 恢复的树也是快照的深拷贝：改恢复后的树不污染快照', async () => {
    const card = holdCard()
    const first = await turn({ card, save: makeSave(card), action: 'act one' })
    const snapshot = first.save.snapshots[0]
    const { restoreTurn } = await loadSnapshots()
    const restored = restoreTurn(first.save, 1)

    expect(restored.tree['2.4'], '恢复的树不能直接引用快照里的数组').not.toBe(snapshot.tree['2.4'])
    restored.tree['2.4'][0]['2.4.1'] = 'MUTATED_RESTORED'
    expect(snapshot.tree['2.4'][0]['2.4.1'], '快照必须保持行动前的值').toBe('短剑')
    expect(first.save.tree['2.4'][0]['2.4.1'], '入参存档一个字不许动').toBe('短剑')
  })

  it('U14 存档往返：saveSaves / loadSaves 原样保留 snapshots', async () => {
    const card = makeCard()
    const { save } = await runTurns(card, 2)
    const { createStorage } = await loadStorage()
    const storage = createStorage(fakeBackend())

    storage.saveSaves([save])
    const [loaded] = storage.loadSaves()
    expect(loaded.snapshots, '落盘再读回来，快照一条不少、值不变').toEqual(save.snapshots)
    expect(loaded.snapshots).toHaveLength(2)
  })

  it('U15 两条快照报文是两件事：卡片快照缺名字 ≠ 第 N 轮快照不存在（key 不许撞车）', async () => {
    const card = makeCard()
    const save = makeSave(card)
    // 快照是一张合法卡，只是缺了名字 ⇒ 首页显示不了它（storage 自己的那条报文）
    const nameless = { ...save, cardSnapshot: { ...save.cardSnapshot, name: undefined } }
    const { STORAGE_KEYS, createStorage } = await loadStorage()
    const [entry] = createStorage(
      fakeBackend({ [STORAGE_KEYS.saves]: JSON.stringify([nameless]) }),
    ).loadSaveEntries()
    expect(entry.save, '这一条要落成坏项，不是整表抛').toBeUndefined()
    const message = entry.error?.message ?? ''
    expect(message, '报文必须是中文').toMatch(CJK)
    expect(message, '要点名是「存档里的卡快照」显示不了').toMatch(/快照/)
    // 两套文案共用一个 key 时，无论谁覆盖谁，这里都会露馅：要么冒出「第 N 轮」，要么漏出 `{turn}` 占位符。
    expect(message, '这一条**不是**「第 N 轮快照不存在」（第 N 轮的文案里才有「轮」）').not.toContain('轮')
    expect(message, '不许把未替换的占位符原样吐出来').not.toContain('{turn}')
  })
})
