<script setup lang="ts">
/**
 * 编辑器中栏：标题一行 + 当前选中对象的那张表（工作流节点 / 状态元素 / 公共提示词 / 显示面板），
 * 什么都没选就留空。四张表各自的字段与钩子住在它们自己的组件里，这里只做分派。
 *
 * 面板预览的值树由这一层决定：卡编辑器用卡的初始值树，存档编辑器用这一局的 `currentTree`。
 */
import { computed } from 'vue'
import ImageNodeForm from './ImageNodeForm.vue'
import NodeForm from './NodeForm.vue'
import PanelForm from './PanelForm.vue'
import PromptForm from './PromptForm.vue'
import StateForm from './StateForm.vue'
import { IMAGE_NODE_ID } from '../core/image'
import { initialTreeOf } from '../core/statetree'
import type {
  Card,
  CardImageNode,
  ChainNode,
  DisplayPanel,
  Preset,
  PromptBlock,
  StateElement,
  StateType,
  TimeMode,
  Tree,
  TreeValue,
} from '../core/types'
import { t } from '../i18n'

const props = defineProps<{
  card: Card
  node: ChainNode | null
  /** 选中的是独立生图节点时给配置；其余时候 `null` */
  image: CardImageNode | null
  element: StateElement | null
  prompt: PromptBlock | null
  panel: DisplayPanel | null
  presets: Preset[]
  presetId: string
  /** 生图节点当前解析到的预设 id（本机映射，不进卡） */
  imagePresetId: string
  /** 存档编辑器：初始值不可改、时间模式锁死；面板预览读 `currentTree` */
  structureLocked: boolean
  /** 存档模式这一局的当前树（面板预览与状态元素的当前值块都用它） */
  currentTree?: Tree
  /** 所选面板**生效的**块行顺序（卡编辑器 = 卡上的 `blockOrder`；存档编辑器 = 这一局存档的 `panelOrder`） */
  panelBlockOrder?: string[]
}>()

const emit = defineEmits<{
  'patch-node': [id: string, patch: Partial<ChainNode>]
  'patch-image': [patch: Partial<CardImageNode>]
  preset: [id: string, presetId: string]
  'patch-element': [code: string, element: StateElement]
  retype: [code: string, type: StateType, select: HTMLSelectElement]
  initial: [path: string, value: TreeValue]
  current: [path: string, value: TreeValue]
  'time-mode': [mode: TimeMode, select: HTMLSelectElement]
  'patch-prompt': [id: string, patch: Partial<PromptBlock>]
  'patch-panel': [patch: Partial<DisplayPanel>]
  /** 预览里拖完块行：整份新顺序（写卡还是写存档由页面决定） */
  'panel-order': [order: string[]]
}>()

/** 中栏标题：编辑·<当前选中对象的名字>；什么都没选就是「编辑」 */
const middleTitle = computed(() => {
  if (props.node) return t('editor.editTitle', { name: props.node.name })
  if (props.image) return t('editor.editTitle', { name: t('editor.imageNodeTitle') })
  if (props.element) return t('editor.editTitle', { name: props.element.name })
  if (props.prompt) return t('editor.editTitle', { name: props.prompt.title })
  if (props.panel) {
    // 面板名字可以空：空串显示「面板」，与面板列表 / 预览框同一条回退
    const name = props.panel.name === '' ? t('editor.panelTitle') : props.panel.name
    return t('editor.editTitle', { name })
  }
  return t('editor.editTitleEmpty')
})

/** 面板预览的值树：卡编辑器 = 卡初始值树；存档编辑器 = 这一局的当前树 */
const previewTree = computed<Tree>(() =>
  props.structureLocked ? (props.currentTree ?? {}) : initialTreeOf(props.card),
)
</script>

<template>
  <section class="col middle" data-col="middle">
    <div class="panel-head">
      <div class="col-title" data-panel-title>
        <span class="ellipsis">{{ middleTitle }}</span>
      </div>
    </div>
    <div class="middle-body">
      <NodeForm
        v-if="node"
        :node="node"
        :presets="presets"
        :preset-id="presetId"
        @patch="(patch) => emit('patch-node', node!.id, patch)"
        @preset="(presetId) => emit('preset', node!.id, presetId)"
      />
      <ImageNodeForm
        v-else-if="image"
        :image="image"
        :presets="presets"
        :preset-id="imagePresetId"
        @patch="(patch) => emit('patch-image', patch)"
        @preset="(presetId) => emit('preset', IMAGE_NODE_ID, presetId)"
      />
      <StateForm
        v-else-if="element"
        :element="element"
        :state="card.state"
        :initial-locked="structureLocked"
        :current-tree="currentTree"
        @edit="(next) => emit('patch-element', element!.code, next)"
        @retype="(type, select) => emit('retype', element!.code, type, select)"
        @initial="(path, value) => emit('initial', path, value)"
        @current="(path, value) => emit('current', path, value)"
        @time-mode="(mode, select) => emit('time-mode', mode, select)"
      />
      <PromptForm
        v-else-if="prompt"
        :prompt="prompt"
        @patch="(patch) => emit('patch-prompt', prompt!.id, patch)"
      />
      <PanelForm
        v-else-if="panel"
        :card="card"
        :panel="panel"
        :tree="previewTree"
        :block-order="panelBlockOrder"
        @patch="(patch) => emit('patch-panel', patch)"
        @block-order="(order) => emit('panel-order', order)"
      />
      <div v-else data-empty-middle></div>
    </div>
  </section>
</template>

<style scoped>
.col {
  flex: 0 0 auto;
  min-width: 0;
  min-height: 0;
  background: var(--panel);
  overflow: hidden;
}

.col.middle {
  flex: 1 1 auto;
  min-width: 0;
  display: flex;
  flex-direction: column;
}

.middle-body {
  flex: 1 1 auto;
  min-height: 0;
  overflow: hidden;
}
</style>
