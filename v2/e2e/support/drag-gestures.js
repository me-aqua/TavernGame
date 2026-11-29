/**
 * 编辑器拖拽的**手势层**（e2e 共用件）：在页面里发真的 HTML5 拖拽事件，全程共用一个 `DataTransfer`。
 *
 * 为什么分步（`startDrag` / `hoverDrag` / `dropDrag` / `endDrag`）而不是一口气发完：
 * **落点插入线只在 `dragover` 之后、`drop` 之前存在**，要读它就必须把一轮拖拽拆开；
 * 整轮换序用 `dragRow`（= 起拖 → 悬停 → 落下）这一层薄壳。
 *
 * 三条约定（与 `support/app.js` 同一套）：
 *   · 找元素只用 `data-*` 钩子；
 *   · 落点看 `clientY`：上半 = 插到前面、下半 = 插到后面（契约按中线判）；
 *   · 浏览器侧代码一律写成模板串 —— `v2/e2e/*.spec.js` 这一层没有 DOM 全局，写成函数会被 lint 的 `no-undef` 拦下。
 */
import { expect } from '@playwright/test'

/** 落点：`before` 落在目标 25% 高度处（中线以上），`after` 落在 75% 处（中线以下） */
const ratioOf = (place) => (place === 'before' ? 0.25 : 0.75)

/** 一轮拖拽的公共状态（`DataTransfer` / 源元素 / 上一个悬停目标）挂在 `window.__drag` 上 */
const DRAG_STATE = 'window.__drag'

/** 起拖：在源行 / 块上发 `dragstart`（置顶行会被当场取消，后面什么也不画） */
export async function startDrag(page, from) {
  const result = await page.evaluate(`(() => {
    const source = document.querySelector(${JSON.stringify(from)})
    if (source === null) return 'missing'
    const dataTransfer = new DataTransfer()
    ${DRAG_STATE} = { dataTransfer, source, hover: null }
    source.dispatchEvent(new DragEvent('dragstart', { bubbles: true, cancelable: true, composed: true, dataTransfer }))
    return 'ok'
  })()`)
  expect(result, `拖源必须存在：${from}`).toBe('ok')
}

/** 悬停到目标的落点（真实指针移动会先给上一个目标发 `dragleave`，这里照做） */
export async function hoverDrag(page, to, place) {
  await dragPoint(page, to, place, "'dragenter', 'dragover'")
}

/** 落下：先 `dragover` 再 `drop`（与浏览器顺序一致），然后 `dragend` 收尾 */
export async function dropDrag(page, to, place) {
  await dragPoint(page, to, place, "'dragover', 'drop'")
  await endDrag(page)
}

/** 收尾：`dragend`（取消拖拽 / 没落下的那一支） */
export async function endDrag(page) {
  const result = await page.evaluate(`(() => {
    const state = ${DRAG_STATE}
    if (state === undefined) return 'missing'
    state.source.dispatchEvent(
      new DragEvent('dragend', { bubbles: true, cancelable: true, composed: true, dataTransfer: state.dataTransfer }),
    )
    ${DRAG_STATE} = undefined
    return new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve('ok'))))
  })()`)
  expect(result, '拖拽必须已经起头（dragstart）').toBe('ok')
}

/** 一次拖完（起拖 → 悬停 → 落下）：换序判据用的整轮快捷方式 */
export async function dragRow(page, from, to, place) {
  await startDrag(page, from)
  await hoverDrag(page, to, place)
  await dropDrag(page, to, place)
}

/** 把指针挪到目标上并依次发 `types` 里那几个事件（共用一个 `DataTransfer`）；等两帧再读 DOM */
async function dragPoint(page, to, place, types) {
  const result = await page.evaluate(`(() => {
    const state = ${DRAG_STATE}
    const target = document.querySelector(${JSON.stringify(to)})
    if (state === undefined || target === null) return 'missing'
    const rect = target.getBoundingClientRect()
    const clientX = rect.left + rect.width / 2
    const clientY = rect.top + rect.height * ${ratioOf(place)}
    const fire = (element, type) =>
      element.dispatchEvent(
        new DragEvent(type, {
          bubbles: true,
          cancelable: true,
          composed: true,
          dataTransfer: state.dataTransfer,
          clientX,
          clientY,
        }),
      )
    if (state.hover !== null && state.hover !== target) fire(state.hover, 'dragleave')
    state.hover = target
    for (const type of [${types}]) fire(target, type)
    return new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve('ok'))))
  })()`)
  expect(result, `落点必须存在：${to}`).toBe('ok')
}
