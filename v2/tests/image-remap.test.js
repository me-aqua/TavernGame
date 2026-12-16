/**
 * 状态 code 变化时生图节点的 reads 跟着链节点的 reads 一起重挂（评审追记 2026-12-16）。
 */
import { describe, expect, it } from 'vitest'
import { makeCard, withImageNode } from './support/fixtures.js'
import { loadModule } from './support/load.js'

const loadState = () => loadModule('core/statetree.ts', () => import('../src/core/statetree.ts'))
const loadReorder = () => loadModule('core/reorder.ts', () => import('../src/core/reorder.ts'))
const loadImage = () => loadModule('core/image.ts', () => import('../src/core/image.ts'))

describe('生图节点 reads 重挂', () => {
  it('根元素换序：imageNode.reads 跟着 code 映射走', async () => {
    const { reorderState } = await loadReorder()
    const card = withImageNode(makeCard(), { reads: ['1', '2'] })
    const next = reorderState(card, '2', '1', 'before')
    expect(next.imageNode.reads.sort()).toEqual(['1', '2'])
    expect(next.chain.find((node) => node.id === 'output').reads).toContain('1')
    // 映射结果：原来读 2 的现在读新 1、原来读 1 的现在读新 2
    expect(next.imageNode.reads).not.toContain('9')
    const moved = reorderState(withImageNode(makeCard(), { reads: ['2'] }), '2', '1', 'before')
    expect(moved.imageNode.reads).toEqual(['1'])
  })

  it('删除状态元素：被删的 reads 摘掉，剩下的跟着新 code 改', async () => {
    const { removeNode } = await loadState()
    const card = withImageNode(makeCard(), { reads: ['1', '2'] })
    const next = removeNode(card, '1')
    expect(next.imageNode.reads).toEqual(['1'])
    expect(next.state.some((element) => element.code === '2')).toBe(false)
  })

  it('换类型：被改写的旧 code 与新 code 都保留（与链 reads 同一把尺）', async () => {
    const { remapImageNodeReads } = await loadImage()
    const image = { reads: ['2'], historyTurns: 0, prompt: 'P' }
    const next = remapImageNodeReads(image, new Map([['2', '2.1']]), [
      { code: '2', name: 'x', note: '', type: 'text' },
    ])
    expect(next.reads).toEqual(['2.1', '2'])
    expect(remapImageNodeReads(undefined, new Map(), [])).toBeUndefined()
  })
})
