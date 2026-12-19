import { useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'
import { formatDuration } from '../lib/timeGrid'
import { isPartialClockInput, parseClockInput } from '../lib/clockTime'
import { isSubmitEnter } from '../lib/keyboard'
import { useDismiss } from '../hooks/useDismiss'
import { FLOATING_SURFACE, MENU_ROW_HOVER, MENU_ROW_PRESS } from './ui/surface'
import { SheetBackdrop } from './ui/SheetBackdrop'
import { buttonClass } from './ui/buttonClass'
import { fieldClass } from './ui/fieldClass'

export interface TimePickerOption {
  time: string
  /** 開始からの長さ（分）。終わりの欄だけ */
  minutes: number | null
}

/**
 * スマホの時刻の欄を押したときの下からのシート（#796）。欄の上に候補を浮かせると題名・日付・隣の欄を隠し、
 * キーボードで数行しか見えなくなるので、キーボードを出さずにシートで選ぶ。
 * - 見出しに何の欄か（開始・終了）と今の値。終わりの欄は「17:00 から」
 * - 候補は今の値（無ければ既定）を真ん中に、押したら決まって閉じる。終わりの欄は長さつき
 * - 上の欄に打って決めることもできる（そのときだけキーボード。読む形は `parseClockInput`）
 * 予定のカード（下からのシート）の上に重ねるので、層はメニューと同じ高さ
 */
export default function TimePickerSheet({
  label,
  value,
  from,
  options,
  initialIndex,
  onPick,
  onClose,
}: {
  label: string
  value: string
  /** 終わりの欄の開始（見出しに「◯◯ から」） */
  from?: string
  options: TimePickerOption[]
  initialIndex: number
  onPick: (time: string) => void
  onClose: () => void
}) {
  const { t } = useTranslation()
  const panelRef = useRef<HTMLDivElement>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const [typed, setTyped] = useState('')
  const [error, setError] = useState(false)
  useDismiss({ open: true, onClose, inside: [panelRef], swallow: true })

  // 開いたら今の行を真ん中に
  useLayoutEffect(() => {
    const list = listRef.current
    const node = list?.querySelector<HTMLElement>(`[data-index="${initialIndex}"]`)
    if (list && node) list.scrollTop = node.offsetTop - (list.clientHeight - node.offsetHeight) / 2
  }, [initialIndex])

  const submitTyped = () => {
    const parsed = parseClockInput(typed)
    if (!parsed) {
      setError(typed.trim() !== '')
      return
    }
    onPick(parsed)
  }
  const unreadable = error || (typed.trim() !== '' && parseClockInput(typed) === null && !isPartialClockInput(typed))

  return createPortal(
    <>
      <SheetBackdrop layer="below-menu" />
      <div
        ref={panelRef}
        role="dialog"
        aria-label={label}
        data-popover-keep
        className={`animate-sheet-in fixed inset-x-0 bottom-0 z-[70] flex max-h-[70dvh] flex-col rounded-t-2xl px-3 pt-2 shadow-2xl outline-none ${FLOATING_SURFACE} pb-[calc(0.75rem+env(safe-area-inset-bottom))]`}
      >
        <div className="mx-auto mb-2 h-1 w-10 shrink-0 rounded-full bg-zinc-300 dark:bg-zinc-600" aria-hidden />
        <div className="flex shrink-0 items-baseline gap-2 px-1">
          <span className="text-sm font-semibold text-zinc-800 dark:text-zinc-100">{label}</span>
          <span className="text-lg font-semibold tabular-nums text-zinc-900 dark:text-zinc-50">{value || '--:--'}</span>
          {from && <span className="text-xs text-zinc-500 dark:text-zinc-400">{t('timeInput.from', { time: from })}</span>}
        </div>
        <form
          className="mt-2 flex shrink-0 items-center gap-2 px-1"
          onSubmit={(e) => {
            e.preventDefault()
            submitTyped()
          }}
        >
          <input
            type="text"
            inputMode="text"
            enterKeyHint="done"
            value={typed}
            aria-label={t('timeInput.type')}
            aria-invalid={unreadable || undefined}
            placeholder={t('timeInput.typePlaceholder')}
            onChange={(e) => {
              setTyped(e.target.value)
              setError(false)
            }}
            onKeyDown={(e) => {
              if (isSubmitEnter(e)) {
                e.preventDefault()
                submitTyped()
              }
            }}
            className={fieldClass({ size: 'sm' }, 'min-w-0 flex-1 text-base')}
          />
          <button type="submit" disabled={typed.trim() === ''} className={buttonClass({ variant: 'primary', size: 'sm' })}>
            {t('timeInput.set')}
          </button>
        </form>
        {unreadable && (
          <p role="status" className="mt-1 shrink-0 px-1 text-xs text-red-600 dark:text-red-400">
            {t('timeInput.unreadable')}
          </p>
        )}
        <div ref={listRef} role="listbox" aria-label={label} className="relative mt-2 min-h-0 flex-1 overflow-y-auto overscroll-contain">
          {options.map(({ time, minutes }, i) => {
            const selected = time === value
            return (
              <button
                key={time}
                type="button"
                data-index={i}
                role="option"
                aria-selected={selected}
                onClick={() => onPick(time)}
                className={`flex w-full items-center justify-between rounded-md px-3 py-2.5 text-left text-base ${MENU_ROW_HOVER} ${MENU_ROW_PRESS} ${
                  selected ? 'bg-zinc-100 font-medium text-zinc-900 dark:bg-zinc-700 dark:text-zinc-50' : 'text-zinc-700 dark:text-zinc-200'
                }`}
              >
                <span className="tabular-nums">
                  {time}
                  {minutes != null && <span className="ml-2 text-sm text-zinc-400 dark:text-zinc-500">{formatDuration(minutes)}</span>}
                </span>
                <span className={`text-sm ${selected ? 'opacity-100' : 'opacity-0'}`}>✓</span>
              </button>
            )
          })}
        </div>
      </div>
    </>,
    document.body,
  )
}
