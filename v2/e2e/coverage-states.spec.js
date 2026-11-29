/**
 * 阶段 4 补充 · **权限三态（N / C / E）的写按钮矩阵**（`.team/leader/2026-11-29/阶段4补充-契约.md` §5）。
 *
 * 三态：N 自己与容器祖先都不在；C 自己不在但容器祖先在（ref 也可由 `refSource` 带出）；
 * E 自己的 code 显式在数组里。数组只存 E，C 现算、不落盘。
 *
 * 点击矩阵（owner 决定）：N→E；C→E（钉成显式，权限仍开、覆盖标记消失、祖先不动）；
 * E→C（祖先还在）或 N；ref 的 C 若只由 `refSource` 带出 ⇒ no-op + title 说明来源。
 *
 * 三态由 `data-perm-state="N|C|E"` 标出（契约 §8）：`data-on` / `data-tri` / `data-covered-by` /
 * `data-derived-write` 与 `title` 照旧保留。**不再有角标 / 链图标**（「`::after` 为空」这一条由
 * `perm-states.spec.js` 的计算样式判据钉）。
 */
import { expect, test } from '@playwright/test'
import { KEYS, MOCK_PRESET, boot, readStorage, route } from './support/app.js'
import { refCard } from './support/ref-fixtures.js'

const row = (code) => `[data-state-item="${code}"]`
const writeEye = (code) => `${row(code)} [data-eyes="write"]`

/** 只改 `check` 节点的 `writable`（其它节点与读侧保持 fixture 原样） */
function cardWithWritable(writable) {
  const card = refCard()
  return {
    ...card,
    chain: card.chain.map((node) => (node.id === 'check' ? { ...node, writable } : node)),
  }
}

/** 开卡编辑器并选中判定节点（只有选中工作流节点才露出读 / 写按钮） */
async function openEditor(page, writable) {
  const card = cardWithWritable(writable)
  await boot(page, {
    storage: { [KEYS.cards]: [card], [KEYS.presets]: [MOCK_PRESET] },
    hash: route.edit(card.id),
  })
  await expect(page.locator('[data-page="editor"]')).toBeVisible()
  await expect(page.locator('[data-state-tree]')).toBeVisible()
  await page.locator('[data-node-id="check"]').click()
}

/** 点保存并等结果出现；返回错误清单条数（0 = 成功） */
async function save(page) {
  await page.locator('[data-save-card]').click()
  await expect(page.locator('[data-save-errors], [data-save-ok]')).toBeVisible({ timeout: 5_000 })
  return page.locator('[data-save-error]').count()
}

/** 盘上这张卡 `check` 节点的 `writable` */
async function storedWritable(page) {
  const card = (await readStorage(page, KEYS.cards))[0]
  return card.chain.find((node) => node.id === 'check').writable
}

test('C：被容器带出的子行带 data-covered-by + title + data-perm-state=C（ref 派生同样是 C）', async ({
  page,
}) => {
  await openEditor(page, ['2.4'])

  const covered = page.locator(writeEye('2.4.1'))
  await expect(covered, 'C：权限仍是开的').toHaveAttribute('data-on', 'true')
  await expect(covered, '覆盖来源挂在写按钮上').toHaveAttribute('data-covered-by', '2.4')
  await expect(covered, 'C：被容器带出的子行').toHaveAttribute('data-perm-state', 'C')
  await expect(covered, 'title 点名覆盖它的容器').toHaveAttribute('title', /被 2\.4 覆盖/)
  await expect(covered, 'title 说清写容器时自动获得这一格').toHaveAttribute(
    'title',
    /写 2\.4 时自动获得这一格的权限/,
  )

  // 同一页上 ref 的派生写（2.5 的源是 2.4）也是 C：两种来源同为三态里的 C
  const derived = page.locator(writeEye('2.5'))
  await expect(derived, 'ref 派生写仍挂自己的钩子').toHaveAttribute('data-derived-write', '2.4')
  await expect(derived, '派生写不重复挂容器覆盖').not.toHaveAttribute('data-covered-by')
  await expect(derived, 'refSource 带出的写也是 C').toHaveAttribute('data-perm-state', 'C')
  await expect(derived, 'ref 的 C 由源数组带出').toHaveAttribute('title', /随 2\.4 级联/)
  await expect(page.locator(writeEye('2.4')), '容器自己是显式 E').toHaveAttribute('data-perm-state', 'E')
})

test('C→E：点被覆盖的子行 ⇒ 钉成显式（权限仍开、覆盖标记消失、祖先不动）', async ({ page }) => {
  await openEditor(page, ['2.4'])

  const covered = page.locator(writeEye('2.4.1'))
  await expect(covered, '前置：C').toHaveAttribute('data-perm-state', 'C')
  await covered.click()
  await expect(covered, '权限仍然开着').toHaveAttribute('data-on', 'true')
  await expect(covered, '显式之后覆盖标记消失').not.toHaveAttribute('data-covered-by')
  await expect(covered, 'C→E').toHaveAttribute('data-perm-state', 'E')
  await expect(covered, '显式之后 title 回到「写这个元素」').toHaveAttribute('title', '写这个元素')
  await expect(page.locator(writeEye('2.4')), '祖先容器没有被拆掉').toHaveAttribute('data-tri', 'all')
  await expect(page.locator(writeEye('2.4')), '祖先仍是显式 E').toHaveAttribute('data-perm-state', 'E')
  await expect(page.locator(writeEye('2.4.2')), '兄弟仍被容器覆盖').toHaveAttribute('data-covered-by', '2.4')
  await expect(page.locator(writeEye('2.4.2')), '兄弟仍是 C').toHaveAttribute('data-perm-state', 'C')

  expect(await save(page)).toBe(0)
  expect([...(await storedWritable(page))].sort()).toEqual(['2.4', '2.4.1'])
})

test('E→C：点显式子行 ⇒ 摘掉自己（仍有覆盖 ⇒ C，覆盖标记回来）', async ({ page }) => {
  await openEditor(page, ['2.4', '2.4.1'])

  const explicit = page.locator(writeEye('2.4.1'))
  await expect(explicit, '前置：显式 E 没有覆盖标记').not.toHaveAttribute('data-covered-by')
  await expect(explicit, '前置：显式 E').toHaveAttribute('data-perm-state', 'E')
  await explicit.click()
  await expect(explicit, '权限仍开（祖先还在）').toHaveAttribute('data-on', 'true')
  await expect(explicit, '覆盖标记回来').toHaveAttribute('data-covered-by', '2.4')
  await expect(explicit, 'E→C').toHaveAttribute('data-perm-state', 'C')
  await expect(explicit, 'title 回到覆盖说明').toHaveAttribute('title', /被 2\.4 覆盖/)
  await expect(page.locator(writeEye('2.4')), '祖先容器不动').toHaveAttribute('data-tri', 'all')
  await expect(page.locator(writeEye('2.4')), '祖先不动：仍是显式 E').toHaveAttribute('data-perm-state', 'E')

  expect(await save(page)).toBe(0)
  expect(await storedWritable(page)).toEqual(['2.4'])
})

test('E→N：点唯一显式子行 ⇒ 摘掉自己且没有覆盖', async ({ page }) => {
  await openEditor(page, ['2.4.1'])

  const explicit = page.locator(writeEye('2.4.1'))
  await expect(explicit).toHaveAttribute('data-on', 'true')
  await expect(explicit, '前置：E').toHaveAttribute('data-perm-state', 'E')
  await explicit.click()
  await expect(explicit, '没有覆盖 ⇒ 落回 N').toHaveAttribute('data-on', 'false')
  await expect(explicit).not.toHaveAttribute('data-covered-by')
  await expect(explicit, 'E→N').toHaveAttribute('data-perm-state', 'N')
  await expect(explicit).toHaveAttribute('title', '写这个元素')

  expect(await save(page)).toBe(0)
  expect(await storedWritable(page)).toEqual([])
})

test('N→E：点没有权限的子行 ⇒ 把它的 code 加进 writable', async ({ page }) => {
  await openEditor(page, [])

  const eye = page.locator(writeEye('2.4.1'))
  await expect(eye).toHaveAttribute('data-on', 'false')
  await expect(eye, '前置：N').toHaveAttribute('data-perm-state', 'N')
  await eye.click()
  await expect(eye, 'N→E').toHaveAttribute('data-on', 'true')
  await expect(eye, 'N→E 的三态').toHaveAttribute('data-perm-state', 'E')
  await expect(eye).not.toHaveAttribute('data-covered-by')

  expect(await save(page)).toBe(0)
  expect(await storedWritable(page)).toEqual(['2.4.1'])
})

test('关父容器 ⇒ 子行全部落回 N（不再被覆盖）', async ({ page }) => {
  await openEditor(page, ['2.4'])

  await expect(page.locator(writeEye('2.4.1'))).toHaveAttribute('data-on', 'true')
  await expect(page.locator(writeEye('2.4')), '前置：父容器显式 E').toHaveAttribute('data-perm-state', 'E')
  await expect(page.locator(writeEye('2.4.1')), '前置：子行 C').toHaveAttribute('data-perm-state', 'C')
  await page.locator(writeEye('2.4')).click()
  await expect(page.locator(writeEye('2.4')), '父容器关闭').toHaveAttribute('data-tri', 'none')
  await expect(page.locator(writeEye('2.4')), '父容器落回 N').toHaveAttribute('data-perm-state', 'N')
  for (const code of ['2.4.1', '2.4.2', '2.4.3']) {
    const eye = page.locator(writeEye(code))
    await expect(eye, `${code} 不再被覆盖`).toHaveAttribute('data-on', 'false')
    await expect(eye, `${code} 落回 N`).toHaveAttribute('data-perm-state', 'N')
    await expect(eye).not.toHaveAttribute('data-covered-by')
  }

  expect(await save(page)).toBe(0)
  expect(await storedWritable(page)).toEqual([])
})

test('ref C（只由 refSource 带出）：权限开着、点击是 no-op，title 说明派生来源', async ({ page }) => {
  await openEditor(page, ['2.4'])

  const refEye = page.locator(writeEye('2.5'))
  await expect(refEye, 'ref 的 C 由源数组派生').toHaveAttribute('data-derived-write', '2.4')
  await expect(refEye, 'C：权限是开的').toHaveAttribute('data-on', 'true')
  await expect(refEye, 'refSource 带出的写是 C').toHaveAttribute('data-perm-state', 'C')
  await expect(refEye, '不挂容器覆盖钩子').not.toHaveAttribute('data-covered-by')
  await expect(refEye, 'title 说明随源数组级联').toHaveAttribute('title', /随 2\.4 级联/)

  await refEye.click()
  await expect(refEye, 'no-op：权限不动').toHaveAttribute('data-on', 'true')
  await expect(refEye, 'no-op：三态仍是 C').toHaveAttribute('data-perm-state', 'C')
  await expect(refEye, 'no-op：派生钩子不动').toHaveAttribute('data-derived-write', '2.4')
  await expect(refEye, 'no-op：title 不动').toHaveAttribute('title', /随 2\.4 级联/)

  expect(await save(page)).toBe(0)
  expect(await storedWritable(page), '只靠 refSource 派生 ⇒ 不补冗余 code').toEqual(['2.4'])
})

test('ref C 同时被 refSource 与容器带出：点击仍是 no-op（writable 一个字节不动）', async ({ page }) => {
  // 2 是 object 祖先（覆盖 2.5），2.4 是 2.5 的 refSource：两种 C 同时成立
  await openEditor(page, ['2', '2.4'])

  const refEye = page.locator(writeEye('2.5'))
  await expect(refEye, '派生写仍挂自己的钩子').toHaveAttribute('data-derived-write', '2.4')
  await expect(refEye, '两种来源同时成立 ⇒ 权限开着').toHaveAttribute('data-on', 'true')
  await expect(refEye, '两种 C 归一为三态的 C').toHaveAttribute('data-perm-state', 'C')
  await expect(refEye, '派生优先，不重复挂覆盖钩子').not.toHaveAttribute('data-covered-by')
  await expect(refEye, 'title 说明派生来源').toHaveAttribute('title', /随 2\.4 级联/)
  await expect(page.locator(writeEye('2')), 'object 祖先显式 E').toHaveAttribute('data-perm-state', 'E')
  await expect(page.locator(writeEye('2.4')), 'refSource 显式 E').toHaveAttribute('data-perm-state', 'E')

  await refEye.click()
  await expect(refEye, 'no-op：权限不动').toHaveAttribute('data-on', 'true')
  await expect(refEye, 'no-op：三态仍是 C').toHaveAttribute('data-perm-state', 'C')
  await expect(refEye, 'no-op：派生钩子不动').toHaveAttribute('data-derived-write', '2.4')

  expect(await save(page)).toBe(0)
  expect([...(await storedWritable(page))].sort(), '不往数组里补 2.5').toEqual(['2', '2.4'])
})

test('E 保留：显式子项先 E，再开父容器 ⇒ 不 filter 子项；关父容器后子项仍是 E', async ({ page }) => {
  await openEditor(page, ['2.4.1'])

  const child = page.locator(writeEye('2.4.1'))
  await expect(child, '前置：子项显式 E').toHaveAttribute('data-on', 'true')
  await expect(child, '前置：子项三态 E').toHaveAttribute('data-perm-state', 'E')
  await expect(child).not.toHaveAttribute('data-covered-by')
  await expect(page.locator(writeEye('2.4')), '前置：父容器 N').toHaveAttribute('data-perm-state', 'N')

  await page.locator(writeEye('2.4')).click()
  await expect(page.locator(writeEye('2.4')), '父容器打开').toHaveAttribute('data-tri', 'all')
  await expect(page.locator(writeEye('2.4')), '父容器打开 ⇒ E').toHaveAttribute('data-perm-state', 'E')
  await expect(child, '父开不删子项显式 E').toHaveAttribute('data-on', 'true')
  await expect(child, '子项仍是 E').toHaveAttribute('data-perm-state', 'E')
  await expect(child, '子项仍是 E，无覆盖标记').not.toHaveAttribute('data-covered-by')
  expect(await save(page)).toBe(0)
  expect([...(await storedWritable(page))].sort(), '父开只加父 code，子项 E 保留').toEqual(['2.4', '2.4.1'])

  await page.locator(writeEye('2.4')).click()
  await expect(page.locator(writeEye('2.4')), '父容器关闭').toHaveAttribute('data-tri', 'none')
  await expect(page.locator(writeEye('2.4')), '父容器关闭 ⇒ N').toHaveAttribute('data-perm-state', 'N')
  await expect(child, '父关后子项仍是 E').toHaveAttribute('data-on', 'true')
  await expect(child, '父关后子项三态仍是 E').toHaveAttribute('data-perm-state', 'E')
  await expect(child).not.toHaveAttribute('data-covered-by')
  expect(await save(page)).toBe(0)
  expect(await storedWritable(page), '父关只删父 code').toEqual(['2.4.1'])
})

test('C→E 后关父容器：子项 E 不被改写', async ({ page }) => {
  await openEditor(page, ['2.4'])

  const child = page.locator(writeEye('2.4.1'))
  await expect(child, '前置：C 被 2.4 覆盖').toHaveAttribute('data-covered-by', '2.4')
  await expect(child, '前置：C').toHaveAttribute('data-perm-state', 'C')
  await expect(page.locator(writeEye('2.4')), '前置：父容器 E').toHaveAttribute('data-perm-state', 'E')
  await child.click()
  await expect(child, 'C→E').toHaveAttribute('data-on', 'true')
  await expect(child, 'C→E 的三态').toHaveAttribute('data-perm-state', 'E')
  await expect(child).not.toHaveAttribute('data-covered-by')

  await page.locator(writeEye('2.4')).click()
  await expect(page.locator(writeEye('2.4')), '父容器关闭').toHaveAttribute('data-tri', 'none')
  await expect(page.locator(writeEye('2.4')), '父容器落回 N').toHaveAttribute('data-perm-state', 'N')
  await expect(child, '父走后显式 E 仍保留').toHaveAttribute('data-on', 'true')
  await expect(child, '父走后三态仍是 E').toHaveAttribute('data-perm-state', 'E')
  await expect(child).not.toHaveAttribute('data-covered-by')

  expect(await save(page)).toBe(0)
  expect(await storedWritable(page)).toEqual(['2.4.1'])
})
