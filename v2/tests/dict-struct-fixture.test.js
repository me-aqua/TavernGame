/**
 * `dict-struct-fixtures.js` 的自检：**这张卡在数据层是合法的**。
 *
 * 为什么单开一条：编辑器那两条 e2e 判据（`dictionary-struct-field.spec.js` /
 * `dictionary-struct-save.spec.js`）量的是**渲染**，夹具本身必须是合法卡 ——
 * 否则红的时候分不清是产品坏了还是夹具写错了。这一份先证「整张卡 cardIssues 为空」，
 * 再证「条目里 `5.3` 那一格必须是 `{ 5.3.0 自身值 + 三个孩子 }` 的对象」：少了 `5.3.0`
 * 就不是这个形状，跟着坏的那条 e2e 也就不是「渲染没跟上」了。
 *
 * ⚠️ 不 import 产品代码以外的东西，不碰 DOM，不发网络。
 */
import { describe, expect, it } from 'vitest'
import { loadModule } from './support/load.js'
import { DICT, OWN, STRUCT, dictStructCard, entries } from './support/dict-struct-fixtures.js'

const loadStatetree = () => loadModule('core/statetree.ts', () => import('../src/core/statetree.ts'))

describe('字典结构体字段夹具自检', () => {
  it('整张卡过得了 cardIssues：字典 5 的装备模板字段是合法的「自身值 + 孩子」', async () => {
    const { cardIssues } = await loadStatetree()
    expect(cardIssues(dictStructCard())).toEqual([])
  })

  it('条目里的 5.3 是对象：自己那一格 5.3.0 与三个孩子各键一格；少了自己那一格就不是这个形状', async () => {
    const { fieldValueFits } = await loadStatetree()
    const state = dictStructCard().state
    const field = state.find((item) => item.code === STRUCT)
    const value = entries()[0][STRUCT]

    expect(Object.keys(value)).toEqual([OWN, '5.3.1', '5.3.2', '5.3.3'])
    expect(fieldValueFits(state, field, value), '自身值 + 三个孩子 ⇒ 合法').toBe(true)

    const withoutOwn = { ...value }
    delete withoutOwn[OWN]
    expect(fieldValueFits(state, field, withoutOwn), '少 5.3.0 就不是合法形状').toBe(false)
    expect(state.find((item) => item.code === DICT).type, '5 是字典根').toBe('dictionary')
  })
})
