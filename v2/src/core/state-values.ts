/**
 * 值这一层：标量（数字 / 下拉 / 时间）的范围与白名单，外加数组（阶段 3）与字典（阶段 5）的
 * 值形状、键规则与默认值。
 *
 * 「这个值能不能放进这个元素」只有一份判据 —— 卡校验、存档校验、写入执行、编辑器默认值都从这里取。
 * 数组的 item 是**同构普通对象**：键集合恰好等于字段定义全集（缺键 / 多键 / 多出 id 都是坏值）。
 *
 * **字典**（阶段 5）的值是**条目列表**：`[{ id: 'id_N', '<D>.0': 键值, '<D>.1': … }]`。
 * 键元素 `<D>.0` 是 schema-only（text / integer / enum，不能有孩子）；模板字段 `<D>.1 … <D>.n`
 * 所有条目共用。键值规则（非空 / 同字典内唯一 / ≤ 64 字符 / 无控制字符 / 类型由键元素决定）与
 * 条目形状（键集合恰好 = `id` + 键元素 + 模板字段）都**只在这一份**里判：卡校验、存档校验、
 * 写入执行、编辑器报错共用同一批中文报文。
 *
 * **数组字段与普通节点同权**（老板 2026-11-28 口径）：字段可以**同时有自己的标量值和子字段**。
 * 这种字段在 item 里的值是一层对象：自身的值住**完整值路径** `<code>.0`（与扁平树同一套口径），
 * 子字段用它们的完整 code 做键 —— `{ "2.4.1.0": 自己, "2.4.1.1": 子值, … }`。
 * 没有子字段时仍就是一个裸标量（不凭空多一层对象）。对象字段没有自身值（只有孩子），
 * 数组字段的值是嵌套 item 列表。
 */
import { t } from '../i18n'
import {
  INTEGER_LIMIT,
  childrenOf,
  dictionaryKeyOf,
  elementAt,
  isInsideContainer,
  isRecord,
} from './state-codes'
import { isItemId, nextItemIdOf, refScopeLengthOf, refShapeFits } from './state-ref-type'
import { arrayRootOf } from './state-array'
import { isTimeValue } from './timevalue'
import type { ArrayValue, ItemObject, ItemValue, StateElement } from './types'

/** 键值的长度上限（字符数；草案 §2「建议 64」，本批拍死为硬上限） */
export const KEY_MAX_LENGTH = 64

/** 键值里有没有控制字符（C0 与 DEL）；中文 / 空格 / 标点都合法 */
function hasControlChar(text: string): boolean {
  for (const char of text) {
    const code = char.codePointAt(0) as number
    if (code <= 0x1f || code === 0x7f) return true
  }
  return false
}

/**
 * 数字的四个格与缺省值（契约 §2.1）：缺省只在这里写一次。
 * 校验（`integerValueFits` / `integerStepFits`）与编辑器的 `min~max` 小字（`StateForm` 的
 * `[data-initial-range]`、数组 item 的 `[data-array-range]`）都读这一份。
 */
export function integerRangeOf(element: StateElement): {
  min: number
  max: number
  stepMin: number
  stepMax: number
} {
  return {
    min: element.min ?? -INTEGER_LIMIT,
    max: element.max ?? INTEGER_LIMIT,
    stepMin: element.stepMin ?? 0,
    stepMax: element.stepMax ?? INTEGER_LIMIT,
  }
}

/**
 * 一个值能不能放进这个数字元素：安全整数、`abs ≤ 1e9`、在 `[min, max]` 内。
 * **不看步幅** —— 初值与存档树只受上下限约束（步幅只管单次写入）。
 * 卡校验 / 存档校验 / 写入执行 / 数组 item 四处共用这一份（契约 §2.1 / §4.3）。
 */
export function integerValueFits(element: StateElement, value: unknown): value is number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || Math.abs(value) > INTEGER_LIMIT)
    return false
  const { min, max } = integerRangeOf(element)
  return value >= min && value <= max
}

/** 单次写入的步幅 `|new − old|` 要在 `[stepMin, stepMax]` 内；旧值不是数字时按 0 算 */
export function integerStepFits(element: StateElement, value: number, before: unknown): boolean {
  const { stepMin, stepMax } = integerRangeOf(element)
  const step = typeof before === 'number' ? Math.abs(value - before) : 0
  return step >= stepMin && step <= stepMax
}

/** enum 的值必须是白名单里的字符串（卡校验 / 存档校验 / 写入执行共用） */
export function enumValueFits(element: StateElement, value: unknown): value is string {
  return typeof value === 'string' && (element.values ?? []).includes(value)
}

/**
 * 一个**值路径**上的值是不是这个元素认的形状（初始值 / 存档树 / 写入执行共用）。
 * 这里走的是扁平树口径：标量节点的自身值住在 `<code>.0`，所以带孩子的标量**不在这一层**收成对象；
 * 数组走 `arrayValueFits`（要整棵字段定义才判得了 item 形状）。
 */
export function valueFits(state: StateElement[], element: StateElement, value: unknown): boolean {
  switch (element.type) {
    case 'time':
      return isTimeValue(value, element.timeMode)
    case 'text':
      return typeof value === 'string'
    case 'integer':
      return integerValueFits(element, value)
    case 'enum':
      return enumValueFits(element, value)
    case 'array':
      return arrayValueFits(state, element.code, value)
    case 'dictionary':
      return dictionaryValueFits(state, element, value)
    case 'ref':
      return refShapeFits(state, element, value)
    default:
      return true
  }
}

/** 一个**结构体容器**（数组元素 / 数组字段 / 对象字段）的对象形状：键集合恰好等于它的字段定义 */
function structFits(state: StateElement[], code: string, value: unknown, itemShape = false): boolean {
  if (!isRecord(value)) return false
  const fields = childrenOf(state, code)
  const keys = Object.keys(value).filter((key) => key !== 'id')
  if (keys.length !== fields.length) return false
  if (itemShape && !isItemId(value.id)) return false
  if (!itemShape && 'id' in value) return false
  return fields.every((field) => field.code in value && fieldValueFits(state, field, value[field.code]))
}

/** 一个标量字段自己的值（不管有没有孩子，值本身按类型收） */
function scalarFits(field: StateElement, value: unknown): boolean {
  if (field.type === 'text') return typeof value === 'string'
  if (field.type === 'integer') return integerValueFits(field, value)
  if (field.type === 'enum') return enumValueFits(field, value)
  return false
}

/**
 * 一个 **item 里字段的值**（权限引用写一格、item 形状、提示词投影三处共用）：
 *   · 标量字段没有孩子 ⇒ 裸标量；
 *   · 标量字段有孩子 ⇒ `{ "<code>.0": 自己的值, 子字段 code: 子值, … }`（键集合恰好是自身值路径 + 孩子）；
 *   · 对象字段 ⇒ 只有孩子 code 的对象；数组字段 ⇒ 嵌套 item 列表；
 *   · 时间不能做字段（坏卡）。
 */
export function fieldValueFits(state: StateElement[], field: StateElement, value: unknown): boolean {
  if (field.type === 'ref') {
    const children = childrenOf(state, field.code)
    if (children.length === 0) return refShapeFits(state, field, value)
    if (!isRecord(value)) return false
    const ownKey = `${field.code}.0`
    if (Object.keys(value).length !== children.length + 1) return false
    if (!(ownKey in value) || !refShapeFits(state, field, value[ownKey])) return false
    return children.every((child) => child.code in value && fieldValueFits(state, child, value[child.code]))
  }
  if (field.type === 'array') return arrayValueFits(state, field.code, value)
  if (field.type === 'dictionary') return dictionaryValueFits(state, field, value)
  const children = childrenOf(state, field.code)
  if (children.length === 0) return scalarFits(field, value)
  if (!isRecord(value)) return false
  if (Object.keys(value).length !== children.length + 1) return false
  const ownKey = `${field.code}.0`
  if (!(ownKey in value) || !scalarFits(field, value[ownKey])) return false
  return children.every((child) => child.code in value && fieldValueFits(state, child, value[child.code]))
}

/**
 * 数组值是不是这个数组元素认的形状：必须是数组（`[]` 合法），
 * 每个 item 都是键集合恰好等于字段定义全集的普通对象，字段值按类型递归。
 * **不做数字字符串收编**：item 里的整数必须是 JSON 整数。
 */
export function arrayValueFits(state: StateElement[], code: string, value: unknown): value is ArrayValue {
  return Array.isArray(value) && value.every((item) => structFits(state, code, item, true))
}

/**
 * 键值本身的规则（类型 / 非空 / ≤ 64 字符 / 无控制字符；**不查同字典内唯一**）。
 * 每条报文都点名字典与键值，并含「键」字（DC10）。
 */
function keyFingerprint(key: StateElement, value: string | number): string {
  return key.type === 'integer' ? `n:${value}` : `s:${value}`
}

/**
 * 键值本身的规则（类型 / 非空 / ≤ 64 字符 / 无控制字符；**不查同字典内唯一**）。
 * 每条报文都点名字典与键值，并含「键」字（DC10）。
 */
export function dictionaryKeyMessages(
  state: StateElement[],
  element: StateElement,
  value: unknown,
): string[] {
  const key = dictionaryKeyOf(state, element)
  if (key === undefined) return [t('issue.dictionaryKeyMissing', { code: element.code })]
  if (!scalarFits(key, value)) {
    return [
      key.type === 'enum' && typeof value === 'string'
        ? t('issue.dictionaryKeyEnum', {
            code: element.code,
            key: key.code,
            value: JSON.stringify(value),
          })
        : t('issue.dictionaryKeyType', {
            code: element.code,
            key: key.code,
            value: JSON.stringify(value) ?? String(value),
          }),
    ]
  }
  const messages: string[] = []
  if (typeof value === 'string') {
    if (value.trim() === '') messages.push(t('issue.dictionaryKeyEmpty', { code: element.code }))
    else if ([...value].length > KEY_MAX_LENGTH) {
      messages.push(
        t('issue.dictionaryKeyTooLong', {
          code: element.code,
          key: JSON.stringify(value),
          max: KEY_MAX_LENGTH,
        }),
      )
    } else if (hasControlChar(value)) {
      messages.push(t('issue.dictionaryKeyControl', { code: element.code, key: JSON.stringify(value) }))
    }
  }
  return messages
}

/**
 * 字典值要报的全部问题（**唯一一把尺**：卡初始值 / 存档树 / 写入执行 / 编辑器都从这里取）。
 * 递归：模板字段是字典时继续往里判（报文点的是内层字典的 code，能分辨坏在哪一层）。
 */
export function dictionaryValueIssues(
  state: StateElement[],
  element: StateElement,
  value: unknown,
): string[] {
  const key = dictionaryKeyOf(state, element)
  if (key === undefined) return [t('issue.dictionaryKeyMissing', { code: element.code })]
  if (!Array.isArray(value)) return [t('issue.dictionaryValueShape', { code: element.code })]
  const fields = childrenOf(state, element.code)
  const issues: string[] = []
  const seenIds = new Set<string>()
  const seenKeys = new Set<string>()
  for (const entry of value) {
    if (!isRecord(entry)) {
      issues.push(t('issue.dictionaryEntryShape', { code: element.code }))
      continue
    }
    const id = entry.id
    if (!isItemId(id)) {
      issues.push(t('issue.dictionaryEntryId', { code: element.code }))
    } else if (seenIds.has(id)) {
      issues.push(t('issue.dictionaryEntryIdDuplicate', { code: element.code, id }))
    } else {
      seenIds.add(id)
    }
    for (const field of fields) {
      if (field.code in entry) continue
      issues.push(
        t('issue.dictionaryEntryMissing', { code: element.code, field: field.code, name: field.name }),
      )
    }
    for (const rawKey of Object.keys(entry)) {
      if (rawKey === 'id' || fields.some((field) => field.code === rawKey)) continue
      issues.push(t('issue.dictionaryEntryExtra', { code: element.code, field: rawKey }))
    }
    if (key.code in entry) {
      const keyValue = entry[key.code]
      issues.push(...dictionaryKeyMessages(state, element, keyValue))
      if (scalarFits(key, keyValue)) {
        const fingerprint = keyFingerprint(key, keyValue as string | number)
        if (seenKeys.has(fingerprint)) {
          issues.push(
            t('issue.dictionaryKeyDuplicate', { code: element.code, key: JSON.stringify(keyValue) }),
          )
        } else {
          seenKeys.add(fingerprint)
        }
      }
    }
    for (const field of fields) {
      if (field.code === key.code || !(field.code in entry)) continue
      if (fieldValueFits(state, field, entry[field.code])) continue
      if (field.type === 'dictionary') {
        issues.push(...dictionaryValueIssues(state, field, entry[field.code]))
        continue
      }
      issues.push(
        t('issue.dictionaryFieldValue', { code: element.code, field: field.code, name: field.name }),
      )
    }
  }
  return issues
}

/** 字典值是不是这个字典元素认的形状（条目列表 + 键规则 + 条目形状；顺序不参与语义） */
export function dictionaryValueFits(state: StateElement[], element: StateElement, value: unknown): boolean {
  return dictionaryValueIssues(state, element, value).length === 0
}

/** 键的比较：整数键按数值升序，其余按 code-unit 升序（locale 不敏感，DC3） */
function compareKeys(left: unknown, right: unknown): number {
  if (typeof left === 'number' && typeof right === 'number') return left - right
  const a = String(left)
  const b = String(right)
  return a < b ? -1 : a > b ? 1 : 0
}

/**
 * 字典条目按**键值升序**排好的一份新列表（写盘 / 字段列写 / 提示词投影共用）。
 * 不改入参：`slice()` 之后排序，条目本身原样。
 */
export function sortedEntriesOf(state: StateElement[], element: StateElement, value: unknown): ItemObject[] {
  if (!Array.isArray(value)) return []
  const key = dictionaryKeyOf(state, element)
  const entries = value.slice() as ItemObject[]
  if (key === undefined) return entries
  return entries.sort((left, right) => compareKeys(left[key.code], right[key.code]))
}

/** 一个标量字段自己的默认值（text `''` / integer 夹进上下限的 0 / enum 白名单第一项） */
function scalarDefaultOf(field: StateElement): ItemValue {
  if (field.type === 'integer') {
    const { min, max } = integerRangeOf(field)
    return Math.min(Math.max(0, min), max)
  }
  if (field.type === 'enum') return (field.values ?? [])[0] ?? ''
  return ''
}

/**
 * 一个 item 里字段的默认值（加字段 / 新 item / 换类型共用）：
 * 有孩子的标量字段 ⇒ `{ "<code>.0": 自己默认, 子字段 code: 子默认, … }`；对象字段 ⇒ 孩子默认；数组字段 ⇒ `[]`；
 * 字典字段 ⇒ `[]`（空字典合法）。
 * ref 的默认值只是**占位**：一个 ref 恰好一个目标，作者没选目标之前值必然是坏的（保存时由值校验拦住）；
 * 嵌套源按源容器的层数给出 `scope` 的形状，好让编辑器知道要选几层。
 */
export function fieldDefaultOf(state: StateElement[], field: StateElement): ItemValue {
  if (field.type === 'ref') {
    const placeholder = refPlaceholderOf(state, field)
    const children = childrenOf(state, field.code)
    if (children.length === 0) return placeholder
    return Object.fromEntries([
      [`${field.code}.0`, placeholder],
      ...children.map((child) => [child.code, fieldDefaultOf(state, child)]),
    ])
  }
  if (field.type === 'array' || field.type === 'dictionary') return []
  const children = childrenOf(state, field.code)
  const own = scalarDefaultOf(field)
  if (children.length === 0) return own
  return Object.fromEntries([
    [`${field.code}.0`, own],
    ...children.map((child) => [child.code, fieldDefaultOf(state, child)]),
  ])
}

/**
 * 引用自己的**占位值**（一个 ref 恰好一个目标）：顶层源 = 空串；嵌套源 = `{ scope: ['', …], id: '' }`。
 * 这是「自身值」那一格，不是整条 item —— 换成 ref 时写进 `<code>.0` 的必须是它（不是 `fieldDefaultOf`
 * 拼出来的整条结构）。
 */
export function refPlaceholderOf(state: StateElement[], field: StateElement): ItemValue {
  const depth = refScopeLengthOf(state, field)
  return depth === 0 ? '' : { scope: new Array(depth).fill(''), id: '' }
}

/**
 * 新建一个 item 的默认值（编辑器「加一项」与「加字段」共用，唯一来源）：
 * 键 = 字段的完整 code，值 = 该字段的默认值。
 */
export function arrayItemOf(state: StateElement[], code: string, items?: unknown): ItemObject {
  const item: ItemObject = Object.fromEntries(
    childrenOf(state, code).map((field) => [field.code, fieldDefaultOf(state, field)]),
  )
  item.id = nextItemIdOf(items)
  return item
}

/**
 * 新建一条字典 entry 的默认值（编辑器「加一条」用；与 `arrayItemOf` 同构）：
 * 键值取自键元素的默认值（text `''` / integer 夹进上下限的 0 / enum 白名单第一项），
 * 模板字段各取自己的默认值。键值空串在保存前会被键规则拦住 —— 作者必须当场改。
 */
export function dictionaryEntryOf(
  state: StateElement[],
  element: StateElement,
  entries?: unknown,
): ItemObject {
  const entry: ItemObject = Object.fromEntries(
    childrenOf(state, element.code).map((field) => [field.code, fieldDefaultOf(state, field)]),
  )
  entry.id = nextItemIdOf(entries)
  return entry
}

/**
 * 写值归一化失败的种类（engine 用它拼中文消息 + detail）：
 *   · `unknown` —— 键既不是字段中文名也不是字段 code；
 *   · `duplicate` —— 同一个字段在同一层被写了两次（名字 + code / `自身` + `<code>.0`）；
 *   · `ambiguous` —— 键同时命中多个字段（兄弟同名 / 名字与别的字段 code 撞车）。
 */
export type WriteValueProblem =
  | { kind: 'unknown'; key: string }
  | { kind: 'duplicate'; field: string }
  | { kind: 'ambiguous'; name: string; fields: string[] }

/** `normalizeWriteValue` 的失败信号（结构性形状不对仍返回 `undefined`，交给现有 `valueNotFit`） */
export class WriteValueError extends Error {
  readonly problem: WriteValueProblem

  constructor(problem: WriteValueProblem) {
    super(`write value: ${problem.kind}`)
    this.problem = problem
  }
}

/**
 * **写值归一化**（`write_state` 专用，唯一一份）：提示词里给模型看的是**中文名**，
 * 落盘要的是 code。这里把入参对象里的键统一映射回 code：
 *   · 数组整表（`2.4`）：每个 item 的字段名 / code 都认，递归（嵌套数组 / 对象 / 有孩子的标量）；
 *   · 字段列（`2.4.1`）：每项的字段对象同样认名字与 `自身`，`自身` ⇒ `<code>.0`；
 *   · **未知键 / 同一个字段出现两次 / 名字有歧义 ⇒ 抛 `WriteValueError`**（engine 报
 *     `E_VALIDATION`，tree 不动）；结构本身不是对象 / 数组 ⇒ `undefined`（走现有 `valueNotFit`）。
 * 只做映射，不做校验：映射完仍走 `arrayValueFits` / `fieldValueFits`；提示词那一侧不改（只发中文名）。
 */
export function normalizeWriteValue(
  state: StateElement[],
  path: string,
  value: unknown,
): unknown | undefined {
  const element = elementAt(state, path)
  if (isInsideContainer(state, path)) {
    const root = arrayRootOf(state, path) as string
    return normalizeColumn(state, root, path, value)
  }
  if ((element.type !== 'array' && element.type !== 'dictionary') || !Array.isArray(value)) {
    return undefined
  }
  const items: ItemObject[] = []
  for (const item of value) {
    const normalized = normalizeStructInput(state, path, item, true)
    if (normalized === undefined) return undefined
    items.push(normalized)
  }
  return items
}

/**
 * **按 id 写**时一个 item 的入参归一化（`write_state({ path, id, value })`）：
 * 与整表写共用同一份「中文名 / code ⇒ 字段 code」映射，所以两种写法的字段归一化不会漂。
 */
export function normalizeItemValue(
  state: StateElement[],
  code: string,
  value: unknown,
): ItemObject | undefined {
  return normalizeStructInput(state, code, value, true)
}

/** 字段列：外层每项一个值；穿过 `array` 字段时按层再套数组（与 `patchFieldLayer` 同构） */ function normalizeColumn(
  state: StateElement[],
  container: string,
  ref: string,
  value: unknown,
): unknown[] | undefined {
  if (!Array.isArray(value)) return undefined
  const out: unknown[] = []
  for (const entry of value) {
    const normalized = normalizeColumnEntry(state, container, ref, entry)
    if (normalized === undefined) return undefined
    out.push(normalized)
  }
  return out
}

/** 一个外层 item 的值：沿路径下钻 —— `array` 字段吃一层，对象 / 有孩子的标量只是路径段 */
function normalizeColumnEntry(
  state: StateElement[],
  container: string,
  ref: string,
  entry: unknown,
): unknown | undefined {
  let at = container
  const current = entry
  for (;;) {
    const nextCode = `${at}.${ref.slice(at.length + 1).split('.')[0]}`
    if (nextCode === ref) return normalizeFieldInput(state, elementAt(state, ref), current)
    const field = elementAt(state, nextCode)
    if (field.type !== 'array') {
      at = nextCode
      continue
    }
    if (!Array.isArray(current)) return undefined
    const out: unknown[] = []
    for (const itemValue of current) {
      const normalized = normalizeColumnEntry(state, nextCode, ref, itemValue)
      if (normalized === undefined) return undefined
      out.push(normalized)
    }
    return out
  }
}

/** 一个结构体（数组 item / 对象字段）的入参：键 = 字段中文名或 code */
function normalizeStructInput(
  state: StateElement[],
  code: string,
  value: unknown,
  itemShape = false,
): ItemObject | undefined {
  if (!isRecord(value)) return undefined
  const out: ItemObject = {}
  const seen = new Set<string>()
  for (const [key, raw] of Object.entries(value)) {
    if (key === 'id' && itemShape) {
      out.id = raw as string
      continue
    }
    const field = lookupField(state, code, key)
    if (seen.has(field.code)) throw new WriteValueError({ kind: 'duplicate', field: field.code })
    seen.add(field.code)
    const normalized = normalizeFieldInput(state, field, raw)
    if (normalized === undefined) return undefined
    out[field.code] = normalized
  }
  // 字典条目：键值必须给（没有「默认键」这种语义）；模板字段缺了就按各自类型补默认值，
  // 所以整表写可以只写键 + id（形状校验仍在写完之后跑一遍，与存档同一把尺）。
  if (state.find((item) => item.code === code)?.type === 'dictionary') {
    for (const field of childrenOf(state, code)) {
      if (field.code in out) continue
      if (field.code === `${code}.0`) return undefined
      out[field.code] = fieldDefaultOf(state, field)
    }
  }
  return out
}

/** 一个字段值的入参：对象 / 数组递归；有孩子的标量认 `自身` 与孩子名 */
function normalizeFieldInput(
  state: StateElement[],
  field: StateElement,
  value: unknown,
): ItemValue | undefined {
  if (field.type === 'array') {
    if (!Array.isArray(value)) return undefined
    const items: ItemObject[] = []
    for (const item of value) {
      const normalized = normalizeStructInput(state, field.code, item, true)
      if (normalized === undefined) return undefined
      items.push(normalized)
    }
    return items
  }
  if (field.type === 'dictionary') {
    if (!Array.isArray(value)) return undefined
    const entries: ItemObject[] = []
    for (const entry of value) {
      const normalized = normalizeStructInput(state, field.code, entry, true)
      if (normalized === undefined) return undefined
      entries.push(normalized)
    }
    return entries
  }
  const children = childrenOf(state, field.code)
  if (children.length === 0) return value as ItemValue
  if (!isRecord(value)) return undefined
  const out: ItemObject = {}
  const seen = new Set<string>()
  for (const [key, raw] of Object.entries(value)) {
    if (key === t('prompt.ownKey') || key === `${field.code}.0`) {
      if (seen.has('own')) throw new WriteValueError({ kind: 'duplicate', field: field.code })
      seen.add('own')
      out[`${field.code}.0`] = raw as ItemValue
      continue
    }
    const child = lookupField(state, field.code, key)
    if (seen.has(child.code)) throw new WriteValueError({ kind: 'duplicate', field: child.code })
    seen.add(child.code)
    const normalized = normalizeFieldInput(state, child, raw)
    if (normalized === undefined) return undefined
    out[child.code] = normalized
  }
  return out
}

/**
 * 一个键对应哪个字段：`field.code === key` 与 `field.name === key` 各算一次命中；
 * 必须**恰好命中一个字段**（同一个字段的 code 与名字同时命中不算歧义）。
 * 未知 ⇒ `unknown`；兄弟同名 / 名字撞上别的字段 code ⇒ `ambiguous`（带候选 code）。
 */
function lookupField(state: StateElement[], code: string, key: string): StateElement {
  const children = childrenOf(state, code)
  const byCode = children.find((child) => child.code === key)
  const byName = children.filter((child) => child.name === key)
  if (byCode !== undefined) {
    if (byName.length === 0 || (byName.length === 1 && byName[0].code === byCode.code)) return byCode
    throw new WriteValueError({
      kind: 'ambiguous',
      name: key,
      fields: [
        byCode.code,
        ...byName.filter((child) => child.code !== byCode.code).map((child) => child.code),
      ],
    })
  }
  if (byName.length === 1) return byName[0]
  if (byName.length > 1) {
    throw new WriteValueError({ kind: 'ambiguous', name: key, fields: byName.map((child) => child.code) })
  }
  throw new WriteValueError({ kind: 'unknown', key })
}
