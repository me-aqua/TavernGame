/**
 * 阶段 7 · 显示面板 · 编辑器 e2e —— 第 2 关判据。
 *
 * 契约：`.team/leader/2026-12-01/显示面板-契约.md` §4（编辑端 UI）、§7（UI 钩子）、§8.3（编辑器判据）、
 * §8.5（输入框聚焦样式）、§9（小项）。
 *
 * 钩子（契约 §7 + 本文件补的同一前缀钩子；实现照此挂）：
 *   `[data-panel-list="left|right"]` · `[data-panel-add]` · `[data-panel-id]` · `[data-panel-index]` ·
 *   `[data-panel-selected="true"]` · `[data-panel-count="left|right|total"]` · `[data-panel-drag]` ·
 *   `[data-panel-remove]` · `[data-panel-remove-confirm]` · `[data-panel-drop-caret]` ·
 *   `[data-panel-form]` · `[data-panel-name]` · `[data-panel-show-names]` · `[data-panel-preview]` ·
 *   `[data-panel-include]`（`data-state="N|C|E"`）。
 * 本文件补的三个：
 *   · `[data-panel-preview] [data-panel-title]` —— 预览头（空名字回退「面板」）；
 *   · `[data-panel-rename]` / `[data-panel-add]` / `[data-panel-remove]` **不许出现在表单里**（负控）。
 *
 * 三条约定：找元素只用 `data-*`；编辑只改草稿 ⇒「刷新后还在」一律先保存再刷新；
 * 不把面板行文字钉成某一种排版 —— 序号 / 名字 / × 各用各自的钩子。
 */
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, test } from '@playwright/test'
import {
  APP_PATH,
  boot,
  KEYS,
  makeSave,
  MOCK_PRESET,
  readRaw,
  readStorage,
  route,
  saveCard,
} from './support/app.js'
import { dragRow, dropDrag, endDrag, hoverDrag, startDrag } from './support/drag-gestures.js'
import { panel, panelCard } from '../tests/support/panels-fixtures.js'

const HERE = dirname(fileURLToPath(import.meta.url))
const SAMPLE_PATH = join(HERE, '..', 'src', 'data', 'sample-card.json')

/** 样例卡资产（进编辑器时换成运行时不透明 id；结构与 panels 一个字节不动） */
function sampleCardAsset() {
  return { ...JSON.parse(readFileSync(SAMPLE_PATH, 'utf8')), id: 'c-sample', name: '晨风镇' }
}

const list = (side) => `[data-panel-list="${side}"]`
const panelRow = (id) => `[data-panel-id="${id}"]`
const include = (code) => `[data-panel-include="${code}"]`
const countOf = (side) => `[data-panel-count="${side}"]`
const form = '[data-panel-form]'
const nameInput = `${form} [data-panel-name]`
const showNames = `${form} [data-panel-show-names]`
const preview = `${form} [data-panel-preview]`

/** 可拖的面板行：契约只钉钩子，不钉它挂在行容器还是行内某处 */
const dragSource = (id) =>
  `${panelRow(id)}[data-panel-drag], ${panelRow(id)} [data-panel-drag], [data-panel-drag]:has(${panelRow(id)})`

async function openEditor(page, card = panelCard()) {
  await boot(page, {
    storage: { [KEYS.cards]: [card], [KEYS.presets]: [MOCK_PRESET] },
    hash: route.edit(card.id),
  })
  await expect(page.locator('[data-page="editor"]')).toBeVisible()
  await expect(page.locator('[data-workflow-strip]')).toBeVisible()
}

/** 某张表里的面板 id，按 DOM 顺序 */
async function panelIds(page, side) {
  return page
    .locator(`${list(side)} [data-panel-id]`)
    .evaluateAll((rows) => rows.map((row) => row.getAttribute('data-panel-id')))
}

/** 某张表里的序号（显示层 1..n） */
async function panelIndexes(page, side) {
  return page
    .locator(`${list(side)} [data-panel-index]`)
    .evaluateAll((rows) => rows.map((row) => row.textContent.trim()))
}

/** 勾选按钮现在是什么态（N / C / E） */
async function includeState(page, code) {
  return page.locator(include(code)).getAttribute('data-state')
}

/** 盘上这张卡的面板表 */
async function storedPanels(page) {
  const card = (await readStorage(page, KEYS.cards)).find((item) => item.id === 'c-panels')
  return card?.panels
}

test.describe('细条上下对半：两个独立面板列表（契约 §4.1 / §8.3-1/5）', () => {
  test('样例卡：左 1 块 / 右 3 块，序号每表独立，每行都有 ×，列表在下半区', async ({ page }) => {
    await openEditor(page, sampleCardAsset())

    await expect(page.locator(`${list('left')}`), '左面板列表').toBeVisible()
    await expect(page.locator(`${list('right')}`), '右面板列表').toBeVisible()
    expect(await panelIds(page, 'left')).toEqual(['panel-1'])
    expect(await panelIds(page, 'right')).toEqual(['panel-2', 'panel-4', 'panel-3'])
    expect(await panelIndexes(page, 'left'), '序号每表各自 1..n').toEqual(['1'])
    expect(await panelIndexes(page, 'right')).toEqual(['1', '2', '3'])

    await expect(page.locator(countOf('left'))).toContainText('1')
    await expect(page.locator(countOf('right'))).toContainText('3')
    await expect(page.locator(countOf('total'))).toContainText('4')

    // 每一行都有 ×，不只是所选行
    await expect(page.locator('[data-panel-remove]'), '四块面板 ⇒ 四颗 ×').toHaveCount(4)
    for (const id of ['panel-1', 'panel-2', 'panel-4', 'panel-3']) {
      await expect(page.locator(`${panelRow(id)} [data-panel-remove]`), `${id} 行要有 ×`).toHaveCount(1)
    }
    // 面板行 = 序号 + 名字，名字里不带序号
    await expect(page.locator(panelRow('panel-1'))).toContainText('地图')
    await expect(page.locator(panelRow('panel-2'))).toContainText('时间')
    await expect(page.locator(panelRow('panel-4'))).toContainText('玩家')
    await expect(page.locator(panelRow('panel-3'))).toContainText('场景中的角色')

    // 下半区在节点列表下方（细条上下对半）
    const geometry = await page.evaluate(`(() => {
      const nodeRows = [...document.querySelectorAll('[data-workflow-strip] [data-node-id]')]
      const panels = document.querySelector(${JSON.stringify(list('left'))})
      return {
        nodesBottom: Math.max(...nodeRows.map((row) => row.getBoundingClientRect().bottom)),
        panelTop: panels.getBoundingClientRect().top,
      }
    })()`)
    expect(geometry.panelTop, '面板列表要在节点列表下面').toBeGreaterThanOrEqual(geometry.nodesBottom - 1)
  })

  test('每张表自己的 ＋：右表满 5 块时禁用，左表不受影响；新增默认字段与自动选中', async ({ page }) => {
    await openEditor(page, panelCard())
    await expect(page.locator('[data-panel-add="left"]')).toBeEnabled()
    await expect(page.locator('[data-panel-add="right"]')).toBeEnabled()

    for (let index = 0; index < 4; index += 1) {
      await page.locator('[data-panel-add="right"]').click()
    }
    expect(await panelIds(page, 'right'), '默认 1 块 + 新增 4 块 = 5').toEqual([
      'panel-2',
      'panel-3',
      'panel-4',
      'panel-5',
      'panel-6',
    ])
    await expect(page.locator('[data-panel-add="right"]'), '该表满 5 ⇒ 该 ＋ disabled').toBeDisabled()
    await expect(page.locator('[data-panel-add="left"]'), '另一张表不受影响').toBeEnabled()
    await expect(page.locator(nameInput), '新增后自动选中').toHaveValue(/面板\s*6/)
    await expect(page.locator('[data-panel-selected="true"]')).toHaveCount(1)

    await page.locator('[data-panel-add="left"]').click()
    expect(await panelIds(page, 'left')).toEqual(['panel-1', 'panel-7'])
  })

  test('× 删除：先确认；取消不动；删当前选中 ⇒ 先选同表前一个，没有就后一个，再没有清空', async ({
    page,
  }) => {
    const card = panelCard({
      panels: {
        left: [panel('panel-1', { name: '一' }), panel('panel-2', { name: '二' })],
        right: [panel('panel-3', { name: '三' })],
      },
    })
    await openEditor(page, card)
    await expect(page.locator('[data-panel-remove]')).toHaveCount(3)

    await page.locator(panelRow('panel-1')).click()
    await page.locator(`${panelRow('panel-1')} [data-panel-remove]`).click()
    const confirm = page.locator('[data-panel-remove-confirm]')
    await expect(confirm, '删除前先走确认层').toBeVisible()
    await page.locator('[data-panel-remove-confirm] [data-confirm-cancel]').click()
    await expect(confirm).toHaveCount(0)
    expect(await panelIds(page, 'left'), '取消 ⇒ 一块都不少').toEqual(['panel-1', 'panel-2'])

    await page.locator(`${panelRow('panel-1')} [data-panel-remove]`).click()
    await page.locator('[data-panel-remove-confirm] [data-confirm-ok]').click()
    expect(await panelIds(page, 'left')).toEqual(['panel-2'])
    await expect(page.locator('[data-panel-selected="true"]'), '删当前 ⇒ 选中后一个').toHaveCount(1)
    await expect(page.locator(nameInput)).toHaveValue('二')

    await page.locator(`${panelRow('panel-2')} [data-panel-remove]`).click()
    await page.locator('[data-panel-remove-confirm] [data-confirm-ok]').click()
    expect(await panelIds(page, 'left')).toEqual([])
    await expect(page.locator('[data-panel-selected="true"]'), '同表没得选 ⇒ 清空').toHaveCount(0)
    await expect(page.locator(form), '没有选中面板 ⇒ 中栏回别的表单 / 空态').toHaveCount(0)
  })
})

test.describe('面板表单与三态勾选（契约 §4.2 / §4.3 / §8.3-2/3）', () => {
  test('选中面板 ⇒ 中栏是 name / showNames / preview；没有 side / 增删控件；预览用初始值树', async ({
    page,
  }) => {
    await openEditor(page, sampleCardAsset())
    await page.locator(panelRow('panel-1')).click()

    await expect(page.locator(form)).toBeVisible()
    await expect(page.locator(nameInput)).toHaveValue('地图')
    await expect(page.locator(showNames), 'showNames=false').not.toBeChecked()

    // 表单里没有左右 / 增删 / 改名控件（归属由列表决定）
    // 7.5 起表单里多了「筛选」区的三个下拉 —— 负控收窄成「筛选区之外没有下拉」，
    // 量的还是同一件事：没有「左 / 右」这种归属下拉。
    const outsideFilter = await page
      .locator(`${form} select`)
      .evaluateAll(
        (selects) => selects.filter((select) => select.closest('[data-panel-filter]') === null).length,
      )
    expect(outsideFilter, '没有「左 / 右」下拉').toBe(0)
    await expect(page.locator(`${form} [data-panel-side]`)).toHaveCount(0)
    await expect(page.locator(`${form} [data-panel-rename]`), '没有单独的改名控件').toHaveCount(0)
    await expect(page.locator(`${form} [data-panel-add]`)).toHaveCount(0)
    await expect(page.locator(`${form} [data-panel-remove]`)).toHaveCount(0)

    // 预览就是 §3 渲染器：卡编辑器用 initialTreeOf（样例卡初值）
    await expect(page.locator(preview)).toBeVisible()
    for (const text of ['晨风镇', '醉猫旅店', '旅店前台', '可爱猫娘明石经营的旅店']) {
      await expect(page.locator(preview), `预览要显示初始值「${text}」`).toContainText(text)
    }
    await expect(page.locator(preview), '数组不显示序号').not.toContainText('#1')

    await page.locator(panelRow('panel-3')).click()
    await expect(page.locator(nameInput)).toHaveValue('场景中的角色')
    await expect(page.locator(showNames), 'showNames=true').toBeChecked()
    for (const text of ['明石', '女', '25']) {
      await expect(page.locator(preview), `预览要显示「${text}」`).toContainText(text)
    }
    await expect(page.locator(preview)).not.toContainText('#1')
  })

  test('showNames 勾选框：主题强调色、不被拉伸、在标签左边（浅色 / 深色都成立）', async ({ page }) => {
    /** 勾选框的计算样式 + 与可见标签的几何；accent 用根 token 的解析值（两套主题各自成立） */
    async function readCheckbox() {
      return page.evaluate(`(() => {
        const element = document.querySelector('[data-panel-show-names]')
        if (!element) return { missing: 'data-panel-show-names' }
        const resolve = (name) => {
          const probe = document.createElement('span')
          probe.style.color = getComputedStyle(document.documentElement).getPropertyValue(name).trim()
          document.body.appendChild(probe)
          const value = getComputedStyle(probe).color
          probe.remove()
          return value
        }
        const style = getComputedStyle(element)
        const label = element.closest('label')?.querySelector('.field-label')
        const box = element.getBoundingClientRect()
        const labelBox = label?.getBoundingClientRect() ?? null
        return {
          accent: resolve('--accent'),
          accentColor: style.accentColor,
          flexGrow: style.flexGrow,
          flexShrink: style.flexShrink,
          width: parseFloat(style.width),
          checkbox: { left: box.left, right: box.right },
          label:
            labelBox === null
              ? null
              : { left: labelBox.left, right: labelBox.right, text: label.textContent.trim() },
        }
      })()`)
    }

    /** 三条判据：强调色跟主题 token、没被 flex 拉宽、标签在右边且间距 > 0 */
    function expectCheckboxStyle(reading, theme) {
      expect(reading.missing, 'showNames 勾选框不存在').toBeUndefined()
      expect(
        reading.accentColor,
        `${theme}：accent-color ${reading.accentColor} 不是 --accent ${reading.accent}（flex ${reading.flexGrow}/${reading.flexShrink}，宽 ${reading.width}px）`,
      ).toBe(reading.accent)
      const leftSized =
        (reading.flexGrow === '0' && reading.flexShrink === '0') || Math.round(reading.width) === 16
      expect(
        leftSized,
        `${theme}：勾选框被拉伸（flex ${reading.flexGrow}/${reading.flexShrink}，宽 ${reading.width}px）`,
      ).toBe(true)
      expect(reading.label, `${theme}：勾选框旁边没有可见标签`).not.toBeNull()
      expect(reading.label.text.length, `${theme}：标签文字为空`).toBeGreaterThan(0)
      expect(reading.label.left, `${theme}：标签不在勾选框右边`).toBeGreaterThan(reading.checkbox.left)
      expect(
        reading.label.left - reading.checkbox.right,
        `${theme}：勾选框与标签之间的间距不是正的`,
      ).toBeGreaterThan(0)
    }

    await openEditor(page, panelCard())
    await page.locator(panelRow('panel-1')).click()
    await expect(page.locator(showNames)).toBeVisible()
    const light = await readCheckbox()
    expectCheckboxStyle(light, '浅色')

    // 深色主题：token 换一套，判据必须跟着 token 走（不是钉死一个色号）
    await page.evaluate(`(() => {
      const key = ${JSON.stringify(KEYS.settings)}
      const settings = JSON.parse(window.localStorage.getItem(key) ?? '{}')
      window.localStorage.setItem(key, JSON.stringify({ ...settings, theme: 'dark' }))
    })()`)
    await page.reload()
    await expect(page.locator('[data-page="editor"]')).toBeVisible()
    await page.locator(panelRow('panel-1')).click()
    await expect(page.locator(showNames)).toBeVisible()
    const dark = await readCheckbox()
    expectCheckboxStyle(dark, '深色')
    expect(dark.accent, '深色主题的 --accent 应与浅色不同（否则这段没真的换主题）').not.toBe(light.accent)
  })

  test('存档编辑器：面板结构锁死（没有增删 / 拖拽），预览读 save.tree 而不是初值', async ({ page }) => {
    const card = panelCard()
    const save = makeSave(card)
    const seeded = { ...save, tree: { ...save.tree, 1.2: '晴' } }
    await boot(page, {
      storage: { [KEYS.cards]: [card], [KEYS.saves]: [seeded], [KEYS.presets]: [MOCK_PRESET] },
      hash: route.editSave('s1'),
    })
    await expect(page.locator('[data-page="editor"]')).toBeVisible()
    await expect(page.locator(list('left'))).toBeVisible()
    await expect(page.locator('[data-panel-add]'), '存档编辑器不渲染增删').toHaveCount(0)
    await expect(page.locator('[data-panel-remove]'), '存档编辑器不渲染 ×').toHaveCount(0)
    await expect(page.locator('[data-panel-drag]'), '存档编辑器不渲染跨表拖拽').toHaveCount(0)

    await page.locator(panelRow('panel-1')).click()
    await expect(page.locator(form)).toBeVisible()
    await expect(page.locator(nameInput)).toHaveValue('世界')
    await expect(page.locator(preview), '存档编辑器的预览用当前 save.tree').toContainText('晴')
    await expect(page.locator(preview), '不拿卡初值当预览').not.toContainText('雨')

    await page.locator(nameInput).fill('世界面板')
    await saveCard(page)
    await page.reload()
    await expect(page.locator('[data-page="editor"]')).toBeVisible()
    await page.locator(panelRow('panel-1')).click()
    await expect(page.locator(nameInput), '存档编辑器仍可改面板字段，保存刷新后还在').toHaveValue('世界面板')
  })

  test('面板模式：左栏是 N/C/E 勾选、没有读写眼睛；初始态按 items 现算', async ({ page }) => {
    await openEditor(page, sampleCardAsset())
    await page.locator('[data-node-id="time"]').click()
    await expect(page.locator('[data-col="left"] [data-eyes]'), '面板选中前有读写眼睛').not.toHaveCount(0)

    await page.locator(panelRow('panel-1')).click()
    await expect(page.locator('[data-col="left"] [data-eyes]'), '面板模式没有读写眼睛').toHaveCount(0)
    expect(await includeState(page, '1.1.2.2.0'), 'items 里的场景键 E').toBe('E')
    expect(await includeState(page, '1.1.2.1'), 'items 里的地点描述 E').toBe('E')
    expect(await includeState(page, '1.1.2'), '祖先容器 N（键链 C 不算容器选中）').toBe('N')
    expect(await includeState(page, '1.1.2.2'), '场景容器 N').toBe('N')
    expect(await includeState(page, '1.1'), '区域容器 N').toBe('N')
    expect(await includeState(page, '1.1.0'), '祖先键链 C').toBe('C')
    expect(await includeState(page, '1.1.2.0'), '祖先键链 C').toBe('C')
    expect(await includeState(page, '0'), '无关元素 N').toBe('N')
    expect(await includeState(page, '2.1')).toBe('N')

    // 勾选按钮只切勾选，不丢掉面板表单
    await page.locator(include('2.1')).click()
    expect(await includeState(page, '2.1'), '面板模式下点勾选按钮 = 勾选').toBe('E')
    await expect(page.locator(form), '点勾选按钮不切走面板表单').toBeVisible()

    // 退出面板模式：勾选消失、读写眼睛回来
    await page.locator('[data-node-id="time"]').click()
    await expect(page.locator('[data-panel-include]')).toHaveCount(0)
    await expect(page.locator(form)).toHaveCount(0)
    await expect(page.locator('[data-col="left"] [data-eyes]')).not.toHaveCount(0)
  })

  test('N/C/E 点击矩阵：勾父后代替 C；C ⇒ E；E ⇒ C/N；没有 C ⇒ N', async ({ page }) => {
    const card = panelCard({ panels: { left: [panel('panel-1', { items: [] })], right: [] } })
    await openEditor(page, card)
    await page.locator(panelRow('panel-1')).click()
    expect(await includeState(page, '2')).toBe('N')

    await page.locator(include('2')).click()
    expect(await includeState(page, '2'), 'N ⇒ E').toBe('E')
    expect(await includeState(page, '2.1'), '后代 C').toBe('C')
    expect(await includeState(page, '2.4'), '后代 C').toBe('C')

    await page.locator(include('2.1')).click()
    expect(await includeState(page, '2.1'), 'C ⇒ E').toBe('E')
    await page.locator(include('2.1')).click()
    expect(await includeState(page, '2.1'), 'E ⇒ C（祖先仍覆盖）').toBe('C')
    expect(await includeState(page, '2.1'), '没有 C ⇒ N').not.toBe('N')

    await page.locator(include('2')).click()
    expect(await includeState(page, '2'), 'E ⇒ N').toBe('N')
    expect(await includeState(page, '2.1'), '祖先关掉后回 N').toBe('N')
    expect(await includeState(page, '2.4')).toBe('N')

    // 只勾子项：父保持 N
    await page.locator(include('2.2')).click()
    expect(await includeState(page, '2.2')).toBe('E')
    expect(await includeState(page, '2'), '父项保持 N').toBe('N')

    await saveCard(page)
    expect((await storedPanels(page)).left[0].items, '只落显式 E').toEqual(['2.2'])
  })

  test('祖先键链 C：选深层 1.1.1.2.1 ⇒ 每层键 C、容器 N；点键 C ⇒ E', async ({ page }) => {
    const card = panelCard({ panels: { left: [panel('panel-1', { items: [] })], right: [] } })
    await openEditor(page, card)
    await page.locator(panelRow('panel-1')).click()
    await page.locator(include('1.1.1.2.1')).click()

    for (const code of ['1.1.0', '1.1.1.0', '1.1.1.2.0']) {
      expect(await includeState(page, code), `祖先键 ${code} C`).toBe('C')
    }
    for (const code of ['1.1', '1.1.1', '1.1.1.2']) {
      expect(await includeState(page, code), `容器 ${code} N`).toBe('N')
    }
    await page.locator(include('1.1.1.2.0')).click()
    expect(await includeState(page, '1.1.1.2.0'), '键 C ⇒ E').toBe('E')
    await saveCard(page)
    const items = (await storedPanels(page)).left[0].items
    expect(items, '只落显式 E').toHaveLength(2)
    expect(items).toEqual(expect.arrayContaining(['1.1.1.2.1', '1.1.1.2.0']))
  })

  test('只勾字典键（1.1.0 / 1.1.2.0 / 1.1.2.2.0）⇒ 嵌套键照旧分组、扁平场景按列、空场景落「无」；保存刷新后还在', async ({
    page,
  }) => {
    const card = sampleCardAsset()
    await openEditor(page, card)
    await page.locator(panelRow('panel-1')).click()
    const previewBox = page.locator(preview)
    const emptyScenePlaces = card.state
      .find((element) => element.code === '1')
      .initial['1.1'].flatMap((region) => region['1.1.2'])
      .filter((place) => place['1.1.2.2'].length === 0).length
    expect(emptyScenePlaces, '夹具前提：样例里有空场景字典的地点').toBeGreaterThan(0)

    // 样例「地图」面板原本勾着场景键与地点描述：先全部取消，才叫「只勾键」
    for (const code of ['1.1.2.2.0', '1.1.2.1']) {
      expect(await includeState(page, code), `前提：${code} 原本是 E`).toBe('E')
      await page.locator(include(code)).click()
      expect(await includeState(page, code), `${code} 取消后回 N`).toBe('N')
    }

    await page.locator(include('1.1.0')).click()
    expect(await includeState(page, '1.1.0'), '区域键 N ⇒ E').toBe('E')
    await expect(previewBox.locator('.empty-node'), '只勾区域名不许显示「无」').toHaveCount(0)
    await expect(previewBox.locator('.panel-empty'), '也不许是「未选择显示内容」').toHaveCount(0)
    await expect(previewBox.locator('.group'), '区域至少要形成分组').not.toHaveCount(0)
    const regionText = await previewBox.innerText()
    for (const text of ['晨风镇', '北部森林', '谜之地牢']) {
      expect(regionText, `区域名「${text}」要出现在预览里`).toContain(text)
    }

    await page.locator(include('1.1.2.0')).click()
    expect(await includeState(page, '1.1.2.0'), '地点键 N ⇒ E').toBe('E')
    const placeText = await previewBox.innerText()
    for (const text of ['醉猫旅店', '冒险者协会', '教堂', '辉夜家的豪宅', '地牢一层']) {
      expect(placeText, `地点名「${text}」要出现在预览里`).toContain(text)
    }
    expect(
      (await previewBox.locator('.key-value').allTextContents()).join(' | '),
      '地点名是键值（分组头），不是字段值',
    ).toContain('醉猫旅店')
    await expect(previewBox.locator('[data-panel-field]'), '键值不单独成一行').toHaveCount(0)

    await page.locator(include('1.1.2.2.0')).click()
    expect(await includeState(page, '1.1.2.2.0'), '场景键 N ⇒ E').toBe('E')
    const sceneText = await previewBox.innerText()
    for (const text of ['旅店前台', '醉猫酒馆', '二楼客房', '任务前台', '礼拜厅']) {
      expect(sceneText, `场景名「${text}」要出现在预览里`).toContain(text)
    }
    await expect(previewBox.locator('.panel-node.flat'), '场景键 ⇒ 扁平容器').not.toHaveCount(0)
    await expect(
      previewBox.locator('.panel-node.flat [data-panel-record]'),
      '每条场景一条记录',
    ).not.toHaveCount(0)
    await expect(previewBox.locator('.empty-node'), '空场景字典落「无」（与选场景容器同形）').toHaveCount(
      emptyScenePlaces,
    )
    await expect(previewBox.locator('[data-panel-field]'), '只勾键 ⇒ 没有内容字段').toHaveCount(0)

    // showNames=false（样例原值）只显示键值；打开后键名（区域 / 地点 / 场景）才出现
    await expect(previewBox.locator('.key-name'), '样例面板 showNames=false').toHaveCount(0)
    await page.locator(showNames).check()
    await expect(previewBox.locator('.key-name').first()).toBeVisible()
    const namesShown = (await previewBox.locator('.key-name').allTextContents()).join(' | ')
    expect(namesShown).toContain('区域')
    expect(namesShown).toContain('地点')
    expect(namesShown).toContain('场景')
    for (const text of ['醉猫旅店', '旅店前台']) {
      expect(await previewBox.innerText(), `showNames=true 时键值「${text}」照旧`).toContain(text)
    }
    await page.locator(showNames).uncheck()
    await expect(previewBox.locator('.key-name'), 'showNames=false 只留键值').toHaveCount(0)
    for (const text of ['醉猫旅店', '旅店前台']) {
      expect(await previewBox.innerText(), `showNames=false 时键值「${text}」仍在`).toContain(text)
    }

    await saveCard(page)
    const stored = (await readStorage(page, KEYS.cards)).find((card) => card.id === 'c-sample')
    expect(stored.panels.left[0].items, '只落显式勾选的键').toEqual(['1.1.0', '1.1.2.0', '1.1.2.2.0'])
    expect(stored.panels.left[0].showNames, '关掉勾选框后保存 = false').toBe(false)

    await page.reload()
    await expect(page.locator('[data-page="editor"]')).toBeVisible()
    await page.locator(panelRow('panel-1')).click()
    expect(await includeState(page, '1.1.0'), '刷新后区域键仍是 E').toBe('E')
    expect(await includeState(page, '1.1.2.0'), '刷新后地点键仍是 E').toBe('E')
    expect(await includeState(page, '1.1.2.2.0'), '刷新后场景键仍是 E').toBe('E')
    await expect(previewBox.locator('.empty-node'), '刷新后空场景仍落「无」').toHaveCount(emptyScenePlaces)
    const reloaded = await previewBox.innerText()
    for (const text of ['醉猫旅店', '旅店前台', '任务前台', '礼拜厅']) {
      expect(reloaded, `刷新后「${text}」仍在预览里`).toContain(text)
    }
    await expect(previewBox.locator('[data-panel-field]'), '刷新后键值仍不单独成行').toHaveCount(0)
  })
})

test.describe('增删 / 换序 / 跨表 / 保存（契约 §2.4 / §8.3-4/6/7）', () => {
  test('列表内换序：插入线 2px 语义、序号重算、保存刷新后还在', async ({ page }) => {
    const card = panelCard({
      panels: {
        left: [],
        right: [
          panel('panel-1', { name: '一' }),
          panel('panel-2', { name: '二' }),
          panel('panel-3', { name: '三' }),
        ],
      },
    })
    await openEditor(page, card)

    await startDrag(page, dragSource('panel-3'))
    await hoverDrag(page, panelRow('panel-1'), 'before')
    await expect(page.locator('[data-panel-drop-caret="before"]'), '合法落点要有插入线').toHaveCount(1)
    await dropDrag(page, panelRow('panel-1'), 'before')
    await expect(page.locator('[data-panel-drop-caret]'), '落下后清插入线').toHaveCount(0)
    expect(await panelIds(page, 'right')).toEqual(['panel-3', 'panel-1', 'panel-2'])
    expect(await panelIndexes(page, 'right'), '序号按新顺序重算').toEqual(['1', '2', '3'])

    await saveCard(page)
    expect((await storedPanels(page)).right.map((item) => item.id)).toEqual(['panel-3', 'panel-1', 'panel-2'])
    await page.reload()
    await expect(page.locator('[data-page="editor"]')).toBeVisible()
    expect(await panelIds(page, 'right'), '刷新后换序还在').toEqual(['panel-3', 'panel-1', 'panel-2'])
  })

  test('跨表拖拽：左→右、右→左、空表空白区追加；id / name / items 不变', async ({ page }) => {
    const card = panelCard({
      panels: {
        left: [panel('panel-1', { name: '世界', showNames: false, items: ['1.1', '1.2'] })],
        right: [panel('panel-2', { name: '时间', items: ['0'] })],
      },
    })
    await openEditor(page, card)

    await dragRow(page, dragSource('panel-1'), panelRow('panel-2'), 'before')
    expect(await panelIds(page, 'left')).toEqual([])
    expect(await panelIds(page, 'right')).toEqual(['panel-1', 'panel-2'])

    // 目标表为空：落在列表空白区 = 追加到末尾
    await dragRow(page, dragSource('panel-1'), list('left'), 'after')
    expect(await panelIds(page, 'left'), '空表空白区落点 = 追加').toEqual(['panel-1'])
    expect(await panelIds(page, 'right')).toEqual(['panel-2'])

    await saveCard(page)
    const panels = await storedPanels(page)
    expect(panels.left).toEqual([panel('panel-1', { name: '世界', showNames: false, items: ['1.1', '1.2'] })])
    expect(panels.right).toEqual([panel('panel-2', { name: '时间', items: ['0'] })])

    await page.reload()
    await expect(page.locator('[data-page="editor"]')).toBeVisible()
    expect(await panelIds(page, 'left')).toEqual(['panel-1'])
    expect(await panelIds(page, 'right')).toEqual(['panel-2'])
  })

  test('目标表已有 5 块 ⇒ 跨表拖拽无落点、拒绝；源表不动', async ({ page }) => {
    const card = panelCard({
      panels: {
        left: [panel('panel-1')],
        right: [panel('panel-2'), panel('panel-3'), panel('panel-4'), panel('panel-5'), panel('panel-6')],
      },
    })
    await openEditor(page, card)
    const before = await readRaw(page, KEYS.cards)

    await startDrag(page, dragSource('panel-1'))
    await hoverDrag(page, panelRow('panel-2'), 'before')
    await expect(page.locator('[data-panel-drop-caret]'), '满表不显示落点').toHaveCount(0)
    await endDrag(page)
    expect(await panelIds(page, 'left'), '源表不动').toEqual(['panel-1'])
    expect(await panelIds(page, 'right')).toHaveLength(5)
    expect(await readRaw(page, KEYS.cards), '草稿拒绝时盘上更不许动').toBe(before)
  })

  test('改名 / showNames / 空面板预览：输入即改草稿，保存刷新后还在', async ({ page }) => {
    await openEditor(page, panelCard())
    await page.locator(panelRow('panel-1')).click()

    await page.locator(nameInput).fill('玩家状态')
    await page.locator(showNames).check()
    await expect(page.locator(panelRow('panel-1')), '列表名字跟着草稿').toContainText('玩家状态')

    // 空名字 ⇒ 预览头回退「面板」
    await page.locator(nameInput).fill('')
    await expect(page.locator(`${preview} [data-panel-title]`), '空名字预览头显示「面板」').toHaveText('面板')
    await page.locator(nameInput).fill('玩家状态')

    await saveCard(page)
    await page.reload()
    await expect(page.locator('[data-page="editor"]')).toBeVisible()
    await page.locator(panelRow('panel-1')).click()
    await expect(page.locator(nameInput)).toHaveValue('玩家状态')
    await expect(page.locator(showNames)).toBeChecked()

    // 空面板：items 为空 ⇒ 预览显示「未选择显示内容」
    await page.locator('[data-panel-add="left"]').click()
    await expect(page.locator(nameInput)).toHaveValue(/面板\s*3/)
    await expect(page.locator(preview)).toContainText('未选择显示内容')
  })
})

test.describe('状态树变化联动（契约 §2.5 / §4.4 / §8.3-4）', () => {
  test('删除被面板引用的元素：静默清理、不弹额外对话框；Ctrl+Z 同时恢复状态与面板', async ({ page }) => {
    const card = panelCard({ panels: { left: [panel('panel-1', { items: ['1.2', '2.2'] })], right: [] } })
    await openEditor(page, card)
    await page.locator(panelRow('panel-1')).click()
    expect(await includeState(page, '1.2')).toBe('E')

    // 删除 1.2：先退出面板模式（选节点），再选元素、点 ×；只有元素删除本身的确认层
    await page.locator('[data-node-id="time"]').click()
    await page.locator('[data-state-item="1.2"]').click()
    await page.locator('[data-state-item="1.2"] [data-delete-state]').click()
    await page.locator('[data-confirm] [data-confirm-ok]').click()
    await expect(page.locator('[data-confirm]'), '没有第二个阻塞对话框').toHaveCount(0)
    // 删根层 1.2 之后同层重编号：旧 1.3 氛围 → 1.2、旧 1.4 状态 → 1.3
    await expect(
      page.locator('[data-state-item="1.2"] [data-state-name]'),
      '原来的 1.2 天气已删，1.2 是重编号后的氛围',
    ).toHaveText('氛围')
    await expect(page.locator('[data-state-item="1.2"]')).toHaveCount(1)

    await page.locator(panelRow('panel-1')).click()
    expect(await includeState(page, '1.2'), '被删的 1.2 已从面板项清理（这个 code 现在是别的元素）').not.toBe(
      'E',
    )
    expect(await includeState(page, '2.2'), '别的面板项保留').toBe('E')

    await saveCard(page)
    const stored = (await readStorage(page, KEYS.cards)).find((item) => item.id === 'c-panels')
    expect(stored.panels.left[0].items).toEqual(['2.2'])

    // Ctrl+Z：状态与面板在同一个 updateCard 里 ⇒ 一次撤销两边都回来
    await page.locator('[data-col="middle"]').click({ position: { x: 8, y: 8 } })
    await page.keyboard.press('Control+z')
    await expect(
      page.locator('[data-state-item="1.2"] [data-state-name]'),
      '状态树恢复：1.2 又是天气',
    ).toHaveText('天气')
    await page.locator(panelRow('panel-1')).click()
    expect(await includeState(page, '1.2'), '面板项恢复').toBe('E')
    expect(await includeState(page, '2.2'), '另一个面板项原样').toBe('E')
  })

  test('元素换类型导致 code 移位：面板项跟着重映射；Ctrl+Z 两边一起回', async ({ page }) => {
    const card = panelCard({ panels: { left: [panel('panel-1', { items: ['3.1'] })], right: [] } })
    await openEditor(page, card)
    await page.locator(panelRow('panel-1')).click()
    expect(await includeState(page, '3.1')).toBe('E')

    // 先退出面板模式，再选元素换类型
    await page.locator('[data-node-id="time"]').click()
    await page.locator('[data-state-item="3"]').click()
    await page.locator('[data-col="middle"] [data-field="type"]').selectOption('array')
    if ((await page.locator('[data-confirm]').count()) > 0) {
      await page.locator('[data-confirm] [data-confirm-ok]').click()
    }

    // 字典 → 数组：键 `.0` → 首字段 `.1`，模板字段 `.k` → `.k+1`（阶段 5 矩阵）
    await page.locator(panelRow('panel-1')).click()
    expect(await includeState(page, '3.2'), '3.1 是原字段 ⇒ 映射成 3.2').toBe('E')
    expect(await includeState(page, '3.1'), '3.1 这个 code 现在是旧键元素，不在面板里').not.toBe('E')

    await page.locator('[data-col="middle"]').click({ position: { x: 8, y: 8 } })
    await page.keyboard.press('Control+z')
    await page.locator(panelRow('panel-1')).click()
    expect(await includeState(page, '3.1'), '撤销后旧 code 与面板项一起回来').toBe('E')
  })
})

test.describe('输入框聚焦样式统一（契约 §8.5 / §9）', () => {
  /** 读一个输入框的边框 / 阴影 / 几何；accent 用根 token 的解析值 */
  async function focusReading(page, selector) {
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
      const rect = element.getBoundingClientRect()
      const item = element.closest('.item')
      return {
        borderWidths: [style.borderTopWidth, style.borderRightWidth, style.borderBottomWidth, style.borderLeftWidth]
          .map((value) => parseFloat(value) || 0),
        borderColor: style.borderTopColor,
        boxShadow: style.boxShadow,
        outlineWidth: parseFloat(style.outlineWidth) || 0,
        outlineColor: style.outlineColor,
        rect: { x: rect.x, y: rect.y, width: rect.width, height: rect.height },
        itemBackground: item === null ? null : getComputedStyle(item).backgroundColor,
        accent: resolve('--accent'),
        activeBg: resolve('--active-bg'),
      }
    })()`)
  }

  /** 聚焦视觉 = 2px accent（边框或等效 box-shadow），且几何不抖 */
  function expectAccentFocus(before, after, label) {
    expect(after.missing, `${label}：元素不存在`).toBeUndefined()
    const borderIsAccent =
      after.borderWidths.every((width) => width === 2) && after.borderColor === after.accent
    const shadowIsAccent =
      after.boxShadow !== 'none' &&
      after.boxShadow.includes('2px') &&
      after.accent.match(/\d+/g).every((value) => after.boxShadow.includes(value))
    expect(
      borderIsAccent || shadowIsAccent,
      `${label}：聚焦视觉既不是 2px accent 边框，也不是等效 2px accent 阴影（边框 ${after.borderWidths.join('/')} ${after.borderColor}；阴影 ${after.boxShadow}）`,
    ).toBe(true)
    for (const key of ['x', 'y', 'width', 'height']) {
      expect(
        Math.abs(after.rect[key] - before.rect[key]),
        `${label}：聚焦引起 ${key} 跳动`,
      ).toBeLessThanOrEqual(1)
    }
    return { borderIsAccent, borderWidths: after.borderWidths, borderColor: after.borderColor }
  }

  test('改名输入框 / 节点重试输入框 / 面板名字输入框：同一条 2px accent，不抖布局', async ({ page }) => {
    await boot(page, {
      storage: { [KEYS.cards]: [panelCard()], [KEYS.presets]: [MOCK_PRESET] },
      hash: route.home,
    })
    await expect(page.locator('[data-page="home"]')).toBeVisible()

    // ① 首页改名输入框（先选中行，验「改名中不要深底」）
    await page.locator('[data-card-id]').first().click()
    await page.locator('[data-card-rename]').first().click()
    const renameInput = '[data-rename-input]'
    const renameBefore = await focusReading(page, renameInput)
    await page.locator(renameInput).click()
    const renameAfter = await focusReading(page, renameInput)
    const rename = expectAccentFocus(renameBefore, renameAfter, '改名输入框')
    expect(renameAfter.itemBackground, '改名中的行不要选中深底').not.toBe(renameAfter.activeBg)

    // ② 节点重试次数输入框（编辑器）
    await page.goto(`${APP_PATH}${route.edit('c-panels')}`)
    await expect(page.locator('[data-page="editor"]')).toBeVisible()
    await page.locator('[data-node-id="time"]').click()
    const retryInput = '[data-node-retry]'
    const retryBefore = await focusReading(page, retryInput)
    await page.locator(retryInput).click()
    const retryAfter = await focusReading(page, retryInput)
    const retry = expectAccentFocus(retryBefore, retryAfter, '节点重试次数输入框')

    // ③ 面板名字输入框
    await page.locator('[data-panel-id="panel-1"]').click()
    const panelBefore = await focusReading(page, nameInput)
    await page.locator(nameInput).click()
    const panelAfter = await focusReading(page, nameInput)
    const panel = expectAccentFocus(panelBefore, panelAfter, '面板名字输入框')

    // 三个输入框用的是同一条规则
    expect(panel.borderIsAccent, '三处都要落到同一种 2px accent 视觉').toBe(rename.borderIsAccent)
    expect(panel.borderIsAccent).toBe(retry.borderIsAccent)
    expect(panel.borderColor).toBe(rename.borderColor)
    expect(panel.borderColor).toBe(retry.borderColor)
  })
})
