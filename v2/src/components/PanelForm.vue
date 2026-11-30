<script setup lang="ts">
/**
 * 中栏 · 选中显示面板时的那张表（契约 §4.2）：名字、显示元素名、实时预览。
 *
 * 归属由面板在哪张列表面决定 —— 这里**没有**左右下拉 / 增删 / 改名控件；跨表拖拽就是换边。
 * 预览用与游戏页同一个渲染器（`renderPanelModel`）：数据来源由调用方给（卡编辑器 = 卡的初始值树，
 * 存档编辑器 = `save.tree`），本组件只按自己的可用宽度决定扁平容器的宽 / 窄形态。
 */
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import PanelBlock from './PanelBlock.vue'
import { renderPanelModel } from '../core/panels'
import type { Card, DisplayPanel, Tree } from '../core/types'
import { t } from '../i18n'

const props = defineProps<{ card: Card; panel: DisplayPanel; tree: Tree }>()
const emit = defineEmits<{ patch: [patch: Partial<DisplayPanel>] }>()

const previewEl = ref<HTMLElement | null>(null)
/** 预览可用宽度（px）：没量到之前不传 ⇒ 宽态 */
const previewWidth = ref<number | undefined>(undefined)
let observer: ResizeObserver | null = null

/** 预览模型：与游戏页同一份渲染器，宽度跟着中栏走 */
const model = computed(() =>
  renderPanelModel(
    props.card,
    props.panel,
    props.tree,
    previewWidth.value === undefined ? {} : { width: previewWidth.value },
  ),
)

/** 量一次预览正文的可用宽度（拖左右栏 / 改窗口时由 ResizeObserver 再量） */
function measure(): void {
  const body = previewEl.value?.querySelector('[data-panel-body]')
  if (body instanceof HTMLElement) previewWidth.value = body.clientWidth
}

onMounted(() => {
  const element = previewEl.value
  if (element === null) return
  measure()
  observer = new ResizeObserver(measure)
  observer.observe(element)
})

onBeforeUnmount(() => {
  observer?.disconnect()
  observer = null
})

/** 名字输入即改草稿 */
function onName(event: Event): void {
  emit('patch', { name: (event.target as HTMLInputElement).value })
}

/** 勾选「显示元素名」即改草稿 */
function onShowNames(event: Event): void {
  emit('patch', { showNames: (event.target as HTMLInputElement).checked })
}
</script>

<template>
  <div class="form stack" data-panel-form>
    <label class="field-row">
      <span class="field-label">{{ t('editor.panelName') }}</span>
      <input data-panel-name type="text" :value="panel.name" @input="onName" />
    </label>

    <label class="field-row">
      <input data-panel-show-names type="checkbox" :checked="panel.showNames" @change="onShowNames" />
      <span class="field-label">{{ t('editor.panelShowNames') }}</span>
    </label>

    <div ref="previewEl" class="preview" data-panel-preview>
      <PanelBlock :model="model" />
    </div>
  </div>
</template>

<style scoped>
.form {
  padding: 8px 10px;
  min-height: 0;
  height: 100%;
  overflow: auto;
}

/* 预览：与游戏页面板同一套大框（边框 / 圆角 / 底色），宽度跟着中栏 */
.preview {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
}
</style>
