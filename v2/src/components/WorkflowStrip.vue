<script setup lang="ts">
/**
 * 工作流细条（SPEC §5 · 阶段 6 契约 §4）：固定节点，竖着排，点一下选中。
 *
 * 细条分上下两半：上半是这个节点列表，下半由 `#panels` 插槽放两个显示面板列表
 * （阶段 7 契约 §4.1，`PanelLists.vue`）—— 面板列表在节点下方，细条整体仍是固定宽度。
 *
 * 每行是一只和**公共提示词块**（`PromptList` 的 `.block`）同版式的盒子：`1px var(--line)` 边框、
 * 8px 圆角、`var(--row-h)` 高、深棕选中底。盒子里从左到右是
 * **自动序号**（`[data-node-index]`，`1..n` 由链下标 + 1 算出来，只是显示，不写进卡）、
 * **节点名**（`[data-node-id]`，点击选中）、**上游读按钮**（`[data-read-upstream]`，只有排在所选节点
 * 前面的节点才有）、**删除按钮**（`[data-node-remove]`，只有所选的那一个是普通节点时才有，最右）。
 * 标题行右侧是**新增普通节点** `[data-node-add]`。
 * 「工作流」标题与「+」之间是独立「生图节点」入口 `[data-image-node]`（不在链里，不写状态）。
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
  /** 当前选中的是不是独立生图节点（只给按钮一个选中标记，不影响链） */
  imageSelected?: boolean
}>()

const emit = defineEmits<{
  select: [id: string]
  'toggle-read': [id: string]
  add: []
  remove: [id: string]
  reorder: [source: string, target: string, placement: 'before' | 'after']
  'select-image': []
}>()

/** 选中节点的位置：只有排在它前面的节点才是上游（-1 = 什么都没选） */
const selectedIndex = computed(() => props.nodes.findIndex((node) => node.id === props.selectedId))
const isUpstream = (index: number): boolean => selectedIndex.value >= 0 && index < selectedIndex.value

/** 这一行能不能拖：结构锁死、输出节点都不行 */
function draggableOf(node: ChainNode): boolean {
  return props.structureLocked !== true && node.type !== 'output'
}

/** 节点名上的 `data-selected`：判据读的就是这一格（`'true'` / `'false'`） */
function selectedOf(node: ChainNode): string {
  return node.id === props.selectedId ? 'true' : 'false'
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
        type="button"
        class="icon panel-head-action image-node"
        data-image-node
        :data-selected="imageSelected ? 'true' : 'false'"
        :aria-pressed="imageSelected ? 'true' : 'false'"
        :title="t('editor.imageNodeTitle')"
        :aria-label="t('editor.imageNodeTitle')"
        @click="$emit('select-image')"
      >
        <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true">
          <rect
            x="3"
            y="5"
            width="18"
            height="14"
            rx="2"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
          />
          <circle cx="8.5" cy="10" r="1.5" fill="currentColor" />
          <path d="M5 17l5-4 3 2 3-3 3 4" fill="none" stroke="currentColor" stroke-width="2" />
        </svg>
      </button>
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
        :class="{ selected: node.id === selectedId }"
        :data-node-type="node.type"
        :data-node-order="index"
        :data-node-drag="draggableOf(node) ? node.id : undefined"
        :data-node-drop-caret="caret !== null && caret.id === node.id ? caret.placement : undefined"
        :draggable="draggableOf(node) ? true : undefined"
        @click="$emit('select', node.id)"
        @dragstart="onDragStart(node, $event)"
        @dragover="onDragOver(node, $event)"
        @dragleave="onDragLeave(node, $event)"
        @drop="onDrop(node, $event)"
        @dragend="onDragEnd"
      >
        <span class="index" data-node-index :title="t('editor.nodeIndex')">{{ index + 1 }}</span>
        <span class="name ellipsis" :data-node-id="node.id" :data-selected="selectedOf(node)">
          {{ node.name }}
        </span>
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
      </div>
    </div>
    <!-- 下半区：两个独立的显示面板列表（阶段 7 契约 §4.1）；节点列表在上、面板列表在下 -->
    <slot name="panels" />
  </div>
</template>

<style scoped>
/*
 * 细条宽度**固定** 150px：装得下「序号 + 5 个汉字的节点名 + 读 / ×」一整行，又不挤压中栏
 * （1280 宽下 左 280 + 右 320 + 细条 150 + 分隔条 12 = 762，中栏还剩 518）。
 * 它不参与左右栏拖拽（`editor-columns.spec.js` 只钉「拖左 / 右栏时宽度不变」）。
 */
.strip {
  flex: 0 0 auto;
  width: 150px;
  display: flex;
  flex-direction: column;
  border-left: 1px solid var(--line);
  border-right: 1px solid var(--line);
  background: var(--panel-2);
  min-height: 0;
  overflow: hidden;
}

/* 细条上半区：节点列表与下半的面板列表各占一半（契约 §5.1「上下各约一半」）；
   两个 50% 基准同比例收缩 ⇒ 分到同一半高度，节点多时自己滚 */
.rows {
  flex: 1 1 50%;
  min-height: 0;
  overflow: auto;
  padding: 6px;
  display: flex;
  flex-direction: column;
  gap: 4px;
}

/*
 * 一行 = **一只盒子**，与右栏公共提示词块（`PromptList` 的 `.block`）同版式：
 * 1px `--line` 边框、8px 圆角、`var(--row-h)` 高、面板底色；选中 = 深棕底 + 浅字 + 字重 600
 * （与首页卡行 / 存档行 / 状态行同一套三态）。
 *
 * 盒子里从左到右：**自动序号**（`[data-node-index]`，显示 `index + 1`，只是显示，不写进卡）·
 * **节点名**（`[data-node-id]`，`flex: 1 1 auto` 吃掉余量）· **读 chip** · **×**（最右）。
 * 读 / × 是条件渲染的，所以名字的**右端**会随它们出现而收窄；名字的**左缘**只由序号列的固定
 * 宽度决定 —— 同一列文字不会左右跳。
 * `position: relative` 给插入线做定位父级；可拖的行给抓取手势（输出节点不带 `draggable`）。
 */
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

/* 悬停只把边框变深（底色不动）；这一条要在 .selected 之前，选中行的 accent 边框才不被盖掉 */
.row:hover {
  border-color: var(--line-strong);
}

.row[draggable='true'] {
  cursor: grab;
}

/* 选中 = 深强调底 + 浅字（与首页卡行 / 存档行 / 提示词块同一套三态）；字重 600 */
.row.selected {
  border-color: var(--accent);
  background: var(--active-bg);
  color: var(--active-ink);
  font-weight: 600;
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

/*
 * 自动序号：固定最小宽 + 右对齐 —— 1..99 都是同一列宽，名字的左缘不随位数挪。
 * 次要文字用 `--ink-soft`；选中行跟着换浅色（与首页 `.item.selected .muted` 同一条）。
 */
.index {
  flex: 0 0 auto;
  min-width: 14px;
  font-size: var(--fs3);
  color: var(--ink-soft);
  text-align: right;
}

.row.selected .index {
  color: var(--active-ink);
}

/* 节点名：吃掉余量、不撑宽行；高度仍是控件档 28（行里的文字与控件统一这一档） */
.name {
  flex: 1 1 auto;
  min-width: 0;
  font-size: var(--fs3);
}

/* 图片符号按钮在「+」左边：两者都是绝对定位的标题行操作按钮，别叠在一起 */
.image-node {
  right: 36px;
}

.image-node svg {
  display: block;
}
</style>
