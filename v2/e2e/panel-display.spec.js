/**
 * 阶段 7 · 显示面板 · 游戏页 e2e —— 第 2 关判据。
 *
 * 契约：`.team/leader/2026-12-01/显示面板-契约.md` §5（游戏页布局）、§5.1.1–5.1.3（拖宽 / 水填 / 响应式）、
 * §7（UI 钩子）、§8.4（游戏页判据）。
 *
 * 钩子：契约 `[data-panel-block="<id>"]` / `[data-panel-side-col="left|right"]` /
 * `[data-player-splitter="left|right"]`；本文件补的同一前缀钩子（实现照此挂）：
 *   · `[data-player-center]` —— 中栏（量 ≥480 与「单栏」用）；
 *   · `[data-panel-title]` —— 面板标题（空格名回退「面板」也在它上面）；
 *   · `[data-panel-body]` —— 面板内容滚动区（水填后内部滚动的读数）；
 *   · `[data-panel-layout="columns|stacked"]` —— 扁平容器当前形态；
 *   · `[data-panel-record]` —— 扁平容器的一条记录（宽态一列 / 窄态一块）；
 *   · `[data-panel-field]` —— 记录里的一个字段（长文本折行的读数）。
 *
 * 值来源一律是 `save.tree`（玩家当前状态），不是 `initialTreeOf`；这条用「初值 vs 当前值不同」翻面。
 */
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, test } from '@playwright/test'
import {
  APP_PATH,
  PROBE,
  boot,
  expectClean,
  KEYS,
  makeSave,
  MOCK_PRESET,
  nodeModelsFor,
  readStorage,
  route,
  widthOf,
} from './support/app.js'
import {
  midPanelItems,
  panel,
  panelCard,
  shortPanelItems,
  tallPanelItems,
} from '../tests/support/panels-fixtures.js'

const HERE = dirname(fileURLToPath(import.meta.url))
const SAMPLE_PATH = join(HERE, '..', 'src', 'data', 'sample-card.json')

/** 样例卡资产（换成运行时不透明 id；panels 原样） */
function sampleCard() {
  return { ...JSON.parse(readFileSync(SAMPLE_PATH, 'utf8')), id: 'c-sample', name: '晨风镇' }
}

const side = (which) => `[data-panel-side-col="${which}"]`
const splitter = (which) => `[data-player-splitter="${which}"]`
const block = (id) => `[data-panel-block="${id}"]`
const CENTER = '[data-player-center]'

/** 种一张卡 + 一份存档（`tree` 可覆盖：面板读的是它，不是卡初值） */
async function openPlay(page, card, { tree } = {}) {
  const save = makeSave(card)
  const payload = {
    [KEYS.cards]: [card],
    [KEYS.saves]: [tree === undefined ? save : { ...save, tree: { ...save.tree, ...tree } }],
    [KEYS.presets]: [MOCK_PRESET],
    [KEYS.nodeModels]: { [card.id]: nodeModelsFor(card) },
  }
  await boot(page, { storage: payload })
  await page.goto(`${APP_PATH}${route.play(card.id, 's1')}`)
  await expect(page.locator('[data-page="play"]')).toBeVisible()
  await expect(page.locator('[data-story]')).toBeVisible()
  return save
}

/** 一栏里的面板 id，按 DOM 顺序（= 卡上的数组顺序） */
async function blockIds(page, which) {
  return page
    .locator(`${side(which)} [data-panel-block]`)
    .evaluateAll((blocks) => blocks.map((item) => item.getAttribute('data-panel-block')))
}

/** 拖分隔条（相对当前位置横向拖 dx） */
async function dragPlayerSplitter(page, which, dx) {
  const handle = page.locator(splitter(which))
  const box = await handle.boundingBox()
  const x = box.x + box.width / 2
  const y = box.y + box.height / 2
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x + dx, y, { steps: 10 })
  await page.mouse.up()
}

/** 一块面板的自然高度 / 内容高度读数 */
async function blockHeights(page, ids) {
  return page.evaluate(`(() => {
    const out = {}
    for (const id of ${JSON.stringify(ids)}) {
      const element = document.querySelector('[data-panel-block="' + id + '"]')
      if (element === null) { out[id] = null; continue }
      const body = element.querySelector('[data-panel-body]')
      const title = element.querySelector('[data-panel-title]')
      out[id] = {
        height: element.getBoundingClientRect().height,
        bodyClient: body === null ? null : body.clientHeight,
        bodyScroll: body === null ? null : body.scrollHeight,
        titleVisible: title !== null && title.getBoundingClientRect().height > 0,
        titleInside: title !== null && title.getBoundingClientRect().top >= element.getBoundingClientRect().top - 1,
      }
    }
    return out
  })()`)
}

const narrationOf = (turn, action) => `[mock] turn ${turn}: ${action}`

test.describe('三栏布局（契约 §5.1 / §8.4-1）', () => {
  test('样例卡：左 / 中 / 右三栏，各自按数组顺序渲染面板', async ({ page }) => {
    const card = sampleCard()
    await openPlay(page, card)

    await expect(page.locator(side('left'))).toBeVisible()
    await expect(page.locator(side('right'))).toBeVisible()
    await expect(page.locator(splitter('left'))).toBeVisible()
    await expect(page.locator(splitter('right'))).toBeVisible()

    expect(await blockIds(page, 'left')).toEqual(['panel-1'])
    expect(await blockIds(page, 'right')).toEqual(['panel-2', 'panel-3'])

    const boxes = await page.evaluate(`(() => {
      const rect = (selector) => document.querySelector(selector).getBoundingClientRect()
      return {
        left: rect(${JSON.stringify(side('left'))}),
        center: rect(${JSON.stringify(CENTER)}),
        right: rect(${JSON.stringify(side('right'))}),
      }
    })()`)
    expect(boxes.left.right, '左栏在中栏左边').toBeLessThanOrEqual(boxes.center.left + 1)
    expect(boxes.center.right, '右栏在中栏右边').toBeLessThanOrEqual(boxes.right.left + 1)

    await expect(page.locator(`${block('panel-1')} [data-panel-title]`)).toHaveText('世界')
    await expect(page.locator(`${block('panel-2')} [data-panel-title]`)).toHaveText('时间')
    await expect(page.locator(`${block('panel-3')} [data-panel-title]`)).toHaveText('主要角色')
  })

  test('某一侧空 ⇒ 该侧与分隔条都不渲染，中栏扩过去', async ({ page }) => {
    const leftOnly = panelCard({
      panels: { left: [panel('panel-1', { name: '世界', items: ['1.2'] })], right: [] },
    })
    await openPlay(page, leftOnly)
    await expect(page.locator(side('left'))).toBeVisible()
    await expect(page.locator(side('right')), '空表不占列').toHaveCount(0)
    await expect(page.locator(splitter('right')), '空侧的分隔条也不渲染').toHaveCount(0)
    await expect(page.locator(CENTER)).toBeVisible()
    const widths = await page.evaluate(`(() => ({
      center: document.querySelector(${JSON.stringify(CENTER)}).getBoundingClientRect().width,
      body: document.querySelector('[data-page="play"] .page-body').getBoundingClientRect().width,
    }))()`)
    expect(widths.center, '空侧让出来的宽度给中栏').toBeGreaterThan(widths.body * 0.5)
  })

  test('两边都空 ⇒ 回到单栏', async ({ page }) => {
    const empty = panelCard({ panels: { left: [], right: [] } })
    await openPlay(page, empty)
    await expect(page.locator('[data-panel-side-col]'), '两边空 ⇒ 没有侧栏').toHaveCount(0)
    await expect(page.locator('[data-player-splitter]'), '两边空 ⇒ 没有分隔条').toHaveCount(0)
    await expect(page.locator('[data-story]')).toBeVisible()
    await expect(page.locator('[data-action-input]')).toBeVisible()
    await expect(page.locator(CENTER)).toBeVisible()
  })
})

test.describe('面板内容（契约 §3 / §5.1 / §8.4-2）', () => {
  test('读 save.tree 的当前值，不是卡初始值', async ({ page }) => {
    const card = panelCard({
      panels: {
        left: [panel('panel-1', { name: '玩家', showNames: false, items: ['1.2', '2.2'] })],
        right: [],
      },
    })
    await openPlay(page, card, { tree: { 1.2: '晴', 2.2: 42 } })

    const text = await page.locator(block('panel-1')).innerText()
    expect(text, '天气当前值').toContain('晴')
    expect(text, '体力当前值').toContain('42')
    expect(text, '不显示卡初值').not.toContain('雨')
    expect(text, '不显示卡初值 80').not.toContain('80')
  })

  test('showNames=false 只藏字段名：字典键值 / 数组项照旧；数组没有 #n', async ({ page }) => {
    const card = sampleCard()
    await openPlay(page, card)

    const leftText = await page.locator(block('panel-1')).innerText()
    for (const value of ['晨风镇', '醉猫旅店', '旅店大堂', '二楼客房', '雨']) {
      expect(leftText, `showNames=false 仍要显示数据「${value}」`).toContain(value)
    }
    for (const name of ['天气', '氛围', '区域', '地点', '场景', '描述']) {
      expect(leftText, `showNames=false 要藏字段名「${name}」`).not.toContain(name)
    }

    const rightText = await page.locator(block('panel-3')).innerText()
    // 阶段 7.5：panel-3 带「与玩家同场景」的取等筛选 ⇒ 只剩萨伦那一条；酒保那条（微醺）被筛掉
    for (const text of ['萨伦', '性别', '女', '年龄', '26', '受伤']) {
      expect(rightText, `showNames=true 要显示「${text}」`).toContain(text)
    }
    expect(rightText, '7.5 的筛选把不同场景的角色筛掉了').not.toContain('微醺')
    expect(rightText, '被筛掉的角色名也不出现').not.toContain('酒保')
    await expect(rightText, '引用不显示裸 id').not.toMatch(/\bid_\d+\b/)
    expect(leftText + rightText, '数组不显示序号').not.toMatch(/#\d/)
  })

  test('深层选择按祖先键链分组：区域 → 地点 → 场景，按顺序、不串组', async ({ page }) => {
    const card = panelCard({
      panels: { left: [panel('panel-1', { name: '场景', items: ['1.1.1.2.1'] })], right: [] },
    })
    await openPlay(page, card)
    const text = await page.locator(block('panel-1')).innerText()
    const order = [
      '区域',
      '晨风镇',
      '地点',
      '萨伦铁匠铺',
      '场景',
      '铺面',
      '醉猫旅店',
      '二楼客房',
      '旅店大堂',
      '镇郊',
      '雾林',
      '林间空地',
    ]
    let at = -1
    for (const token of order) {
      const index = text.indexOf(token, at + 1)
      expect(index, `「${token}」要按祖先键分组顺序出现；实际：${text}`).toBeGreaterThan(at)
      at = index
    }
  })

  test('三块面板按自然高度排；每块标题可见', async ({ page }) => {
    const card = panelCard({
      panels: {
        left: [
          panel('panel-a', { name: '高', items: tallPanelItems }),
          panel('panel-b', { name: '中', items: midPanelItems }),
          panel('panel-c', { name: '矮', items: shortPanelItems }),
        ],
        right: [],
      },
    })
    await page.setViewportSize({ width: 1280, height: 1400 })
    await openPlay(page, card)
    const reading = await blockHeights(page, ['panel-a', 'panel-b', 'panel-c'])
    expect(reading['panel-a'].titleVisible).toBe(true)
    expect(reading['panel-b'].titleVisible).toBe(true)
    expect(reading['panel-c'].titleVisible).toBe(true)
    expect(reading['panel-a'].height, '高面板自然更高').toBeGreaterThan(reading['panel-b'].height)
    expect(reading['panel-b'].height).toBeGreaterThan(reading['panel-c'].height)
  })
})

test.describe('左右栏拖宽（契约 §5.1.1 / §8.4-5）', () => {
  test('默认 300 / 300；拖左只动左与中，拖右只动右与中；中栏 ≥480', async ({ page }) => {
    const card = sampleCard()
    await openPlay(page, card)
    expect(await widthOf(page, side('left')), '左栏默认 300').toBe(300)
    expect(await widthOf(page, side('right')), '右栏默认 300').toBe(300)
    const beforeDrag = {
      left: await widthOf(page, side('left')),
      center: await widthOf(page, CENTER),
      right: await widthOf(page, side('right')),
    }

    await dragPlayerSplitter(page, 'left', 80)
    const afterLeft = {
      left: await widthOf(page, side('left')),
      center: await widthOf(page, CENTER),
      right: await widthOf(page, side('right')),
    }
    expect(afterLeft.left, '左分隔条往右 ⇒ 左栏变宽').toBeGreaterThan(340)
    expect(afterLeft.center, '中栏吸收').toBeLessThan(beforeDrag.center - 40)
    expect(afterLeft.right, '拖左不动右').toBe(300)
    expect(afterLeft.center, '中栏恒 ≥480').toBeGreaterThanOrEqual(480)

    await dragPlayerSplitter(page, 'right', -60)
    const afterRight = {
      left: await widthOf(page, side('left')),
      center: await widthOf(page, CENTER),
      right: await widthOf(page, side('right')),
    }
    expect(afterRight.right, '右分隔条往左 ⇒ 右栏变宽').toBeGreaterThan(340)
    expect(afterRight.left, '拖右不动左').toBe(afterLeft.left)
    expect(afterRight.center, '中栏吸收').toBeLessThan(afterLeft.center - 20)
    expect(afterRight.center).toBeGreaterThanOrEqual(480)

    // 夹取：左栏拖到最小 180，中栏仍 ≥480
    await dragPlayerSplitter(page, 'left', -900)
    expect(await widthOf(page, side('left')), '左栏最小 180').toBe(180)
    expect(await widthOf(page, CENTER), '中栏不许被压到 480 以下').toBeGreaterThanOrEqual(480)
  })

  test('栏宽存 tg2.settings.playerColumns，刷新后保留', async ({ page }) => {
    const card = sampleCard()
    await openPlay(page, card)
    await dragPlayerSplitter(page, 'left', 70)
    await dragPlayerSplitter(page, 'right', -60)
    const dragged = { left: await widthOf(page, side('left')), right: await widthOf(page, side('right')) }
    expect(dragged.left).toBeGreaterThan(330)
    expect(dragged.right).toBeGreaterThan(330)

    const stored = await readStorage(page, KEYS.settings)
    expect(stored.playerColumns, '宽度存浏览器本地设置').toBeTruthy()
    expect(Math.abs(stored.playerColumns.left - dragged.left), '左栏宽度落盘').toBeLessThanOrEqual(1)
    expect(Math.abs(stored.playerColumns.right - dragged.right), '右栏宽度落盘').toBeLessThanOrEqual(1)

    await page.reload()
    await expect(page.locator('[data-page="play"]')).toBeVisible()
    expect(await widthOf(page, side('left')), '刷新后左栏宽保留').toBe(dragged.left)
    expect(await widthOf(page, side('right')), '刷新后右栏宽保留').toBe(dragged.right)
  })
})

test.describe('侧栏高度水填（契约 §5.1.2 / §8.4-6）', () => {
  test('可用高度 h2+2h3：最高的先夹、再两块一起夹；被夹的块内部滚动、标题可见；resize 重算', async ({
    page,
  }) => {
    const card = panelCard({
      panels: {
        left: [
          panel('panel-a', { name: '高', items: tallPanelItems }),
          panel('panel-b', { name: '中', items: midPanelItems }),
          panel('panel-c', { name: '矮', items: shortPanelItems }),
        ],
        right: [],
      },
    })
    await page.setViewportSize({ width: 1280, height: 1600 })
    await openPlay(page, card)

    const natural = await blockHeights(page, ['panel-a', 'panel-b', 'panel-c'])
    const naturalHeights = Object.values(natural).map((item) => item.height)
    expect(naturalHeights.every((height) => height !== null && height > 0)).toBe(true)
    const [h1, h2, h3] = [...naturalHeights].sort((left, right) => right - left)
    expect(h1, '三块自然高度要不同（否则水填判据没有形状）').toBeGreaterThan(h2)
    expect(h2).toBeGreaterThan(h3)

    // 可用高度 = 中高 + 2×矮高：恰好越过「只夹最高」，但还没到「三块等高」
    const available = h2 + 2 * h3
    const viewportNow = await page.evaluate('window.innerHeight')
    const sideNow = await page.evaluate(
      `document.querySelector(${JSON.stringify(side('left'))}).clientHeight`,
    )
    const chrome = viewportNow - sideNow
    await page.setViewportSize({ width: 1280, height: Math.round(available + chrome) })

    const clamped = await blockHeights(page, ['panel-a', 'panel-b', 'panel-c'])
    const sideHeight = await page.evaluate(
      `document.querySelector(${JSON.stringify(side('left'))}).clientHeight`,
    )
    expect(sideHeight, '侧栏可用高度就是水填的分母').toBeGreaterThanOrEqual(Math.floor(available) - 2)

    const byId = {
      'panel-a': clamped['panel-a'],
      'panel-b': clamped['panel-b'],
      'panel-c': clamped['panel-c'],
    }
    const heights = Object.fromEntries(Object.entries(byId).map(([id, item]) => [id, item.height]))
    const tallestId = Object.entries(natural).sort((left, right) => right[1].height - left[1].height)[0][0]
    const middleId = Object.entries(natural).sort((left, right) => right[1].height - left[1].height)[1][0]

    expect(heights[tallestId], '最高块要先被夹').toBeLessThan(natural[tallestId].height - 2)
    expect(heights[middleId], '第二高块也要一起被夹').toBeLessThan(natural[middleId].height - 2)
    expect(heights[tallestId], '被夹后的最高块不许高过「次高」的自然高度').toBeLessThanOrEqual(
      natural[middleId].height + 1,
    )
    for (const id of ['panel-a', 'panel-b', 'panel-c']) {
      expect(byId[id].titleVisible, `${id} 的标题必须可见`).toBe(true)
      expect(byId[id].titleInside, `${id} 的标题要在面板框里`).toBe(true)
    }
    for (const id of [tallestId, middleId]) {
      expect(byId[id].bodyScroll, `${id} 被夹后必须内部滚动`).toBeGreaterThan(byId[id].bodyClient + 1)
    }
    const total = Object.values(heights).reduce((sum, height) => sum + height, 0)
    expect(total, '夹完不许超出可用高度').toBeLessThanOrEqual(Math.floor(available) + 2)

    // resize 回高视口 ⇒ 重新计算回自然高度
    await page.setViewportSize({ width: 1280, height: 1600 })
    const restored = await blockHeights(page, ['panel-a', 'panel-b', 'panel-c'])
    expect(Math.round(restored[tallestId].height), 'resize 后要重算（回自然高度）').toBe(
      Math.round(natural[tallestId].height),
    )
  })
})

test.describe('扁平容器响应式（契约 §5.1.3 / §8.4-7）', () => {
  test('宽栏每条记录一列并排；拖窄 ⇒ 每条一块纵排；拖宽恢复', async ({ page }) => {
    const card = panelCard({
      panels: { left: [panel('panel-1', { name: '背包', showNames: false, items: ['2.4'] })], right: [] },
    })
    const bag = [
      { id: 'id_1', '2.4.1': '旅行干粮', '2.4.2': 3 },
      { id: 'id_2', '2.4.1': '生锈匕首', '2.4.2': 1 },
      { id: 'id_3', '2.4.1': '银币袋', '2.4.2': 12 },
    ]
    await openPlay(page, card, { tree: { 2.4: bag } })

    const layout = page.locator('[data-panel-layout]')
    await expect(layout, '默认宽栏 = columns').toHaveAttribute('data-panel-layout', 'columns')
    const columnTops = await page
      .locator('[data-panel-record]')
      .evaluateAll((records) => records.map((record) => Math.round(record.getBoundingClientRect().top)))
    expect(new Set(columnTops).size, '宽态所有记录列在同一行').toBe(1)

    await dragPlayerSplitter(page, 'left', -900)
    await expect(layout, '窄栏 = stacked').toHaveAttribute('data-panel-layout', 'stacked')
    const stackedTops = await page
      .locator('[data-panel-record]')
      .evaluateAll((records) => records.map((record) => record.getBoundingClientRect().top))
    expect(stackedTops[0]).toBeLessThan(stackedTops[1])
    expect(stackedTops[1]).toBeLessThan(stackedTops[2])
    expect(await widthOf(page, CENTER), '拖窄时中栏仍然 ≥480').toBeGreaterThanOrEqual(480)

    await dragPlayerSplitter(page, 'left', 900)
    await expect(layout, '拖宽回来恢复 columns').toHaveAttribute('data-panel-layout', 'columns')
  })

  test('窄栏里长文本正常折行：不截断、不横向滚、不超出视口', async ({ page }) => {
    const card = panelCard({
      panels: { left: [panel('panel-1', { name: '背包', showNames: false, items: ['2.4'] })], right: [] },
    })
    const longText = '一整包用油纸包好的旅行干粮和一小袋盐再加上一卷备用弓弦'
    const bag = [{ id: 'id_1', '2.4.1': longText, '2.4.2': 1 }]
    await openPlay(page, card, { tree: { 2.4: bag } })

    await expect(page.locator('[data-panel-layout]')).toHaveAttribute('data-panel-layout', 'stacked')
    const reading = await page.evaluate(`(() => {
      const record = document.querySelector('[data-panel-record]')
      const field = document.querySelector('[data-panel-field]')
      const style = getComputedStyle(record)
      const fieldStyle = getComputedStyle(field)
      return {
        recordWidth: record.getBoundingClientRect().width,
        recordScrollWidth: record.scrollWidth,
        recordWhiteSpace: style.whiteSpace,
        fieldWhiteSpace: fieldStyle.whiteSpace,
        fieldHeight: field.getBoundingClientRect().height,
        sideWidth: document.querySelector(${JSON.stringify(side('left'))}).getBoundingClientRect().width,
      }
    })()`)
    expect(
      reading.recordWhiteSpace === 'normal' || reading.fieldWhiteSpace === 'normal',
      '块内正常折行',
    ).toBe(true)
    expect(reading.fieldHeight, '长文本被折成多行').toBeGreaterThan(24)
    expect(reading.recordScrollWidth, '不横向滚动').toBeLessThanOrEqual(reading.recordWidth + 1)
    expect(reading.recordWidth, '块不超出侧栏').toBeLessThanOrEqual(reading.sideWidth + 1)
    expectClean(await page.evaluate(PROBE))
  })
})

test.describe('中栏原行为不变（契约 §5.1 / §8.4-3）', () => {
  test('输入 / 发送 / 停止 / 调试开关 / 故事流都在；跑一回合仍然正常，面板不参与', async ({ page }) => {
    const card = sampleCard()
    await openPlay(page, card)

    await expect(page.locator('[data-action-input]')).toBeVisible()
    await expect(page.locator('[data-send]')).toBeVisible()
    await expect(page.locator('[data-debug-toggle]')).toBeVisible()
    await expect(page.locator('[data-line="narration"]')).toHaveCount(1)

    await page.locator('[data-debug-toggle]').click()
    await expect(page.locator('[data-debug-toggle]')).toHaveAttribute('data-on', 'true')

    await page.locator('[data-action-input]').fill('act one')
    await page.locator('[data-send]').click()
    await expect(page.locator('[data-turn]')).toHaveText('1', { timeout: 15_000 })
    await expect(page.locator('[data-line="narration"]').last()).toHaveText(narrationOf(1, 'act one'))
    await expect(page.locator('[data-stop]')).toHaveCount(0)

    // 面板还在（只读展示，不参与状态写入）
    await expect(page.locator(block('panel-2'))).toBeVisible()
    await expect(page.locator(block('panel-3'))).toBeVisible()
  })
})
