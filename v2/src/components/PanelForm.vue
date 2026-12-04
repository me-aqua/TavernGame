<script setup lang="ts">
/**
 * 中栏 · 选中显示面板时的那张表（阶段 7 契约 §5.2 + 7.5 契约 §8.5）：名字、显示元素名、
 * 取等筛选、实时预览。
 *
 * 归属由面板在哪张列表面决定 —— 这里**没有**左右下拉 / 增删 / 改名控件；跨表拖拽就是换边。
 * 预览用与游戏页同一个渲染器（`renderPanelModel`，筛选就在那里面求值）：数据来源由调用方给
 * （卡编辑器 = 卡的初始值树，存档编辑器 = `save.tree`），本组件只按自己的可用宽度决定扁平容器的宽 / 窄形态。
 *
 * 筛选区：来源只列该面板**已选中的集合根**（没有就不出现）；字段只列能配出完整等值的直接叶子
 * （ref 要有同源单值目标）；「手动输入 / 状态值」二选一，切换时右侧换成新模式的默认值。
 * 写进草稿的永远是**能过校验**的完整筛选 —— 作者中途不会把卡弄成存不下去的样子。
 *
 * 预览里的**块行拖拽**只改显示顺序：落点由预览自己判，这里把那一行在**生效顺序**里挪到目标前 / 后，
 * 把整份新顺序 emit 给调用方 —— 写进哪一格由它决定（卡编辑器写卡的 `blockOrder`，存档编辑器写这一份
 * 存档的 `panelOrder`）。生效顺序由调用方给：卡上的 `blockOrder`，或这一局存档里的 `panelOrder[面板 id]`；
 * 表里没有的块键按当前模型补在后面（记录变过之后新出现的行也要能拖）。
 */
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import PanelBlock from './PanelBlock.vue'
import { panelFilterSources, renderPanelModel } from '../core/panels'
import { reorderedBlockOrder } from '../core/panel-order'
import { panelFilterDefaultEquals, panelFilterFields, panelFilterTargets } from '../core/panel-filter'
import type { Card, DisplayPanel, PanelFilter, StateElement, Tree } from '../core/types'
import { t } from '../i18n'

const props = defineProps<{
  card: Card
  panel: DisplayPanel
  tree: Tree
  /** 生效的块行顺序（缺省 = 卡上那一块面板的 `blockOrder`） */
  blockOrder?: string[]
}>()
const emit = defineEmits<{
  patch: [patch: Partial<DisplayPanel>]
  /** 一次拖拽之后的整份块行顺序（调用方决定写卡还是写存档） */
  blockOrder: [order: string[]]
}>()

/** 一个元素在选项里的名字：code + 中文名（不出现 scope / 裸 id） */
function elementLabel(element: StateElement): string {
  return `${element.code} ${element.name}`
}

/** 该面板能拿来当筛选来源的集合（渲染时经过的数组 / 字典） */
const filterSources = computed(() => panelFilterSources(props.card, props.panel))
/** 这些来源里哪些有可筛字段（没有的选项置灰：选了也建不出筛选） */
const filterableCodes = computed(
  () =>
    new Set(
      filterSources.value
        .filter((source) => panelFilterFields(props.card, source).length > 0)
        .map((source) => source.code),
    ),
)
/** 卡上这块面板的筛选（缺省 = 不过滤） */
const filter = computed(() => props.panel.filter)
/** 筛选来源元素（来源不在候选里 ⇒ undefined，界面上只剩「清空筛选」） */
const filterSource = computed(() => {
  const current = filter.value
  if (current === undefined) return undefined
  return props.card.state.find((element) => element.code === current.source)
})
/** 能当筛选字段的直接叶子 */
const filterFields = computed(() =>
  filterSource.value === undefined ? [] : panelFilterFields(props.card, filterSource.value),
)
/** 当前筛选字段 */
const filterField = computed(() => {
  const current = filter.value
  if (current === undefined) return undefined
  return filterFields.value.find((element) => element.code === current.field)
})
/** 右侧模式：手动输入 / 状态值 */
const filterMode = computed(() => filter.value?.equals.kind ?? 'literal')
/** 能与当前字段比的单值状态元素 */
const filterTargets = computed(() =>
  filterField.value === undefined ? [] : panelFilterTargets(props.card, filterField.value),
)
/** 当前状态值目标 code */
const filterStateCode = computed(() =>
  filter.value?.equals.kind === 'state' ? filter.value.equals.code : '',
)
/** 当前字面量 */
const filterLiteral = computed(() =>
  filter.value?.equals.kind === 'literal' ? filter.value.equals.value : '',
)

/** 换一块筛选（`undefined` = 摘掉筛选） */
function emitFilter(next: PanelFilter | undefined): void {
  emit('patch', { filter: next })
}

/** 换来源：给它配一个完整的默认筛选（没有可筛字段 ⇒ 不建筛选） */
function onFilterSource(event: Event): void {
  const code = (event.target as HTMLSelectElement).value
  const picked = filterSources.value.find((element) => element.code === code)
  if (picked === undefined) {
    emitFilter(undefined)
    return
  }
  const [field] = panelFilterFields(props.card, picked)
  const equals = field === undefined ? undefined : panelFilterDefaultEquals(props.card, field)
  emitFilter(
    field === undefined || equals === undefined
      ? undefined
      : { source: picked.code, field: field.code, equals },
  )
}

/** 换字段：右侧回到这个字段的默认等值 */
function onFilterField(event: Event): void {
  const current = filterSource.value
  const picked = filterFields.value.find(
    (element) => element.code === (event.target as HTMLSelectElement).value,
  )
  const equals = picked === undefined ? undefined : panelFilterDefaultEquals(props.card, picked)
  if (current === undefined || picked === undefined || equals === undefined) return
  emitFilter({ source: current.code, field: picked.code, equals })
}

/** 切模式：清掉旧模式的右侧值，换成新模式的默认值（ref 不能比字面量） */
function onFilterMode(kind: 'literal' | 'state'): void {
  const current = filter.value
  const field = filterField.value
  if (current === undefined || field === undefined) return
  if (kind === 'state') {
    const [target] = filterTargets.value
    if (target === undefined) return
    emitFilter({ source: current.source, field: current.field, equals: { kind: 'state', code: target.code } })
    return
  }
  const equals = panelFilterDefaultEquals(props.card, field)
  if (equals === undefined) return
  emitFilter({ source: current.source, field: current.field, equals })
}

/** 换状态值 */
function onFilterState(event: Event): void {
  const current = filter.value
  const code = (event.target as HTMLSelectElement).value
  if (current === undefined || code === '') return
  emitFilter({ source: current.source, field: current.field, equals: { kind: 'state', code } })
}

/** 改字面量：integer 只收整数（手打的中间态不写进草稿，输入框保留作者打的字） */
function onFilterLiteral(event: Event): void {
  const current = filter.value
  const field = filterField.value
  if (current === undefined || field === undefined) return
  const input = event.target as HTMLInputElement | HTMLSelectElement
  if (field.type === 'integer') {
    const value = Number(input.value)
    if (input.value.trim() === '' || !Number.isSafeInteger(value)) return
    emitFilter({ source: current.source, field: current.field, equals: { kind: 'literal', value } })
    return
  }
  emitFilter({
    source: current.source,
    field: current.field,
    equals: { kind: 'literal', value: input.value },
  })
}

/** 清空筛选 = 摘掉 `filter` 这一格 */
function onFilterClear(): void {
  emitFilter(undefined)
}

/**
 * 预览里把一行块拖到另一行前 / 后：只改显示顺序。
 * 生效顺序打底（卡上的 `blockOrder` 或这一局存档的 `panelOrder`），再把模型里出现、表里还没有的
 * 块键按自然顺序补在后面 —— 否则记录变过之后新出现的行拖不动（它不在表里）。
 * 一次拖拽 = 一次 emit：调用方把它写进**一处**（卡 / 存档），`items` 与状态树一个字不动。
 */
function onReorder(source: string, target: string, placement: 'before' | 'after'): void {
  const next = reorderedBlockOrder(
    props.blockOrder ?? props.panel.blockOrder,
    model.value.nodes,
    source,
    target,
    placement,
  )
  if (next === undefined) return
  emit('blockOrder', next)
}

const previewEl = ref<HTMLElement | null>(null)
/** 预览可用宽度（px）：没量到之前不传 ⇒ 宽态 */
const previewWidth = ref<number | undefined>(undefined)
let observer: ResizeObserver | null = null

/** 预览模型：与游戏页同一份渲染器，宽度跟着中栏走；块行顺序用生效顺序（卡上的或存档里的） */
const model = computed(() =>
  renderPanelModel(
    props.card,
    { ...props.panel, blockOrder: props.blockOrder ?? props.panel.blockOrder },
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

    <label class="field-row check-row">
      <input data-panel-show-names type="checkbox" :checked="panel.showNames" @change="onShowNames" />
      <span class="field-label">{{ t('editor.panelShowNames') }}</span>
    </label>

    <div v-if="filterSources.length > 0 || filter !== undefined" class="filter" data-panel-filter>
      <div class="filter-title">{{ t('editor.panelFilter') }}</div>

      <label class="field-row">
        <span class="field-label">{{ t('editor.panelFilterSource') }}</span>
        <select data-panel-filter-source :value="filter?.source ?? ''" @change="onFilterSource">
          <option value="">{{ t('editor.panelFilterNone') }}</option>
          <option
            v-for="element in filterSources"
            :key="element.code"
            :value="element.code"
            :disabled="!filterableCodes.has(element.code)"
          >
            {{ elementLabel(element) }}
          </option>
        </select>
      </label>

      <template v-if="filter !== undefined && filterField !== undefined">
        <label class="field-row">
          <span class="field-label">{{ t('editor.panelFilterField') }}</span>
          <select data-panel-filter-field :value="filter.field" @change="onFilterField">
            <option v-for="element in filterFields" :key="element.code" :value="element.code">
              {{ elementLabel(element) }}
            </option>
          </select>
        </label>

        <div class="field-row">
          <span class="field-label">{{ t('editor.panelFilterEquals') }}</span>
          <label class="mode">
            <input
              type="radio"
              name="panel-filter-mode"
              data-panel-filter-mode="literal"
              :checked="filterMode === 'literal'"
              :disabled="filterField.type === 'ref'"
              @change="onFilterMode('literal')"
            />
            {{ t('editor.panelFilterLiteral') }}
          </label>
          <label class="mode">
            <input
              type="radio"
              name="panel-filter-mode"
              data-panel-filter-mode="state"
              :checked="filterMode === 'state'"
              :disabled="filterTargets.length === 0"
              @change="onFilterMode('state')"
            />
            {{ t('editor.panelFilterState') }}
          </label>
        </div>

        <label v-if="filterMode === 'state'" class="field-row">
          <span class="field-label"></span>
          <select data-panel-filter-state :value="filterStateCode" @change="onFilterState">
            <option v-for="element in filterTargets" :key="element.code" :value="element.code">
              {{ elementLabel(element) }}
            </option>
          </select>
        </label>

        <label v-else-if="filterField.type === 'enum'" class="field-row">
          <span class="field-label"></span>
          <select data-panel-filter-literal :value="filterLiteral" @change="onFilterLiteral">
            <option v-for="value in filterField.values ?? []" :key="value" :value="value">{{ value }}</option>
          </select>
        </label>

        <label v-else class="field-row">
          <span class="field-label"></span>
          <input
            :type="filterField.type === 'integer' ? 'number' : 'text'"
            data-panel-filter-literal
            :value="filterLiteral"
            @input="onFilterLiteral"
          />
        </label>
      </template>

      <button
        type="button"
        class="clear"
        data-panel-filter-clear
        :disabled="filter === undefined"
        @click="onFilterClear"
      >
        {{ t('editor.panelFilterClear') }}
      </button>
    </div>

    <div class="preview-head">{{ t('editor.panelPreview') }}</div>
    <div ref="previewEl" class="preview" data-panel-preview>
      <PanelBlock :model="model" :sortable="true" @reorder="onReorder" />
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

/* 筛选区：与上面两格字段隔一条细线，标题比字段低一档 */
.filter {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding-top: 6px;
  border-top: 1px solid var(--line);
}

.filter-title {
  font-size: var(--fs3);
  color: var(--ink-soft);
}

/* 勾选行：全局 `.field-row > input` 会让勾选框伸长占满整行（看着像居中），这里改回左侧 16px 方块 */
.check-row {
  justify-content: flex-start;
  gap: 6px;
}

.check-row > input {
  flex: 0 0 auto;
  width: 16px;
  height: 16px;
  margin: 0;
  accent-color: var(--accent);
}

.mode {
  display: inline-flex;
  gap: 4px;
  align-items: center;
  min-width: 0;
}

.clear {
  align-self: flex-start;
}

/* 预览区的标签：与筛选区同一条上边框 + 次要文字，读起来是「预览」而不是筛选的一部分 */
.preview-head {
  padding-top: 6px;
  border-top: 1px solid var(--line);
  font-size: var(--fs3);
  color: var(--ink-soft);
}

/* 预览：与游戏页面板同一套大框（边框 / 圆角 / 底色），宽度跟着中栏 */
.preview {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
}
</style>
