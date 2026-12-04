/**
 * 面板模式 · 状态树点击作用域（回归）。
 *
 * 从 `panels.spec.js` 拆出来：那一份触到 800 行闸，而这一组判据量的是**另一件事** ——
 * 面板模式下「行点击」与「勾选按钮」各自的作用域：
 *   · 点行的名字 / 编号格 ⇒ 选中该元素（中栏换成 StateForm、该行 `data-selected`），
 *     面板勾选不许动、面板 items 不许动；顺带把「回状态树」这条路打开（不用先点工作流节点）。
 *   · 点三态勾选按钮 ⇒ 只切那一格（与祖先 / 后代的 N/C/E 一起现算），中栏仍是面板表单、
 *     行选中与面板选中都原样 —— 「只切勾选」必须真的切了，不能拿「选中没变」当唯一读数。
 *
 * 三个约定照 `panels.spec.js`：找元素只用 `data-*`；编辑只改草稿 ⇒「保存后」判据先保存再读盘；
 * 不把面板行 / 元素名钉成某一种排版 —— 名字与类型从夹具现读。
 */
import { expect, test } from '@playwright/test'
import { boot, KEYS, MOCK_PRESET, readStorage, route, saveCard } from './support/app.js'
import { panelCard } from '../tests/support/panels-fixtures.js'

const panelRow = (id) => `[data-panel-id="${id}"]`
const include = (code) => `[data-panel-include="${code}"]`
const form = '[data-panel-form]'
const nameInput = `${form} [data-panel-name]`

/** 状态树的一行 / 选中态（与 `state-tree.spec.js` 同一套钩子） */
const stateRow = (code) => `[data-state-item="${code}"]`
const selectedRow = (code) => `${stateRow(code)}[data-selected="true"]`
const middleName = '[data-col="middle"] [data-field="name"]'
const middleType = '[data-col="middle"] [data-state-type]'

/** 开卡编辑器（卡编辑器：面板可编辑，预览读初始值树） */
async function openEditor(page, card = panelCard()) {
  await boot(page, {
    storage: { [KEYS.cards]: [card], [KEYS.presets]: [MOCK_PRESET] },
    hash: route.edit(card.id),
  })
  await expect(page.locator('[data-page="editor"]')).toBeVisible()
  await expect(page.locator('[data-workflow-strip]')).toBeVisible()
}

/** 勾选按钮现在是什么态（N / C / E） */
async function includeState(page, code) {
  return page.locator(include(code)).getAttribute('data-state')
}

/** 面板勾选的整表快照 `{ code: 'N'|'C'|'E' }`：只读 DOM，不改状态 */
async function includeMap(page) {
  return page
    .locator('[data-panel-include]')
    .evaluateAll((buttons) =>
      Object.fromEntries(
        buttons.map((button) => [
          button.getAttribute('data-panel-include'),
          button.getAttribute('data-state'),
        ]),
      ),
    )
}

/** 盘上这张卡的面板表 */
async function storedPanels(page) {
  const card = (await readStorage(page, KEYS.cards)).find((item) => item.id === 'c-panels')
  return card?.panels
}

/** 夹具里的元素（判据不抄名字 / 类型） */
function elementOfCard(card, code) {
  return card.state.find((item) => item.code === code)
}

test.describe('点击作用域：行 = 选中元素，勾选按钮 = 只切勾选（回归）', () => {
  test('面板模式：点行的名字格 ⇒ 选中该元素；勾选整表与面板 items 原样', async ({ page }) => {
    const card = panelCard()
    await openEditor(page, card)
    await page.locator(panelRow('panel-1')).click()
    await expect(page.locator(form), '前提：面板表单在').toBeVisible()
    const before = await includeMap(page)
    expect(before['2.1'], '前提：2.1 尚未勾选').toBe('N')
    expect(before['1.1'], '前提：面板原本勾着 1.1').toBe('E')

    // 点的是行里的名字格，不是 [data-panel-include] 按钮
    await page.locator(`${stateRow('2.1')} [data-state-name]`).click()

    const element = elementOfCard(card, '2.1')
    await expect(page.locator(selectedRow('2.1')), '点行名字 ⇒ 2.1 选中').toHaveCount(1)
    await expect(page.locator('[data-state-item][data-selected="true"]'), '只选中这一行').toHaveCount(1)
    await expect(page.locator(middleName), '中栏换成元素表单').toHaveValue(element.name)
    await expect(page.locator(middleType), '中栏是 StateForm 的类型下拉').toHaveValue(element.type)
    await expect(page.locator(form), '面板表单让位').toHaveCount(0)
    await expect(page.locator('[data-panel-include]'), '面板勾选模式整块退出').toHaveCount(0)

    // 回到面板模式读整张勾选表：与点击前逐格相同（不是只看被点的那一格）
    await page.locator(panelRow('panel-1')).click()
    await expect(page.locator(form)).toBeVisible()
    expect(await includeMap(page), '点行不改任何一格的勾选').toEqual(before)

    // 落盘：面板 items 也没被顺手改掉
    await saveCard(page)
    expect((await storedPanels(page)).left[0].items, '面板 items 原样').toEqual(['1.1', '1.2', '1.3'])
  })

  test('面板模式：点勾选按钮只切勾选 —— 面板表单、面板选中与行选中都原样，其它格不动', async ({ page }) => {
    const card = panelCard()
    await openEditor(page, card)
    await page.locator(panelRow('panel-1')).click()
    const before = await includeMap(page)
    const panelName = await page.locator(nameInput).inputValue()

    await page.locator(include('2.1')).click()
    expect(await includeState(page, '2.1'), 'N ⇒ E').toBe('E')
    expect(await includeMap(page), '只有 2.1 这一格变了').toEqual({ ...before, 2.1: 'E' })
    await expect(page.locator(form), '中栏还是面板表单').toBeVisible()
    await expect(page.locator(nameInput), '面板字段一个字没动').toHaveValue(panelName)
    await expect(page.locator(middleType), '中栏没有换成元素表单').toHaveCount(0)
    await expect(
      page.locator('[data-state-item][data-selected="true"]'),
      '行选中不变（没有选中的元素）',
    ).toHaveCount(0)
    await expect(page.locator('[data-panel-selected="true"]'), '面板选中不变').toHaveCount(1)

    await page.locator(include('2.1')).click()
    expect(await includeState(page, '2.1'), 'E ⇒ N').toBe('N')
    expect(await includeMap(page), '再点一次回到原表').toEqual(before)
    await expect(page.locator(form), '来回点勾选都不换中栏').toBeVisible()
  })

  test('面板模式：不用先点工作流节点，点行就能回到状态树（S2）', async ({ page }) => {
    const card = panelCard()
    await openEditor(page, card)
    await page.locator(panelRow('panel-1')).click()
    await expect(page.locator(form)).toBeVisible()
    await expect(
      page.locator('[data-node-id][data-selected="true"]'),
      '前提：没有工作流节点被选中',
    ).toHaveCount(0)

    // 点行的编号格（名字格之外的另一半「名字 / 编号」区域）
    await page.locator(`${stateRow('3.2')} [data-state-code]`).click()

    const element = elementOfCard(card, '3.2')
    await expect(page.locator(selectedRow('3.2')), '点行编号 ⇒ 选中该元素').toHaveCount(1)
    await expect(page.locator(form), '面板表单消失').toHaveCount(0)
    await expect(page.locator('[data-panel-include]'), '面板勾选模式整块退出').toHaveCount(0)
    await expect(page.locator(middleName), '中栏是元素表单').toHaveValue(element.name)
    await expect(page.locator(`[data-add-child="3.2"]`), 'S2 的加孩子按钮出现').toHaveCount(1)
    await expect(
      page.locator('[data-col="left"] [data-eyes]'),
      '节点仍未被选中 ⇒ 眼睛按 S0 不出现',
    ).toHaveCount(0)
    await expect(page.locator('[data-node-id][data-selected="true"]'), '全程没点工作流节点').toHaveCount(0)
  })
})
