<script setup lang="ts">
/**
 * 中栏 · 选中独立「生图节点」时的配置（本机配图契约 2026-12-16 §1）。
 *
 * 模型预设走本机映射（卡里不写预设），其余三格写 `card.imageNode`：
 * 调用重试次数（0..10，缺省 0）、读取历史回合数（≥0）、节点提示词。
 * 只读状态树的眼睛在左栏（选中生图节点时只有读眼睛），不在这张表里。
 */
import type { CardImageNode, Preset } from '../core/types'
import { MAX_RETRY_COUNT } from '../core/schema'
import { t } from '../i18n'

defineProps<{
  image: CardImageNode
  presets: Preset[]
  presetId: string
}>()

const emit = defineEmits<{
  patch: [patch: Partial<CardImageNode>]
  preset: [presetId: string]
}>()

/** 历史回合数只收非负整数；不合法就不发 patch */
function onHistory(event: Event): void {
  const turns = Number((event.target as HTMLInputElement).value)
  if (!Number.isInteger(turns) || turns < 0) return
  emit('patch', { historyTurns: turns })
}

/** 重试次数只收 0..10 的整数（与链节点同一把尺） */
function onRetry(event: Event): void {
  const retry = Number((event.target as HTMLInputElement).value)
  if (!Number.isInteger(retry) || retry < 0 || retry > MAX_RETRY_COUNT) return
  emit('patch', { retryCount: retry })
}
</script>

<template>
  <div class="form stack" data-image-config>
    <label class="field-row">
      <span class="field-label">{{ t('editor.nodePreset') }}</span>
      <select
        data-image-preset
        :value="presets.length === 0 ? '' : presetId"
        :aria-disabled="presets.length === 0 ? 'true' : 'false'"
        :disabled="presets.length === 0"
        @change="emit('preset', ($event.target as HTMLSelectElement).value)"
      >
        <option v-if="presets.length === 0" value="">-</option>
        <option v-for="preset in presets" :key="preset.id" :value="preset.id">{{ preset.name }}</option>
      </select>
    </label>

    <label class="field-row">
      <span class="field-label">{{ t('editor.nodeRetry') }}</span>
      <input
        type="number"
        min="0"
        :max="MAX_RETRY_COUNT"
        step="1"
        data-image-retry
        :value="image.retryCount ?? 0"
        @change="onRetry"
      />
    </label>

    <label class="field-row">
      <span class="field-label">{{ t('editor.nodeHistory') }}</span>
      <input
        type="number"
        min="0"
        step="1"
        data-image-history
        :value="image.historyTurns"
        @change="onHistory"
      />
    </label>

    <label class="stack grow">
      <span class="field-label">{{ t('editor.nodePrompt') }}</span>
      <textarea
        class="prompt"
        data-image-prompt
        :value="image.prompt"
        @input="emit('patch', { prompt: ($event.target as HTMLTextAreaElement).value })"
      ></textarea>
    </label>
  </div>
</template>

<style scoped>
.form {
  padding: 8px 10px;
  min-height: 0;
  height: 100%;
  overflow: auto;
}

.grow {
  flex: 1 1 auto;
  min-height: 0;
}

.prompt {
  flex: 1 1 auto;
  min-height: 120px;
  width: 100%;
}
</style>
