/**
 * 阶段 2.1 · 编辑器里的状态树（v5 契约 §6 / §6.1 / §7）。
 *
 * 这一份量的是**玩家在界面上点得到的那几件事**：
 *   · 左栏按 code 缩进；**`.0` 不单独出行**；有自身值的行显示自身值（时间显示公历格式）；
 *   · 【读】【写】是**文字按钮**；父行**只有两态**（满 / 未：自己的 code 在，或被 object / array
 *     祖先的 ref 覆盖；子引用不点亮父行）；子节点按钮只切自己；点父行只切自己的 code
 *     （**标量父不吞孩子 ref**；容器父只加自己的 code，**子项的显式 E 保留**）；
 *   · 第 5 层不再显示「加子元素」；给标量加孩子**不转换类型**；
 *   · 顶栏 `[data-save-card]`：编辑只改内存草稿，点保存才校验 + 落盘；
 *     校验不过 ⇒ 不写盘、草稿保留、中文错误清单可点回；合法 ⇒ 写盘。
 *
 * 判据只用契约 §8 的数据钩子；界面文案不在这里钉。
 */
import { expect, test } from '@playwright/test'
import { saveCard, saveDraft, APP_PATH, KEYS, MOCK_PRESET, boot, readStorage, route } from './support/app.js'
import { deepCard, v5Card } from '../tests/support/state-fixtures.js'

/** 选中一行（状态树的行只做选择；眼睛 / 加孩子 / 删除都是行内按钮） */
const row = (code) => `[data-state-item="${code}"]`
const readEye = (code) => `${row(code)} [data-eyes="read"]`
const writeEye = (code) => `${row(code)} [data-eyes="write"]`
const addChild = (code) => `[data-add-child="${code}"]`

/** 一行是不是选中态（`data-selected` 与现类名 `.selected` 都收，见契约 §6） */
const selectedRow = (code) => `${row(code)}[data-selected], ${row(code)}.selected`

/** 开卡编辑器：种一张 v5 卡 + mock 预设，直接进 `#/edit/:cardId` */
async function openEditor(page, card) {
  await boot(page, {
    storage: { [KEYS.cards]: [card], [KEYS.presets]: [MOCK_PRESET] },
    hash: route.edit(card.id),
  })
  await expect(page.locator('[data-page="editor"]')).toBeVisible()
  await expect(page.locator('[data-state-tree]')).toBeVisible()
}

/** 打开示例卡（首次打开会种入「晨风镇」） */
async function openSample(page) {
  await boot(page, { sample: true })
  const cards = await readStorage(page, KEYS.cards)
  await page.goto(`${APP_PATH}${route.edit(cards[0].id)}`)
  await expect(page.locator('[data-page="editor"]')).toBeVisible()
}

/** 顶层 0 / 1 / 2 / 3 的卡：用来在界面上删掉中间那个根 */
function rootsCard() {
  const base = v5Card()
  const time = { ...base.state[0], initial: { ...base.state[0].initial } }
  return v5Card({
    id: 'c-roots-ui',
    state: [
      time,
      { code: '1', name: 'one', note: '', type: 'text', initial: { 1: 'ONE' } },
      { code: '2', name: 'two', note: '', type: 'text', initial: { 2: 'TWO' } },
      { code: '3', name: 'three', note: '', type: 'text', initial: { 3: 'THREE' } },
    ],
    chain: base.chain.map((node) =>
      node.id === 'check'
        ? { ...node, reads: ['1', '2', '3'], writable: ['1', '2', '3'] }
        : node.id === 'output'
          ? { ...node, reads: ['1'], readsUpstream: ['check'] }
          : node,
    ),
  })
}

/** 选中工作流节点（S1）：眼睛才出现 */
async function selectNode(page, nodeId) {
  await page.locator(`[data-node-id="${nodeId}"]`).click()
}

/** 选中状态元素（S2）：加孩子 / 删除才出现 */
async function selectElement(page, code) {
  await page.locator(row(code)).click()
  await expect(page.locator(selectedRow(code))).toHaveCount(1)
}

/** 点保存并等结果出现；返回中文错误清单的条数（0 = 保存成功） */
async function save(page) {
  return saveDraft(page)
}

/** 草稿没写盘：`tg2.cards` 与种下去的那张卡逐字相等（JSON 值） */
async function expectNoWrite(page, card) {
  expect(await readStorage(page, KEYS.cards)).toEqual([card])
}

test('示例卡：1.1（区域）与 1.1.1（地点）都在，标量的 .0 不出行、字典键行出行，行按深度缩进', async ({
  page,
}) => {
  await openSample(page)
  await expect(page.locator(row('1'))).toBeVisible()
  await expect(page.locator(row('1.1'))).toBeVisible()
  await expect(page.locator(row('1.1.1'))).toBeVisible()
  // `.0` 有两条互斥的口径：**标量的自身值槽**（`1.0`）不出行；**字典的键元素**（`1.1.0`）是一条真行
  await expect(page.locator(row('1.0')), '标量的 .0 是自身值的保留槽，不出行').toHaveCount(0)
  await expect(page.locator(row('1.1.0')), '字典的键元素是一条真行').toHaveAttribute(
    'data-dictionary-key',
    '1.1.0',
  )
  await expect(page.locator('[data-state-tree] [data-state-value]'), '左栏不显示初始值 / 当前值').toHaveCount(
    0,
  )

  await expect(page.locator(row('1'))).toHaveAttribute('data-depth', '1')
  await expect(page.locator(row('1.1'))).toHaveAttribute('data-depth', '2')
  // 键行画在容器下一层：键值是容器的第一格，视觉上必须与条目里的模板字段同一档
  await expect(page.locator(row('1.1.0'))).toHaveAttribute('data-depth', '3')
  await expect(page.locator(row('1.1.1'))).toHaveAttribute('data-depth', '3')
})

test('示例卡：新建存档的 tree 就是全量契约 §4.3 / §4.4 那张扁平表（容器自己一条路径）', async ({ page }) => {
  await boot(page, { sample: true })
  const cards = await readStorage(page, KEYS.cards)
  await page.locator(`[data-card-id="${cards[0].id}"]`).click()
  await page.locator('[data-new-save]').click()
  const saves = await readStorage(page, KEYS.saves)
  expect(saves.at(-1).tree).toEqual({
    0: { year: 1024, month: 9, day: 17, hour: 18, minute: 30 },
    '1.0': '',
    // 字典的值就是它的条目列表（键 `1.1` 一条路径；条目的键值是 `1.1.0` 这一格）
    1.1: [
      {
        id: 'id_1',
        '1.1.0': '晨风镇',
        '1.1.1': [
          {
            id: 'id_1',
            '1.1.1.0': '醉猫旅店',
            '1.1.1.1': '壁炉一直烧着，木地板有点潮。',
            '1.1.1.2': [
              { id: 'id_1', '1.1.1.2.0': '旅店大堂', '1.1.1.2.1': '几张旧桌子，靠门那张空着。' },
              { id: 'id_2', '1.1.1.2.0': '二楼客房', '1.1.1.2.1': '走廊尽头那间，窗子关不严。' },
            ],
          },
          {
            id: 'id_2',
            '1.1.1.0': '萨伦铁匠铺',
            '1.1.1.1': '炉火旺，墙上挂满旧铁器。',
            '1.1.1.2': [{ id: 'id_1', '1.1.1.2.0': '铺面', '1.1.1.2.1': '铁砧边堆着待修的犁头。' }],
          },
        ],
      },
      {
        id: 'id_2',
        '1.1.0': '镇郊',
        '1.1.1': [
          {
            id: 'id_1',
            '1.1.1.0': '雾林',
            '1.1.1.1': '树很密，下午也像傍晚。',
            '1.1.1.2': [{ id: 'id_1', '1.1.1.2.0': '林间空地', '1.1.1.2.1': '地上有旧火堆的痕迹。' }],
          },
        ],
      },
    ],
    1.2: '雨',
    1.3: '炉火噼啪，麦酒和湿羊毛的味道',
    1.4: [
      { id: 'id_1', '1.4.1': '微醺', '1.4.2': '脚步有点飘' },
      { id: 'id_2', '1.4.1': '潮湿', '1.4.2': '衣服贴在身上' },
      { id: 'id_3', '1.4.1': '受伤', '1.4.2': '肋下隐隐作痛' },
    ],
    '2.0': '',
    2.1: '旅人',
    2.2: 80,
    2.3: '正常',
    2.4: [
      { id: 'id_1', '2.4.1': '短剑', '2.4.2': 1 },
      { id: 'id_2', '2.4.1': '斗篷', '2.4.2': 1 },
      { id: 'id_3', '2.4.1': '银币', '2.4.2': 3 },
    ],
    2.6: [
      { id: 'id_1', '2.6.1': 'id_1', '2.6.2': '轻' },
      { id: 'id_2', '2.6.1': 'id_2', '2.6.2': '中' },
    ],
    // 嵌套源的单引用：`scope` 逐层选出区域 / 地点，`id` 是场景
    2.7: { scope: ['id_1', 'id_1'], id: 'id_2' },
    3: [
      {
        id: 'id_1',
        '3.0': '萨伦',
        3.1: '女',
        3.2: 26,
        3.3: '红头发，话不多，手稳。',
        3.4: { scope: ['id_1', 'id_1'], id: 'id_2' },
        3.5: [{ id: 'id_1', '3.5.1': 'id_3' }],
      },
      {
        id: 'id_2',
        '3.0': '酒保',
        3.1: '男',
        3.2: 40,
        3.3: '知道很多镇上的旧事。',
        3.4: { scope: ['id_1', 'id_1'], id: 'id_1' },
        3.5: [{ id: 'id_1', '3.5.1': 'id_1' }],
      },
    ],
  })
})

test('文字按钮：【读】【写】在每一行都有，父行只有 all / none', async ({ page }) => {
  const card = v5Card()
  await openEditor(page, card)
  await selectNode(page, 'check')

  for (const code of ['1.1', '1.1.1', '2.2']) {
    await expect(page.locator(readEye(code)), `${code} 的读按钮`).toHaveText('读')
    await expect(page.locator(writeEye(code)), `${code} 的写按钮`).toHaveText('写')
    await expect(page.locator(readEye(code))).toHaveAttribute('data-tri', /^(all|none)$/)
    await expect(page.locator(writeEye(code))).toHaveAttribute('data-tri', /^(all|none)$/)
  }
})

test('父【读】只切自己的 code：标量父不吞孩子 ref（all / none）', async ({ page }) => {
  const card = v5Card()
  await openEditor(page, card)
  /** 盘上 `time` 节点的 reads */
  const readsOf = async () =>
    (await readStorage(page, KEYS.cards))[0].chain.find((node) => node.id === 'time').reads
  // 时间节点的 reads 是空的：整棵树都从「未选」出发
  await selectNode(page, 'time')
  await expect(page.locator(readEye('1.1'))).toHaveAttribute('data-tri', 'none')

  // 只点孩子 ⇒ 父眼仍是 none（子引用不点亮父行）
  await page.locator(readEye('1.1.1')).click()
  await expect(page.locator(readEye('1.1.1'))).toHaveAttribute('data-on', 'true')
  await expect(page.locator(readEye('1.1'))).toHaveAttribute('data-tri', 'none')
  await expect(page.locator(readEye('1.1'))).toHaveAttribute('data-on', 'false')

  // 点父行 ⇒ 只有**它自己的 code** 进清单；`1.1` 是标量（有孩子）⇒ 不覆盖 `1.1.1`，孩子的 ref 留着
  await page.locator(readEye('1.1')).click()
  await expect(page.locator(readEye('1.1'))).toHaveAttribute('data-tri', 'all')
  await expect(page.locator(readEye('1.1'))).toHaveAttribute('data-on', 'true')
  await expect(page.locator(readEye('1.1.1')), '标量父不吞孩子 ref').toHaveAttribute('data-on', 'true')
  expect(await save(page)).toBe(0)
  expect([...(await readsOf())].sort(), '两个 ref 都在：1.1 只管自己，1.1.1 单独读').toEqual(['1.1', '1.1.1'])

  // 再点一次 = 只摘父 code，孩子 ref 仍在（不是「全反选」）
  await page.locator(readEye('1.1')).click()
  await expect(page.locator(readEye('1.1'))).toHaveAttribute('data-tri', 'none')
  await expect(page.locator(readEye('1.1.1'))).toHaveAttribute('data-on', 'true')
  expect(await save(page)).toBe(0)
  expect(await readsOf()).toEqual(['1.1.1'])

  // 标量父行 `1`（有孩子）只加自己的 code ⇒ 子行不由父派生，孩子的显式 E 保留
  await page.locator(readEye('1')).click()
  await expect(page.locator(readEye('1'))).toHaveAttribute('data-tri', 'all')
  await expect(page.locator(readEye('1.1')), '标量父不覆盖子行').toHaveAttribute('data-on', 'false')
  await expect(page.locator(readEye('1.1.1')), '显式 E 保留').toHaveAttribute('data-on', 'true')
  await expect(page.locator(readEye('1.1.1')), '显式 E 无角标').not.toHaveAttribute('data-covered-by')
  expect(await save(page)).toBe(0)
  expect([...(await readsOf())].sort(), '父 code 与孩子显式 E 各是各的').toEqual(['1', '1.1.1'])
})

test('父眼只认自己的 code：只引用 .0 ⇒ 父 none；.0 不出行', async ({ page }) => {
  const base = v5Card()
  const card = {
    ...base,
    chain: base.chain.map((node) =>
      node.id === 'check' ? { ...node, reads: ['1.1.0'], writable: ['1.1.0'] } : node,
    ),
  }
  await openEditor(page, card)
  await expect(page.locator(row('1.1.0')), '.0 是自身值的保留槽，不出行').toHaveCount(0)

  await selectNode(page, 'check')
  // 只引用 1.1.0：父自己的 code 1.1 不在清单里 ⇒ 父行 none（`.0` 自己是另一条引用）
  await expect(page.locator(readEye('1.1'))).toHaveAttribute('data-tri', 'none')
  await expect(page.locator(readEye('1.1'))).toHaveAttribute('data-on', 'false')
  await expect(page.locator(writeEye('1.1'))).toHaveAttribute('data-tri', 'none')
  await expect(page.locator(writeEye('1.1'))).toHaveAttribute('data-on', 'false')
})

test('父行两态：引用 .0 + 孩子但父 code 不在 ⇒ 父 none、孩子亮；.0 不出行', async ({ page }) => {
  const base = v5Card()
  const card = {
    ...base,
    chain: base.chain.map((node) =>
      node.id === 'check' ? { ...node, reads: ['1.1.0', '1.1.1'], writable: ['1.1.0', '1.1.1'] } : node,
    ),
  }
  await openEditor(page, card)
  await expect(page.locator(row('1.1.0')), '.0 是自身值的保留槽，不出行').toHaveCount(0)

  await selectNode(page, 'check')
  await expect(page.locator(readEye('1.1'))).toHaveAttribute('data-tri', 'none')
  await expect(page.locator(readEye('1.1'))).toHaveAttribute('data-on', 'false')
  await expect(page.locator(readEye('1.1.1')), '孩子自己是显式引用').toHaveAttribute('data-on', 'true')
  await expect(page.locator(writeEye('1.1'))).toHaveAttribute('data-tri', 'none')
  await expect(page.locator(writeEye('1.1'))).toHaveAttribute('data-on', 'false')
  await expect(page.locator(writeEye('1.1.1'))).toHaveAttribute('data-on', 'true')
})

test('父【写】同样是两态：全选 / 全反选（子引用不点亮父眼）', async ({ page }) => {
  const card = v5Card()
  await openEditor(page, card)
  await selectNode(page, 'time')
  await expect(page.locator(writeEye('2'))).toHaveAttribute('data-tri', 'none')

  await page.locator(writeEye('2.2')).click()
  await expect(page.locator(writeEye('2')), '只开子引用 ⇒ 父眼 none').toHaveAttribute('data-tri', 'none')
  await page.locator(writeEye('2')).click()
  await expect(page.locator(writeEye('2'))).toHaveAttribute('data-tri', 'all')
  expect(await save(page)).toBe(0)
  const cards = await readStorage(page, KEYS.cards)
  expect(cards[0].chain.find((node) => node.id === 'time').writable).toContain('2')
})

test('第 5 层不再显示「加子元素」；第 4 层还有', async ({ page }) => {
  const card = deepCard()
  await openEditor(page, card)
  await selectElement(page, '1.1.1.1.1')
  await expect(page.locator(row('1.1.1.1.1'))).toHaveCount(1)
  await expect(page.locator(addChild('1.1.1.1.1')), '第 5 层不许再加孩子').toHaveCount(0)
  await page.locator(row('1.1.1.1')).click()
  await expect(page.locator(addChild('1.1.1.1'))).toHaveCount(1)
})

test('界面上删顶层中间元素：0 不动、根重排 1..n、可保存、编辑器不楔死', async ({ page }) => {
  const card = rootsCard()
  await openEditor(page, card)
  await selectElement(page, '2')
  await page.locator(`${row('2')} [data-delete-state]`).click()
  await expect(page.locator('[data-confirm]'), '删除状态元素要弹确认').toBeVisible()
  await page.locator('[data-confirm-ok]').click()

  // 不楔死：页面还在、时间 0 还在、老的 3 已经没了
  await expect(page.locator('[data-page="editor"]')).toBeVisible()
  await expect(page.locator('[data-error]')).toHaveCount(0)
  await expect(page.locator(row('0'))).toBeVisible()
  await expect(page.locator(row('3')), '旧 3 应当已重排成 2').toHaveCount(0)

  const codes = await page
    .locator('[data-state-item]')
    .evaluateAll((rows) => rows.map((item) => item.getAttribute('data-state-item')))
  expect(codes, '顶层根号要重排成 0/1/2').toEqual(['0', '1', '2'])
  for (const code of codes) expect(code, `根号不许变成 ${code}`).toMatch(/^\d+(\.\d+)*$/)
  // 左栏不显示值；旧 3 的值只能从盘上确认
  await expect(page.locator('[data-state-tree] [data-state-value]')).toHaveCount(0)

  expect(await save(page), '删完的卡应当能保存').toBe(0)
  const saved = (await readStorage(page, KEYS.cards))[0]
  expect(saved.state.map((element) => element.code)).toEqual(['0', '1', '2'])
  expect(saved.state[0]).toMatchObject({ code: '0', type: 'time' })
  expect(saved.state.find((element) => element.code === '2').initial['2']).toBe('THREE')
})

test('给标量加孩子：不转换类型、自身值仍是自身值（保存后读盘）', async ({ page }) => {
  const card = v5Card()
  await openEditor(page, card)
  await selectElement(page, '1.1')
  await page.locator(addChild('1.1')).click()
  await expect(page.locator(row('1.1.2')), '新孩子用下一个空位').toBeVisible()
  // 新孩子必须紧跟在父亲下面，不是被追加到整棵树末尾
  const codes = await page
    .locator('[data-state-item]')
    .evaluateAll((rows) => rows.map((item) => item.getAttribute('data-state-item')))
  const parentAt = codes.indexOf('1.1')
  const childAt = codes.indexOf('1.1.2')
  expect(childAt, '新孩子要插在 1.1 的子树里').toBeGreaterThan(parentAt)
  expect(childAt, '1.1.2 应紧跟在已有孩子 1.1.1 之后').toBe(codes.indexOf('1.1.1') + 1)
  expect(codes.indexOf('1.2'), '1.2 应排在 1.1.2 之后').toBeGreaterThan(childAt)
  await expect(page.locator(row('1.1.2'))).toHaveAttribute('data-depth', '3')
  await page.locator(row('1.1')).click()
  await expect(page.locator('[data-state-tree] [data-state-value]'), '左栏不显示值').toHaveCount(0)
  await expect(page.locator('[data-state-type]')).toHaveValue('enum')

  expect(await save(page)).toBe(0)
  const saved = (await readStorage(page, KEYS.cards))[0]
  const parent = saved.state.find((item) => item.code === '1.1')
  expect(parent.type, '加孩子不把 enum 转成 object').toBe('enum')
  expect(parent).not.toHaveProperty('initial')
  const savedRoot = saved.state.find((item) => item.code === '1')
  expect(savedRoot.initial['1.1.0'], '父的自身值还在').toBe('A1')
  expect(savedRoot.initial['1.1.2'], '新孩子的默认值补进根 initial').toBe('')
  expect(saved.state.find((item) => item.code === '1.1.2')).toMatchObject({ type: 'text' })
  expect(saved.state.find((item) => item.code === '1.1.2')).not.toHaveProperty('initial')
})

test('保存按钮：编辑只改草稿，点保存才写盘', async ({ page }) => {
  const card = v5Card()
  await openEditor(page, card)
  await selectElement(page, '2.1')
  await page.locator('[data-field="name"]').fill('RENAMED')
  // 2.2：子元素的初值在**所属根**的页里编（`2` 是根，`2.1` 是它的一条值路径）
  await selectElement(page, '2')
  await page.locator('[data-initial-path="2.1"]').fill('HERO_2')
  await expectNoWrite(page, card)

  expect(await save(page)).toBe(0)
  await expect(page.locator('[data-save-ok]'), '成功要给提示').toBeVisible()
  await expect(page.locator('[data-save-errors]')).toHaveCount(0)
  const saved = (await readStorage(page, KEYS.cards))[0]
  expect(saved.state.find((item) => item.code === '2.1')).toMatchObject({ name: 'RENAMED' })
  expect(saved.state.find((item) => item.code === '2.1')).not.toHaveProperty('initial')
  expect(saved.state.find((item) => item.code === '2').initial['2.1']).toBe('HERO_2')
})

test('清空数字初值：不炸、不楔死；保存时给校验或落一个合法整数，补回后能保存', async ({ page }) => {
  const pageErrors = []
  page.on('pageerror', (error) => pageErrors.push(error.message))
  const card = v5Card()
  await openEditor(page, card)
  // 2.2：整数初值住在根 `2` 的 initial 表里（`2.2` 是它的一条值路径）
  await selectElement(page, '2')

  const initial = page.locator('[data-initial-path="2.2"]')
  await expect(initial).toHaveValue('80')
  await initial.fill('')
  expect(pageErrors, '清空初值不许触发运行时错误').toEqual([])
  // 「不楔死」：编辑器还在、状态树还在、没有打成错误页
  await expect(
    page.locator('[data-page="editor"]'),
    `清空初值后编辑器消失了；pageerror=${pageErrors.join(' | ')}`,
  ).toBeVisible()
  await expect(page.locator('[data-state-tree]')).toBeVisible()
  await expect(page.locator('[data-error]'), '清空初值不许把编辑器打成错误页').toHaveCount(0)

  const errors = await save(page)
  const stored = (await readStorage(page, KEYS.cards))[0].state.find((item) => item.code === '2').initial[
    '2.2'
  ]
  if (errors === 0) {
    expect(Number.isSafeInteger(stored), `保存成功时初值必须是合法整数，实际 ${stored}`).toBe(true)
  } else {
    expect(errors, '清空数字初值至少要报一条校验错误').toBeGreaterThan(0)
  }

  // 草稿还活着：补回合法值再保存必须成功
  await page.locator('[data-initial-path="2.2"]').fill('90')
  expect(await save(page)).toBe(0)
  const saved = (await readStorage(page, KEYS.cards))[0].state.find((item) => item.code === '2').initial[
    '2.2'
  ]
  expect(saved).toBe(90)
})

test('enum values 改成不含旧值：initial 自动重置为第一项，保存成功', async ({ page }) => {
  const card = v5Card()
  await openEditor(page, card)
  await selectElement(page, '1.1')

  // 白名单在子元素页上改，初值在所属根 `1` 的页上（2.2：`1.1.0` 是它的一条值路径）
  await page.locator('[data-field="values"]').fill('B1\nB2')
  await selectElement(page, '1')
  const initial = page.locator('[data-initial-path="1.1.0"]')
  await expect(initial, '旧值不在新列表里 ⇒ initial 应重置为第一项').toHaveValue('B1')

  expect(await save(page)).toBe(0)
  const saved = (await readStorage(page, KEYS.cards))[0]
  expect(saved.state.find((item) => item.code === '1.1').values).toEqual(['B1', 'B2'])
  expect(saved.state.find((item) => item.code === '1').initial['1.1.0']).toBe('B1')
})

test('类型下拉六档（无结构体 / 无时间，含引用与字典）；示例卡 1/2 是 text 空自身值；加孩子仍是 text', async ({
  page,
}) => {
  await openSample(page)

  for (const code of ['1', '2']) {
    await selectElement(page, code)
    await expect(page.locator('[data-state-type]'), `示例卡 ${code} 应是文字`).toHaveValue('text')
    await expect(page.locator('[data-field="initial"]')).toHaveValue('')
  }

  // 非时间行的类型下拉六档（最终 6 型矩阵）：结构体是后台形态，时间只住在根 0（它的类型行是模式选择器）
  const types = await page
    .locator('[data-state-type] option')
    .evaluateAll((options) => options.map((option) => option.getAttribute('value')))
  expect(types, '非时间行的类型下拉六档').toEqual(['text', 'integer', 'enum', 'array', 'dictionary', 'ref'])
  expect(types, '类型下拉不许出现 object / 结构体').not.toContain('object')
  expect(types, '非时间行不许出现 time').not.toContain('time')

  // 给 text 容器加孩子：类型不变，孩子落到下一个空位（示例卡 1.4 已是状态）
  await selectElement(page, '1')
  await page.locator(addChild('1')).click()
  await expect(page.locator(row('1.5'))).toBeVisible()
  await expect(page.locator('[data-state-type]'), '加孩子不转换类型').toHaveValue('text')
  expect(await save(page)).toBe(0)
  const saved = (await readStorage(page, KEYS.cards))[0]
  expect(saved.state.find((element) => element.code === '1')).toMatchObject({ type: 'text' })
  expect(saved.state.find((element) => element.code === '1').initial['1.0'], '根的自身值在 1.0').toBe('')
  expect(saved.state.find((element) => element.code === '1').initial['1.5'], '新孩子的默认值补进根').toBe('')
  expect(saved.state.some((element) => element.code === '1.5')).toBe(true)
})

test('时间初值五格：每个输入框右边带自己的单位 年/月/日/时/分（秒没有了）', async ({ page }) => {
  await openEditor(page, v5Card())
  await selectElement(page, '0')

  const units = {
    'time-year': '年',
    'time-month': '月',
    'time-day': '日',
    'time-hour': '时',
    'time-minute': '分',
  }
  for (const [field, unit] of Object.entries(units)) {
    const suffix = await page
      .locator(`[data-field="${field}"]`)
      .evaluate((input) => input.nextElementSibling?.textContent?.trim() ?? '')
    expect(suffix, `${field} 右边应当是「${unit}」`).toBe(unit)
  }
})

test('初始值块从中栏下半部分开始，且不溢出 / 钉在栏底', async ({ page }) => {
  await openEditor(page, v5Card())
  // 2.2：初始值块只在**根元素**的页里（`1` 是根，子树的值都在它这儿）
  await selectElement(page, '1')

  const middle = await page.locator('[data-col="middle"]').boundingBox()
  const block = await page.locator('[data-initial-block]').boundingBox()
  expect(middle).not.toBeNull()
  expect(block).not.toBeNull()

  // 起点必须在下半部分（容差 2px），不是靠「和字段差 16px」蒙过去
  const tolerance = 2
  expect(block.y, '初始值块起点必须 ≥ 中栏中点（容差 2px）').toBeGreaterThanOrEqual(
    middle.y + middle.height / 2 - tolerance,
  )
  // 整块不能越过中栏底部（不贴底 / 不被裁掉）
  expect(block.y + block.height, '初始值块不许越过中栏底部').toBeLessThanOrEqual(
    middle.y + middle.height + tolerance,
  )
})

test('删除状态元素弹确认：取消保留，确认删除', async ({ page }) => {
  await openEditor(page, v5Card())
  await selectElement(page, '1.2')

  await page.locator(`${row('1.2')} [data-delete-state]`).click()
  await expect(page.locator('[data-confirm]'), '删除状态元素要弹确认').toBeVisible()
  await page.locator('[data-confirm-cancel]').click()
  await expect(page.locator('[data-confirm]')).toHaveCount(0)
  await expect(page.locator(row('1.2')), '取消后元素必须还在').toBeVisible()

  await page.locator(`${row('1.2')} [data-delete-state]`).click()
  await page.locator('[data-confirm-ok]').click()
  await expect(page.locator(row('1.2')), '确认后才删除').toHaveCount(0)
})

test('删除公共提示词弹确认：取消保留，确认删除', async ({ page }) => {
  await openEditor(page, v5Card())

  const del = page.locator('[data-prompt-block="pr1"] [data-delete-prompt]')
  await del.click()
  await expect(page.locator('[data-confirm]'), '删除公共提示词要弹确认').toBeVisible()
  await page.locator('[data-confirm-cancel]').click()
  await expect(page.locator('[data-prompt-block="pr1"]'), '取消后提示词必须还在').toHaveCount(1)

  await del.click()
  await page.locator('[data-confirm-ok]').click()
  await expect(page.locator('[data-prompt-block="pr1"]'), '确认后才删除').toHaveCount(0)
})

test('有未保存改动点返回：先弹确认；取消留在编辑器', async ({ page }) => {
  await openEditor(page, v5Card())
  await selectElement(page, '1.2')
  await page.locator('[data-field="name"]').fill('UNSAVED_NAME')

  await page.locator('[data-back]').click()
  await expect(page.locator('[data-confirm]'), '未保存改动返回要弹确认').toBeVisible()
  await page.locator('[data-confirm-cancel]').click()
  await expect(page.locator('[data-page="editor"]'), '取消后留在编辑器').toBeVisible()

  await page.locator('[data-back]').click()
  await page.locator('[data-confirm-ok]').click()
  await expect(page.locator('[data-page="home"]'), '确认后才回首页').toBeVisible()
})

test('保存成功提示 3 秒后消失', async ({ page }) => {
  await openEditor(page, v5Card())
  await saveCard(page)
  await page.waitForTimeout(3200)
  await expect(page.locator('[data-save-ok]'), '【已保存】3 秒后应当消失').toHaveCount(0)
})

test('校验拦截 · 空 enum 取值：不写盘、草稿保留', async ({ page }) => {
  const card = v5Card()
  await openEditor(page, card)
  await selectElement(page, '1.2')
  await page.locator('[data-state-type]').selectOption('enum')
  if ((await page.locator('[data-confirm]').count()) > 0) {
    await page.locator('[data-confirm-ok]').click()
  }
  await page.locator('[data-field="values"]').fill('')

  expect(await save(page)).toBeGreaterThan(0)
  await expectNoWrite(page, card)
  await expect(page.locator('[data-field="values"]'), '草稿保留').toHaveValue('')
})

test('校验拦截 · 数字上下限反了：不写盘、草稿保留', async ({ page }) => {
  const card = v5Card()
  await openEditor(page, card)
  await selectElement(page, '2.2')
  await page.locator('[data-field="min"]').fill('50')
  await page.locator('[data-field="max"]').fill('10')

  expect(await save(page)).toBeGreaterThan(0)
  await expectNoWrite(page, card)
  await expect(page.locator('[data-field="min"]'), '草稿保留').toHaveValue('50')
})

test('校验拦截 · 初始值越界：不写盘；改回合法值后能保存', async ({ page }) => {
  const card = v5Card()
  await openEditor(page, card)
  await selectElement(page, '2')
  await page.locator('[data-initial-path="2.2"]').fill('999')
  expect(await save(page)).toBeGreaterThan(0)
  await expectNoWrite(page, card)
  await expect(page.locator('[data-initial-path="2.2"]'), '草稿保留').toHaveValue('999')

  await page.locator('[data-initial-path="2.2"]').fill('90')
  // 第二次保存：硬校验通过、警告层出现 —— 上一次的红色错误清单到这一刻必须已经清掉
  await page.locator('[data-save-card]').click()
  await expect(page.locator('[data-save-warning]')).toBeVisible()
  await expect(page.locator('[data-save-errors]'), '硬校验通过后旧错误清单必须清掉').toHaveCount(0)
  await page.locator('[data-warning-save]').click()
  await expect(page.locator('[data-save-ok]')).toBeVisible()
  const saved = (await readStorage(page, KEYS.cards))[0]
  expect(saved.state.find((item) => item.code === '2').initial['2.2']).toBe(90)
})

/**
 * 普通模式（**没有选中显示面板**）的点击作用域回归：
 * 行点击 = 选中元素（中栏换成 StateForm），读写眼睛照旧只切节点权限 —— 两者互不冒充。
 * 面板模式那份判据在 `panels.spec.js`（点行选中元素、勾选按钮只切勾选）。
 */
test('普通模式（没选面板）：点行选中元素；读写眼睛照常写进节点的 reads / writable', async ({ page }) => {
  const base = v5Card()
  const card = {
    ...base,
    // check 的读写清空：2.2 从「未选」出发，点了眼睛才能看见 N ⇒ E
    chain: base.chain.map((node) => (node.id === 'check' ? { ...node, reads: [], writable: [] } : node)),
  }
  const elementOf = (code) => card.state.find((item) => item.code === code)
  await openEditor(page, card)

  // S1：选中工作流节点 ⇒ 眼睛出现；眼睛点得动，且不选中行、不换中栏
  await selectNode(page, 'check')
  await expect(page.locator(readEye('2.2'))).toHaveAttribute('data-on', 'false')
  await page.locator(readEye('2.2')).click()
  await expect(page.locator(readEye('2.2')), '读眼睛 N ⇒ E').toHaveAttribute('data-on', 'true')
  await page.locator(writeEye('2.2')).click()
  await expect(page.locator(writeEye('2.2')), '写眼睛 N ⇒ E').toHaveAttribute('data-on', 'true')
  await expect(page.locator('[data-state-item][data-selected="true"]'), '点眼睛不选中行').toHaveCount(0)
  await expect(page.locator('[data-col="middle"] [data-state-type]'), '中栏仍是节点表单').toHaveCount(0)

  // 点行的名字格 ⇒ 选中元素（S2），中栏换成 StateForm
  await page.locator(`${row('1.1')} [data-state-name]`).click()
  await expect(page.locator(selectedRow('1.1'))).toHaveCount(1)
  await expect(page.locator('[data-col="middle"] [data-field="name"]')).toHaveValue(elementOf('1.1').name)
  await expect(page.locator('[data-col="middle"] [data-state-type]')).toHaveValue(elementOf('1.1').type)
  await expect(page.locator('[data-panel-include]'), '没选面板 ⇒ 没有勾选按钮').toHaveCount(0)
  await expect(page.locator('[data-panel-form]')).toHaveCount(0)

  // 眼睛的改动真的落到了节点上（不是只改了 DOM）
  expect(await save(page)).toBe(0)
  const check = (await readStorage(page, KEYS.cards))[0].chain.find((node) => node.id === 'check')
  expect(check.reads, '读眼睛写进 reads').toEqual(['2.2'])
  expect(check.writable, '写眼睛写进 writable').toEqual(['2.2'])
})
