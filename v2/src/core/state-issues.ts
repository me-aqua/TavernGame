/**
 * 状态树与链的**问题清单**（`CONTRACT §6.1`）：保存按钮与 `validateCard` 共用这一份。
 *
 * 两条口径不在这里重写：
 *   · 值路径怎么算 ⇒ `pathsOf`；值像不像 ⇒ `valueFits`（字典的键规则 / 条目形状 ⇒ `dictionaryValueIssues`）；
 *   · 编号铁律（孩子从 1 起连续、父 code 存在、深度 ≤ 5）是**所有**元素共有的，
 *     数组 / 字典的字段定义也照这一条（它们是 `state[]` 里的元素）。
 *
 * 数组（阶段 3）多出来的四条：
 *   · 数组必须有 ≥1 个字段；`object` / `array` 字段必须有孩子；
 *   · 数组字段不能是 `time`（直接字段或嵌套子孙都不行）；
 *   · **标量字段和普通节点同权**：可以同时有自己的值和子字段（item 里值住 `<code>.0` + 孩子）；
 *   · 初始值表里，数组只占它自己的 code 一条（`2.4.1` / `2.4.0` 都是多余路径）。
 *
 * 字典（阶段 5）多出来的四条：
 *   · 字典**必须**有键元素 `<D>.0`，键元素只能 text / integer / enum、不能有孩子、不能删；
 *   · 孩子顺序是「`0` 打头，之后 1..n 递增」（`0` 是键元素，不是自身值槽）；
 *   · `x.0` 的「自身值槽」禁令只对**字典键元素**豁免，任何非字典父下的 `.0` 照旧非法；
 *   · 条目形状与键值规则在**值层**（`dictionaryValueIssues`），卡初始值与存档树共用同一把尺。
 */
import { t } from '../i18n'
import {
  CODE,
  INTEGER_LIMIT,
  MAX_DEPTH,
  childrenOf,
  codeDepth,
  dictionaryKeyOf,
  isDictionaryKeyElement,
  isInsideContainer,
  isRecord,
  parentOfCode,
} from './state-codes'
import { dictionaryValueIssues, integerRangeOf, valueFits } from './state-values'
import { elementOfPath, pathsOf } from './state-data'
import { panelIssues } from './panels'
import { isFieldRef } from './state-refs'
import { isItemId, refDefinitionIssues, refIdOf, refPointerOf, refValueIssues } from './state-ref-type'
import { HOLIDAY_GROUPS } from './holidays'
import { TIME_MODES, isTimeValue } from './timevalue'
import type { Card, Holidays, Save, StateElement, Tree } from './types'
import type { ErrorCode } from './errors'

/**
 * 一条卡问题。`code` = 出问题的状态元素 code（卡级问题给 `''`），`path` = 更细的路径
 * （如 `2.4.0`）或 `''`，`message` = 中文。
 *
 * `errorCode` 是 `validateCard` 抛第一条时用的错误码（CONTRACT §6：结构错 `E_VALIDATION`、
 * 链的规矩错 `E_CHAIN`）—— 一张清单一个真源，别让保存按钮和引擎各判一套。
 */
export interface CardIssue {
  code: string
  path: string
  message: string
  errorCode: ErrorCode
}

/** 三个节日勾选齐全且都是布尔（组名从 `holidays.ts` 走：加组时这里自动跟上） */
function holidaysFit(holidays: Holidays | undefined): boolean {
  if (holidays === undefined) return false
  return HOLIDAY_GROUPS.every((group) => typeof holidays[group] === 'boolean')
}

/** 一个元素最近的「字典键元素」祖先（没有 ⇒ undefined）：键元素不能有孩子，`.0` 只在它这一位合法 */
function keyAncestorOf(state: StateElement[], element: StateElement): StateElement | undefined {
  for (let at = parentOfCode(element.code); at !== undefined; at = parentOfCode(at)) {
    const candidate = state.find((item) => item.code === at)
    if (candidate !== undefined && isDictionaryKeyElement(state, candidate)) return candidate
  }
  return undefined
}

/**
 * 字典定义这一半（值那一半在 `dictionaryValueIssues`）：
 *   · 必须有键元素 `<D>.0`；
 *   · 键元素只能是 text / integer / enum；
 *   · 键元素不能有孩子；
 *   · 除键元素外不需要别的孩子（空模板 = 只有键的字典，合法）。
 */
function dictionaryDefinitionIssues(state: StateElement[], element: StateElement): CardIssue[] {
  const issues: CardIssue[] = []
  const add = (code: string, message: string) =>
    issues.push({ code, path: code, message, errorCode: 'E_VALIDATION' })
  const key = dictionaryKeyOf(state, element)
  if (key === undefined) {
    add(element.code, t('issue.dictionaryKeyMissing', { code: element.code }))
    return issues
  }
  if (key.type !== 'text' && key.type !== 'integer' && key.type !== 'enum') {
    add(key.code, t('issue.dictionaryKeyElementType', { code: element.code, key: key.code, type: key.type }))
  }
  if (childrenOf(state, key.code).length > 0) {
    add(key.code, t('issue.dictionaryKeyChild', { code: key.code }))
  }
  return issues
}

/** 一个根元素的初始值表要覆盖哪些值路径：`pathsOf` 就是口径（数组只占一条） */
function initialIssues(card: Card): CardIssue[] {
  const issues: CardIssue[] = []
  const add = (code: string, path: string, message: string) =>
    issues.push({ code, path, message, errorCode: 'E_VALIDATION' })
  for (const element of card.state) {
    // 初始值只许住在根元素身上：子元素带这一格（哪怕是 undefined）就是坏卡
    if (element.code.includes('.')) {
      if ('initial' in element) add(element.code, '', t('issue.childInitial', { code: element.code }))
      continue
    }
    // 时间根的初始值是时间值本身，归时间那一族判（模式 / 六格旧形状）
    if (element.type === 'time') continue
    if (!('initial' in element)) {
      add(element.code, '', t('issue.missingInitial', { code: element.code }))
      continue
    }
    if (!isRecord(element.initial)) {
      add(element.code, '', t('issue.initialTable', { code: element.code }))
      continue
    }
    const table = element.initial
    const paths = pathsOf(card.state, element.code)
    const known = new Set(paths)
    for (const path of paths) {
      if (!(path in table)) add(element.code, path, t('issue.initialMissingPath', { path }))
    }
    for (const path of Object.keys(table)) {
      if (!known.has(path)) add('', path, t('issue.initialExtraPath', { path }))
    }
    for (const path of paths) {
      if (!(path in table)) continue
      const owner = elementOfPath(card.state, path)
      if (owner === undefined || !valueFits(card.state, owner, table[path])) {
        add(owner?.code ?? '', path, t('issue.initialValue', { path }))
      }
    }
    // 字典的初始值：键规则 / 条目形状各说各的（报文点名键，与存档校验同一把尺）
    for (const path of paths) {
      if (!(path in table)) continue
      const owner = elementOfPath(card.state, path)
      if (owner?.type !== 'dictionary') continue
      for (const message of dictionaryValueIssues(card.state, owner, table[path])) {
        add(owner.code, path, message)
      }
    }
  }
  return issues
}

/**
 * 状态元素这一半的清单。数组的字段定义也是元素，所以编号 / 深度 / 类型这几条对它们自动成立；
 * 数组特有的几条（字段数、容器字段必须有孩子、时间不能做字段）在这里按「在不在数组子树里」判。
 */
function stateIssues(card: Card, checkInitial: boolean): CardIssue[] {
  const issues: CardIssue[] = []
  const add = (code: string, path: string, message: string) =>
    issues.push({ code, path, message, errorCode: 'E_VALIDATION' })
  const state = card.state
  if (!Array.isArray(state) || state.length === 0) {
    add('', '', t('issue.stateEmpty'))
    return issues
  }
  const codes = new Set(state.map((item) => item.code))

  for (const element of state) {
    const badCode = !CODE.test(element.code)
    if (badCode) add(element.code, element.code, t('issue.badCode', { code: element.code }))
    // 键元素 `<D>.0` 是唯一合法的 `.0`；它自己的子孙再出现 `.0` 由 `dictionaryDefinitionIssues` 报在键元素上
    const keyElement = isDictionaryKeyElement(state, element)
    const underKey = keyAncestorOf(state, element) !== undefined
    if (
      !badCode &&
      !keyElement &&
      !underKey &&
      element.code !== '0' &&
      element.code.split('.').includes('0')
    ) {
      add(element.code, element.code, t('issue.ownSlot', { code: element.code }))
    }
    if (codeDepth(element.code) > MAX_DEPTH) {
      add(element.code, element.code, t('issue.depth', { code: element.code, max: MAX_DEPTH }))
    }
    if (!['time', 'text', 'integer', 'enum', 'array', 'dictionary', 'ref'].includes(element.type)) {
      add(element.code, element.code, t('issue.badType', { code: element.code, type: String(element.type) }))
    }
    const parent = parentOfCode(element.code)
    if (parent !== undefined && !codes.has(parent)) {
      add(element.code, element.code, t('issue.parentMissing', { code: element.code, parent }))
    }
  }
  const seen = new Set<string>()
  const duplicate = state.map((element) => element.code).find((code) => seen.has(code) || !seen.add(code))
  if (duplicate !== undefined) add(duplicate, duplicate, t('issue.duplicateCode', { code: duplicate }))

  const first = state[0]
  if (first.code !== '0' || first.type !== 'time') add(first.code, '', t('issue.timeFirst'))
  const timeElements = state.filter((element) => element.type === 'time')
  if (timeElements.length > 1) add(timeElements[1].code, '', t('issue.timeUnique'))
  for (const time of timeElements) {
    if (childrenOf(state, time.code).length > 0) add(time.code, '', t('issue.timeChild', { code: time.code }))
  }

  // 根层也要 1..n（`0` 是时间，占第一格）：删顶层元素后的重排由这一条兜住
  const roots = state
    .filter((item) => CODE.test(item.code) && parentOfCode(item.code) === undefined && item.code !== '0')
    .map((item) => Number(item.code))
    .sort((left, right) => left - right)
  const badRoot = roots.find((segment, index) => segment !== index + 1)
  if (badRoot !== undefined) add(String(badRoot), '', t('issue.rootNumbering', { code: String(badRoot) }))

  for (const element of state) {
    const children = childrenOf(state, element.code)
    // 兄弟编号：数组 / 普通节点从 1 起、严格升序；**字典**的键元素占 `0`，模板字段从 1 起、严格升序。
    // 都**允许断号**（删掉中间一格后，后面的 code 不重排的卡照样合法 —— 样例卡的 2.4 / 2.6 就是这样）。
    // 根层仍是 1..n（见上一条）。
    const segments = children.map((child) => Number(child.code.split('.').at(-1)))
    const numbered =
      segments.length === 0 ||
      (element.type === 'dictionary'
        ? segments[0] === 0 &&
          segments.every((segment, index) => index === 0 || segment > segments[index - 1])
        : segments[0] === 1 &&
          segments.every((segment, index) => index === 0 || segment > segments[index - 1]))
    if (!numbered) add(element.code, '', t('issue.childNumbering', { code: element.code }))
    const field = isInsideContainer(state, element.code)
    // 容器子树里只有时间不能当字段；标量字段可以和普通节点一样**有自身值 + 子字段**
    if (field && element.type === 'time') add(element.code, '', t('issue.timeField', { code: element.code }))
    if (element.type === 'dictionary') {
      issues.push(...dictionaryDefinitionIssues(state, element))
      continue
    }
    if (element.type === 'array') {
      if (children.length === 0) add(element.code, '', t('issue.emptyArray', { code: element.code }))
      continue
    }
    // 数字 / 下拉的专属格子：上下限与白名单本身坏没坏（与初始值无关，永远判）
    if (element.type === 'integer') issues.push(...integerIssues(element))
    else if (element.type === 'enum') issues.push(...enumIssues(element))
    else if (element.type === 'ref') issues.push(...refDefinitionIssues(state, element))
    if (element.type !== 'time') continue
    // 时间元素：模式、节日格子、时间值本身（存量）：三条各自独立，缺一条就说一条
    const mode = element.timeMode
    if (mode === undefined || !TIME_MODES.includes(mode)) {
      add(element.code, '', t('issue.timeMode', { code: element.code }))
    } else {
      if (mode === 'days-minute') {
        if ('holidays' in element) add(element.code, '', t('issue.holidaysInDays', { code: element.code }))
      } else if (!holidaysFit(element.holidays)) {
        add(element.code, '', t('issue.holidays', { code: element.code }))
      }
      if (checkInitial) {
        if (!('initial' in element)) add(element.code, '', t('issue.missingInitial', { code: element.code }))
        else if (!isTimeValue(element.initial, mode)) {
          add(element.code, '', t('issue.timeValue', { code: element.code }))
        }
      }
    }
  }
  if (checkInitial) issues.push(...initialIssues(card))
  issues.push(...refTreeIssues(card, initialTreeOfLoose(card)))
  return issues
}

/** 初值树的容错版：坏卡（缺 initial / 坏 code）也能拿来做引用检查，不抛错 */
function initialTreeOfLoose(card: Card): Tree {
  const tree: Tree = {}
  for (const root of card.state) {
    if (root.code.includes('.')) continue
    if (root.type === 'time') {
      if (root.initial !== undefined) tree[root.code] = root.initial as Tree[string]
      continue
    }
    if (isRecord(root.initial)) Object.assign(tree, root.initial)
  }
  return tree
}

/** 全树的引用值 + 数组 item id 问题（卡初始值 / 存档树共用一把尺） */
export function refTreeIssues(card: Card, tree: Tree): CardIssue[] {
  const issues: CardIssue[] = []
  for (const element of card.state) {
    if (element.type !== 'ref') continue
    const [path] = pathsOf(card.state, element.code)
    if (path === undefined || !(path in tree)) continue
    for (const message of refValueIssues(card.state, element, tree[path], tree)) {
      issues.push({ code: element.code, path, message, errorCode: 'E_VALIDATION' })
    }
  }
  for (const element of card.state) {
    if (element.type !== 'array') continue
    const [path] = pathsOf(card.state, element.code)
    if (path === undefined || !(path in tree)) continue
    const items = tree[path]
    if (!Array.isArray(items)) continue
    {
      const seen = new Set<string>()
      for (const item of items) {
        const id = isRecord(item) ? item.id : undefined
        if (!isItemId(id)) {
          issues.push({
            code: element.code,
            path,
            message: t('issue.itemIdMissing', { code: element.code }),
            errorCode: 'E_VALIDATION',
          })
          continue
        }
        if (seen.has(id)) {
          issues.push({
            code: element.code,
            path,
            message: t('issue.itemIdDuplicate', { code: element.code, id }),
            errorCode: 'E_VALIDATION',
          })
        }
        seen.add(id)
      }
    }
    for (const item of items) {
      if (isRecord(item)) issues.push(...itemRefIssues(card, element.code, item, tree, path))
    }
    issues.push(...nestedIdIssues(card, element.code, items, path))
  }
  // 字典条目里的引用（`3.4` / `3.5.1` 这种）：条目值是普通对象，用同一把 `itemRefIssues` 逐字段走
  for (const element of card.state) {
    if (element.type !== 'dictionary') continue
    const [path] = pathsOf(card.state, element.code)
    if (path === undefined || !(path in tree)) continue
    const entries = tree[path]
    if (!Array.isArray(entries)) continue
    for (const entry of entries) {
      if (isRecord(entry)) issues.push(...itemRefIssues(card, element.code, entry, tree, path))
    }
  }
  return issues
}

/** 嵌套数组里的 item id 也要有、且不重复（数组各自编号） */
function nestedIdIssues(card: Card, code: string, items: unknown[], path: string): CardIssue[] {
  const issues: CardIssue[] = []
  for (const field of childrenOf(card.state, code)) {
    for (const item of items) {
      if (!isRecord(item)) continue
      const nested = item[field.code]
      if (!Array.isArray(nested)) continue
      const seen = new Set<string>()
      for (const entry of nested) {
        const id = isRecord(entry) ? entry.id : undefined
        if (!isItemId(id)) {
          issues.push({
            code: field.code,
            path,
            message: t('issue.itemIdMissing', { code: field.code }),
            errorCode: 'E_VALIDATION',
          })
          continue
        }
        if (seen.has(id)) {
          issues.push({
            code: field.code,
            path,
            message: t('issue.itemIdDuplicate', { code: field.code, id }),
            errorCode: 'E_VALIDATION',
          })
        }
        seen.add(id)
      }
      issues.push(...nestedIdIssues(card, field.code, nested, path))
    }
    for (const item of items) {
      if (!isRecord(item)) continue
      const value = item[field.code]
      if (!Array.isArray(value) && isRecord(value)) {
        issues.push(...nestedIdIssues(card, field.code, [value], path))
      }
    }
  }
  return issues
}

/** 一个 item 里的引用字段（含嵌套数组 / 对象字段）逐个判值 */
function itemRefIssues(
  card: Card,
  container: string,
  item: Record<string, unknown>,
  tree: Tree,
  path: string,
): CardIssue[] {
  const issues: CardIssue[] = []
  for (const field of childrenOf(card.state, container)) {
    const value = item[field.code]
    if (value === undefined) continue
    if (field.type === 'ref') {
      for (const message of refValueIssues(card.state, field, refPointerOf(card.state, field, value), tree)) {
        issues.push({ code: field.code, path, message, errorCode: 'E_VALIDATION' })
      }
      // 关系子元素自己也可能再挂 ref：验完指针继续往下走
      if (isRecord(value)) issues.push(...itemRefIssues(card, field.code, value, tree, path))
      continue
    }
    if (field.type === 'array' && Array.isArray(value)) {
      for (const nested of value) {
        if (isRecord(nested)) issues.push(...itemRefIssues(card, field.code, nested, tree, path))
      }
      continue
    }
    if (field.type === 'dictionary' && Array.isArray(value)) {
      for (const nested of value) {
        if (isRecord(nested)) issues.push(...itemRefIssues(card, field.code, nested, tree, path))
      }
      continue
    }
    if (isRecord(value)) {
      // 标量字段也可能有孩子（text + ref 子元素）：一样往下走，不做类型过滤
      issues.push(...itemRefIssues(card, field.code, value, tree, path))
    }
  }
  return issues
}
/** 数字元素的上下限 / 步幅本身坏没坏（顺序、正负、整数、上限都与校验同一把尺） */
function integerIssues(element: StateElement): CardIssue[] {
  const issue = (message: string): CardIssue[] => [
    { code: element.code, path: '', message, errorCode: 'E_VALIDATION' },
  ]
  const numbers = [element.min, element.max, element.stepMin, element.stepMax].filter(
    (value) => value !== undefined,
  )
  if (!numbers.every((value) => Number.isInteger(value) && Math.abs(value as number) <= INTEGER_LIMIT)) {
    return issue(t('issue.integerBounds', { code: element.code }))
  }
  const { min, max, stepMin, stepMax } = integerRangeOf(element)
  if (min > max || stepMin > stepMax || stepMin < 0) {
    return issue(t('issue.integerBounds', { code: element.code }))
  }
  return []
}

/** 下拉白名单：非空、不重复、都是字符串 */
function enumIssues(element: StateElement): CardIssue[] {
  const values = element.values
  const okValues =
    Array.isArray(values) &&
    values.length > 0 &&
    values.every((value) => typeof value === 'string') &&
    new Set(values).size === values.length
  if (!okValues) {
    return [
      {
        code: element.code,
        path: '',
        message: t('issue.enumValues', { code: element.code }),
        errorCode: 'E_VALIDATION',
      },
    ]
  }
  return []
}

/** 链的规矩（`CONTRACT §6.1`）：输出个数与位置、时间个数、id 非空且唯一、上游只能往前读、引用必须存在 */
function chainIssues(card: Card): CardIssue[] {
  const issues: CardIssue[] = []
  const add = (message: string, errorCode: ErrorCode) =>
    issues.push({ code: '', path: '', message, errorCode })
  const chain = Array.isArray(card.chain) ? card.chain : []
  if (chain.length === 0) {
    add(t('error.chainEmpty'), 'E_CHAIN')
    return issues
  }
  // C6：id 是 `readsUpstream` 的身份，空串 / 全空白都不行（非字符串形状由 `validateNode` 先拦）
  chain.forEach((node, index) => {
    if (typeof node.id === 'string' && node.id.trim() !== '') return
    add(t('error.chainIdEmpty', { index: index + 1 }), 'E_CHAIN')
  })
  const ids = chain.map((node) => node.id)
  const duplicate = ids.find((id, index) => ids.indexOf(id) !== index)
  if (duplicate !== undefined) add(t('error.chainDuplicate', { node: duplicate }), 'E_CHAIN')
  const outputs = chain.filter((node) => node.type === 'output').length
  if (outputs !== 1) add(t('error.chainOutput', { count: outputs }), 'E_CHAIN')
  const times = chain.filter((node) => node.type === 'time').length
  if (times !== 1) add(t('error.chainTime', { count: times }), 'E_CHAIN')
  // 输出节点固定最后一位：别的节点不许排在它后面（时间 / 普通节点的位置不受限）
  if (chain[chain.length - 1].type !== 'output') add(t('error.chainOutputLast'), 'E_CHAIN')

  const promptIds = new Set((Array.isArray(card.prompts) ? card.prompts : []).map((prompt) => prompt.id))
  // 引用可以是一个元素 code、一个 `<code>.0`（只取自身值），也可以是一个**数组字段**引用
  // （`2.4.1` = 所有 item 里的那一格）。认不出来的两者都不算。
  const known = (ref: string) => elementOfPath(card.state, ref) !== undefined || isFieldRef(card.state, ref)
  const positions = new Map(chain.map((node, index) => [node.id, index]))
  chain.forEach((node, index) => {
    for (const ref of node.readsUpstream) {
      const at = positions.get(ref)
      if (at === undefined || at >= index)
        add(t('error.upstreamNotBefore', { node: node.id, ref }), 'E_CHAIN')
    }
    // 输出节点只产故事：`writable` 必须是空的（它就住在别人的卡里也得守这一条）
    if (node.type === 'output' && node.writable.length > 0)
      add(t('error.outputWritable', { node: node.id }), 'E_CHAIN')
    for (const ref of node.reads) {
      if (!promptIds.has(ref) && !known(ref))
        add(t('error.readsMissing', { node: node.id, ref }), 'E_VALIDATION')
    }
    for (const ref of node.writable) {
      if (!known(ref)) add(t('error.writesMissing', { node: node.id, ref }), 'E_VALIDATION')
    }
  })
  return issues
}

/**
 * 整卡的问题清单：状态树 + 链的规矩 + 面板表形状，一条一个 `{ code, path, message, errorCode }`；
 * 干净卡 ⇒ `[]`。保存按钮拿它当「能不能写盘」的判据，`validateCard` 拿它抛第一条 —— 两边不会各判一套。
 *
 * `initial: false` ⇒ **初始值这一族整块不判**（缺根 / 少路径 / 多键 / 值不符 / 子元素带 initial 都不报）：
 * 存档编辑器改的是卡快照的非初始字段，卡快照里的初始值早就展开成 `save.tree`，存档模式也不显示它。
 */
export function cardIssues(card: Card, options: { initial?: boolean } = {}): CardIssue[] {
  return [...stateIssues(card, options.initial !== false), ...chainIssues(card), ...panelIssues(card)]
}

/**
 * 存档编辑器保存前的兼容性清单：**新的卡快照必须容得下这一份存档的当前树** ——
 * 每条值路径都还在、没有多出来的键、每个值仍符合元素的类型与上下限（时间按模式判、数组按 item 形状判、
 * 字典按条目列表 / 键规则判）。
 * **不看初始值**：初始值是卡的种子，这一局的当前值住在 `save.tree`（契约 §6.2）。
 */
export function saveTreeIssues(card: Card, tree: Tree): CardIssue[] {
  const issues: CardIssue[] = []
  const paths = new Set(card.state.flatMap((element) => pathsOf(card.state, element.code)))
  for (const path of paths) {
    if (!(path in tree)) {
      issues.push({
        code: codeOfPath(card.state, path),
        path,
        message: t('issue.saveTreeMissing', { path }),
        errorCode: 'E_VALIDATION',
      })
    }
  }
  for (const path of Object.keys(tree)) {
    if (!paths.has(path)) {
      issues.push({ code: '', path, message: t('issue.saveTreeExtra', { path }), errorCode: 'E_VALIDATION' })
    }
  }
  // 字典值先按**键规则 / 条目形状**判（报文点名键，比通用的「值类型不对」更准）；顺序在通用值检查之前
  for (const element of card.state) {
    if (element.type !== 'dictionary') continue
    const [path] = pathsOf(card.state, element.code)
    if (path === undefined || !(path in tree)) continue
    for (const message of dictionaryValueIssues(card.state, element, tree[path])) {
      issues.push({ code: element.code, path, message, errorCode: 'E_VALIDATION' })
    }
  }
  for (const element of card.state) {
    const [path] = pathsOf(card.state, element.code)
    if (path === undefined || !(path in tree)) continue
    if (!valueFits(card.state, element, tree[path])) {
      issues.push({
        code: element.code,
        path,
        message: t('issue.saveTreeValue', { path }),
        errorCode: 'E_VALIDATION',
      })
    }
  }
  issues.push(...refTreeIssues(card, tree))
  return issues
}

/**
 * 一个 ref 在这一局当前树里的全部指针：顶层就一条；数组 item 里每个实例各一条
 * （嵌套数组 / 对象字段里的也一起走），每一处都经 `refPointerOf` 取它自己的那一格。
 */
function currentPointersOf(state: StateElement[], tree: Tree, element: StateElement): unknown[] {
  if (!isInsideContainer(state, element.code)) {
    const [path] = pathsOf(state, element.code)
    return path !== undefined && path in tree ? [refPointerOf(state, element, tree[path])] : []
  }
  // 容器里的字段：从最外层容器的当前值往下走，item / entry 是值、字段 code 是键
  let root: string | undefined
  for (let at: string | undefined = element.code; at !== undefined; at = parentOfCode(at)) {
    const type = state.find((item) => item.code === at)?.type
    if (type === 'array' || type === 'dictionary') root = at
  }
  if (root === undefined) return []
  const out: unknown[] = []
  /** 在一个 item / 嵌套容器里收这个 ref 字段的每一处指针 */
  const walk = (container: string, value: unknown): void => {
    if (Array.isArray(value)) {
      for (const item of value) if (isRecord(item)) walk(container, item)
      return
    }
    if (!isRecord(value)) return
    for (const child of childrenOf(state, container)) {
      if (!(child.code in value)) continue
      const fieldValue = value[child.code]
      if (child.code === element.code) {
        out.push(refPointerOf(state, element, fieldValue))
        continue
      }
      if (child.type === 'array' || child.type === 'dictionary') walk(child.code, fieldValue)
      else if (isRecord(fieldValue) && childrenOf(state, child.code).length > 0) {
        walk(child.code, fieldValue)
      }
    }
  }
  walk(root, tree[root])
  return out
}

/**
 * 存档模式（从某一份存档进它的卡编辑页）的 **ref 定义自由度**（阶段 4 补充契约 §4）。
 *
 * `prevCard` 是这一局现在的快照（`save.cardSnapshot`），`nextCard` 是草稿，`save.tree` 是这一局的当前值。
 * 绑定存档之后 ref 定义只许**放宽** —— 会把这一局已有的值弄坏或换意思的改动一律拒绝：
 *   · 冻结：`refSource` / `refFields` / 类型 / 子元素 schema；
 *   · 筛选：移除永远允许；新增或改字段 / 值 ⇒ 当前每一条引用都得满足新筛选。
 * ref 没有 `min` / `max`（恰好一个目标），所以没有「放宽 / 收紧数量」这一族判据。
 * 拒绝消息点名**存档 id / 引用元素 / 当前值 / 新约束**（§4 末条）。
 *
 * 卡模式（活卡编辑）不该调用它：改活卡只影响新存档，旧存档看自己的 `cardSnapshot`。
 */
export function refChangeIssues(prevCard: Card, nextCard: Card, save: Save): CardIssue[] {
  const issues: CardIssue[] = []
  const separator = t('prompt.enumSeparator')
  for (const before of prevCard.state) {
    if (before.type !== 'ref') continue
    const after = nextCard.state.find((element) => element.code === before.code)
    if (after === undefined) continue
    // 当前值住在**上一份快照**那张定义的路径下（草稿换了定义，值不会跟着搬）；
    // 数组 item 里的 ref 没有自己的值路径，这时路径用元素 code
    const pointers = currentPointersOf(prevCard.state, save.tree, before)
    const path = pathsOf(prevCard.state, before.code)[0] ?? before.code
    const current = currentRefTextOf(pointers)
    const add = (message: string): void => {
      issues.push({ code: before.code, path, message, errorCode: 'E_VALIDATION' })
    }
    if (after.type !== 'ref') {
      add(t('issue.refBoundType', { save: save.id, code: before.code, current, type: after.type }))
      continue
    }
    // 定义本身被换过（源 / 投影 / 子元素 schema）⇒ 冻结；这时再拿「当前值满足不满足」去判
    // 已经没意义（值是按旧定义存的），所以只报冻结那几条
    let frozen = false
    if (before.refSource !== after.refSource) {
      frozen = true
      add(
        t('issue.refBoundSource', {
          save: save.id,
          code: before.code,
          current,
          source: String(after.refSource),
        }),
      )
    }
    const beforeFields = before.refFields ?? []
    const afterFields = after.refFields ?? []
    if (!sameList(beforeFields, afterFields)) {
      frozen = true
      add(
        t('issue.refBoundFields', {
          save: save.id,
          code: before.code,
          current,
          fields: afterFields.join(separator),
        }),
      )
    }
    if (childSchemaText(prevCard.state, before.code) !== childSchemaText(nextCard.state, after.code)) {
      frozen = true
      add(
        t('issue.refBoundChildren', {
          save: save.id,
          code: before.code,
          current,
          fields: childrenOf(nextCard.state, after.code)
            .map((child) => child.code)
            .join(separator),
        }),
      )
    }
    if (frozen) continue
    const filter = after.refFilter
    if (filter !== undefined && !sameFilter(before.refFilter, filter)) {
      // 当前值按**旧定义**解析（源 / 投影没变，只多了新筛选），看目标 item 满不满足；
      // 指针原样传（嵌套源是 `{ scope, id }`，拆成 id 会丢掉 scope）
      const filtered: StateElement = { ...before, refFilter: filter }
      const failing = pointers.filter(
        (pointer) => refValueIssues(prevCard.state, filtered, pointer, save.tree).length > 0,
      )
      if (failing.length > 0) {
        add(
          t('issue.refBoundFilter', {
            save: save.id,
            code: before.code,
            current,
            ids: failing.map((pointer) => refIdOf(pointer) ?? '').join(separator),
            field: filter.field,
            value: JSON.stringify(filter.value),
          }),
        )
      }
    }
  }
  return issues
}

/** 这一局当前的引用值长什么样：每处一个 id（嵌套源写 `上一层 > … > id`），多处之间用 `；` 连接 */
function currentRefTextOf(pointers: unknown[]): string {
  if (pointers.length === 0) return t('issue.refBoundEmpty')
  return pointers
    .map((pointer) => {
      if (isRecord(pointer) && Array.isArray(pointer.scope)) {
        return [...pointer.scope, String(pointer.id)].join(' > ')
      }
      const id = refIdOf(pointer)
      return id === undefined ? t('issue.refBoundEmpty') : id
    })
    .join(t('prompt.fieldSeparator'))
}

/** 两个字符串数组逐位相等（投影顺序也算定义的一部分） */
function sameList(left: string[], right: string[]): boolean {
  return left.length === right.length && left.every((item, index) => item === right[index])
}

/** 筛选条件相等（字段与值都相同才算没改；移除 = 放宽，不在这里判） */
function sameFilter(left: StateElement['refFilter'], right: StateElement['refFilter']): boolean {
  if (left === undefined || right === undefined) return left === right
  return left.field === right.field && left.value === right.value
}

/**
 * 引用子元素的 schema 指纹：code / 类型 / 类型专属格子 / 孩子递归。
 * **名字与备注不算**：它们是显示标签，不是「这一局的值怎么解释」的一部分。
 */
function childSchemaText(state: StateElement[], code: string): string {
  return JSON.stringify(childrenOf(state, code).map((child) => childSchemaOf(state, child)))
}

function childSchemaOf(state: StateElement[], element: StateElement): Record<string, unknown> {
  return {
    code: element.code,
    type: element.type,
    values: element.values ?? null,
    min: element.min ?? null,
    max: element.max ?? null,
    stepMin: element.stepMin ?? null,
    stepMax: element.stepMax ?? null,
    timeMode: element.timeMode ?? null,
    holidays: element.holidays ?? null,
    refSource: element.refSource ?? null,
    refFields: element.refFields ?? null,
    refFilter: element.refFilter ?? null,
    children: childrenOf(state, element.code).map((child) => childSchemaOf(state, child)),
  }
}

/**
 * 一条值路径属于哪个元素 code（错误清单点回哪一行）：叶子路径就是自己的 code，
 * 有孩子的节点自身值路径 `<code>.0` 归它的父元素；对不上任何元素 ⇒ `''`（卡级问题）。
 */
function codeOfPath(state: StateElement[], path: string): string {
  if (state.some((element) => element.code === path)) return path
  const base = path.endsWith('.0') ? path.slice(0, -2) : ''
  return base !== '' && state.some((element) => element.code === base) ? base : ''
}
