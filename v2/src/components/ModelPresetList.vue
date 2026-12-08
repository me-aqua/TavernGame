<script setup lang="ts">
/**
 * 设置页的模型预设表（SPEC §5「设置」）。
 *
 * 一条预设 = 名称 / Base URL / 模型 / Key / 思考强度 / 流式开关。Key 只住本机（`tg2.presets`），
 * 不写日志、不进卡；`[data-preset-key]` 用 password 输入框，屏幕上不回显明文。
 * `[data-preset-streaming]` 是**这一条预设自己**的流式开关（勾上 = `preset.streaming:true`），
 * 在【思考强度】右边同一行；改它只动这一条预设，不碰全局设置。
 *
 * 勾选状态显示的是**生效值**，不是「字段写过没有」：预设缺 `streaming` 这一格（旧预设）时，
 * 引擎回退旧的全局设置（`Settings.streaming`，`runTurn({ streaming })` 那条路）—— 所以复选框也跟着
 * 按 `legacyStreaming` 显示；否则会出现「实际在流式、框却是空的，玩家得点两下才关得掉」。
 * 点一下永远写**这一条预设自己的显式布尔**（`change` 只发 `streaming: <checked>`），从此这一条不再回退。
 */
import type { Preset, Reasoning } from '../core/types'
import { t } from '../i18n'

defineProps<{ presets: Preset[]; legacyStreaming?: boolean }>()

defineEmits<{
  add: []
  patch: [id: string, patch: Partial<Preset>]
  remove: [id: string]
}>()

const REASONINGS: Reasoning[] = ['off', 'low', 'medium', 'high']
</script>

<template>
  <div class="preset-list" data-preset-list>
    <div class="col-title">
      <span class="ellipsis">{{ t('settings.presets') }}</span>
      <button type="button" data-add-preset @click="$emit('add')">{{ t('settings.addPreset') }}</button>
    </div>
    <div class="rows scroll">
      <div v-for="preset in presets" :key="preset.id" class="preset" :data-preset="preset.id">
        <div class="row">
          <label class="field-row grow">
            <span class="field-label">{{ t('settings.presetName') }}</span>
            <input
              data-preset-name
              :value="preset.name"
              @input="$emit('patch', preset.id, { name: ($event.target as HTMLInputElement).value })"
            />
          </label>
          <button
            type="button"
            :title="t('settings.deletePreset')"
            data-delete-preset
            @click="$emit('remove', preset.id)"
          >
            {{ t('common.remove') }}
          </button>
        </div>
        <div class="row">
          <label class="field-row grow">
            <span class="field-label">{{ t('settings.baseUrl') }}</span>
            <input
              data-preset-baseurl
              :value="preset.baseUrl"
              @input="$emit('patch', preset.id, { baseUrl: ($event.target as HTMLInputElement).value })"
            />
          </label>
          <label class="field-row grow">
            <span class="field-label">{{ t('settings.model') }}</span>
            <input
              data-preset-model
              :value="preset.model"
              @input="$emit('patch', preset.id, { model: ($event.target as HTMLInputElement).value })"
            />
          </label>
        </div>
        <div class="row">
          <label class="field-row grow">
            <span class="field-label">{{ t('settings.apiKey') }}</span>
            <input
              type="password"
              data-preset-key
              :value="preset.apiKey"
              autocomplete="off"
              @input="$emit('patch', preset.id, { apiKey: ($event.target as HTMLInputElement).value })"
            />
          </label>
          <label class="field-row">
            <span class="field-label">{{ t('settings.reasoning') }}</span>
            <select
              data-preset-reasoning
              :value="preset.reasoning"
              @change="
                $emit('patch', preset.id, {
                  reasoning: ($event.target as HTMLSelectElement).value as Reasoning,
                })
              "
            >
              <option v-for="level in REASONINGS" :key="level" :value="level">
                {{ t(`settings.reasoning.${level}`) }}
              </option>
            </select>
          </label>
          <label class="field-row stream-row">
            <input
              type="checkbox"
              data-preset-streaming
              :checked="preset.streaming ?? legacyStreaming ?? false"
              @change="$emit('patch', preset.id, { streaming: ($event.target as HTMLInputElement).checked })"
            />
            <span class="field-label">{{ t('settings.streaming') }}</span>
          </label>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.preset-list {
  display: flex;
  flex-direction: column;
  min-height: 0;
  min-width: 0;
  width: 100%;
}

.rows {
  padding: 8px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.preset {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 8px;
  border: 1px solid var(--line);
  border-radius: 8px;
  background: var(--panel);
  min-width: 0;
}

/* 预设里的每一行（label + 输入框 / 删除按钮）也是 36 的行容器：控件 28 居中 */
.preset .row {
  height: var(--row-h);
}

.grow {
  flex: 1 1 auto;
}

/* 流式开关：勾选框保持 24×24 的点按目标，不跟着 `.field-row > input` 拉满整行 */
.stream-row > input {
  flex: 0 0 auto;
  width: 24px;
  height: 24px;
  margin: 0;
  accent-color: var(--accent);
}
</style>
