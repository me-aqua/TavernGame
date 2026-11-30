/**
 * 阶段 5 · 字典类型判据的**写入口小工具**（两个判据文件共用，不是产品代码）。
 *
 * 写入口与 ref 批同一形状：`applyWrite({ card, node, tree, path, value, id, delete })`
 * （`CONTRACT-stage5-ref.md` R3.1 / R3.2，本批契约 DC1）。
 *
 * 两个函数的分工：
 *   · `writeWith` —— 这一条写**应当成功**；产品抛错时把它变成一条断言失败（红证要能读出
 *     「功能还没做」，不是一摞堆栈）；
 *   · `writeErrorWith` —— 这一条写**应当被拒**：错误码、中文报文、以及「失败时入参 tree 一个字不动」。
 */
import { expect } from 'vitest'
import { loadModule } from './load.js'
import { nodeOf, treeOf } from './stage5-ref-fixtures.js'

const loadEngine = () => loadModule('core/engine.ts', () => import('../../src/core/engine.ts'))

/** 这一条写应当成功 ⇒ 返回新 tree；抛错 ⇒ 变成一条断言失败 */
export async function writeWith(card, writable, args) {
  const { applyWrite } = await loadEngine()
  const node = { ...nodeOf(card, 'check'), writable }
  try {
    return applyWrite({ card, node, tree: treeOf(card), ...args })
  } catch (cause) {
    expect(cause.code === undefined ? cause : `${cause.code} ${cause.message}`, '这次写应当成功').toBeNull()
    throw cause
  }
}

/** 这一条写应当被拒（缺省 `E_VALIDATION`）⇒ 返回 `{ error, tree }`；`tree` 必须仍等于写前 */
export async function writeErrorWith(card, writable, args, code = 'E_VALIDATION') {
  const { applyWrite } = await loadEngine()
  const node = { ...nodeOf(card, 'check'), writable }
  const tree = treeOf(card)
  const before = JSON.stringify(tree)
  let error = null
  try {
    applyWrite({ card, node, tree, ...args })
  } catch (cause) {
    error = cause
  }
  expect(error, '这次写应当被拒').not.toBeNull()
  expect(error.code, `拒绝码应当是 ${code}`).toBe(code)
  expect(error.message, '报文必须是中文').toMatch(/[\u4e00-\u9fff]/)
  expect(JSON.stringify(tree), '失败时入参 tree 一个字不动').toBe(before)
  return { error, tree }
}
