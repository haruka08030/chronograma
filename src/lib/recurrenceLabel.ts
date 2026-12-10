import type { TFunction } from 'i18next'
import type { Recurrence } from '../types/task'
import { recurrenceWeekdays } from './recurrence'

const WORKDAYS = '1,2,3,4,5'

/**
 * 繰り返しの説明（「毎週 月・水」「2週ごと 金」「平日」「毎月」）。
 * `untilText`（読める形の終わりの日）があれば後ろに「（12月20日 まで）」。曜日の名前と区切りは習慣の曜日と同じ（`habits.weekdays` / `habits.weekdaySeparator`）
 */
export function recurrenceLabel(t: TFunction, recurrence: Recurrence, base: string | null, untilText?: string | null): string {
  const label = repeatLabel(t, recurrence, base)
  return untilText ? t('common.withNote', { title: label, note: t('records.untilDate', { date: untilText }) }) : label
}

function repeatLabel(t: TFunction, recurrence: Recurrence, base: string | null): string {
  const { type, interval } = recurrence
  const repeat =
    interval === 1 ? t(`taskDetail.recurrenceIntervals.${type}`) : t(`taskDetail.recurrenceSummary.${type}`, { count: interval })
  const days = recurrenceWeekdays(recurrence, base)
  if (days.length === 0) return repeat
  if (interval === 1 && days.join(',') === WORKDAYS) return t('taskDetail.recurrenceSummary.everyWorkday')
  const names = t('habits.weekdays', { returnObjects: true }) as string[]
  return t('taskDetail.recurrenceSummary.withDays', {
    repeat,
    days: days.map((d) => names[d - 1]).join(t('habits.weekdaySeparator')),
  })
}
