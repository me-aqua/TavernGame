/**
 * 回退 / 编辑中间行动（阶段 4 补充契约 §7）：回合快照的读写。
 *
 * 成功回合把「行动开始前」的树与事件数留一份；回退时把存档倒回那一刻（树 / 事件 / 回合 /
 * 失败槽 / 快照），再用新行动重跑那一轮。最多保留最近 `MAX_SNAPSHOTS` 条 —— 被挤掉的轮次不再可编辑。
 *
 * 三个函数都**不改入参**：返回新对象 / 新数组，快照树逐层深拷贝（数组与 item 对象不跟存档共用）。
 */
import { t } from '../i18n'
import { AppError } from './errors'
import { cloneValue } from './state-array'
import type { Save, TurnSnapshot } from './types'

/** 快照上限（§7：最多保留最近 50 轮，超出丢最旧） */
export const MAX_SNAPSHOTS = 50

/** 第 N 轮的快照（没有 ⇒ `undefined`：旧存档 / 被上限挤掉的轮次不可回退） */
export function snapshotForTurn(save: Save, turn: number): TurnSnapshot | undefined {
  return save.snapshots?.find((snapshot) => snapshot.turn === turn)
}

/**
 * 把存档倒回第 N 轮**行动前**：树取快照的深拷贝、事件截到 `eventCount`、`turn = N - 1`、
 * 清掉失败回合槽、丢掉 `turn >= N` 的快照；`cardSnapshot` / `nodeModels` / 名字 / id 原样。
 * 没有这一轮的快照 ⇒ 中文 `E_VALIDATION`（编辑不可用），不返回半成品。
 */
export function restoreTurn(save: Save, turn: number): Save {
  const snapshot = snapshotForTurn(save, turn)
  if (snapshot === undefined) {
    throw new AppError('E_VALIDATION', {
      message: t('error.turnSnapshotMissing', { turn }),
      nextStep: t('next.continue'),
      detail: { turn },
    })
  }
  const next: Save = {
    ...save,
    turn: turn - 1,
    tree: cloneValue(snapshot.tree),
    events: save.events.slice(0, snapshot.eventCount),
    snapshots: (save.snapshots ?? []).filter((entry) => entry.turn < turn),
  }
  delete next.failedTurn
  return next
}

/**
 * 成功回合收尾：把 `before`（行动前的存档）的树与事件数追加成第 N 轮快照（树深拷贝），
 * 最多留最近 `MAX_SNAPSHOTS` 条。`next` 是这一回合跑完的新存档。
 */
export function withTurnSnapshot(next: Save, before: Save): Save {
  const snapshot: TurnSnapshot = {
    turn: before.turn + 1,
    tree: cloneValue(before.tree),
    eventCount: before.events.length,
  }
  return { ...next, snapshots: [...(before.snapshots ?? []), snapshot].slice(-MAX_SNAPSHOTS) }
}
