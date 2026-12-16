/**
 * 本机配图 · 卡片编辑器的独立「生图节点」入口（2026-12-16 第 2 关 e2e）。
 *
 * 契约：`.team/test/2026-12-16/契约与测试.md` §1。
 * 入口是工作流细条标题与「+」之间的图片符号按钮，不是链上的第五个节点：
 *   · 旧卡（没有 `imageNode`）也看得到这个入口；
 *   · 点开中栏是独立的配置（预设 / 重试 / 历史回合 / 只读状态树 / 提示词）；
 *   · 它没有写眼睛、不写状态；保存落 `card.imageNode`，`chain` 一个元素都不多；
 *   · 模型预设仍走本机映射 `tg2.nodeModels[cardId][IMAGE_NODE_ID]`，不写进卡。
 */
import { expect, test } from '@playwright/test'
import {
  boot,
  IMAGE_NODE_ID,
  KEYS,
  makeCard,
  makeImageNode,
  makeNode,
  MOCK_PRESET,
  MOCK_PRESET_B,
  promptRead,
  readStorage,
  route,
  saveCard,
  withPreInjection,
} from './support/app.js'

const CARD_ID = 'c-image'
const STRIP = '[data-workflow-strip]'

/** 一张四个链节点都“有读有写”的基线卡：保存不弹警告，干扰不到生图节点的判据 */
function chainOf() {
  return [
    makeNode('time', 'time', { reads: ['pr1'], writable: ['0'] }),
    makeNode('check', 'normal', { reads: ['1'], writable: ['2'] }),
    makeNode('extra', 'normal', { reads: ['pr1'], writable: ['1'] }),
    makeNode('output', 'output', {
      reads: ['pr1'],
      readsUpstream: ['check', 'extra'],
      historyTurns: 3,
    }),
  ]
}

function baseCard({ imageNode = undefined } = {}) {
  const card = withPreInjection({ ...makeCard(), id: CARD_ID, chain: chainOf() })
  return imageNode === undefined ? card : { ...card, imageNode }
}

function seedCard(card) {
  return {
    [KEYS.cards]: [card],
    [KEYS.presets]: [MOCK_PRESET, MOCK_PRESET_B],
    [KEYS.nodeModels]: {
      [CARD_ID]: {
        time: MOCK_PRESET.id,
        check: MOCK_PRESET.id,
        extra: MOCK_PRESET.id,
        output: MOCK_PRESET.id,
        [IMAGE_NODE_ID]: MOCK_PRESET.id,
      },
    },
  }
}

async function openEditor(page, card) {
  await boot(page, { hash: route.edit(CARD_ID), storage: seedCard(card) })
  await expect(page.locator('[data-page="editor"]')).toBeVisible()
  await expect(page.locator('[data-node-id="output"]')).toBeVisible()
}

test.describe('生图节点入口：细条上的图片按钮', () => {
  test('没有 imageNode 的旧卡也有入口；按钮在「工作流」标题与 + 之间，不在节点行里', async ({ page }) => {
    await openEditor(page, baseCard())
    const button = page.locator(`${STRIP} [data-image-node]`)
    await expect(button, '旧卡也要能配置生图节点').toHaveCount(1)
    await expect(button).toBeVisible()
    await expect(page.locator(`${STRIP} [data-node-id]`)).toHaveCount(4)

    const placed = await page.evaluate(`(() => {
      const strip = document.querySelector('[data-workflow-strip]')
      const title = strip.querySelector('[data-panel-title]')
      const image = strip.querySelector('[data-image-node]')
      const add = strip.querySelector('[data-node-add]')
      if (!title || !image || !add) return false
      const following = (left, right) =>
        Boolean(left.compareDocumentPosition(right) & Node.DOCUMENT_POSITION_FOLLOWING)
      return following(title, image) && following(image, add)
    })()`)
    expect(placed, '图片按钮必须在「工作流」标题之后、+ 之前').toBe(true)
  })

  test('点开是独立配置：预设 / 重试 / 历史回合 / 提示词；没有写眼睛', async ({ page }) => {
    const card = baseCard({
      imageNode: makeImageNode({ reads: ['1'], historyTurns: 2, retryCount: 1 }),
    })
    await openEditor(page, card)
    await page.locator(`${STRIP} [data-image-node]`).click()

    await expect(page.locator('[data-image-config]')).toBeVisible()
    await expect(page.locator('[data-image-preset]')).toHaveValue(MOCK_PRESET.id)
    await expect(page.locator('[data-image-retry]')).toHaveValue('1')
    await expect(page.locator('[data-image-history]')).toHaveValue('2')
    await expect(page.locator('[data-image-prompt]')).toHaveValue('IMAGE_PROMPT')

    await expect(page.locator('[data-col="left"] [data-eyes="write"]')).toHaveCount(0)
    await expect(page.locator('[data-col="left"] [data-eyes="read"]').first()).toBeVisible()
    // 它不在链里：节点行仍是 4 个
    await expect(page.locator(`${STRIP} [data-node-id]`)).toHaveCount(4)
  })
})

test.describe('生图节点保存：写卡不写链、模型预设走本机映射', () => {
  test('编辑字段 + 勾只读状态树 + 换预设 → 保存：card.imageNode / tg2.nodeModels 都对', async ({ page }) => {
    const card = baseCard({
      imageNode: makeImageNode({ reads: ['1'], historyTurns: 1, retryCount: 0 }),
    })
    await openEditor(page, card)
    await page.locator(`${STRIP} [data-image-node]`).click()

    await page.locator('[data-image-history]').fill('3')
    await page.locator('[data-image-history]').blur()
    await page.locator('[data-image-retry]').fill('2')
    await page.locator('[data-image-retry]').blur()
    await page.locator('[data-image-prompt]').fill('IMAGE_NEW_PROMPT')
    await page.locator('[data-image-preset]').selectOption(MOCK_PRESET_B.id)

    // 只读状态树：点「2」读眼睛；写眼睛整块没有
    const readEye = page.locator('[data-col="left"] [data-state-item="2"] [data-eyes="read"]')
    await readEye.click()
    await expect(readEye).toHaveAttribute('data-on', 'true')
    await expect(page.locator('[data-col="left"] [data-eyes="write"]')).toHaveCount(0)

    await saveCard(page)

    const cards = await readStorage(page, KEYS.cards)
    const saved = cards.find((item) => item.id === CARD_ID)
    expect(saved.chain, '生图节点不能混进 chain').toHaveLength(4)
    expect(saved.chain.some((node) => node.id === IMAGE_NODE_ID)).toBe(false)
    expect(saved.imageNode).toMatchObject({
      prompt: 'IMAGE_NEW_PROMPT',
      historyTurns: 3,
      retryCount: 2,
    })
    expect(saved.imageNode.reads).toEqual(expect.arrayContaining(['1', '2']))
    expect('writable' in saved.imageNode, '生图节点不写状态').toBe(false)

    const models = await readStorage(page, KEYS.nodeModels)
    expect(models[CARD_ID][IMAGE_NODE_ID], '预设走现有本机映射，不进卡').toBe(MOCK_PRESET_B.id)
  })

  test('旧卡（没有 imageNode）在编辑器里配置后保存 ⇒ 补出 card.imageNode，chain 不动', async ({ page }) => {
    await openEditor(page, baseCard())
    await page.locator(`${STRIP} [data-image-node]`).click()
    await page.locator('[data-image-history]').fill('2')
    await page.locator('[data-image-history]').blur()
    await page.locator('[data-image-prompt]').fill('OLD_CARD_IMAGE_PROMPT')
    await saveCard(page)

    const cards = await readStorage(page, KEYS.cards)
    const saved = cards.find((item) => item.id === CARD_ID)
    expect(saved.chain).toHaveLength(4)
    expect(saved.imageNode).toMatchObject({
      prompt: 'OLD_CARD_IMAGE_PROMPT',
      historyTurns: 2,
    })
    expect(saved.imageNode.reads).toEqual([])
  })
})

test.describe('生图节点：公共提示词读眼睛与选中态', () => {
  test('选中生图节点：aria-pressed=true，右栏读 / 注入眼睛改 imageNode.reads', async ({ page }) => {
    const card = baseCard({
      imageNode: makeImageNode({ reads: ['1'], historyTurns: 1, retryCount: 0 }),
    })
    await openEditor(page, card)
    const imageButton = page.locator(`${STRIP} [data-image-node]`)
    await expect(imageButton).toHaveAttribute('aria-pressed', 'false')
    await imageButton.click()
    await expect(imageButton).toHaveAttribute('aria-pressed', 'true')

    const readEye = page.locator(promptRead('pr2'))
    await expect(readEye, '选中生图节点后右栏必须有公共提示词读眼睛').toBeVisible()
    await expect(readEye).toHaveAttribute('data-on', 'false')
    await readEye.click()
    await expect(readEye).toHaveAttribute('data-on', 'true')

    const inject = page.locator('[data-prompt-block="pre-inject"] [data-prompt-inject]')
    await expect(inject, '选中生图节点后前置注入块必须有【注入】开关').toBeVisible()
    await expect(inject).toHaveAttribute('data-on', 'false')
    await inject.click()
    await expect(inject).toHaveAttribute('data-on', 'true')

    await saveCard(page)
    const saved = (await readStorage(page, KEYS.cards)).find((item) => item.id === CARD_ID)
    expect(saved.imageNode.reads).toEqual(expect.arrayContaining(['1', 'pr2', 'pre-inject']))
    for (const node of saved.chain) {
      expect(node.reads, `链节点 ${node.id} 的 reads 被生图节点的眼睛改动了`).not.toContain('pr2')
    }
  })

  test('链节点的公共提示词读眼睛照旧：改的是链节点 reads，不是 imageNode.reads', async ({ page }) => {
    const card = baseCard({
      imageNode: makeImageNode({ reads: ['1'], historyTurns: 1, retryCount: 0 }),
    })
    await openEditor(page, card)
    await page.locator(`${STRIP} [data-image-node]`).click()
    await page.locator('[data-node-id="output"]').click()
    const readEye = page.locator(promptRead('pr1'))
    await expect(readEye).toHaveAttribute('data-on', 'true')
    await readEye.click()
    await expect(readEye).toHaveAttribute('data-on', 'false')

    await saveCard(page)
    const saved = (await readStorage(page, KEYS.cards)).find((item) => item.id === CARD_ID)
    expect(saved.chain.find((node) => node.id === 'output').reads).not.toContain('pr1')
    expect(saved.imageNode.reads).toEqual(['1'])
  })
})
