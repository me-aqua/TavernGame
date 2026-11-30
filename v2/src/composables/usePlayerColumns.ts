/**
 * 游戏页左右面板的栏宽（阶段 7 契约 §5.1.1）：默认左 300 / 右 300，可拖；左右各最小 180、
 * 中栏恒 ≥480。宽度存浏览器本地设置 `tg2.settings.playerColumns`（不进卡 / 不进存档），松手落盘。
 *
 * 中栏恒为余量：拖一侧只改那一侧与中栏，另一侧一个字不动；视口不够时先压侧栏到最小，
 * 再不济就按最小 180 走（中栏才可能低于 480 —— 那是窗口本身放不下）。
 */
import { reactive } from 'vue'
import type { Ref } from 'vue'
import { asAppError, storage } from '../app-context'
import type { AppError } from '../core/errors'
import type { PanelList } from '../core/types'

/** 默认栏宽（契约 §5.1.1） */
export const DEFAULT_PLAYER_COLUMNS = { left: 300, right: 300 }

/** 左右栏最小宽 */
const MIN = 180

/** 中栏最小宽：两条分隔条都夹着它 */
const CENTER_MIN = 480

/** 分隔条宽度（与样式里的 6px 同一档） */
const SPLITTER = 6

/** 游戏页左右栏宽的状态与拖拽；`bodyEl` 是那条横向页面主体，`setError` 收落盘错误 */
export function usePlayerColumns(bodyEl: Ref<HTMLElement | null>, setError: (error: AppError) => void) {
  const widths = reactive({ ...DEFAULT_PLAYER_COLUMNS })

  /** 读一次玩家存过的栏宽（没存过就沿用默认） */
  function load(): void {
    const stored = storage().loadSettings().playerColumns
    if (stored === undefined) return
    widths.left = stored.left
    widths.right = stored.right
  }

  /** 这一侧最多能有多宽：另一侧、两条分隔条与中栏 480 先扣掉 */
  function limitOf(which: PanelList): number {
    const total = bodyEl.value?.clientWidth ?? 0
    const other = which === 'left' ? widths.right : widths.left
    return Math.max(MIN, total - other - SPLITTER * 2 - CENTER_MIN)
  }

  /** 夹取：最小 180，上限 = `limitOf`（中栏不准被压到 480 以下） */
  function clampWidth(which: PanelList, px: number): number {
    return Math.round(Math.min(limitOf(which), Math.max(MIN, px)))
  }

  /** 栏宽落盘（松手与窗口 resize 各一次；拖动过程里不写，免得每次 pointermove 都刷 localStorage） */
  function persist(): void {
    try {
      const settings = storage().loadSettings()
      storage().saveSettings({ ...settings, playerColumns: { left: widths.left, right: widths.right } })
    } catch (cause) {
      setError(asAppError(cause))
    }
  }

  /**
   * 拖分隔条：左分隔条往右 ⇒ 左栏变宽（`+dx`）；右分隔条往左 ⇒ 右栏变宽（`-dx`）。
   * 每一帧都实时改宽度（面板的响应式布局与高度夹取跟着变），松手才落盘。
   */
  function startDrag(which: PanelList, event: PointerEvent): void {
    event.preventDefault()
    const startX = event.clientX
    const startWidth = which === 'left' ? widths.left : widths.right
    /** 拖动中的一次位移：只改这一侧，另一侧与中栏由夹取保证 */
    const move = (moveEvent: PointerEvent): void => {
      const dx = moveEvent.clientX - startX
      if (which === 'left') widths.left = clampWidth('left', startWidth + dx)
      else widths.right = clampWidth('right', startWidth - dx)
    }
    /** 松手：摘监听并落盘 */
    const up = (): void => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      persist()
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
  }

  /** 窗口缩放后按当前视口再夹一次（中栏不许被压到 480 以下） */
  function reclamp(): void {
    widths.left = clampWidth('left', widths.left)
    widths.right = clampWidth('right', widths.right)
  }

  return { widths, load, startDrag, reclamp }
}
