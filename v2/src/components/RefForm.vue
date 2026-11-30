<script setup lang="ts">
/**
 * 中栏 · 引用的定义块（引用契约 §5）：引用自 / 引用字段 / 筛选。
 *
 *   · 引用自：列出状态树里的**全部容器**（数组 / 字典），**含嵌套容器**（`2.4` 里的 `2.4.4`、
 *     字典里的 `1.1.1` —— 数据层一直允许它当源，值用 `{ scope, id }`），显示层级路径「编号 名字」；
 *     包含自己的容器（引用它会递归）仍列出来但 `disabled`；列表就是全部候选，没有搜索框；
 *   · 引用字段：源容器的**直接**标量字段（文字 / 数字 / 下拉），勾选顺序 = 投影顺序；
 *   · 筛选（可选）：单字段等值，值控件跟字段类型走（下拉 / 文本 / 数字），清空字段 = 不筛选；
 *   · **没有「最少 / 最多」**：一个引用恰好一个目标；多个引用请用数组装单引用。
 *   · 嵌套源的「具体哪一份实例」是**值**的事（`{ scope, id }`）：逐层选择器在 `RefValueEditor`。
 *
 * 换源会清掉已勾字段与筛选（旧源的字段 code 对新源没有意义）。
 */
import { computed } from 'vue'
import { scalarFieldsOf, sourceOptionsOf } from './ref-support'
import type { StateElement } from '../core/types'
import { t } from '../i18n'

const props = defineProps<{
  state: StateElement[]
  /** 正在定义的引用元素 */
  element: StateElement
}>()
const emit = defineEmits<{ edit: [element: StateElement] }>()

/** 引用源候选：全部容器（含嵌套），不可选的只剩「包含自己的容器」 */
const options = computed(() => sourceOptionsOf(props.state, props.element))

/** 选中源的直接标量字段：投影与筛选都只用这几档 */
const fields = computed(() => scalarFieldsOf(props.state, props.element.refSource))

/** 筛选字段定义（没选筛选 ⇒ undefined） */
const filterField = computed(() =>
  fields.value.find((field) => field.code === props.element.refFilter?.field),
)

/** 换源：清掉已勾字段与筛选，再让作者重新勾 */
function chooseSource(event: Event): void {
  const code = (event.target as HTMLSelectElement).value
  emit('edit', { ...props.element, refSource: code, refFields: [], refFilter: undefined })
}

/** 这个投影字段勾了没有 */
function isChosen(code: string): boolean {
  return (props.element.refFields ?? []).includes(code)
}

/** 勾 / 取消一个投影字段：勾上的追加到尾部，勾选顺序就是保存顺序 */
function toggleField(code: string): void {
  const chosen = props.element.refFields ?? []
  const next = chosen.includes(code) ? chosen.filter((item) => item !== code) : [...chosen, code]
  emit('edit', { ...props.element, refFields: next })
}

/** 筛选值的默认值：下拉取白名单第一项，数字 0，文字空串 */
function filterDefaultOf(field: StateElement): string | number {
  if (field.type === 'enum') return (field.values ?? [])[0] ?? ''
  if (field.type === 'integer') return 0
  return ''
}

/** 选筛选字段：`''` = 不筛选；换字段就把筛选值换成新字段的默认值 */
function chooseFilterField(event: Event): void {
  const code = (event.target as HTMLSelectElement).value
  if (code === '') {
    emit('edit', { ...props.element, refFilter: undefined })
    return
  }
  const field = fields.value.find((item) => item.code === code)
  if (field === undefined) return
  emit('edit', { ...props.element, refFilter: { field: code, value: filterDefaultOf(field) } })
}

/** 改筛选值：数字格只收整数，清空 / 非整数不写草稿（等作者打完） */
function setFilterValue(event: Event): void {
  const filter = props.element.refFilter
  const field = filterField.value
  if (filter === undefined || field === undefined) return
  const raw = (event.target as HTMLInputElement | HTMLSelectElement).value
  if (field.type !== 'integer') {
    emit('edit', { ...props.element, refFilter: { ...filter, value: raw } })
    return
  }
  if (raw.trim() === '') return
  const value = Number(raw)
  if (!Number.isInteger(value)) return
  emit('edit', { ...props.element, refFilter: { ...filter, value } })
}
</script>

<template>
  <div class="ref-form stack" data-ref-form>
    <div class="field-row">
      <span class="field-label">{{ t('editor.refSource') }}</span>
      <select data-ref-source :value="element.refSource ?? ''" @change="chooseSource">
        <option value="">{{ t('editor.refSourceEmpty') }}</option>
        <option
          v-for="{ element: source, selectable } in options"
          :key="source.code"
          :value="source.code"
          :disabled="!selectable"
        >
          {{ source.code }} {{ source.name }}
        </option>
      </select>
    </div>

    <div v-if="fields.length > 0" class="ref-fields stack">
      <span class="field-label">{{ t('editor.refFields') }}</span>
      <label v-for="field in fields" :key="field.code" class="ref-field">
        <input
          type="checkbox"
          :data-ref-field="field.code"
          :checked="isChosen(field.code)"
          @change="toggleField(field.code)"
        />
        <span class="ref-field-name">{{ field.code }} {{ field.name }}</span>
      </label>
    </div>

    <div v-if="fields.length > 0" class="field-row">
      <span class="field-label">{{ t('editor.refFilter') }}</span>
      <select data-ref-filter-field :value="element.refFilter?.field ?? ''" @change="chooseFilterField">
        <option value="">{{ t('editor.refFilterNone') }}</option>
        <option v-for="field in fields" :key="field.code" :value="field.code">
          {{ field.code }} {{ field.name }}
        </option>
      </select>
      <template v-if="filterField">
        <select
          v-if="filterField.type === 'enum'"
          data-ref-filter-value
          :value="String(element.refFilter?.value ?? '')"
          @change="setFilterValue"
        >
          <option v-for="value in filterField.values ?? []" :key="value" :value="value">{{ value }}</option>
        </select>
        <input
          v-else-if="filterField.type === 'integer'"
          type="number"
          class="num"
          data-ref-filter-value
          :value="element.refFilter?.value ?? ''"
          @input="setFilterValue"
        />
        <input
          v-else
          type="text"
          data-ref-filter-value
          :value="element.refFilter?.value ?? ''"
          @input="setFilterValue"
        />
      </template>
    </div>
  </div>
</template>

<style scoped>
.ref-form {
  gap: 6px;
  min-width: 0;
}

.field-row > select {
  flex: 1 1 auto;
  min-width: 0;
}

.num {
  flex: 0 0 auto;
  width: 72px;
}

.ref-fields {
  gap: 2px;
}

/* 一档投影字段：勾选框 + 「编号 名字」，整行可点 */
.ref-field {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  cursor: pointer;
}

/*
 * 投影字段的勾选框：原生蓝框换成项目自己的方框（18px、1.5px 描边、圆角 4px）。
 * `appearance: none` 之后它是一个普通盒子，勾用 `::after` 画；勾的颜色跟 E 态的浅字同一档
 * （`--active-ink`），选中态整块用 `--active-bg`。行仍是 flex + gap，标签版式不动。
 */
.ref-field input[type='checkbox'] {
  appearance: none;
  flex: 0 0 auto;
  position: relative;
  box-sizing: border-box;
  width: 18px;
  height: 18px;
  margin: 0;
  border: 1.5px solid var(--line);
  border-radius: 4px;
  background: var(--panel);
  cursor: pointer;
}

.ref-field input[type='checkbox']:checked {
  background: var(--active-bg);
  border-color: var(--active-bg);
}

.ref-field input[type='checkbox']::after {
  content: '\2713';
  position: absolute;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 12px;
  line-height: 1;
  color: var(--active-ink);
  opacity: 0;
}

.ref-field input[type='checkbox']:checked::after {
  opacity: 1;
}

/* 键盘聚焦才画 2px 强调色外环（鼠标点不亮） */
.ref-field input[type='checkbox']:focus-visible {
  outline: none;
  box-shadow: 0 0 0 2px var(--accent);
}

.ref-field-name {
  font-size: var(--fs2);
}
</style>
