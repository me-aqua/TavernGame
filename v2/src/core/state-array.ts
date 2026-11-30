/**
 * 数组值的搬运：初始值表里的「子元素列表」怎么跟着「加字段 / 删字段 / 换类型」走。
 *
 * 两种容器的值都是**纯 JSON 结构体列表**（数组 = item、字典 = entry；键 = 字段 code / `<D>.0`），
 * 字段定义住在 `state[]`；所以这里只有两组活：
 *   · `structsAt`：按字段定义走一遍值树，找到某一层的每个对象；
 *   · `remapArrayValue`：按一张改名表重建列表值 —— 删字段与同层重排时用（键要跟着元素一起改名）。
 *
 * 所有函数都返回**新值**，不修改传进来的数组 / 对象（草稿是共享的，改到原卡就是「值悄悄丢了」）。
 */
import { childrenOf, elementAt, isRecord, parentOfCode } from './state-codes'
import { isItemId } from './state-ref-type'
import type { ArrayValue, ItemObject, ItemValue, StateElement } from './types'

/** 深拷贝一条树值：数组与普通对象都逐层复制，标量原样 */
export function cloneValue<T>(value: T): T {
  if (Array.isArray(value)) return value.map((item) => cloneValue(item)) as T
  if (isRecord(value)) {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, cloneValue(item)])) as T
  }
  return value
}

/**
 * 一个 code 所属的**最外层容器**（值路径就在它身上）：沿祖先往上找，最后一个
 * `type: 'array' | 'dictionary'` 的。不在任何容器里（含它自己不是容器）⇒ `undefined`。
 *
 * 名字保留 `arrayRootOf`：数组那条路一直在用它，字典是同一形状的第二位成员。
 */
export function arrayRootOf(state: StateElement[], code: string): string | undefined {
  let found: string | undefined
  for (let at: string | undefined = code; at !== undefined; at = parentOfCode(at)) {
    const element = state.find((item) => item.code === at)
    if (element?.type === 'array' || element?.type === 'dictionary') found = at
  }
  return found
}

/** code 这一层的对象：数组 / 字典容器 ⇒ 它的每个 item / entry */
function structsOf(state: StateElement[], code: string, value: unknown): Record<string, unknown>[] {
  const type = elementAt(state, code).type
  if (type !== 'array' && type !== 'dictionary') return isRecord(value) ? [value] : []
  return Array.isArray(value) ? value.filter((item) => isRecord(item)) : []
}

/**
 * 值树里 `target` 这一层的全部对象（`target` 是 `ancestor` 自己或它的子孙）。
 * 每一层都可能有多个对象（数组的 item），所以沿字段定义逐层展开而不是只走一条。
 * 换类型要「逐格改值」时也从这里取（`2.4` 的每个 item / 嵌套字段的每一份）。
 */
export function structsAt(
  state: StateElement[],
  ancestor: string,
  value: unknown,
  target: string,
): Record<string, unknown>[] {
  if (ancestor === target) return structsOf(state, ancestor, value)
  const direct = childrenOf(state, ancestor).find(
    (field) => target === field.code || target.startsWith(`${field.code}.`),
  )
  if (!direct) return []
  return structsOf(state, ancestor, value).flatMap((object) =>
    structsAt(state, direct.code, object[direct.code], target),
  )
}

/**
 * 给容器子树里的 `parent` 加一个子字段：**每个实例**都补上这个键。
 *   · 父是数组容器 / 字典容器 / 对象字段 ⇒ 它的对象值直接多一个键；
 *   · 父是**标量字段**（自身值 + 可能已有孩子）：
 *     - 已经有孩子（值是 `{<code>.0>: 自己, 孩子: …}`）⇒ 直接补键；
 *     - 还没有孩子（值是裸标量）⇒ 先把裸值包成 `{<code>.0>: 旧值, 新键: 默认}`（与普通节点 `.0` 同一口径）。
 * 返回新值，不改入参。
 */
export function addChildValue(
  state: StateElement[],
  arrayRoot: string,
  value: ArrayValue,
  parentCode: string,
  childCode: string,
  childValue: ItemValue,
): ArrayValue {
  const next = cloneValue(value)
  const parent = elementAt(state, parentCode)
  if (parent.type === 'array' || parent.type === 'dictionary') {
    for (const object of structsAt(state, arrayRoot, next, parentCode)) object[childCode] = childValue
    return next
  }
  // 标量字段：owner 对象里那个键，可能是裸值，也可能是 `{<code>.0>: 自己, …}` 对象
  for (const owner of structsAt(state, arrayRoot, next, parentOfCode(parentCode) as string)) {
    const holder = owner[parentCode]
    if (isRecord(holder)) holder[childCode] = childValue
    else owner[parentCode] = { [`${parentCode}.0`]: holder as ItemValue, [childCode]: childValue }
  }
  return next
}

/** 按字段定义重建一个结构体：删掉的字段不出现，改名的键跟着换，值递归处理 */
function remapStruct(
  state: StateElement[],
  code: string,
  value: unknown,
  mapping: Map<string, string>,
  removed: Set<string>,
): ItemObject {
  const source = isRecord(value) ? value : {}
  const out: ItemObject = {}
  // 隐藏 id 不随字段改名 / 删除而变
  if (isItemId(source.id)) out.id = source.id
  for (const field of childrenOf(state, code)) {
    if (removed.has(field.code)) continue
    out[mapping.get(field.code) ?? field.code] = remapField(
      state,
      field,
      source[field.code],
      mapping,
      removed,
    )
  }
  return out
}

/**
 * 一个字段的值在改名 / 删字段之后长什么样：
 *   · 对象 / 数组字段继续往下走；
 *   · 标量字段有孩子 ⇒ 自己的值（`<code>.0`）与孩子一起改名 / 删；
 *   · **孩子被删光** ⇒ 收成裸标量（自己的值），不留空对象。
 */
function remapField(
  state: StateElement[],
  field: StateElement,
  value: unknown,
  mapping: Map<string, string>,
  removed: Set<string>,
): ItemValue {
  if (field.type === 'array' || field.type === 'dictionary') {
    return Array.isArray(value)
      ? value.map((item) => remapStruct(state, field.code, item, mapping, removed))
      : []
  }
  const source = isRecord(value) ? value : {}
  const children = childrenOf(state, field.code).filter((child) => !removed.has(child.code))
  const ownKey = `${field.code}.0`
  // 没孩子（包括孩子刚被删光）⇒ 裸标量
  if (children.length === 0) return (source[ownKey] ?? value) as ItemValue
  const nextKey = mapping.get(field.code) ?? field.code
  return Object.fromEntries([
    [`${nextKey}.0`, source[ownKey] as ItemValue],
    ...children.map((child) => [
      mapping.get(child.code) ?? child.code,
      remapField(state, child, source[child.code], mapping, removed),
    ]),
  ])
}

/**
 * 删字段 / 同层重排之后重建一整份数组值：
 * `mapping` 是旧 code → 新 code（元素重排那一张表），`removed` 是被删掉的元素 code。
 */
export function remapArrayValue(
  state: StateElement[],
  code: string,
  value: ArrayValue,
  mapping: Map<string, string>,
  removed: Set<string>,
): ArrayValue {
  return value.map((item) => remapStruct(state, code, item, mapping, removed))
}
