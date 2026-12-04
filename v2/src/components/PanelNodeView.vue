<script setup lang="ts">
/**
 * 面板渲染模型的**一层**（递归画自己）：标量一行、嵌套记录一块、扁平容器一列 / 一块、
 * 祖先键分组、空容器占位。数据全在模型里，这里只决定 DOM 与少数布局类名。
 *
 * 每个分支的根元素都带 `panel-node`：面板正文只给**直接孩子**（顶层块）画分隔线，
 * 嵌套记录在 `.record-children` / `.group-body` 里，不匹配那条选择器。
 */
import PanelNodeView from './PanelNodeView.vue'
import type { PanelNode } from '../core/panels'
import { t } from '../i18n'

defineProps<{ node: PanelNode; showNames: boolean }>()
</script>

<template>
  <div v-if="node.kind === 'field'" class="panel-node field" data-panel-field>
    <span v-if="showNames" class="field-name">{{ node.name }}</span>
    <span class="field-value">{{ node.value }}</span>
  </div>

  <div v-else-if="node.kind === 'record'" class="panel-node record-block">
    <div v-if="node.key !== undefined" class="record-key">
      <span v-if="showNames" class="key-name">{{ node.keyName }}</span>
      <span class="key-value">{{ node.key }}</span>
    </div>
    <div v-else-if="node.own !== undefined" class="field" data-panel-field>
      <span v-if="showNames" class="field-name">{{ node.name }}</span>
      <span class="field-value">{{ node.own }}</span>
    </div>
    <div class="record-children">
      <PanelNodeView
        v-for="(child, index) in node.children"
        :key="index"
        :node="child"
        :show-names="showNames"
      />
    </div>
  </div>

  <div v-else-if="node.kind === 'group'" class="panel-node group">
    <div class="group-key">
      <span v-if="showNames" class="key-name">{{ node.keyName }}</span>
      <span class="key-value">{{ node.keyValue }}</span>
    </div>
    <div class="group-body">
      <PanelNodeView
        v-for="(child, index) in node.children"
        :key="index"
        :node="child"
        :show-names="showNames"
      />
    </div>
  </div>

  <div v-else-if="node.kind === 'empty'" class="panel-node empty-node">{{ t('editor.panelEmptyValue') }}</div>

  <div v-else class="panel-node flat" :class="node.kind" :data-panel-layout="node.kind">
    <div
      v-for="(record, index) in node.records"
      :key="index"
      class="flat-record"
      :class="node.kind"
      data-panel-record
    >
      <span v-if="record.key !== undefined" class="key">
        <span v-if="showNames" class="key-name">{{ record.keyName }}</span>
        <span class="key-value">{{ record.key }}</span>
      </span>
      <span v-else-if="record.own !== undefined" class="own">{{ record.own }}</span>
      <span v-for="field in record.fields" :key="field.code" class="field" data-panel-field>
        <span v-if="showNames" class="field-name">{{ field.name }}</span>
        <span class="field-value">{{ field.value }}</span>
      </span>
    </div>
  </div>
</template>

<style scoped>
/* 一格里「名字 + 值」：名字是次要文字，值吃掉余量并允许断行（窄块里的长描述） */
.field {
  display: inline-flex;
  gap: 4px;
  align-items: baseline;
  min-width: 0;
  max-width: 100%;
}

.field-name {
  flex: 0 0 auto;
  color: var(--ink-soft);
  font-size: var(--fs3);
}

.field-value {
  min-width: 0;
  overflow-wrap: anywhere;
}

/* 一条嵌套记录：键值（字典条目）/ 自身值（结构体）在前，孩子缩进一块 */
.record-block {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
}

.record-key,
.group-key {
  display: flex;
  gap: 4px;
  align-items: baseline;
  min-width: 0;
  font-weight: 600;
}

.key-name {
  flex: 0 0 auto;
  color: var(--ink-soft);
  font-size: var(--fs3);
  font-weight: 400;
}

.record-children,
.group-body {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
  margin-left: 8px;
}

.group {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
}

/* 空容器 / 空面板的占位与缺值同一档次要文字 */
.empty-node {
  color: var(--ink-soft);
  font-size: var(--fs3);
}

/*
 * 扁平容器：宽态每条记录一列、列并排在同一行（列内不折行）；
 * 窄态（整行放不下）每条记录一块、记录纵排，块内正常折行。
 */
.flat.columns {
  display: flex;
  flex-direction: row;
  gap: 8px;
  align-items: flex-start;
  min-width: 0;
}

.flat-record.columns {
  display: flex;
  flex: 0 0 auto;
  gap: 6px;
  align-items: baseline;
  max-width: 100%;
  white-space: nowrap;
}

.flat.stacked {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
}

.flat-record.stacked {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 8px;
  align-items: baseline;
  min-width: 0;
  max-width: 100%;
  white-space: normal;
}

/* 键值（字典条目的数据）不折行；值在窄块里可断行。键名与键值同排、留 4px，别粘成一串 */
.flat-record .key {
  display: inline-flex;
  gap: 4px;
  align-items: baseline;
  min-width: 0;
  flex: 0 0 auto;
}

.flat-record.stacked .field {
  flex: 0 1 auto;
}
</style>
