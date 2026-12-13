import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { setCountedTag } from '../../lib/countTagActions'
import { useTaskStore } from '../../store/taskStore'
import { useAppTodayKey } from '../../hooks/useAppClock'
import { useDateFormat } from '../../hooks/useDateFormat'
import { countTagKey } from '../../lib/countTags'
import { countedTotals } from '../../lib/countTagTotals'
import { fromDateKey } from '../../lib/dateKey'
import { formatDuration, formatDurationShort } from '../../lib/timeGrid'
import { colorVars, recordLabelKeyHex } from '../../lib/logCategoryColors'
import { recordLabelKeyText } from '../../lib/todoColorLabels'
import { CARD_TITLE_CLASS } from '../ui/headingClass'
import { META_TEXT } from '../ui/textClass'
import { buttonClass } from '../ui/buttonClass'
import { fieldClass } from '../ui/fieldClass'
import { iconButtonClass } from '../ui/iconButtonClass'
import { tip } from '../../lib/tooltip'
import { isSubmitEnter } from '../../lib/keyboard'
import { CloseIcon, PlusIcon } from '../icons'

const COLS = 'grid grid-cols-[1fr_repeat(3,3.5rem)_2rem] items-center gap-2 md:grid-cols-[1fr_repeat(3,5.5rem)_2rem]'

/**
 * 統計の「数えているもの」（#763）。時間を数える印を付けたタグごとに、今週・今月・これまで（印を付けた日から）。
 * 1 つの記録が複数のタグに入るので合計は出さない。ここで印を付ける（タグと属するラベル）・外す
 */
export function CountedTagsCard() {
  const { t } = useTranslation()
  const df = useDateFormat()
  const tasks = useTaskStore((s) => s.tasks)
  const counted = useTaskStore((s) => s.addons.countedTags)
  const presets = useTaskStore((s) => s.timeLogTagPresets)
  const colors = useTaskStore((s) => s.logCategoryColors)
  const todayKey = useAppTodayKey()
  const rows = useMemo(() => countedTotals(tasks, counted ?? [], todayKey), [tasks, counted, todayKey])
  // 候補: To-Do のタグ（まだ数えていないもの）
  const known = useMemo(() => {
    const have = new Set((counted ?? []).map((c) => countTagKey(c.tag)))
    const out = new Map<string, string>()
    for (const x of tasks)
      for (const tag of x.tags ?? []) if (x.kind !== 'log' && !have.has(countTagKey(tag))) out.set(countTagKey(tag), tag)
    return [...out.values()].sort((a, b) => a.localeCompare(b))
  }, [tasks, counted])
  const [adding, setAdding] = useState(false)
  const [tag, setTag] = useState('')
  const [label, setLabel] = useState(presets[0] ?? '')

  const save = () => {
    if (!tag.trim()) return
    setCountedTag(tag, label)
    setTag('')
    setAdding(false)
  }

  return (
    <section aria-labelledby="counted-tags">
      <h2 id="counted-tags" className={`px-1 ${CARD_TITLE_CLASS}`}>
        {t('countedTags.title')}
      </h2>
      <p className={`mb-2 px-1 ${META_TEXT}`}>{rows.length > 0 ? t('countedTags.hint') : t('countedTags.empty')}</p>
      <div className="rounded-xl border border-zinc-200 bg-white dark:border-zinc-800 dark:bg-zinc-900">
        {rows.length > 0 && (
          <>
            <div className={`${COLS} border-b border-zinc-100 px-4 py-2 text-right dark:border-zinc-800 ${META_TEXT}`}>
              <span />
              <span>{t('labelTotals.week')}</span>
              <span>{t('labelTotals.month')}</span>
              <span>{t('labelTotals.all')}</span>
              <span />
            </div>
            <ul className="divide-y divide-zinc-100 dark:divide-zinc-800">
              {rows.map((r) => (
                <li key={r.tag} className={`${COLS} px-4 py-2.5`}>
                  <span className="min-w-0">
                    <span className="flex min-w-0 items-center gap-2">
                      <span className="truncate text-sm text-zinc-800 dark:text-zinc-200">#{r.tag}</span>
                    </span>
                    <span className={`flex items-center gap-1.5 ${META_TEXT}`}>
                      <span
                        className={`${r.label ? 'gc-dot' : 'gc-dot-none'} h-2 w-2 shrink-0 rounded-full`}
                        style={r.label ? colorVars(recordLabelKeyHex(r.label, colors)) : undefined}
                        aria-hidden
                      />
                      <span className="truncate">
                        {recordLabelKeyText(r.label, presets, colors, t)} ·{' '}
                        {t('countedTags.since', { date: df.shortDate(fromDateKey(r.since)) })}
                      </span>
                    </span>
                  </span>
                  {[r.week, r.month, r.all].map((m, i) => (
                    <span
                      key={i}
                      aria-label={m > 0 ? formatDuration(m) : undefined}
                      className="text-right text-sm tabular-nums text-zinc-600 dark:text-zinc-300"
                    >
                      {m > 0 ? formatDurationShort(m) : '—'}
                    </span>
                  ))}
                  <button
                    type="button"
                    onClick={() => setCountedTag(r.tag, null)}
                    {...tip(t('countedTags.remove', { tag: r.tag }), { name: true })}
                    className={iconButtonClass('justify-self-end')}
                  >
                    <CloseIcon className="h-4 w-4" />
                  </button>
                </li>
              ))}
            </ul>
          </>
        )}
        {adding ? (
          <div className="flex flex-wrap items-center gap-2 border-t border-zinc-100 px-4 py-3 first:border-t-0 dark:border-zinc-800">
            <input
              list="counted-tag-candidates"
              value={tag}
              onChange={(e) => setTag(e.target.value)}
              onKeyDown={(e) => isSubmitEnter(e) && save()}
              placeholder={t('countedTags.tagPlaceholder')}
              aria-label={t('countedTags.tagPlaceholder')}
              className={fieldClass({ size: 'sm' }, 'min-w-0 flex-1')}
              autoFocus
            />
            <datalist id="counted-tag-candidates">
              {known.map((k) => (
                <option key={k} value={k} />
              ))}
            </datalist>
            <select
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              aria-label={t('countedTags.labelAria')}
              className={fieldClass({ size: 'sm' })}
            >
              {presets.map((p) => (
                <option key={p} value={p}>
                  {p}
                </option>
              ))}
              <option value="">{t('labels.none')}</option>
            </select>
            <button type="button" onClick={save} disabled={!tag.trim()} className={buttonClass({ variant: 'primary', size: 'sm' })}>
              {t('countedTags.save')}
            </button>
            <button type="button" onClick={() => setAdding(false)} className={buttonClass({ variant: 'ghost', size: 'sm' })}>
              {t('common.cancel')}
            </button>
          </div>
        ) : (
          <button type="button" onClick={() => setAdding(true)} className={`${buttonClass({ variant: 'ghost', size: 'sm' })} m-2`}>
            <PlusIcon className="h-4 w-4" />
            {t('countedTags.add')}
          </button>
        )}
      </div>
    </section>
  )
}
