/**
 * 编辑器的保存流程（卡模式与存档模式共用一条）：**硬校验 → 保存警告 → 写盘**。
 *
 * 硬问题（`cardIssues` / `saveTreeIssues` / `refChangeIssues`）⇒ 交给 `[data-save-errors]` 清单，
 * 不进警告层；硬校验过了但 `saveWarnings` 非空 ⇒ 弹警告层，等用户选「返回修改」还是「仍然保存」；
 * 零警告 ⇒ 直接写盘。警告**不阻止保存**，也不会混进那份硬错误清单。
 *
 * 🔴 存档写盘走后端时是 Promise（IndexedDB）⇒ 这里 `await` 它：写不进去就进错误清单、草稿不标干净。
 */
import type { Ref } from 'vue'
import { ref } from 'vue'
import { asAppError } from '../app-context'
import { saveWarnings } from '../core/chain-edit'
import type { SaveWarning } from '../core/chain-edit'
import { validateCard } from '../core/schema'
import { cardIssues, refChangeIssues, saveTreeIssues } from '../core/statetree'
import type { CardIssue } from '../core/statetree'
import type { Card, Save } from '../core/types'
import { useFlashMessage } from './useFlashMessage'

export interface EditorSaveOptions {
  /** 正在编辑的卡草稿 */
  draft: () => Card | null
  /** 存档模式：正在编辑的**这一份**存档快照所属的存档；卡模式恒 `null` */
  snapshot: () => Save | null
  /** 卡模式的写盘（只替换这一张卡那一行） */
  writeCard: (next: Card) => void
  /** 存档模式的写盘（只替换这一份存档那一行）；存档走后端时是 Promise，这里要 await */
  writeSave: (next: Card) => void | Promise<void>
  /** 写盘成功之后：页面把草稿标为不脏 */
  saved: () => void
}

/** 保存按钮那一套状态与三个入口（保存 / 仍然保存 / 返回修改） */
export function useEditorSave(options: EditorSaveOptions): {
  saveIssues: Ref<CardIssue[]>
  savedOk: Ref<boolean>
  pendingWarnings: Ref<SaveWarning[] | null>
  saveCard: () => Promise<void>
  confirmSave: () => Promise<void>
  cancelSave: () => void
  hideSaved: () => void
} {
  const saveIssues = ref<CardIssue[]>([])
  const pendingWarnings = ref<SaveWarning[] | null>(null)
  const { visible: savedOk, flash: flashSaved, hide: hideSaved } = useFlashMessage()

  /** 这一次保存要判的硬问题：卡模式整卡（含初始值），存档模式不判初始值、改判当前树与 ref 自由度 */
  function issuesOf(draft: Card): CardIssue[] {
    const snapshot = options.snapshot()
    if (snapshot === null) return cardIssues(draft)
    return [
      ...cardIssues(draft, { initial: false }),
      ...saveTreeIssues(draft, snapshot.tree),
      ...refChangeIssues(snapshot.cardSnapshot, draft, snapshot),
    ]
  }

  /** 真正写盘：形状层校验（`validateCard`）过了才替换那一行；抛错按一条卡级问题显示 */
  async function writeDraft(draft: Card): Promise<void> {
    try {
      // 清单空 ⇒ 只剩形状层（数组 / 字符串）；校验器抛的错按一条「卡级」问题显示
      validateCard(draft, { initial: options.snapshot() === null })
      if (options.snapshot() === null) options.writeCard(draft)
      else await options.writeSave(draft)
      saveIssues.value = []
      savedOk.value = false
      options.saved()
      flashSaved()
    } catch (cause) {
      saveIssues.value = [
        { code: '', path: '', message: asAppError(cause).message, errorCode: 'E_VALIDATION' },
      ]
      savedOk.value = false
    }
  }

  /** 点【保存】：先硬校验、再警告、最后才是写盘（§5.1） */
  async function saveCard(): Promise<void> {
    const draft = options.draft()
    if (!draft) return
    const issues = issuesOf(draft)
    if (issues.length > 0) {
      saveIssues.value = issues
      savedOk.value = false
      return
    }
    // 硬校验过了：上一次的红色错误清单到这一刻已经过期 —— 警告层弹出来时它不许还挂在页上
    saveIssues.value = []
    const warnings = saveWarnings(draft)
    if (warnings.length > 0) {
      pendingWarnings.value = warnings
      return
    }
    await writeDraft(draft)
  }

  /** 警告层上的「仍然保存」：关掉层，走**与原来完全相同**的写盘路径 */
  async function confirmSave(): Promise<void> {
    const draft = options.draft()
    if (!draft) return
    pendingWarnings.value = null
    await writeDraft(draft)
  }

  /** 警告层上的「返回修改」：只关层（草稿保留、盘上不写） */
  function cancelSave(): void {
    pendingWarnings.value = null
  }

  return { saveIssues, savedOk, pendingWarnings, saveCard, confirmSave, cancelSave, hideSaved }
}
