import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useTaskStore } from '../store/taskStore'
import { useAppTodayKey } from '../hooks/useAppClock'
import { labelTotals } from '../lib/labelTotals'
import { colorVars, recordLabelKey, recordLabelKeyHex } from '../lib/logCategoryColors'
import { recordLabelKeyText } from '../lib/todoColorLabels'
import { isUnlabeledLog } from '../lib/logCategory'
import { formatDuration, formatDurationShort } from '../lib/timeGrid'
import { CARD_TITLE_CLASS } from './ui/headingClass'
import { META_TEXT } from './ui/textClass'
import { MENU_ROW_HOVER } from './ui/surface'
import { UntaggedLogList } from './UntaggedLogList'
import { CountTagLogList } from './counted/CountTagLogList'
import { unsplitLogs } from '../lib/countTagTotals'
import { tip } from '../lib/tooltip'

/**
 * 統計の「ラベルごとの時間」（#762）。勉強・開発のような大きな分け方を、今週・今月・これまでで積み上げて見る。
 * どの記録にもラベルが 1 つ付くので漏れなく数えられる。「ラベルなし」の行を押すと、その場でラベルを付ける一覧（`UntaggedLogList`）
 */
export function LabelTotalsCard() {
  const { t } = useTranslation()
  const tasks = useTaskStore((s) => s.tasks)
  const presets = useTaskStore((s) => s.timeLogTagPresets)
  const colors = useTaskStore((s) => s.logCategoryColors)
  const todayKey = useAppTodayKey()
  const rows = useMemo(
    () => labelTotals(tasks, (log) => recordLabelKey(log, presets, colors), todayKey),
    [tasks, presets, colors, todayKey],
  )
  // ラベルなしの一覧は開いたときの記録で固定する（付けた行が見えたまま残る）
  const [untagged, setUntagged] = useState<string[] | null>(null)
  if (rows.length === 0) return null

  const toggleUntagged = () =>
    setUntagged((cur) =>
      cur
        ? null
        : tasks
            .filter(isUnlabeledLog)
            .sort((a, b) => `${b.dueDate ?? ''} ${b.startTime ?? ''}`.localeCompare(`${a.dueDate ?? ''} ${a.startTime ?? ''}`))
            .map((x) => x.id),
    )

  return (
    <section aria-labelledby="label-totals">
      <h2 id="label-totals" className={`mb-2 px-1 ${CARD_TITLE_CLASS}`}>
        {t('labelTotals.title')}
      </h2>
      <div className="rounded-xl border border-zinc-200 bg-white dark:border-zinc-800 dark:bg-zinc-900">
        <div
          className={`grid grid-cols-[1fr_repeat(3,3.5rem)] md:grid-cols-[1fr_repeat(3,5.5rem)] gap-2 border-b border-zinc-100 px-4 py-2 text-right dark:border-zinc-800 ${META_TEXT}`}
        >
          <span />
          <span>{t('labelTotals.week')}</span>
          <span>{t('labelTotals.month')}</span>
          <span>{t('labelTotals.all')}</span>
        </div>
        <ul className="divide-y divide-zinc-100 dark:divide-zinc-800">
          {rows.map((r) => {
            const name = recordLabelKeyText(r.key, presets, colors, t)
            const cells = (
              <>
                <span className="flex min-w-0 items-center gap-2 text-left">
                  <span
                    className={`${r.key ? 'gc-dot' : 'gc-dot-none'} h-2.5 w-2.5 shrink-0 rounded-full`}
                    style={r.key ? colorVars(recordLabelKeyHex(r.key, colors)) : undefined}
                    aria-hidden
                  />
                  <span className="truncate text-sm text-zinc-800 dark:text-zinc-200">{name}</span>
                </span>
                {/* 狭い幅でも名前が読めるよう、数字は週の見出しの空きと同じ短い形（「3h45」）。読み上げは長い形 */}
                {[r.week, r.month, r.all].map((m, i) => (
                  <span
                    key={i}
                    aria-label={m > 0 ? formatDuration(m) : undefined}
                    className="text-right text-sm tabular-nums text-zinc-600 dark:text-zinc-300"
                  >
                    {m > 0 ? formatDurationShort(m) : '—'}
                  </span>
                ))}
              </>
            )
            const grid = 'grid w-full grid-cols-[1fr_repeat(3,3.5rem)] md:grid-cols-[1fr_repeat(3,5.5rem)] items-center gap-2 px-4 py-2.5'
            return (
              <li key={r.key}>
                {r.key ? (
                  <>
                    <div className={grid}>{cells}</div>
                    <UnsplitRow label={r.key} />
                  </>
                ) : (
                  // ラベルなしは押すとその場で付ける一覧（数を減らす道）
                  <>
                    <button
                      type="button"
                      aria-expanded={untagged !== null}
                      onClick={toggleUntagged}
                      className={`${grid} ${MENU_ROW_HOVER}`}
                    >
                      {cells}
                    </button>
                    {untagged && (
                      <div className="px-4 pb-3">
                        <p className={`mb-1 ${META_TEXT}`}>{t('labelTotals.untaggedHint')}</p>
                        <UntaggedLogList ids={untagged} showDate />
                      </div>
                    )}
                  </>
                )}
              </li>
            )
          })}
        </ul>
      </div>
    </section>
  )
}

/**
 * そのラベルに数えるタグがあるとき、ラベルの行の下に「分けていない N 分」（#763）。押すと、そのラベルの記録のうち
 * 数えるタグの付いていないものを並べ、行ごとのチップでその場で付ける
 */
function UnsplitRow({ label }: { label: string }) {
  const { t } = useTranslation()
  const tasks = useTaskStore((s) => s.tasks)
  const counted = useTaskStore((s) => s.addons.countedTags)
  const presets = useTaskStore((s) => s.timeLogTagPresets)
  const colors = useTaskStore((s) => s.logCategoryColors)
  const todayKey = useAppTodayKey()
  const unsplit = useMemo(
    () => unsplitLogs(tasks, counted ?? [], label, (log) => recordLabelKey(log, presets, colors), todayKey),
    [tasks, counted, label, presets, colors, todayKey],
  )
  // 開いたときの記録で固定する（付けた行も残る）
  const [open, setOpen] = useState<string[] | null>(null)
  if (unsplit.minutes === 0 && !open) return null
  return (
    <div className="px-4 pb-2">
      <button
        type="button"
        aria-expanded={open !== null}
        onClick={() => setOpen((cur) => (cur ? null : unsplit.ids))}
        {...tip(t('countedTags.unsplitHint'))}
        className={`ml-4.5 rounded-md px-1.5 py-0.5 text-xs tabular-nums text-zinc-500 underline-offset-2 hover:underline dark:text-zinc-400 ${MENU_ROW_HOVER}`}
      >
        {t('countedTags.unsplit', { time: formatDuration(unsplit.minutes) })}
      </button>
      {open && <CountTagLogList ids={open} label={label} />}
    </div>
  )
}
