/**
 * 阶段 4 · **派生写权限的显示**（引用契约 §8.4：`写 2.4 ⇒ 自动获得直接引用它的 ref 自身值写权限`，
 * 且「派生写权限必须在编辑器里显示（例如『随 2.4 级联』）；源写关掉时，派生自动消失」）。
 *
 * 评审 F3 记的是「全仓 0 处实现、0 条判据」；这条判据先钉形状，**等 t80 把标记挂上就转绿**：
 *
 *   · ref 行（`[data-state-item="2.5"]`）的**写按钮本身**带 `[data-derived-write="<源数组 code>"]`，
 *     按钮文字仍是「写」；它的 `title` 点名源数组（`2.4`）且是「随 / 级联」这类中文说明；
 *   · 源数组**不可写**的 ref（`2.11` 的源是 `2.10`）没有这个标记；
 *   · 把 `2.4` 的写眼睛关掉 ⇒ 标记消失；再打开 ⇒ 标记回来。
 *
 * 判据只用 `data-*` 钩子与 `title`。t80 已落地（`StateTree.vue` 的 `[data-derived-write]` 标记）；
 * 第二条反过来钉「item 内的 ref 不派生」这一档（评审 F8 / P2）。
 */
import { expect, test } from '@playwright/test'
import { APP_PATH, KEYS, MOCK_PRESET, boot, readStorage, route } from './support/app.js'
import { refCard } from './support/ref-fixtures.js'
import { refCard as itemRefCard } from '../tests/support/ref-fixtures.js'

const row = (code) => `[data-state-item="${code}"]`
/** 派生写标记：与 `[data-eyes="write"]` 是同一颗按钮（标记挂在写按钮上） */
const badge = (code, source) => `${row(code)} [data-derived-write="${source}"]`

/** 开卡编辑器并选中判定节点（只有选中工作流节点才露出读 / 写眼睛） */
async function openNode(page) {
  const card = refCard()
  await boot(page, {
    storage: { [KEYS.cards]: [card], [KEYS.presets]: [MOCK_PRESET] },
    hash: route.edit(card.id),
  })
  await expect(page.locator('[data-page="editor"]')).toBeVisible()
  await expect(page.locator('[data-state-tree]')).toBeVisible()
  await page.locator('[data-node-id="check"]').click()
}

/** 打开内置样例卡，选中角色判定节点（它写 2 / 3，派生 4.6 / 4.7） */
async function openSampleNode(page) {
  await boot(page, { sample: true })
  const cards = await readStorage(page, KEYS.cards)
  await page.goto(`${APP_PATH}${route.edit(cards[0].id)}`)
  await expect(page.locator('[data-page="editor"]')).toBeVisible()
  await expect(page.locator('[data-state-tree]')).toBeVisible()
  await page.locator('[data-node-id="node-1"]').click()
}

test('源数组可写时，ref 行显示派生写标记（点名源数组），源写关掉就消失', async ({ page }) => {
  await openNode(page)

  // 正控：2.5 的源是 2.4，而当前节点的 writable 里有 2.4 ⇒ 派生标记必须在
  await expect(page.locator(`${row('2.4')} [data-eyes="write"]`), '前置：2.4 的写眼睛是开的').toHaveAttribute(
    'data-on',
    'true',
  )
  await expect(page.locator(badge('2.5', '2.4')), '派生写权限要在 ref 行里显示').toHaveCount(1)
  const marker = page.locator(badge('2.5', '2.4'))
  await expect(marker, '标记挂在 ref 行的写按钮上').toHaveAttribute('data-eyes', 'write')
  await expect(marker, '写按钮的提示要点名源数组').toHaveAttribute('title', /2\.4/)
  await expect(marker, '写按钮的提示要说清是派生的（随 / 级联）').toHaveAttribute('title', /随|级联/)

  // 负控：2.11 的源是 2.10，不在 writable 里 ⇒ 没有派生标记
  await expect(page.locator(`${row('2.11')} [data-derived-write]`), '源不可写就没有派生标记').toHaveCount(0)

  // 关掉源数组的写眼睛 ⇒ 派生自动消失
  await page.locator(`${row('2.4')} [data-eyes="write"]`).click()
  await expect(page.locator(`${row('2.4')} [data-eyes="write"]`)).toHaveAttribute('data-on', 'false')
  await expect(page.locator(badge('2.5', '2.4')), '源写关掉，派生标记也要消失').toHaveCount(0)

  // 再打开 ⇒ 回来
  await page.locator(`${row('2.4')} [data-eyes="write"]`).click()
  await expect(page.locator(`${row('2.4')} [data-eyes="write"]`)).toHaveAttribute('data-on', 'true')
  await expect(page.locator(badge('2.5', '2.4')), '源写打开，派生标记回来').toHaveCount(1)
})

/**
 * 新样例卡里没有 item 级 ref，但有两个**顶层派生**实例：角色判定节点写 `2` / `3`，
 * 直接引用它们的 `4.6 玩家当前状态` / `4.7 玩家当前心情` 因此获得自身值写权限。
 * 这一条量「源可写 ⇒ ref 行画派生标记」在真实资产上成立。
 */
test('顶层 ref（4.6）显示「随 2 级联」', async ({ page }) => {
  await openSampleNode(page)

  // 前置：派生源（2）写眼睛是开的 —— 否则「没有标记」测不出东西
  await expect(
    page.locator(`${row('2')} [data-eyes="write"]`),
    '前置：示例卡的 2 在角色判定节点的写权限里',
  ).toHaveAttribute('data-on', 'true')

  const derived = page.locator(badge('4.6', '2'))
  await expect(derived, '顶层 ref 也要画派生写标记').toHaveCount(1)
  await expect(derived, '标记挂在 ref 的写按钮上').toHaveAttribute('data-eyes', 'write')
  await expect(derived, '写按钮的提示要点名源数组 2').toHaveAttribute('title', /2/)
  await expect(derived, '写按钮的提示要说清是派生的（随 / 级联）').toHaveAttribute('title', /随|级联/)
})

/**
 * 深度的第二档：**item 级** ref 加了孩子之后不再画派生标记。
 * 口径：item 里的 ref 一旦有自己的关系子元素，它的「自身值」不再是那一格裸值（值变成
 * `{ "<code>.0", "<code>.1" }`），派生写只覆盖「自身值」这一个语义，显示层就不再声称「随源数组级联」。
 *
 * 新样例卡已不再有 item 级 ref，这一档改用引用夹具卡（`2.6` 的 item 里是 `2.6.1 来源` → `1.4`）。
 */
test('item 级 ref 加孩子前后：2.6.1 的派生标记消失', async ({ page }) => {
  const card = itemRefCard()
  await boot(page, {
    storage: { [KEYS.cards]: [card], [KEYS.presets]: [MOCK_PRESET] },
    hash: route.edit(card.id),
  })
  await expect(page.locator('[data-page="editor"]')).toBeVisible()
  await expect(page.locator('[data-state-tree]')).toBeVisible()
  await page.locator('[data-node-id="check"]').click()
  await expect(
    page.locator(`${row('1.4')} [data-eyes="write"]`),
    '前置：1.4 在判定节点的写权限里',
  ).toHaveAttribute('data-on', 'true')

  // ① 没有孩子时：item 级 ref 有派生标记
  const derived = page.locator(badge('2.6.1', '1.4'))
  await expect(derived, '没有孩子时 item 级 ref 画标记').toHaveCount(1)
  await expect(derived, '标记挂在 item 级 ref 的写按钮上').toHaveAttribute('data-eyes', 'write')
  await expect(derived, '写按钮的提示要说清是派生的（随 / 级联）').toHaveAttribute('title', /随|级联/)

  // ② 给 2.6.1 加一个孩子
  await page.locator(row('2.6')).click()
  await expect(page.locator(`${row('2.6.1')} [data-add-child]`), 'item 级 ref 能加子元素').toHaveCount(1)
  await page.locator(`${row('2.6.1')} [data-add-child]`).click()
  await expect(page.locator(row('2.6.1.1')), '孩子出现在 2.6.1 下').toBeVisible()

  // ③ 回 S1（选中工作流节点）才看得到派生标记；有了孩子 ⇒ 2.6.1 的标记消失
  await page.locator('[data-node-id="check"]').click()
  await expect(page.locator(badge('2.6.1', '1.4')), '有孩子之后不再画派生标记').toHaveCount(0)
  await expect(page.locator(`${row('2.6.1')} [data-derived-write]`), '一条都不许剩').toHaveCount(0)
})
