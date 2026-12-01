<script setup lang="ts">
/**
 * 一块面板的大框：标题一行 + 内容滚动区。
 *
 * 模型只给数据（`PanelModel`），这里只画标题与正文。侧栏放不下时，外层把「这一块该缩多少」
 * 换算成 `shrink`（flex-shrink 系数）传进来 —— 高度仍由内容与浏览器排版决定，所以容器一长高
 * 就自动回到自然高；只有「每块 80、侧栏整体滚」那一档才用固定 `heightPx`。
 */
import { computed } from 'vue'
import PanelNodeView from './PanelNodeView.vue'
import type { PanelModel } from '../core/panels'
import { t } from '../i18n'

const props = defineProps<{ model: PanelModel; shrink?: number; heightPx?: number }>()

/** 标题：空 name 回退「面板」 */
const title = computed(() => (props.model.name === '' ? t('editor.panelTitle') : props.model.name))

/** 收缩系数（水填算出来的分摊比例）与整体滚动那一档的固定高度 */
const style = computed(() => ({
  ...(props.shrink === undefined ? {} : { flexShrink: props.shrink }),
  ...(props.heightPx === undefined ? {} : { height: `${props.heightPx}px` }),
}))
</script>

<template>
  <div class="panel-block" :style="style">
    <div class="panel-title" data-panel-title>{{ title }}</div>
    <div class="panel-body" data-panel-body>
      <div v-if="model.empty" class="panel-empty">{{ t('editor.panelEmpty') }}</div>
      <PanelNodeView
        v-for="(node, index) in model.nodes"
        :key="index"
        :node="node"
        :show-names="model.showNames"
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
