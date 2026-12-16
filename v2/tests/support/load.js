/**
 * 按契约路径加载被测模块。
 *
 * 为什么不是普通 import：**功能还没写的时候，这些测试必须是红的**（第 2 关的验收口径），
 * 而顶层的静态 import 会在收集阶段就把整个文件打死 —— 一条用例都数不出来，红得看不出形状。
 * 这里把 import 放进用例体里：每个用例各自红一条，失败信息直接点名缺哪个文件、对应契约哪一节。
 *
 * ⚠️ 加载器**不许吞错**：只有「模块不存在」这条被翻译成人话，其余错误原样抛。
 */

/** 模块路径 → 契约里的位置（失败信息要能直接指过去） */
const WHERE = {
  'core/storage.ts': 'CONTRACT §3',
  'core/errors.ts': 'CONTRACT §6',
  'core/prompt.ts': 'CONTRACT §5',
  'core/engine.ts': 'CONTRACT §4',
  'core/schema.ts': 'CONTRACT §6.1',
  'core/mock.ts': 'CONTRACT §7',
  'core/snapshots.ts': '阶段4补充契约 §7（回退 / 编辑中间行动）',
  'core/statetree.ts': '阶段 2.1 契约 v5 §1–§6（CONTRACT §2.1 尚未补）',
  'core/reorder.ts': '拖拽排序契约（2026-11-29）· 判据层',
  'core/chain-edit.ts': '阶段 6 工作流节点契约 §2–§5（增删 / 换序 / 保存警告）',
  'core/panels.ts': '阶段 7 显示面板契约 §2–§3 / §6（数据、三态、渲染模型）',
  'core/panel-order.ts': '显示面板块行换序契约 §2–§3（块键、逐层排序、第一次排序的种子）',
  'cards.ts': '阶段 7 显示面板契约 §2.6（新卡带空面板表）',
  'components/ref-support.ts': '阶段 7 补充小项 §8.5（当前选中的引用项继续出现在候选里）',
  'core/image.ts': '本机配图契约（2026-12-16）§3–§4（历史窗口 / 队列取消 / 生图节点数据形状）',
}

/**
 * 加载一个产品模块；`loader` 必须是**静态** `import()`（Vite 要能静态分析）。
 * 缺文件 ⇒ 抛一条指名道姓的错误，测试据此变红。
 */
export async function loadModule(name, loader) {
  try {
    return await loader()
  } catch (cause) {
    const where = WHERE[name] ?? ''
    throw new Error(
      `missing module: v2/src/${name}${where ? ` (${where})` : ''} —— 第 3 关还没实现它，这条判据按契约是红的`,
      { cause },
    )
  }
}
