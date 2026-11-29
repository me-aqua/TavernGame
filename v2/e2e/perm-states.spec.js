/**
 * 权限三态（N / C / E）的**视觉**（阶段4补充契约 §8；组长 2026-11-29 13:4x 更正：去掉角标 / 链图标）。
 *
 * 三态语义（契约 §5）不变：`N` 自己与容器祖先都不在；`C` 自己不在但容器祖先（或 ref 的 `refSource`）
 * 在；`E` 自己的 code 显式在数组里。存储只写 `E`，`C` 现算、不落盘。
 *
 * 这一份只钉**看得见的那一半**：
 *   · 每颗读 / 写按钮都带 `data-perm-state="N|C|E"`（`data-on` / `data-tri` / `data-covered-by` /
 *     `data-derived-write` 保留给旧判据）；
 *   · `N` 浅底（`--panel-2`）+ 深字（`--ink`）· `C` **中档填充**（`--active-bg` 50% + `--panel-2` 50%，
 *     比 N 深、比 E 浅）+ 浅字 · `E` 整块深底（`--active-bg`）+ 浅字；三档都**没有 inset 内边框**（fill-only）；
 *   · **没有角标 / 链图标**（`::after` 的计算内容为空）；
 *   · 三态下文字仍是「读」「写」，宽度 / 高度逐字不变（同一列 N / C / E 相等）。
 *
 * 种子：`refCard()` 的 `check` 节点读出 `['2.1','2.4','2.5','2.6']`、写 `['2.1','2.4']` ⇒
 * 读 / 写两侧同时有 E（2.4）、C（2.4.1 被容器 2.4 带出）、N（1.1），写侧另有 C（2.5 由 refSource 带出）。
 */
import { expect, test } from '@playwright/test'
import { KEYS, MOCK_PRESET, boot, route } from './support/app.js'
import { refCard } from './support/ref-fixtures.js'

const CARD_ID = 'c-ref'
/**
 * C（被带出）那一档的填充口径：`--active-bg` 50% + `--panel-2` 50%。
 * 只有这一个数要改 —— 探针与断言都从它取；老板再调比例时改这里，别在别处抄第二份。
 */
const C_MIX_PERCENT = 50
const row = (code) => `[data-state-item="${code}"]`
const eye = (field, code) => `${row(code)} [data-eyes="${field}"]`

/**
 * 一个计算颜色的三个 0–255 通道。浏览器可能给 `rgb(...)`，也可能给 `color(srgb 0.1 0.2 0.3)`
 * （`color-mix()` 的计算值就是后者）—— 两种都要认，不然亮度会把 0–1 的数当 0–255 算。
 */
function channelsOf(color) {
  const srgb = color.match(/^color\(srgb\s+([\d.]+)\s+([\d.]+)\s+([\d.]+)/)
  if (srgb) return [Number(srgb[1]) * 255, Number(srgb[2]) * 255, Number(srgb[3]) * 255]
  return color
    .match(/\d+(?:\.\d+)?/g)
    .slice(0, 3)
    .map(Number)
}

/** WCAG 相对亮度（只看前三个通道）—— 与 `active-styles.spec.js` 同一把尺，另认 color(srgb …) */
function luminance(color) {
  const [r, g, b] = channelsOf(color)
  const channel = (value) => {
    const c = value / 255
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  }
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b)
}

/** 两个计算颜色是不是同一个（通道按 0–255 四舍五入后逐通道差 ≤ 1：容得下序列化的小数） */
function sameColor(a, b) {
  const [x, y] = [channelsOf(a), channelsOf(b)]
  return x.every((value, index) => Math.abs(Math.round(value) - Math.round(y[index])) <= 1)
}

/** 读一颗按钮的计算样式 + 根上几对 token 的解析值 + 尺寸 / 文字 / `::after` */
async function readStyle(page, selector) {
  return page.evaluate(`(() => {
    const element = document.querySelector(${JSON.stringify(selector)})
    if (!element) return { missing: ${JSON.stringify(selector)} }
    const resolve = (name) => {
      const probe = document.createElement('span')
      probe.style.color = getComputedStyle(document.documentElement).getPropertyValue(name).trim()
      document.body.appendChild(probe)
      const value = getComputedStyle(probe).color
      probe.remove()
      return value
    }
    const style = getComputedStyle(element)
    const box = element.getBoundingClientRect()
    // C 的填充口径：--active-bg ${C_MIX_PERCENT}% + --panel-2 —— 用同一台浏览器算出来再比
    const mix = document.createElement('span')
    mix.style.backgroundColor = 'color-mix(in srgb, var(--active-bg) ${C_MIX_PERCENT}%, var(--panel-2))'
    document.body.appendChild(mix)
    const expectedMix = getComputedStyle(mix).backgroundColor
    mix.remove()
    return {
      background: style.backgroundColor,
      color: style.color,
      shadow: style.boxShadow,
      width: Math.round(box.width * 10) / 10,
      height: Math.round(box.height * 10) / 10,
      text: element.textContent.trim(),
      pseudo: getComputedStyle(element, '::after').content,
      panel2: resolve('--panel-2'),
      activeBg: resolve('--active-bg'),
      activeInk: resolve('--active-ink'),
      ink: resolve('--ink'),
      expectedMix,
    }
  })()`)
}

/** 开编辑器并选中判定节点（只有选中工作流节点才露出读 / 写按钮） */
async function openEditor(page) {
  await boot(page, {
    storage: { [KEYS.cards]: [refCard()], [KEYS.presets]: [MOCK_PRESET] },
    hash: route.edit(CARD_ID),
  })
  await expect(page.locator('[data-page="editor"]')).toBeVisible()
  await page.locator('[data-node-id="check"]').click()
}

test('data-perm-state：读 / 写各自独立，N / C / E 都标对（refSource 带出的写也算 C）', async ({ page }) => {
  await openEditor(page)

  // 读：2.4 显式 E、2.4.1 被容器 2.4 带出 C、1.1 什么都没有 N
  await expect(page.locator(eye('read', '2.4'))).toHaveAttribute('data-perm-state', 'E')
  await expect(page.locator(eye('read', '2.4.1'))).toHaveAttribute('data-perm-state', 'C')
  await expect(page.locator(eye('read', '1.1'))).toHaveAttribute('data-perm-state', 'N')
  await expect(page.locator(eye('read', '2.4.1'))).toHaveAttribute('data-covered-by', '2.4')

  // 写：同一组 N / C / E，另有一颗由 refSource 带出的 C（2.5 ← 2.4）
  await expect(page.locator(eye('write', '2.4'))).toHaveAttribute('data-perm-state', 'E')
  await expect(page.locator(eye('write', '2.4.1'))).toHaveAttribute('data-perm-state', 'C')
  await expect(page.locator(eye('write', '1.1'))).toHaveAttribute('data-perm-state', 'N')
  await expect(page.locator(eye('write', '2.4.1'))).toHaveAttribute('data-covered-by', '2.4')
  await expect(page.locator(eye('write', '2.5'))).toHaveAttribute('data-perm-state', 'C')
  await expect(page.locator(eye('write', '2.5'))).toHaveAttribute('data-derived-write', '2.4')
  await expect(page.locator(eye('write', '2.5')), '派生 C 不重复挂容器覆盖').not.toHaveAttribute(
    'data-covered-by',
  )

  // 每颗读 / 写按钮都要有三态之一：漏标 = 旧判据（data-on / data-tri）之外又少一把尺
  const missing = await page.evaluate(`(() => {
    const bad = []
    for (const element of document.querySelectorAll('[data-state-item] [data-eyes]')) {
      const state = element.getAttribute('data-perm-state')
      if (state !== 'N' && state !== 'C' && state !== 'E') {
        const item = element.closest('[data-state-item]').getAttribute('data-state-item')
        bad.push(item + ':' + element.getAttribute('data-eyes') + '=' + state)
      }
    }
    return bad
  })()`)
  expect(missing, '读 / 写按钮漏了 data-perm-state').toEqual([])
})

test('三态视觉：N 浅底深字 · C 中档填充浅字 · E 深底浅字；亮度 N > C > E、三档都没有 inset 阴影', async ({
  page,
}) => {
  await openEditor(page)

  const none = await readStyle(page, eye('read', '1.1'))
  const covered = await readStyle(page, eye('read', '2.4.1'))
  const explicit = await readStyle(page, eye('read', '2.4'))
  for (const style of [none, covered, explicit]) {
    expect(style.missing, '读按钮不存在').toBeUndefined()
  }

  // 三档底色：N = --panel-2 浅底，E = --active-bg 深底，C 是**介于两者之间的中档填充**
  expect(none.background, 'N 不是浅底').toBe(none.panel2)
  expect(explicit.background, 'E 不是深底填充').toBe(explicit.activeBg)
  expect(covered.background, 'C 与 N 的底色一样（没有中档填充）').not.toBe(none.background)
  expect(covered.background, 'C 与 E 的底色一样（没有中档填充）').not.toBe(explicit.background)
  expect(
    sameColor(covered.background, covered.expectedMix),
    `C 的填充不是 --active-bg ${C_MIX_PERCENT}% + --panel-2 的混合：${covered.background} vs ${covered.expectedMix}`,
  ).toBe(true)
  const light = luminance(none.background)
  const mid = luminance(covered.background)
  const deep = luminance(explicit.background)
  expect(light, 'N 的底色不比 C 亮').toBeGreaterThan(mid)
  expect(mid, 'C 的底色不比 E 亮（不是中档）').toBeGreaterThan(deep)

  // 文字：N 深字（--ink），C / E 浅字
  expect(none.color, 'N 的字不是 --ink').toBe(none.ink)
  expect(luminance(none.color), 'N 不是浅底深字').toBeLessThan(light)
  expect(luminance(covered.color), 'C 的字不是浅色').toBeGreaterThan(mid)
  expect(explicit.color, 'E 的字不是浅字').toBe(explicit.activeInk)
  expect(luminance(explicit.color), 'E 不是深底浅字').toBeGreaterThan(deep)

  // fill-only：三档都不许再有 inset 内边框（旧口径是 inset ring）
  for (const style of [none, covered, explicit]) {
    expect(style.shadow, '三态里还有 inset 内边框').not.toMatch(/inset/)
  }

  // 不再有角标 / 链图标（旧实现是 `::after` 的 ⛓）
  for (const style of [none, covered, explicit]) {
    expect(style.pseudo, '读按钮还有角标').toMatch(/^(none|normal)$/)
  }

  // 文字仍是「读」，三态的宽 / 高逐字不变
  expect([none.text, covered.text, explicit.text]).toEqual(['读', '读', '读'])
  expect(new Set([none.width, covered.width, explicit.width]).size, '三态宽度变了').toBe(1)
  expect(new Set([none.height, covered.height, explicit.height]).size, '三态高度变了').toBe(1)

  // 写列四档：N（1.1）/ 容器 C（2.4.1）/ refSource C（2.5）/ E（2.4）—— 同一套 fill-only 视觉
  const writeNone = await readStyle(page, eye('write', '1.1'))
  const writeCovered = await readStyle(page, eye('write', '2.4.1'))
  const writeDerived = await readStyle(page, eye('write', '2.5'))
  const writeExplicit = await readStyle(page, eye('write', '2.4'))
  expect(writeNone.background).toBe(writeNone.panel2)
  expect(writeExplicit.background).toBe(writeExplicit.activeBg)
  expect(writeCovered.background, '容器 C 与 N 的底色一样').not.toBe(writeNone.background)
  expect(writeDerived.background, 'refSource C 与 N 的底色一样').not.toBe(writeNone.background)
  expect(writeCovered.background, '两种 C 来源应是同一档中档填充').toBe(writeDerived.background)
  expect(
    sameColor(writeCovered.background, writeCovered.expectedMix),
    `写列容器 C 的填充不是 ${C_MIX_PERCENT}% 混合：${writeCovered.background} vs ${writeCovered.expectedMix}`,
  ).toBe(true)
  expect(
    sameColor(writeDerived.background, writeDerived.expectedMix),
    `写列 refSource C 的填充不是 ${C_MIX_PERCENT}% 混合：${writeDerived.background} vs ${writeDerived.expectedMix}`,
  ).toBe(true)
  const writeLight = luminance(writeNone.background)
  const writeMid = luminance(writeCovered.background)
  const writeDeep = luminance(writeExplicit.background)
  expect(writeLight, '写列 N 的底色不比 C 亮').toBeGreaterThan(writeMid)
  expect(writeMid, '写列 C 的底色不比 E 亮').toBeGreaterThan(writeDeep)
  expect(luminance(writeCovered.color), '写列 C 的字不是浅色').toBeGreaterThan(writeMid)
  expect(luminance(writeDerived.color), 'refSource C 的字不是浅色').toBeGreaterThan(writeMid)
  for (const style of [writeNone, writeCovered, writeDerived, writeExplicit]) {
    expect(style.shadow, '写列还有 inset 内边框').not.toMatch(/inset/)
  }
  expect([writeNone.text, writeCovered.text, writeDerived.text, writeExplicit.text]).toEqual([
    '写',
    '写',
    '写',
    '写',
  ])
  expect(
    new Set([writeNone.width, writeCovered.width, writeDerived.width, writeExplicit.width]).size,
    '写列三态宽度变了',
  ).toBe(1)
  expect(
    new Set([writeNone.height, writeCovered.height, writeDerived.height, writeExplicit.height]).size,
    '写列三态高度变了',
  ).toBe(1)
  for (const style of [writeNone, writeCovered, writeDerived, writeExplicit]) {
    expect(style.pseudo, '写按钮还有角标').toMatch(/^(none|normal)$/)
  }
})
