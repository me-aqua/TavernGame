/**
 * 面板渲染里的「值 → 人话字符串」与宽度估算（`core/panels.ts` 的渲染模型专用）。
 *
 * 单开一份是为了让 `panels.ts` 留在 800 行闸内：这一块只认值，不认面板 / 记录结构。
 * 口径：数字 `String`；时间走 `formatTime`；引用给投影文字（不出现裸 id / `[object Object]`）；
 * 缺值「—」。宽度估算给扁平容器两条线：`minWidth`（整行并排）与 `recordWidth`
 * （最宽一条记录单独成行，也就是 `columns` / `stacked` 的分界）。
 */
import { t } from '../i18n'
import { isRecord } from './state-codes'
import { refValueOf } from './state-ref-type'
import { formatTime } from './timevalue'
import type { PanelFlatRecord } from './panels'
import type { Card, StateElement, TimeValue, Tree } from './types'

/** 缺值的占位（「—」） */
function missingText(): string {
  return t('editor.panelMissing')
}

/**
 * 渲染模型里的一格值 —— **一律是人话字符串**：数字 `String`；时间走 `formatTime`；
 * 引用给投影文字（字典键值 + 投影字段，不出现裸 id / `[object Object]`）；缺值「—」。
 */
export function valueTextOf(card: Card, element: StateElement, value: unknown, tree: Tree): string {
  if (value === undefined || value === null) return missingText()
  if (element.type === 'time') return formatTime(value as TimeValue, element.timeMode ?? 'year-minute')
  if (element.type === 'ref') {
    const projection = refValueOf(card.state, element, value, tree)
    if (!isRecord(projection)) return missingText()
    const parts = Object.values(projection)
      .filter((item) => item !== undefined && item !== null && String(item) !== '')
      .map((item) => String(item))
    return parts.length === 0 ? missingText() : parts.join(' / ')
  }
  if (typeof value === 'number') return String(value)
  if (typeof value === 'string') return value
  return missingText()
}

/** 一条记录的键值（数组没有键；字典取键元素那一格） */
export function keyOf(element: StateElement, record: Record<string, unknown>): string | undefined {
  if (element.type !== 'dictionary') return undefined
  return String(record[`${element.code}.0`] ?? '')
}

/** 结构体自己的值（住 `<code>.0`）；取不到 ⇒「—」 */
export function ownTextOf(card: Card, element: StateElement, value: unknown, tree: Tree): string | undefined {
  if (!isRecord(value)) return undefined
  return valueTextOf(card, element, value[`${element.code}.0`], tree)
}

/** 文本的估算宽度（CJK 13px、其余 7px；列并排所需的最小宽度用它算） */
function textWidth(text: string): number {
  let width = 0
  for (const char of text) width += (char.codePointAt(0) ?? 0) > 0x2e80 ? 13 : 7
  return width
}

/** 记录之间 / 记录内部 / 容器内边距的估算宽度（与渲染层的间距同一档） */
const RECORD_GAP = 8
const FIELD_GAP = 10
const FLAT_PADDING = 20

/** 每条记录自身的估算宽度（键值 / 自身值 + 直接标量字段，含字段名时的估宽；不含记录间距与容器内边距） */
function recordWidthsOf(records: PanelFlatRecord[], showNames: boolean): number[] {
  return records.map((record) => {
    const parts = [record.key, record.own].filter((part): part is string => part !== undefined)
    let width = parts.reduce((sum, part) => sum + textWidth(part) + FIELD_GAP, 0)
    // 结构体自己的名字与字段名同一档（渲染层同样按 showNames 决定显不显示）
    if (showNames && record.ownName !== undefined) width += textWidth(record.ownName) + 2
    for (const field of record.fields) {
      width += textWidth(field.value) + FIELD_GAP
      if (showNames) width += textWidth(field.name) + 2
    }
    return width
  })
}

/** 一组扁平记录**整行并排**所需的最小宽度（所有记录 + 记录间距 + 容器内边距） */
export function minWidthOf(records: PanelFlatRecord[], showNames: boolean): number {
  const widths = recordWidthsOf(records, showNames)
  const total = widths.reduce((sum, width) => sum + width, 0) + RECORD_GAP * Math.max(0, widths.length - 1)
  return Math.max(1, Math.round(total + FLAT_PADDING))
}

/** 最宽一条记录**单独成行**所需的宽度（与 `minWidthOf` 同一把尺：记录宽度 + 容器内边距） */
export function recordWidthOf(records: PanelFlatRecord[], showNames: boolean): number {
  return Math.max(1, Math.round(Math.max(...recordWidthsOf(records, showNames)) + FLAT_PADDING))
}
