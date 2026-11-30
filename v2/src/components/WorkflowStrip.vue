<script setup lang="ts">
/**
 * 工作流细条（SPEC §5 · 阶段 6 契约 §4）：固定节点，竖着排，点一下选中。
 *
 * 每行从左到右固定三件套：**上游读按钮**（`[data-read-upstream]`，只有排在所选节点前面的节点才有）、
 * **节点按钮**（点击选中）、**删除按钮**（`[data-node-remove]`，只有所选的那一个是普通节点时才有）。
 * 标题行右侧是**新增普通节点** `[data-node-add]`。
 *
 * 时间与普通节点可以拖拽换序（`[data-node-drag]`）；**输出节点既不是拖源、也不是落点** —— 它固定最后。
 * 落点按目标行中线判前 / 后，插入线 `[data-node-drop-caret]` 同一时刻只有一条。
 *
 * 宽度**固定**、不参与拖拽 —— 它是「链的骨架」，不是可调的栏（判据：`editor-columns.spec.js`
 * 量它在拖左 / 拖右栏前后都必须一模一样）。
 *
 * `structureLocked`（存档编辑器）把 `+` / `×` / 拖拽**整块拿掉**（不渲染、不是禁用）。
 */
import { computed, ref } from 'vue'
import type { ChainNode } from '../core/types'
import { t } from '../i18n'

const props = defineProps<{
  nodes: ChainNode[]
  selectedId: string | null
  readsUpstream: string[]
  /** 结构锁死：不渲染新增 / 删除 / 拖拽（默认 false = 卡编辑器） */
  structureLocked?: boolean
  /** `dragover` 的「这次能不能落」：与 drop 走同一份 core 规则；没有 ⇒ 一律 no-drop */
  canReorder?: (source: string, target: string, placement: 'before' | 'after') => boolean
}>()

const emit = defineEmits<{
  select: [id: string]
  'toggle-read': [id: string]
  add: []
  remove: [id: string]
  reorder: [source: string, target: string, placement: 'before' | 'after']
}>()

/** 选中节点的位置：只有排在它前面的节点才是上游（-1 = 什么都没选） */
const selectedIndex = computed(() => props.nodes.findIndex((node) => node.id === props.selectedId))
const isUpstream = (index: number): boolean => selectedIndex.value >= 0 && index < selectedIndex.value

/** 这一行能不能拖：结构锁死、输出节点都不行 */
function draggableOf(node: ChainNode): boolean {
  return props.structureLocked !== true && node.type !== 'output'
}

/** 这一行右边要不要画删除：只有**所选**的普通节点 */
function removableOf(node: ChainNode): boolean {
  return props.structureLocked !== true && node.type === 'normal' && node.id === props.selectedId
}

/** 正在拖的节点 id（`dragstart` 记下，`drop` / `dragend` 清掉） */
const dragging = ref('')

/** 当前合法落点与插在哪一边（`id` = 画插入线的那一行；非法 / 离开 / 落下都清掉） */
const caret = ref<{ id: string; placement: 'before' | 'after' } | null>(null)

/** 拖起一行：不可拖的行当场取消；其余记下 id 并允许 move */
function onDragStart(node: ChainNode, event: DragEvent): void {
  caret.value = null
  if (!draggableOf(node)) {
    event.preventDefault()
    return
  }
  dragging.value = node.id
  event.dataTransfer?.setData('text/plain', node.id)
  if (event.dataTransfer !== null) event.dataTransfer.effectAllowed = 'move'
}

/** 落点按目标行**中线**判前 / 后（`dragover` 与 `drop` 同一把尺） */
function placementOf(event: DragEvent): 'before' | 'after' {
  const rect = (event.currentTarget as HTMLElement).getBoundingClientRect()
  return event.clientY < rect.top + rect.height / 2 ? 'before' : 'after'
}

/** 这次落点合不合法：core 的规则（`canReorderChainNode`）说了算 */
function canPlace(source: string, target: string, placement: 'before' | 'after'): boolean {
  return props.canReorder?.(source, target, placement) === true
}

/** 悬停：合法 ⇒ 画插入线 + preventDefault + `move`；非法 ⇒ 清插入线、`dropEffect = 'none'` */
function onDragOver(node: ChainNode, event: DragEvent): void {
  event.stopPropagation()
  const source = dragging.value
  if (source === '' || source === node.id) {
    caret.value = null
    return
  }
  const placement = placementOf(event)
  if (!canPlace(source, node.id, placement)) {
    caret.value = null
    if (event.dataTransfer !== null) event.dataTransfer.dropEffect = 'none'
    return
  }
  caret.value = { id: node.id, placement }
  event.preventDefault()
  if (event.dataTransfer !== null) event.dataTransfer.dropEffect = 'move'
}

/** 离开这一行：只清这一行的插入线（在行内按钮之间移动时别闪） */
function onDragLeave(node: ChainNode, event: DragEvent): void {
  event.stopPropagation()
  if (event.target !== event.currentTarget) return
  if (caret.value !== null && caret.value.id === node.id) caret.value = null
}

/** 落下：先清插入线；合法才交给页面换序（不合法的落点什么都不做） */
function onDrop(node: ChainNode, event: DragEvent): void {
  event.stopPropagation()
  const source = dragging.value
  dragging.value = ''
  caret.value = null
  if (source === '' || source === node.id) return
  const placement = placementOf(event)
  if (!canPlace(source, node.id, placement)) return
  event.preventDefault()
  emit('reorder', source, node.id, placement)
}

/** 拖拽收尾：清拖源与插入线 */
function onDragEnd(): void {
  dragging.value = ''
  caret.value = null
}
</script>

<template>
  <div class="strip" data-workflow-strip>
    <div class="panel-head">
      <div class="col-title" data-panel-title>
        <span class="ellipsis">{{ t('editor.workflowTitle') }}</span>
      </div>
      <button
        v-if="!structureLocked"
        type="button"
        class="icon panel-head-action"
        data-node-add
        :title="t('editor.addNode')"
        :aria-label="t('editor.addNode')"
        @click="$emit('add')"
      >
        +
      </button>
    </div>
    <div class="rows">
      <div
        v-for="(node, index) in nodes"
        :key="node.id"
        class="row"
        :data-node-type="node.type"
        :data-node-order="index"
        :data-node-drag="draggableOf(node) ? node.id : undefined"
        :data-node-drop-caret="caret !== null && caret.id === node.id ? caret.placement : undefined"
        :draggable="draggableOf(node) ? true : undefined"
        @dragstart="onDragStart(node, $event)"
        @dragover="onDragOver(node, $event)"
        @dragleave="onDragLeave(node, $event)"
        @drop="onDrop(node, $event)"
        @dragend="onDragEnd"
      >
        <span class="slot read-slot">
          <button
            v-if="isUpstream(index)"
            type="button"
            class="chip"
            data-read-upstream
            :data-upstream-id="node.id"
            :data-on="readsUpstream.includes(node.id) ? 'true' : 'false'"
            :title="t('editor.upstreamEye')"
            @click.stop="$emit('toggle-read', node.id)"
          >
            {{ t('editor.eyeRead') }}
          </button>
        </span>
        <button
          type="button"
          class="node"
          :class="{ selected: node.id === selectedId }"
          :data-node-id="node.id"
          :data-selected="node.id === selectedId ? 'true' : 'false'"
          @click="$emit('select', node.id)"
        >
          {{ node.name }}
        </button>
        <span class="slot remove-slot">
          <button
            v-if="removableOf(node)"
            type="button"
            class="icon"
            :data-node-remove="node.id"
            :title="t('editor.deleteNode')"
            @click.stop="$emit('remove', node.id)"
          >
            {{ t('common.remove') }}
          </button>
        </span>
      </div>
    </div>
  </div>
</template>

<style scoped>
/*
 * 细条宽度固定 132px：比原来的 96 宽出来的一截是给「读 / 节点名 / ×」三件套留的。
 * 它不参与左右栏拖拽（判据只钉「拖左 / 右栏时宽度不变」）。
 *
 * `--slot-w` 是两侧**固定槽**的宽：读 chip 正好 30px（`.chip` 的 min-width），删除按钮是 24px 的
 * `.icon`，居中放进同一个 30px 槽。槽宽写在这一处，行模板只引用。
 */
.strip {
  --slot-w: 30px;
  flex: 0 0 auto;
  width: 132px;
  display: flex;
  flex-direction: column;
  border-left: 1px solid var(--line);
  border-right: 1px solid var(--line);
  background: var(--panel-2);
  min-height: 0;
  overflow: hidden;
}

.rows {
  flex: 1 1 auto;
  min-height: 0;
  overflow: auto;
  padding: 6px;
  display: flex;
  flex-direction: column;
  gap: 6px;
}

/*
 * 一行 = **固定三格**：`[读槽][节点][删除槽]`。
 *
 * 为什么是 grid 而不是 flex：两侧按钮是**条件渲染**的（只有所选节点前面的节点才有读 chip、只有所选
 * 普通节点才有 ×）。用 flex 时缺失的按钮会把宽度让给节点，于是「选中判定」那一行的节点比别的行宽、
 * 文字左缘也跟着挪 —— 同一列节点看上去在抖。三格写死（两侧各 `--slot-w`、中间 `minmax(0, 1fr)`）之后：
 * 缺按钮的槽**照样占位**、节点宽度与左缘在**所有行、所有选中态**下逐像素一致。
 * `position: relative` 给插入线做定位父级；可拖的行给抓取手势（输出节点不带 `draggable`）。
 */
.row {
  position: relative;
  display: grid;
  grid-template-columns: var(--slot-w) minmax(0, 1fr) var(--slot-w);
  gap: 4px;
  flex: 0 0 auto;
  align-items: center;
  min-width: 0;
}

/* 两侧固定槽：宽度恒定、内容居中；没有按钮时是一块空占位（不是 0 宽） */
.slot {
  width: var(--slot-w);
  display: flex;
  align-items: center;
  justify-content: center;
}

.row[draggable='true'] {
  cursor: grab;
}

/*
 * 拖拽插入线：合法落点那一行画一条 2px 强调线（before 在顶边、after 在底边）。
 * 伪元素绝对定位 ⇒ **不占布局**（行高 / 对齐一个字不动）；`pointer-events: none` 不挡鼠标。
 */
.row[data-node-drop-caret='before']::before,
.row[data-node-drop-caret='after']::after {
  content: '';
  position: absolute;
  left: 0;
  right: 0;
  height: 2px;
  background: var(--accent);
  pointer-events: none;
}

.row[data-node-drop-caret='before']::before {
  top: -1px;
}

.row[data-node-drop-caret='after']::after {
  bottom: -1px;
}

/* 节点格：占满中间那一格（宽度不由内容决定），文字超长省略号 —— 不许把行撑宽 */
.node {
  width: 100%;
  min-width: 0;
  height: var(--control-h);
  font-size: var(--fs3);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* 选中 = 深底浅字（`--active-bg` / `--active-ink`），边框仍是 accent。悬停只换边框（全局 button:hover），背景与字色不动 */
.node.selected {
  border-color: var(--accent);
  background: var(--active-bg);
  color: var(--active-ink);
  font-weight: 600;
}
</style>
