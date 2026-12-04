<script setup lang="ts">
/**
 * 一块面板的大框：标题一行 + 内容滚动区。
 *
 * 模型只给数据（`PanelModel`），这里只画标题与正文。侧栏放不下时，外层把「这一块该缩多少」
 * 换算成 `shrink`（flex-shrink 系数）传进来 —— 高度仍由内容与浏览器排版决定，所以容器一长高
 * 就自动回到自然高；只有「每块 80、侧栏整体滚」那一档才用固定 `heightPx`。
 *
 * **块行拖拽**只在 `sortable`（编辑器预览）时生效：正文上做事件委托，落点取指针下**最近**的
 * `[data-panel-row]`（只有 record / group 带这个属性），同一个 `data-panel-row-parent` 的行才能
 * 互相换序，落点按目标行中线判 `before` / `after`。这里只发 `reorder` —— 顺序写进哪一格由调用方
 * 决定（编辑器写 `panel.blockOrder`）；本组件不碰卡数据，也不改模型。
 * 游戏页不传 `sortable` ⇒ 不出现抓手、不挂落点，拖拽整条路走不到。
 */
import { computed, ref } from 'vue'
import PanelNodeView from './PanelNodeView.vue'
import type { PanelModel } from '../core/panels'
import { t } from '../i18n'

const props = defineProps<{
  model: PanelModel
  shrink?: number
  heightPx?: number
  /** 块行能不能拖（只有编辑器预览打开；默认关） */
  sortable?: boolean
}>()

const emit = defineEmits<{
  reorder: [source: string, target: string, placement: 'before' | 'after']
}>()

/** 标题：空 name 回退「面板」 */
const title = computed(() => (props.model.name === '' ? t('editor.panelTitle') : props.model.name))

/** 收缩系数（水填算出来的分摊比例）与整体滚动那一档的固定高度 */
const style = computed(() => ({
  ...(props.shrink === undefined ? {} : { flexShrink: props.shrink }),
  ...(props.heightPx === undefined ? {} : { height: `${props.heightPx}px` }),
}))

/** 正在拖的那一行（`dragstart` 记下，`drop` / `dragend` 清掉；不进渲染，所以不是 ref） */
let dragged: HTMLElement | null = null

/** 当前落点（画在目标行上的 `data-panel-drop-caret`） */
const caret = ref<{ key: string; placement: 'before' | 'after' } | null>(null)

/** 事件落点最近的那一行块行（正文里只有 record / group 带这个属性） */
function rowOf(event: Event): HTMLElement | null {
  const target = event.target
  if (!(target instanceof Element)) return null
  return target.closest<HTMLElement>('[data-panel-row]')
}

/** 指针下的那一行能不能当落点：同一个父块、且不是自己；能就返回前 / 后 */
function placementAt(event: DragEvent): 'before' | 'after' | null {
  const target = rowOf(event)
  if (target === null || dragged === null || target === dragged) return null
  if (target.dataset.panelRowParent !== dragged.dataset.panelRowParent) return null
  const rect = target.getBoundingClientRect()
  return event.clientY < rect.top + rect.height / 2 ? 'before' : 'after'
}

/** 记落点（不在合法落点上 ⇒ 清掉，正文里不会留着上一条线） */
function trackCaret(event: DragEvent, placement: 'before' | 'after' | null): void {
  const target = placement === null ? null : rowOf(event)
  caret.value =
    target === null || placement === null ? null : { key: target.dataset.panelRow ?? '', placement }
}

/** 拖起一行：记下它并允许 move（`sortable` 关掉时完全不接管拖拽） */
function onDragStart(event: DragEvent): void {
  if (props.sortable !== true) return
  dragged = rowOf(event)
  caret.value = null
  if (dragged === null) return
  event.dataTransfer?.setData('text/plain', dragged.dataset.panelRow ?? '')
  if (event.dataTransfer !== null) event.dataTransfer.effectAllowed = 'move'
}

/** 悬停：只有合法落点才 preventDefault（否则浏览器不给 drop），并把落点交给渲染层 */
function onDragOver(event: DragEvent): void {
  if (props.sortable !== true) return
  const placement = placementAt(event)
  trackCaret(event, placement)
  if (placement === null) return
  event.preventDefault()
  if (event.dataTransfer !== null) event.dataTransfer.dropEffect = 'move'
}

/** 落下：合法就发 `reorder`（顺序由调用方决定），然后清落点 */
function onDrop(event: DragEvent): void {
  const placement = placementAt(event)
  const source = dragged?.dataset.panelRow ?? ''
  const target = rowOf(event)?.dataset.panelRow ?? ''
  dragged = null
  caret.value = null
  if (props.sortable !== true || placement === null || source === '' || target === '') return
  event.preventDefault()
  emit('reorder', source, target, placement)
}

/** 拖拽收尾（取消 / 落在面板外也会走到这里）：清掉拖源与落点 */
function onDragEnd(): void {
  dragged = null
  caret.value = null
}
</script>

<template>
  <div class="panel-block" :style="style">
    <div class="panel-title" data-panel-title>{{ title }}</div>
    <div
      class="panel-body"
      data-panel-body
      @dragstart="onDragStart"
      @dragover="onDragOver"
      @drop="onDrop"
      @dragend="onDragEnd"
    >
      <div v-if="model.empty" class="panel-empty">{{ t('editor.panelEmpty') }}</div>
      <PanelNodeView
        v-for="(node, index) in model.nodes"
        :key="index"
        :node="node"
        :show-names="model.showNames"
        :sortable="sortable === true"
        :caret="caret"
      />
    </div>
  </div>
</template>

<style scoped>
.panel-block {
  display: flex;
  flex-direction: column;
  /*
   * 侧栏放不下时允许先按比例收缩（浏览器首帧就能挡住溢出，内容不压到相邻面板上）；
   * 下一帧脚本按契约的水填把高度钉成确定值。夹到 80 仍放不下时由外层加 `.no-shrink`
   * 并让侧栏整体滚动。
   */
  flex: 0 1 auto;
  width: 100%;
  min-width: 0;
  min-height: 0;
  border: 1px solid var(--line);
  border-radius: 8px;
  background: var(--panel);
  overflow: hidden;
}

/* 侧栏整体滚动的那一档：每块保持 80px，不做比例收缩 */
.panel-block.no-shrink {
  flex-shrink: 0;
}

/* 标题一行：字号与左栏状态行同一档，深一档的字重让它在正文里站得住 */
.panel-title {
  flex: 0 0 auto;
  padding: 4px 8px;
  border-bottom: 1px solid var(--line);
  font-size: var(--fs3);
  font-weight: 600;
  color: var(--ink-soft);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

/*
 * 顶层块之间一条分隔线：`.panel-node` 由 PanelNodeView 的每个根元素带着，
 * 这里只匹配**直接孩子**（第一块之外），嵌套记录不经过 `.panel-body`，不会被画上。
 */
.panel-body :deep(> .panel-node + .panel-node) {
  padding-top: 4px;
  border-top: 1px solid var(--line);
}

/* 正文：自然高 / 被夹时在框内滚动（标题不进滚动区） */
.panel-body {
  flex: 1 1 auto;
  min-height: 0;
  overflow: auto;
  padding: 6px 8px;
  display: flex;
  flex-direction: column;
  gap: 4px;
  font-size: var(--fs2);
}

.panel-empty {
  color: var(--ink-soft);
  font-size: var(--fs3);
}
</style>
