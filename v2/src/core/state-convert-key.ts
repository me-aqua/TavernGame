/**
 * 字典键值的**生成规则**（C6）：键值不可用 / 重复时自动发一个唯一键，一条记录都不丢。
 *
 * 三种键元素类型各有一套发法：
 *   · 文字 ⇒ `条目N`（N 从 1 起，跳过已占用的）；
 *   · 整数 ⇒ 键元素有效范围内最小未用整数（从 `max(1, min)` 起）；
 *   · 下拉 ⇒ 白名单里第一个未用值（白名单用尽由调用方提前回落成文字键）。
 *
 * 这一份只认**键值本身**：谁在用它（数组 → 字典、四标量 → 字典、键元素换类型）都由
 * `state-convert.ts` 决定。`used` 的作用域是「一份字典」—— 单次转换里最外层的一格值。
 */
import { integerRangeOf } from './state-values'
import type { StateElement } from './types'

/** 键值长度上限（与 `state-values` 的键规则同一把尺；这里只在生成时用） */
const KEY_MAX = 64

/** 自动生成的文字键的前缀：源码里写成转义，运行时仍是 `条目` */
const PREFIX = '\u6761\u76ee'

/** 键值能不能用：类型对上键元素、非空（去空白后也要有字）、≤ 64 字符、无控制字符 */
export function keyUsable(key: StateElement, value: unknown): boolean {
  if (key.type === 'integer') {
    if (typeof value !== 'number' || !Number.isSafeInteger(value)) return false
    const { min, max } = integerRangeOf(key)
    return value >= min && value <= max
  }
  if (key.type === 'enum') return typeof value === 'string' && (key.values ?? []).includes(value)
  if (typeof value !== 'string') return false
  if (value.trim() === '' || [...value].length > KEY_MAX) return false
  for (const char of value) {
    const code = char.codePointAt(0) as number
    if (code <= 0x1f || code === 0x7f) return false
  }
  return true
}

/** 键值的比较指纹：整数与文字分开看（`1` 与 `'1'` 不是同一个键） */
function keyFingerprint(key: StateElement, value: string | number): string {
  return key.type === 'integer' ? `n:${value}` : `s:${value}`
}

/** 一份字典的键生成器：先到先得，后来且冲突的那条改名 */
export interface KeyMaker {
  /** 这次自动生成出来的键（警告要点名它们） */
  generated: (string | number)[]
  take(candidate: unknown): string | number
}

/** 按一份字典的键元素开一个生成器（`generated` 由调用方持有，跨实例合计用） */
export function keyMakerOf(key: StateElement, generated: (string | number)[]): KeyMaker {
  const used = new Set<string>()
  /** 下一个没人用的文字键：`条目N`（N 从 1 起） */
  const nextText = (): string => {
    let n = 1
    while (used.has(`s:${PREFIX}${n}`)) n += 1
    return `${PREFIX}${n}`
  }
  /** 下一个没人用的整数键：从 `max(1, min)` 起向上找 */
  const nextInteger = (): number => {
    let value = Math.max(1, integerRangeOf(key).min)
    while (used.has(`n:${value}`)) value += 1
    return value
  }
  /** 下一个没人用的下拉键：白名单里第一个未用的（用尽 ⇒ 退回文字键） */
  const nextEnum = (): string => {
    const free = (key.values ?? []).find((value) => !used.has(`s:${value}`))
    return free ?? nextText()
  }
  return {
    generated,
    /** 收下一个键：能用就照收，不可用 / 重了就地生成一个新的（并记进 `generated`） */
    take(candidate) {
      if (keyUsable(key, candidate) && !used.has(keyFingerprint(key, candidate as string | number))) {
        used.add(keyFingerprint(key, candidate as string | number))
        return candidate as string | number
      }
      const made = key.type === 'integer' ? nextInteger() : key.type === 'enum' ? nextEnum() : nextText()
      used.add(keyFingerprint(key, made))
      generated.push(made)
      return made
    },
  }
}
