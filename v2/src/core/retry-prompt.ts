/**
 * 重试时的**失败块**（契约 §4.6）：把上一轮那一条错误拼成 `<工具执行失败>` 追加到提示词末尾。
 *
 * 为什么单开一份：它是「提示词的最后一块」与「从元素类型派生的正确值形状」两块口径的落点，
 * `prompt.ts` 已经满载（词条段 + 状态段 + 可写段 + 历史段），而 `engine.ts` 只管跑回合。
 *
 * 两块口径在这里不重写：
 *   · 允许哪些工具 ⇒ `schema.toolsForNode`（与执行器同一份名单）；
 *   · 值形状 ⇒ `prompt.arrayFieldRulesOf` / `fieldWriteRuleOf`（与可写段同一份文案来源）。
 */
import { t } from '../i18n'
import { toolsForNode } from './schema'
import { arrayFieldRulesOf, fieldWriteRuleOf } from './prompt'
import { writeStateArgsOf } from './tool-definitions'
import { integerRangeOf, elementOfPath, isFieldRef, refPathsOf, unitsOfMode } from './statetree'
import type { Card, ChainNode, ProviderToolCall, TimeMode, TraceAttemptError } from './types'

/**
 * 「正确值形状」的指引：**从目标元素的类型派生**，不是复述模型的原文。
 *   · 文本 / 整数 / 下拉 ⇒ JSON 值形状（整数带该元素的上下限与步幅）；
 *   · 时间 ⇒ 只能走 `advance_time`，列该时间模式允许的单位；
 *   · 路径不存在 ⇒ 列这个节点可写的值路径；
 *   · 工具名不在工具表里 ⇒ 列这个节点实际允许的工具。
 */
function guidanceOf(card: Card, node: ChainNode, call: ProviderToolCall): string {
  const tools = toolsForNode(card, node)
  const separator = t('prompt.listSeparator')
  if (!tools.includes(call.name)) {
    return t('prompt.retryGuidanceTools', { tools: tools.join(separator) })
  }
  if (call.name === 'advance_time') {
    const mode = card.state[0].timeMode as TimeMode
    return t('prompt.retryGuidanceTime', { units: unitsOfMode(mode).join(separator) })
  }
  const { path } = writeStateArgsOf(call.args)
  // 字段引用：写的是「每个 item / entry 一格」，值按容器层嵌套（长度各等于那一层的当前条数）
  if (typeof path === 'string' && isFieldRef(card.state, path)) {
    return fieldWriteRuleOf(card.state, path)
  }
  const element = typeof path === 'string' ? elementOfPath(card.state, path) : undefined
  if (!element) {
    return t('prompt.retryGuidancePaths', {
      paths: [...new Set(node.writable.flatMap((ref) => refPathsOf(card.state, ref)))].join(separator),
    })
  }
  if (element.type === 'time') return t('prompt.retryGuidanceAdvance')
  if (element.type === 'array') {
    return t('prompt.retryGuidanceArray', { fields: arrayFieldRulesOf(card.state, element.code) })
  }
  if (element.type === 'dictionary') {
    return t('prompt.retryGuidanceDictionary', { fields: arrayFieldRulesOf(card.state, element.code) })
  }
  if (element.type === 'integer') {
    const { min, max, stepMin, stepMax } = integerRangeOf(element)
    return t('prompt.retryGuidanceInteger', { min, max, stepMin, stepMax })
  }
  if (element.type === 'enum') {
    return t('prompt.retryGuidanceEnum', { values: (element.values ?? []).join(separator) })
  }
  return t('prompt.retryGuidanceText')
}

/**
 * 重试时追加到提示词末尾的 `<工具执行失败>` 块：只写**上一轮**那一条错误。
 * 它必须是提示词的最后一个块（`prompt.trimEnd()` 以 `</工具执行失败>` 结尾）。
 */
export function failureBlockOf({
  card,
  node,
  error,
  call,
}: {
  card: Card
  node: ChainNode
  error: TraceAttemptError
  call: ProviderToolCall
}): string {
  const block = t('prompt.retryBlock')
  return [
    `<${block}>`,
    t('prompt.retryTool', { tool: error.tool }),
    t('prompt.retryPath', { path: error.path }),
    t('prompt.retryCode', { code: error.code }),
    t('prompt.retryMessage', { message: error.message }),
    t('prompt.retryGuidance', { guidance: guidanceOf(card, node, call) }),
    `</${block}>`,
  ].join('\n')
}
