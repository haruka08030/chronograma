import { useEffect, useRef, useState, type ReactNode, type RefObject } from 'react'
import { isLiftActive, TOUCH_GRIP_ATTR } from '../lib/touchLift'

/** 横に動いたと決めるまでの距離（これより前に縦へ動いたらスクロールとして任せる。useSwipeNav と同じ） */
const LOCK_PX = 10
/** 離したら実行する距離（ボタンを出さない向き） */
const COMMIT_PX = 88
/** 左のボタン 1 つの幅 */
export const SWIPE_BUTTON_W = 76
/** これより払って離したら、左のボタンを出したまま止める */
const OPEN_PX = 40
/** ボタンを出す向きで、ここまで払い切ったら `left` を実行する（ボタンの幅より十分先） */
const FULL_EXTRA_PX = 72
const FULL_MIN_PX = 180

export type RowSwipeAction = {
  label: string
  icon: ReactNode
  /** done = 完了（緑）、date = 日付の付け替え（青）、plain = 削除などの色を付けない操作（赤は締切だけの色なので使わない） */
  tone: 'done' | 'date' | 'plain'
  run: () => void
}

/** 色はベタ塗りにせず薄い塗り。離せば実行する所まで来たら一段濃くする */
const TONE: Record<RowSwipeAction['tone'], { idle: string; armed: string }> = {
  done: {
    idle: 'bg-emerald-50 text-emerald-600 dark:bg-emerald-500/10 dark:text-emerald-400',
    armed: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-500/25 dark:text-emerald-300',
  },
  date: {
    idle: 'bg-date-50 text-date-600 dark:bg-date-500/10 dark:text-date-400',
    armed: 'bg-date-100 text-date-700 dark:bg-date-500/25 dark:text-date-300',
  },
  plain: {
    idle: 'bg-zinc-100 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-200',
    armed: 'bg-zinc-200 text-zinc-800 dark:bg-zinc-700 dark:text-zinc-100',
  },
}

/** いまボタンを出したまま止まっている行を閉じる（開けるのは 1 行だけ） */
let closeOpenRow: (() => void) | null = null

/**
 * タッチで行を横に払う操作（今日の計画・To-Do の行で共通）。
 * - 右へ払うと `right`（完了）。COMMIT_PX を越えて離すと実行する
 * - 左へ払うと、`leftButtons`（明日へ・削除など）が行の右に出て止まり、押して選ぶ（iOS のメールと同じ）。
 *   大きく払い切ると `left`（今日やる・明日へ）をそのまま実行する。ほかを押す・スクロール・行を押すと閉じる。
 *   `leftButtons` が無ければ、左も右と同じく COMMIT_PX で `left` を実行する
 * 指に合わせて行がずれ、下から何をするかが見える。
 * 行の上では、その向きに操作があれば画面の横スワイプ（To-Do のドロワー）より先に取る。操作がない向きはそのまま画面へ渡す。
 * 長押しで行を浮かせている間（`isLiftActive`）は払わない（指を動かすのは束を運ぶ操作）。
 * 呼ぶ側は行を `relative` な箱で包み、`backdrop` を行の前に置く。払っている間は行に `swipingClass`（下が透けない地の色）を付ける
 */
export function useRowSwipe(
  rowRef: RefObject<HTMLElement | null>,
  { right, left, leftButtons }: { right?: RowSwipeAction; left?: RowSwipeAction; leftButtons?: RowSwipeAction[] },
  enabled = true,
) {
  const [side, setSide] = useState<'right' | 'left' | null>(null)
  const [armed, setArmed] = useState(false)
  /** 左のボタンを出したまま止まっている */
  const [open, setOpen] = useState(false)
  const actionsRef = useRef({ right, left, leftButtons })
  useEffect(() => {
    actionsRef.current = { right, left, leftButtons }
  })
  /** 払った直後の click（行を押した扱い）を止める */
  const suppressClickRef = useRef(false)
  /** 開いた行を外から閉じる（ボタンを押したあと・ほかを押したとき） */
  const closeRef = useRef<() => void>(() => {})

  useEffect(() => {
    const el = rowRef.current
    if (!el || !enabled) return
    let start: { x: number; y: number } | null = null
    let axis: 'x' | 'y' | null = null
    let dx = 0
    /** 払い始めたときのずれ（開いている行なら -ボタンの幅） */
    let base = 0
    let opened = false

    const revealW = () => (actionsRef.current.leftButtons?.length ?? 0) * SWIPE_BUTTON_W
    const fullPx = () => Math.max(FULL_MIN_PX, revealW() + FULL_EXTRA_PX)
    const shift = (px: number, animate: boolean) => {
      el.style.transition = animate ? 'transform 180ms var(--ease-standard)' : ''
      el.style.transform = px ? `translateX(${px}px)` : ''
    }
    const suppressNextClick = () => {
      suppressClickRef.current = true
      window.setTimeout(() => {
        suppressClickRef.current = false
      }, 400)
    }
    const reset = () => {
      start = null
      axis = null
      dx = 0
      setSide(null)
      setArmed(false)
    }

    // 開いている間: 行の外を押す・スクロールで閉じる（ボタンの上は閉じずに押させる）
    const onOutside = (e: Event) => {
      const target = e.target as Node | null
      const box = el.parentElement
      if (target && box?.contains(target) && !el.contains(target)) return
      if (target && el.contains(target)) return // 行の上は onStart で扱う
      close(true)
    }
    const close = (animate: boolean) => {
      if (!opened) return
      opened = false
      setOpen(false)
      shift(0, animate)
      reset()
      if (closeOpenRow === closeFn) closeOpenRow = null
      document.removeEventListener('touchstart', onOutside, true)
      document.removeEventListener('mousedown', onOutside, true)
      window.removeEventListener('scroll', onScroll, true)
    }
    const onScroll = () => close(true)
    const closeFn = () => close(true)
    closeRef.current = closeFn
    const openRow = () => {
      if (closeOpenRow && closeOpenRow !== closeFn) closeOpenRow()
      opened = true
      setOpen(true)
      setSide('left')
      setArmed(false)
      shift(-revealW(), true)
      closeOpenRow = closeFn
      document.addEventListener('touchstart', onOutside, true)
      document.addEventListener('mousedown', onOutside, true)
      window.addEventListener('scroll', onScroll, true)
    }

    const onStart = (e: TouchEvent) => {
      if (e.touches.length !== 1) return
      // つまみ ⠿ から始めたら払わない（並べ替えに任せる）
      if (e.target instanceof Element && e.target.closest(`[${TOUCH_GRIP_ATTR}]`)) {
        start = null
        return
      }
      const t = e.touches[0]!
      start = { x: t.clientX, y: t.clientY }
      axis = null
      base = opened ? -revealW() : 0
      dx = base
    }
    const onMove = (e: TouchEvent) => {
      if (!start || e.touches.length !== 1) return
      const t = e.touches[0]!
      const mx = t.clientX - start.x
      const my = t.clientY - start.y
      if (!axis) {
        if (Math.abs(mx) < LOCK_PX && Math.abs(my) < LOCK_PX) return
        if (isLiftActive()) {
          axis = 'y'
          return
        }
        const horizontal = Math.abs(mx) > Math.abs(my) * 1.5
        const a = actionsRef.current
        // その向きに操作がなければ行では取らない（画面の横スワイプに任せる）。開いている行は閉じる向きにも取る
        const has = opened || (mx > 0 ? !!a.right : !!a.left || !!a.leftButtons?.length)
        axis = horizontal && has ? 'x' : 'y'
        if (axis === 'y' && opened) close(true)
      }
      if (axis !== 'x') return
      e.stopPropagation()
      if (e.cancelable) e.preventDefault()
      const a = actionsRef.current
      let next = base + mx
      // 操作のない向きへは戻るだけ（行が反対へずれない）。開いている行からは右へ戻すだけ（完了には進めない）
      if (next > 0 && (!a.right || opened)) next = 0
      if (next < 0 && !a.left && !a.leftButtons?.length) next = 0
      dx = next
      shift(dx, false)
      setSide(dx > 0 ? 'right' : dx < 0 ? 'left' : opened ? 'left' : null)
      const reveal = !!a.leftButtons?.length
      setArmed(dx > 0 ? dx >= COMMIT_PX : reveal ? !!a.left && -dx >= fullPx() : -dx >= COMMIT_PX)
    }
    const onEnd = (e: TouchEvent) => {
      if (axis !== 'x') {
        // 開いている行を払わずに押したら、閉じるだけ（行を押した扱いにしない）
        if (opened && start && axis === null) {
          suppressNextClick()
          close(true)
        }
        start = null
        axis = null
        return
      }
      e.stopPropagation()
      suppressNextClick()
      const a = actionsRef.current
      if (dx > 0) {
        const commit = dx >= COMMIT_PX && a.right
        shift(0, true)
        reset()
        if (commit) {
          navigator.vibrate?.(10)
          a.right!.run()
        }
        return
      }
      if (a.leftButtons?.length) {
        if (a.left && -dx >= fullPx()) {
          close(false)
          shift(0, true)
          reset()
          navigator.vibrate?.(10)
          a.left.run()
          return
        }
        // 開いている行は少し戻しただけでも閉じる。閉じている行は OPEN_PX を越えたら開く
        const keepOpen = opened ? -dx >= revealW() - OPEN_PX : -dx >= OPEN_PX
        if (keepOpen) {
          start = null
          axis = null
          openRow()
        } else if (opened) close(true)
        else {
          shift(0, true)
          reset()
        }
        return
      }
      const commit = -dx >= COMMIT_PX && a.left
      shift(0, true)
      reset()
      if (commit) {
        navigator.vibrate?.(10)
        a.left!.run()
      }
    }
    const onCancel = () => {
      if (opened) {
        shift(-revealW(), true)
        start = null
        axis = null
        return
      }
      if (axis === 'x') shift(0, true)
      reset()
    }

    el.addEventListener('touchstart', onStart, { passive: true })
    el.addEventListener('touchmove', onMove, { passive: false })
    el.addEventListener('touchend', onEnd)
    el.addEventListener('touchcancel', onCancel)
    return () => {
      el.removeEventListener('touchstart', onStart)
      el.removeEventListener('touchmove', onMove)
      el.removeEventListener('touchend', onEnd)
      el.removeEventListener('touchcancel', onCancel)
      close(false)
      shift(0, false)
    }
  }, [rowRef, enabled])

  const reveal = side === 'left' && !!leftButtons?.length && !(armed && left)
  const action = side === 'right' ? right : side === 'left' ? left : undefined
  let backdrop: ReactNode = null
  if (reveal) {
    backdrop = (
      <div
        data-swipe-buttons
        className={`absolute inset-0 flex items-stretch justify-end overflow-hidden rounded-[inherit] ${open ? '' : 'pointer-events-none'}`}
      >
        {leftButtons!.map((b) => (
          <button
            key={b.label}
            type="button"
            tabIndex={open ? 0 : -1}
            aria-hidden={!open}
            style={{ width: SWIPE_BUTTON_W }}
            className={`flex shrink-0 flex-col items-center justify-center gap-1 text-xs font-medium transition-colors touch-manipulation ${TONE[b.tone].idle}`}
            onClick={(e) => {
              e.stopPropagation()
              closeRef.current()
              navigator.vibrate?.(10)
              b.run()
            }}
          >
            {b.icon}
            <span className="max-w-full truncate px-1">{b.label}</span>
          </button>
        ))}
      </div>
    )
  } else if (action) {
    backdrop = (
      <div
        aria-hidden
        className={`pointer-events-none absolute inset-0 flex items-center gap-2 rounded-[inherit] px-5 text-sm font-medium transition-colors
                    ${side === 'right' ? 'justify-start' : 'justify-end'} ${armed ? TONE[action.tone].armed : TONE[action.tone].idle}`}
      >
        {action.icon}
        {action.label}
      </div>
    )
  }

  return {
    backdrop,
    open,
    swipingClass: side ? 'bg-white dark:bg-zinc-900' : '',
    onClickCapture: (e: React.MouseEvent) => {
      if (!suppressClickRef.current) return
      suppressClickRef.current = false
      e.stopPropagation()
      e.preventDefault()
    },
  }
}
