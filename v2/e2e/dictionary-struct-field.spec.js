/**
 * 字典模板字段「有孩子的标量」（结构体）· **编辑器渲染判据**（本票第 1 / 3 条）。
 *
 * 形状（`v2/tests/support/dict-struct-fixtures.js`）：字典 `5 主要角色`，模板字段
 * `5.1 性别`（没有孩子 = 控制组）与 `5.3 装备`（有孩子 `5.3.1 武器` / `5.3.2 衣服` / `5.3.3 配饰`）。
 * 条目里 `5.3` 那一格是 `{ '5.3.0': 自身值, '5.3.1': …, '5.3.2': …, '5.3.3': … }` —— 一个对象，
 * 不是能直接塞进输入框的字符串。
 *
 * 判据守的是什么：这一格必须按「自己那一行（值取 `5.3.0`）+ 三个孩子各一行」渲染。
 * 这条判据防的跑偏是：只按 `type` 分派控件，`text` 那一支把整格对象绑进 `<input :value>` ⇒
 * 控件值是 `[object Object]`、孩子一个控件都没有。
 *
 * 为什么落在 e2e 而不是单测：v2 的单测层是纯 node（`v2/vitest.config.mjs` 没有 jsdom，
 * 也没有 `@vue/test-utils`），组件渲染这一层本来就只有 Playwright；字典块的既有判据
 * （`stage5-dictionary.spec.js`）同样在这一层。
 *
 * 钩子约定（与数组 item 里同一形状保持同一套，实现照此）：
 *   · 自己那一行仍是 `[data-dictionary-field="5.3"]`（值取 `5.3.0`）；
 *   · 孩子行走**同一套「有孩子的标量」行构建器**：块 `[data-array-object="5.3"]`、
 *     行名 `[data-array-field-name="<孩子 code>"]`、控件 `[data-array-field="<孩子 code>"]`；
 *   · 没有孩子的模板字段（`5.1`）仍是**恰好一个** `[data-dictionary-field="5.1"]` 输入框。
 *
 * 三个渲染维度各是一条用例（红的时候一眼看得出坏在哪一维）：自己那一格的值、
 * 孩子行在不在、整块有没有 `[object Object]`。
 *
 * 判据只认 `data-*` 钩子与卡数据里的中文名，不抄编辑器自己的措辞。
 *
 * ⚠️ 本文件是 `.js`：`v2/e2e/**` 的 `.js` 与其余 spec 同一条路（不吃类型闸，也不假装吃）。
 */
import { expect, test } from '@playwright/test'
import { KEYS, MOCK_PRESET, boot, readStorage, route, saveDraft } from './support/app.js'
import {
  CHILDREN,
  DICT,
  PLAIN,
  STRUCT,
  dictStructCard,
  entriesOfCard,
} from '../tests/support/dict-struct-fixtures.js'

const CARD_ID = 'c-dict-struct'
const ROW = `[data-state-item="${DICT}"]`
const BLOCK = `[data-dictionary="${DICT}"]`

/** 第 index 条条目（1 起，DOM 顺序） */
const entryAt = (index) => `${BLOCK} [data-dictionary-entry][data-dictionary-index="${index}"]`
/** 某条条目里某个模板字段**自己的值**那一格 */
const ownField = (index, code) => `${entryAt(index)} [data-dictionary-field="${code}"]`
/** 某条条目里「有孩子的标量」那一块（孩子行的容器） */
const childBlock = (index, code) => `${entryAt(index)} [data-array-object="${code}"]`
/** 某条条目里某个孩子字段的控件 */
const childField = (index, code) => `${entryAt(index)} [data-array-field="${code}"]`

/** 孩子行的「code / 中文名」两件套（判据按 code 找控件、按名字认行） */
const CHILD_ROWS = [
  [CHILDREN[0], '武器'],
  [CHILDREN[1], '衣服'],
  [CHILDREN[2], '配饰'],
]

/** 两条条目各自的装备值（自己那一格 + 三个孩子），顺序同 `CHILD_ROWS` */
const STRUCT_BY_ENTRY = {
  1: { own: '甲胄齐全', children: ['铁剑', '皮甲', '铜护符'] },
  2: { own: '伙计打扮', children: ['木棍', '围裙', '抹布'] },
}

/** 打开卡编辑器并选中字典根 `5`（初始值块里就是 `[data-dictionary="5"]`） */
async function openEditor(page) {
  const card = dictStructCard()
  await boot(page, {
    storage: { [KEYS.cards]: [card], [KEYS.presets]: [MOCK_PRESET] },
    hash: route.edit(String(card.id)),
  })
  await expect(page.locator('[data-page="editor"]')).toBeVisible()
  await expect(page.locator('[data-state-tree]')).toBeVisible()
  await page.locator(ROW).click()
  await expect(page.locator(`${ROW}[data-selected="true"]`)).toHaveCount(1)
  await expect(page.locator(BLOCK)).toBeVisible()
  await expect(page.locator(`${BLOCK} [data-dictionary-entry]`)).toHaveCount(2)
}

/** 整块里所有控件的当前值（`[object Object]` 会以控件值的形式出现）—— `scope` 缺省 = 整页 */
async function controlValues(page, scope) {
  return (scope === undefined ? page : page.locator(scope))
    .locator('input, select, textarea')
    .evaluateAll((nodes) => nodes.map((node) => node.value))
}

/** 盘上那张卡里字典 `5` 的条目列表 */
async function storedEntries(page) {
  const cards = await readStorage(page, KEYS.cards)
  return entriesOfCard(cards.find((card) => card.id === CARD_ID))
}

/** 点保存并返回硬错误条数（0 = 成功；警告层由 `saveDraft` 点过） */
const save = (page) => saveDraft(page)

test.describe('字典模板字段「有孩子的文字」· 渲染', () => {
  test('装备自己那一格取 5.3.0（不是整格对象）', async ({ page }) => {
    await openEditor(page)

    // 两条条目的 5.3.0 各不相同 ⇒ 判据能分辨「读的是自己那一格」还是「把整格对象塞进去」
    await expect(page.locator(ownField(1, STRUCT)), '萨伦的装备自身值 = 5.3.0').toHaveValue(
      STRUCT_BY_ENTRY[1].own,
    )
    await expect(page.locator(ownField(2, STRUCT)), '酒保的装备自身值 = 5.3.0').toHaveValue(
      STRUCT_BY_ENTRY[2].own,
    )
  })

  test('三个孩子各一行：行名 武器 / 衣服 / 配饰，控件可编辑且值来自条目里对应的 code', async ({ page }) => {
    await openEditor(page)

    await expect(
      page.locator(childBlock(1, STRUCT)),
      '孩子行走同一套「有孩子的标量」行构建器（一个块）',
    ).toHaveCount(1)
    for (const [at, [code, label]] of CHILD_ROWS.entries()) {
      await expect(
        page.locator(`${entryAt(1)} [data-array-field-name="${code}"]`),
        `${code} 的行名必须是「${label}」`,
      ).toHaveText(label)
      const control = page.locator(childField(1, code))
      await expect(control, `${code} 必须落在可编辑的控件上`).toBeEditable()
      await expect(control, `${code} 的值来自条目`).toHaveValue(STRUCT_BY_ENTRY[1].children[at])
    }

    // 另一条条目也各有一份（两条条目共用同一份模板，但值各是各的）
    for (const [at, [code]] of CHILD_ROWS.entries()) {
      await expect(page.locator(childField(2, code)), `酒保的 ${code} 是它自己那一格`).toHaveValue(
        STRUCT_BY_ENTRY[2].children[at],
      )
    }
  })

  test('整页没有 [object Object]：所有控件的值与整块可见正文都查一遍', async ({ page }) => {
    await openEditor(page)

    const values = await controlValues(page)
    expect(
      values.filter((value) => typeof value === 'string' && value.includes('[object')),
      `控件值里不许有 [object Object]（实际：${JSON.stringify(values)}）`,
    ).toEqual([])
    expect(await page.locator(BLOCK).innerText(), '可见正文里不许有 [object Object]').not.toContain('[object')
  })

  test('改一个孩子只改那一格：另外两个孩子与 5.3.0 原样，另一条条目一个字不动（落盘逐字）', async ({
    page,
  }) => {
    await openEditor(page)

    await expect(page.locator(childField(1, CHILDREN[0])), '先确认孩子行在').toHaveCount(1)
    await page.locator(childField(1, CHILDREN[0])).fill('长弓')

    // 同一块里：只有 5.3.1 变了
    await expect(page.locator(childField(1, CHILDREN[0])), '改过的那一格').toHaveValue('长弓')
    await expect(page.locator(childField(1, CHILDREN[1])), '另一个孩子不受牵连').toHaveValue('皮甲')
    await expect(page.locator(childField(1, CHILDREN[2])), '第三个孩子不受牵连').toHaveValue('铜护符')
    await expect(page.locator(ownField(1, STRUCT)), '5.3.0 不许被孩子那一格覆盖').toHaveValue(
      STRUCT_BY_ENTRY[1].own,
    )

    // 另一条条目（酒保）一个字不动
    await expect(page.locator(ownField(2, STRUCT))).toHaveValue(STRUCT_BY_ENTRY[2].own)
    for (const [at, [code]] of CHILD_ROWS.entries()) {
      await expect(page.locator(childField(2, code)), `酒保的 ${code} 不受牵连`).toHaveValue(
        STRUCT_BY_ENTRY[2].children[at],
      )
    }

    // 落盘：5.3 那一格恰好是「5.3.0 + 三个孩子」，且只换了 5.3.1
    expect(await save(page), '合法的结构体值应当能保存').toBe(0)
    const stored = await storedEntries(page)
    expect(stored[0][STRUCT], '只换 5.3.1，其余三格原样').toEqual({
      '5.3.0': '甲胄齐全',
      '5.3.1': '长弓',
      '5.3.2': '皮甲',
      '5.3.3': '铜护符',
    })
    expect(stored[1][STRUCT], '另一条条目一个字不动').toEqual({
      '5.3.0': '伙计打扮',
      '5.3.1': '木棍',
      '5.3.2': '围裙',
      '5.3.3': '抹布',
    })
  })
})

test.describe('控制组：没有孩子的文字模板字段', () => {
  test('5.1 性别仍然恰好一个输入框（不是「一行 + 一组孩子」），照样可编辑', async ({ page }) => {
    await openEditor(page)

    const plain = page.locator(ownField(1, PLAIN))
    await expect(plain, '一个字段一个输入框').toHaveCount(1)
    await expect(plain, '值来自条目里的 5.1').toHaveValue('女')

    // 它没有孩子：孩子行那一块、孩子控件都不该出现
    await expect(page.locator(childBlock(1, PLAIN)), '没有孩子的字段不长孩子块').toHaveCount(0)
    await expect(page.locator(childField(1, PLAIN)), '没有孩子的字段不长孩子控件').toHaveCount(0)

    // 控件真的接在草稿上
    await plain.fill('未定')
    await expect(plain).toHaveValue('未定')
  })
})
