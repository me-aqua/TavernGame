/**
 * 阶段 5 · 字典类型 + 字典 ref 的**编辑器 e2e**（草案 §7 / §9；本批契约 D7 / D9.4 / D12）。
 *
 * 这一份量的是作者在界面上点得到的那几件事：
 *   · 字典行在左栏是 `dictionary`，它的键元素 `<D>.0` 是一条**键行**：不能拖、不能删、不能加孩子，
 *     键类型只有文字 / 整数 / 下拉；
 *   · 初始值块里是条目列表：加两条、改键值与模板字段、保存刷新后还在；
 *   · 键值重复：中栏当场报错（`[data-dictionary-error]`）、保存被拦、盘上不动；
 *   · 引用可以指进字典条目：行里显示键值 + 投影字段，保存刷新后还在，提示词里的状态段也带上；
 *   · 删被引用条目要被拒绝并**点名那个引用**；删没人引用的条目直接成功；
 *   · 空字典（0 条）合法，保存刷新后还是 0 条；
 *   · **编辑器里能新建字典**：非时间元素的类型下拉给全六档（文本 / 整数 / 下拉 / 数组 / 字典 / 引用），
 *     选「字典」当场补出键元素 `<D>.0`（键行不能删 / 不能加孩子 / 不能拖），加模板字段与条目后能保存；
 *   · **字典模板字段能互相拖拽换序**：键元素 `<D>.0` 固定第一（不是拖源），模板字段 `<D>.1..n` 之间可拖；
 *     条目仍是值（不是状态行）⇒ 不可拖、按键升序；行顺序 / code / 字段值一起换，保存刷新仍保持。
 *
 * 判据只用 `data-*` 钩子（钩子见 `DictionaryValue.vue` / `StateTree.vue` / `StateForm.vue`）；
 * 界面文案只钉**卡数据里的中文名**（区域名 / 描述 / 条目键值），不抄编辑器自己的措辞。
 *
 * ⚠️ 本文件是 `.js`：`v2/e2e/**` 的 `.js` 与其余 60 多个 spec 同一条路（不吃类型闸，也不假装吃）。
 */
import { expect, test } from '@playwright/test'
import {
  KEYS,
  MOCK_PRESET,
  boot,
  createSave,
  openStory,
  playTurn,
  readRaw,
  readStorage,
  route,
  tracePrompt,
} from './support/app.js'
import { dragRow } from './support/drag-gestures.js'
import { element, timeElement } from '../tests/support/array-fixtures.js'
import { stage5Card } from '../tests/support/dict-fixtures.js'
import { makeNode } from '../tests/support/fixtures.js'

const CARD_ID = 'c-stage5-dict-e2e'
const DICT = '1.1'
const DICT_BLOCK = `[data-dictionary="${DICT}"]`
const row = (code) => `[data-state-item="${code}"]`

const entryAt = (index) => `${DICT_BLOCK} [data-dictionary-entry][data-dictionary-index="${index}"]`
const keyAt = (index) => `${entryAt(index)} [data-dictionary-key="${DICT}.0"]`
const fieldAt = (index) => `${entryAt(index)} [data-dictionary-field="${DICT}.1"]`

/** 一条字典 entry（键值 + 模板字段 `描述`） */
function entry(id, key, describe) {
  return { id, [`${DICT}.0`]: key, [`${DICT}.1`]: describe }
}

/** 两条初始条目：`晨风镇` / `镇郊`（各带隐藏 id） */
function twoEntries() {
  return [entry('id_1', '晨风镇', '壁炉一直烧着'), entry('id_2', '镇郊', '树很密')]
}

/**
 * 测试卡：
 *
 * ```text
 * 0 时间（time）
 * 1 世界（text，自身值 + 孩子）  initial: 1.0 / 1.1 区域条目列表 / 1.2 备注 / 1.3 当前区域（ref → 1.1）
 *   1.1 区域（dictionary） 键 1.1.0 区域名 · 模板字段 1.1.1 描述
 *   1.2 备注（text）
 *   1.3 当前区域（ref → 1.1，投影 1.1.1；键值自动带出）
 * ```
 *
 * `ref: null` 的变体去掉 `1.3`（空字典不能用一个指不到目标的 ref 陪跑）。
 */
function dictCard(options = {}) {
  const entries = options.entries ?? twoEntries()
  const ref = options.ref === undefined ? 'id_2' : options.ref
  const withRef = ref !== null
  const initial = { '1.0': '', [DICT]: entries, 1.2: '备注' }
  if (withRef) initial['1.3'] = ref
  const state = [
    timeElement(),
    element('1', 'text', { name: '世界', initial }),
    element(DICT, 'dictionary', { name: '区域' }),
    element(`${DICT}.0`, 'text', { name: '区域名' }),
    element(`${DICT}.1`, 'text', { name: '描述' }),
    element('1.2', 'text', { name: '备注' }),
  ]
  if (withRef) {
    state.push(element('1.3', 'ref', { name: '当前区域', refSource: DICT, refFields: [`${DICT}.1`] }))
  }
  const reads = withRef ? [DICT, '1.2', '1.3'] : [DICT, '1.2']
  return {
    schemaVersion: 1,
    id: CARD_ID,
    name: '阶段五字典 e2e 卡',
    state,
    chain: [
      makeNode('time', 'time', { name: '时间', writable: ['0'] }),
      makeNode('check', 'normal', { name: '判定', reads, writable: [DICT] }),
      makeNode('output', 'output', { name: '输出', reads, readsUpstream: ['check'], historyTurns: 1 }),
    ],
    prompts: [
      { id: 'opening', title: '开场', body: '' },
      { id: 'pr1', title: '世界观', body: 'BODY_ONE' },
    ],
  }
}

/** 开卡编辑器：种一张字典卡 + mock 预设，直接进 `#/edit/:cardId` */
async function openEditor(page, card = dictCard()) {
  await boot(page, {
    storage: { [KEYS.cards]: [card], [KEYS.presets]: [MOCK_PRESET] },
    hash: route.edit(String(card.id)),
  })
  await expect(page.locator('[data-page="editor"]')).toBeVisible()
  await expect(page.locator('[data-state-tree]')).toBeVisible()
}

/** 选中一个状态元素 */
async function select(page, code) {
  await page.locator(row(code)).click()
  await expect(page.locator(`${row(code)}[data-selected="true"]`)).toHaveCount(1)
}

/** 点保存并等结果出现；返回中文错误清单条数（0 = 成功） */
async function save(page) {
  await page.locator('[data-save-card]').click()
  await expect(page.locator('[data-save-errors], [data-save-ok]')).toBeVisible({ timeout: 5_000 })
  return page.locator('[data-save-error]').count()
}

/** 左栏当前行清单：`[code, name]` 按 DOM 顺序 */
async function treeRows(page) {
  return page
    .locator('[data-state-item]')
    .evaluateAll((rows) =>
      rows.map((item) => [
        item.getAttribute('data-state-item'),
        item.querySelector('[data-state-name]').textContent.trim(),
      ]),
    )
}

/** 某根子树的行清单（根行 + 全部后代，按 DOM 顺序） */
async function treeRowsUnder(page, root) {
  const rows = await treeRows(page)
  return rows.filter(([code]) => code === root || code.startsWith(`${root}.`))
}

/** 盘上那张卡的根 `1` 初始值表 */
async function initialTableOf(page, cardId = CARD_ID) {
  const cards = await readStorage(page, KEYS.cards)
  const card = cards.find((item) => item.id === cardId)
  const root = card.state.find((item) => item.code === '1')
  return root.initial
}

/** 盘上字典 `1.1` 的条目列表 */
async function storedEntries(page) {
  return (await initialTableOf(page))[DICT]
}

/** 下拉此刻的每一档（value） */
async function optionsOf(page, selector) {
  return page.locator(`${selector} option`).evaluateAll((options) => options.map((option) => option.value))
}

test.describe('字典类型与键元素行（草案 §7）', () => {
  test('能看到字典类型与 x.0 键行；键行不能拖、不能删、不能加孩子，键类型只有三种', async ({ page }) => {
    await openEditor(page)

    // 左栏的字典行：类型就是 dictionary；最终 6 型矩阵下这一行给全六档
    await select(page, DICT)
    await expect(page.locator('[data-state-type]')).toHaveValue('dictionary')
    expect(await optionsOf(page, '[data-state-type]'), '字典行的类型下拉 = 六档').toEqual([
      'text',
      'integer',
      'enum',
      'array',
      'dictionary',
      'ref',
    ])

    // 键元素 `<D>.0` 是一条真实行，带自己的钩子；它不是普通行
    const keyRow = page.locator(row(`${DICT}.0`))
    await expect(keyRow).toBeVisible()
    await expect(keyRow).toHaveAttribute('data-dictionary-key', `${DICT}.0`)

    // 选中键行：类型只有 text / integer / enum；结构锁死的那三颗都不出现
    await select(page, `${DICT}.0`)
    await expect(page.locator('[data-state-type]')).toHaveValue('text')
    expect(await optionsOf(page, '[data-state-type]'), '键元素只能是文字 / 整数 / 下拉').toEqual([
      'text',
      'integer',
      'enum',
    ])
    expect(await keyRow.evaluate((node) => node.getAttribute('draggable')), '键行不能拖').toBeNull()
    expect(
      await keyRow.evaluate((node) => node.getAttribute('data-state-drag')),
      '键行不带拖源钩子',
    ).toBeNull()
    await expect(page.locator(`[data-add-child="${DICT}.0"]`), '键行不能加孩子').toHaveCount(0)
    await expect(page.locator(`${row(`${DICT}.0`)} [data-delete-state]`), '键行不能删').toHaveCount(0)

    // 初始值块里能看见两条条目和键值那一格（键元素的中文名来自卡数据）
    await select(page, '1')
    await expect(page.locator(`${DICT_BLOCK} [data-dictionary-entry]`)).toHaveCount(2)
    await expect(page.locator(`${DICT_BLOCK} [data-dictionary-key-name]`).first()).toHaveText('区域名')
    await expect(page.locator(keyAt(1))).toHaveValue('晨风镇')
    await expect(page.locator(keyAt(2))).toHaveValue('镇郊')
  })
})

test.describe('编辑器里新建字典：类型下拉那一档（草案 §7 · G2 关）', () => {
  test('新增顶层元素 ⇒ 类型下拉选「字典」：键行自动补出、键不能删 / 不能加孩子；加条目能保存、刷新还在', async ({
    page,
  }) => {
    await openEditor(page)
    const fresh = '2'
    const block = `[data-dictionary="${fresh}"]`
    const keyRow = row(`${fresh}.0`)

    // 新增一个顶层元素（`+` 只在选中某一行时出现）；它默认是叶子标量，并且自动被选中
    await select(page, '0')
    await page.locator('[data-add-state]').click()
    await expect(page.locator(row(fresh)), '新顶层元素排在 0 / 1 之后').toBeVisible()
    await expect(page.locator('[data-state-type]')).toHaveValue('text')
    expect(await optionsOf(page, '[data-state-type]'), '没有孩子的顶层标量行也是六档').toEqual([
      'text',
      'integer',
      'enum',
      'array',
      'dictionary',
      'ref',
    ])
    await expect(page.locator(keyRow), '换类型之前没有键元素行').toHaveCount(0)

    // 换成字典：键元素 `<D>.0` 当场补出来；新元素自身值是空的 ⇒ 自动键，先点确认
    await page.locator('[data-state-type]').selectOption('dictionary')
    if ((await page.locator('[data-confirm]').count()) > 0) {
      await page.locator('[data-confirm-ok]').click()
    }
    await expect(page.locator(keyRow), '键行自动补出').toBeVisible()
    await expect(page.locator(keyRow)).toHaveAttribute('data-dictionary-key', `${fresh}.0`)
    await select(page, `${fresh}.0`)
    await expect(page.locator('[data-state-type]')).toHaveValue('text')
    expect(await optionsOf(page, '[data-state-type]'), '键元素只能是文字 / 整数 / 下拉').toEqual([
      'text',
      'integer',
      'enum',
    ])
    // 键行的三条禁令：不能删、不能加孩子、不能拖
    await expect(page.locator(`${keyRow} [data-delete-state]`), '键行不能删').toHaveCount(0)
    await expect(page.locator(`[data-add-child="${fresh}.0"]`), '键行不能加孩子').toHaveCount(0)
    expect(
      await page.locator(keyRow).evaluate((node) => node.getAttribute('draggable')),
      '键行不能拖',
    ).toBeNull()

    // 字典的值 schema：给字典加一个模板字段 `<D>.1`
    await select(page, fresh)
    await page.locator(`[data-add-child="${fresh}"]`).click()
    await expect(page.locator(row(`${fresh}.1`)), '模板字段挂在字典下').toBeVisible()

    // 没有孩子的标量 → 字典 = **一条只有键的 entry**（不是 0 条）；键值由空自身值自动生成
    await select(page, fresh)
    await expect(page.locator(`${block} [data-dictionary-entry]`), '换类型后是一条键-only entry').toHaveCount(
      1,
    )
    await expect(page.locator(`${block} [data-dictionary-key="${fresh}.0"]`)).toHaveValue('条目1')

    // 填键值与模板字段 ⇒ 保存 0 错
    await page.locator(`${block} [data-dictionary-key="${fresh}.0"]`).fill('甲')
    await page.locator(`${block} [data-dictionary-field="${fresh}.1"]`).fill('一')
    expect(await save(page), '新建的字典应当能保存').toBe(0)

    // 盘上：新根是 dictionary、键与模板字段是它的子元素，值是那一条 entry
    const cards = await readStorage(page, KEYS.cards)
    const card = cards.find((item) => item.id === CARD_ID)
    const elementOf = (code) => card.state.find((item) => item.code === code)
    expect(elementOf(fresh), '新根的类型落成 dictionary').toMatchObject({ type: 'dictionary' })
    expect(elementOf(`${fresh}.0`), '键元素的类型是 text').toMatchObject({ type: 'text' })
    expect(elementOf(`${fresh}.1`)).toMatchObject({ type: 'text' })
    expect(elementOf(fresh).initial[fresh], '值是条目列表（键值 + 模板字段）').toEqual([
      { id: 'id_1', [`${fresh}.0`]: '甲', [`${fresh}.1`]: '一' },
    ])

    // 刷新后还在
    await page.reload()
    await select(page, fresh)
    await expect(page.locator(`${block} [data-dictionary-entry]`)).toHaveCount(1)
    await expect(page.locator(`${block} [data-dictionary-key="${fresh}.0"]`)).toHaveValue('甲')
    await expect(page.locator(`${block} [data-dictionary-field="${fresh}.1"]`)).toHaveValue('一')
  })
})

test.describe('字典条目的增改与持久化（草案 §7）', () => {
  test('加两条、改键值与描述；保存刷新后四条都在且值逐字不变', async ({ page }) => {
    await openEditor(page)
    await select(page, '1')
    await expect(page.locator(`${DICT_BLOCK} [data-dictionary-entry]`)).toHaveCount(2)

    await page.locator(`${DICT_BLOCK} [data-dictionary-add]`).click()
    await page.locator(`${DICT_BLOCK} [data-dictionary-add]`).click()
    await expect(page.locator(`${DICT_BLOCK} [data-dictionary-entry]`)).toHaveCount(4)

    await page.locator(keyAt(3)).fill('丙')
    await page.locator(fieldAt(3)).fill('山风')
    await page.locator(keyAt(4)).fill('丁')
    await page.locator(fieldAt(4)).fill('河雾')
    await expect(page.locator(`${DICT_BLOCK} [data-dictionary-error]`), '填好之后不该再行内报错').toHaveCount(
      0,
    )

    expect(await save(page), '合法条目应当能保存').toBe(0)
    const entries = await storedEntries(page)
    expect(entries).toHaveLength(4)
    expect(entries[0]).toEqual({ id: 'id_1', [`${DICT}.0`]: '晨风镇', [`${DICT}.1`]: '壁炉一直烧着' })
    expect(entries[1]).toEqual({ id: 'id_2', [`${DICT}.0`]: '镇郊', [`${DICT}.1`]: '树很密' })
    expect(entries[2]).toEqual({ id: 'id_3', [`${DICT}.0`]: '丙', [`${DICT}.1`]: '山风' })
    expect(entries[3]).toEqual({ id: 'id_4', [`${DICT}.0`]: '丁', [`${DICT}.1`]: '河雾' })

    await page.reload()
    await select(page, '1')
    await expect(page.locator(`${DICT_BLOCK} [data-dictionary-entry]`)).toHaveCount(4)
    await expect(page.locator(keyAt(1))).toHaveValue('晨风镇')
    await expect(page.locator(fieldAt(1))).toHaveValue('壁炉一直烧着')
    await expect(page.locator(keyAt(2))).toHaveValue('镇郊')
    await expect(page.locator(fieldAt(2))).toHaveValue('树很密')
    await expect(page.locator(keyAt(3))).toHaveValue('丙')
    await expect(page.locator(fieldAt(3))).toHaveValue('山风')
    await expect(page.locator(keyAt(4))).toHaveValue('丁')
    await expect(page.locator(fieldAt(4))).toHaveValue('河雾')
  })
})

test.describe('键规则：行内报错 + 保存被拦（草案 §2 / §7）', () => {
  test('键值重复：中栏当场报错并点名那个键，保存被拦，盘上一个字不动', async ({ page }) => {
    await openEditor(page)
    await select(page, '1')

    await page.locator(keyAt(2)).fill('晨风镇')
    const inline = page.locator(`${DICT_BLOCK} [data-dictionary-error]`)
    await expect(inline, '重复键必须当场报错').toBeVisible()
    await expect(inline, '报错要点名重复的那个键').toContainText('晨风镇')
    await expect(inline, '报错要说清坏在键上').toContainText('键')

    const before = await readRaw(page, KEYS.cards)
    expect(await save(page), '重复键必须拦住保存').toBeGreaterThan(0)
    await expect(page.locator('[data-save-errors]'), '保存错误清单要点名 1.1').toContainText(DICT)
    expect(await readRaw(page, KEYS.cards), '校验失败不许写盘（逐字）').toBe(before)
  })
})

test.describe('引用指进字典条目（草案 §5.3 / §7）', () => {
  test('ref 行显示键值与投影字段；保存刷新后仍在，提示词的状态段也带上', async ({ page }) => {
    await openEditor(page, dictCard({ ref: 'id_1' }))
    await select(page, '1')
    const refRow = page.locator('[data-initial-row="1.3"] [data-ref-row]')
    await expect(refRow, '初始引用指向晨风镇').toContainText('晨风镇')
    await expect(refRow).toContainText('壁炉一直烧着')

    // 换目标：候选里不再出现已选中的 id_1（一个 ref 恰好一个目标）
    await page.locator('[data-initial-row="1.3"] [data-ref-choose]').click()
    await expect(page.locator('[data-ref-picker]')).toBeVisible()
    await expect(page.locator('[data-ref-candidate="id_1"]')).toHaveCount(0)
    await page.locator('[data-ref-candidate="id_2"]').click()
    await expect(page.locator('[data-ref-picker]')).toHaveCount(0)
    await expect(refRow, '选完之后行里显示新的键值与描述').toContainText('镇郊')
    await expect(refRow).toContainText('树很密')

    expect(await save(page), '指向字典条目的引用应当能保存').toBe(0)
    expect((await initialTableOf(page))['1.3']).toBe('id_2')

    await page.reload()
    await select(page, '1')
    await expect(refRow).toContainText('镇郊')
    await expect(refRow).toContainText('树很密')

    // 提示词那一格：check 节点读 1.3，状态段里是投影对象（键值 + 字段），不是裸 id
    const saveId = await createSave(page, CARD_ID)
    await openStory(page, CARD_ID, saveId, { debug: true })
    await playTurn(page, 'act one', 1)
    const prompt = page.locator(tracePrompt('check'))
    await expect(prompt).toContainText('"区域名":"镇郊"')
    await expect(prompt).toContainText('"描述":"树很密"')
  })
})

test.describe('删条目：引用级联检查（草案 §5.3 / D9.4）', () => {
  test('删被引用条目被拒并点名 1.3；删没被引用的条目成功', async ({ page }) => {
    await openEditor(page)
    await select(page, '1')
    await expect(page.locator(`${DICT_BLOCK} [data-dictionary-entry]`)).toHaveCount(2)

    // 晨风镇（id_1）没被引用 ⇒ 直接删掉，能保存
    await page.locator(`${entryAt(1)} [data-dictionary-remove]`).click()
    await expect(page.locator(`${DICT_BLOCK} [data-dictionary-entry]`)).toHaveCount(1)
    expect(await save(page), '删没人引用的条目应当成功').toBe(0)
    expect((await storedEntries(page)).map((item) => item.id)).toEqual(['id_2'])

    // 镇郊（id_2）被 1.3 指着 ⇒ 拒绝，而且要在界面上点名那个引用。
    // 两种合规设计都收：① 当场拒绝 + 行内红字；② 先从草稿里删掉，保存时被拦 + 错误清单点名。
    // 共同点：**必须有一条看得见的话点出 1.3**，且盘上那条条目不能没。
    await page.locator(`${entryAt(1)} [data-dictionary-remove]`).click()
    const stale = await page.locator(`${DICT_BLOCK} [data-dictionary-entry]`).count()
    if (stale > 0) {
      const blocked = page.locator(
        `${DICT_BLOCK} [data-delete-error], ${DICT_BLOCK} [data-dictionary-delete-error], ${DICT_BLOCK} [data-dictionary-error]`,
      )
      await expect(blocked, '删被引用条目必须给一条可见的拒绝理由').toBeVisible()
      await expect(blocked, '拒绝理由要点名引用它的 1.3').toContainText('1.3')
      await expect(
        page.locator(`${DICT_BLOCK} [data-dictionary-entry]`),
        '拒绝之后条目一个都不许少',
      ).toHaveCount(1)
    } else {
      expect(await save(page), '删被引用条目必须被保存拦住').toBeGreaterThan(0)
      await expect(page.locator('[data-save-errors]'), '保存错误清单要点名引用它的 1.3').toContainText('1.3')
      expect(
        (await storedEntries(page)).map((item) => item.id),
        '盘上那条条目不能被删掉',
      ).toEqual(['id_2'])
      // 刷新之后草稿里的那次删除不算数：条目还在
      await page.reload()
      await select(page, '1')
      await expect(
        page.locator(`${DICT_BLOCK} [data-dictionary-entry]`),
        '盘上那条条目不能被删掉',
      ).toHaveCount(1)
    }
  })
})

test.describe('空字典（草案 §2 / D6）', () => {
  test('0 条合法：显示空态、能保存；刷新后还是 0 条', async ({ page }) => {
    await openEditor(page, dictCard({ entries: [], ref: null }))
    await select(page, '1')
    await expect(page.locator(`${DICT_BLOCK} [data-dictionary-entry]`)).toHaveCount(0)
    await expect(page.locator(`${DICT_BLOCK} [data-dictionary-empty]`), '空字典要有空态').toBeVisible()

    expect(await save(page), '空字典是合法值').toBe(0)
    expect(await storedEntries(page)).toEqual([])

    await page.reload()
    await select(page, '1')
    await expect(page.locator(`${DICT_BLOCK} [data-dictionary-entry]`)).toHaveCount(0)
    await expect(page.locator(`${DICT_BLOCK} [data-dictionary-empty]`)).toBeVisible()
  })
})

/** 量一行：显示层级 / 缩进 / 行高 / 两个结构钩子（键行必须没有后两个） */
async function rowMetrics(locator) {
  return {
    depth: Number(await locator.getAttribute('data-depth')),
    marginLeft: Number.parseFloat(await locator.evaluate((node) => node.style.marginLeft)),
    height: await locator.evaluate((node) => node.getBoundingClientRect().height),
    addChild: (await locator.locator('[data-add-child]').count()) > 0,
    deleteState: (await locator.locator('[data-delete-state]').count()) > 0,
  }
}

test.describe('字典键行的缩进与行高（样例卡 3 主要角色）', () => {
  test('选中 3 主要角色：键行 3.0 比容器深一层（12px）、与容器等高，且没有 + / ×', async ({ page }) => {
    await openEditor(page, stage5Card())
    await select(page, '3')

    const parent = await rowMetrics(page.locator(row('3')))
    const key = await rowMetrics(page.locator(row('3.0')))

    // 一条对象断言把三格读数一起报出来：缩进一级 + 12px + 等高
    expect(
      {
        depthStep: key.depth - parent.depth,
        marginStep: key.marginLeft - parent.marginLeft,
        sameHeight: key.height === parent.height,
      },
      `读数：3 = ${JSON.stringify(parent)}；3.0 = ${JSON.stringify(key)}`,
    ).toEqual({ depthStep: 1, marginStep: 12, sameHeight: true })

    expect(key.addChild, '键行不能有 +').toBe(false)
    expect(key.deleteState, '键行不能有 ×').toBe(false)
  })
})

test.describe('字典模板字段拖拽换序（键元素 .0 固定第一）', () => {
  /** 拖 `3.1` 到 `3.2` 后面之后，`3` 子树的行顺序（old 3.2 = 年龄 拿 3.1，old 3.1 = 性别 拿 3.2） */
  const ROWS_UNDER_3_AFTER = [
    ['3', '主要角色'],
    ['3.0', '角色名'],
    ['3.1', '年龄'],
    ['3.2', '性别'],
    ['3.3', '简介'],
    ['3.4', '当前地点'],
    ['3.5', '角色状态'],
    ['3.5.1', '状态'],
  ]

  test('3.1 拖到 3.2 后面：模板字段换位、键 3.0 仍第一、条目按键序不变、无崩溃；保存刷新仍保持', async ({
    page,
  }) => {
    const card = stage5Card()
    const pageErrors = []
    page.on('pageerror', (error) => pageErrors.push(String(error)))
    await openEditor(page, card)

    // 结构判据：键行不是拖源，模板字段才是（「不可拖」不靠拖了没反应反推）
    await expect(page.locator(`${row('3.0')}[data-state-drag]`), '键行不是拖源').toHaveCount(0)
    await expect(page.locator(`${row('3.0')}[draggable="true"]`), '键行不能拖').toHaveCount(0)
    for (const code of ['3.1', '3.2', '3.3']) {
      await expect(
        page.locator(`${row(code)}[data-state-drag="${code}"][draggable="true"]`),
        `${code} 应该是拖源`,
      ).toHaveCount(1)
    }

    // 条目本身在值编辑器里，不是状态行：不带拖源钩子、也不能 draggable
    await select(page, '3')
    const dict = page.locator('[data-dictionary="3"]')
    await expect(dict.locator('[data-dictionary-entry][draggable="true"]')).toHaveCount(0)
    await expect(dict.locator('[data-state-drag]'), '条目不是状态拖源').toHaveCount(0)

    // 起拖之前：键 3.0 是 3 的第一个孩子
    const before = await treeRowsUnder(page, '3')
    expect(before[1][0], '键行 3.0 必须紧跟在容器 3 后面').toBe('3.0')

    await dragRow(page, row('3.1'), row('3.2'), 'after')

    // 等草稿态：行清单（code + name）按新顺序出现，键 3.0 仍是第一个孩子
    await expect
      .poll(() => treeRowsUnder(page, '3'), { message: '3.1 应该拖到 3.2 后面，模板字段重编号' })
      .toEqual(ROWS_UNDER_3_AFTER)
    expect((await treeRowsUnder(page, '3'))[1][0], '键 3.0 仍第一').toBe('3.0')

    // 条目值跟着换位：键值 / id 不动，3.1 / 3.2 两格互换；条目仍按键升序
    await select(page, '3')
    const keyValues = await dict
      .locator('[data-dictionary-key="3.0"]')
      .evaluateAll((inputs) => inputs.map((input) => input.value))
    expect(keyValues, '条目仍按键升序（键值不动）').toEqual(['萨伦', '酒保'])

    expect(await save(page), '换序后的卡应当能保存').toBe(0)
    const cards = await readStorage(page, KEYS.cards)
    const saved = cards.find((item) => item.id === card.id)
    const entries = saved.state.find((item) => item.code === '3').initial[3]
    expect(
      entries.map((entry) => entry['3.0']),
      '保存后条目仍按键序',
    ).toEqual(['萨伦', '酒保'])
    expect(
      entries.map((entry) => [entry['3.1'], entry['3.2']]),
      '字段值跟着元素走：old 3.1 女 / 男 → 3.2，old 3.2 26 / 40 → 3.1',
    ).toEqual([
      [26, '女'],
      [40, '男'],
    ])
    expect(
      entries.map((entry) => entry.id),
      '隐藏 id 不动',
    ).toEqual(['id_1', 'id_2'])
    expect(
      saved.state.filter((item) => item.code === '3' || item.code.startsWith('3.')).map((item) => item.code),
      'state[] 顺序与 code 跟着屏幕走',
    ).toEqual(ROWS_UNDER_3_AFTER.map(([code]) => code))

    await page.reload()
    await expect
      .poll(() => treeRowsUnder(page, '3'), { message: '刷新后顺序仍保持' })
      .toEqual(ROWS_UNDER_3_AFTER)
    await expect(page.locator('[data-error]'), '拖拽不能把编辑器弄崩').toHaveCount(0)
    expect(pageErrors, '拖拽不能抛未捕获异常').toEqual([])
  })
})
