<script setup lang="ts">
/**
 * 左栏 · 状态树（CONTRACT §8.2）：按 code 缩进的一棵扁平树，一行一个**可见**元素。
 *
 * 一条铁律：**隐式的 `.0` 不单独出行** —— 它是节点自身值的保留槽，属于父行那一行。
 * 唯一的例外是**字典的键元素** `<D>.0`：它是 `state[]` 里的一条真实元素（schema-only），
 * 在左栏按普通行显示（`data-dictionary-key`），只是**不能拖、不能删、不能加孩子、也不是落点**。
 * 它画在容器**下一层**（`displayDepth`），与条目里其它模板字段的缩进一致。
 * 行里只有 **编号 / 名字 / 读 / 写 / 加子元素 / 删除**：初始值与当前值不在这里显示
 * （初始值在中栏下半部分改，当前值在存档编辑器里看）。
 *
 * 选中一行 ⇒ **整棵可见子树**一起点亮：后代行（含字典的键行 `<D>.0`）带 `data-subtree="true"`
 * 的浅暖底与 `.subtree-rail` 左侧 2px 竖线（`top/bottom: -3px`，相对行的内边距盒，正好铺满 4px 行距），
 * 选中行自己仍走 `.selected`。
 *
 * 读 / 写按钮按 S1 / S2 露出来：
 *   · **S1**（选中工作流节点）：每行两只**文字按钮**【读】【写】；`data-on` / `data-tri` **只有 all / none**
 *     （老板口径：没有半态）—— 父行只看**自己的 ref 在不在**；**子行**（读 / 写同一套）看自己的 ref 或
 *     **object / array 祖先**的 ref（标量祖先不覆盖子行）。`reads` / `writable` 数组是唯一真源：
 *     关掉容器不会补隐藏的字段 ref。手写 / 导入的 `<code>.0`（只取自身值）也不再有半态。
 *     点标量行只动自己（开 / 关都不动后代 ref）；点 object / array 行也只加 / 摘它自己的 code
 *     （后代已有的显式 code 一律保留，不 filter 后代）。
 *   · **S2**（选中状态元素）：栏顶 `[data-add-state]`（新顶层元素）、每行 `[data-add-child]`（加子元素，
 *     第 5 层不出现、时间没有、**多引用没有**（关系子元素只挂在单引用那一对一的关系上）；数组子树里的字段也能加，
 *     item 级引用有孩子时自身值就住 `<code>.0`）与 `[data-delete-state]`（删这一棵，时间没有）。
 *
 * `structureLocked`（存档编辑器）把 `+` / 加子元素 / 删除**整块拿掉**（不渲染、不是禁用）：
 * 那一侧的卡结构是冻结的，只许改名字 / 备注 / 提示词与读 / 写按钮。
 *
 * 引用（`ref`）那一行的**写按钮自己**带 `[data-derived-write="<源数组 code>"]`（引用契约 §8.4）：
 * 写源数组容器 ⇒ 引擎自动给**直接引用者自身值**的写权限。这个来源**不画角标**，只留
 * `data-derived-write` 与 `title`（「随 X 级联：…（不含关系子元素）」）；权限视觉由下面的三态统一画。
 * 挂的条件跟引擎一致：**顶层 ref**（有孩子也一样 —— 自身值是它的值路径 `<code>.0`）与**没有孩子的 item 级 ref**
 * （自身值就是那一列 `2.6.1`）。**item 级 ref 一旦有孩子就不挂** —— 它的自身值是每个 item 里的 `<code>.0` 那一格，
 * 不是一整列，引擎不派生这条写。派生只管自身值，**不管关系子元素**。
 * 派生写**会**让写按钮显示 all（`data-on` / `data-tri` 跟引擎一致：权限确实开着），但点击是 no-op —— 见下。
 *
 * **容器覆盖**（读 / 写同一套矩阵）：每个读 / 写按钮算一个 E / C / N 状态 ——
 *   · **E**：自己的 code 就在 `reads` / `writable` 里（显式授权）；
 *   · **C**：自己的 code 不在，但**最近的 object / array 祖先**在，或（**写**）refSource 派生给了权限；
 *     按钮带 `[data-covered-by="<祖先>"]`（派生那条不重复挂），`title` 说「被 X 覆盖：读 / 写 X 时自动获得这一格的权限」；
 *   · **N**：两者都没有。
 * 三态**只影响视觉**：按钮带 `[data-perm-state="N|C|E"]` —— N 浅底、C 中棕填充（`--active-bg` 与 `--panel-2` 各一半）、
 * E 整块深底浅字；不再有角标 / 链图标。`data-on` / `data-tri` / `data-covered-by` / `data-derived-write` 与 `title` 照旧保留。
 * 存储不变：数组里仍然只写显式 code。点按钮按老板 2026-11-29 的矩阵：
 *   · **N**（自己不在、也没有容器祖先）⇒ 加自己（N→E）；
 *   · **C**（只被容器祖先覆盖）⇒ **也加自己**（C→E，权限不变、覆盖标记消失）；**不拆容器**；
 *   · **E**（自己的 code 在清单里）⇒ 摘自己（还覆盖就落回 C，否则 N）。
 * 没有 C→N 这条路：要彻底关掉这一列，去关那个容器。
 * 写按钮两种来源都可能：refSource 派生的写（`data-derived-write`，自己的 title）优先；没有派生时才算容器覆盖。
 * 派生的那一档（**不论**有没有容器覆盖、自己是不是显式）按钮显示 all，但**点击是 no-op**：
 * 派生权限不能从这颗按钮上摘掉，也不往数组里补一个冗余的显式 code；纯容器覆盖（C）没有这个问题，仍按矩阵 C→E。
 */
import { computed, ref } from 'vue'
import {
  MAX_DEPTH,
  childrenOf,
  codeDepth,
  isDictionaryKeyElement,
  isInsideContainer,
  parentOfCode,
  refCoveredBy,
  refPathsOf,
} from '../core/statetree'
import type { ChainNode, StateElement } from '../core/types'
import { t } from '../i18n'

const props = defineProps<{
  elements: StateElement[]
  node: ChainNode | null
  selectedCode: string | null
  /** 结构锁死：不渲染新元素 / 加子元素 / 删除（默认 false = 卡编辑器） */
  structureLocked?: boolean
  /** `dragover` 的「这次能不能落」：与 drop 走同一份 core 规则；没有 ⇒ 一律 no-drop */
  canReorder?: (source: string, target: string, placement: 'before' | 'after') => boolean
  /** 面板勾选模式：给了函数就画三态勾选、藏起读写眼睛；行点击照旧只选中元素（勾选只归三态按钮） */
  panelState?: ((code: string) => 'N' | 'C' | 'E') | null
}>()

const emit = defineEmits<{
  add: []
  select: [code: string]
  remove: [code: string]
  'add-child': [code: string]
  'toggle-read': [code: string, tri: 'all' | 'none']
  'toggle-write': [code: string, tri: 'all' | 'none']
  'toggle-include': [code: string]
  reorder: [source: string, target: string, placement: 'before' | 'after']
}>()

/** 置顶的根：时间 `0` 不参与拖拽，别的行也不能插到它前面（core 里判） */
const PINNED_CODE = '0'

/** 这一行能不能当拖源：置顶的时间行、结构锁死（存档编辑器）、字典的键元素 `<D>.0` 都不行 */
function draggableOf(code: string): boolean {
  return props.structureLocked !== true && code !== PINNED_CODE && !isKeyElement(code)
}

/** 这一行能不能删：时间不能删、字典的键元素也不能删（数据层同样拒） */
function canDelete(code: string): boolean {
  const element = props.elements.find((item) => item.code === code)
  return element !== undefined && element.type !== 'time' && !isKeyElement(code)
}

/** 这一行是不是某个字典的键元素：`x.0` 只在这一位合法（不能拖、不能删、不能加孩子） */
function isKeyElement(code: string): boolean {
  const element = props.elements.find((item) => item.code === code)
  return element !== undefined && isDictionaryKeyElement(props.elements, element)
}

/**
 * 左栏的**显示层级**：普通行就是 `codeDepth`；字典的键元素 `<D>.0` 多算一层。
 * 数据模型里键元素与容器同层（`codeDepth` 不计 `.0` 段），但它是容器里的第一格，
 * 视觉上必须缩进到容器下一层 —— 只影响 `data-depth` 与 `marginLeft`，
 * 深度上限 / 数据语义仍用 `codeDepth`。
 */
function displayDepth(code: string): number {
  return codeDepth(code) + (isKeyElement(code) ? 1 : 0)
}

/**
 * 这一行是不是**选中行的可见后代**（`<选中 code>.` 前缀）—— 整棵子树一起点亮，选中行自己不算
 * （它走 `.selected` 的深底）。字典的键行 `<D>.0` 也是后代，与普通行一样点亮。
 */
function inSelectedSubtree(code: string): boolean {
  return props.selectedCode !== null && code.startsWith(`${props.selectedCode}.`)
}

/** 正在拖的行 code（`dragstart` 记下，`drop` / `dragend` 清掉） */
const dragging = ref('')

/** 当前**合法**落点与插在哪一边（`code` 是画插入线的那一行；非法 / 离开 / 落下都清掉） */
const caret = ref<{ target: string; code: string; placement: 'before' | 'after' } | null>(null)

/**
 * 插入线挂在**哪一行**：`before` 就挂目标行自己；`after` 落在带后代的容器上时挂到它**最后一条可见后代**
 * （`elements` 就是显示顺序，`<code>.` 前缀认出整棵子树）—— 否则线会画在容器行正下方、看起来像
 * 「插进它的孩子前面」，而实际落点是**整个子树之后**。
 */
function caretRowOf(code: string, placement: 'before' | 'after'): string {
  if (placement === 'before') return code
  const prefix = `${code}.`
  let last = code
  for (const element of props.elements) {
    if (element.code.startsWith(prefix)) last = element.code
  }
  return last
}

/** 拖起一行：置顶行立刻取消；其余记下 code 并允许 move */
function onDragStart(code: string, event: DragEvent): void {
  caret.value = null
  if (!draggableOf(code)) {
    event.preventDefault()
    return
  }
  dragging.value = code
  event.dataTransfer?.setData('text/plain', code)
  if (event.dataTransfer !== null) event.dataTransfer.effectAllowed = 'move'
}

/** 落点按目标行**中线**判前 / 后（`dragover` 与 `drop` 同一把尺） */
function placementOf(event: DragEvent): 'before' | 'after' {
  const rect = (event.currentTarget as HTMLElement).getBoundingClientRect()
  return event.clientY < rect.top + rect.height / 2 ? 'before' : 'after'
}

/**
 * 这一行是不是住在某个**字典**里（祖先链上有一个 `type === 'dictionary'` 的元素）。
 * 字典的模板字段有可见后代时，落点只认「最后一条可见后代」的下半（见 `resolveDrop`）。
 */
function insideDictionary(code: string): boolean {
  for (let ancestor = parentOfCode(code); ancestor !== undefined; ancestor = parentOfCode(ancestor)) {
    if (props.elements.find((element) => element.code === ancestor)?.type === 'dictionary') return true
  }
  return false
}

/**
 * 把「鼠标悬停在哪一行」解析成**真正的落点**：
 *   · core 直接说 `(source, target, placement)` 合法 ⇒ 就用目标行自己 —— **键行 `<D>.0` 例外**
 *     （它只是键 schema 的一行，不在模板字段的顺序里，永远不是落点）；
 *   · **字典里的模板字段有可见后代时不认这一行自己的下半**（子树还往下伸，落在这里会把
 *     「行之后」与「子树之后」混成同一件事）⇒ `after` 只走下面那条祖先上卷；
 *   · 否则只有 `after` 才有上卷：沿 target 的祖先找**最近的 A**，要求 `(source, A, 'after')` 合法
 *     **且 target 是 A 的最后一条可见后代**（挂 A 的 after = 落在整棵 A 子树之后）⇒ 落点换成 A，
 *     插入线仍画在 target 这一行；
 *   · 都没有 ⇒ `null`（no-drop）。
 * 例：根 `1` 悬停 `2.6.2`（`2` 的最后一条后代）下半 ⇒ 落点 `2` after、线在 `2.6.2`；
 * `2.3` 悬停 `2.4.2` 下半 ⇒ 落点 `2.4` after、线在 `2.4.2`；`2.1` 不是 `2` 的最后一条后代 ⇒ no-drop；
 * 字典 `1.1.1` 里的 `1.1.1.2` 悬停它自己的下半 ⇒ no-drop，悬停它最后一条后代 `1.1.1.2.1` 下半
 * ⇒ 落点 `1.1.1.2` after、线在 `1.1.1.2.1`；键行 `<D>.0` 的上半 / 下半都不是落点 ——
 * 要插到模板字段最前面，落在第一条模板字段（`<D>.1`）的**上半**。
 */
function resolveDrop(
  source: string,
  target: string,
  placement: 'before' | 'after',
): { target: string; placement: 'before' | 'after'; caret: string } | null {
  const can = props.canReorder
  const wholeSubtreeOnly =
    placement === 'after' && insideDictionary(target) && caretRowOf(target, 'after') !== target
  if (!wholeSubtreeOnly && !isKeyElement(target) && can?.(source, target, placement) === true) {
    return { target, placement, caret: caretRowOf(target, placement) }
  }
  if (placement !== 'after') return null
  for (let ancestor = parentOfCode(target); ancestor !== undefined; ancestor = parentOfCode(ancestor)) {
    if (can?.(source, ancestor, 'after') !== true) continue
    if (caretRowOf(ancestor, 'after') !== target) continue
    return { target: ancestor, placement: 'after', caret: target }
  }
  return null
}

/**
 * 悬停：`resolveDrop` 解析出真正的落点才允许落。
 * 合法 ⇒ 记下插入线 + preventDefault + `move`；
 * 非法 ⇒ 清插入线、**不 preventDefault**、`dropEffect = 'none'`（浏览器给 no-drop 光标）。
 */
function onDragOver(code: string, event: DragEvent): void {
  // 行自己的落点事件不许冒泡：孩子行 / 祖先行各自算各自的 target，别让子行被当成祖先
  event.stopPropagation()
  const source = dragging.value
  if (source === '' || source === code) {
    caret.value = null
    return
  }
  const resolved = resolveDrop(source, code, placementOf(event))
  if (resolved === null) {
    caret.value = null
    if (event.dataTransfer !== null) event.dataTransfer.dropEffect = 'none'
    return
  }
  caret.value = { target: resolved.target, code: resolved.caret, placement: resolved.placement }
  event.preventDefault()
  if (event.dataTransfer !== null) event.dataTransfer.dropEffect = 'move'
}

/** 离开这一行：只清这一行的插入线（在行内按钮之间移动时 target 不是整行，别闪） */
function onDragLeave(code: string, event: DragEvent): void {
  // 同上：这一行的离开事件只算这一行
  event.stopPropagation()
  if (event.target !== event.currentTarget) return
  if (caret.value !== null && (caret.value.target === code || caret.value.code === code)) caret.value = null
}

/** 落下：先清插入线；按 `resolveDrop` 的**解析后落点**（不是鼠标下面那一行）交给页面；解析不出就不落 */
function onDrop(code: string, event: DragEvent): void {
  // 同上：落下只按这一行自己的 target / placement 算
  event.stopPropagation()
  const source = dragging.value
  dragging.value = ''
  caret.value = null
  if (source === '' || source === code) return
  const resolved = resolveDrop(source, code, placementOf(event))
  if (resolved === null) return
  event.preventDefault()
  emit('reorder', source, resolved.target, resolved.placement)
}

function onDragEnd(): void {
  dragging.value = ''
  caret.value = null
}

/** 输出节点不写状态：它没有写按钮（`writable` 必须是空的） */
function showsWrite(): boolean {
  return props.node !== null && props.node.type !== 'output'
}

/**
 * 这一行的读 / 写按钮只有 **all / none** 两态（老板口径：不许半态）：
 *   · **父行**只看**它自己的 ref 在不在**清单里（`2.4` 在 ⇒ 满；子字段开着也不算）；
 *   · **子行**（读 / 写同一套）：自己的 ref 在，或 **object / array 祖先**的 ref 在时为满
 *     （标量祖先不覆盖子行）；
 *   · **写**还有第三种来源：**refSource 派生**（源数组可写 ⇒ 引擎自动给这个引用自身值的写权限）。
 *     它不在 `writable` 数组里，但按钮必须显示 **all** —— 权限确实开着，`data-on` 要跟引擎一致。
 * `writable` / `reads` 数组仍是**唯一真源**：不开容器就只留显式字段 ref，不补隐藏 ref。
 * 点标量行只动自己（开 / 关都不动后代 ref）；点 object / array 行也只加 / 摘它自己的 code
 * （后代已有的显式 code 一律保留，不 filter 后代）。
 */
function triOf(field: 'read' | 'write', code: string): 'all' | 'none' {
  // 写：refSource 派生的那一档也算 all（不在数组里，但引擎给了权限）
  if (field === 'write' && derivedOf(code) !== '') return 'all'
  const list = field === 'read' ? (props.node?.reads ?? []) : (props.node?.writable ?? [])
  // 读 / 写同一套覆盖口径：自己的 ref 或 object / array 祖先的 ref（标量祖先不覆盖子行）
  return refCoveredBy(props.elements, list, code) ? 'all' : 'none'
}

/**
 * 这一行能不能「加子元素」：时间不能、第 5 层不能；**引用照旧能加** —— 一个引用恰好一个目标，
 * 子元素描述的是那次一对一关系（「这只手怎么握」），数组子树里的字段也能加
 * （item 级引用有孩子时自身值住 `<code>.0`）。
 */
function showsAddChild(element: StateElement): boolean {
  return (
    element.type !== 'time' &&
    !isDictionaryKeyElement(props.elements, element) &&
    codeDepth(element.code) < MAX_DEPTH
  )
}

/**
 * 每个引用元素的**派生写来源**（值 = 源数组 code）：这一列写权限按值路径展开之后包含它的 `refSource`
 * ⇒ 引擎在 `applyWrite` 里会自动给它**自身值**的写权限（引用契约 §8.4：只给自身值、不给关系子元素；
 * 字段写不传播、反向不传播）。展开用 `refPathsOf`，与引擎的 `coveredRefs` 同一把尺。
 *
 * 两种位置都画：**顶层 ref**（有孩子也一样，自身值是 `<code>.0`）与**没有孩子的 item 级 ref**（自身值是那一列）。
 * **item 级 ref 有孩子时不画** —— 那时自身值是每个 item 里的 `<code>.0` 那一格，不是一整列，引擎不派生。
 */
const derivedWrites = computed(() => {
  const covered = (props.node?.writable ?? []).flatMap((ref) => refPathsOf(props.elements, ref))
  const map = new Map<string, string>()
  for (const element of props.elements) {
    if (element.type !== 'ref' || element.refSource === undefined) continue
    if (!covered.includes(element.refSource)) continue
    if (
      isInsideContainer(props.elements, element.code) &&
      childrenOf(props.elements, element.code).length > 0
    ) {
      continue
    }
    map.set(element.code, element.refSource)
  }
  return map
})

/** 这一行的派生写来源；没有派生权限 ⇒ `''`（模板据此决定挂不挂 `data-derived-write` 与角标） */
function derivedOf(code: string): string {
  return derivedWrites.value.get(code) ?? ''
}

/** 写按钮的 `title`：refSource 派生优先，其次是容器覆盖，最后是「写这个元素」 */
function writeTitle(code: string): string {
  const derived = derivedOf(code)
  if (derived !== '') return t('editor.derivedWriteTitle', { source: derived })
  const source = coveredByOf('write', code)
  return source === ''
    ? t('editor.writeEye')
    : t('editor.coveredByTitle', { source, action: t('editor.eyeWrite') })
}

/**
 * 清单里**覆盖这一格的最近容器祖先**（array / dictionary；标量祖先不覆盖子行，与 `refCoveredBy` 同一把尺）。
 * 没有 ⇒ `undefined`。
 */
function coveringAncestorOf(list: string[], code: string): string | undefined {
  for (let at = parentOfCode(code); at !== undefined; at = parentOfCode(at)) {
    const element = props.elements.find((item) => item.code === at)
    if (element === undefined) continue
    if ((element.type === 'array' || element.type === 'dictionary') && list.includes(at)) {
      return at
    }
  }
  return undefined
}

/**
 * 这一格的**容器覆盖来源**（E / C / N 里的 C）：自己的 code 在清单里 ⇒ E（`''`，不挂标记）；
 * 否则最近的容器祖先在 ⇒ 返回它（C）；都没有 ⇒ `''`（N）。存储不变，只决定挂不挂标记。
 */
function coveredByOf(field: 'read' | 'write', code: string): string {
  const list = field === 'read' ? (props.node?.reads ?? []) : (props.node?.writable ?? [])
  if (list.includes(code)) return ''
  return coveringAncestorOf(list, code) ?? ''
}

/**
 * 读 / 写按钮的**权限三态**（契约 §5 / §8，`data-perm-state`）：
 *   · **E**：自己的 code 就在 `reads` / `writable` 里；
 *   · **C**：自己不在，但最近的 object / array 祖先在，或（**写**）refSource 派生给了这个引用自身值的写权限；
 *   · **N**：都没有。
 * 存储只写 E；C 现算、不落盘。视觉在样式里分三档，`data-on` / `data-tri` 仍保持 all / none。
 */
function permStateOf(field: 'read' | 'write', code: string): 'N' | 'C' | 'E' {
  const list = field === 'read' ? (props.node?.reads ?? []) : (props.node?.writable ?? [])
  if (list.includes(code)) return 'E'
  if (coveredByOf(field, code) !== '') return 'C'
  if (field === 'write' && derivedOf(code) !== '') return 'C'
  return 'N'
}

/** 读按钮的 `title`：被容器覆盖就说清来源，否则还是「读这个元素」 */
function readTitle(code: string): string {
  const source = coveredByOf('read', code)
  return source === ''
    ? t('editor.readEye')
    : t('editor.coveredByTitle', { source, action: t('editor.eyeRead') })
}

/** 写按钮的容器覆盖标记：有 refSource 派生时那一枚优先（只挂 `data-derived-write`），否则挂 `data-covered-by` */
function writeCoveredOf(code: string): string {
  return derivedOf(code) === '' ? coveredByOf('write', code) : ''
}

/**
 * 写按钮现在是不是**refSource 派生**那一档：只要派生存在（不管有没有容器覆盖、自己是不是显式），
 * 点击就是 **no-op** —— 派生权限不能从这颗按钮上摘掉，也不往数组里补冗余的显式 code。
 * 容器覆盖但**没有**派生（纯 C）仍按矩阵走 C→E。
 */
function writeDerivedOnly(code: string): boolean {
  return derivedOf(code) !== ''
}

/** 点写按钮：派生的一档 no-op；其余按覆盖矩阵切换（N→E、C→E、E→摘自己） */
function toggleWrite(code: string): void {
  if (writeDerivedOnly(code)) return
  emit('toggle-write', code, triOf('write', code))
}

/** 现在是不是面板勾选模式（选中面板时左栏换成三态勾选） */
const inPanelMode = computed(() => props.panelState != null)

/** 这一格在面板里的三态（不在面板模式 ⇒ N） */
function panelTriOf(code: string): 'N' | 'C' | 'E' {
  return props.panelState?.(code) ?? 'N'
}

/** 面板勾选按钮的文字：三态各一个短标签（填充视觉沿用权限按钮那三档） */
function includeLabel(code: string): string {
  const state = panelTriOf(code)
  if (state === 'E') return t('editor.panelIncludeE')
  if (state === 'C') return t('editor.panelIncludeC')
  return t('editor.panelIncludeN')
}

/** 面板勾选按钮的 title：点一下会怎样（E ⇒ 取消显式勾选；C ⇒ 改成显式；N ⇒ 勾上） */
function includeTitle(code: string): string {
  const state = panelTriOf(code)
  if (state === 'E') return t('editor.panelIncludeOn')
  if (state === 'C') return t('editor.panelIncludeCovered')
  return t('editor.panelInclude')
}

/**
 * 点一行：**一律选中这一格**（面板模式下也一样 —— 中栏换回元素表单，作者能从这里退出面板模式）。
 * 勾选只归行里的三态按钮，按钮 `@click.stop` ⇒ 点它不经过这里、也不选中行。
 */
function onRowClick(code: string): void {
  emit('select', code)
}
</script>

<template>
  <div class="state-tree" data-state-tree>
    <div class="panel-head">
      <div class="col-title" data-panel-title>
        <span class="ellipsis">{{ t('editor.stateTitle') }}</span>
      </div>
      <button
        v-if="!structureLocked && selectedCode !== null"
        type="button"
        class="icon panel-head-action"
        data-add-state
        :title="t('editor.addState')"
        :aria-label="t('editor.addState')"
        @click="$emit('add')"
      >
        +
      </button>
    </div>
    <div class="rows scroll">
      <div
        v-for="element in elements"
        :key="element.code"
        class="state-row"
        :class="{ selected: element.code === selectedCode }"
        :data-state-item="element.code"
        :data-subtree="inSelectedSubtree(element.code) ? 'true' : undefined"
        :data-selected="element.code === selectedCode ? 'true' : 'false'"
        :data-depth="displayDepth(element.code)"
        :data-dictionary-key="isKeyElement(element.code) ? element.code : undefined"
        :data-state-drag="draggableOf(element.code) ? element.code : undefined"
        :data-drop-caret="caret !== null && caret.code === element.code ? caret.placement : undefined"
        :draggable="draggableOf(element.code) ? true : undefined"
        :style="{ marginLeft: `${(displayDepth(element.code) - 1) * 12}px` }"
        @click="onRowClick(element.code)"
        @dragstart="onDragStart(element.code, $event)"
        @dragover="onDragOver(element.code, $event)"
        @dragleave="onDragLeave(element.code, $event)"
        @drop="onDrop(element.code, $event)"
        @dragend="onDragEnd"
      >
        <span v-if="inSelectedSubtree(element.code)" class="subtree-rail" aria-hidden="true" />
        <span class="state-code" data-state-code>{{ element.code }}</span>
        <span class="state-name ellipsis" data-state-name>{{ element.name }}</span>
        <!-- 面板勾选模式：三态按钮（N / C / E），填充沿用权限按钮那三档 -->
        <button
          v-if="inPanelMode"
          type="button"
          class="chip"
          :data-panel-include="element.code"
          :data-state="panelTriOf(element.code)"
          :data-perm-state="panelTriOf(element.code)"
          :title="includeTitle(element.code)"
          @click.stop="emit('toggle-include', element.code)"
        >
          {{ includeLabel(element.code) }}
        </button>
        <template v-if="node && !inPanelMode">
          <button
            type="button"
            class="chip"
            data-eyes="read"
            :data-on="triOf('read', element.code) === 'all' ? 'true' : 'false'"
            :data-tri="triOf('read', element.code)"
            :data-perm-state="permStateOf('read', element.code)"
            :data-covered-by="coveredByOf('read', element.code) || undefined"
            :title="readTitle(element.code)"
            @click.stop="$emit('toggle-read', element.code, triOf('read', element.code))"
          >
            {{ t('editor.eyeRead') }}
          </button>
          <!-- 派生写权限（源数组容器在这一列写权限里 ⇒ 引用自身值可写）与容器覆盖：钩子挂在写按钮上，不改它的两态 -->
          <button
            v-if="showsWrite()"
            type="button"
            class="chip"
            data-eyes="write"
            :data-on="triOf('write', element.code) === 'all' ? 'true' : 'false'"
            :data-tri="triOf('write', element.code)"
            :data-perm-state="permStateOf('write', element.code)"
            :data-derived-write="derivedOf(element.code) || undefined"
            :data-covered-by="writeCoveredOf(element.code) || undefined"
            :title="writeTitle(element.code)"
            @click.stop="toggleWrite(element.code)"
          >
            {{ t('editor.eyeWrite') }}
          </button>
        </template>
        <button
          v-if="!structureLocked && selectedCode !== null && showsAddChild(element)"
          type="button"
          class="icon"
          :data-add-child="element.code"
          :title="t('editor.addChild')"
          :aria-label="t('editor.addChild')"
          @click.stop="$emit('add-child', element.code)"
        >
          +
        </button>
        <button
          v-if="!structureLocked && selectedCode !== null && canDelete(element.code)"
          type="button"
          class="icon"
          data-delete-state
          :title="t('editor.deleteState')"
          @click.stop="$emit('remove', element.code)"
        >
          {{ t('common.remove') }}
        </button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.state-tree {
  display: flex;
  flex-direction: column;
  min-height: 0;
  min-width: 0;
  height: 100%;
}

.rows {
  flex: 1 1 auto;
  padding: 6px;
  display: flex;
  flex-direction: column;
  gap: 4px;
}

/*
 * 行高固定 `--row-h`，且**不许被纵向压缩**：`.rows` 是列向 flex，内容一超出现高，
 * 默认的 `flex-shrink: 1` 会把每一行都往下压；带 28px 控件的行压到 36 就到底，
 * 没有控件的行（时间 `0` / 字典键行 `<D>.0`）会缩得更矮 —— 于是相邻两行不一样高。
 * `flex: 0 0 auto` 让行保持 36，超出的部分交给 `.rows` 自己滚。
 */
.state-row {
  display: flex;
  flex: 0 0 auto;
  gap: 4px;
  align-items: center;
  min-width: 0;
  height: var(--row-h);
  padding: 3px 4px;
  border: 1px solid transparent;
  border-radius: 6px;
  background: var(--panel);
  cursor: pointer;
}

/* 悬停只把边框变深、不铺底色；这一条要在 .selected 之前，选中行的 accent 边框才不被盖掉 */
.state-row:hover {
  border-color: var(--line-strong);
}

/* 可拖的行给一个抓取手势（置顶的 0 与存档编辑器里的行不带这个属性） */
.state-row[draggable='true'] {
  cursor: grab;
}

/*
 * 选中行的整棵可见子树：**浅暖底 + 左侧 2px 竖线**（选中行自己仍走下面 `.selected` 的深底）。
 * 底色只用 7% 强调色，压在面板底上 —— 够看出这块是连着的，又抢不过选中行。
 */
.state-row[data-subtree='true'] {
  background: color-mix(in srgb, var(--accent) 7%, var(--panel));
}

/*
 * 子树那条竖线：`top` / `bottom: -3px` 量的是行的**内边距盒** —— 行的 1px 透明边框让它比
 * 边框盒外沿各多出 2px，正好铺满 4px 行距：相邻两行的线首尾相接（0 空隙、0 重叠），
 * 整块读成一个括号。`border-radius: 1px` 只把线端磨圆；`pointer-events: none` 不挡点选 / 拖拽；
 * 绝对定位 ⇒ 不占布局（行高 / 缩进一个字不动）。
 */
.subtree-rail {
  position: absolute;
  left: 0;
  top: -3px;
  bottom: -3px;
  width: 2px;
  border-radius: 1px;
  background: var(--accent);
  pointer-events: none;
}

/*
 * 拖拽插入线：合法落点那一行画一条 2px 强调线（before 在顶边、after 在底边）。
 * 伪元素绝对定位 ⇒ **不占布局**（行高 / 对齐一个字不动）；`pointer-events: none` 不挡鼠标。
 * 子树竖线 `.subtree-rail` 也靠这一条定位。
 */
.state-row {
  position: relative;
}

.state-row[data-drop-caret='before']::before,
.state-row[data-drop-caret='after']::after {
  content: '';
  position: absolute;
  left: 0;
  right: 0;
  height: 2px;
  background: var(--accent);
  pointer-events: none;
}

.state-row[data-drop-caret='before']::before {
  top: -1px;
}

.state-row[data-drop-caret='after']::after {
  bottom: -1px;
}

/* 选中 = 深强调底 + 浅字（与首页卡行 / 提示词块同一套三态）；字重 600，与未选中行区分 */
.state-row.selected {
  border-color: var(--accent);
  background: var(--active-bg);
  color: var(--active-ink);
  font-weight: 600;
}

.state-code {
  flex: 0 0 auto;
  font-size: var(--fs3);
  color: var(--ink-soft);
  min-width: 14px;
}

/* 编号是次要文字，深底上跟着换浅色（ink-soft 压在 accent 上只有 1.2:1） */
.state-row.selected .state-code {
  color: var(--active-ink);
}

.state-name {
  flex: 1 1 auto;
  font-size: var(--fs2);
}

/*
 * 权限三态（契约 §5 / §8）：N 浅底；C 中棕填充（`--active-bg` 与 `--panel-2` 各一半，白字仍可读、又比 E 浅一档）；
 * E 整块深底 + 浅字。没有内边框 / 角标。
 *
 * `data-on` / `data-tri` 仍是 all / none（C 也是 all，因为权限确实开着）—— 所以 C 必须显式盖住
 * `.chip[data-on='true']` 的深底；按钮文字（读 / 写）与宽高在三种状态下逐字不变。
 */
.chip[data-perm-state='N'] {
  background: var(--panel-2);
  color: var(--ink);
}

.chip[data-perm-state='C'] {
  background: color-mix(in srgb, var(--active-bg) 50%, var(--panel-2));
  color: var(--active-ink);
}

.chip[data-perm-state='E'] {
  background: var(--active-bg);
  border-color: var(--accent);
  color: var(--active-ink);
  font-weight: 600;
}
</style>
