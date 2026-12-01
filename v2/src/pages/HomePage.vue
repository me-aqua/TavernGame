<script setup lang="ts">
/**
 * 首页（SPEC §5）：左边游戏卡、右边存档；建 / 选 / 打开 / 改名 / 删（删要确认）。
 *
 * 三条容易做坏的：
 *   · **点卡行只是「选中」**，不跳页 —— 新建存档要用这个选中态（「编辑」才进编辑器）；
 *   · **新建存档落在列表末尾**、**不跳转**，`tree` 取卡的初值、`cardSnapshot` 是整张卡的深拷贝，
 *     **`nodeModels` 从卡级映射 `tg2.nodeModels[cardId]` 拷一份**（此后这一份存档自己说了算）；
 *   · **删卡只删这张卡**：存档一条都不删（每份存档带完整的 `cardSnapshot`，独立可玩），
 *     模型映射 `tg2.nodeModels[cardId]` 也保留（孤儿存档跑回合要用它）；删存档只删那一份。
 *
 * 🔴 **列表是逐条读的**（`loadCardEntries()` / `loadSaveEntries()`）：盘上一条坏卡 / 坏存档
 * 不再把整页挡在错误页后面 —— 坏项照原顺序渲染成一行（`data-invalid-*` + 中文原因），
 * 入口只留**一个删除**（`[data-invalid-card-delete]` / `[data-invalid-save-delete]`）：
 * 不能选中、不能编辑 / 改名 / 进对话 / 进游戏。合法项完全照旧。
 *
 * 🔴 **删坏项按 raw 认人**：坏项没有合法对象，`id` 可能缺失或不是字符串 ⇒ 记下那一行的 `raw` 引用，
 * 写回时只滤掉它。删非法卡不级联存档、不动 `tg2.nodeModels`；删非法存档不动卡。
 *
 * 🔴 **写盘一律走宽松写**（`saveCardsLoose()` / `saveSavesLoose()`），且只替换 entries 里对应的
 * 那一条：坏项的 `raw` 原样带回盘上（**JSON 值不变**；解析 / 重新序列化会改空白与数字写法，
 * 不承诺字节逐字相同）—— 这一票不修、不迁移坏项；坏项删除按**行下标**认人（重复原始值也
 * 只删点中的那一条）。
 *
 * 🔴 **整表读失败时整页只留错误面板**（`loadFailed`）：坏 JSON / 顶层不是数组时，
 * 内存里那份列表是空的 / 半截的 —— 这时只要能点到「新建」，写盘就会把盘上那份整表覆盖。
 * 所以读盘一失败，列表与 `[data-new-card]` / `[data-new-save]` 一律不渲染。
 *
 * 🔴 **单卡导入 / 导出只碰 `tg2.cards` 里的一张卡**：导出的是**整张卡**（不是存档），
 * 导入先过 `validateCard`，再换成新的 `c-<uuid>` 追加到列表末尾 —— 同一份文件导两次就是两张
 * 独立的卡，绝不覆盖已有 id；坏 JSON / 坏卡就地报一行错（`[data-import-error]`），一个字节都不写盘，
 * 也不动存档与 `tg2.nodeModels`。
 */
import { computed, onMounted, ref } from 'vue'
import ConfirmDialog from '../components/ConfirmDialog.vue'
import ErrorPanel from '../components/ErrorPanel.vue'
import { asAppError, storage } from '../app-context'
import { cloneCard, freshCard } from '../cards'
import { validateCard } from '../core/schema'
import { initialTreeOf } from '../core/statetree'
import type { AppError } from '../core/errors'
import type { CardEntry, SaveEntry } from '../core/storage'
import type { Card, Save } from '../core/types'
import { t } from '../i18n'
import { REPO_URL } from '../repo'
import { routeHash } from '../router'

const cardEntries = ref<CardEntry[]>([])
const saveEntries = ref<SaveEntry[]>([])
/** 合法项：界面上能选中 / 打开 / 改名的那些（坏项只渲染，不参与操作） */
const cards = computed(() => cardEntries.value.flatMap((entry) => (entry.card ? [entry.card] : [])))
const saves = computed(() => saveEntries.value.flatMap((entry) => (entry.save ? [entry.save] : [])))
const error = ref<AppError | null>(null)
/** 读盘失败：列表与「新建」都不许出现（否则一次写盘就会覆盖盘上的旧数据） */
const loadFailed = ref(false)
const selectedCardId = ref<string | null>(null)
const renaming = ref<{ kind: 'card' | 'save'; id: string } | null>(null)
const renameValue = ref('')
/** 导入用的隐藏文件选择器：界面上不出现原生 file input，只由 `[data-import-card]` 触发 */
const importFile = ref<HTMLInputElement | null>(null)
/** 导入失败的原因（中文，就地显示；不弹 alert、不写盘） */
const importError = ref<string | null>(null)
/**
 * 等着确认的删除：合法项按 `id` 认人；**坏项按那一行的下标认人**
 * （坏项没有合法对象，`id` 可能缺失 / 不是字符串；`raw` 还可能重复 —— 例如盘上就是 `[42, 42]`，
 * 按 raw 值比会把两条一起删掉，所以只认下标）。
 */
const confirming = ref<
  { kind: 'card' | 'save'; id: string } | { kind: 'invalid'; list: 'card' | 'save'; index: number } | null
>(null)

/** 元素上的 `id` / `name`：坏项不过校验，所以只按形状取（拿不到就不显示） */
function rawId(raw: unknown): string | undefined {
  const id = (raw as { id?: unknown } | null)?.id
  return typeof id === 'string' ? id : undefined
}

function rawName(raw: unknown): string {
  const name = (raw as { name?: unknown } | null)?.name
  return typeof name === 'string' ? name : (rawId(raw) ?? '')
}

function load(): void {
  try {
    cardEntries.value = storage().loadCardEntries()
    saveEntries.value = storage().loadSaveEntries()
  } catch (cause) {
    loadFailed.value = true
    error.value = asAppError(cause)
  }
}

onMounted(load)

const newId = (prefix: string) => `${prefix}-${crypto.randomUUID()}`

/** 写回整表：只序列化 `raw`，坏项那一条原样带回盘上 */
function writeCards(): void {
  storage().saveCardsLoose(cardEntries.value.map((entry) => entry.raw))
}

function writeSaves(): void {
  storage().saveSavesLoose(saveEntries.value.map((entry) => entry.raw))
}

function isSelected(entry: CardEntry): boolean {
  return entry.card !== undefined && entry.card.id === selectedCardId.value
}

/** 这一行是不是正在改名（卡行 / 存档行共用；改名中要撤掉选中态，见 `<style>`） */
function isRenaming(kind: 'card' | 'save', id: string | undefined): boolean {
  return renaming.value !== null && renaming.value.kind === kind && renaming.value.id === id
}

function countOf(cardId: string): number {
  return saves.value.filter((save) => save.cardId === cardId).length
}

// 坏卡 / 坏存档行没有任何入口：点上去既不选中、也不跳页
function selectCard(entry: CardEntry): void {
  if (entry.card) selectedCardId.value = entry.card.id
}

function openSave(entry: SaveEntry): void {
  if (entry.save) go(routeHash({ name: 'play', cardId: entry.save.cardId, saveId: entry.save.id }))
}

function createCard(): void {
  try {
    const card = freshCard(newId('c'), t('card.defaultName', { count: cardEntries.value.length + 1 }))
    cardEntries.value = [...cardEntries.value, { raw: card, card }]
    writeCards()
    selectedCardId.value = card.id
  } catch (cause) {
    error.value = asAppError(cause)
  }
}

/**
 * 原生「另存为」用到的三格 API（File System Access）：`window.showSaveFilePicker` 不在
 * TypeScript 的 `lib.dom` 里，所以只在这一处声明形状；浏览器没有它时整块跳过。
 */
interface SaveFilePickerOptions {
  suggestedName: string
  types: { description: string; accept: Record<string, string[]> }[]
}

interface SaveFileWritable {
  write(contents: string): Promise<void>
  close(): Promise<void>
}

interface SaveFileHandle {
  createWritable(): Promise<SaveFileWritable>
}

/** 有原生「另存为」的 window（Chromium + 安全上下文才有；别的浏览器这一格是 undefined） */
interface SaveFilePickerWindow {
  showSaveFilePicker?: (options: SaveFilePickerOptions) => Promise<SaveFileHandle>
}

/**
 * 导出这一张卡：内容是**整张卡**（不是存档），文件名取卡名 —— 文件系统不认的字符换成 `_`，
 * 空名字回退 `card`，扩展名恒 `.json`。
 *
 * 有原生「另存为」的浏览器（Chromium / 安全上下文）打开系统的保存对话框，玩家自己选路径：
 * 取消（`AbortError`）就什么都不做；没有这个 API（Firefox）或调用失败（非取消）时退回
 * `<a download>` 的默认下载路径。
 */
async function exportCard(card: Card): Promise<void> {
  const base = card.name.replace(/[\\/:*?"<>|]/g, '_') || 'card'
  const filename = `${base}.json`
  const text = JSON.stringify(card, null, 2)
  const host = window as Window & SaveFilePickerWindow
  if (host.showSaveFilePicker !== undefined) {
    try {
      const handle = await host.showSaveFilePicker({
        suggestedName: filename,
        types: [{ description: 'JSON', accept: { 'application/json': ['.json'] } }],
      })
      const writable = await handle.createWritable()
      await writable.write(text)
      await writable.close()
      return
    } catch (cause) {
      // 取消 = 什么都不做（不退回下载）；别的失败（权限 / 浏览器实现）退回默认下载
      if ((cause as { name?: unknown } | null)?.name === 'AbortError') return
    }
  }
  const blob = new Blob([text], { type: 'application/json' })
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = filename
  anchor.click()
  // 不能紧跟 click() 同步释放：有的浏览器会在下载真正启动前就把 blob 撤掉
  setTimeout(() => URL.revokeObjectURL(url), 0)
}

/** 打开文件选择框（原生 input 是隐藏的；取消对话框 = 什么都不做） */
function pickImportFile(): void {
  importFile.value?.click()
}

/**
 * 导入一份单卡 `.json`：parse → 必须是单个卡对象 → `validateCard` → 换新 id → 追加 → 落盘 → 选中。
 * 失败时只写 `importError`（就地显示中文原因），不写盘、不追加。
 */
async function importCardFromFile(): Promise<void> {
  const input = importFile.value
  if (!input) return
  const file = input.files?.[0]
  // 取消对话框 = 没有文件：什么都不做（上一次的错误也不清）
  if (!file) return
  importError.value = null
  try {
    const parsed: unknown = JSON.parse(await file.text())
    if (parsed === null || Array.isArray(parsed)) {
      importError.value = t('home.importNotCard')
      return
    }
    const card = parsed as Card
    // 先按现有校验器判这一张卡：坏卡不许落盘
    validateCard(card)
    // 运行时 id 一律新建：同一份文件导两次 = 两张独立的卡，不覆盖任何已有 id
    const next: Card = { ...card, id: newId('c') }
    cardEntries.value = [...cardEntries.value, { raw: next, card: next }]
    writeCards()
    selectedCardId.value = next.id
  } catch (cause) {
    // 文件来自用户：坏 JSON / 坏卡是常态 —— 就地报原因，不写盘、不吞掉
    importError.value =
      cause instanceof SyntaxError
        ? t('home.importBadJson')
        : t('home.importFailed', { message: asAppError(cause).message })
  } finally {
    // 清掉选中的文件：同一份文件再导入一次还要能触发 change
    input.value = ''
  }
}

function createSave(): void {
  const card = cards.value.find((item) => item.id === selectedCardId.value)
  if (!card) return
  try {
    const save: Save = {
      schemaVersion: 1,
      id: newId('s'),
      cardId: card.id,
      cardSnapshot: cloneCard(card),
      nodeModels: { ...(storage().loadNodeModels()[card.id] ?? {}) },
      name: t('save.defaultName', { count: saveEntries.value.length + 1 }),
      turn: 0,
      tree: initialTreeOf(card),
      events: [],
      updatedAt: new Date().toISOString(),
    }
    saveEntries.value = [...saveEntries.value, { raw: save, save }]
    writeSaves()
  } catch (cause) {
    error.value = asAppError(cause)
  }
}

function startRename(kind: 'card' | 'save', id: string): void {
  const target =
    kind === 'card' ? cards.value.find((item) => item.id === id) : saves.value.find((item) => item.id === id)
  renaming.value = { kind, id }
  renameValue.value = target?.name ?? ''
}

function commitRename(): void {
  const target = renaming.value
  if (!target) return
  renaming.value = null
  try {
    const name = renameValue.value
    if (target.kind === 'card') {
      cardEntries.value = cardEntries.value.map((entry) => {
        if (entry.card?.id !== target.id) return entry
        const next = { ...entry.card, name }
        return { raw: next, card: next }
      })
      writeCards()
    } else {
      saveEntries.value = saveEntries.value.map((entry) => {
        if (entry.save?.id !== target.id) return entry
        const next = { ...entry.save, name }
        return { raw: next, save: next }
      })
      writeSaves()
    }
  } catch (cause) {
    error.value = asAppError(cause)
  }
}

function confirmDelete(): void {
  const target = confirming.value
  confirming.value = null
  if (!target) return
  try {
    if (target.kind === 'invalid') {
      // 坏项：只删**下标那一条**，不修它、不归一化它；别的项（含别的坏项、值相同的重复项）原样留着
      if (target.list === 'card') {
        cardEntries.value = cardEntries.value.filter((_, at) => at !== target.index)
        writeCards()
      } else {
        saveEntries.value = saveEntries.value.filter((_, at) => at !== target.index)
        writeSaves()
      }
      return
    }
    if (target.kind === 'card') {
      // 只删卡这一行：存档与 `tg2.nodeModels[cardId]` 都留着 —— 存档跑的是自己的快照，
      // 卡不在了也照样能打开继续玩（孤儿存档），它的模型映射还要用。
      cardEntries.value = cardEntries.value.filter((entry) => entry.card?.id !== target.id)
      writeCards()
      if (selectedCardId.value === target.id) selectedCardId.value = null
    } else {
      saveEntries.value = saveEntries.value.filter((entry) => entry.save?.id !== target.id)
      writeSaves()
    }
  } catch (cause) {
    error.value = asAppError(cause)
  }
}

/** 确认层的文案：坏项那条要明说「只删这一条、不修它」 */
function confirmMessage(): string {
  const target = confirming.value
  if (target?.kind === 'invalid') {
    return target.list === 'card' ? t('home.deleteInvalidCardConfirm') : t('home.deleteInvalidSaveConfirm')
  }
  return target?.kind === 'card' ? t('home.deleteCardConfirm') : t('home.deleteSaveConfirm')
}

/** 存档行上显示哪个卡名：现存卡 ?? 存档快照 ?? 中性回退（快照缺名字时不许当场崩） */
function cardNameOf(save: Save): string {
  const card = cards.value.find((item) => item.id === save.cardId)
  const snapshotName = (save.cardSnapshot as { name?: unknown } | undefined)?.name
  const name = card?.name ?? snapshotName
  return typeof name === 'string' && name !== '' ? name : t('home.unknownCard')
}

function go(hash: string): void {
  location.hash = hash
}
</script>

<template>
  <div class="page" data-page="home">
    <header class="page-bar">
      <span class="page-title">{{ t('app.title') }}</span>
      <span class="spacer"></span>
      <button type="button" @click="go(routeHash({ name: 'settings' }))">{{ t('settings.title') }}</button>
      <span class="repo-center">
        <a class="repo-url" :href="REPO_URL" :data-repo-url="REPO_URL" target="_blank" rel="noopener">{{
          REPO_URL
        }}</a>
      </span>
    </header>

    <ErrorPanel v-if="error" :error="error" />

    <div v-if="!loadFailed" class="page-body home-body">
      <section class="home-col">
        <input
          ref="importFile"
          class="import-file"
          type="file"
          accept=".json,application/json"
          data-import-file
          @change="importCardFromFile"
        />
        <div class="col-title">
          <span class="ellipsis">{{ t('home.cardsTitle') }}</span>
          <span class="title-actions">
            <button type="button" data-new-card @click="createCard">{{ t('home.newCard') }}</button>
            <button type="button" data-import-card @click="pickImportFile">
              {{ t('home.importCard') }}
            </button>
          </span>
        </div>
        <p v-if="importError" class="import-error" data-import-error role="alert">{{ importError }}</p>
        <div class="list scroll" data-card-list>
          <p v-if="cardEntries.length === 0" class="muted empty" data-empty-cards>
            {{ t('home.emptyCards') }}
          </p>
          <div
            v-for="(entry, index) in cardEntries"
            :key="`card-${index}`"
            class="item"
            :class="{
              selected: isSelected(entry),
              invalid: entry.error !== undefined,
              renaming: isRenaming('card', entry.card?.id),
            }"
            :data-card-id="rawId(entry.raw)"
            :data-invalid-card="entry.error ? '' : undefined"
            @click="selectCard(entry)"
          >
            <template v-if="entry.card">
              <template v-if="renaming && renaming.kind === 'card' && renaming.id === entry.card.id">
                <input
                  v-model="renameValue"
                  class="rename"
                  data-rename-input
                  @pointerdown.stop
                  @click.stop
                  @keyup.enter="commitRename"
                  @keyup.esc="renaming = null"
                  @blur="commitRename"
                />
              </template>
              <template v-else>
                <span class="name ellipsis" data-card-name>{{ entry.card.name }}</span>
                <span class="muted count" data-card-count>{{
                  t('home.cardCount', { count: countOf(entry.card.id) })
                }}</span>
                <span class="actions">
                  <button
                    type="button"
                    data-card-edit
                    @click.stop="go(routeHash({ name: 'editor', cardId: entry.card.id }))"
                  >
                    {{ t('common.edit') }}
                  </button>
                  <button
                    type="button"
                    data-card-rename
                    @pointerdown.stop
                    @click.stop="startRename('card', entry.card.id)"
                  >
                    {{ t('common.rename') }}
                  </button>
                  <button type="button" data-card-export @click.stop="exportCard(entry.card)">
                    {{ t('home.exportCard') }}
                  </button>
                  <button
                    type="button"
                    data-card-delete
                    @click.stop="confirming = { kind: 'card', id: entry.card.id }"
                  >
                    {{ t('common.delete') }}
                  </button>
                </span>
              </template>
            </template>
            <template v-else>
              <span class="badge" data-invalid-badge>{{ t('home.invalidBadge') }}</span>
              <span class="name ellipsis" data-invalid-name>{{ rawName(entry.raw) }}</span>
              <span class="muted meta ellipsis" data-invalid-reason>{{ entry.error?.message }}</span>
              <span class="actions">
                <button
                  type="button"
                  data-invalid-card-delete
                  @click.stop="confirming = { kind: 'invalid', list: 'card', index }"
                >
                  {{ t('common.delete') }}
                </button>
              </span>
            </template>
          </div>
        </div>
      </section>

      <section class="home-col">
        <div class="col-title">
          <span class="ellipsis">{{ t('home.savesTitle') }}</span>
          <button type="button" data-new-save :disabled="!selectedCardId" @click="createSave">
            {{ t('home.newSave') }}
          </button>
        </div>
        <div class="list scroll" data-save-list>
          <p v-if="saveEntries.length === 0" class="muted empty" data-empty-saves>
            {{ t('home.emptySaves') }}
          </p>
          <div
            v-for="(entry, index) in saveEntries"
            :key="`save-${index}`"
            class="item"
            :class="{ invalid: entry.error !== undefined, renaming: isRenaming('save', entry.save?.id) }"
            :data-save-id="rawId(entry.raw)"
            :data-invalid-save="entry.error ? '' : undefined"
            @click="openSave(entry)"
          >
            <template v-if="entry.save">
              <template v-if="renaming && renaming.kind === 'save' && renaming.id === entry.save.id">
                <input
                  v-model="renameValue"
                  class="rename"
                  data-rename-input
                  @pointerdown.stop
                  @click.stop
                  @keyup.enter="commitRename"
                  @keyup.esc="renaming = null"
                  @blur="commitRename"
                />
              </template>
              <template v-else>
                <span class="name ellipsis" data-save-name>{{ entry.save.name }}</span>
                <span class="muted meta ellipsis" data-save-meta>
                  {{ t('home.saveMeta', { card: cardNameOf(entry.save), turn: entry.save.turn }) }}
                </span>
                <span class="actions">
                  <button
                    type="button"
                    data-save-edit
                    @click.stop="go(routeHash({ name: 'saveEditor', saveId: entry.save.id }))"
                  >
                    {{ t('home.editSaveCard') }}
                  </button>
                  <button
                    type="button"
                    data-save-rename
                    @pointerdown.stop
                    @click.stop="startRename('save', entry.save.id)"
                  >
                    {{ t('common.rename') }}
                  </button>
                  <button
                    type="button"
                    data-save-delete
                    @click.stop="confirming = { kind: 'save', id: entry.save.id }"
                  >
                    {{ t('common.delete') }}
                  </button>
                </span>
              </template>
            </template>
            <template v-else>
              <span class="badge" data-invalid-badge>{{ t('home.invalidBadge') }}</span>
              <span class="name ellipsis" data-invalid-name>{{ rawName(entry.raw) }}</span>
              <span class="muted meta ellipsis" data-invalid-reason>{{ entry.error?.message }}</span>
              <span class="actions">
                <button
                  type="button"
                  data-invalid-save-delete
                  @click.stop="confirming = { kind: 'invalid', list: 'save', index }"
                >
                  {{ t('common.delete') }}
                </button>
              </span>
            </template>
          </div>
        </div>
      </section>
    </div>

    <ConfirmDialog
      v-if="confirming"
      :message="confirmMessage()"
      @confirm="confirmDelete"
      @cancel="confirming = null"
    />
  </div>
</template>

<style scoped>
.spacer {
  flex: 1 1 auto;
}

/* 卡区标题行右侧那一组按钮：新建与导入紧挨着（标题条本身是 space-between） */
.title-actions {
  display: flex;
  gap: 4px;
  flex: 0 0 auto;
}

/* 隐藏的文件选择器：原生 file input 不上界面，只由 [data-import-card] 触发 */
.import-file {
  display: none;
}

/* 导入失败：一行中文原因，就地显示（不弹窗、不写盘） */
.import-error {
  margin: 6px 8px 0;
  color: var(--danger);
  font-size: var(--fs3);
}

.home-body {
  gap: 10px;
  padding: 10px;
}

.home-col {
  flex: 1 1 0;
  min-width: 0;
  display: flex;
  flex-direction: column;
  background: var(--panel);
  border: 1px solid var(--line);
  border-radius: 10px;
  overflow: hidden;
}

.list {
  padding: 6px;
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.empty {
  margin: 6px 4px 0;
}

.item {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 6px;
  align-items: center;
  min-width: 0;
  height: var(--row-h);
  padding: 3px 6px;
  border: 1px solid var(--line);
  border-radius: 8px;
  background: var(--panel);
  cursor: pointer;
}

/* 悬停只把边框变深（底色不动）；这一条要在 .selected 之前，选中行的 accent 边框才不被盖掉 */
.item:hover {
  border-color: var(--line-strong);
}

/* 选中 = 深强调底 + 浅字，与右栏公共提示词块同一套；字重 600，与未选中行区分 */
.item.selected {
  border-color: var(--accent);
  background: var(--active-bg);
  color: var(--active-ink);
  font-weight: 600;
}

/* 深底上的次要文字（存档数 / 卡名与回合）跟着换浅色，否则那一行看不清 */
.item.selected .muted {
  color: var(--active-ink);
}

/*
 * 改名中的行：撤掉选中态（深底 / accent 边框 / 浅字 / 600），只让输入框自己说话 ——
 * 焦点在 `.rename` 上时留 2px accent 边框；提交、Esc 或失焦后 `renaming` 摘掉，选中态自然回来。
 * 这一条必须排在 `.item.selected` 之后：两者特异性相同，靠次序覆盖。
 */
.item.renaming {
  border-color: var(--line);
  background: var(--panel);
  color: var(--ink);
  font-weight: 400;
}

.item.renaming .muted {
  color: var(--ink-soft);
}

.item.renaming .rename:focus {
  border: 2px solid var(--accent);
  outline: none;
}

/* 坏项：虚线危险边框 + 手型取消（它没有任何入口），原因那一行与徽标同色 */
.item.invalid {
  height: auto;
  min-height: var(--row-h);
  border-style: dashed;
  border-color: var(--danger);
  cursor: default;
}

.badge {
  flex: 0 0 auto;
  font-size: var(--fs3);
  padding: 1px 6px;
  border-radius: 999px;
  border: 1px solid var(--danger);
  color: var(--danger);
}

.item.invalid .meta {
  color: var(--danger);
}

.name {
  flex: 1 1 120px;
  font-size: var(--fs2);
}

.count,
.meta {
  flex: 0 1 auto;
  max-width: 60%;
}

.actions {
  display: flex;
  gap: 4px;
  flex: 0 0 auto;
}

.rename {
  flex: 1 1 120px;
  min-width: 0;
}
</style>
