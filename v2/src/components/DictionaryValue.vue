<script setup lang="ts">
/**
 * 字典值的编辑块（阶段 5 契约 §7）：**条目列表** + 每条的键值 / 模板字段各一个控件。
 *
 * 形状与 `ArrayValue` 同构（数组 = item 列表，字典 = entry 列表），差别只有三条：
 *   · 条目多一个**键值**那一格（`<D>.0`，text / integer / enum，由键元素的类型决定控件）；
 *   · **模板字段**是字典自己的 `<D>.1 … <D>.n`（所有条目共用同一份），不是「每条各自声明」；
 *   · 键值规则（非空 / 同字典内唯一 / ≤ 64 字符 / 无控制字符）在编辑时**当场报**（`[data-dictionary-error]`），
 *     规则本身来自 `core/state-values.dictionaryValueIssues`，界面不重写一把尺。
 *
 * 值永远是**整份条目列表**往上抛（`change`）：字典在 `tree` 里是一份 JSON，改一条也要整份交给 `setInitial`。
 * 显示只用中文名（键元素 / 模板字段的 `name`）；code 只住在 `data-*` 钩子里，界面上看不见。
 * 只读块（存档模式的当前值）不渲染加 / 删按钮，控件 `disabled`。
 *
 * 模板字段的控件按类型分派：标量 ⇒ 输入框 / 下拉；ref ⇒ `RefValueEditor`；数组 ⇒ `ArrayValue`；
 * 字典 ⇒ 本组件递归。**有孩子的标量字段按结构体展开**（与 `ArrayValue` 同一套口径）：自己的值住
 * `<code>.0`，孩子的行由 `ArrayValue` 递归。**嵌套的容器字段**没有自己的值路径，
 * 只能随这一整条 entry 一起写（与契约 DC2 一致）。
 */
import { computed, ref, watch } from 'vue'
import ArrayValue from './ArrayValue.vue'
import RefValueEditor from './RefValueEditor.vue'
import { initialItemsOf, referencesTo } from './ref-support'
import type { RefUse } from './ref-support'
import {
  childrenOf,
  dictionaryEntryOf,
  dictionaryKeyOf,
  dictionaryValueIssues,
  integerRangeOf,
  isRecord,
  refPointerOf,
} from '../core/statetree'
import type { ItemObject, ItemValue, StateElement } from '../core/types'
import { t } from '../i18n'

const props = defineProps<{
  /** 整棵状态树：键元素 / 模板字段的定义都从它取 */
  state: StateElement[]
  /** 字典 code */
  code: string
  value: unknown
  /** 存档模式的当前值块：只读、`[data-current-dictionary]` */
  current?: boolean
  /** 顶层初始值块：给条目挂 `[data-dictionary-entry]` / `data-dictionary-index` */
  top?: boolean
  disabled?: boolean
  /** 源容器值的取法（ref 字段的候选）：缺省读卡里的初始值 */
  sourceItems?: (code: string) => unknown
  /** 有哪些引用直接指向这个字典（删条目前按「依赖这一条吗」判）：缺省 = 不做引用检查 */
  refsOf?: (code: string) => RefUse[]
}>()
const emit = defineEmits<{
  /** 这一层的整份条目列表 */
  change: [value: ItemObject[]]
}>()

/** 字典元素本身（坏了就是 undefined：调用方不会传坏 code） */
const element = computed<StateElement | undefined>(() => props.state.find((item) => item.code === props.code))

/** 键元素 `<D>.0`（缺键元素是卡问题，由保存校验报；这里拿不到就不渲染键那一格） */
const keyElement = computed<StateElement | undefined>(() => {
  const own = element.value
  return own === undefined ? undefined : dictionaryKeyOf(props.state, own)
})

/** 模板字段（键元素之后的 `<D>.1 …`） */
const fields = computed<StateElement[]>(() =>
  childrenOf(props.state, props.code).filter((field) => field.code !== `${props.code}.0`),
)

/** 条目列表：值不是数组（坏卡 / 还没给值）⇒ 空列表 */
const entries = computed<ItemObject[]>(() =>
  Array.isArray(props.value) ? (props.value as ItemObject[]) : [],
)

/** 键值规则的当场报错（空 / 重复 / 超长 / 控制字符 / 类型 / 白名单；报文来自 core） */
const keyIssues = computed<string[]>(() => {
  const own = element.value
  if (own === undefined) return []
  return dictionaryValueIssues(props.state, own, entries.value).filter((message) => /\u952e|id/.test(message))
})

/** 删条目被引用挡住时的那条红字（点名依赖这一条的引用；编辑 / 加条目 / 换选中后清掉） */
const removeError = ref<string | null>(null)

/** 往外抛整份条目列表（任何一次真实改动都说明作者在继续编辑 ⇒ 上一条删除拒绝理由作废） */
function commit(next: ItemObject[]): void {
  removeError.value = null
  emit('change', next)
}

/** 改一条 entry 的一格 */
function setEntry(index: number, fieldCode: string, value: ItemValue): void {
  commit(entries.value.map((entry, at) => (at === index ? { ...entry, [fieldCode]: value } : entry)))
}

/** 追加一条：键值取默认值（作者必须当场改成非空且唯一），模板字段各取默认值 */
function addEntry(): void {
  const own = element.value
  if (own === undefined) return
  commit([...entries.value, dictionaryEntryOf(props.state, own, entries.value)])
}

/**
 * 删一条：有引用依赖这一条 ⇒ **整笔拒绝**（条目一个不少），并把引用它的 code 写成一条看得见的话；
 * 没有引用依赖 ⇒ 直接删（`refsOf` 没给也一样）。
 * 拒绝理由在编辑 / 加条目 / 外部改值（撤销、存档切换）时清掉，不粘在界面上。
 */
function removeEntry(index: number): void {
  const target = entries.value[index]
  const id = isRecord(target) && typeof target.id === 'string' ? target.id : undefined
  const uses = id === undefined ? [] : (props.refsOf?.(props.code) ?? [])
  const blocked = referencesTo(uses, id ?? '')
  if (blocked.length > 0) {
    removeError.value = t('editor.dictionaryRemoveBlocked', {
      refs: blocked.map((use) => use.element.code).join(' / '),
    })
    return
  }
  commit(entries.value.filter((_, at) => at !== index))
}

/** 外部换过这份值（撤销 / 保存后重读 / 切根）⇒ 旧的删除拒绝理由不再成立 */
watch(
  () => props.value,
  () => {
    removeError.value = null
  },
)

/** 源容器的条目列表（ref 字段的候选）：卡模式默认读卡里的初始值，当前值模式由上层给 */
function itemsOfSource(code: string | undefined): unknown {
  if (code === undefined) return undefined
  if (props.sourceItems !== undefined) return props.sourceItems(code)
  return initialItemsOf(props.state, code)
}

/** 整数控件的 `min~max` 小字：与校验共用 `integerRangeOf` 的生效上下限 */
function rangeOf(field: StateElement): string {
  const { min, max } = integerRangeOf(field)
  return `${min}~${max}`
}

/** 模板字段有没有孩子（有孩子 ⇒ 它是结构体：自己的值住 `<code>.0`，孩子各自一行） */
function hasChildren(field: StateElement): boolean {
  return childrenOf(props.state, field.code).length > 0
}

/**
 * 这一字段的**关系子行**要不要渲染：有孩子的标量 / 引用 / 数组字段照常展开子行；
 * **字典字段除外**：它的值是一份条目列表，由 `DictionaryValue` 整块渲染（下面那条 `v-else-if`）。
 */
function showsChildRows(field: StateElement): boolean {
  return hasChildren(field) && field.type !== 'dictionary'
}

/** 字段自己的值：有孩子时是 `{<code>.0>: …, 孩子: …}` 里的那一格，没孩子就是裸值 */
function ownValue(raw: ItemValue | undefined, field: StateElement): ItemValue {
  // 引用的指针那一格用数据层同一个函数取（有孩子时在 `<code>.0`，否则就是值本身）
  if (field.type === 'ref') return refPointerOf(props.state, field, raw) as ItemValue
  if (!hasChildren(field)) return (raw ?? '') as ItemValue
  return (isRecord(raw) ? (raw[`${field.code}.0`] ?? '') : '') as ItemValue
}

/** 把字段自己的值写回去：有孩子时保留孩子那一层，只换 `<code>.0` */
function setOwnValue(index: number, field: StateElement, value: ItemValue): void {
  if (!hasChildren(field)) {
    setEntry(index, field.code, value)
    return
  }
  const current = entries.value[index]?.[field.code]
  const holder = isRecord(current) ? current : {}
  setEntry(index, field.code, { ...holder, [`${field.code}.0`]: value } as ItemObject)
}

/** 文本 / 下拉 / 整数的值控件：空输入不写草稿（整数必须是真的整数） */
function onText(index: number, field: StateElement, event: Event): void {
  setOwnValue(index, field, (event.target as HTMLInputElement | HTMLSelectElement).value)
}

function onInteger(index: number, field: StateElement, event: Event): void {
  const input = event.target as HTMLInputElement
  if (input.value.trim() === '') {
    input.value = String(ownValue(entries.value[index]?.[field.code], field) ?? '')
    return
  }
  const value = Number(input.value)
  if (Number.isInteger(value)) setOwnValue(index, field, value)
}
</script>

<template>
  <div
    class="dictionary"
    :data-dictionary="!current ? code : undefined"
    :data-current-dictionary="current ? code : undefined"
  >
    <div
      v-for="(entry, index) in entries"
      :key="index"
      class="entry-row"
      :data-dictionary-entry="top ? '' : undefined"
      :data-dictionary-index="top ? index + 1 : undefined"
    >
      <!-- 键值那一格：类型由键元素决定（text / integer / enum）；界面只显示键元素的中文名 -->
      <div v-if="keyElement" class="field">
        <span class="field-name ellipsis" data-dictionary-key-name>{{ keyElement.name }}</span>
        <select
          v-if="keyElement.type === 'enum'"
          :data-dictionary-key="keyElement.code"
          :value="entry[keyElement.code]"
          :disabled="disabled"
          @change="onText(index, keyElement, $event)"
        >
          <option v-for="option in keyElement.values ?? []" :key="option" :value="option">
            {{ option }}
          </option>
        </select>
        <template v-else-if="keyElement.type === 'integer'">
          <input
            type="number"
            class="num"
            :data-dictionary-key="keyElement.code"
            :value="entry[keyElement.code]"
            :disabled="disabled"
            @input="onInteger(index, keyElement, $event)"
          />
          <span class="field-range" data-dictionary-key-range>{{ rangeOf(keyElement) }}</span>
        </template>
        <input
          v-else
          :data-dictionary-key="keyElement.code"
          :value="entry[keyElement.code]"
          :disabled="disabled"
          @input="onText(index, keyElement, $event)"
        />
        <!-- 删这一条的按钮与键值同一行（卡片直接从第一行开始，没有空白首行） -->
        <button
          v-if="!disabled"
          type="button"
          class="icon entry-action"
          data-dictionary-remove
          :title="t('editor.dictionaryRemove')"
          :aria-label="t('editor.dictionaryRemove')"
          @click="removeEntry(index)"
        >
          {{ t('common.remove') }}
        </button>
      </div>

      <!-- 模板字段：所有条目共用同一份 schema -->
      <div v-for="field in fields" :key="field.code" class="field-group">
        <div class="field">
          <span class="field-name ellipsis" :data-dictionary-field-name="field.code">{{ field.name }}</span>
          <select
            v-if="field.type === 'enum'"
            :data-dictionary-field="field.code"
            :value="ownValue(entry[field.code], field)"
            :disabled="disabled"
            @change="onText(index, field, $event)"
          >
            <option v-for="option in field.values ?? []" :key="option" :value="option">{{ option }}</option>
          </select>
          <template v-else-if="field.type === 'integer'">
            <input
              type="number"
              class="num"
              :data-dictionary-field="field.code"
              :value="ownValue(entry[field.code], field)"
              :disabled="disabled"
              @input="onInteger(index, field, $event)"
            />
            <span class="field-range" data-dictionary-range>{{ rangeOf(field) }}</span>
          </template>
          <input
            v-else-if="field.type === 'text'"
            :data-dictionary-field="field.code"
            :value="ownValue(entry[field.code], field)"
            :disabled="disabled"
            @input="onText(index, field, $event)"
          />
          <RefValueEditor
            v-else-if="field.type === 'ref'"
            :state="state"
            :element="field"
            :items-of="itemsOfSource"
            :value="ownValue(entry[field.code], field)"
            :disabled="disabled"
            @change="(value) => setOwnValue(index, field, value as ItemValue)"
          />
        </div>
        <ArrayValue
          v-if="showsChildRows(field)"
          class="field-children"
          :state="state"
          :code="field.code"
          :value="entry[field.code]"
          :disabled="disabled"
          :source-items="sourceItems"
          :refs-of="refsOf"
          @change="(value) => setEntry(index, field.code, value)"
        />
        <!-- 字典字段：值是一份**条目列表**，由本组件递归（不按结构体展开） -->
        <DictionaryValue
          v-else-if="field.type === 'dictionary'"
          class="field-children"
          :state="state"
          :code="field.code"
          :value="entry[field.code]"
          :disabled="disabled"
          :source-items="sourceItems"
          :refs-of="refsOf"
          @change="(value) => setEntry(index, field.code, value as ItemValue)"
        />
      </div>
      <!-- 缺键元素的坏卡没有键那一行：删除按钮单独给一行，不至于连删都删不掉 -->
      <div v-if="keyElement === undefined && !disabled" class="field">
        <button
          type="button"
          class="icon entry-action"
          data-dictionary-remove
          :title="t('editor.dictionaryRemove')"
          :aria-label="t('editor.dictionaryRemove')"
          @click="removeEntry(index)"
        >
          {{ t('common.remove') }}
        </button>
      </div>
    </div>

    <span v-if="entries.length === 0" class="empty" data-dictionary-empty>{{
      t('editor.dictionaryEmpty')
    }}</span>
    <!-- 键值规则当场报（空 / 重复 / 超长 / 控制字符 / 类型 / 白名单）：保存前就把话说清楚 -->
    <span v-for="(message, at) in keyIssues" :key="at" class="key-error" data-dictionary-error>{{
      message
    }}</span>
    <!-- 删被引用条目被拒的理由：点名引用这一条的 code（条目一个都不少） -->
    <span v-if="removeError !== null" class="delete-error" data-dictionary-delete-error data-delete-error>{{
      removeError
    }}</span>
    <button v-if="!disabled" type="button" class="add" data-dictionary-add @click="addEntry">
      {{ t('editor.dictionaryAdd') }}
    </button>
  </div>
</template>

<style scoped>
.dictionary {
  display: flex;
  flex-direction: column;
  gap: 6px;
  min-width: 0;
  padding-left: 8px;
  border-left: 1px solid var(--line);
}

.entry-row {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
  padding: 4px 6px;
  border: 1px solid var(--line);
  border-radius: 6px;
}

.entry-action {
  flex: 0 0 auto;
  margin-left: 2px;
}

.field-group {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
}

.field-children {
  margin-left: 12px;
}

.field {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}

.field-name {
  flex: 0 1 auto;
  max-width: 34%;
  font-size: var(--fs2);
}

.field > input:not(.num),
.field > select {
  flex: 1 1 auto;
  min-width: 0;
}

.num {
  flex: 0 0 auto;
  width: 72px;
}

.field-range {
  display: inline-flex;
  align-items: center;
  flex: 0 0 auto;
  height: var(--control-h);
  font-size: var(--fs3);
  color: var(--ink-soft);
}

.empty {
  font-size: var(--fs3);
  color: var(--ink-soft);
}

.key-error {
  font-size: var(--fs3);
  color: var(--danger);
}

.delete-error {
  font-size: var(--fs3);
  color: var(--danger);
}

.add {
  align-self: flex-start;
}
</style>
