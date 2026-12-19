import { useId, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'
import { useDismiss } from '../hooks/useDismiss'
import { POPOVER_PANEL } from './ui/surface'
import { DatePickerBody } from './DatePickerBody'
import { useFocusBackOnClose } from '../hooks/useFocusBackOnClose'
import { useExitGhost } from '../hooks/useExitGhost'
import { useFitInViewport } from '../hooks/useFitInViewport'
import { useDateFormat } from '../hooks/useDateFormat'
import { isPartialDateInput, parseDateInput } from '../lib/parseDateInput'
import { isSubmitEnter } from '../lib/keyboard'
import { fieldClass } from './ui/fieldClass'

type TriggerArgs = {
  open: boolean
  toggle: () => void
  value: string | null
}

type DueDatePopoverProps = {
  /** `yyyy-MM-dd` 形式。未設定は null。 */
  value: string | null
  onChange: (value: string | null) => void
  /** ポップオーバーの水平アライン。 */
  align?: 'left' | 'right'
  /** トリガー部分のラッパー（`position: relative` の親）に付与する class。 */
  wrapperClassName?: string
  trigger: (args: TriggerArgs) => ReactNode
  /**
   * 期限（due）か予定日（scheduled）か、空にできない日付（date: 記録の日付など）か。
   * 見出しと「〜なし」ボタンが変わる（date には「〜なし」が無い）。
   */
  kind?: 'due' | 'scheduled' | 'date'
  /** これより前の日は選べない（`yyyy-MM-dd`。終了日の下限など） */
  min?: string
  /** これより後の日は選べない（`yyyy-MM-dd`） */
  max?: string
}

/** Google カレンダー（Web）風の日付ピッカー・ポップオーバー（期限・予定日・記録の日付で共通）。 */
export function DueDatePopover({
  value,
  onChange,
  align = 'right',
  wrapperClassName = 'relative',
  trigger,
  kind = 'due',
  min,
  max,
}: DueDatePopoverProps) {
  const { t } = useTranslation()

  const [open, setOpen] = useState(false)

  // ref ではなく state で持つ（描画中に渡す toggle から読むため）
  const [wrapperEl, setWrapperEl] = useState<HTMLDivElement | null>(null)
  const panelRef = useRef<HTMLDivElement>(null)
  const exitRef = useExitGhost(panelRef)
  const dialogId = useId()

  useDismiss({ open, onClose: () => setOpen(false), inside: [panelRef, wrapperEl] })

  // 閉じたら（選んだ・Esc）開いた欄にフォーカスを戻す（パネルは body 直下なので、消えると BODY に落ちる）
  useFocusBackOnClose(open, () => wrapperEl?.querySelector<HTMLElement>('button, [tabindex]'))

  /**
   * 画面に固定して body 直下に出す。ダイアログやスクロールする欄の中でも切れない。
   * 下に入らなければ上、どちらにも入らなければ画面の中に寄せてパネルの中でスクロール。周りがスクロールしたら欄に付いていく
   */
  useFitInViewport(panelRef, {
    anchor: () => wrapperEl?.getBoundingClientRect() ?? null,
    placement: 'below',
    align: align === 'right' ? 'end' : 'start',
    disabled: !open,
  })

  /** 上の欄に打って読んだ日（カレンダーで縁を付けて示す） */
  const [preview, setPreview] = useState<string | null>(null)
  const toggle = () => {
    setPreview(null)
    setOpen((o) => !o)
  }

  const pick = (key: string | null) => {
    onChange(key)
    setOpen(false)
  }

  return (
    // eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-static-element-interactions -- 外へクリックを伝えないだけ（押して何かする部品ではない）
    <div ref={setWrapperEl} className={wrapperClassName} onClick={(e) => e.stopPropagation()}>
      {trigger({ open, toggle, value })}

      {open &&
        createPortal(
          // eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-noninteractive-element-interactions -- 外へクリックを伝えないだけ（押して何かする部品ではない）
          <div
            ref={exitRef}
            id={dialogId}
            // 開いている予定カードなどからは「内側」（押しても閉じない）
            data-popover-keep
            onClick={(e) => e.stopPropagation()}
            role="dialog"
            aria-label={t(
              kind === 'scheduled' ? 'dueDatePicker.scheduledTitle' : kind === 'date' ? 'dueDatePicker.dateTitle' : 'dueDatePicker.title',
            )}
            className={`fixed z-[90] w-[272px] p-3 ${POPOVER_PANEL}`}
          >
            <DateTypeField min={min} max={max} onPick={pick} onPreview={setPreview} />
            <DatePickerBody value={value} min={min} max={max} kind={kind} onPick={pick} autoFocus preview={preview} />
          </div>,
          document.body,
        )}
    </div>
  )
}

/**
 * 日付のポップオーバーの上の、日付を打つ欄（#798）。12/25・12月25日・2027/1/5・明日・金曜・来週金曜・tomorrow などを読み
 * （`parseDateInput`）、読んだ日をカレンダーで示して Enter で決める。読めない間は知らせる
 */
function DateTypeField({
  min,
  max,
  onPick,
  onPreview,
}: {
  min?: string
  max?: string
  onPick: (key: string) => void
  onPreview: (key: string | null) => void
}) {
  const { t, i18n } = useTranslation()
  const df = useDateFormat()
  const [text, setText] = useState('')
  const parsed = text.trim() ? parseDateInput(text, (i18n.resolvedLanguage ?? 'ja').startsWith('ja')) : null
  const outOfRange = parsed != null && ((min != null && parsed < min) || (max != null && parsed > max))
  const unreadable = text.trim() !== '' && parsed === null && !isPartialDateInput(text)
  return (
    <div className="mb-2">
      <input
        type="text"
        value={text}
        aria-label={t('dueDatePicker.type')}
        aria-invalid={unreadable || outOfRange || undefined}
        placeholder={t('dueDatePicker.typePlaceholder')}
        onChange={(e) => {
          setText(e.target.value)
          const next = e.target.value.trim() ? parseDateInput(e.target.value, (i18n.resolvedLanguage ?? 'ja').startsWith('ja')) : null
          onPreview(next)
        }}
        onKeyDown={(e) => {
          if (!isSubmitEnter(e)) return
          e.preventDefault()
          if (parsed && !outOfRange) onPick(parsed)
        }}
        className={fieldClass({ size: 'sm' }, 'w-full')}
      />
      {(parsed || unreadable) && (
        <p
          role="status"
          className={`mt-1 px-1 text-xs ${unreadable || outOfRange ? 'text-red-600 dark:text-red-400' : 'text-zinc-500 dark:text-zinc-400'}`}
        >
          {unreadable
            ? t('dueDatePicker.unreadable')
            : outOfRange
              ? t('dueDatePicker.outOfRange', { date: df.fullDate(parsed!) })
              : t('dueDatePicker.readAs', { date: df.fullDate(parsed!) })}
        </p>
      )}
    </div>
  )
}
