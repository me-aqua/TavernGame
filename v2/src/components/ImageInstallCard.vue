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

/** 助手 zip 在 Vite `public/` 下，跟着 `base` 走（本地与线上都是 `/TavernGame/`） */
const downloadHref = `${import.meta.env.BASE_URL}downloads/TavernGame-Image-Helper.zip`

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
      <a v-if="status === 'not-installed'" class="download" data-image-download :href="downloadHref" download>
        {{ t('settings.imageDownload') }}
      </a>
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

/* 与全局 button 同一套外形（高度 / 圆角 / 字号 / 边框），因为它是下载链接不是按钮 */
.download {
  display: inline-flex;
  align-items: center;
  min-width: 24px;
  height: var(--control-h);
  padding: 2px 8px;
  border: 1px solid var(--line-strong);
  border-radius: var(--radius);
  background: var(--panel);
  color: var(--ink);
  font-size: var(--fs2);
  text-decoration: none;
  cursor: pointer;
}

.download:hover {
  border-color: var(--accent);
}
</style>
