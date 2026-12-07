/**
 * 显示面板的**扁平容器**（直接孩子全是标量的数组 / 字典）：渲染成一个 `columns` / `stacked` 节点。
 *
 * 口径（契约 §2.1 的「面板渲染模型」）：
 *   · 宽态记录一列列并排，整行放不下就换行（渲染层 `flex-wrap: wrap`）；
 *     窄到**一条记录都放不下**才竖排成一块块（`width < recordWidth`）；
 *     两种形态的记录内容逐字相同；
 *   · 字典的键元素不算内容字段（键值是记录头）；记录顺序由调用方给（字典走 `sortedEntriesOf`）；
 *   · 结构体自己的值（`own`）与自己的名字（`ownName`）同排：名字在这里抄进记录，
 *     渲染层才有东西给那一格做前缀（字典有 `keyName`、数组两者都没有）；
 *   · 选中容器里的**叶子**时仍渲染同一个扁平容器：调用方把「这个容器只显示哪些内容孩子」
 *     放进 `RenderOptions.flatFields`，这里按它过滤字段；记录照旧一条一列。
 *   · 有记录的容器落扁平节点，真空的容器落 `empty`；被筛选清空的容器由调用方剪掉整支。
 *
 * 单开一份是为了让 `panels.ts` 留在 800 行闸内：这一块只认扁平节点，不认祖先分组与草稿树。
 */
import { childrenOf, isDictionaryKeyElement, isListItemType } from './state-codes'
import { keyOf, minWidthOf, ownTextOf, recordWidthOf, valueTextOf } from './panel-values'
import type { PanelEmptyNode, PanelFlatField, PanelFlatNode, PanelFlatRecord, RenderOptions } from './panels'
import type { Card, StateElement, Tree } from './types'

/** 一个元素的直接孩子里有没有「容器或有孩子」的（有 ⇒ 这个容器是嵌套容器，不压平） */
export function hasNestedKid(state: StateElement[], element: StateElement): boolean {
  return childrenOf(state, element.code).some(
    (kid) => isListItemType(kid.type) || childrenOf(state, kid.code).length > 0,
  )
}

/** 字典容器不把键元素当普通字段（键值已经是记录头） */
export function contentKidsOf(state: StateElement[], element: StateElement): StateElement[] {
  return childrenOf(state, element.code).filter(
    (kid) => element.type !== 'dictionary' || !isDictionaryKeyElement(state, kid),
  )
}

/** 一条扁平记录里的字段（直接标量孩子，按 code 数字序）；`allowed` 给了就只留这几个 code */
function flatFieldsOf(
  card: Card,
  kids: StateElement[],
  holder: Record<string, unknown>,
  tree: Tree,
  allowed: string[] | undefined,
): PanelFlatField[] {
  return kids
    .filter((kid) => allowed === undefined || allowed.includes(kid.code))
    .map((kid) => ({
      code: kid.code,
      name: kid.name,
      value: valueTextOf(card, kid, holder[kid.code], tree),
    }))
}

/** 扁平容器节点：记录按列并排（整行放不下由渲染层换行）/ 窄到一条都放不下时每条一块，两种形态的记录内容逐字相同 */
export function flatNodeOf(
  card: Card,
  element: StateElement,
  records: Record<string, unknown>[],
  tree: Tree,
  options: RenderOptions,
): PanelFlatNode {
  const allowed = options.flatFields?.get(element.code)
  const kids = contentKidsOf(card.state, element)
  const flat: PanelFlatRecord[] = records.map((record) => {
    const key = keyOf(element, record)
    const own = isListItemType(element.type) ? undefined : ownTextOf(card, element, record, tree)
    return {
      ...(key === undefined ? {} : { key, keyName: element.name }),
      ...(own === undefined ? {} : { own, ownName: element.name }),
      fields: flatFieldsOf(card, kids, record, tree, allowed),
    }
  })
  const minWidth = minWidthOf(flat, options.showNames)
  const recordWidth = recordWidthOf(flat, options.showNames)
  const stacked = options.width !== undefined && options.width < recordWidth
  return {
    kind: stacked ? 'stacked' : 'columns',
    code: element.code,
    name: element.name,
    minWidth,
    recordWidth,
    records: flat,
  }
}

/** 被压平的容器在这一层落的节点：有记录 ⇒ 扁平节点；真空 ⇒「无」；筛空 ⇒ 不落节点（整支剪掉） */
export function promotedFlatNodeOf(
  card: Card,
  element: StateElement,
  records: Record<string, unknown>[],
  tree: Tree,
  options: RenderOptions,
): PanelFlatNode | PanelEmptyNode | undefined {
  if (records.length > 0) return flatNodeOf(card, element, records, tree, options)
  if (options.filter?.source === element.code) return undefined
  return { kind: 'empty', code: element.code, name: element.name }
}
