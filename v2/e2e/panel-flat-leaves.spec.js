/**
 * 显示面板 · 字典叶子选中后仍保持扁平容器（场景 bug · 2026-12-06）—— 第 2 关 e2e 判据。
 *
 * 现象（用户截图）：样例卡「地图」面板选场景容器 `1.1.2.2` ⇒ 地点分组里是扁平场景列；
 * 改选它的两个叶子字段 `1.1.2.2.0` + `1.1.2.2.1` ⇒ 每条场景一块、竖排（本判据在修前要红）。
 *
 * 判据：选容器 / 选两个叶子 / **只选场景键** 三次选择的预览 DOM 必须是同一个扁平容器 ——
 * 祖先分组数 / 扁平节点数 / 记录数 / 记录头逐项一致；选两个叶子只列勾中的描述字段，
 * 只选键则每条记录一个内容字段都没有。DOM 钩子与 `panels.spec.js` 同一套：
 * `[data-panel-include]`（`data-state`）、`[data-panel-preview]`、`[data-panel-record]`、`[data-panel-field]`。
 */
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, test } from '@playwright/test'
import { boot, KEYS, MOCK_PRESET, route } from './support/app.js'

const HERE = dirname(fileURLToPath(import.meta.url))
const SAMPLE_PATH = join(HERE, '..', 'src', 'data', 'sample-card.json')

/** 样例卡资产（与玩家第一次打开看到的是同一份） */
function sampleCardAsset() {
  return { ...JSON.parse(readFileSync(SAMPLE_PATH, 'utf8')), id: 'c-sample', name: '晨风镇' }
}

const panelRow = (id) => `[data-panel-id="${id}"]`
const include = (code) => `[data-panel-include="${code}"]`
const preview = '[data-panel-form] [data-panel-preview]'

async function openEditor(page, card) {
  await boot(page, {
    storage: { [KEYS.cards]: [card], [KEYS.presets]: [MOCK_PRESET] },
    hash: route.edit(card.id),
  })
  await expect(page.locator('[data-page="editor"]')).toBeVisible()
}

async function includeState(page, code) {
  return page.locator(include(code)).getAttribute('data-state')
}

/** 预览里场景那一层的布局读数：祖先分组 / 扁平容器 / 记录 / 记录头 / 每条记录的字段数 */
async function sceneLayout(page) {
  return page.locator(preview).evaluate((root) => {
    const flats = [...root.querySelectorAll('.panel-node.flat')]
    const records = flats.flatMap((flat) => [...flat.querySelectorAll('[data-panel-record]')])
    return {
      groups: root.querySelectorAll('.panel-node.group').length,
      flats: flats.length,
      records: records.length,
      keys: records.map((record) => record.querySelector('.key-value')?.textContent.trim()),
      fieldsPerRecord: records.map((record) => record.querySelectorAll('[data-panel-field]').length),
    }
  })
}

test('选场景叶子字段 vs 选场景容器：预览是同一个扁平容器（分组 / 列 / 记录数一致）', async ({ page }) => {
  await openEditor(page, sampleCardAsset())
  await page.locator(panelRow('panel-1')).click()

  // 样例「地图」面板原本勾着场景键 + 地点描述：先全部取消，下面只留场景这一组选择
  for (const code of ['1.1.2.2.0', '1.1.2.1']) {
    expect(await includeState(page, code), `前提：${code} 原本是 E`).toBe('E')
    await page.locator(include(code)).click()
  }

  await page.locator(include('1.1.2.2')).click()
  expect(await includeState(page, '1.1.2.2'), '场景容器 N ⇒ E').toBe('E')
  const byContainer = await sceneLayout(page)
  expect(byContainer.flats, '场景容器是扁平节点').toBeGreaterThan(0)
  expect(byContainer.records, '场景记录数').toBeGreaterThan(0)
  expect(
    byContainer.fieldsPerRecord.every((count) => count === 1),
    '场景每条记录只有描述一个字段',
  ).toBe(true)

  await page.locator(include('1.1.2.2')).click()
  expect(await includeState(page, '1.1.2.2'), '场景容器 E ⇒ N').toBe('N')
  for (const code of ['1.1.2.2.0', '1.1.2.2.1']) {
    await page.locator(include(code)).click()
    expect(await includeState(page, code), `${code} N ⇒ E`).toBe('E')
  }

  const byLeaves = await sceneLayout(page)
  expect(byLeaves.flats, '选叶子仍是同一个扁平容器（不是每条场景一块）').toBe(byContainer.flats)
  expect(byLeaves.records, '场景记录数与选容器一致').toBe(byContainer.records)
  expect(byLeaves.groups, '祖先分组（区域 / 地点）不变；场景不再多一层 group').toBe(byContainer.groups)
  expect(byLeaves.fieldsPerRecord, '只显示勾中的描述字段').toEqual(byContainer.fieldsPerRecord)
  expect(byLeaves.keys, '记录头与选容器一致').toEqual(byContainer.keys)

  // 只勾场景键（不带内容字段）⇒ 仍是同一个扁平容器，每条记录只有键头
  await page.locator(include('1.1.2.2.1')).click()
  expect(await includeState(page, '1.1.2.2.1'), '描述 E ⇒ N').toBe('N')
  expect(await includeState(page, '1.1.2.2.0'), '场景键仍是 E').toBe('E')

  const byKey = await sceneLayout(page)
  expect(byKey.flats, '只勾键仍是扁平容器（不是每条场景一块 group）').toBe(byContainer.flats)
  expect(byKey.records, '场景记录数与选容器一致').toBe(byContainer.records)
  expect(byKey.groups, '祖先分组（区域 / 地点）不变；场景不再多一层 group').toBe(byContainer.groups)
  expect(byKey.keys, '记录头仍是场景名、顺序与选容器一致').toEqual(byContainer.keys)
  expect(byKey.fieldsPerRecord, '只勾键 ⇒ 每条记录没有内容字段').toEqual(
    byContainer.fieldsPerRecord.map(() => 0),
  )
})
