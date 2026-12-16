/**
 * 本机配图 · 卡 / 存档的数据形状与旧数据兼容（2026-12-16 第 2 关）。
 *
 * 契约：`.team/test/2026-12-16/契约与测试.md` §1–§2。
 *   · 卡：可选的 `imageNode`（不在 chain 里、不写状态）；旧卡没有它必须照样合法；
 *   · 存档：可选的 `images`（`{ id, turn, src }[]`）；旧存档没有它必须照样合法；
 *   · 新字段形状不对 ⇒ 中文 `E_VALIDATION` / `E_CHAIN`（按现有节点校验的分法）；
 *   · 存储层 JSON 往返后字段原样保留；重发抹掉某轮时由 `pruneImagesFromTurn` 清图。
 */
import { describe, expect, it } from 'vitest'
import {
  IMAGE_NODE_ID,
  fakeBackend,
  makeCard,
  makeImageNode,
  makeSave,
  withImageNode,
  withPreInjection,
} from './support/fixtures.js'
import { loadModule } from './support/load.js'

const loadSchema = () => loadModule('core/schema.ts', () => import('../src/core/schema.ts'))
const loadImage = () => loadModule('core/image.ts', () => import('../src/core/image.ts'))
const loadStorage = () => loadModule('core/storage.ts', () => import('../src/core/storage.ts'))

async function cardRejectionOf(card) {
  const { validateCard } = await loadSchema()
  try {
    validateCard(card)
  } catch (error) {
    return error
  }
  throw new Error('validateCard 没抛错 —— imageNode 的形状没有被拦住')
}

async function saveRejectionOf(save, card) {
  const { validateSave } = await loadSchema()
  try {
    validateSave(save, card)
  } catch (error) {
    return error
  }
  throw new Error('validateSave 没抛错 —— images 的形状没有被拦住')
}

function imageCard(over = {}) {
  return withImageNode(makeCard(), { reads: ['1'], historyTurns: 2, retryCount: 1, ...over })
}

function imageSave(card, over = {}) {
  return makeSave(card, {
    turn: 1,
    events: [
      { type: 'action', text: 'ACT_ONE', at: '2026-01-01T00:00:01.000Z' },
      { type: 'narration', text: 'NAR_ONE', at: '2026-01-01T00:00:02.000Z' },
    ],
    images: [
      { id: 'img-1', turn: 1, src: 'data:image/png;base64,AAAA' },
      { id: 'img-2', turn: 1, src: 'data:image/png;base64,BBBB' },
    ],
    ...over,
  })
}

describe('生图节点：旧卡兼容与正向控制', () => {
  it('没有 imageNode 的旧卡照样合法（不迁移、不强迫补节点）', async () => {
    const { validateCard } = await loadSchema()
    const card = makeCard()
    expect('imageNode' in card).toBe(false)
    expect(() => validateCard(card)).not.toThrow()
  })

  it('带合法 imageNode 的卡合法；它不在 chain 里', async () => {
    const { validateCard } = await loadSchema()
    const card = imageCard()
    expect(card.chain.some((node) => node.id === IMAGE_NODE_ID)).toBe(false)
    expect(() => validateCard(card)).not.toThrow()
  })

  it('reads 可以读公共提示词块（与状态引用混在同一数组里）', async () => {
    const { validateCard } = await loadSchema()
    const card = imageCard({ reads: ['1', 'pr1', 'pr2'] })
    expect(() => validateCard(card)).not.toThrow()
  })
})

describe('生图节点：形状不对要拦', () => {
  it('imageNode 不是对象（null / 数组）⇒ E_VALIDATION', async () => {
    for (const bad of [null, []]) {
      const error = await cardRejectionOf({ ...makeCard(), imageNode: bad })
      expect(error.code).toBe('E_VALIDATION')
    }
  })

  it('缺 reads 或 reads 里有不存在的状态路径 ⇒ E_VALIDATION', async () => {
    const { reads, ...missingReads } = makeImageNode()
    expect(reads).toBeDefined()
    expect((await cardRejectionOf({ ...makeCard(), imageNode: missingReads })).code).toBe('E_VALIDATION')
    expect((await cardRejectionOf(imageCard({ reads: ['9'] }))).code).toBe('E_VALIDATION')
  })

  it('reads 里有不存在的公共提示词 id ⇒ E_VALIDATION', async () => {
    expect((await cardRejectionOf(imageCard({ reads: ['pr9'] }))).code).toBe('E_VALIDATION')
  })

  it('prompt 不是字符串 ⇒ E_VALIDATION', async () => {
    expect((await cardRejectionOf(imageCard({ prompt: 1 }))).code).toBe('E_VALIDATION')
  })

  it('historyTurns 为负 / 小数 ⇒ E_CHAIN（与链节点同一把尺）', async () => {
    expect((await cardRejectionOf(imageCard({ historyTurns: -1 }))).code).toBe('E_CHAIN')
    expect((await cardRejectionOf(imageCard({ historyTurns: 1.5 }))).code).toBe('E_CHAIN')
  })

  it('retryCount 越界 / 小数 ⇒ E_CHAIN（0..10，缺省 0）', async () => {
    expect((await cardRejectionOf(imageCard({ retryCount: 11 }))).code).toBe('E_CHAIN')
    expect((await cardRejectionOf(imageCard({ retryCount: 1.5 }))).code).toBe('E_CHAIN')
    const { validateCard } = await loadSchema()
    const omitted = imageCard()
    delete omitted.imageNode.retryCount
    expect(() => validateCard(omitted)).not.toThrow()
  })
})

describe('存档图片：旧存档兼容与形状', () => {
  it('没有 images 的旧存档照样合法（不迁移）', async () => {
    const { validateSave } = await loadSchema()
    const card = imageCard()
    const save = makeSave(card)
    expect('images' in save).toBe(false)
    expect(() => validateSave(save, card)).not.toThrow()
  })

  it('合法 images（同一故事多张、追加顺序保留）通过校验', async () => {
    const { validateSave } = await loadSchema()
    const card = imageCard()
    const save = imageSave(card)
    expect(() => validateSave(save, card)).not.toThrow()
  })

  it('images 不是数组 ⇒ E_VALIDATION', async () => {
    const card = imageCard()
    const error = await saveRejectionOf(imageSave(card, { images: 'not-an-array' }), card)
    expect(error.code).toBe('E_VALIDATION')
  })

  it('图片项缺 id / turn 不是正整数 / 缺 src ⇒ E_VALIDATION', async () => {
    const card = imageCard()
    const base = { id: 'img-1', turn: 1, src: 'data:image/png;base64,AAAA' }
    for (const bad of [
      { turn: 1, src: base.src },
      { ...base, turn: 0 },
      { ...base, turn: '1' },
      { id: base.id, turn: 1 },
    ]) {
      const error = await saveRejectionOf(imageSave(card, { images: [bad] }), card)
      expect(error.code).toBe('E_VALIDATION')
      expect(error.message).toMatch(/[\u4e00-\u9fff]/)
    }
  })
})

describe('数据形状：存储层往返与常量', () => {
  it('卡上的 imageNode 与存档上的 images 经存储层写读后原样保留', async () => {
    const { createStorage } = await loadStorage()
    const backend = fakeBackend()
    const card = withPreInjection(imageCard({ prompt: 'IMAGE_STYLE_AND_COUNT', reads: ['1'] }))
    const save = imageSave(card)
    const first = createStorage(backend)
    first.saveCards([card])
    first.saveSaves([save])

    const second = createStorage(backend)
    const loadedCard = second.loadCardById(card.id)
    const loadedSave = second.loadSaveById(save.id)
    expect(loadedCard.imageNode).toEqual(card.imageNode)
    expect(loadedSave.images).toEqual(save.images)
  })

  it('IMAGE_NODE_ID = image；IMAGE_SIZE = 576×1024（9:16 竖构图）', async () => {
    const { IMAGE_NODE_ID: id, IMAGE_SIZE } = await loadImage()
    expect(id).toBe('image')
    expect(IMAGE_NODE_ID).toBe('image')
    expect(IMAGE_SIZE).toEqual({ width: 576, height: 1024 })
    expect(IMAGE_SIZE.width * 16).toBe(IMAGE_SIZE.height * 9)
  })

  it('pruneImagesFromTurn：只留 turn < fromTurn 的图，入参不改', async () => {
    const { pruneImagesFromTurn } = await loadImage()
    const images = [
      { id: 'i1', turn: 1, src: 's1' },
      { id: 'i2', turn: 2, src: 's2' },
      { id: 'i3', turn: 2, src: 's3' },
      { id: 'i4', turn: 3, src: 's4' },
    ]
    const before = JSON.stringify(images)
    expect(pruneImagesFromTurn(images, 2)).toEqual([{ id: 'i1', turn: 1, src: 's1' }])
    expect(pruneImagesFromTurn(images, 5)).toEqual(images)
    expect(JSON.stringify(images)).toBe(before)
  })
})
