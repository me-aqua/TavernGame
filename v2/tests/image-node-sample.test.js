/**
 * 晨风镇（内置样例卡）· 独立生图节点（2026-12-16）。
 *
 * 样例卡是产品资产 `v2/src/data/sample-card.json`：玩家第一次打开看到的就是它。
 * 这一份只钉它身上的 `imageNode`：
 *   · 是卡上的可选独立字段，**不在 `chain` 里**、不写状态；
 *   · 字段逐字：reads / historyTurns / retryCount / prompt（来自组长给的待办 patch）；
 *   · 读的都是这张卡真实存在的状态 code。
 */
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { loadModule } from './support/load.js'

const SRC = join(dirname(fileURLToPath(import.meta.url)), '..', 'src')
const loadSchema = () => loadModule('core/schema.ts', () => import('../src/core/schema.ts'))

function sampleCard() {
  return JSON.parse(readFileSync(join(SRC, 'data', 'sample-card.json'), 'utf8'))
}

const EXPECTED_IMAGE_NODE = {
  reads: ['0', '1.1', '4', '5'],
  historyTurns: 1,
  retryCount: 1,
  prompt:
    '按本轮故事与读到的世界状态画一张 9:16 竖幅叙事插画。以当前场景为中心，准确呈现地点、天气、人物、服装与装备；人物和场景只使用故事与状态里出现过的内容。画面不要出现文字、水印或界面元素。',
}

describe('晨风镇样例 · 生图节点', () => {
  it('imageNode 逐字就是那四格（reads / historyTurns / retryCount / prompt）', () => {
    const card = sampleCard()
    expect(card.imageNode).toEqual(EXPECTED_IMAGE_NODE)
  })

  it('独立节点：不在 chain 里、不写状态、不带模型绑定', () => {
    const card = sampleCard()
    expect(card.chain.map((node) => node.id)).toEqual(['time', 'check', 'node-1', 'output'])
    expect(card.chain).toHaveLength(4)
    expect(card.chain.some((node) => node.id === 'image')).toBe(false)
    expect(card.imageNode).not.toHaveProperty('writable')
    expect(card.imageNode).not.toHaveProperty('readsUpstream')
    expect(card.imageNode).not.toHaveProperty('presetId')
  })

  it('reads 的每个状态路径都在样例卡的 state 里', () => {
    const card = sampleCard()
    const codes = new Set(card.state.map((element) => element.code))
    for (const ref of card.imageNode.reads) {
      expect(codes.has(ref), `imageNode.reads 里的 ${ref} 不是这张卡的状态`).toBe(true)
    }
  })

  it('带 imageNode 的样例卡仍过得了 validateCard', async () => {
    const { validateCard } = await loadSchema()
    expect(() => validateCard(sampleCard())).not.toThrow()
  })
})
