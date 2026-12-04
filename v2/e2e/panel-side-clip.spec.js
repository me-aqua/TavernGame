/**
 * 游戏页侧栏的**底部裁剪**（回归判据）：一块（或几块）面板比侧栏高时，被夹的那块必须真的缩到
 * 侧栏高度之内 —— 侧栏是 `overflow: hidden`，凡是缩不到位的部分（连同里面的文字）就**永远读不到**。
 *
 * 缺陷形状（本文件判的就是它）：收缩量是按「该缩多少」换算成 `flex-shrink` 系数传给面板的，
 * 而 `flex-shrink` 的语义不是「缩多少像素」：**被收缩的这几个块的系数之和小于 1 时**，
 * 浏览器只按这个和的比例收缩，剩下的溢出照旧留在容器外 —— 于是侧栏把底部几行裁掉。
 * 一个块独占一栏时**必然**踩到（系数 = 溢出比例 < 1）；两个一样高的块同时被夹时也会
 * （各 ~0.1，和 ~0.2）。判据只看结果：侧栏不许有「滚不到、也没画出来」的内容。
 *
 * 四组用例（对应缺陷报告里的四条）：
 *   1. 样例卡「地图」在 1440×900（左栏只有一块，天然高 1193 > 侧栏 855）—— 侧栏本身不许溢出，
 *      被夹到框内的那块**滚到底之后最后一行字要完整落在侧栏里**；右栏三块照旧是自然高。
 *   2. 右侧两块同样高的面板（各 251 自然高、侧栏 500）—— 两块**同时**被夹：块高 + 间距 ≤ 侧栏高，
 *      页面本身不许出现竖向溢出。
 *   3. 大视口装得下（1440×1300）—— 块保持自然高、正文不出现内部滚动、不施加收缩（`flex-shrink: 1`）。
 *      这条是「水填不许为了看上去稳而乱缩」的翻面：修法若把系数一律放大，它会红。
 *   4. 负控：五块高面板在 1024×420 —— 每块夹到 80 仍放不下时走的是**侧栏整体滚动**（`side-scroll`），
 *      不是隐藏裁剪：滚到底能看见最后一块的最后一行。
 *
 * 量法是几何读数（`getBoundingClientRect` / `clientHeight` / `scrollHeight` / 计算样式），不截图：
 * 判据要能说清「哪一格超了多少像素」，截图的差异说不清。
 * ⚠️ 布局是「双 requestAnimationFrame 之后再量」的，所以每个读数前先等几何**连续三帧不变**。
 */
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, test } from '@playwright/test'
import {
  APP_PATH,
  boot,
  expectClean,
  KEYS,
  makeSave,
  MOCK_PRESET,
  nodeModelsFor,
  PROBE,
  route,
} from './support/app.js'
import { panel, panelCard, tallPanelItems } from '../tests/support/panels-fixtures.js'

const HERE = dirname(fileURLToPath(import.meta.url))
const SAMPLE_PATH = join(HERE, '..', 'src', 'data', 'sample-card.json')

/** 样例卡资产（换成运行时不透明 id；面板配置原样：左「地图」一块、右「时间 / 玩家 / 场景中的角色」三块） */
function sampleCard() {
  return { ...JSON.parse(readFileSync(SAMPLE_PATH, 'utf8')), id: 'c-sample', name: 'sample' }
}

const SIDE = (which) => `[data-panel-side-col="${which}"]`
const BLOCK = (id) => `[data-panel-block="${id}"]`

/**
 * 种一张卡 + 一份存档，按给定视口进游戏页。
 * 面板读的是 `save.tree`（不是卡初值），所以种子必须带存档；预设与节点映射只为「进得去」。
 */
async function openPlay(page, card, viewport) {
  const save = makeSave(card)
  await page.setViewportSize({ width: viewport.width, height: viewport.height })
  await boot(page, {
    storage: {
      [KEYS.cards]: [card],
      [KEYS.saves]: [save],
      [KEYS.presets]: [MOCK_PRESET],
      [KEYS.nodeModels]: { [card.id]: nodeModelsFor(card) },
    },
  })
  await page.goto(`${APP_PATH}${route.play(card.id, save.id)}`)
  await expect(page.locator('[data-page="play"]')).toBeVisible()
  await expect(page.locator('[data-story]')).toBeVisible()
  return save
}

/**
 * 一侧的几何读数。
 *
 * `natural` = 框高 − 正文可视高 + 正文内容高：与布局算法量自然高同一口径，
 * **块没被夹时它等于框高**，被夹了也照样读得出「本该多高」。
 */
async function sideReading(page, which) {
  return page.evaluate(`(() => {
    const side = document.querySelector(${JSON.stringify(SIDE(which))})
    if (side === null) return null
    const sideRect = side.getBoundingClientRect()
    const style = getComputedStyle(side)
    const blocks = [...side.querySelectorAll('[data-panel-block]')].map((block) => {
      const body = block.querySelector('[data-panel-body]')
      const title = block.querySelector('[data-panel-title]')
      const rect = block.getBoundingClientRect()
      return {
        id: block.getAttribute('data-panel-block'),
        top: rect.top,
        bottom: rect.bottom,
        height: rect.height,
        bodyClient: body.clientHeight,
        bodyScroll: body.scrollHeight,
        natural: block.offsetHeight - body.clientHeight + body.scrollHeight,
        flexShrink: getComputedStyle(block).flexShrink,
        titleHeight: title === null ? 0 : title.getBoundingClientRect().height,
      }
    })
    return {
      clientHeight: side.clientHeight,
      scrollHeight: side.scrollHeight,
      top: sideRect.top,
      bottom: sideRect.bottom,
      left: sideRect.left,
      right: sideRect.right,
      className: side.className,
      overflowY: style.overflowY,
      rowGap: parseFloat(style.rowGap),
      blocks,
      pageOverflow: document.documentElement.scrollHeight - window.innerHeight,
    }
  })()`)
}

/** 等一侧的几何连续三次读数一致（布局排的是双 rAF，第一次读数可能落在半路上） */
async function settleSide(page, which) {
  const signatureOf = (reading) =>
    JSON.stringify([
      reading.clientHeight,
      reading.scrollHeight,
      reading.className,
      reading.rowGap,
      reading.blocks.map((block) => [block.id, Math.round(block.height * 10), Math.round(block.top * 10)]),
    ])
  let previous = null
  let stable = 0
  for (let attempt = 0; attempt < 80; attempt += 1) {
    const current = signatureOf(await sideReading(page, which))
    stable = current === previous ? stable + 1 : 0
    previous = current
    if (stable >= 2) return
    await page.evaluate(
      'new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))',
    )
  }
  throw new Error(`侧栏几何在 80 次双帧里没有稳定下来：${previous}`)
}

/**
 * 一块面板**滚到底之后**最后一行字的位置（连同它自己的框、侧的框一起读）。
 *
 * 「最后一行字」= 正文里没有孩子元素、且带文字的叶子（`.field-value` / `.key-value` 这一层）里
 * 底边最靠下的那个 —— 侧栏把底部裁掉时，被裁的正是它。
 */
async function lastRowOfWork(page, panelId) {
  return page.evaluate(`(() => {
    const block = document.querySelector(${JSON.stringify(BLOCK(panelId))})
    if (block === null) return null
    const body = block.querySelector('[data-panel-body]')
    body.scrollTop = body.scrollHeight
    const sideRect = block.closest('[data-panel-side-col]').getBoundingClientRect()
    const bodyRect = body.getBoundingClientRect()
    const leaves = [...body.querySelectorAll('*')].filter(
      (element) => element.children.length === 0 && element.textContent.trim() !== '',
    )
    const rows = leaves.map((element) => ({
      text: element.textContent.trim(),
      rect: element.getBoundingClientRect(),
    }))
    const last = rows.reduce(
      (best, row) => (best === null || row.rect.bottom > best.rect.bottom ? row : best),
      null,
    )
    return {
      text: last === null ? '' : last.text,
      top: last === null ? 0 : last.rect.top,
      bottom: last === null ? 0 : last.rect.bottom,
      left: last === null ? 0 : last.rect.left,
      right: last === null ? 0 : last.rect.right,
      sideTop: sideRect.top,
      sideBottom: sideRect.bottom,
      sideLeft: sideRect.left,
      sideRight: sideRect.right,
      bodyTop: bodyRect.top,
      bodyBottom: bodyRect.bottom,
      bodyClient: body.clientHeight,
      bodyScroll: body.scrollHeight,
      scrollTop: body.scrollTop,
      leafCount: rows.length,
    }
  })()`)
}

/** 侧栏整体滚到底，再把一个块的读数（位置 + 最后一行字）读回来 —— 判「滚得到、不是被藏起来」 */
async function afterSideScrollToBottom(page, which, panelId) {
  return page.evaluate(`(() => {
    const side = document.querySelector(${JSON.stringify(SIDE(which))})
    side.scrollTop = side.scrollHeight
    const block = side.querySelector(${JSON.stringify(BLOCK(panelId))})
    const sideRect = side.getBoundingClientRect()
    const blockRect = block.getBoundingClientRect()
    const body = block.querySelector('[data-panel-body]')
    body.scrollTop = body.scrollHeight
    const bodyRect = body.getBoundingClientRect()
    const leaves = [...body.querySelectorAll('*')].filter(
      (element) => element.children.length === 0 && element.textContent.trim() !== '',
    )
    const last = leaves
      .map((element) => ({ text: element.textContent.trim(), rect: element.getBoundingClientRect() }))
      .reduce((best, row) => (best === null || row.rect.bottom > best.rect.bottom ? row : best), null)
    return {
      sideScrollTop: side.scrollTop,
      blockTop: blockRect.top,
      blockBottom: blockRect.bottom,
      sideTop: sideRect.top,
      sideBottom: sideRect.bottom,
      bodyBottom: bodyRect.bottom,
      text: last === null ? '' : last.text,
      top: last === null ? 0 : last.rect.top,
      bottom: last === null ? 0 : last.rect.bottom,
      left: last === null ? 0 : last.rect.left,
      right: last === null ? 0 : last.rect.right,
      sideLeft: sideRect.left,
      sideRight: sideRect.right,
    }
  })()`)
}

/** 一条竖向次序：块按 DOM 顺序依次排开、间距恰是侧栏的 `row-gap`（不重叠、不叠字） */
function expectStackedInOrder(reading) {
  const gap = reading.rowGap
  for (let index = 1; index < reading.blocks.length; index += 1) {
    const previous = reading.blocks[index - 1]
    const current = reading.blocks[index]
    expect(current.top, `${current.id} 没排在 ${previous.id} 下面（块重叠）`).toBeGreaterThanOrEqual(
      previous.bottom + gap - 1,
    )
    expect(
      current.top - previous.bottom,
      `${previous.id} 与 ${current.id} 的间距不是 ${gap}px`,
    ).toBeLessThanOrEqual(gap + 1)
  }
}

test.describe('侧栏底部裁剪', () => {
  test('样例「地图」在 1440×900：侧栏不溢出，滚到底的最后一行字完整落在侧栏里', async ({ page }) => {
    const card = sampleCard()
    await openPlay(page, card, { width: 1440, height: 900 })
    await settleSide(page, 'left')
    await settleSide(page, 'right')

    const left = await sideReading(page, 'left')
    expect(left, '左栏没渲染出来（样例卡应有「地图」一块）').not.toBeNull()
    expect(
      left.blocks.map((block) => block.id),
      '左栏应该是「地图」这一块',
    ).toEqual(['panel-1'])
    const map = left.blocks[0]

    // 形状：这一块的自然高确实超过侧栏（否则这条用例证明不了裁剪）
    expect(
      map.natural,
      `「地图」自然高 ${map.natural} 没有超过侧栏 ${left.clientHeight}，用例没有形状`,
    ).toBeGreaterThan(left.clientHeight + 100)
    expect(map.titleHeight, '面板标题要在').toBeGreaterThan(0)
    expect(map.bodyScroll, '被夹的面板正文要长过它的可视区（否则它根本没被夹）').toBeGreaterThan(
      map.bodyClient + 1,
    )

    // ① 侧栏自己不许溢出（overflow: hidden ⇒ 溢出的部分永远读不到）
    expect(left.overflowY, '侧栏是 hidden（底部裁剪的前提）').toBe('hidden')
    expect(left.scrollHeight, '侧栏 scrollHeight 超出了 clientHeight').toBeLessThanOrEqual(
      left.clientHeight + 1,
    )
    // ② 面板框的底边不许伸出侧栏（另一条独立读数：块的矩形 vs 侧的矩形）
    expect(map.bottom, '「地图」的底边伸出了侧栏').toBeLessThanOrEqual(left.bottom + 1)
    expect(map.top, '「地图」的顶边在侧栏上方').toBeGreaterThanOrEqual(left.top - 1)

    // ③ 滚到底：最后一行字要完整落在侧栏里（不是只露出前半截）
    const last = await lastRowOfWork(page, 'panel-1')
    expect(last.leafCount, '正文里没有可判的文字行').toBeGreaterThan(10)
    expect(last.text, '最后一行字是空的').not.toBe('')
    expect(last.scrollTop, '正文没有真的滚到底（读数不可信）').toBeGreaterThan(0)
    expect(last.bodyScroll, '正文没有内部滚动（这一块没被夹）').toBeGreaterThan(last.bodyClient + 1)
    expect(last.bottom, `最后一行字「${last.text}」的底边被侧栏裁掉了`).toBeLessThanOrEqual(
      last.sideBottom + 1,
    )
    expect(last.top, `最后一行字「${last.text}」的顶边在侧栏上方`).toBeGreaterThanOrEqual(last.sideTop - 1)
    expect(last.bottom, '最后一行字超出了它自己的正文可视区').toBeLessThanOrEqual(last.bodyBottom + 1)
    expect(last.left, '最后一行字横向伸出了侧栏').toBeGreaterThanOrEqual(last.sideLeft - 1)
    expect(last.right, '最后一行字横向伸出了侧栏').toBeLessThanOrEqual(last.sideRight + 1)

    // ④ 右栏照旧：三块都是自然高（没被夹、没有内部滚动），侧栏也不溢出
    const right = await sideReading(page, 'right')
    expect(
      right.blocks.map((block) => block.id),
      '右栏三块（顺序按卡的数组）',
    ).toEqual(['panel-2', 'panel-4', 'panel-3'])
    expect(right.scrollHeight, '右栏 scrollHeight 超出了 clientHeight').toBeLessThanOrEqual(
      right.clientHeight + 1,
    )
    expectStackedInOrder(right)
    for (const block of right.blocks) {
      expect(block.titleHeight, `${block.id} 的标题不见了`).toBeGreaterThan(0)
      expect(block.bodyScroll, `${block.id} 不该有内部滚动（它装得下）`).toBeLessThanOrEqual(
        block.bodyClient + 1,
      )
      expect(
        Math.abs(block.height - block.natural),
        `${block.id} 被无谓地缩了 ${block.height - block.natural}px`,
      ).toBeLessThanOrEqual(1)
      expect(block.bottom, `${block.id} 的底边伸出了侧栏`).toBeLessThanOrEqual(right.bottom + 1)
      expect(block.top, `${block.id} 的顶边在侧栏上方`).toBeGreaterThanOrEqual(right.top - 1)
    }
  })

  test('右侧两块同时溢出：块高 + 间距 ≤ 侧栏高，页面本身不溢出', async ({ page }) => {
    const card = panelCard({
      id: 'c-pair',
      panels: {
        left: [],
        right: [
          panel('r1', { name: 'r1', items: tallPanelItems }),
          panel('r2', { name: 'r2', items: tallPanelItems }),
        ],
      },
    })
    await openPlay(page, card, { width: 1280, height: 560 })
    await settleSide(page, 'right')

    const right = await sideReading(page, 'right')
    expect(
      right.blocks.map((block) => block.id),
      '右栏两块',
    ).toEqual(['r1', 'r2'])
    const naturals = right.blocks.reduce((sum, block) => sum + block.natural, 0)
    const gaps = right.rowGap * (right.blocks.length - 1)
    // 形状：两块的自然高之和确实超过侧栏（否则这条用例证明不了「两块一起被夹」）
    expect(
      naturals + gaps,
      `两块自然高 ${naturals} 没有超过侧栏 ${right.clientHeight}，用例没有形状`,
    ).toBeGreaterThan(right.clientHeight + 10)
    for (const block of right.blocks) {
      expect(block.bodyScroll, `${block.id} 没被夹（正文不滚动）`).toBeGreaterThan(block.bodyClient + 1)
    }

    // 一块都不许伸出侧栏，而且所有块 + 间距要装进侧栏高度里
    const total = right.blocks.reduce((sum, block) => sum + block.height, 0)
    expect(
      total + gaps,
      `块高之和 ${total} + 间距 ${gaps} 超过了侧栏 ${right.clientHeight}`,
    ).toBeLessThanOrEqual(right.clientHeight + 1)
    expect(right.scrollHeight, '侧栏 scrollHeight 超出了 clientHeight').toBeLessThanOrEqual(
      right.clientHeight + 1,
    )
    for (const block of right.blocks) {
      expect(block.top, `${block.id} 的顶边在侧栏上方`).toBeGreaterThanOrEqual(right.top - 1)
      expect(block.bottom, `${block.id} 的底边伸出了侧栏`).toBeLessThanOrEqual(right.bottom + 1)
      expect(block.titleHeight, `${block.id} 的标题不见了`).toBeGreaterThan(0)
    }
    expectStackedInOrder(right)

    // 页面级：不许因为侧栏溢出把整页撑高 / 撑宽
    expect(right.pageOverflow, '页面出现了竖向溢出').toBeLessThanOrEqual(1)
    expectClean(await page.evaluate(PROBE))
  })

  test('大视口装得下（1440×1300）：块保持自然高，不施加收缩', async ({ page }) => {
    await openPlay(page, sampleCard(), { width: 1440, height: 1300 })
    await settleSide(page, 'left')
    await settleSide(page, 'right')

    const left = await sideReading(page, 'left')
    expect(
      left.blocks.map((block) => block.id),
      '左栏应该是「地图」这一块',
    ).toEqual(['panel-1'])
    const map = left.blocks[0]
    // 形状：这个视口真的装得下（侧栏比自然高还高出一截）
    expect(left.clientHeight, `侧栏 ${left.clientHeight} 没有高过自然高 ${map.natural}`).toBeGreaterThan(
      map.natural + 10,
    )
    expect(left.scrollHeight, '装得下时侧栏不该有滚动余量').toBeLessThanOrEqual(left.clientHeight + 1)
    expect(map.bodyScroll, '装得下时正文不该出现内部滚动').toBeLessThanOrEqual(map.bodyClient + 1)
    expect(
      Math.abs(map.height - map.natural),
      `「地图」被无谓地缩了 ${map.height - map.natural}px`,
    ).toBeLessThanOrEqual(1)
    expect(Number(map.flexShrink), '装得下时不该给面板设置收缩系数').toBe(1)

    const right = await sideReading(page, 'right')
    expect(right.scrollHeight, '装得下时右栏不该有滚动余量').toBeLessThanOrEqual(right.clientHeight + 1)
    for (const block of right.blocks) {
      expect(block.bodyScroll, `${block.id} 装得下时不该有内部滚动`).toBeLessThanOrEqual(block.bodyClient + 1)
      expect(
        Math.abs(block.height - block.natural),
        `${block.id} 被无谓地缩了 ${block.height - block.natural}px`,
      ).toBeLessThanOrEqual(1)
      expect(Number(block.flexShrink), `${block.id} 装得下时不该被设置收缩系数`).toBe(1)
    }
  })

  test('负控：五块高面板在 1024×420 ⇒ 侧栏整体滚动 + 内部滚动，不是隐藏裁剪', async ({ page }) => {
    const card = panelCard({
      id: 'c-five',
      panels: {
        left: [],
        right: tallPanelItems
          .slice(0, 5)
          .map((_, index) => panel(`r${index + 1}`, { name: `r${index + 1}`, items: tallPanelItems })),
      },
    })
    await openPlay(page, card, { width: 1024, height: 420 })
    await settleSide(page, 'right')

    const right = await sideReading(page, 'right')
    expect(
      right.blocks.map((block) => block.id),
      '右栏五块',
    ).toEqual(['r1', 'r2', 'r3', 'r4', 'r5'])
    // 形状：五块夹到 80 仍放不下（这一档才该整体滚）
    expect(right.scrollHeight, '这一档侧栏必须真的溢出，否则它不是负控').toBeGreaterThan(
      right.clientHeight + 1,
    )
    expect(right.className, '这一档侧栏要带 side-scroll').toContain('side-scroll')
    expect(right.overflowY, 'side-scroll 必须是可滚的（不是 hidden）').toBe('auto')

    for (const block of right.blocks) {
      // 这一档每块都被夹过（高度小于自然高），但没有被压到读不了 —— 具体的 80px 下界归契约，
      // 判据只钉「夹过、且没夹成一条缝」
      expect(block.height, `${block.id} 没被夹（高度等于自然高）`).toBeLessThan(block.natural - 1)
      expect(block.height, `${block.id} 被压得读不了了`).toBeGreaterThan(40)
      expect(block.bodyScroll, `${block.id} 夹过之后正文要在框内滚`).toBeGreaterThan(block.bodyClient + 1)
      expect(block.titleHeight, `${block.id} 的标题不见了`).toBeGreaterThan(0)
    }

    // 不是隐藏裁剪：侧栏滚到底，最后一块与它的最后一行字都要完整露出来
    const revealed = await afterSideScrollToBottom(page, 'right', 'r5')
    expect(revealed.sideScrollTop, '侧栏没有真的滚到底（读数不可信）').toBeGreaterThan(0)
    expect(revealed.blockBottom, '最后一块的底边滚到底之后仍然在侧栏外').toBeLessThanOrEqual(
      revealed.sideBottom + 1,
    )
    expect(revealed.blockTop, '最后一块滚到底之后仍在侧栏上方').toBeGreaterThanOrEqual(revealed.sideTop - 1)
    expect(revealed.text, '最后一行字是空的').not.toBe('')
    expect(revealed.bottom, `滚到底后最后一行字「${revealed.text}」的底边仍在侧栏外`).toBeLessThanOrEqual(
      revealed.sideBottom + 1,
    )
    expect(revealed.top, '最后一行字的顶边在侧栏上方').toBeGreaterThanOrEqual(revealed.sideTop - 1)
    expect(revealed.left, '最后一行字横向伸出了侧栏').toBeGreaterThanOrEqual(revealed.sideLeft - 1)
    expect(revealed.right, '最后一行字横向伸出了侧栏').toBeLessThanOrEqual(revealed.sideRight + 1)
    expect(right.pageOverflow, '页面出现了竖向溢出').toBeLessThanOrEqual(1)
  })
})
