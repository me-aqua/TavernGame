<script setup lang="ts">
/**
 * 引用的值编辑器（引用契约 §6）：初始值 / 存档当前值 / 数组 item 里那一格共用同一套。
 *
 *   · **一个 ref 恰好一个目标**：有值 ⇒ 一行投影文字；还没选 ⇒ 「选择引用」按钮；
 *   · **没有「清空」**：删除引用只能连外层数组那条 item 一起删（或整表换成别的目标）；
 *   · 行里显示投影字段，永远不显示裸 id；候选来自源容器，已选中的不再出现在选择器里；
 *   · 带子元素的 ref：自身值住 `<code>.0`，值编辑器编辑的就是那一格（孩子由别的行管）。
 *
 * **嵌套源**（`refSource` 是容器里的容器，层数 = `sourceLayersOf` 的长度 ≥ 2）：值不是裸 id 而是
 * `{ scope, id }`。这一侧先画**逐层选实例**（`[data-ref-scope="<层序>"]`，由外到内，每层的候选是
 * 上一层选中实例里的 item / entry，文字用那一层的名字），目标选择器只列**选中的那份实例**里的 item。
 * 换任意一层 ⇒ 更深层与目标**一律作废**（它们属于旧实例）：scope 只留真的走通的那一截、目标回到
 * 「没选」，不许留一个指不到的旧 id 装作还选着。
 */
import { computed, ref } from 'vue'
import RefPicker from './RefPicker.vue'
import {
  candidatesOf,
  instanceLabelOf,
  instanceWalkOf,
  itemOf,
  rowTextOf,
  sourceLayersOf,
} from './ref-support'
import { isItemId, isRecord, refIdOf, refPointerOf } from '../core/statetree'
import type { StateElement, TreeValue } from '../core/types'
import { t } from '../i18n'

const props = defineProps<{
  state: StateElement[]
  /** 引用元素：`refSource` / `refFields` / `refFilter` */
  element: StateElement
  /** 按容器 code 取它那一层的值（嵌套源逐层取数与顶层源的候选都从这里来） */
  itemsOf: (code: string) => unknown
  value: unknown
  /** 只读（存档模式里的数组：没有改引用的按钮） */
  disabled?: boolean
}>()
const emit = defineEmits<{ change: [value: TreeValue] }>()

/** 自身值那一格（有孩子时在 `<code>.0`） */
const pointer = computed(() => refPointerOf(props.state, props.element, props.value))

/** 源的实例层：`[refSource]` 是顶层源，更长就是嵌套源 */
const layers = computed(() => sourceLayersOf(props.state, props.element))

/** 要选的外层实例格数（顶层源 0 格） */
const depth = computed(() => Math.max(0, layers.value.length - 1))

/** 最外层容器的 item 列表 */
const rootItems = computed(() => {
  const outer = layers.value[0]
  return outer === undefined ? undefined : props.itemsOf(outer)
})

/** 值里写着的 scope（只看形状：不是 `{ scope, id }` 的旧形状 / 坏值都当没选） */
const rawScope = computed<string[]>(() => {
  const value = pointer.value
  if (!isRecord(value) || !Array.isArray(value.scope)) return []
  return value.scope.filter((id) => typeof id === 'string')
})

/** 按值里的 scope 逐层走：走通的那一截 + 它那一层的 item 列表 */
const walk = computed(() => instanceWalkOf(layers.value, rootItems.value, rawScope.value))

/** 目标的候选：scope 走满了才有得选（嵌套源要先选完外层实例） */
const targetItems = computed(() => (walk.value.scope.length === depth.value ? walk.value.items : undefined))

/** 当前目标的 id：嵌套源只认走通了的 scope —— 形状不对 / 路径断了 ⇒ 没有目标 */
const currentId = computed(() => {
  if (walk.value.scope.length !== depth.value) return undefined
  return refIdOf(pointer.value)
})

/** 当前目标那一行：投影文字按源 item 现算，源 item 不见了就明确说它不在了 */
const row = computed(() => {
  const id = currentId.value
  if (id === undefined) return undefined
  const item = itemOf(targetItems.value, id)
  return {
    id,
    text: item === undefined ? t('editor.refDangling') : rowTextOf(props.state, props.element, item),
  }
})

/** 一层实例的下拉候选：只列有隐藏 id 的 item，文字是那一层的业务身份（键值 / 第一个标量字段） */
function choicesOf(layer: string, items: unknown): { id: string; text: string }[] {
  if (!Array.isArray(items)) return []
  return items.flatMap((item) =>
    isRecord(item) && isItemId(item.id)
      ? [{ id: item.id, text: instanceLabelOf(props.state, layer, item) }]
      : [],
  )
}

/** 逐层选实例的每一格：层名 + 现在选中的 id + 这一层的候选（按上层选中的实例现算） */
const scopeRows = computed(() =>
  layers.value.slice(0, depth.value).map((layer, at) => ({
    at,
    name: props.state.find((item) => item.code === layer)?.name ?? '',
    value: walk.value.scope[at] ?? '',
    items: choicesOf(
      layer,
      instanceWalkOf(layers.value, rootItems.value, walk.value.scope.slice(0, at)).items,
    ),
  })),
)

/** 选择器开着没有 */
const picking = ref(false)

/** 选一条目标：顶层源落裸 id；嵌套源落 `{ scope, id }`（scope 就是现在走通的那一截） */
function pick(id: string): void {
  picking.value = false
  emit('change', depth.value === 0 ? id : { scope: walk.value.scope, id })
}

/** 换第 `at` 层实例：更深层与目标属于旧实例 ⇒ 一律作废（不猜、也不留旧 id） */
function chooseScope(at: number, event: Event): void {
  const picked = [...walk.value.scope.slice(0, at), (event.target as HTMLSelectElement).value]
  emit('change', { scope: instanceWalkOf(layers.value, rootItems.value, picked).scope, id: '' })
}

/** 已选中的 id 不再出现在候选里（要换目标就选另一条） */
const taken = computed(() => (currentId.value === undefined ? [] : [currentId.value]))

/** 候选为空时给一句人话（源容器空 / 筛选后没有候选） */
const noCandidate = computed(() => candidatesOf(props.element, targetItems.value, taken.value).length === 0)
</script>

<template>
  <div class="ref-value">
    <!-- 嵌套源：由外到内逐层选实例（顶层源没有这一块） -->
    <div v-if="scopeRows.length > 0" class="ref-scope stack" data-ref-scope-block>
      <label v-for="level in scopeRows" :key="level.at" class="field-row">
        <span class="field-label ellipsis">{{ level.name }}</span>
        <select
          :data-ref-scope="level.at"
          :value="level.value"
          :disabled="disabled"
          @change="chooseScope(level.at, $event)"
        >
          <option value="">{{ t('editor.refScopeEmpty') }}</option>
          <option v-for="choice in level.items" :key="choice.id" :value="choice.id">
            {{ choice.text }}
          </option>
        </select>
      </label>
    </div>

    <div v-if="row" class="ref-row" data-ref-row="1">
      <span class="ref-text ellipsis">{{ row.text }}</span>
    </div>

    <button
      v-if="!disabled && walk.scope.length === depth"
      type="button"
      class="ref-choose"
      data-ref-choose
      @click="picking = true"
    >
      {{ row === undefined ? t('editor.refChoose') : t('editor.refChange') }}
    </button>

    <span v-if="!disabled && walk.scope.length === depth && noCandidate" class="ref-hint" data-ref-empty>
      {{ t('editor.refNoCandidate') }}
    </span>

    <RefPicker
      v-if="picking"
      :state="state"
      :element="element"
      :items="targetItems"
      :taken="taken"
      @pick="pick"
      @close="picking = false"
    />
  </div>
</template>

<style scoped>
.ref-value {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
  flex: 1 1 auto;
}

/* 一层实例：容器名 + 下拉（与中栏别的字段行同一把尺） */
.ref-scope {
  gap: 4px;
}

.ref-scope > .field-row > select {
  flex: 1 1 auto;
  min-width: 0;
}

/* 一行已选引用：投影文字，与数组 item 的行同一把尺 */
.ref-row {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  padding: 3px 6px;
  border: 1px solid var(--line);
  border-radius: 6px;
}

.ref-text {
  flex: 1 1 auto;
  font-size: var(--fs2);
}

.ref-choose {
  flex: 0 0 auto;
  align-self: flex-start;
}

.ref-hint {
  font-size: var(--fs3);
  color: var(--ink-soft);
}
</style>
