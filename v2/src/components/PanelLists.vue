<script setup lang="ts">
/**
 * 工作流细条下半区：两个**独立**的显示面板列表（契约 §4.1 / §7）。
 *
 * 每张表自己一行标题（`左面板` / `右面板` + 数量 + `+`），下面按数组顺序排面板行：
 * `[序号] [名字] [×]`，`×` 在**每一行**右侧，点击走确认层。没有 `←` / `→`：
 * 归属只由面板在哪张表决定，跨表拖拽就是换边。
 *
 * 结构锁死（存档编辑器）⇒ `+` / `×` / 拖拽整块不渲染，行与选中照旧。
 * 能不能落由调用方给的 `canReorder` / `canMove`（与 core 同一份规则）决定；非法落点不画插入线。
 */
import { ref } from 'vue'
import ConfirmDialog from './ConfirmDialog.vue'
import { MAX_PANELS_PER_SIDE } from '../core/panels'
import type { PanelList, PanelTables, DisplayPanel } from '../core/types'
import { t } from '../i18n'

const props = defineProps<{
  panels: PanelTables
  selectedId: string | null
  /** 结构锁死：不渲染新增 / 删除 / 拖拽（默认 false = 卡编辑器） */
  structureLocked?: boolean
  /** 同一张表内换序（与 `core/panels.reorderPanel` 同一份规则） */
  canReorder?: (source: string, target: string, placement: 'before' | 'after') => boolean
  /** 跨表落点（目标表满 5 块 ⇒ false） */
  canMove?: (panelId: string, to: PanelList) => boolean
}>()

const emit = defineEmits<{
  add: [list: PanelList]
  select: [id: string]
  remove: [id: string]
  reorder: [source: string, target: string, placement: 'before' | 'after']
  move: [id: string, to: PanelList, index: number]
}>()

const LISTS: PanelList[] = ['left', 'right']

/** 列表标题（与状态树 / 工作流标题同一档文字） */
function listTitle(list: PanelList): string {
  return list === 'left' ? t('editor.panelLeft') : t('editor.panelRight')
}

/** 面板行显示的名字：空 name 回退「面板」（卡上的 name 原样不动） */
function labelOf(panel: DisplayPanel): string {
  return panel.name === '' ? t('editor.panelTitle') : panel.name
}

/** 这一块面板在哪张表（用于拖拽时判同表 / 跨表） */
function listOf(panelId: string): PanelList | undefined {
  return LISTS.find((list) => props.panels[list].some((panel) => panel.id === panelId))
}

/** 该表已满 5 块 ⇒ 它的 `+` disabled、跨表拖进来没有落点（上限只从 core 读，不再抄一遍） */
function isFull(list: PanelList): boolean {
  return props.panels[list].length >= MAX_PANELS_PER_SIDE
}

/** 点击删除：先弹确认层（`[data-panel-remove-confirm]`），确认后才真的删 */
const pendingRemove = ref<string | null>(null)

/** 确认删除：把 id 交给页面（一次 updateCard） */
function confirmRemove(): void {
  const id = pendingRemove.value
  pendingRemove.value = null
  if (id !== null) emit('remove', id)
}

/** 正在拖的面板 id（`dragstart` 记下，`drop` / `dragend` 清掉） */
const dragging = ref('')

/** 当前合法落点与插在哪一边（`id` = 画插入线的那一行） */
const caret = ref<{ id: string; placement: 'before' | 'after' } | null>(null)

/** 悬停过的空表（落点画在列表本身：空表空白区 = 追加到末尾） */
const emptyDrop = ref<PanelList | null>(null)

/** 落点按目标行**中线**判前 / 后（`dragover` 与 `drop` 同一把尺） */
function placementOf(event: DragEvent): 'before' | 'after' {
  const rect = (event.currentTarget as HTMLElement).getBoundingClientRect()
  return event.clientY < rect.top + rect.height / 2 ? 'before' : 'after'
}

/** 拖起一行：结构锁死时当场取消；其余记下 id 并允许 move */
function onDragStart(panel: DisplayPanel, event: DragEvent): void {
  caret.value = null
  emptyDrop.value = null
  if (props.structureLocked === true) {
    event.preventDefault()
    return
  }
  dragging.value = panel.id
  event.dataTransfer?.setData('text/plain', panel.id)
  if (event.dataTransfer !== null) event.dataTransfer.effectAllowed = 'move'
}

/** 这一次落在某一行上合不合法（同表换序 / 跨表换边；目标表满 ⇒ 不许） */
function canPlaceRow(
  list: PanelList,
  source: string,
  target: DisplayPanel,
  placement: 'before' | 'after',
): boolean {
  if (source === '' || source === target.id) return false
  if (listOf(source) === list) return props.canReorder?.(source, target.id, placement) === true
  return props.canMove?.(source, list) === true
}

/** 悬停到一行：合法 ⇒ 记插入线 + preventDefault + move；非法 ⇒ 清插入线、dropEffect = none */
function onDragOverRow(list: PanelList, panel: DisplayPanel, event: DragEvent): void {
  event.stopPropagation()
  emptyDrop.value = null
  const placement = placementOf(event)
  if (!canPlaceRow(list, dragging.value, panel, placement)) {
    caret.value = null
    if (event.dataTransfer !== null) event.dataTransfer.dropEffect = 'none'
    return
  }
  caret.value = { id: panel.id, placement }
  event.preventDefault()
  if (event.dataTransfer !== null) event.dataTransfer.dropEffect = 'move'
}

/** 离开一行：只清这一行的插入线（在行内按钮之间移动时别闪） */
function onDragLeaveRow(panel: DisplayPanel, event: DragEvent): void {
  event.stopPropagation()
  if (event.target !== event.currentTarget) return
  if (caret.value !== null && caret.value.id === panel.id) caret.value = null
}

/** 落在某一行上：同表 emit reorder（core 判）；跨表 emit move（目标表满 ⇒ 什么都不做） */
function onDropRow(list: PanelList, panel: DisplayPanel, event: DragEvent): void {
  event.stopPropagation()
  const source = dragging.value
  const placement = placementOf(event)
  // 先按拖源判一次合法（drop 之后才清拖源，否则规则会看到空拖源）
  const allowed = canPlaceRow(list, source, panel, placement)
  dragging.value = ''
  caret.value = null
  if (!allowed) return
  event.preventDefault()
  if (listOf(source) === list) {
    emit('reorder', source, panel.id, placement)
    return
  }
  const index = props.panels[list].findIndex((item) => item.id === panel.id)
  emit('move', source, list, placement === 'before' ? index : index + 1)
}

/** 落在一张表的空白区：同表不做事；跨表追加到末尾（目标满 ⇒ 没有落点） */
function onDropList(list: PanelList, event: DragEvent): void {
  event.stopPropagation()
  const source = dragging.value
  dragging.value = ''
  caret.value = null
  emptyDrop.value = null
  if (source === '') return
  if (listOf(source) === list) return
  if (props.canMove?.(source, list) !== true) return
  event.preventDefault()
  emit('move', source, list, props.panels[list].length)
}

/** 悬停到空表 / 表尾：合法 ⇒ 记一个落点高亮；目标满 ⇒ 不画 */
function onDragOverList(list: PanelList, event: DragEvent): void {
  const source = dragging.value
  if (source === '' || listOf(source) === list) return
  if (props.canMove?.(source, list) !== true) return
  emptyDrop.value = list
  event.preventDefault()
  if (event.dataTransfer !== null) event.dataTransfer.dropEffect = 'move'
}

/** 拖拽收尾：清拖源与全部落点 */
function onDragEnd(): void {
  dragging.value = ''
  caret.value = null
  emptyDrop.value = null
}
</script>

<template>
  <div class="panel-lists">
    <section
      v-for="list in LISTS"
      :key="list"
      class="panel-list"
      :data-panel-list="list"
      @dragover="onDragOverList(list, $event)"
      @dragleave="emptyDrop = emptyDrop === list ? null : emptyDrop"
      @drop="onDropList(list, $event)"
    >
      <div class="panel-head">
        <div class="col-title">
          <span class="ellipsis">{{ listTitle(list) }}</span>
          <span class="count" :data-panel-count="list">{{ panels[list].length }}</span>
        </div>
        <button
          v-if="!structureLocked"
          type="button"
          class="icon panel-head-action"
          :data-panel-add="list"
          :disabled="isFull(list)"
          :title="t('editor.addPanel')"
          :aria-label="t('editor.addPanel')"
          @click="$emit('add', list)"
        >
          +
        </button>
      </div>
      <div class="rows" :class="{ 'drop-end': emptyDrop === list }">
        <div
          v-for="(panel, index) in panels[list]"
          :key="panel.id"
          class="row"
          :class="{ selected: panel.id === selectedId }"
          :data-panel-id="panel.id"
          :data-panel-selected="panel.id === selectedId ? 'true' : 'false'"
          :data-panel-drag="structureLocked ? undefined : panel.id"
          :data-panel-drop-caret="caret !== null && caret.id === panel.id ? caret.placement : undefined"
          :draggable="structureLocked ? undefined : true"
          @click="$emit('select', panel.id)"
          @dragstart="onDragStart(panel, $event)"
          @dragover="onDragOverRow(list, panel, $event)"
          @dragleave="onDragLeaveRow(panel, $event)"
          @drop="onDropRow(list, panel, $event)"
          @dragend="onDragEnd"
        >
          <span class="index" data-panel-index>{{ index + 1 }}</span>
          <span class="name ellipsis">{{ labelOf(panel) }}</span>
          <button
            v-if="!structureLocked"
            type="button"
            class="icon remove"
            :data-panel-remove="panel.id"
            :title="t('editor.deletePanel', { name: labelOf(panel) })"
            @click.stop="pendingRemove = panel.id"
          >
            {{ t('common.remove') }}
          </button>
        </div>
      </div>
    </section>
    <div class="total muted">
      <span data-panel-count="total">{{
        t('editor.panelCount', { count: panels.left.length + panels.right.length })
      }}</span>
    </div>

    <ConfirmDialog
      v-if="pendingRemove !== null"
      data-panel-remove-confirm
      :message="t('editor.deletePanelConfirm')"
      :confirm-label="t('common.delete')"
      @confirm="confirmRemove"
      @cancel="pendingRemove = null"
    />
  </div>
</template>

<style scoped>
/* 细条下半区：与上半的节点列表各占一半（契约 §5.1「上下各约一半」）；
   两个都用 50% 基准再同比例收缩 ⇒ 无论面板几块，分到的都是同一半高度，内容超出自己滚 */
.panel-lists {
  flex: 1 1 50%;
  min-height: 0;
  overflow: auto;
  display: flex;
  flex-direction: column;
  border-top: 1px solid var(--line);
}

.panel-list + .panel-list {
  border-top: 1px solid var(--line);
}

/* 标题行与工作流 / 状态树同一档版式（`.col-title` 是全局样式，这里只补计数那格） */
.panel-head {
  position: relative;
  flex: 0 0 auto;
  min-width: 0;
}

.count {
  font-size: var(--fs3);
  color: var(--ink-soft);
}

.rows {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 4px 6px;
  min-height: 4px;
}

/* 空表 / 表尾的落点：一条虚线提示（不是插入线；插入线只挂在行上） */
.rows.drop-end {
  outline: 1px dashed var(--accent);
  outline-offset: -1px;
}

/* 一行 = 与工作流节点行同版式的大框：序号 · 名字 · × */
.row {
  position: relative;
  display: flex;
  flex: 0 0 auto;
  gap: 4px;
  align-items: center;
  min-width: 0;
  height: var(--row-h);
  padding: 3px 6px;
  border: 1px solid var(--line);
  border-radius: 8px;
  background: var(--panel);
  cursor: pointer;
}

.row:hover {
  border-color: var(--line-strong);
}

.row[draggable='true'] {
  cursor: grab;
}

.row.selected {
  border-color: var(--accent);
  background: var(--active-bg);
  color: var(--active-ink);
  font-weight: 600;
}

.row.selected .index,
.row.selected .name {
  color: var(--active-ink);
}

.index {
  flex: 0 0 auto;
  min-width: 14px;
  font-size: var(--fs3);
  color: var(--ink-soft);
  text-align: right;
}

.name {
  flex: 1 1 auto;
  min-width: 0;
  font-size: var(--fs3);
}

.remove {
  flex: 0 0 auto;
  min-width: 24px;
}

/* 插入线：合法落点那一行画一条 2px 强调线（before 顶边、after 底边），不占布局 */
.row[data-panel-drop-caret='before']::before,
.row[data-panel-drop-caret='after']::after {
  content: '';
  position: absolute;
  left: 0;
  right: 0;
  height: 2px;
  background: var(--accent);
  pointer-events: none;
}

.row[data-panel-drop-caret='before']::before {
  top: -1px;
}

.row[data-panel-drop-caret='after']::after {
  bottom: -1px;
}

.total {
  padding: 2px 8px 6px;
  text-align: right;
}
</style>
