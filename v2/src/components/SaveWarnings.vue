<script setup lang="ts">
/**
 * 保存警告层（阶段 6 契约 §5.2）：硬校验通过、但还有「提醒级」问题时弹这一层。
 *
 * 三类分段固定：`unused-state`（没人读写的状态元素）/ `node-no-reads` / `node-no-writes`。
 * 它**不阻止保存**：`[data-warning-cancel]` 只关层（草稿与盘上都不动），
 * `[data-warning-save]` 交回页面走**与原来完全相同**的保存路径。
 */
import { computed } from 'vue'
import type { SaveWarning } from '../core/chain-edit'
import { t } from '../i18n'

const props = defineProps<{ warnings: SaveWarning[] }>()
defineEmits<{ cancel: []; save: [] }>()

/** 没人读写的状态元素（按 `state[]` 顺序，`code` + `name`） */
const unused = computed(() => props.warnings.filter((warning) => warning.kind === 'unused-state'))
/** 没有读的节点（`reads` 与 `readsUpstream` 都空） */
const noReads = computed(() => props.warnings.filter((warning) => warning.kind === 'node-no-reads'))
/** 没有写的节点（输出节点除外的那些） */
const noWrites = computed(() => props.warnings.filter((warning) => warning.kind === 'node-no-writes'))
</script>

<template>
  <div class="warning-backdrop">
    <div class="warning" data-save-warning role="dialog" aria-modal="true">
      <p class="warning-title">{{ t('editor.saveWarningTitle') }}</p>
      <section v-if="unused.length > 0" class="group" data-warning-kind="unused-state">
        <h3 class="group-title">{{ t('editor.saveWarningUnused') }}</h3>
        <ul class="items">
          <li v-for="warning in unused" :key="warning.code" :data-warning-code="warning.code">
            {{ t('editor.saveWarningElement', { code: warning.code, name: warning.name }) }}
          </li>
        </ul>
      </section>
      <section v-if="noReads.length > 0" class="group" data-warning-kind="node-no-reads">
        <h3 class="group-title">{{ t('editor.saveWarningNoReads') }}</h3>
        <ul class="items">
          <li v-for="warning in noReads" :key="warning.nodeId" :data-warning-node="warning.nodeId">
            {{ t('editor.saveWarningNode', { name: warning.nodeName, id: warning.nodeId }) }}
          </li>
        </ul>
      </section>
      <section v-if="noWrites.length > 0" class="group" data-warning-kind="node-no-writes">
        <h3 class="group-title">{{ t('editor.saveWarningNoWrites') }}</h3>
        <ul class="items">
          <li v-for="warning in noWrites" :key="warning.nodeId" :data-warning-node="warning.nodeId">
            {{ t('editor.saveWarningNode', { name: warning.nodeName, id: warning.nodeId }) }}
          </li>
        </ul>
      </section>
      <div class="row actions">
        <button type="button" data-warning-cancel @click="$emit('cancel')">
          {{ t('editor.warningCancel') }}
        </button>
        <button type="button" data-warning-save @click="$emit('save')">{{ t('editor.warningSave') }}</button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.warning-backdrop {
  position: fixed;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  background: rgb(20 15 10 / 45%);
  z-index: 20;
}

.warning {
  width: 460px;
  max-width: calc(100vw - 32px);
  max-height: calc(100vh - 32px);
  overflow: auto;
  padding: 16px;
  border-radius: 10px;
  border: 1px solid var(--line-strong);
  background: var(--panel);
  box-shadow: 0 8px 24px rgb(0 0 0 / 25%);
}

.warning-title {
  margin: 0 0 12px;
  font-size: var(--fs2);
  font-weight: 600;
}

.group {
  margin-bottom: 12px;
}

.group-title {
  margin: 0 0 4px;
  font-size: var(--fs3);
  font-weight: 600;
  color: var(--ink-soft);
}

.items {
  margin: 0;
  padding-left: 18px;
  font-size: var(--fs3);
  line-height: 1.6;
}

.actions {
  justify-content: flex-end;
}
</style>
