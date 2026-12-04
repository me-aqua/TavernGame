/**
 * 选中一行的**整棵可见子树**高亮（浅暖底 + 左侧 2px 强调竖线）—— 回归判据。
 *
 * 判据钉的接口：
 *   · 选中行**自己**不带 `data-subtree`、也没有 `.subtree-rail`，仍走 `.selected` 的深底；
 *   · 它的**每一条可见后代**（含字典键行 `<D>.0`）带 `data-subtree="true"`，行内**恰好一条**
 *     `.subtree-rail`：贴着行的左边、2px 宽、底色 = 强调色（不透明），竖线不压扁行高；
 *   · 兄弟、以及不在选中行下面的更深行都不亮（全树亮的正好是这一串后代）；
 *   · 换选中 ⇒ 旧子树当场灭、新子树当场亮；选叶子 ⇒ 全树一条竖线都没有；
 *   · 竖线是行里的**真实元素**，不是伪元素 ⇒ 选中期间拖拽落点插入线（`::before` / `::after`）照画，
 *     高亮行自己当落点也不打架。
 *
 * 夹具：前两条用**示例卡**（`1.1 区域` 带可见后代；兄弟 `1.2` 是叶子；`1.4.1` / `2.7` 不在它下面）。
 * 拖拽那条用拖拽夹具卡（`1.1` 的子树 + 同父的 `1.2` / `1.3`），因为示例卡上没有一对「跨子树且合法」的落点。
 *
 * 题目里「换成 `1.2` 后它的后代亮」这一半在示例卡上**没有可亮的后代**（`1.2` 是叶子）——
 * 所以那一步量的是「旧子树必须灭 + 叶子不许凭空点出后代」，「新子树亮」换到带可见后代的兄弟 `1.4` 上量。
 */
import { expect, test } from '@playwright/test'
import { APP_PATH, boot, KEYS, MOCK_PRESET, readStorage, route } from './support/app.js'
import { dragCard } from './support/drag-card.js'
import { endDrag, hoverDrag, startDrag } from './support/drag-gestures.js'

/** 状态树的一行 */
const row = (code) => `[data-state-item="${code}"]`

/** 开示例卡（首次打开会种入「晨风镇」） */
async function openSample(page) {
  await boot(page, { sample: true })
  const cards = await readStorage(page, KEYS.cards)
  await page.goto(`${APP_PATH}${route.edit(cards[0].id)}`)
  await expect(page.locator('[data-page="editor"]')).toBeVisible()
  await expect(page.locator('[data-state-tree]')).toBeVisible()
}

/** 开拖拽夹具卡（`1.1` 有后代；`1.2` / `1.3` 是同父的叶子，可以互拖） */
async function openDragEditor(page) {
  const card = dragCard()
  await boot(page, {
    storage: { [KEYS.cards]: [card], [KEYS.presets]: [MOCK_PRESET] },
    hash: route.edit(card.id),
  })
  await expect(page.locator('[data-page="editor"]')).toBeVisible()
  await expect(page.locator('[data-state-tree]')).toBeVisible()
}

/** 选中一行，并等它真的带上 `.selected` */
async function selectRow(page, code) {
  await page.locator(row(code)).click()
  await expect(page.locator(`${row(code)}.selected`)).toHaveCount(1)
}

/**
 * 全树读数（一次 evaluate 读齐）：每行的 code / `data-subtree` / 选中类 / 底色 / 行高，
 * 以及行内竖线的数量、宽高、贴左边的偏移、底色。
 *
 * `accent`：选中行 `border-top-color` 的计算值 —— `.state-row.selected` 的边框就是 `var(--accent)`，
 * 拿它当「强调色」的参照，避免在判据里抄一份主题色号。
 */
async function readRows(page) {
  return page.evaluate(`(() => {
    const selected = document.querySelector('.state-row.selected')
    const accent = selected === null ? null : getComputedStyle(selected).borderTopColor
    const rows = [...document.querySelectorAll('[data-state-item]')].map((row) => {
      const rail = row.querySelector('.subtree-rail')
      const railStyle = rail === null ? null : getComputedStyle(rail)
      const railRect = rail === null ? null : rail.getBoundingClientRect()
      const rowRect = row.getBoundingClientRect()
      return {
        code: row.getAttribute('data-state-item'),
        subtree: row.getAttribute('data-subtree'),
        selected: row.classList.contains('selected'),
        background: getComputedStyle(row).backgroundColor,
        rowHeight: rowRect.height,
        rail: rail === null ? null : {
          count: row.querySelectorAll('.subtree-rail').length,
          width: railStyle.width,
          height: railRect.height,
          offset: railRect.left - rowRect.left,
          background: railStyle.backgroundColor,
          transparent: railStyle.backgroundColor === 'transparent' || railStyle.backgroundColor === 'rgba(0, 0, 0, 0)',
        },
      }
    })
    return { accent, rows }
  })()`)
}

/** 这一行必须被点亮：`data-subtree="true"` + 一条 2px 强调色竖线，贴着行左边、覆盖整行 */
function expectHighlighted(item, accent) {
  expect(item, `行 ${item?.code} 必须存在`).not.toBeUndefined()
  expect(item.subtree, `${item.code} 必须带 data-subtree="true"`).toBe('true')
  expect(item.rail, `${item.code} 必须有一条子树竖线`).not.toBeNull()
  expect(item.rail.count, `${item.code} 只许有一条子树竖线`).toBe(1)
  expect(item.rail.width, `${item.code} 的竖线必须 2px 宽`).toBe('2px')
  expect(item.rail.transparent, `${item.code} 的竖线底色不能透明`).toBe(false)
  expect(item.rail.background, `${item.code} 的竖线必须是强调色（与选中行的 accent 边框同色）`).toBe(accent)
  expect(item.rail.offset, `${item.code} 的竖线要贴行的左边`).toBeGreaterThanOrEqual(0)
  expect(item.rail.offset, `${item.code} 的竖线要贴行的左边`).toBeLessThanOrEqual(2)
  expect(item.rail.height, `${item.code} 的竖线要覆盖整行`).toBeGreaterThanOrEqual(item.rowHeight - 1)
}

/** 这一行不许亮：`data-subtree` 缺席、也没有竖线 */
function expectPlain(item) {
  expect(item, `行 ${item?.code} 必须存在`).not.toBeUndefined()
  expect(item.subtree, `${item.code} 不许被点亮（data-subtree 应当缺席）`).toBeNull()
  expect(item.rail, `${item.code} 不许有子树竖线`).toBeNull()
}

/** 读一行的落点插入线：属性 + 两个伪元素的计算样式（插入线画在 `::before` / `::after` 上） */
async function caretLineOf(page, selector) {
  return page.evaluate(`(() => {
    const row = document.querySelector(${JSON.stringify(selector)})
    if (row === null) return null
    const read = (pseudo) => {
      const style = getComputedStyle(row, pseudo)
      return {
        content: style.content,
        height: style.height,
        background: style.backgroundColor,
      }
    }
    return { caret: row.getAttribute('data-drop-caret'), before: read('::before'), after: read('::after') }
  })()`)
}

test('选中 1.1：整棵可见后代点亮（浅底 + 2px 强调竖线），选中行 / 兄弟 / 别处都不亮', async ({ page }) => {
  await openSample(page)

  // 起点：没选中 ⇒ 一条竖线、一个 data-subtree 都没有（后面「有了」才是真的）
  const idle = await readRows(page)
  expect(
    idle.rows.filter((item) => item.subtree !== null),
    '没选中时不许有子树高亮',
  ).toEqual([])
  expect(
    idle.rows.filter((item) => item.rail !== null),
    '没选中时不许有子树竖线',
  ).toEqual([])

  await selectRow(page, '1.1')
  const { accent, rows } = await readRows(page)
  expect(accent, '选中行必须带 accent 边框（竖线要用同一个强调色）').not.toBeNull()
  const byCode = new Map(rows.map((item) => [item.code, item]))

  const descendants = rows.filter((item) => item.code.startsWith('1.1.')).map((item) => item.code)
  expect(descendants, '示例卡 1.1 的可见后代（含字典键行）.0').toEqual([
    '1.1.0',
    '1.1.1',
    '1.1.2',
    '1.1.2.0',
    '1.1.2.1',
    '1.1.2.2',
    '1.1.2.2.0',
    '1.1.2.2.1',
  ])

  // 选中行自己：仍走 .selected，不许带 data-subtree、也不许有竖线
  expect(byCode.get('1.1').selected, '选中行要保持 .selected').toBe(true)
  expectPlain(byCode.get('1.1'))
  await expect(page.locator(`${row('1.1')}.selected`)).toHaveCount(1)
  await expect(page.locator(`${row('1.1')} .subtree-rail`)).toHaveCount(0)

  // 每一条可见后代：data-subtree + 2px 强调色竖线 + 浅底（与没高亮的兄弟不同）
  const plainRow = byCode.get('4.1')
  for (const code of descendants) {
    const item = byCode.get(code)
    expectHighlighted(item, accent)
    expect(item.background, `${code} 要有浅底（与没高亮的兄弟不同）`).not.toBe(plainRow.background)
  }
  // 选中行的深底不许被浅底顶掉：它与被点亮的后代不是同一个底色
  expect(byCode.get('1.1').background, '选中行仍是选中深底，不是子树浅底').not.toBe(
    byCode.get(descendants[0]).background,
  )

  // 兄弟与不在 1.1 下面的更深行都不亮
  for (const code of ['4.1', '4.4.1', '4.5']) expectPlain(byCode.get(code))
  // 全树：亮的正好是这一串后代，别处一条都不许有
  expect(rows.filter((item) => item.subtree === 'true').map((item) => item.code)).toEqual(descendants)
  expect(rows.filter((item) => item.rail !== null).map((item) => item.code)).toEqual(descendants)
})

test('换选中：旧子树当场灭、新子树当场亮；选叶子一条竖线都没有', async ({ page }) => {
  await openSample(page)
  await selectRow(page, '1.1')
  const first = await readRows(page)
  const firstTinted = first.rows.filter((item) => item.subtree === 'true').map((item) => item.code)
  expect(firstTinted.length, '先要有东西可灭').toBeGreaterThan(0)

  // 4.1（性别）是叶子：它的子树是空的（示例卡上没有 4.1.*）⇒ 整页一条竖线都不许剩
  await selectRow(page, '4.1')
  const second = await readRows(page)
  for (const code of firstTinted) expectPlain(second.rows.find((item) => item.code === code))
  expect(
    second.rows.filter((item) => item.subtree === 'true'),
    '选叶子后不许再有任何高亮',
  ).toEqual([])
  expect(
    second.rows.filter((item) => item.rail !== null),
    '选叶子后不许再有任何竖线',
  ).toEqual([])
  expect(second.rows.find((item) => item.code === '4.1').selected, '新选中行带 .selected').toBe(true)
  expect(second.rows.find((item) => item.code === '1.1').selected, '旧选中行要退回普通态').toBe(false)

  // 「新子树亮」那一半在根 4 上量：它的七个孩子亮、1.1 的后代仍灭
  await selectRow(page, '4')
  const third = await readRows(page)
  expect(third.accent, '换选中后仍要读得到强调色').not.toBeNull()
  for (const code of ['4.1', '4.2', '4.3', '4.4', '4.5', '4.6', '4.7']) {
    expectHighlighted(
      third.rows.find((item) => item.code === code),
      third.accent,
    )
  }
  for (const code of firstTinted) expectPlain(third.rows.find((item) => item.code === code))

  // 选叶子 4.2（体力）：一条竖线都没有
  await selectRow(page, '4.2')
  const fourth = await readRows(page)
  expect(
    fourth.rows.filter((item) => item.subtree === 'true'),
    '选叶子后全树不许有高亮',
  ).toEqual([])
  expect(
    fourth.rows.filter((item) => item.rail !== null),
    '选叶子后全树不许有竖线',
  ).toEqual([])
  expect(fourth.rows.find((item) => item.code === '4.2').selected).toBe(true)
})

test('选中 1.1 后拖别的行：落点插入线照画；高亮行上的插入线也不被竖线顶掉', async ({ page }) => {
  await openDragEditor(page)
  await selectRow(page, '1.1')
  const before = await readRows(page)
  expect(
    before.rows.filter((item) => item.subtree === 'true').map((item) => item.code),
    '拖之前 1.1 的子树已经亮着',
  ).toEqual(['1.1.1', '1.1.1.1', '1.1.2', '1.1.3'])

  // 与选中行无关的一拖：1.3 落到同父的兄弟 1.2 下半 —— 插入线必须照常出现
  await startDrag(page, row('1.3'))
  await hoverDrag(page, row('1.2'), 'after')
  await expect(page.locator('[data-drop-caret="after"]'), '落点光标应该是 after').toHaveCount(1)
  const unrelated = await caretLineOf(page, row('1.2'))
  expect(unrelated, '目标行必须存在').not.toBeNull()
  expect(unrelated.caret).toBe('after')
  expect(unrelated.after.content, '插入线必须画出来（伪元素 content 不能是 none）').not.toBe('none')
  expect(parseFloat(unrelated.after.height), '插入线必须是 2px 高').toBe(2)
  expect(unrelated.after.background, '插入线必须有底色（不能透明）').not.toMatch(
    /rgba\(0, 0, 0, 0\)|transparent/,
  )
  await endDrag(page)
  await expect(page.locator('[data-drop-caret]'), '收尾要收线').toHaveCount(0)

  // 高亮行自己当落点：1.1.3 → 1.1.1 上半（两条都在 1.1 的子树里，都带着竖线）
  await startDrag(page, row('1.1.3'))
  await hoverDrag(page, row('1.1.1'), 'before')
  await expect(page.locator(row('1.1.1')), '高亮行要能接落点').toHaveAttribute('data-drop-caret', 'before')
  await expect(page.locator(`${row('1.1.1')} .subtree-rail`), '竖线不能被插入线顶掉').toHaveCount(1)
  const highlighted = await caretLineOf(page, row('1.1.1'))
  expect(highlighted, '高亮行必须存在').not.toBeNull()
  expect(
    highlighted.before.content,
    '高亮行的 ::before 必须仍是插入线（竖线是真实元素，不占伪元素）',
  ).not.toBe('none')
  expect(parseFloat(highlighted.before.height), '插入线必须是 2px 高').toBe(2)
  expect(highlighted.before.background, '插入线必须有底色（不能透明）').not.toMatch(
    /rgba\(0, 0, 0, 0\)|transparent/,
  )
  await endDrag(page)
  await expect(page.locator('[data-drop-caret]'), '收尾要收线').toHaveCount(0)
})
