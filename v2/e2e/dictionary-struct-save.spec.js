/**
 * 字典模板字段「有孩子的标量」（结构体）· **保存 / 刷新判据**（本票第 2 条）。
 *
 * 形状见 `v2/tests/support/dict-struct-fixtures.js`：字典根 `5 主要角色`，条目里的 `5.3 装备` 是
 * `{ '5.3.0': 自身值, '5.3.1': 武器, '5.3.2': 衣服, '5.3.3': 配饰 }`。
 *
 * 这一条量的是**玩家点得出来的那条路**：选中字典根 ⇒ 看见条目里嵌着的三行孩子 ⇒
 * 改武器 / 衣服 ⇒ 保存 ⇒ 刷新 ⇒ 值还在，而且整块没有 `[object Object]`。
 * 落盘只查 `5.3` 那一格：它必须是四个键的对象（自己那一格 + 三个孩子），不是字符串、不是数组。
 */
import { expect, test } from '@playwright/test'
import { KEYS, MOCK_PRESET, boot, readStorage, route, saveDraft } from './support/app.js'
import {
  CHILDREN,
  DICT,
  STRUCT,
  dictStructCard,
  entriesOfCard,
} from '../tests/support/dict-struct-fixtures.js'

const CARD_ID = 'c-dict-struct'
const ROW = `[data-state-item="${DICT}"]`
const BLOCK = `[data-dictionary="${DICT}"]`
const ENTRY = `[data-dictionary-entry][data-dictionary-index="1"]`

const entryAt = (index) => `${BLOCK} [data-dictionary-entry][data-dictionary-index="${index}"]`
const ownField = (index, code) => `${entryAt(index)} [data-dictionary-field="${code}"]`
const childField = (code, index = 1) => `${entryAt(index)} [data-array-field="${code}"]`

/** 打开编辑器并选中字典根 `5` */
async function openEditor(page) {
  const card = dictStructCard()
  await boot(page, {
    storage: { [KEYS.cards]: [card], [KEYS.presets]: [MOCK_PRESET] },
    hash: route.edit(String(card.id)),
  })
  await expect(page.locator('[data-page="editor"]')).toBeVisible()
  await page.locator(ROW).click()
  await expect(page.locator(`${ROW}[data-selected="true"]`)).toHaveCount(1)
  await expect(page.locator(BLOCK)).toBeVisible()
}

/** 三条孩子行 + 自己那一格此刻的控件值（刷新前后用同一把尺量） */
async function structValues(page) {
  return {
    own: await page.locator(ownField(1, STRUCT)).inputValue(),
    children: await Promise.all(CHILDREN.map((code) => page.locator(childField(code)).inputValue())),
  }
}

/** 整块里所有控件的值（`[object Object]` 会以控件值的形式出现） */
async function controlValues(page) {
  return page
    .locator(`${BLOCK} input, ${BLOCK} select, ${BLOCK} textarea`)
    .evaluateAll((nodes) => nodes.map((node) => node.value))
}

/** 盘上那张卡里字典 `5` 的条目列表 */
async function storedEntries(page) {
  const cards = await readStorage(page, KEYS.cards)
  return entriesOfCard(cards.find((card) => card.id === CARD_ID))
}

test.describe('字典里的结构体字段：改孩子 ⇒ 保存 ⇒ 刷新', () => {
  test('选中根 5：装备的三行孩子在；改武器 / 衣服；保存刷新后值还在，整块没有 [object Object]', async ({
    page,
  }) => {
    const pageErrors = []
    page.on('pageerror', (error) => pageErrors.push(String(error)))
    await openEditor(page)
    await expect(page.locator(`${BLOCK} ${ENTRY}`), '第一条条目在').toHaveCount(1)

    // 1. 嵌套行可见：孩子行那一块在、有名字、有值；自己那一格取 5.3.0
    await expect(
      page.locator(`${entryAt(1)} [data-array-object="${STRUCT}"]`),
      '装备的孩子行那一块要在',
    ).toHaveCount(1)
    await expect(page.locator(`${entryAt(1)} [data-array-field-name="${CHILDREN[0]}"]`)).toHaveText('武器')
    await expect(page.locator(`${entryAt(1)} [data-array-field-name="${CHILDREN[1]}"]`)).toHaveText('衣服')
    await expect(page.locator(`${entryAt(1)} [data-array-field-name="${CHILDREN[2]}"]`)).toHaveText('配饰')
    expect(await structValues(page), '改之前：5.3.0 + 三个孩子').toEqual({
      own: '甲胄齐全',
      children: ['铁剑', '皮甲', '铜护符'],
    })

    // 2. 改武器 / 衣服（两条不同的孩子行）
    await page.locator(childField(CHILDREN[0])).fill('长弓')
    await page.locator(childField(CHILDREN[1])).fill('锁子甲')
    expect(await structValues(page), '改完：只动这两格').toEqual({
      own: '甲胄齐全',
      children: ['长弓', '锁子甲', '铜护符'],
    })

    // 3. 保存：硬错误 0 条
    expect(await saveDraft(page), '合法的结构体值应当能保存').toBe(0)

    // 4. 落盘：5.3 那一格是「自身值 + 三个孩子」的对象，只有两格变了
    const stored = await storedEntries(page)
    expect(stored[0][STRUCT], '盘上 5.3 = 5.3.0 + 三个孩子').toEqual({
      '5.3.0': '甲胄齐全',
      '5.3.1': '长弓',
      '5.3.2': '锁子甲',
      '5.3.3': '铜护符',
    })
    expect(typeof stored[0][STRUCT], '不是字符串').toBe('object')
    expect(Array.isArray(stored[0][STRUCT]), '不是条目列表').toBe(false)
    expect(stored[1][STRUCT], '另一条条目一个字不动').toEqual({
      '5.3.0': '伙计打扮',
      '5.3.1': '木棍',
      '5.3.2': '围裙',
      '5.3.3': '抹布',
    })

    // 5. 刷新：重开编辑器，值还在（不是只活在草稿里）
    await page.reload()
    await page.locator(ROW).click()
    await expect(page.locator(BLOCK)).toBeVisible()
    expect(await structValues(page), '刷新后：两处改动都在，其余原样').toEqual({
      own: '甲胄齐全',
      children: ['长弓', '锁子甲', '铜护符'],
    })

    // 6. 刷新之后整块仍然没有 [object Object]（控件值与可见正文各查一遍）
    const values = await controlValues(page)
    expect(
      values.filter((value) => typeof value === 'string' && value.includes('[object')),
      `控件值里不许有 [object Object]（实际：${JSON.stringify(values)}）`,
    ).toEqual([])
    expect(await page.locator(BLOCK).innerText()).not.toContain('[object')
    expect(pageErrors, '这一路不许抛未捕获异常').toEqual([])
  })
})
