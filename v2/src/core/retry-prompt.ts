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
import { integerRangeOf, elementOfPath, isFieldRef, refElementOf, refPathsOf, unitsOfMode } from './statetree'
import type { Card, ChainNode, ProviderToolCall, TimeMode, TraceAttemptError } from './types'

/**
 * 「正确值形状」的指引：**从目标元素的类型派生**，不是复述模型的原文。
 *   · 容器**按条写**（`op` 是 add / update / delete，或带了 `parent_ids`）⇒ 三种 op + 嵌套容器的
 *     `parent_ids`（`prompt.retryGuidanceContainerOp`）—— 指向容器的字段路径也一样，它不是「一列」；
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
  const { path, op, parent_ids, id, delete: deleting } = writeStateArgsOf(call.args)
  /**
   * 这次调用想按条写：`op` 三档之一、给了 `parent_ids`，或者旧的 `id` + `value` / `id` + `delete:true`
   * （它们折成 update / delete）—— 指引要给容器口径，不是字段列口径。
   */
  const containerOp =
    op === 'add' ||
    op === 'update' ||
    op === 'delete' ||
    parent_ids !== undefined ||
    id !== undefined ||
    deleting !== undefined
  const containerOpRule = (code: string) =>
    t('prompt.retryGuidanceContainerOp', { fields: arrayFieldRulesOf(card.state, code) })
  // 字段引用：指向容器（嵌套数组 / 字典）且这次是按条写 ⇒ 容器口径；其余（纯 set / 标量）仍是字段列口径
  if (typeof path === 'string' && isFieldRef(card.state, path)) {
    const field = refElementOf(card.state, path)
    if (containerOp && (field?.type === 'array' || field?.type === 'dictionary')) {
      return containerOpRule(field.code)
    }
    return fieldWriteRuleOf(card.state, path)
  }
  const element = typeof path === 'string' ? elementOfPath(card.state, path) : undefined
  if (!element) {
    return t('prompt.retryGuidancePaths', {
      paths: [...new Set(node.writable.flatMap((ref) => refPathsOf(card.state, ref)))].join(separator),
    })
  }
  if (element.type === 'time') return t('prompt.retryGuidanceAdvance')
  if (element.type === 'array' || element.type === 'dictionary') {
    if (containerOp) return containerOpRule(element.code)
    return element.type === 'array'
      ? t('prompt.retryGuidanceArray', { fields: arrayFieldRulesOf(card.state, element.code) })
      : t('prompt.retryGuidanceDictionary', { fields: arrayFieldRulesOf(card.state, element.code) })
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
