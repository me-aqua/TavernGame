/**
 * 本机配图 slice 2 的对话页闭环（假 sd.cpp，不联网、不启模型）：
 * 点故事 1 的「生图」→ 模拟 provider 返回提示词数组 → POST img_gen → 轮询 → 图写进存档并显示；
 * 失败时显示中文错误、按钮回到「生图」。
 */
import { expect, test } from '@playwright/test'
import {
  boot,
  KEYS,
  makeCard,
  makeSave,
  MOCK_PRESET,
  route,
  turnEvents,
  withImageNode,
  withPreInjection,
} from './support/app.js'

const CARD_ID = 'c-image-gen'
const SAVE_ID = 's-image-gen'
const IMG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='
const IMG2 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAFgwJ/lK5cAAAAAElFTkSuQmCC'
const CORS = {
  'Access-Control-Allow-Origin': 'http://localhost:4176',
  'Access-Control-Allow-Methods': 'POST, GET, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
  'Access-Control-Allow-Private-Network': 'true',
}

function card() {
  return withImageNode(withPreInjection({ ...makeCard(), id: CARD_ID }), {
    reads: ['1'],
    historyTurns: 2,
    retryCount: 0,
    prompt: 'IMAGE_PROMPT',
  })
}

function saveOf(card0) {
  return makeSave(card0, {
    id: SAVE_ID,
    name: 'image generate save',
    turn: 2,
    events: [...turnEvents(1, 'ACT_ONE', 'STORY_ONE'), ...turnEvents(2, 'ACT_TWO', 'STORY_TWO')],
  })
}

async function openPlay(page, save) {
  await boot(page, {
    hash: route.play(CARD_ID, SAVE_ID),
    storage: {
      [KEYS.cards]: [save.cardSnapshot],
      [KEYS.presets]: [MOCK_PRESET],
      [KEYS.saves]: [save],
    },
  })
  await expect(page.locator('[data-page="play"]')).toBeVisible()
  await expect(page.locator('[data-line="narration"]')).toHaveCount(2)
}

test('点「生图」→ mock provider → 假 sd.cpp → 图写进存档并显示', async ({ page }) => {
  const save = saveOf(card())
  await openPlay(page, save)

  let polls = 0
  const loggedPrompts = []
  await page.route('http://127.0.0.1:1235/**', async (request) => {
    loggedPrompts.push(request.request().postData() ?? '')
    return request.fulfill({ status: 204, headers: CORS })
  })
  await page.route('http://127.0.0.1:1234/**', async (request) => {
    const req = request.request()
    if (req.method() === 'OPTIONS') return request.fulfill({ status: 204, headers: CORS })
    if (req.url().endsWith('/sdcpp/v1/img_gen')) {
      return request.fulfill({
        status: 202,
        contentType: 'application/json',
        headers: CORS,
        body: JSON.stringify({ id: 'job-1', status: 'queued' }),
      })
    }
    if (req.url().includes('/sdcpp/v1/jobs/job-1/cancel')) {
      return request.fulfill({ status: 200, contentType: 'application/json', headers: CORS, body: '{}' })
    }
    polls += 1
    if (polls === 1) {
      return request.fulfill({
        status: 200,
        contentType: 'application/json',
        headers: CORS,
        body: JSON.stringify({ id: 'job-1', status: 'queued' }),
      })
    }
    return request.fulfill({
      status: 200,
      contentType: 'application/json',
      headers: CORS,
      body: JSON.stringify({
        id: 'job-1',
        status: 'completed',
        result: { output_format: 'png', images: [{ b64_json: IMG }] },
      }),
    })
  })

  const button = page.locator('[data-image-generate="1"]')
  await button.click()
  await expect(button, '在途时按钮位置逐字「正在生成图片」').toHaveText('正在生成图片')
  await expect(page.locator('img[data-story-image="1"]')).toHaveAttribute(
    'src',
    `data:image/png;base64,${IMG}`,
    { timeout: 10_000 },
  )
  await expect(button, '完成后按钮回到「生图」').toHaveText('生图')
  expect(
    loggedPrompts.some((text) => text.includes('IMAGE_PROMPT')),
    '终端日志没有收到实际 prompt',
  ).toBe(true)

  await page.reload()
  await expect(page.locator('img[data-story-image="1"]')).toHaveCount(1)
})

test('本机服务 500：显示中文错误，按钮回到「生图」', async ({ page }) => {
  const save = saveOf(card())
  await openPlay(page, save)
  await page.route('http://127.0.0.1:1234/**', async (request) => {
    const req = request.request()
    if (req.method() === 'OPTIONS') return request.fulfill({ status: 204, headers: CORS })
    return request.fulfill({ status: 500, contentType: 'text/plain', headers: CORS, body: 'boom' })
  })
  const button = page.locator('[data-image-generate="1"]')
  await button.click()
  await expect(page.locator('[data-error]')).toBeVisible()
  await expect(page.locator('[data-error]')).toContainText(/[\u4e00-\u9fff]/)
  await expect(button).toHaveText('生图')
  await expect(page.locator('[data-line="narration"]')).toHaveCount(2)
})

test('同一故事再次生图：新图替换旧图，不是越攒越多；刷新后也只有新图', async ({ page }) => {
  const save = saveOf(card())
  await openPlay(page, save)

  let submitted = 0
  await page.route('http://127.0.0.1:1234/**', async (request) => {
    const req = request.request()
    if (req.method() === 'OPTIONS') return request.fulfill({ status: 204, headers: CORS })
    if (req.url().endsWith('/sdcpp/v1/img_gen')) {
      submitted += 1
      return request.fulfill({
        status: 202,
        contentType: 'application/json',
        headers: CORS,
        body: JSON.stringify({ id: `job-${submitted}`, status: 'queued' }),
      })
    }
    if (req.url().includes('/cancel')) {
      return request.fulfill({ status: 200, contentType: 'application/json', headers: CORS, body: '{}' })
    }
    const job = req.url().match(/\/jobs\/(job-\d+)$/)?.[1] ?? 'job-1'
    return request.fulfill({
      status: 200,
      contentType: 'application/json',
      headers: CORS,
      body: JSON.stringify({
        id: job,
        status: 'completed',
        result: { output_format: 'png', images: [{ b64_json: job === 'job-1' ? IMG : IMG2 }] },
      }),
    })
  })

  const button = page.locator('[data-image-generate="1"]')
  const images = page.locator('img[data-story-image="1"]')
  await button.click()
  await expect(images).toHaveCount(1)
  await expect(images).toHaveAttribute('src', `data:image/png;base64,${IMG}`)
  await expect(button).toHaveText('生图')

  await button.click()
  await expect(images).toHaveCount(1)
  await expect(images).toHaveAttribute('src', `data:image/png;base64,${IMG2}`)
  await expect(button).toHaveText('生图')

  await page.reload()
  await expect(images).toHaveCount(1)
  await expect(images).toHaveAttribute('src', `data:image/png;base64,${IMG2}`)
})

test('离开对话页（返回）：在途任务调 POST cancel', async ({ page }) => {
  const save = saveOf(card())
  await openPlay(page, save)
  let cancelCalls = 0
  let pollCalls = 0
  await page.route('http://127.0.0.1:1234/**', async (request) => {
    const req = request.request()
    if (req.method() === 'OPTIONS') return request.fulfill({ status: 204, headers: CORS })
    if (req.url().endsWith('/sdcpp/v1/img_gen')) {
      return request.fulfill({
        status: 202,
        contentType: 'application/json',
        headers: CORS,
        body: JSON.stringify({ id: 'job-stuck', status: 'queued' }),
      })
    }
    if (req.url().includes('/sdcpp/v1/jobs/job-stuck/cancel')) {
      cancelCalls += 1
      return request.fulfill({ status: 200, contentType: 'application/json', headers: CORS, body: '{}' })
    }
    pollCalls += 1
    return request.fulfill({
      status: 200,
      contentType: 'application/json',
      headers: CORS,
      body: JSON.stringify({ id: 'job-stuck', status: 'queued' }),
    })
  })
  await page.locator('[data-image-generate="1"]').click()
  await expect(page.locator('[data-image-generate="1"]')).toHaveText('正在生成图片')
  await expect.poll(() => pollCalls, { timeout: 10_000 }).toBeGreaterThan(0)
  await page.locator('[data-back]').click()
  await expect.poll(() => cancelCalls, { timeout: 10_000 }).toBe(1)
  await expect(page.locator('[data-page="home"]')).toBeVisible()
})

test('pagehide（刷新 / 关页）→ 在途任务同样调 POST cancel', async ({ page }) => {
  const save = saveOf(card())
  await openPlay(page, save)
  let cancelCalls = 0
  let pollCalls = 0
  await page.route('http://127.0.0.1:1234/**', async (request) => {
    const req = request.request()
    if (req.method() === 'OPTIONS') return request.fulfill({ status: 204, headers: CORS })
    if (req.url().endsWith('/sdcpp/v1/img_gen')) {
      return request.fulfill({
        status: 202,
        contentType: 'application/json',
        headers: CORS,
        body: JSON.stringify({ id: 'job-unload', status: 'queued' }),
      })
    }
    if (req.url().includes('/sdcpp/v1/jobs/job-unload/cancel')) {
      cancelCalls += 1
      return request.fulfill({ status: 200, contentType: 'application/json', headers: CORS, body: '{}' })
    }
    pollCalls += 1
    return request.fulfill({
      status: 200,
      contentType: 'application/json',
      headers: CORS,
      body: JSON.stringify({ id: 'job-unload', status: 'queued' }),
    })
  })
  await page.locator('[data-image-generate="1"]').click()
  await expect.poll(() => pollCalls, { timeout: 10_000 }).toBeGreaterThan(0)
  await page.evaluate("window.dispatchEvent(new Event('pagehide'))")
  await expect.poll(() => cancelCalls, { timeout: 10_000 }).toBe(1)
  await expect(page.locator('[data-image-generate="1"]')).toHaveText('生图')
})
