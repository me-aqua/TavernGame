<script setup lang="ts">
/**
 * 设置页的「本机 AI 配图」安装 / 连接卡（本机配图契约 2026-12-16 §5）。
 *
 * 只做安装与连接：三态文案 + 未安装时下载 / 未连接时重新检测；没有测试图，
 * 没有自动配图 / 画风 / 张数 / 保存配图开关，也没有说明性小字。
 * 真实探测与安装器尚未接线：调用方不传 `status` ⇒ 初始显示「未安装」。
 */
import { computed } from 'vue'
import { t } from '../i18n'

type ImageInstallStatus = 'not-installed' | 'not-connected' | 'connected'

const props = withDefaults(defineProps<{ status?: ImageInstallStatus }>(), {
  status: 'not-installed',
})

const statusKey = computed(() => {
  if (props.status === 'connected') return 'settings.imageConnected'
  if (props.status === 'not-connected') return 'settings.imageNotConnected'
  return 'settings.imageNotInstalled'
})
</script>

<template>
  <section class="panel image-install" data-image-install>
    <div class="col-title">
      <span class="ellipsis">{{ t('settings.imageTitle') }}</span>
      <span data-image-status>{{ t(statusKey) }}</span>
    </div>
    <div class="actions">
      <button v-if="status === 'not-installed'" type="button" data-image-download>
        {{ t('settings.imageDownload') }}
      </button>
      <button v-else-if="status === 'not-connected'" type="button" data-image-recheck>
        {{ t('settings.imageRecheck') }}
      </button>
    </div>
  </section>
</template>

<style scoped>
.image-install {
  display: flex;
  flex-direction: column;
  min-width: 0;
}

.actions {
  display: flex;
  gap: 8px;
  padding: 8px;
}
</style>
