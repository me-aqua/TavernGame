/**
 * 阶段 7.5 · 显示面板取等筛选的共用夹具（纯数据；单测与 e2e 共用这份）。
 *
 * 契约：`.team/leader/2026-12-01/面板-总契约.md`（下称「总契约」）§8 与 §9.2。
 *
 * 为什么在阶段 7 的夹具上派生，而不是改 `panels-fixtures.js`：
 *   · 阶段 7 的判据（`panels.test.js` / `panel-render.test.js` / 两个面板 e2e）已经把那张卡的
 *     `3.4` 当**地点引用**钉死了（`3.4` 投影出「萨伦铁匠铺 / 炉火旺」）—— 改它就是把阶段 7 的判据一起推翻；
 *   · 7.5 要的是**另一张形状**：`3.4` 换成场景引用（与样例卡 §9.2 同形），玩家 `2.7` 也是场景引用。
 * 派生方式：`panelCard()` 的 state 逐条覆盖 + 追加，面板表由各用例自己给。
 *
 * 这张卡比阶段 7 那张多出来的四格，各自只为一条判据存在（别顺手删）：
 *   · `2.7` 改成场景引用（refSource `1.1.1.2`）—— 筛选右侧的「状态值」来源；
 *   · `2.8` 改成**另一个引用源**（`1.4`）—— 判「ref 必须同一 refSource」；
 *   · `3.6` 是与 `3.4` **同源但只投影场景名**的引用 —— 判「按目标身份比，不按投影文字比」；
 *   · 根 `5` 是**扁平结构体**（text + 两个标量孩子）—— 判「结构体 = 只有一条记录的容器」。
 *
 * 场景身份：`{ scope: [区域 id, 地点 id], id: 场景 id }`（refSource 是 `1.1.1.2`，两层实例 ⇒ 两格 scope）。
 * 同一个 `id` 在每个地点里各自存在，所以**身份 = scope + id**，不是 id 本身。
 *
 * ⚠️ 这里只有纯数据与纯函数：不 import 产品代码、不碰 DOM、不发网络。
 */
import { panelState, panelCard, playerInitial } from './panels-fixtures.js'

/** 晨风镇 / 醉猫旅店 / 二楼客房 —— 样例里玩家与萨伦都在这个场景 */
export const SCENE_TAVERN_ROOM = { scope: ['id_1', 'id_1'], id: 'id_2' }

/** 晨风镇 / 萨伦铁匠铺 / 铺面 —— 酒保在这个场景（与玩家不同） */
export const SCENE_FORGE = { scope: ['id_1', 'id_2'], id: 'id_1' }

/** 镇郊 / 雾林 / 林间空地 —— 两个角色都不在（「0 命中 ⇒ 无」用） */
export const SCENE_GROVE = { scope: ['id_2', 'id_1'], id: 'id_1' }

/** 场景名（判据要能在渲染结果里认人；与 `worldInitial()` 的键值同源） */
export const SCENE_NAME = { tavernRoom: '二楼客房', forge: '铺面', grove: '林间空地' }

/**
 * 角色名（字典顺序：艾拉在前、酒保在后 —— 契约 §4 字典条目按键值升序）。
 *
 * ⚠️ 女角色**不叫「萨伦」**：世界树里有个地点叫「萨伦铁匠铺」，名字是它的子串 ——
 * 于是「这一屏不该出现萨伦」这类断言会在别的角色身上误命中（子串不是身份）。
 * 样例卡里的名字是卡自己的事，夹具这两个名字只为判据好读。
 */
export const ROLE_NAME = { female: '艾拉', male: '酒保' }

/** 场景字典的投影字段（与样例卡 §9.2 逐字同形） */
const SCENE_FIELDS = ['1.1.1.2.0', '1.1.1.2.1']

/** 一个引用元素（覆盖 code 那一格时用；把旧的 type / refSource 一起换掉） */
function refElement(element, name, refSource, refFields) {
  return { ...element, name, type: 'ref', refSource, refFields }
}

/** 玩家初值：`2.7` 换成场景引用（其余与阶段 7 夹具一致）、`2.8` 换成另一个引用源的引用 */
export function filterPlayerInitial() {
  return {
    ...playerInitial(),
    2.7: { ...SCENE_TAVERN_ROOM },
    2.8: 'id_1',
  }
}

/** 角色初值：萨伦在玩家的场景、酒保在另一个场景；`3.6` 与 `3.4` 指向同一个目标（只少投影字段） */
export function filterRolesInitial() {
  return {
    3: [
      {
        id: 'id_1',
        '3.0': ROLE_NAME.female,
        3.1: '女',
        3.2: 26,
        3.4: { ...SCENE_TAVERN_ROOM },
        3.5: [{ id: 'id_1', '3.5.1': 'id_3' }],
        3.6: { ...SCENE_TAVERN_ROOM },
      },
      {
        id: 'id_2',
        '3.0': ROLE_NAME.male,
        3.1: '男',
        3.2: 40,
        3.4: { ...SCENE_FORGE },
        3.5: [{ id: 'id_1', '3.5.1': 'id_1' }],
        3.6: { ...SCENE_FORGE },
      },
    ],
  }
}

/**
 * 状态元素表：阶段 7 那张 + 7.5 的四处覆盖 + 一根扁平结构体 `5`。
 * `5` 的自身值住在 `5.0`（有孩子的标量就是这个形状），孩子 `5.1` / `5.2` 都是标量 ⇒ 扁平结构体。
 */
export function filterState() {
  const state = panelState().map((element) => {
    if (element.code === '2') return { ...element, initial: filterPlayerInitial() }
    if (element.code === '2.7') return refElement(element, '当前场景', '1.1.1.2', SCENE_FIELDS)
    if (element.code === '2.8') return refElement(element, '状态引用', '1.4', ['1.4.1', '1.4.2'])
    if (element.code === '3') return { ...element, initial: filterRolesInitial() }
    if (element.code === '3.4') return refElement(element, '当前场景', '1.1.1.2', SCENE_FIELDS)
    return element
  })
  return [
    ...state,
    // 与 3.4 同源、只投影场景名：判「按目标身份比，不按投影文字比」
    { code: '3.6', name: '场景名', note: '', type: 'ref', refSource: '1.1.1.2', refFields: ['1.1.1.2.0'] },
    // 扁平结构体：自身值在 5.0，两个孩子都是标量
    { code: '5', name: '据点', note: '', type: 'text', initial: { '5.0': '北门', 5.1: '守军', 5.2: 3 } },
    { code: '5.1', name: '守军', note: '', type: 'text' },
    { code: '5.2', name: '戒备', note: '', type: 'integer', min: 0, max: 999 },
  ]
}

/** 7.5 的筛选夹具卡（面板表由用例自己给；默认沿用阶段 7 的两块） */
export function filterCard(over = {}) {
  return panelCard({ state: filterState(), ...over })
}

/** 一条状态值筛选（右侧跟另一个状态元素比） */
export function stateFilter(source, field, code) {
  return { source, field, equals: { kind: 'state', code } }
}

/** 一条字面量筛选（右侧跟手写的固定值比） */
export function literalFilter(source, field, value) {
  return { source, field, equals: { kind: 'literal', value } }
}

/** 某个容器 code 的直接字典孩子（`1.1` → `1.1.2`；样例卡与阶段 7 夹具的编号不同，两边都收） */
function dictionaryChildOf(state, code) {
  const depth = code.split('.').length + 1
  return state.find(
    (element) =>
      element.type === 'dictionary' &&
      element.code.startsWith(`${code}.`) &&
      element.code.split('.').length === depth,
  )
}

/**
 * 一个场景引用值解析出来的**身份**：逐层按 scope 找区域 / 地点，再按 id 找场景。
 * 解析不到 ⇒ `undefined`（判据要能说出「悬空」这个结果，而不是抛错）。
 *
 * 容器 code 从卡自己的 state 里推（区域 `1.1` → 它下面第一个字典是地点 → 再下面第一个字典是场景），
 * 不写死某一版的编号 —— 样例卡换成 `1.1.2` / `1.1.2.2` 之后，阶段 7 夹具（`1.1.1` / `1.1.1.2`）
 * 与样例卡共用这一份。
 *
 * 拿**卡上的初值**自己走一遍，不借产品的引用解析器 —— 用产品验产品的数据等于自己跟自己对账。
 */
export function sceneIdentityOf(card, value) {
  if (value === null || typeof value !== 'object') return undefined
  const { scope, id } = value
  if (!Array.isArray(scope) || scope.length !== 2 || typeof id !== 'string') return undefined
  const world = card.state.find((element) => element.code === '1')
  const placeDict = dictionaryChildOf(card.state, '1.1')
  const sceneDict = placeDict === undefined ? undefined : dictionaryChildOf(card.state, placeDict.code)
  if (sceneDict === undefined) return undefined
  const regions = world?.initial?.['1.1'] ?? []
  const region = regions.find((item) => item.id === scope[0])
  const location = region?.[placeDict.code]?.find((item) => item.id === scope[1])
  const scene = location?.[sceneDict.code]?.find((item) => item.id === id)
  if (scene === undefined) return undefined
  const key = sceneKeyOf(card.state, sceneDict.code)
  return { region: scope[0], location: scope[1], scene: id, name: scene[key] }
}

/** 字典的键元素（直接孩子里第一个 text：`1.1.0` / `1.1.2.0` / `1.1.1.0` / `1.1.1.2.0` 都是这个位置） */
function sceneKeyOf(state, code) {
  const depth = code.split('.').length + 1
  const key = state.find(
    (element) =>
      element.type === 'text' &&
      element.code.startsWith(`${code}.`) &&
      element.code.split('.').length === depth,
  )
  return key === undefined ? undefined : key.code
}

/** 身份的字符串形式（判等用；三段缺一不可） */
export function identityKeyOf(identity) {
  return JSON.stringify([identity.region, identity.location, identity.scene])
}
