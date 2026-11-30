/**
 * 「这一行能换成哪些类型」这一格（中栏类型下拉的唯一真源）。
 *
 * **合法类型六种**：文字 / 整数 / 下拉 / 数组 / 字典 / 引用。时间行是模式选择器，不在这一列。
 * 「结构体」不是一种类型 —— 它就是**有孩子的文字**（下拉里显示成「文字 · 结构体」，底层 `type` 仍是 `text`；
 * 那一格标签住在 `StateForm.vue`，这里只给 value）。
 *
 * 换类型的形状（6×6 矩阵）住在 `core/state-convert.ts`：**没有任何类型组合会被拒绝**，
 * 所以普通行、数组 / 字典自己的行、以及容器子树里的字段行，下拉都给全这六档。
 *
 * 唯一的例外是**字典的键元素 `<D>.0`**：它是键 schema，不是普通字段 —— 键值只能是非空标量，
 * 所以只列文字 / 整数 / 下拉（换成容器 / 引用由数据层 `E_VALIDATION` 拦）。
 * 它的「加孩子 / 删 / 拖」也另有一套规则（`StateTree.vue` 的 `showsAddChild` / `canDelete`）。
 */
import { isDictionaryKeyElement } from '../core/statetree'
import type { StateElement, StateType } from '../core/types'

/** 作者能选的类型（不含时间：时间只住在根 `0`，它的模式选择器不走这一列） */
const AUTHOR_TYPES: StateType[] = ['text', 'integer', 'enum', 'array', 'dictionary', 'ref']

/** 字典键元素能选的类型（键值只能是非空标量：文字 / 整数 / 下拉） */
const KEY_TYPES: StateType[] = ['text', 'integer', 'enum']

/**
 * 类型下拉的每一档：
 *   · 字典的键元素 ⇒ `text / integer / enum`（键 schema 约束，不是类型组合）；
 *   · 其它每一行（普通行 / 数组 / 字典 / 容器子树里的字段）⇒ 全六档。
 */
export function typeOptionsAt(state: StateElement[], element: StateElement): StateType[] {
  if (isDictionaryKeyElement(state, element)) return [...KEY_TYPES]
  return [...AUTHOR_TYPES]
}
