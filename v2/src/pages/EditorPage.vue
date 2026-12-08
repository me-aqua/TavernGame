<script setup lang="ts">
/**
 * 编辑器（SPEC §5）：左状态树（可拖宽）· 工作流细条（固定宽，下半区是两个显示面板列表）·
 * 中编辑（可拖，包在 `EditorMiddle` 里）· 右公共提示词（可拖）。
 *
 * **一份文件两种模式**，因为表单、栏宽、状态机都该是同一套：
 *   · 卡模式 `#/edit/:cardId`：改 `tg2.cards` 里这张卡，模型写 `tg2.nodeModels[cardId]`；
 *   · 存档模式 `#/edit-save/:saveId`：改的是**这一份存档的 `cardSnapshot`（深拷贝）**与它自己的
 *     `save.nodeModels`，`tg2.cards` 一个字节都不动。**结构锁死**：状态元素不能加 / 删（新元素、加子元素、
 *     删除都不渲染）、没有节点增删排序、卡名不可改；名字 / 备注 / 初值 / 提示词块 / 节点提示词 /
 *     历史轮数 / 眼睛 / 模型预设照常可改。
 *
 * 三条口径：
 *   · **编辑只改内存草稿**：字段一改只动草稿，顶栏【保存】才校验 + 落盘（`[data-save-card]`）。
 *     校验不过 ⇒ 不写盘、草稿保留、中文错误清单可点回那一格；修好再点保存；成功提示 3 秒后自己消失。
 *     **硬校验过了之后**再看保存警告（`saveWarnings`：没人读写的状态元素 / 没有读 / 没有写的节点）：
 *     有警告先弹 `[data-save-warning]`，取消 ⇒ 什么都不写，仍然保存 ⇒ 走同一条写盘路径（§5）。
 *     有没保存的改动时点【返回】先弹确认（取消 = 留在编辑器）。
 *   · **模型不进卡**：中栏那一格改的是节点映射 —— 卡模式 `tg2.nodeModels[cardId][nodeId]`，
 *     存档模式 `save.nodeModels[nodeId]`；映射**不属于卡草稿**，所以它照旧即时写。
 *     卡模式第一次打开会铺一条「每个节点 → 池子里第一个预设」的映射（没有预设就不铺）；
 *     存档没有自己的映射时先按卡级那一片显示，玩家真改哪一格才把整片写进存档；
 *   · **自由度只有两个**（左宽、右宽），中栏恒为余量；细条宽度固定，不参与拖拽。
 *
 * **拖拽换序**（阶段 4 补充契约 / 阶段 6 契约 §4）：左栏同一父的兄弟行、右栏整列提示词、工作流细条的
 * 时间 / 普通节点都能拖；置顶的 `0 时间` / `开场` / `前置注入` / 输出节点不是拖源、别的行也不能插到它们前面。
 * 落点按目标行中线判前 / 后；能不能换由 `core/reorder` 与 `core/chain-edit` 的纯函数判，
 * 被拒就**零写入**（草稿、盘上都不动）。换序后同层重编号、被拖子树整段改名，选中的行跟着映射到新 code；
 * 节点换序只改数组顺序，顺手清掉失效的 `readsUpstream` 并弹一条非阻塞提示。
 *
 * 两种模式保存时校验的东西不一样（CONTRACT §6.2）：
 *   · 卡模式：整卡（含初始值）必须合法，`cardIssues` 一条都不能有；
 *   · 存档模式：初始值不判（它只是新建存档的种子），改判**新快照容不容得下这一份存档的当前树** ——
 *     `saveTreeIssues` 给出路径级的清单；ref 定义另由 `refChangeIssues` 按「绑定存档只许放宽」判
 *     （冻结换源 / 换投影 / 换类型 / 换子元素，收紧筛选与上下限要看这一局的当前值）。
 *     不兼容 ⇒ 不写盘、草稿保留、错误点回那一格。
 */
import { computed, onMounted, ref } from 'vue'
import ConfirmDialog from '../components/ConfirmDialog.vue'
import EditorMiddle from '../components/EditorMiddle.vue'
import ErrorPanel from '../components/ErrorPanel.vue'
import PanelLists from '../components/PanelLists.vue'
import PromptList from '../components/PromptList.vue'
import SaveErrors from '../components/SaveErrors.vue'
import SaveWarnings from '../components/SaveWarnings.vue'
import StateTree from '../components/StateTree.vue'
import WorkflowStrip from '../components/WorkflowStrip.vue'
import { asAppError, storage } from '../app-context'
import { cloneCard, nextPromptId, nextStateCode } from '../cards'
import { useEditorChain } from '../composables/useEditorChain'
import { useEditorColumns } from '../composables/useEditorColumns'
import { useEditorHistory } from '../composables/useEditorHistory'
import { useEditorPanels } from '../composables/useEditorPanels'
import { useEditorReorder } from '../composables/useEditorReorder'
import { useEditorSave } from '../composables/useEditorSave'
import type { AppError } from '../core/errors'
import { isPinnedPrompt, validateCard, validateSave } from '../core/schema'
import {
  addChild,
  conversionWarningsOf,
  removeNodeWithMapping,
  setElementTypeWithMapping,
  setInitial,
  setTimeMode,
} from '../core/statetree'
import type { CardIssue } from '../core/statetree'
import type {
  Card,
  ChainNode,
  NodeModels,
  Preset,
  PromptBlock,
  Save,
  StateElement,
  StateType,
  TimeMode,
  TreeValue,
} from '../core/types'
import { t } from '../i18n'
import { REPO_URL } from '../repo'
import { routeHash } from '../router'

const props = defineProps<{ cardId?: string; saveId?: string }>()

/** 两个 id 只来一个（路由层保证）；页面按 key 重挂，所以 setup 时定死 */
const cardId = props.cardId
const saveId = props.saveId
/** 存档模式：编辑目标是这一份存档，不是卡带库 */
const editingSave = saveId !== undefined

const card = ref<Card | null>(null)
/** 存档模式：正在编辑的那一份（`cardSnapshot` 就是中栏改的东西） */
const save = ref<Save | null>(null)
const presets = ref<Preset[]>([])
/** 卡模式：整张 `tg2.nodeModels`（写回时要带上别的卡那几片） */
const models = ref<NodeModels>({})
/** 当前正在编辑的节点映射：卡模式 = `tg2.nodeModels[cardId]`；存档模式 = `save.nodeModels`（没有就看卡级那一片） */
const nodePresets = ref<Record<string, string>>({})
const error = ref<AppError | null>(null)
/** 草稿动过没有（点【返回】时决定要不要确认） */
const dirty = ref(false)

/** 保存流程（硬校验 → 警告层 → 写盘）与它的读数（错误清单 / 成功提示） */
const { saveIssues, savedOk, pendingWarnings, saveCard, confirmSave, cancelSave, hideSaved } = useEditorSave({
  draft: () => card.value,
  snapshot: () => (editingSave ? save.value : null),
  writeCard,
  writeSave,
  saved: () => (dirty.value = false),
})

/**
 * 等着确认的那件事：删元素 / 删提示词 / 删节点 / 换时间模式 / 换类型（有一份损失清单时）/ 带着改动离开。
 */
const pending = ref<
  | { kind: 'state'; code: string }
  | { kind: 'prompt'; id: string }
  | { kind: 'node'; id: string }
  | { kind: 'mode'; mode: TimeMode; select: HTMLSelectElement }
  | { kind: 'convert'; code: string; type: StateType; select: HTMLSelectElement; warnings: string[] }
  | { kind: 'back' }
  | null
>(null)

/** 撤销 / 复原：两摞有界栈；restore 负责放回卡、标脏、收起成功提示与错误面板 */
const { canUndo, canRedo, snapshot, undo, redo } = useEditorHistory(
  () => card.value,
  (next) => {
    card.value = next
    dirty.value = true
    hideSaved()
    error.value = null
    saveIssues.value = []
  },
  () => pending.value === null,
)
const selectedNodeId = ref<string | null>(null)
const selectedCode = ref<string | null>(null)
const selectedPromptId = ref<string | null>(null)
const selectedPanelId = ref<string | null>(null)
// 左右栏宽与拖拽：夹取规则 / 双击复位 / 松手落盘都住在 composable 里。rowEl 给模板当四栏横带的 ref
const rowEl = ref<HTMLElement | null>(null)
const { columns, loadColumns, startDrag, resetColumns } = useEditorColumns(rowEl, (cause) => {
  error.value = cause
})
const selectedNode = computed(
  () => card.value?.chain.find((node) => node.id === selectedNodeId.value) ?? null,
)
const selectedElement = computed(
  () => card.value?.state.find((element) => element.code === selectedCode.value) ?? null,
)
const selectedPrompt = computed(
  () => card.value?.prompts.find((prompt) => prompt.id === selectedPromptId.value) ?? null,
)

/** 面板表 / 选中面板与全部面板动作（规则住 `core/panels`，这里只接线） */
const {
  tables: panelTables,
  selectedPanel,
  selectPanel,
  addPanelOf,
  removePanelOf,
  reorderPanelOf,
  movePanelOf,
  canReorderPanel,
  canMovePanel,
  toggleInclude,
  panelTriOf,
  patchPanelOf,
  remapForState,
  panelBlockOrderOf,
  reorderPanelBlocks,
} = useEditorPanels({
  current: () => card.value,
  update: (next) => updateCard(() => next),
  selected: selectedPanelId,
  /** 选中面板前先清掉节点 / 元素 / 提示词的选择（中栏换成 PanelForm、左栏进勾选模式） */
  clearOthers: () => {
    selectedNodeId.value = null
    selectedCode.value = null
    selectedPromptId.value = null
  },
  fail: (cause) => (error.value = asAppError(cause)),
  /** 存档模式：块行顺序属于这一份存档（写它 + 标脏；卡快照一个字不动） */
  saveOrder: editingSave ? { read: () => save.value?.panelOrder, update: savePanelOrder } : undefined,
})

/** 页栏标题：卡名（存档模式是快照里的名字）；还没读出来时显示目标 id */
const title = computed(() => card.value?.name ?? saveId ?? cardId)

/** 确认层的文案与确认按钮：删除说「删除」，换模式 / 换类型 / 离开说「确定」/「离开」 */
const pendingMessage = computed(() => {
  if (pending.value?.kind === 'state') return t('editor.deleteStateConfirm')
  if (pending.value?.kind === 'prompt') return t('editor.deletePromptConfirm')
  if (pending.value?.kind === 'node') return t('editor.deleteNodeConfirm')
  if (pending.value?.kind === 'mode') return t('editor.timeModeConfirm')
  if (pending.value?.kind === 'convert') {
    return t('editor.convertConfirm', { items: pending.value.warnings.join(t('prompt.fieldSeparator')) })
  }
  return t('editor.leaveConfirm')
})
const pendingConfirmLabel = computed(() =>
  pending.value?.kind === 'back'
    ? t('editor.leave')
    : pending.value?.kind === 'state' || pending.value?.kind === 'prompt' || pending.value?.kind === 'node'
      ? t('common.delete')
      : t('common.confirm'),
)

/** 某一格当前用的预设 id：映射里有就用它，没有就是池子第一个（`''` = 一个预设都没有） */
function presetIdFor(nodeId: string): string {
  return nodePresets.value[nodeId] ?? presets.value[0]?.id ?? ''
}

/** 打开卡模式：只按 id 校验要打开的这一张（盘上别的坏卡与它无关），首次打开把模型映射铺上 */
function openCard(id: string): void {
  const found = storage().loadCardById(id)
  card.value = found
  models.value = storage().loadNodeModels()
  if (!models.value[id] && presets.value.length > 0) {
    const first = presets.value[0].id
    models.value = {
      ...models.value,
      [id]: Object.fromEntries(found.chain.map((node) => [node.id, first])),
    }
    storage().saveNodeModels(models.value)
  }
  nodePresets.value = models.value[id] ?? {}
}

/**
 * 打开存档模式：读这一份存档，把它的 `cardSnapshot` **深拷贝**出来当编辑对象（盘上那张卡不参与）。
 *
 * 存档还没有自己的映射时（本票之前建的存档）先按卡级 `tg2.nodeModels[cardId]` 显示 —— 与对话页
 * 用的是同一份解析结果；玩家真改了某一格，才把整片写进 `save.nodeModels`（不迁移、不补写）。
 */
function openSave(id: string): void {
  const found = storage().loadSaveById(id)
  // 初始值不判（§6.2）：这一格在存档里早就展开成 `save.tree`，存档模式也不显示它
  validateCard(found.cardSnapshot, { initial: false })
  validateSave(found, found.cardSnapshot)
  save.value = found
  card.value = cloneCard(found.cardSnapshot)
  nodePresets.value = { ...(found.nodeModels ?? storage().loadNodeModels()[found.cardId] ?? {}) }
}

onMounted(() => {
  try {
    presets.value = storage().loadPresets()
    loadColumns()
    if (saveId !== undefined) openSave(saveId)
    else if (cardId !== undefined) openCard(cardId)
  } catch (cause) {
    error.value = asAppError(cause)
  }
})

/** 卡模式：把这张卡换进 `tg2.cards` 那一行，别的行（含坏项）原样带回 */
function writeCard(next: Card): void {
  const entries = storage()
    .loadCardEntries()
    .map((entry) => (entry.card?.id === next.id ? { raw: next, card: next } : entry))
  storage().saveCardsLoose(entries.map((entry) => entry.raw))
}

/** 草稿改过：标脏 + 收起成功提示（不写盘） */
function markDirty(): void {
  dirty.value = true
  hideSaved()
}

/** 存档模式写块行顺序：只换 `panelOrder` 这一格（卡快照 / 树 / 事件一个字不动），保存时才落盘 */
function savePanelOrder(panelOrder: Record<string, string[]>): void {
  const current = save.value
  if (current === null) return
  save.value = { ...current, panelOrder }
  markDirty()
}

/** 存档模式：快照 + 这一份自己的模型映射一起换进后端那一行，别的存档原样带回（写盘是 Promise，要 await） */
async function writeSave(next: Card): Promise<void> {
  const current = save.value
  if (!current) return
  const nextSave: Save = { ...current, cardSnapshot: next, nodeModels: { ...nodePresets.value } }
  validateSave(nextSave, next)
  const entries = storage()
    .loadSaveEntries()
    .map((entry) => (entry.save?.id === nextSave.id ? { raw: nextSave, save: nextSave } : entry))
  await storage().saveSavesLoose(entries.map((entry) => entry.raw))
  save.value = nextSave
}

/** 点错误清单里的一条：有 code 就选中那一格（卡级问题只清掉成功提示） */
function selectIssue(issue: CardIssue): void {
  hideSaved()
  if (issue.code === '') return
  selectElement(issue.code)
}

/** 草稿改动：只动内存，不写盘；改之前先压一份撤销快照（有界栈由 useEditorHistory 管） */
function updateCard(mutate: (current: Card) => Card): void {
  const current = card.value
  if (!current) return
  snapshot()
  card.value = mutate(current)
  markDirty()
}

function patchNode(nodeId: string, patch: Partial<ChainNode>): void {
  updateCard((current) => ({
    ...current,
    chain: current.chain.map((node) => (node.id === nodeId ? { ...node, ...patch } : node)),
  }))
}

/** 中栏交回来的是**整份元素**（换类型要能删掉旧类型的字段），所以这里是替换不是合并 */
function patchElement(code: string, element: StateElement): void {
  updateCard((current) => ({
    ...current,
    state: current.state.map((item) => (item.code === code ? element : item)),
  }))
}

/**
 * 读 / 写按钮：把某个 code 塞进 / 拿出当前节点的 `reads` / `writable` / `readsUpstream`。
 *
 * 状态元素的【读】/【写】只有 **all / none**（老板口径：没有半态；`reads` / `writable` 数组是唯一真源）：
 *   · **E**（自己的 code 在清单里）⇒ 点它**只摘掉自己**；摘完还被祖先容器覆盖就落回 C，否则 N；
 *   · **N**（自己不在、也没有容器祖先）⇒ 点它**只加自己**；
 *   · **C**（只是被 object / array 容器覆盖）⇒ 点它**也只加自己**（变成显式 E，权限不变、覆盖标记消失）；
 *     **不拆容器** —— 要彻底关掉这一列，去关那个容器。
 * 没有 C→N 这条路径。
 *   · 打开 **object / array 行**时**只加自己**：后代已有的显式 code **一律保留**（不 filter 后代）；
 *     关掉容器也只摘自己 —— 子行自己的 E 在父开 / 父关之间都不变（没有 E 的子行随覆盖回 C / N）。
 * 提示词块 / 上游节点那两种不是覆盖矩阵里的：它们只翻自己这一条。
 */
function toggleRef(field: 'reads' | 'writable' | 'readsUpstream', ref0: string, tri?: 'all' | 'none'): void {
  const node = selectedNode.value
  const draft = card.value
  if (!node || !draft) return
  const list = node[field]
  // 提示词块 / 上游节点那两种眼睛不是覆盖矩阵里的：它们只翻自己这一条
  if (tri === undefined) {
    patchNode(node.id, {
      [field]: list.includes(ref0) ? list.filter((item) => item !== ref0) : [...list, ref0],
    })
    return
  }
  // E ⇒ 摘自己（还覆盖就是 C）；N / C ⇒ 加自己（N→E、C→E，容器留着不动）
  const next = list.includes(ref0) ? list.filter((item) => item !== ref0) : [...list, ref0]
  patchNode(node.id, { [field]: next })
}

/** 拖拽换序（左栏同父兄弟 / 右栏提示词）：规则住 `core/reorder`，这里只接线与映射选中 */
const { reorderStateRow, reorderPromptBlock, canReorderStateRow, canReorderPromptBlock } = useEditorReorder({
  current: () => card.value,
  update: (next) => updateCard(() => next),
  selected: () => selectedCode.value,
  select: (code) => (selectedCode.value = code),
  remap: (next, mapping) => remapForState(next, mapping),
})

/** 节点增删 / 换序（阶段 6 契约 §3 / §4）：规则住 `core/chain-edit`，这里只接线、挪选中、报清掉的上游 */
const {
  addNode,
  removeNode: removeChainNode,
  reorderNode,
  canReorderNode,
  cleanedVisible,
  cleanedText,
} = useEditorChain({
  current: () => card.value,
  update: (next) => updateCard(() => next),
  selected: () => selectedNodeId.value,
  select: (id) => selectNode(id),
  fail: (cause) => (error.value = asAppError(cause)),
})

/** 点细条上的【×】：先弹确认（`[data-node-remove-confirm]`），真删在 `confirmPending` */
function requestRemoveNode(id: string): void {
  pending.value = { kind: 'node', id }
}

function selectNode(nodeId: string): void {
  selectedNodeId.value = nodeId
  selectedCode.value = null
  selectedPromptId.value = null
  selectedPanelId.value = null
}

function selectElement(code: string): void {
  selectedCode.value = code
  selectedNodeId.value = null
  selectedPromptId.value = null
  selectedPanelId.value = null
}

// S3：选中一块公共提示词（中栏换成 PromptForm）
function selectPrompt(id: string): void {
  selectedPromptId.value = id
  selectedNodeId.value = null
  selectedCode.value = null
  selectedPanelId.value = null
}

function addState(): void {
  const current = card.value
  if (!current) return
  const code = nextStateCode(current.state)
  const element: StateElement = {
    code,
    name: t('editor.newStateName', { code }),
    note: '',
    type: 'text',
    // 初始值只挂在根元素上：新根的值路径就是它自己的 code
    initial: { [code]: '' },
  }
  updateCard((card0) => ({ ...card0, state: [...card0.state, element] }))
  selectElement(code)
}

/** 给某个元素加孩子：标量不换类型，自身值在所属根的初始值表里搬到 `.0`（归 `statetree.addChild`） */
function addChildOf(code: string): void {
  const current = card.value
  if (!current) return
  const next = addChild(current, code)
  updateCard(() => next)
  const added = next.state.find((element) => !current.state.some((old) => old.code === element.code))
  if (added) selectElement(added.code)
}

/**
 * 删一个元素（连同子树）：同层兄弟重排为 `1..n`、每个根元素的初始值键与链上的 `reads` / `writable`
 * 一起映射 —— 这些规则住在 `statetree.removeNode`，编辑器只把结果当新草稿。
 */
function removeState(code: string): void {
  const current = card.value
  if (!current) return
  const { card: next, mapping } = removeNodeWithMapping(current, code)
  updateCard(() => remapForState(next, mapping))
  if (selectedCode.value === code) selectedCode.value = null
}

/**
 * 换类型：整份新元素由 `statetree.setElementType` 产出（它还要同步初始值那一格）。
 *
 * 类型下拉里「时间」那一档**留着**（导入的卡可能真是时间类型，作者也该看得见它），但**别的元素换不过去**：
 * `setElementType` 抛 `E_VALIDATION`。所以这里必须接住 —— 不接就是一次静默的空转（下拉停在新选项上、
 * 草稿没变、一个字都不说）。接住之后：错误进页内 `[data-error]`，下拉拨回这个元素真实的类型。
 *
 * **有损失时先弹确认**（组长定稿 §6）：清单由 `statetree.conversionWarningsOf` 给（清空的值、
 * 丢弃的记录数、待选引用数都在里面），取消 ⇒ 草稿一个字不动、下拉拨回去；确定 ⇒ 走 `applyRetype`。
 * 无损转换（清单为空）不弹。
 */
function retypeElement(code: string, type: StateType, select: HTMLSelectElement): void {
  const current = card.value
  if (!current) return
  const warnings = conversionWarningsOf(current, code, type)
  if (warnings.length > 0) {
    pending.value = { kind: 'convert', code, type, select, warnings }
    return
  }
  applyRetype(code, type, select)
}

/** 真正换类型（已确认过）：成功清错误，被拒把下拉拨回真实类型；同类型 = no-op（不进撤销栈、不标脏） */
function applyRetype(code: string, type: StateType, select: HTMLSelectElement): void {
  try {
    const current = card.value
    if (!current) return
    if (current.state.find((item) => item.code === code)?.type === type) return
    const { card: next, mapping } = setElementTypeWithMapping(current, code, type)
    updateCard(() => remapForState(next, mapping))
    error.value = null
  } catch (cause) {
    error.value = asAppError(cause)
    select.value = card.value?.state.find((item) => item.code === code)?.type ?? ''
  }
}

/** 改初始值：按值路径写进拥有它的那个根元素（子元素对象自己一个字都不动） */
function setInitialValue(path: string, value: TreeValue): void {
  updateCard((current) => setInitial(current, path, value))
}

/** 改这一局的当前值：只换 `save.tree` 的那一条键（卡快照与初始值一个字不动） */
function setCurrentValue(path: string, value: TreeValue): void {
  const current = save.value
  if (!current) return
  save.value = { ...current, tree: { ...current.tree, [path]: value } }
  markDirty()
}

/**
 * 换时间模式：**先确认、草稿此刻不动**（契约 §B5）。
 * 记下拉元素是因为「取消」时草稿没变，`:value` 不会重绘它 —— 得手动拨回去。
 */
function requestTimeMode(mode: TimeMode, select: HTMLSelectElement): void {
  const current = card.value
  const time = current?.state[0]
  if (!current || !time || time.timeMode === mode) return
  pending.value = { kind: 'mode', mode, select }
}

/** 确认层里点「取消」：换模式那一支要把下拉拨回当前模式，草稿一个字不动 */
function cancelPending(): void {
  const target = pending.value
  pending.value = null
  if (target?.kind === 'mode') target.select.value = card.value?.state[0]?.timeMode ?? ''
  if (target?.kind === 'convert') {
    target.select.value = card.value?.state.find((item) => item.code === target.code)?.type ?? ''
  }
}

function addPrompt(): void {
  const current = card.value
  if (!current) return
  const block: PromptBlock = { id: nextPromptId(current.prompts), title: '', body: '' }
  updateCard((card0) => ({ ...card0, prompts: [...card0.prompts, block] }))
  selectPrompt(block.id)
}

function patchPrompt(id: string, patch: Partial<PromptBlock>): void {
  updateCard((current) => ({
    ...current,
    prompts: current.prompts.map((prompt) => (prompt.id === id ? { ...prompt, ...patch } : prompt)),
  }))
}

/** 点【×】（删元素）：先弹确认，真删在 `confirmPending`（取消 ⇒ 草稿一个字不动） */
function requestRemoveState(code: string): void {
  pending.value = { kind: 'state', code }
}

/** 点提示词块的【×】：同样先确认（固定块 —— 开场 / 前置注入 —— 删不掉：右栏不渲染 ×，这里再挡一道） */
function requestRemovePrompt(id: string): void {
  if (!isPinnedPrompt(id)) pending.value = { kind: 'prompt', id }
}

/** 提示词块真的删掉：同样要把它从每个节点的 `reads` 里摘掉 */
function removePrompt(id: string): void {
  updateCard((current) => ({
    ...current,
    prompts: current.prompts.filter((prompt) => prompt.id !== id),
    chain: current.chain.map((node) => ({ ...node, reads: node.reads.filter((ref0) => ref0 !== id) })),
  }))
  if (selectedPromptId.value === id) selectedPromptId.value = null
}

/** 确认层的「确定」：删元素 / 删提示词 / 删节点 / 换时间模式 / 换类型 / 带着改动离开 */
function confirmPending(): void {
  const target = pending.value
  pending.value = null
  if (!target) return
  if (target.kind === 'state') removeState(target.code)
  else if (target.kind === 'prompt') removePrompt(target.id)
  else if (target.kind === 'node') removeChainNode(target.id)
  else if (target.kind === 'mode') updateCard((current) => setTimeMode(current, target.mode))
  else if (target.kind === 'convert') applyRetype(target.code, target.type, target.select)
  else location.hash = routeHash({ name: 'home' })
}

/**
 * 改某一格的模型预设：卡模式写 `tg2.nodeModels[cardId]`（整张表连别的卡那几片一起写回）；
 * 存档模式写进**这一份存档自己的** `nodeModels`，卡的映射一个字不动（写盘要 await）。
 */
async function choosePreset(nodeId: string, presetId: string): Promise<void> {
  try {
    nodePresets.value = { ...nodePresets.value, [nodeId]: presetId }
    if (editingSave) {
      // 映射不属于卡草稿：只换存档那一份的 nodeModels，快照一个字不动
      const current = save.value
      if (!current) return
      const nextSave: Save = { ...current, nodeModels: { ...nodePresets.value } }
      const entries = storage()
        .loadSaveEntries()
        .map((entry) => (entry.save?.id === nextSave.id ? { raw: nextSave, save: nextSave } : entry))
      await storage().saveSavesLoose(entries.map((entry) => entry.raw))
      save.value = nextSave
      return
    }
    if (cardId === undefined) return
    models.value = { ...models.value, [cardId]: nodePresets.value }
    storage().saveNodeModels(models.value)
  } catch (cause) {
    error.value = asAppError(cause)
  }
}

/** 【返回】：草稿脏的时候先问一句，确认才真的离开 */
function goBack(): void {
  if (dirty.value) {
    pending.value = { kind: 'back' }
    return
  }
  location.hash = routeHash({ name: 'home' })
}
</script>

<template>
  <div class="page" data-page="editor">
    <header class="page-bar">
      <button type="button" data-back @click="goBack">{{ t('nav.back') }}</button>
      <span class="page-title ellipsis">{{ title }}</span>
      <span class="repo-center">
        <a class="repo-url" :href="REPO_URL" :data-repo-url="REPO_URL" target="_blank" rel="noopener">{{
          REPO_URL
        }}</a>
      </span>
      <span class="bar-right">
        <span v-if="cleanedVisible" class="chain-note" data-chain-note>{{ cleanedText }}</span>
        <span v-if="savedOk" class="save-ok" data-save-ok>{{ t('editor.saveOk') }}</span>
        <button type="button" data-save-card :disabled="!card" @click="saveCard">
          {{ t('editor.save') }}
        </button>
        <button type="button" data-undo :disabled="!canUndo" @click="undo">{{ t('editor.undo') }}</button>
        <button type="button" data-redo :disabled="!canRedo" @click="redo">{{ t('editor.redo') }}</button>
      </span>
    </header>

    <ErrorPanel v-if="error" :error="error" />

    <SaveErrors :issues="saveIssues" @select="selectIssue" />

    <div v-if="card" ref="rowEl" class="page-body editor-row">
      <section class="col" data-col="left" :style="{ width: `${columns.left}px` }">
        <StateTree
          :elements="card.state"
          :node="selectedNode"
          :selected-code="selectedCode"
          :structure-locked="editingSave"
          :panel-state="selectedPanel ? panelTriOf : null"
          @add="addState"
          @select="selectElement"
          @remove="requestRemoveState"
          @add-child="addChildOf"
          @toggle-read="(code, tri) => toggleRef('reads', code, tri)"
          @toggle-write="(code, tri) => toggleRef('writable', code, tri)"
          @toggle-include="toggleInclude"
          @reorder="reorderStateRow"
          :can-reorder="canReorderStateRow"
        />
      </section>

      <div
        class="splitter"
        data-splitter="left"
        role="separator"
        aria-orientation="vertical"
        @pointerdown="startDrag('left', $event)"
        @dblclick="resetColumns('left')"
      ></div>

      <WorkflowStrip
        :nodes="card.chain"
        :selected-id="selectedNodeId"
        :reads-upstream="selectedNode?.readsUpstream ?? []"
        :structure-locked="editingSave"
        :can-reorder="canReorderNode"
        @select="selectNode"
        @toggle-read="(id) => toggleRef('readsUpstream', id)"
        @add="addNode"
        @remove="requestRemoveNode"
        @reorder="reorderNode"
      >
        <template #panels>
          <PanelLists
            :panels="panelTables"
            :selected-id="selectedPanelId"
            :structure-locked="editingSave"
            :can-reorder="canReorderPanel"
            :can-move="canMovePanel"
            @add="addPanelOf"
            @select="selectPanel"
            @remove="removePanelOf"
            @reorder="reorderPanelOf"
            @move="movePanelOf"
          />
        </template>
      </WorkflowStrip>

      <EditorMiddle
        :card="card"
        :node="selectedNode"
        :element="selectedElement"
        :prompt="selectedPrompt"
        :panel="selectedPanel"
        :presets="presets"
        :preset-id="selectedNode ? presetIdFor(selectedNode.id) : ''"
        :structure-locked="editingSave"
        :current-tree="save?.tree"
        :panel-block-order="selectedPanel ? panelBlockOrderOf(selectedPanel) : undefined"
        @patch-node="patchNode"
        @preset="choosePreset"
        @patch-element="patchElement"
        @retype="retypeElement"
        @initial="setInitialValue"
        @current="setCurrentValue"
        @time-mode="requestTimeMode"
        @patch-prompt="patchPrompt"
        @patch-panel="patchPanelOf"
        @panel-order="reorderPanelBlocks"
      />

      <div
        class="splitter"
        data-splitter="right"
        role="separator"
        aria-orientation="vertical"
        @pointerdown="startDrag('right', $event)"
        @dblclick="resetColumns('right')"
      ></div>

      <section class="col" data-col="right" :style="{ width: `${columns.right}px` }">
        <PromptList
          :prompts="card.prompts"
          :selected-id="selectedPromptId"
          :node="selectedNode"
          @add="addPrompt"
          @select="selectPrompt"
          @remove="requestRemovePrompt"
          @toggle-read="(id) => toggleRef('reads', id)"
          @reorder="reorderPromptBlock"
          :can-reorder="canReorderPromptBlock"
        />
      </section>
    </div>

    <SaveWarnings
      v-if="pendingWarnings"
      :warnings="pendingWarnings"
      @cancel="cancelSave"
      @save="confirmSave"
    />

    <ConfirmDialog
      v-if="pending"
      :data-node-remove-confirm="pending.kind === 'node' ? '' : undefined"
      :message="pendingMessage"
      :confirm-label="pendingConfirmLabel"
      @confirm="confirmPending"
      @cancel="cancelPending"
    />
  </div>
</template>

<style scoped>
/*
 * 页栏标题给正中的库址让位：链接半宽约 101px + 左起（内边距 12 + 返回 43 + 间隔 8 = 63）
 * + 约 20px 间隙 ⇒ 最多占页栏内容宽的一半再减 172。名字再长就省略号（`.ellipsis` 已有
 * min-width:0 / overflow:hidden / text-overflow:ellipsis / white-space:nowrap），不许伸进链接。
 */
.page-title {
  max-width: calc(50% - 172px);
}

.editor-row {
  align-items: stretch;
}

/* 顶栏右侧：成功提示 → 保存 → 撤销 → 复原；成功提示是一小行次要文字 */
.bar-right {
  margin-left: auto;
  display: flex;
  align-items: center;
  gap: 8px;
}
.save-ok {
  font-size: var(--fs3);
  color: var(--ink-soft);
}

/* 换序清掉失效上游时的那条非阻塞提示：与成功提示同一档次要文字，3 秒后自己消失 */
.chain-note {
  font-size: var(--fs3);
  color: var(--ink-soft);
}

.col {
  flex: 0 0 auto;
  min-width: 0;
  min-height: 0;
  background: var(--panel);
  overflow: hidden;
}

.splitter {
  flex: 0 0 auto;
  width: 6px;
  cursor: col-resize;
  background: var(--bg-2);
  border-left: 1px solid var(--line);
  border-right: 1px solid var(--line);
}

.splitter:hover {
  background: var(--line);
}
</style>
