<script setup lang="ts">
/**
 * 右栏 · 公共提示词：**块名 + 开关（读 / 注入）+ 删除**。
 *
 * 名字点一下就选中（S3），改名与正文都在中栏的 `PromptForm` 里 —— 右栏不摆输入框。
 * 选中了工作流节点时，每块旁边多一只「读」眼睛（决定选中节点读不读这一块）；
 * 没选节点时眼睛不出现（没有「谁读」可言）。
 * `+` 永远是裸的一个加号。
 *
 * 两块固定提示词（`isPinnedPrompt`）：**开场**（故事第一段）与**前置注入**（对话最前面的 system 消息）。
 * 它们**没有 ×、不是拖源**，别的块也插不到它们前面（规则在 `core/reorder`）。
 * 前置注入的开关是**每节点独立**的：它的块上渲染【注入】(`[data-prompt-inject]`) 而不是【读】，
 * 点击同样发 `toggle-read`（只翻当前节点 `reads` 里的 `pre-inject`）；开场照旧有读眼睛（同时进历史块）。
 *
 * **拖拽换序**（阶段 4 补充契约）：整列可拖，可拖的块带 `[data-prompt-drag="<id>"]`；
 * 落点按目标块中线判前 / 后，交给对话页调 `reorderPrompt`；被拒就零写入。
 */
import { ref } from 'vue'
import { isPinnedPrompt, PRE_INJECT_PROMPT_ID } from '../core/schema'
import type { ChainNode, PromptBlock } from '../core/types'
import { t } from '../i18n'

const props = defineProps<{
  prompts: PromptBlock[]
  selectedId: string | null
  node: ChainNode | null
  /** `dragover` 的「这次能不能落」：与 drop 走同一份 core 规则；没有 ⇒ 一律 no-drop */
  canReorder?: (source: string, target: string, placement: 'before' | 'after') => boolean
}>()

const emit = defineEmits<{
  add: []
  select: [id: string]
  remove: [id: string]
  'toggle-read': [id: string]
  reorder: [source: string, target: string, placement: 'before' | 'after']
}>()

/** 固定块（开场 / 前置注入）不能被拖：它们不是拖源，别的块也落不到它们前面 */
function draggableOf(id: string): boolean {
  return !isPinnedPrompt(id)
}

/** 正在拖的块 id（`dragstart` 记下，`drop` / `dragend` 清掉） */
const dragging = ref('')

/** 当前**合法**落点与插在哪一边（只画一条插入线；非法 / 离开 / 落下都清掉） */
const caret = ref<{ id: string; placement: 'before' | 'after' } | null>(null)

function onDragStart(id: string, event: DragEvent): void {
  caret.value = null
  if (!draggableOf(id)) {
    event.preventDefault()
    return
  }
  dragging.value = id
  event.dataTransfer?.setData('text/plain', id)
  if (event.dataTransfer !== null) event.dataTransfer.effectAllowed = 'move'
}

/** 落点按目标块**中线**判前 / 后（`dragover` 与 `drop` 同一把尺） */
function placementOf(event: DragEvent): 'before' | 'after' {
  const rect = (event.currentTarget as HTMLElement).getBoundingClientRect()
  return event.clientY < rect.top + rect.height / 2 ? 'before' : 'after'
}

/**
 * 悬停：只对「有拖源、不是自己、且 core 判这次换序合法」的块允许落。
 * 合法 ⇒ 记下插入线（before / after）+ preventDefault + `move`；
 * 非法 ⇒ 清插入线、**不 preventDefault**、`dropEffect = 'none'`（浏览器给 no-drop 光标）。正式判断仍在 drop。
 */
function onDragOver(id: string, event: DragEvent): void {
  // 块自己的落点事件不许冒泡（右栏现在是平铺，留着这条防线给将来的嵌套）
  event.stopPropagation()
  const source = dragging.value
  if (source === '' || source === id) {
    caret.value = null
    return
  }
  const placement = placementOf(event)
  if (props.canReorder?.(source, id, placement) !== true) {
    caret.value = null
    if (event.dataTransfer !== null) event.dataTransfer.dropEffect = 'none'
    return
  }
  caret.value = { id, placement }
  event.preventDefault()
  if (event.dataTransfer !== null) event.dataTransfer.dropEffect = 'move'
}

/** 离开这一块：只清这一块的插入线（在块内按钮之间移动时 target 不是整块，别闪） */
function onDragLeave(id: string, event: DragEvent): void {
  event.stopPropagation()
  if (event.target !== event.currentTarget) return
  if (caret.value?.id === id) caret.value = null
}

/** 落下：先清插入线；能不能换由 core 判（被拒就什么都不写），合法时按中线判前 / 后交给页面 */
function onDrop(id: string, event: DragEvent): void {
  event.stopPropagation()
  const source = dragging.value
  dragging.value = ''
  caret.value = null
  if (source === '' || source === id) return
  event.preventDefault()
  emit('reorder', source, id, placementOf(event))
}

function onDragEnd(): void {
  dragging.value = ''
  caret.value = null
}
</script>

<template>
  <div class="prompt-list" data-prompt-list>
    <div class="panel-head">
      <div class="col-title" data-panel-title>
        <span class="ellipsis">{{ t('editor.promptsTitle') }}</span>
      </div>
      <button
        type="button"
        class="icon panel-head-action"
        data-add-prompt
        :title="t('editor.addPrompt')"
        :aria-label="t('editor.addPrompt')"
        @click="$emit('add')"
      >
        +
      </button>
    </div>
    <div class="blocks scroll">
      <div
        v-for="prompt in prompts"
        :key="prompt.id"
        class="block"
        :class="{ selected: prompt.id === selectedId }"
        :data-prompt-block="prompt.id"
        :data-selected="prompt.id === selectedId ? 'true' : 'false'"
        :data-prompt-drag="draggableOf(prompt.id) ? prompt.id : undefined"
        :data-drop-caret="caret !== null && caret.id === prompt.id ? caret.placement : undefined"
        :draggable="draggableOf(prompt.id) ? true : undefined"
        @click="$emit('select', prompt.id)"
        @dragstart="onDragStart(prompt.id, $event)"
        @dragover="onDragOver(prompt.id, $event)"
        @dragleave="onDragLeave(prompt.id, $event)"
        @drop="onDrop(prompt.id, $event)"
        @dragend="onDragEnd"
      >
        <span class="name ellipsis" data-prompt-name>{{ prompt.title }}</span>
        <button
          v-if="node && prompt.id === PRE_INJECT_PROMPT_ID"
          type="button"
          class="chip"
          data-prompt-inject
          :data-on="node.reads.includes(prompt.id) ? 'true' : 'false'"
          :title="t('editor.promptInject')"
          @click.stop="$emit('toggle-read', prompt.id)"
        >
          {{ t('editor.inject') }}
        </button>
        <button
          v-if="node && prompt.id !== PRE_INJECT_PROMPT_ID"
          type="button"
          class="chip"
          data-prompt-read
          :data-prompt-id="prompt.id"
          :data-on="node.reads.includes(prompt.id) ? 'true' : 'false'"
          :title="t('editor.promptEye')"
          @click.stop="$emit('toggle-read', prompt.id)"
        >
          {{ t('editor.eyeRead') }}
        </button>
        <button
          v-if="!isPinnedPrompt(prompt.id)"
          type="button"
          class="icon"
          data-delete-prompt
          :title="t('editor.deletePrompt')"
          @click.stop="$emit('remove', prompt.id)"
        >
          {{ t('common.remove') }}
        </button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.prompt-list {
  display: flex;
  flex-direction: column;
  min-height: 0;
  min-width: 0;
  height: 100%;
}

.blocks {
  flex: 1 1 auto;
  padding: 6px;
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.block {
  display: flex;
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

.block:hover {
  border-color: var(--line-strong);
}

/* 可拖的块给一个抓取手势（「开场」不带 draggable，也就没有这个手势） */
.block[draggable='true'] {
  cursor: grab;
}

/*
 * 拖拽插入线：合法落点那一块画一条 2px 强调线（before 在顶边、after 在底边）。
 * 伪元素绝对定位 ⇒ **不占布局**（块高 / 对齐一个字不动）；`pointer-events: none` 不挡鼠标。
 */
.block {
  position: relative;
}

.block[data-drop-caret='before']::before,
.block[data-drop-caret='after']::after {
  content: '';
  position: absolute;
  left: 0;
  right: 0;
  height: 2px;
  background: var(--accent);
  pointer-events: none;
}

.block[data-drop-caret='before']::before {
  top: -1px;
}

.block[data-drop-caret='after']::after {
  bottom: -1px;
}

/* 选中 = 深强调底 + 浅字（与首页卡行 / 存档行 / 状态行同一套三态）；字重 600，与未选中块区分 */
.block.selected {
  border-color: var(--accent);
  background: var(--active-bg);
  color: var(--active-ink);
  font-weight: 600;
}

.name {
  flex: 1 1 auto;
  font-size: var(--fs2);
}
</style>
