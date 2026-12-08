/**
 * SPEC §5「设置」：**新装的默认模型预设**（老板 2026-11-25 口径）。
 *
 * 口径逐条：`tg2.presets` 这个键不存在（新装）时，设置页写两条**本地**预设，顺序固定：
 *   ① `deepseek-flash`（name = model = `deepseek-flash`，reasoning = medium）
 *   ② `deepseek-v4-pro`（name = model = `deepseek-v4-pro`，reasoning = off）
 * Base URL 都是 `https://api.deepseek.com/v1`，**Key 是空的**（不许预置任何 Key），玩家可改、只存本地。
 * 而且只种一次：删光之后再进来**不许**又长出来（键存在 = 已经不是新装了）。
 *
 * 为什么值得单独一份：这两条是玩家第一次打开就能用的东西，写错了（顺序、name≠model、预置 Key）
 * 界面上看着都正常 —— 只有读盘 + 逐字段断言能钉住。
 */
import { expect, test } from '@playwright/test'
import { boot, KEYS, readRaw, readStorage, route } from './support/app.js'

/** 期望的两条默认预设（顺序 = 界面顺序 = `tg2.presets` 顺序） */
const DEFAULTS = [
  {
    id: 'p-deepseek-flash',
    name: 'deepseek-flash',
    model: 'deepseek-flash',
    reasoning: 'medium',
    streaming: false,
  },
  {
    id: 'p-deepseek-v4-pro',
    name: 'deepseek-v4-pro',
    model: 'deepseek-v4-pro',
    reasoning: 'off',
    streaming: false,
  },
]
const BASE_URL = 'https://api.deepseek.com/v1'

/** 打开设置页（首次打开：不种 `tg2.presets`） */
async function openSettings(page) {
  await boot(page, { hash: route.settings })
  await expect(page.locator('[data-page="settings"]')).toBeVisible()
  await expect(page.locator('[data-preset]')).toHaveCount(DEFAULTS.length)
}

test.describe('新装默认预设', () => {
  test('恰好两条、顺序固定、name = model、思考强度 medium / off、Key 为空', async ({ page }) => {
    await openSettings(page)

    for (const [index, expected] of DEFAULTS.entries()) {
      const preset = page.locator(`[data-preset="${expected.id}"]`)
      await expect(preset, `第 ${index + 1} 条应是 ${expected.id}`).toHaveCount(1)
      await expect(preset.locator('[data-preset-name]')).toHaveValue(expected.name)
      await expect(preset.locator('[data-preset-model]'), 'name 与 model 必须一致').toHaveValue(
        expected.model,
      )
      await expect(preset.locator('[data-preset-baseurl]')).toHaveValue(BASE_URL)
      await expect(preset.locator('[data-preset-reasoning]')).toHaveValue(expected.reasoning)
      // 不许预置 Key：值必须是空串，而且是不回显明文的 password 框
      await expect(preset.locator('[data-preset-key]')).toHaveValue('')
      await expect(preset.locator('[data-preset-key]')).toHaveAttribute('type', 'password')
    }

    // 顺序也钉在盘上（界面顺序跟着它走）
    const stored = await readStorage(page, KEYS.presets)
    expect(stored.map((preset) => preset.id)).toEqual(DEFAULTS.map((preset) => preset.id))
    for (const [index, preset] of stored.entries()) {
      expect(preset.name).toBe(DEFAULTS[index].name)
      expect(preset.model).toBe(DEFAULTS[index].model)
      expect(preset.baseUrl).toBe(BASE_URL)
      expect(preset.reasoning).toBe(DEFAULTS[index].reasoning)
      expect(preset.apiKey, '盘上也不许有预置 Key').toBe('')
      expect(preset.streaming, '新装的默认预设要显式 streaming:false').toBe(DEFAULTS[index].streaming)
    }
  })

  test('再进来一次不会又种一遍（只有两条，不是四条）', async ({ page }) => {
    await openSettings(page)
    await page.reload()
    await expect(page.locator('[data-preset]')).toHaveCount(DEFAULTS.length)
    expect((await readStorage(page, KEYS.presets)).map((preset) => preset.id)).toEqual(
      DEFAULTS.map((preset) => preset.id),
    )
  })
})

/**
 * 流式改成**每条模型预设自己的开关**（2026-12-08 定形）：
 *   · 每条预设第三行、`[data-preset-reasoning]` select 右边一个 `[data-preset-streaming]` 复选框，
 *     带可读 label；新装默认两条都是 `streaming:false`；
 *   · 点它只落盘 `tg2.presets` 里**那一条**，另一条不动；刷新后仍在；再点回 false 也落盘；
 *   · 旧的全局 `[data-setting-streaming]` 已经从设置页移除（`Settings.streaming` 只留给旧预设回退）。
 */
const PRESET_STREAMING = '[data-preset-streaming]'

/** 复选框开 / 关：这一格必须是 `input[type=checkbox]`，状态只认 `checked` */
async function streamingOn(page, presetId) {
  const checkbox = page.locator(`[data-preset="${presetId}"] ${PRESET_STREAMING}`)
  await expect(checkbox).toHaveCount(1)
  await expect(checkbox).toHaveAttribute('type', 'checkbox')
  return checkbox.isChecked()
}

/**
 * 复选框的**可见文案**：`aria-label` 有就用它，否则取包着它的 `<label>` 的文本（去空白）。
 * 评审 P3-2：只判「非空」的话，写成「思考强度」或任意一个字也过 —— 所以下面断言精确文案。
 */
async function streamingLabelOf(page, presetId) {
  const selector = `[data-preset="${presetId}"] ${PRESET_STREAMING}`
  return page.evaluate(`(() => {
    const input = document.querySelector(${JSON.stringify(selector)})
    if (input === null) return ''
    const aria = input.getAttribute('aria-label')
    if (aria !== null && aria.trim() !== '') return aria.trim()
    const label = input.closest('label')
    return label === null ? '' : (label.textContent ?? '').trim()
  })()`)
}

/** 复选框那一行的**精确文案**（文案表 `settings.streaming` 的当前值） */
const STREAMING_LABEL = '流式输出'

/** 一条**旧预设**：没有 `streaming` 这一格 —— 显示值与流式都回退旧全局设置，点一下才写成显式布尔 */
const LEGACY_PRESET = {
  id: 'p-legacy',
  name: 'legacy',
  provider: 'openai-compatible',
  baseUrl: BASE_URL,
  model: 'legacy-model',
  apiKey: '',
  reasoning: 'off',
}

test.describe('流式：每条预设自己的开关', () => {
  test('每条预设一个复选框（默认关、可读 label、在思考强度右边）；全局开关已移除', async ({ page }) => {
    await openSettings(page)

    await expect(page.locator('[data-setting-streaming]'), '全局流式开关应当已移除').toHaveCount(0)

    for (const [index, expected] of DEFAULTS.entries()) {
      const preset = page.locator(`[data-preset="${expected.id}"]`)
      expect(await preset.locator(PRESET_STREAMING).count(), `第 ${index + 1} 条预设没有流式复选框`).toBe(1)
      expect(await streamingOn(page, expected.id), `第 ${index + 1} 条默认应当是关`).toBe(false)
      expect(await streamingLabelOf(page, expected.id), `第 ${index + 1} 条复选框的可见文案不对`).toBe(
        STREAMING_LABEL,
      )

      // 位置：同一个 `.row` 里、思考强度 select 的右边（不是塞进别的行 / 别的列）
      const reasoning = await preset.locator('[data-preset-reasoning]').boundingBox()
      const box = await preset.locator(PRESET_STREAMING).boundingBox()
      expect(reasoning, '推理 select 不可见，量不到位置').not.toBeNull()
      expect(box, '流式复选框不可见，量不到位置').not.toBeNull()
      const centerOf = (r) => r.y + r.height / 2
      expect(
        Math.abs(centerOf(box) - centerOf(reasoning)),
        `第 ${index + 1} 条的流式复选框不在思考强度那一行`,
      ).toBeLessThan(18)
      expect(box.x, `第 ${index + 1} 条的流式复选框没有在思考强度 select 右边`).toBeGreaterThanOrEqual(
        reasoning.x + reasoning.width,
      )
    }

    const stored = await readStorage(page, KEYS.presets)
    for (const [index, preset] of stored.entries()) {
      expect(preset.streaming, `第 ${index + 1} 条盘上的默认值应当是 false`).toBe(false)
    }
  })

  test('点第一条：只写那一条 streaming=true，第二条不动；刷新还在；再点回 false', async ({ page }) => {
    await openSettings(page)
    const first = DEFAULTS[0].id
    const second = DEFAULTS[1].id
    const firstBox = page.locator(`[data-preset="${first}"] ${PRESET_STREAMING}`)
    const secondBox = page.locator(`[data-preset="${second}"] ${PRESET_STREAMING}`)
    // P3-1：负控量**原始字节**（点前 / 点后逐字相同），不是「settings 里有没有 streaming 这个属性」
    const settingsBefore = await readRaw(page, KEYS.settings)

    await expect(firstBox, '第一条预设没有流式复选框').toHaveCount(1)
    await expect(secondBox, '第二条预设没有流式复选框').toHaveCount(1)
    await firstBox.click()
    expect(await streamingOn(page, first), '点一下之后第一条的开关没翻面').toBe(true)
    expect(await streamingOn(page, second), '点第一条把第二条也改了').toBe(false)

    let stored = await readStorage(page, KEYS.presets)
    expect(stored[0].streaming, '开了没落盘').toBe(true)
    expect(stored[1].streaming, '第二条不许跟着变').toBe(false)
    // 全局那一格已经不写：设置页的开关改了落的是预设表，`tg2.settings` 一个字节都不许动
    expect(await readRaw(page, KEYS.settings), '预设开关改写了 tg2.settings').toBe(settingsBefore)

    await page.reload()
    await expect(firstBox, '刷新后第一条的开关没从盘上读回来').toBeChecked()
    await expect(secondBox, '刷新后第二条被第一条带成了开').not.toBeChecked()
    stored = await readStorage(page, KEYS.presets)
    expect(stored[0].streaming).toBe(true)
    expect(stored[1].streaming).toBe(false)

    await firstBox.click()
    expect(await streamingOn(page, first), '再点一下没关掉').toBe(false)
    stored = await readStorage(page, KEYS.presets)
    expect(stored[0].streaming, '关掉没落盘').toBe(false)
    expect(stored[1].streaming, '关第一条不许动第二条').toBe(false)
  })

  test('新建的预设 streaming:false，复选框默认不勾', async ({ page }) => {
    await openSettings(page)
    await page.locator('[data-add-preset]').click()
    await expect(page.locator('[data-preset]')).toHaveCount(DEFAULTS.length + 1)

    const stored = await readStorage(page, KEYS.presets)
    expect(stored).toHaveLength(DEFAULTS.length + 1)
    expect(stored[2].streaming, '新建设置页预设要显式 streaming:false').toBe(false)
    await expect(
      page.locator(`[data-preset="${stored[2].id}"] ${PRESET_STREAMING}`),
      '新建预设的复选框默认应当是关',
    ).not.toBeChecked()
  })

  // 旧预设的显示值 = **回退值**（`Settings.streaming`）。两个方向各一条：
  // 全局 false ⇒ 不勾（这一条），全局 true ⇒ 勾（下一条）。只判一边会漏掉「显示值永远是 false」的错解。
  test('旧预设缺 streaming + 全局 streaming:false ⇒ 复选框不勾', async ({ page }) => {
    await boot(page, {
      hash: route.settings,
      storage: { [KEYS.presets]: [LEGACY_PRESET], [KEYS.settings]: { streaming: false } },
    })
    await expect(page.locator('[data-page="settings"]')).toBeVisible()

    const box = page.locator(`[data-preset="${LEGACY_PRESET.id}"] ${PRESET_STREAMING}`)
    await expect(box, '旧预设也要有这一格复选框').toHaveCount(1)
    await expect(box, '旧预设缺 streaming、全局也是 false，复选框应当是关').not.toBeChecked()
    expect(await streamingLabelOf(page, LEGACY_PRESET.id), '旧预设那一条的文案也要对').toBe(STREAMING_LABEL)
  })

  test('旧预设缺 streaming + 全局 streaming:true ⇒ 复选框显示生效值（勾）；点一下落盘 false、刷新不勾、再点回 true', async ({
    page,
  }) => {
    await boot(page, {
      hash: route.settings,
      storage: { [KEYS.presets]: [LEGACY_PRESET], [KEYS.settings]: { streaming: true } },
    })
    await expect(page.locator('[data-page="settings"]')).toBeVisible()

    const box = page.locator(`[data-preset="${LEGACY_PRESET.id}"] ${PRESET_STREAMING}`)
    await expect(box, '旧预设的回退值是 true，复选框必须显示生效值（勾）').toBeChecked()
    const settingsBefore = await readRaw(page, KEYS.settings)

    await box.click()
    await expect(box, '点一下之后复选框没翻到关').not.toBeChecked()
    let stored = (await readStorage(page, KEYS.presets))[0]
    expect(stored.streaming, '关掉没有落盘成显式 false').toBe(false)
    expect(await readRaw(page, KEYS.settings), '预设开关改写了 tg2.settings').toBe(settingsBefore)

    await page.reload()
    await expect(box, '刷新后没有按盘上的显式 false 显示').not.toBeChecked()
    stored = (await readStorage(page, KEYS.presets))[0]
    expect(stored.streaming).toBe(false)

    await box.click()
    await expect(box, '再点一下没有开回来').toBeChecked()
    stored = (await readStorage(page, KEYS.presets))[0]
    expect(stored.streaming, '重新打开没有落盘成 true').toBe(true)
    expect(await readRaw(page, KEYS.settings), '预设开关改写了 tg2.settings').toBe(settingsBefore)
  })

  test('显式 streaming:false + 全局 streaming:true ⇒ 复选框仍不勾（显式值压过回退）', async ({ page }) => {
    const explicitOff = { ...LEGACY_PRESET, id: 'p-explicit-off', name: 'explicit-off', streaming: false }
    await boot(page, {
      hash: route.settings,
      storage: { [KEYS.presets]: [explicitOff], [KEYS.settings]: { streaming: true } },
    })
    await expect(page.locator('[data-page="settings"]')).toBeVisible()

    await expect(
      page.locator(`[data-preset="${explicitOff.id}"] ${PRESET_STREAMING}`),
      '预设显式写了 false，全局 true 不许把它显示成开',
    ).not.toBeChecked()
  })
})

test.describe('默认预设是可改可删的本地数据', () => {
  test('改 Key 与模型：落盘、刷新后还在，且不会多出第三条', async ({ page }) => {
    await openSettings(page)

    const flash = page.locator(`[data-preset="${DEFAULTS[0].id}"]`)
    await flash.locator('[data-preset-key]').fill('sk-local-only')
    await flash.locator('[data-preset-model]').fill('deepseek-flash-2')
    await flash.locator('[data-preset-reasoning]').selectOption('high')

    const stored = await readStorage(page, KEYS.presets)
    expect(stored).toHaveLength(2)
    expect(stored[0].apiKey).toBe('sk-local-only')
    expect(stored[0].model).toBe('deepseek-flash-2')
    expect(stored[0].reasoning).toBe('high')
    expect(stored[1].apiKey, '改第一条不许动第二条').toBe('')

    await page.reload()
    const again = page.locator(`[data-preset="${DEFAULTS[0].id}"]`)
    await expect(again.locator('[data-preset-key]')).toHaveValue('sk-local-only')
    await expect(again.locator('[data-preset-model]')).toHaveValue('deepseek-flash-2')
    await expect(page.locator('[data-preset]')).toHaveCount(2)
  })

  test('删掉一条：剩下那条还在，刷新也不复原', async ({ page }) => {
    await openSettings(page)
    await page.locator(`[data-preset="${DEFAULTS[0].id}"] [data-delete-preset]`).click()

    await expect(page.locator('[data-preset]')).toHaveCount(1)
    await expect(page.locator(`[data-preset="${DEFAULTS[1].id}"]`)).toHaveCount(1)
    expect((await readStorage(page, KEYS.presets)).map((preset) => preset.id)).toEqual([DEFAULTS[1].id])

    await page.reload()
    await expect(page.locator('[data-preset]')).toHaveCount(1)
  })

  test('两条都删光：不会又长回来（「新装」只发生一次）', async ({ page }) => {
    await openSettings(page)
    await page.locator(`[data-preset="${DEFAULTS[0].id}"] [data-delete-preset]`).click()
    await page.locator(`[data-preset="${DEFAULTS[1].id}"] [data-delete-preset]`).click()
    await expect(page.locator('[data-preset]')).toHaveCount(0)

    await page.reload()
    await expect(page.locator('[data-page="settings"]')).toBeVisible()
    await expect(page.locator('[data-preset]')).toHaveCount(0)
    expect(await readStorage(page, KEYS.presets), '盘上是空表，不是「没有这个键」').toEqual([])
  })
})
