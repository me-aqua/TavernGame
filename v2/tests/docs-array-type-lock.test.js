/**
 * 文档锁（阶段 5 转换批）：**非时间元素的类型下拉是六档**（文本 / 整数 / 下拉 / 数组 / 字典 / 引用），
 * 字典键元素只列三档；`object` 已从类型集删除，不是可选档。
 *
 * 旧口径（「四档」、`object` 那一档、数组字段分档）在本批被推翻：`object` 删除后合法类型只剩六种，
 * 所有非时间行（普通行 / 数组行 / 字典行 / 容器字段行）都给全六档。`v2/CONTRACT.md` 的 §8.2 与
 * `StateForm.vue` 的类型下拉注释必须同时写出新口径；只留旧句子会把下一个照文档改代码的人带回旧行为。
 *
 * 这一份是**文档判据**，只读文本、不 import 产品代码；口径来源是
 * `.team/test/2026-11-30/CONTRACT-stage5-conv.md` §1 / §5.7。
 *
 * 2026-11-30 独立评审 F6 追加：**锚点只有一行 ⇒ 假绿**。同一份契约里还有两类旧句子
 * （`object` 当活类型、数组 ↔ 字典按 `.1↔.0` 搬），只锁 `[data-state-type]` 那一行时它们照旧通过，
 * 所以这里按**现行句子**逐个钉（缺锚点 / 多命中都判红，不静默跳过）。
 */
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const HERE = dirname(fileURLToPath(import.meta.url))
const CONTRACT = join(HERE, '..', 'CONTRACT.md')
const STATE_FORM = join(HERE, '..', 'src', 'components', 'StateForm.vue')
const STATE_CONVERT = join(HERE, '..', 'src', 'core', 'state-convert.ts')

function read(path) {
  return readFileSync(path, 'utf8')
}

/** 找到含某个锚点的唯一一行；找不到就让这条判据红（不静默跳过） */
function lineWith(text, anchor) {
  const line = text.split('\n').find((candidate) => candidate.includes(anchor))
  expect(line, `文档里找不到锚点：${anchor}`).toBeTruthy()
  return line
}

/** 含某个锚点的**全部**行；命中数不是 1 就红（锚点必须唯一指向一条现行句子） */
function onlyLineWith(text, anchor) {
  const lines = text.split('\n').filter((candidate) => candidate.includes(anchor))
  expect(lines.length, `锚点必须唯一命中一行：${anchor}（实际命中 ${lines.length} 行）`).toBe(1)
  return lines[0]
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

describe('文档口径 · `object` 已退场：七条现行句子里不许再把它当活类型', () => {
  /** 契约里仍在讲「现在怎么做」的那七条句子（各自一个唯一锚点） */
  const CURRENT_SENTENCES = [
    ['`reads` 是混合数组', '§2.1 · reads 的元素覆盖'],
    ['**`.0` 引用**：只有', '§2.1 · `.0` 引用'],
    ['validateSave(save, card)` 要求 `tree`', '§2.2 · 存档 tree 覆盖'],
    ['`writable` 引用必须是元素 code', '§6.1 · reads / writable 引用'],
    ['**状态树那半的规矩**', '§6.1 · cardIssues 那一族'],
    ['**权限三态 `N` / `C` / `E`', '§8.2 · 权限三态'],
    ['改初始值 / 换类型都走', '§8.2 · 改初始值 / 换类型'],
  ]

  it('每一条现行句子都还在，而且都不出现 `object`', () => {
    const text = read(CONTRACT)
    for (const [anchor, note] of CURRENT_SENTENCES) {
      const line = onlyLineWith(text, anchor)
      expect(line, `${note}：` + '`object` 已从类型集删除，现行句子里不许再当活类型写').not.toContain(
        'object',
      )
    }
  })

  it('CONTRACT 里不再出现「数组 ↔ 字典按 `.1↔.0` 搬」这条旧映射', () => {
    expect(
      read(CONTRACT),
      '数组 → 字典现在是「原字段一个字不动 + 另插新文本键 `.0`」，旧映射不许留在任何一行',
    ).not.toContain('.1↔.0')
  })

  it('§8.2 的转换句子仍写全两个方向，并且不夹带旧映射 / `object`', () => {
    const line = onlyLineWith(read(CONTRACT), '改初始值 / 换类型都走')
    expect(line, '数组 → 字典 这个方向要写').toContain('数组')
    expect(line, '字典 → 数组 这个方向要写').toContain('字典')
    expect(line, '模板字段要写').toContain('模板')
    expect(line, '旧映射 `.1↔.0` 不能说成现行口径').not.toContain('.1↔.0')
    expect(line, '`object` 不许当活类型').not.toContain('object')
  })

  it('state-convert.ts 的文件头不再写数组 → 字典的旧映射', () => {
    const text = read(STATE_CONVERT)
    expect(text, '文件头要点到数组这一族').toContain('数组')
    expect(text, '文件头要点到字典这一族').toContain('字典')
    expect(text, '旧映射「.1 → 键 .0」不许留在文件头').not.toContain('.1 → 键 .0')
    expect(text, '旧映射「.k (k≥2) → 模板 .(k-1)」不许留在文件头').not.toContain('.k (k≥2) → 模板')
  })
})
