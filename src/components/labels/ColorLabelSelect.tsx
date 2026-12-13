import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useDismiss } from '../../hooks/useDismiss'
import { ColorPalette } from './ColorPalette'
import { CaretDownIcon } from '../icons'
import { colorVars } from '../../lib/logCategoryColors'
import { chipClass } from '../ui/chipClass'

/**
 * 色＝ラベルのチップと、押すと開く色の一覧（`ColorLabelPicker` の見た目の部分）。
 * タスクに付いていない色（よく入れる予定の登録など）もこれで選ぶ
 */
export function ColorLabelSelect({
  current,
  currentText,
  onChoose,
  defaultLabel,
  defaultHex,
  compact,
  label: rowLabel,
  chips,
}: {
  current: string | null
  currentText: string
  onChoose: (hex: string | null) => void
  defaultLabel: string
  defaultHex: string
  compact?: boolean
  label?: string
  /**
   * 1 回押せば選べるよく使うラベル（記録のラベル、#750）。選んだチップはその色の縁。もう一度押すとラベルなし。
   * 今のラベルがチップの中にあれば、一覧を開くボタンは「ほか」になる
   */
  chips?: readonly { name: string; hex: string }[]
}) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)

  // ラベル編集・色選択のダイアログ（body 直下・data-popover-keep）の中は「内側」
  useDismiss({ open, onClose: () => setOpen(false), inside: [ref] })
  useEffect(() => {
    // カードの下のほうで開いたとき、色の一覧が隠れないように見える位置まで送る
    if (open) ref.current?.scrollIntoView?.({ block: 'nearest' })
  }, [open])

  const inChips = !!current && !!chips?.some((c) => c.hex.toUpperCase() === current.toUpperCase())
  const choose = (hex: string | null) => {
    onChoose(hex)
    setOpen(false)
  }

  return (
    <div ref={ref}>
      <div className={`flex items-center ${chips ? 'flex-wrap gap-1.5' : 'gap-3'}`}>
        {rowLabel && <span className="shrink-0 text-xs text-zinc-500 dark:text-zinc-400">{rowLabel}</span>}
        {chips?.map((c) => {
          const on = current?.toUpperCase() === c.hex.toUpperCase()
          return (
            <button
              key={c.name}
              type="button"
              aria-pressed={on}
              onClick={() => choose(on ? null : c.hex)}
              style={on ? colorVars(c.hex) : undefined}
              className={chipClass(
                { variant: 'outline', size: compact ? 'sm' : 'md', selected: on },
                'min-h-9 max-w-[9rem] gap-1.5 md:min-h-7',
              )}
            >
              <span className="gc-dot h-2 w-2 shrink-0 rounded-full" style={colorVars(c.hex)} aria-hidden />
              <span className="truncate">{c.name}</span>
            </button>
          )
        })}
        {/* 縁つきのチップにして、押せることが一目で分かるようにする */}
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          aria-expanded={open}
          aria-label={t('labels.pickerAria')}
          className={`inline-flex items-center gap-2 rounded-full border border-zinc-200 text-zinc-700 transition-colors hover:bg-zinc-50 dark:border-zinc-600 dark:text-zinc-200 dark:hover:bg-zinc-700/60 ${compact ? 'px-2.5 py-1 text-xs' : 'px-3 py-1.5 text-sm'}`}
        >
          {inChips ? (
            <span>{t('labels.otherLabels')}</span>
          ) : (
            <>
              <span className="gc-dot h-3.5 w-3.5 shrink-0 rounded-full" style={colorVars(current ?? defaultHex)} aria-hidden />
              <span>{currentText}</span>
            </>
          )}
          <CaretDownIcon className="h-3 w-3 text-zinc-500" />
        </button>
      </div>

      {open && (
        <div className="mt-2">
          <ColorPalette
            selectedHex={current}
            onChoose={choose}
            onDefault={() => choose(null)}
            defaultLabel={defaultLabel}
            defaultHex={defaultHex}
            fill={compact}
          />
        </div>
      )}
    </div>
  )
}
