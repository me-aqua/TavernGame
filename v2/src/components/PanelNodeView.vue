<script setup lang="ts">
/**
 * 面板渲染模型的**一层**（递归画自己）：标量一行、嵌套记录一块、扁平容器一列 / 一块、
 * 祖先键分组、空容器占位。数据全在模型里，这里只决定 DOM 与少数布局类名。
 *
 * 每个分支的根元素都带 `panel-node`：面板正文只给**直接孩子**（顶层块）画分隔线，
 * 嵌套记录在 `.record-children` / `.group-body` 里，不匹配那条选择器。
 *
 * **块行**（`record` / `group`）在 `sortable` 时多带三样东西：`data-panel-row`（这一行的块键）、
 * `data-panel-row-parent`（同级归属）、`draggable`；扁平容器 / 标量 / 「无」一个都不带 ——
 * 它们不是块行，拖不动。`data-panel-block` **只属于面板本身**（游戏页 `PlayPage` 挂在最外层框上），
 * 块行永远不用那个名字：两页都开着拖拽，同名会让「一块面板」与「一行块」分不开。
 * `caret` 是 PanelBlock 判出来的落点，挂在目标行的 `data-panel-drop-caret` 上，只画一条 2px 内阴影。
 */
import PanelNodeView from './PanelNodeView.vue'
import type { PanelGroupNode, PanelNode, PanelRecordNode } from '../core/panels'
import { t } from '../i18n'

const props = defineProps<{
  node: PanelNode
  showNames: boolean
  /** 这一层能不能拖（编辑器预览 / 游戏页都开；默认关） */
  sortable?: boolean
  /** 当前落点（`key` = 目标行的块键；`null` / 缺省 = 没有落点） */
  caret?: { key: string; placement: 'before' | 'after' } | null
}>()

/** 这一行是不是当前落点；不是就返回 undefined（DOM 上不出现这个属性） */
function caretOf(node: PanelGroupNode | PanelRecordNode): 'before' | 'after' | undefined {
  const caret = props.caret
  return caret === undefined || caret === null || caret.key !== node.orderKey ? undefined : caret.placement
}
</script>

<template>
  <div v-if="node.kind === 'field'" class="panel-node field" data-panel-field>
    <span v-if="showNames" class="field-name">{{ node.name }}</span>
    <span class="field-value">{{ node.value }}</span>
  </div>

  <div
    v-else-if="node.kind === 'record'"
    class="panel-node record-block"
    :data-panel-row="sortable === true ? node.orderKey : undefined"
    :data-panel-row-parent="sortable === true ? node.parentKey : undefined"
    :data-panel-drop-caret="caretOf(node)"
    :draggable="sortable === true ? true : undefined"
  >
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
        :sortable="sortable"
        :caret="caret"
      />
    </div>
  </div>

  <div
    v-else-if="node.kind === 'group'"
    class="panel-node group"
    :data-panel-row="sortable === true ? node.orderKey : undefined"
    :data-panel-row-parent="sortable === true ? node.parentKey : undefined"
    :data-panel-drop-caret="caretOf(node)"
    :draggable="sortable === true ? true : undefined"
  >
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
        :sortable="sortable"
        :caret="caret"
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
      <span v-else-if="record.own !== undefined" class="own">
        <span v-if="showNames" class="field-name">{{ record.ownName }}</span>
        <span class="field-value">{{ record.own }}</span>
      </span>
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

/*
 * 块行拖拽：只有 `sortable` 时这些属性才在，所以游戏页一个抓手都不出现。
 * 落点画成一条 2px 内阴影（不占布局，行高不会因为悬停跳动）。
 */
.record-block[draggable='true'],
.group[draggable='true'] {
  cursor: grab;
}

.record-block[data-panel-drop-caret='before'],
.group[data-panel-drop-caret='before'] {
  box-shadow: inset 0 2px 0 var(--accent);
}

.record-block[data-panel-drop-caret='after'],
.group[data-panel-drop-caret='after'] {
  box-shadow: inset 0 -2px 0 var(--accent);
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
 * 扁平容器：记录按列并排，整行放不下就换行（列内不折行）；
 * 只有窄到一条记录都放不下时，模型才给 stacked（每条记录一块、记录纵排）。
 * `gap` 同时是行距与列距：换行后的两行记录不会粘在一起。
 */
.flat.columns {
  display: flex;
  flex-direction: row;
  flex-wrap: wrap;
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

/* 结构体自己的那一格（名字 + 自己的值）与字典的键同一排法：名字 4px、值可收缩折行 */
.flat-record .own {
  display: inline-flex;
  gap: 4px;
  align-items: baseline;
  min-width: 0;
}

.flat-record.stacked .field {
  flex: 0 1 auto;
}
</style>
