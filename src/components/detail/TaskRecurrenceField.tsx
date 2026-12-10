import { useTranslation } from 'react-i18next'
import { useTaskStore } from '../../store/taskStore'
import { nextOccurrence } from '../../store/taskRecurrence'
import type { Recurrence, Task } from '../../types/task'
import { recurrenceBaseOf, recurrenceWithout } from '../../lib/recurrence'
import { useAppTodayKey } from '../../hooks/useAppClock'
import { useDateFormat } from '../../hooks/useDateFormat'
import { DateField } from '../DateField'
import { RepeatWeekdays } from '../RepeatWeekdays'
import { CloseIcon, RepeatIcon } from '../icons'
import { buttonClass } from '../ui/buttonClass'
import { fieldClass } from '../ui/fieldClass'
import { iconButtonClass } from '../ui/iconButtonClass'
import { sectionLabelClass } from '../ui/sectionLabelClass'
import { tip } from '../../lib/tooltip'

const RECURRENCE_TYPES: (Recurrence['type'] | 'none')[] = ['none', 'daily', 'weekly', 'monthly', 'yearly']

/**
 * To-Do の繰り返し（完了すると次の回を作る）。習慣とは別の「毎週の課題」など。日付が無くても出す（#739）。
 * - 締切から数え、無ければ実行日から。どちらも無いときに選ぶと実行日を今日にする
 * - 毎週は曜日を選べる（Google カレンダーのカスタムの繰り返しと同じ）。既定は基準の日の曜日
 * - 終わりの日（任意）と、「この回だけ飛ばす」（次の回があるときだけ。押すと行が次の回の日付になる）
 */
export function TaskRecurrenceField({ task }: { task: Task }) {
  const { t } = useTranslation()
  const df = useDateFormat()
  const todayKey = useAppTodayKey()
  const updateTask = useTaskStore((s) => s.updateTask)
  const skipRecurrence = useTaskStore((s) => s.skipRecurrence)
  const { recurrence } = task
  const base = recurrenceBaseOf(task)
  const next = task.completed ? null : nextOccurrence(task)
  const id = `recurrence-${task.id}`

  const pickType = (val: Recurrence['type'] | 'none') => {
    if (val === 'none') return updateTask(task.id, { recurrence: null })
    const until = recurrence?.until
    const rule: Recurrence = { type: val, interval: recurrence?.interval ?? 1, ...(until ? { until } : {}) }
    if (task.dueDate) return updateTask(task.id, { recurrence: rule })
    const from = task.scheduledDate ?? todayKey
    updateTask(task.id, { recurrence: { ...rule, baseDate: from }, ...(task.scheduledDate ? {} : { scheduledDate: from }) })
  }

  return (
    <div>
      <label className={sectionLabelClass('field', 'mb-2 block')} htmlFor={id}>
        {t('taskDetail.recurrence')}
      </label>
      <div className="flex items-center gap-1.5 text-sm text-zinc-700 dark:text-zinc-300">
        <RepeatIcon className={`h-4 w-4 shrink-0 ${recurrence ? 'text-zinc-600 dark:text-zinc-300' : 'text-zinc-400'}`} />
        <select
          id={id}
          value={recurrence?.type ?? 'none'}
          onChange={(e) => pickType(e.target.value as Recurrence['type'] | 'none')}
          className={fieldClass({ size: 'sm' })}
        >
          {RECURRENCE_TYPES.map((r) => (
            <option key={r} value={r}>
              {r === 'none' ? t('taskDetail.recurrenceNone') : t(`taskDetail.recurrenceIntervals.${r}`)}
            </option>
          ))}
        </select>
        {recurrence && (
          <>
            <input
              type="number"
              min={1}
              aria-label={t('taskDetail.recurrenceEvery')}
              value={recurrence.interval}
              onChange={(e) => {
                const interval = Math.max(1, parseInt(e.target.value) || 1)
                updateTask(task.id, { recurrence: { ...recurrence, interval } })
              }}
              className={fieldClass({ size: 'sm' }, 'w-14 text-center')}
            />
            <span>{t(`taskDetail.recurrenceTypes.${recurrence.type}`)}</span>
          </>
        )}
      </div>
      {recurrence && base && (
        <div className="mt-2 space-y-2 pl-5">
          {recurrence.type === 'weekly' && (
            <RepeatWeekdays recurrence={recurrence} base={base} onChange={(r) => updateTask(task.id, { recurrence: r })} />
          )}
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <span className={sectionLabelClass('field')}>{t('eventSeries.untilLabel')}</span>
            <DateField
              value={recurrence.until ?? null}
              min={base}
              onChange={(until) => updateTask(task.id, { recurrence: { ...recurrence, until } })}
              ariaLabel={t('eventSeries.untilLabel')}
              placeholder={t('taskDetail.recurrenceNoEnd')}
              inline
              className={fieldClass({ size: 'sm' })}
            />
            {recurrence.until && (
              <button
                type="button"
                onClick={() => updateTask(task.id, { recurrence: recurrenceWithout(recurrence, 'until') })}
                {...tip(t('taskDetail.recurrenceClearEnd'), { name: true })}
                className={iconButtonClass()}
              >
                <CloseIcon className="h-4 w-4" />
              </button>
            )}
          </div>
          {next && (
            <button
              type="button"
              onClick={() =>
                skipRecurrence(task.id, {
                  key: 'undo.occurrenceSkipped',
                  params: { title: task.title, date: df.monthDayWeekday(next.key) },
                })
              }
              className={buttonClass({ variant: 'secondary', size: 'sm' })}
            >
              {t('common.withNote', {
                title: t('taskDetail.skipOccurrence'),
                note: t('taskDetail.nextOccurrence', { date: df.monthDayWeekday(next.key) }),
              })}
            </button>
          )}
        </div>
      )}
    </div>
  )
}
