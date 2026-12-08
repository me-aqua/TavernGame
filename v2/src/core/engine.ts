/**
 * 引擎（CONTRACT §4）：跑一回合。
 *
 * 一回合 = 一条 `action` 事件 + 按 `chain` 顺序逐节点调用模型 + 收尾。
 * 每个节点按 `retryCount` 最多试 `1 + retryCount` 次：一次尝试里的工具调用要么全生效、要么全丢弃，
 * 失败就带着上一轮的错误块重试，耗尽则抛最后一次的错误（不返回存档）。
 * 三个纯函数（`resolveNodePreset` / `applyWrite` / `advanceTime`）单独拆出来，
 * 因为它们各自有一条不许出错的规矩，而规矩要能单测。
 *
 * 四条不许破的：
 *   · **不修改入参**：`save` / `card` / `presets` / `nodePresets` 只读，返回新的 save；
 *   · **只有 output 节点的文本进故事流**（narration），其余节点只进 `trace` 事件；
 *   · **模型从本地映射解析**（`tg2.nodeModels` 那一片），卡里没有、也不许有模型绑定；
 *   · **中止 = 什么都不写**：`E_ABORTED` 抛出时调用方拿回的还是原存档。
 *
 * 调试读数**落盘**：每跑完一个节点追加一条 `trace`（提示词 / 思考 / 每次尝试的工具调用与错误 / 返回 /
 * 用量 / 耗时 / 预设），回合末尾追加一条 `turnStats`（总耗时 / 总用量 / 吞吐）。
 * 两者既进 `save.events`，也经 `onEvent` 实时发出去 —— 对话页重开旧存档时不用再跑模型
 * 就能看见当时每一步（老板 2026-11-25 的口径：调试内联进故事流）。
 */
import { t } from '../i18n'
import { PROVIDER_TIMEOUT_MS, startDeadline } from './deadline'
import { AppError } from './errors'
import { mockReply } from './mock'
import { buildPrompt } from './prompt'
import { failureBlockOf } from './retry-prompt'
import { elementOfPath, PRE_INJECT_PROMPT_ID, toolsForNode, validateCard, validateSave } from './schema'
import { withTurnSnapshot } from './snapshots'
import {
  advanceTime,
  arrayRootOf,
  arrayValueFits,
  childrenOf,
  enumValueFits,
  formatTime,
  integerStepFits,
  integerValueFits,
  fieldWriteCoveredBy,
  isFieldRef,
  isInsideContainer,
  valueFits,
  isTimeValue,
  normalizeWriteValue,
  pathsOf,
  WriteValueError,
  type WriteValueProblem,
  refElementOf,
  refPathsOf,
  refTreeIssues,
  refValueIssues,
  assignIdsDeep,
  itemIdsOf,
  sortedEntriesOf,
} from './statetree'
import {
  patchFieldLayer,
  dictionaryTableWrite,
  dictionaryColumnWrite,
  containerWrite,
  writtenSlotOf,
  type ContainerWriteProblem,
} from './state-write'
import { advanceTimeArgsOf, writeStateArgsOf } from './tool-definitions'
import type {
  Card,
  ChainNode,
  ItemObject,
  Preset,
  ProviderReply,
  ProviderToolCall,
  Save,
  SaveEvent,
  StateElement,
  TimeMode,
  TimeUnit,
  TimeValue,
  TokenUsage,
  TraceAttempt,
  TraceAttemptError,
  TraceDetail,
  TraceToolCall,
  Tree,
} from './types'

// `advanceTime` 的语义是公历推进（`statetree.ts`），这里转出一份：老的调用方写的还是 `engine.ts`
export { advanceTime }

/** 流式回调看到的事件：落盘事件 + 只在内存里过的 `chunk` */
export type StreamEvent = SaveEvent | { type: 'chunk'; text: string }

export interface RunTurnArgs {
  card: Card
  save: Save
  /** 本机预设池（`tg2.presets` 整张表） */
  presets: Preset[]
  /** 这张卡那一片映射（`tg2.nodeModels[cardId]`），可以缺省 */
  nodePresets?: Record<string, string>
  action: string
  /**
   * 回退用的流式开关：节点解析到的预设**缺** `streaming` 这一格（旧预设 / 旧存档）时才用它，
   * 缺省 false = 整段回来才上屏（`PlayPage` 按旧全局设置传）。
   */
  streaming?: boolean
  onEvent?: (event: StreamEvent) => void
  signal?: AbortSignal
}

export interface RunTurnResult {
  save: Save
  events: SaveEvent[]
}

const now = () => new Date().toISOString()

function timeAt(card: Card, tree: Tree): TimeValue {
  const value = tree[timePathOf(card)]
  if (!isTimeValue(value, timeElementOf(card).timeMode)) {
    throw new AppError('E_VALIDATION', { message: t('error.timeTree'), nextStep: t('next.home') })
  }
  return value
}

function aborted(): AppError {
  return new AppError('E_ABORTED')
}

/**
 * 时间元素（卡里唯一的那一个，`state[0]`）。引擎这一层只负责从卡里取出它；
 * 推进本身住在 `statetree.ts`，允许哪些单位由它的 `timeMode` 决定。
 */
function timeElementOf(card: Card): StateElement {
  const time = card.state[0]
  if (!time || time.type !== 'time') {
    throw new AppError('E_VALIDATION', { message: t('issue.timeFirst'), nextStep: t('next.editor') })
  }
  return time
}

/** 时间元素的值路径：`tree` 里它永远是自己的 code（时间没有孩子） */
function timePathOf(card: Card): string {
  return pathsOf(card.state, timeElementOf(card).code)[0]
}

/**
 * 往状态树写一个值，返回**新** tree（入参一个字都不改）。
 *
 * 合法路径 = `node.writable` 里某个引用覆盖的权限路径（`pathsOf`；引用可以是元素 code、
 * `<code>.0`、数组容器 `2.4`，或数组字段 `2.4.1`）；其余一律 `E_CHAIN`。时间只能走 `advance_time`；
 * 结构体没有自身值；值的类型由元素决定（文字 / 整数含上下限与单次步幅 / 下拉白名单），不符合 ⇒ `E_VALIDATION`。
 *
 * 数组三种写法（权限引用决定模型能用哪种）：
 *   · 数组容器 `2.4` + 无 id ⇒ **整表替换**（可增删项目，新 item 的 id 由机器生成）；
 *   · 数组容器 `2.4` + `op: 'add'` ⇒ **追加一条**（`value` 是完整 item，id 由机器按这个数组当前最大 + 1 生成）；
 *   · 数组容器 `2.4` + `id` + `value`（`op: 'update'`）⇒ **换一条**（只换那一条、不能新增 / 改 id）；
 *   · 数组容器 `2.4` + `id` + `delete: true`（`op: 'delete'`）⇒ **删一条**（走与整表删 item 同一条引用级联检查）；
 *   · 数组字段 `2.4.1` ⇒ 一个**长度 = 当前项目数**的数组，逐个 item 只改这一格（不增删项目、不动别的字段）。
 *
 * 字典（阶段 5）与数组**共用同一个入口**，写法形状逐字相同（`x.0` 是键列、条目身份是隐藏 `id`）：
 *   · 字典容器 `3` + 无 id ⇒ 整表替换；键值必须给、模板字段缺了按类型补默认值；落盘按**键升序**；
 *   · 字典容器 `3` + `op: 'add'` ⇒ 新增一条（键值必须给、同表内唯一；id 取当前最大 + 1，落盘按键升序）；
 *   · 字典容器 `3` + `id` + `value` ⇒ 换一条（换完按键值重排；其余条目原样）；
 *   · 字典容器 `3` + `id` + `delete: true` ⇒ 删一条（同一套引用级联）；
 *   · 字段列 `3.0` / `3.1` ⇒ 按键升序后逐条写这一格（长度 = 条数，不增删条目）。
 *
 * **嵌套容器**用 `parent_ids` 寻址：目标容器 `2.4.2.2` 里那一格，`parent_ids` = 它每一层**祖先容器**的
 * item / entry id（`["id_1"]`），从最外层到最近一层、**外层在前**；顶层容器给 `[]` 或省略。
 * 层数 / id / 形状对不上 ⇒ `E_VALIDATION` 且 tree 一个字不动。
 *
 * 判序：先权限（`E_CHAIN`）再值（`E_VALIDATION`）。按条写只认容器（数组 / 字典）**值路径**，且要求
 * **容器权限**（容器自己的引用，或 object / array / dictionary 祖先容器的引用）—— 只有字段引用时不授权；
 * 目标容器自己的 code 或任一**容器**祖先的 code 在 `writable` 里就够（标量祖先不算）。
 */
export function applyWrite({
  card,
  node,
  tree,
  path,
  value,
  id,
  delete: deleting,
  op,
  parent_ids,
}: {
  card: Card
  node: ChainNode
  tree: Tree
  path: string
  value?: unknown
  /** 按条写的地址：目标容器里一条已存在的 item / entry id（非字符串 ⇒ `E_VALIDATION`） */
  id?: unknown
  /** `true` ⇒ 按 id 删一条（与 `value` 互斥） */
  delete?: unknown
  /** `set`（缺省）/ `add` / `update` / `delete`；认不出 ⇒ `E_VALIDATION` */
  op?: unknown
  /** 嵌套容器的祖先 item / entry id，**外层在前**；顶层容器给 `[]` 或省略 */
  parent_ids?: unknown
}): Tree {
  const element = elementOfPath(card.state, path)
  const field = isFieldRef(card.state, path) ? refElementOf(card.state, path) : undefined
  if (element?.type === 'time') {
    throw new AppError('E_CHAIN', {
      message: t('error.writeTime', { node: node.id }),
      nextStep: t('next.editor'),
      detail: { nodeId: node.id, path },
    })
  }
  const coveredRefs = node.writable.flatMap((ref) => refPathsOf(card.state, ref))
  /** 写源容器 ⇒ 自动获得直接引用者的**自身值**写权限（字段写不传播、反向不传播） */
  const derived = new Set<string>()
  for (const element of card.state) {
    if (element.type !== 'ref' || element.refSource === undefined) continue
    if (!coveredRefs.includes(element.refSource)) continue
    // 顶层 ref：自身值就是它的值路径；容器里的 ref：自身值是那个字段列（更深也一样）
    // 但容器里的 ref 带子元素时不派生：字段列写会连关系子元素一起替换
    if (isInsideContainer(card.state, element.code) && childrenOf(card.state, element.code).length > 0) {
      continue
    }
    const ownPath = isInsideContainer(card.state, element.code)
      ? element.code
      : pathsOf(card.state, element.code)[0]
    if (ownPath !== undefined) derived.add(ownPath)
  }
  const covered =
    derived.has(path) ||
    coveredRefs.includes(path) ||
    // 字段写：逐字引用，或者它的**容器**祖先（容器写 ⊇ 字段写；字段引用不授权整表）
    (field !== undefined && fieldWriteCoveredBy(card.state, node.writable, path))
  if (!covered) {
    throw new AppError('E_CHAIN', {
      message:
        element || field
          ? t('error.writeNotAllowed', { node: node.id, path })
          : t('error.writeMissing', { path }),
      nextStep: t('next.editor'),
      detail: { nodeId: node.id, path, writable: node.writable },
    })
  }
  if (!element && !field) {
    throw new AppError('E_CHAIN', {
      message: t('error.writeMissing', { path }),
      nextStep: t('next.editor'),
      detail: { path },
    })
  }
  // 关系子元素：ref 恰好一个目标，子元素没有「先有目标」这条前置（写它们只看自己的权限）
  /** 值 / 范围不合就报这一条（中文，带上路径与类型，方便排障） */
  const reject = () =>
    new AppError('E_VALIDATION', {
      message: t('error.valueNotFit', { path }),
      nextStep: t('next.editor'),
      detail: { path, value, type: (element ?? field)?.type },
    })
  /** 值层已经给出具体报文（键规则 / 条目形状）：直接用它，不把「坏在键上」压成一句通用的话 */
  const rejectWithMessage = (message: string) =>
    new AppError('E_VALIDATION', {
      message,
      nextStep: t('next.editor'),
      detail: { path, type: (element ?? field)?.type },
    })
  /** 归一化失败（未知键 / 同字段写两次 / 同名歧义）：中文消息点名路径与出问题的字段 */
  const rejectNormalize = (problem: WriteValueProblem) =>
    new AppError('E_VALIDATION', {
      message:
        problem.kind === 'unknown'
          ? t('error.writeValueUnknown', { path, key: problem.key })
          : problem.kind === 'duplicate'
            ? t('error.writeValueDuplicate', { path, field: problem.field })
            : t('error.writeValueAmbiguous', {
                path,
                name: problem.name,
                fields: problem.fields.join(t('prompt.enumSeparator')),
              }),
      nextStep: t('next.editor'),
      detail: { path, ...problem },
    })
  /** 按条写的地址 / id 不合：中文报文点名路径与 id（`detail` 至少带 `{ path, id }`） */
  const rejectItem = (key: string, extra: Record<string, unknown> = {}): AppError =>
    new AppError('E_VALIDATION', {
      message: t(key, { path, id: String(id), ...extra }),
      nextStep: t('next.editor'),
      detail: { path, id, ...extra },
    })
  /** 按条写「写不成」的那一条：地址 / id 走 `rejectItem`，值层的具体报文原样用，其余归通用 / 归一化那句 */
  const writeProblem = (problem: ContainerWriteProblem): AppError =>
    problem.kind === 'item'
      ? rejectItem(problem.key, problem.extra)
      : problem.kind === 'message'
        ? rejectWithMessage(problem.message)
        : problem.kind === 'normalize'
          ? rejectNormalize(problem.problem)
          : reject()
  /** 把提示词的中文名 / 自身 换成 code；归一化失败 ⇒ 点名字段的 E_VALIDATION */
  const normalize = (incoming: unknown): unknown | undefined => {
    try {
      return normalizeWriteValue(card.state, path, incoming)
    } catch (cause) {
      if (cause instanceof WriteValueError) throw rejectNormalize(cause.problem)
      throw cause
    }
  }
  /**
   * 落盘前的最后一道：改完的树必须仍然全树合法（引用指向的 item / entry 要还在）。
   * 按 id 删的级联检查走这一条；**所有坏掉的引用一起点名**（删一条被多处引用的条目时，
   * 报的不是「碰巧排在最前」那一个，而是一整份引用者清单）。
   */
  const commit = (nextTree: Tree): Tree => {
    const refIssues = refTreeIssues(card, nextTree)
    if (refIssues.length > 0) {
      throw new AppError('E_VALIDATION', {
        message: refIssues.map((issue) => issue.message).join(t('prompt.fieldSeparator')),
        nextStep: t('next.editor'),
        detail: { code: refIssues[0].code, path: refIssues[0].path },
      })
    }
    return nextTree
  }
  // 按条写（`op`: add / update / delete；`id` + `value` / `id` + `delete:true` 折成后两个，等价）：
  // 地址 = 容器（数组 / 字典）的值路径 + 一条已存在的 id，嵌套容器再给 `parent_ids`。
  // 权限已在上面按容器口径判过；值树那半（逐层重建 item）住在 `state-write`。
  // 返回 `undefined` ⇒ 这次是 `set`（整表 / 字段列），落到下面那两条路。
  if (op !== undefined || id !== undefined || deleting !== undefined) {
    const written = containerWrite({
      state: card.state,
      tree,
      path,
      op,
      parentIds: parent_ids,
      value,
      id,
      deleting,
    })
    if (written !== undefined && 'problem' in written) throw writeProblem(written.problem)
    if (written !== undefined) return commit(written.tree)
  }
  // 字段列（`2.4.1` / `3.0` / `3.1` 这类引用，没有值路径）：整列替换。
  // 值**按容器层嵌套**：最外层长度 = 容器当前条数；路上每穿过一个 array 字段就多一层数组，
  // 每层长度 = 那一层的当前条数；最内层按字段类型判。形状不对 ⇒ `E_VALIDATION`，tree 不动。
  // 字典的条目顺序不是语义（D8.3）：`value[i]` 对应**键升序后的第 i 条**（D9.2 / DC6），
  // 所以先按 key 排一份再套补丁，落盘时再排一次（改键值会换顺序）。
  if (element === undefined) {
    const container = arrayRootOf(card.state, path) as string
    const containerElement = card.state.find((item) => item.code === container)
    const stored = tree[container]
    const current =
      containerElement?.type === 'dictionary' && Array.isArray(stored)
        ? sortedEntriesOf(card.state, containerElement, stored)
        : stored
    const incoming = normalize(value)
    const patched =
      incoming === undefined ? undefined : patchFieldLayer(card.state, container, current, path, incoming)
    if (patched === undefined) throw reject()
    if (containerElement?.type === 'dictionary') {
      const written = dictionaryColumnWrite(card.state, containerElement, patched as ItemObject[])
      if ('message' in written) throw rejectWithMessage(written.message)
      if (!('entries' in written)) throw reject()
      return commit({ ...tree, [container]: written.entries })
    }
    return commit({ ...tree, [container]: patched as Tree[string] })
  }
  // 值的类型与范围由元素决定；数字 / 下拉的规矩与卡校验同一份（`statetree`），这里不重写
  if (element.type === 'text') {
    if (typeof value !== 'string') throw reject()
  } else if (element.type === 'enum') {
    if (!enumValueFits(element, value)) throw reject()
  } else if (element.type === 'integer') {
    // 模型可能把 JSON 数字写成字符串（schema 的 `value` 两样都收）：数字字符串按整数收下，
    // 落进 tree 的是**数字**；非数字串（`"abc"` / 空串）照旧拒，然后才查上下限与单次步幅。
    const numeric = typeof value === 'string' ? Number(value.trim()) : value
    if (typeof value === 'string' && value.trim() === '') throw reject()
    if (!integerValueFits(element, numeric) || !integerStepFits(element, numeric, tree[path])) throw reject()
    value = numeric
  } else if (element.type === 'array') {
    // 数组整表替换：先归一中文字段名，再补 / 保留隐藏 id（旧 id 必须原样带回，新 item 由机器生成）
    const incoming = normalize(value)
    if (incoming === undefined || !Array.isArray(incoming)) throw reject()
    const oldIds = new Set(itemIdsOf(tree[path]))
    const supplied = itemIdsOf(incoming)
    for (const id of supplied) {
      if (!oldIds.has(id)) {
        throw new AppError('E_VALIDATION', {
          message: t('error.writeValueUnknown', { path, key: id }),
          nextStep: t('next.editor'),
          detail: { path, id },
        })
      }
    }
    const withIds = assignIdsDeep(card.state, element, incoming, tree[path])
    if (!arrayValueFits(card.state, path, withIds)) throw reject()
    value = withIds
  } else if (element.type === 'dictionary') {
    // 字典整表替换：归一中文字段名 → 旧 id 必须都在、新条目由机器编号 → 按键值升序 → 再过一遍值规则
    const incoming = normalize(value)
    if (incoming === undefined || !Array.isArray(incoming)) throw reject()
    const written = dictionaryTableWrite(card.state, element, incoming as ItemObject[], tree[path])
    if ('message' in written) throw rejectWithMessage(written.message)
    if (!('entries' in written)) throw reject()
    value = written.entries
  } else if (element.type === 'ref') {
    const [refIssue] = refValueIssues(card.state, element, value, tree)
    if (refIssue !== undefined) {
      throw new AppError('E_VALIDATION', {
        message: refIssue,
        nextStep: t('next.editor'),
        detail: { path, code: element.code },
      })
    }
    if (!valueFits(card.state, element, value)) throw reject()
  }
  return commit({ ...tree, [path]: value as Tree[string] })
}

/**
 * 一个节点的模型从哪来（§4.1）：映射里有它 ⇒ 按 id 在池子里找；没有 ⇒ 池子的第一个。
 * 找不到就报 `E_VALIDATION` —— **不静默退回第一个**（那会让「预设被删了」看起来像正常）。
 */
export function resolveNodePreset({
  presets,
  nodePresets,
  nodeId,
}: {
  presets: Preset[]
  nodePresets?: Record<string, string>
  nodeId: string
}): Preset {
  const mappedId = nodePresets?.[nodeId]
  if (mappedId !== undefined) {
    const mapped = presets.find((preset) => preset.id === mappedId)
    if (mapped) return mapped
    throw new AppError('E_VALIDATION', {
      message: t('error.presetGone', { node: nodeId }),
      nextStep: t('next.settings'),
      detail: { nodeId, presetId: mappedId },
    })
  }
  const first = presets[0]
  if (!first) {
    throw new AppError('E_VALIDATION', {
      message: t('error.noPreset'),
      nextStep: t('next.settings'),
      detail: { nodeId },
    })
  }
  return first
}

/**
 * 执行一个被允许的工具调用，返回新 tree、两条事件（`tool` + `write`）、一句执行结果，
 * 以及**被寻址那一格**的前后快照（`before` / `after`）。
 * `result` 只进 trace 的「工具调用」那一格（给人看），不参与任何状态；
 * `before` / `after` 是提示词 `<上游工具调用>` 段要展示的状态变化（`advance_time` = 时间串，
 * `write_state` = 目标值 / 字段引用取整个容器列表）。
 *
 * 工具权限**只看 `toolsForNode`**（由 `writable` 的数据类型派生）—— 它同时也是喂给模型的工具表，
 * 所以「模型能叫什么」与「引擎许不许可」是同一份名单。
 */
function runTool({
  card,
  node,
  tree,
  name,
  args,
}: {
  card: Card
  node: ChainNode
  tree: Tree
  name: string
  args: Record<string, unknown>
}): { tree: Tree; events: SaveEvent[]; result: string; before: unknown; after: unknown } {
  if (!toolsForNode(card, node).includes(name)) {
    throw new AppError('E_CHAIN', {
      message: t('error.toolNotAllowed', { node: node.id, tool: name }),
      nextStep: t('next.editor'),
      detail: { nodeId: node.id, tool: name },
    })
  }
  const at = now()
  if (name === 'advance_time') {
    // 能走到这里就说明时间元素在 `node.writable` 里（`toolsForNode` 只在这种情况下发这个工具），
    // 所以这一分支只看参数与模式，不再问一遍权限。实参名与 provider 声明的 schema 同一份。
    const { amount, unit } = advanceTimeArgsOf(args)
    const element = timeElementOf(card)
    const path = timePathOf(card)
    const mode = element.timeMode as TimeMode
    const current = timeAt(card, tree)
    const next = advanceTime(current, amount as number, unit as TimeUnit, { mode })
    return {
      tree: { ...tree, [path]: next },
      events: [
        { type: 'tool', text: name, detail: { name, args }, at },
        { type: 'write', text: path, detail: { path, value: next }, at },
      ],
      result: formatTime(next, mode),
      before: formatTime(current, mode),
      after: formatTime(next, mode),
    }
  }
  // 实参名与 provider 声明的 schema 同一份（`tool-definitions.ts`）
  const { path, value, id, delete: deleting, op, parent_ids } = writeStateArgsOf(args)
  if (typeof path !== 'string') {
    throw new AppError('E_VALIDATION', {
      message: t('error.field', { field: 'path' }),
      nextStep: t('next.editor'),
      detail: { nodeId: node.id, args },
    })
  }
  const next = applyWrite({ card, node, tree, path, value, id, delete: deleting, op, parent_ids })
  /** 被寻址那一格：按条写取目标容器自己的列表（嵌套按 `parent_ids` 下钻），字段引用取所属容器列表 */
  const slotOf = (target: Tree) =>
    writtenSlotOf({ state: card.state, tree: target, path, op, parentIds: parent_ids, id, deleting })
  const before = slotOf(tree)
  const after = slotOf(next)
  // 事件记的是**真正落进 tree 的值**（数字字符串已被收成数字；按条写 / 整表写就是新列表；
  // 数组字段写的是那一列的值，tree 里没有一条独立路径可以取）
  const written = after.containerOp ? after.value : isFieldRef(card.state, path) ? value : next[path]
  return {
    tree: next,
    events: [
      { type: 'tool', text: name, detail: { name, args }, at },
      { type: 'write', text: path, detail: { path, value: written }, at },
    ],
    result: typeof written === 'object' ? JSON.stringify(written) : String(written),
    before: before.value,
    after: after.value,
  }
}

function sumUsage(usage: TokenUsage | null, reply: ProviderReply): TokenUsage | null {
  if (!reply.usage) return usage
  if (!usage) return { ...reply.usage }
  return {
    inputTokens: usage.inputTokens + reply.usage.inputTokens,
    outputTokens: usage.outputTokens + reply.usage.outputTokens,
    totalTokens: usage.totalTokens + reply.usage.totalTokens,
  }
}

/** 每秒输出 token 数：没有用量、或耗时为 0（量不出速率）时给 `null` */
function tpsOf(usage: TokenUsage | null, durationMs: number): number | null {
  if (!usage || durationMs <= 0) return null
  return usage.outputTokens / (durationMs / 1000)
}

/**
 * 失败调用落在哪条值路径上：`advance_time` 是时间元素的自身值路径；
 * 工具名不在节点工具表里时没有路径可写 ⇒ `（无）`（契约 §4「工具执行失败」块）。
 */
function failurePathOf(card: Card, node: ChainNode, call: ProviderToolCall): string {
  if (!toolsForNode(card, node).includes(call.name)) return t('prompt.retryNone')
  if (call.name === 'advance_time') return timePathOf(card)
  const { path } = writeStateArgsOf(call.args)
  return typeof path === 'string' ? path : t('prompt.retryNone')
}

// 跑一回合：校验 -> 记行动 -> 逐节点调模型与执行工具 -> 收尾（返回新 save）
export async function runTurn({
  card,
  save,
  presets,
  nodePresets,
  action,
  streaming = false,
  onEvent,
  signal,
}: RunTurnArgs): Promise<RunTurnResult> {
  validateCard(card)
  validateSave(save, card)
  if (signal?.aborted) throw aborted()

  const turnStartedAt = Date.now()
  const turn = save.turn + 1
  const events: SaveEvent[] = []
  /** 本回合所有节点的用量之和（turnStats 用） */
  let totalUsage: TokenUsage | null = null

  /** 落盘事件（同时转发给 onEvent） */
  const push = (event: SaveEvent) => {
    events.push(event)
    onEvent?.(event)
  }

  push({ type: 'action', text: action, at: now() })

  let tree: Tree = save.tree
  /** 本回合已执行节点的输出，按节点 id 索引（提示词的上游段从这里取） */
  const outputs: Record<string, string> = {}
  /** 本回合已执行节点**最终成功**的调用，按节点 id 索引（提示词的 `<上游工具调用·…>` 段从这里取） */
  const upstreamToolCalls: Record<string, TraceToolCall[]> = {}
  /** 这张卡的时间模式：真 provider 的工具表按它收窄 `advance_time.unit` 的枚举（卡已校验过） */
  const timeMode = timeElementOf(card).timeMode as TimeMode
  /**
   * 「前置注入」的正文（每张卡 / 快照里 `pre-inject` 那一块，§5）：整回合只取一次。
   * 它进不进请求由**当前节点**的开关决定（`node.reads` 含 `pre-inject`）—— 见 `runNode`；
   * 打开时每个节点、每次尝试都用同一段，重试只改 user 提示词末尾的失败块。
   * 老卡缺这一块 ⇒ 空串（不发空 system 消息）。
   */
  const preInjection = card.prompts.find((prompt) => prompt.id === PRE_INJECT_PROMPT_ID)?.body ?? ''

  /**
   * 跑一个节点：最多 `1 + retryCount` 次模型尝试。
   *
   * 一次尝试 = 一次模型调用 + 执行它回的全部工具调用；**这次尝试是原子的** —— 任一工具失败 ⇒
   * 这一轮的 tree 与 `tool` / `write` 事件全部丢弃，本回合的 tree 一个字不动、事件一条不落。
   * 还有剩余次数 ⇒ 把上一轮的错误拼成 `<工具执行失败>` 块追加到提示词末尾再调；耗尽 ⇒ 抛**最后一次**的错误。
   * 成功 ⇒ 返回这次尝试的 tree / 事件 / trace 读数（提交由调用方做）。
   */
  async function runNode({
    node,
    preset,
    tree,
    basePrompt,
  }: {
    node: ChainNode
    preset: Preset
    tree: Tree
    basePrompt: string
  }): Promise<{
    tree: Tree
    toolCalls: TraceToolCall[]
    events: SaveEvent[]
    reply: ProviderReply
    prompt: string
    attempts: TraceAttempt[]
    durationMs: number
  }> {
    const attempts: TraceAttempt[] = []
    const retryCount = node.retryCount ?? 0
    // 流式按**这个节点解析到的预设**决定：预设写了布尔就看它，缺这一格（旧预设）才回退调用方参数。
    // 请求体与 chunk 用的是同一个生效值，所以「预设关了、旧全局开着」不会漏出半截正文。
    const nodeStreaming = typeof preset.streaming === 'boolean' ? preset.streaming : streaming
    // 只有 output 节点把 onChunk 交出去：非 output 节点即使流式请求，也不上屏（正文只进 trace）
    const onChunk =
      node.type === 'output' && nodeStreaming
        ? (text: string) => onEvent?.({ type: 'chunk', text })
        : undefined
    // 前置注入按**当前节点**的开关：节点没读`pre-inject` ⇒ 交空串（provider 不发 system 消息）。
    // 一次取好、整个节点的每次重试都用这一份。
    const nodePreInjection = node.reads.includes(PRE_INJECT_PROMPT_ID) ? preInjection : ''
    let prompt = basePrompt
    let durationMs = 0

    for (let attemptIndex = 0; ; attemptIndex += 1) {
      if (signal?.aborted) throw aborted()
      // 计时只包住模型调用（工具执行与事件记账不算进去）；重试时累加这一节点的全部尝试
      const startedAt = Date.now()
      let reply: ProviderReply
      if (preset.provider === 'mock') {
        reply = await mockReply({
          card,
          node,
          turn,
          action,
          prompt,
          onChunk,
          signal,
          delayMs: preset.mockChunkDelayMs ?? 0,
        })
      } else {
        // 真 provider 才按需把 AI SDK 那一块拉进来：首屏不必为可能用不到的网络层付体积。
        // 🔴 240 秒那颗定时器要在 import **之前**起：它必须在「这次调用开始」时就存在，
        //    而不是等 chunk 下载完 —— 否则一个慢网络就能把「超时」变成永远等不到。
        const deadline = startDeadline(PROVIDER_TIMEOUT_MS)
        try {
          const { callProvider } = await import('./provider')
          reply = await callProvider({
            preset,
            prompt,
            // 工具表**按 writable 覆盖到的值派生**（与 runTool 的许可同一份名单）；
            // `advance_time.unit` 的枚举再按这张卡的时间模式收窄（模型看不到模式外的单位）
            tools: toolsForNode(card, node),
            timeMode,
            // 前置注入：这一段是 system 消息，不在 prompt 里（重试也只换 prompt 的末尾）；
            // 节点关掉开关时这里是空串，provider 只发 user。
            preInjection: nodePreInjection,
            streaming: nodeStreaming,
            onChunk,
            signal,
            deadline,
          })
        } finally {
          deadline.clear()
        }
      }
      durationMs += Date.now() - startedAt

      if (signal?.aborted) throw aborted()
      totalUsage = sumUsage(totalUsage, reply)

      const toolCalls: TraceToolCall[] = []
      const attemptEvents: SaveEvent[] = []
      let workingTree = tree
      let failure: { record: TraceAttemptError; cause: AppError; call: ProviderToolCall } | null = null
      for (const call of reply.toolCalls) {
        try {
          const executed = runTool({ card, node, tree: workingTree, name: call.name, args: call.args })
          workingTree = executed.tree
          toolCalls.push({
            name: call.name,
            args: call.args,
            result: executed.result,
            before: executed.before,
            after: executed.after,
          })
          attemptEvents.push(...executed.events)
        } catch (cause) {
          // 工具执行抛的都是 AppError；别的错误是产品 bug，照原样冒出去（不吞、不重试）
          if (!(cause instanceof AppError)) throw cause
          failure = {
            record: {
              tool: call.name,
              path: failurePathOf(card, node, call),
              code: cause.code,
              message: cause.message,
            },
            cause,
            call,
          }
          break
        }
      }

      attempts.push({ index: attemptIndex, toolCalls, error: failure?.record ?? null })
      // 成功：只有这一次尝试的 tree / 事件生效（唯一会提交给本回合的那一份）
      if (!failure)
        return { tree: workingTree, toolCalls, events: attemptEvents, reply, prompt, attempts, durationMs }
      // 失败：workingTree / attemptEvents 到此为止（不入 tree、不落事件）；耗尽就抛最后一次的错误
      if (attemptIndex === retryCount) throw failure.cause
      prompt = `${basePrompt}\n\n${failureBlockOf({ card, node, error: failure.record, call: failure.call })}`
    }
  }

  for (const node of card.chain) {
    if (signal?.aborted) throw aborted()
    push({ type: 'node', text: node.name, detail: { id: node.id, type: node.type }, at: now() })

    const preset = resolveNodePreset({ presets, nodePresets, nodeId: node.id })

    // 提示词里的状态值读的是**本回合此刻**的 tree：前面的节点写进去的东西，后面节点看得见
    // （写入同时累积进本回合的 tree，回合收尾与叙事一起提交进新 save）。
    // 重试时这一段是 base prompt，错误块由 `runNode` 追加在它末尾。
    const basePrompt = buildPrompt({
      card,
      save: { ...save, tree },
      node,
      action,
      outputs,
      toolCalls: upstreamToolCalls,
    })
    const done = await runNode({ node, preset, tree, basePrompt })
    tree = done.tree
    for (const event of done.events) push(event)

    const trace: TraceDetail = {
      nodeId: node.id,
      nodeName: node.name,
      nodeType: node.type,
      presetId: preset.id,
      prompt: done.prompt,
      thinking: done.reply.reasoning,
      toolCalls: done.toolCalls,
      attempts: done.attempts,
      output: done.reply.text,
      usage: done.reply.usage,
      durationMs: done.durationMs,
      tps: tpsOf(done.reply.usage, done.durationMs),
      turn,
    }
    push({ type: 'trace', text: node.name, detail: trace, at: now() })

    if (node.type === 'output') push({ type: 'narration', text: done.reply.text, at: now() })
    outputs[node.id] = done.reply.text
    upstreamToolCalls[node.id] = done.toolCalls
  }

  const totalMs = Date.now() - turnStartedAt
  push({
    type: 'turnStats',
    text: `turn ${turn}`,
    detail: { turn, totalMs, usage: totalUsage, tps: tpsOf(totalUsage, totalMs) },
    at: now(),
  })

  const nextSave: Save = withTurnSnapshot(
    { ...save, tree, events: [...save.events, ...events], turn, updatedAt: now() },
    save,
  )
  // 提交之前再验一次：本回合写进 tree 的东西必须让整份存档仍然合法（时间格尤其）。
  // 不合法 ⇒ 抛中文错误、不返回新存档，调用方按「本回合没发生」处理。
  validateSave(nextSave, card)
  return { save: nextSave, events }
}
