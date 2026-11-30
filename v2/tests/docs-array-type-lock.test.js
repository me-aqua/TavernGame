/**
 * 文档锁（阶段 5 转换批）：**非时间元素的类型下拉是六档**（文本 / 整数 / 下拉 / 数组 / 字典 / 引用），
 * 字典键元素只列三档；`object` 已从类型集删除，不是可选档。
 *
 * 旧口径（「四档」、`object` 那一档、数组字段分档）在本批被推翻：`object` 删除后合法类型只剩六种，
 * 所有非时间行（普通行 / 数组行 / 字典行 / 容器字段行）都给全六档。`v2/CONTRACT.md` 的 §8.2 与
 * `StateForm.vue` 的类型下拉注释必须同时写出新口径；只留旧句子会把下一个照文档改代码的人带回旧行为。
 *
 * 这两条是**文档判据**，只读文本、不 import 产品代码；口径来源是
 * `.team/test/2026-11-30/CONTRACT-stage5-conv.md` §1 / §5.7。
 */
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const HERE = dirname(fileURLToPath(import.meta.url))
const CONTRACT = join(HERE, '..', 'CONTRACT.md')
const STATE_FORM = join(HERE, '..', 'src', 'components', 'StateForm.vue')

function read(path) {
  return readFileSync(path, 'utf8')
}

/** 找到含某个锚点的唯一一行；找不到就让这条判据红（不静默跳过） */
function lineWith(text, anchor) {
  const line = text.split('\n').find((candidate) => candidate.includes(anchor))
  expect(line, `文档里找不到锚点：${anchor}`).toBeTruthy()
  return line
}

describe('文档口径 · 类型下拉六档（阶段 5 转换批）', () => {
  it('CONTRACT §8.2 写「作者选项恰好是六档」，并区分键元素只列三档', () => {
    const line = lineWith(read(CONTRACT), '[data-state-type]')
    expect(line, '必须写出六档').toContain('六档')
    expect(line, '必须列出六个 value').toContain('text|integer|enum|array|dictionary|ref')
    expect(line, '键元素只列三种').toContain('text|integer|enum')
    expect(line, '旧口径「四档」不能原样留着').not.toContain('四档')
    expect(line, '`object` 不是可选档').toContain('没有 `object` 这一档')
  })

  it('StateForm.vue 的类型下拉注释同样写六档，不再写死「只留 array」', () => {
    const line = lineWith(read(STATE_FORM), '每一档由 `typeOptions` 决定')
    expect(line, '必须写出六档').toContain('六档')
    expect(line, '必须提到数组').toContain('数组')
    expect(line, '必须提到容器字段').toContain('容器字段')
    expect(line, '必须提到键元素三档').toContain('文字 / 整数 / 下拉')
    expect(line, '旧口径「四档」不能原样留着').not.toContain('四档')
    expect(line, '旧口径「只留 array」不能原样留着').not.toContain('只留 array')
  })
})
