import { isLogTask, isSleepTask, type Task } from '../types/task'
import { isActiveTask } from './taskLifecycle'
import { minutesOfLogOnCalendarDay, taskWallInterval } from './taskTimeRange'
import { reviewPeriodDays } from './reviewPeriod'
import { fromDateKey, toDateKey } from './dateKey'
import { addDays } from 'date-fns'

/** ラベルごとに積み上がった時間（#762）。ラベルの鍵（`recordLabelKey`、ラベルなしは空文字）→ 今週・今月・これまで（分） */
export type LabelTotal = { key: string; week: number; month: number; all: number }

/** 記録が載っている日（日をまたぐ記録は翌日にも） */
function daysOf(log: Task): string[] {
  if (!log.dueDate) return []
  const iv = taskWallInterval(log)
  if (!iv) return []
  const next = toDateKey(addDays(fromDateKey(log.dueDate), 1))
  return [log.dueDate, next].filter((k) => minutesOfLogOnCalendarDay(log, k) > 0)
}

/**
 * 記録の時間をラベルごとに、今週・今月・これまでで足す（今日まで）。どの記録にもラベルが 1 つ（無ければラベルなし）なので、
 * 足すと記録の時間の合計になる（漏れも重なりも無い）。睡眠・サブの記録・消した記録は入れない。これまでの多い順
 */
export function labelTotals(tasks: readonly Task[], labelOf: (log: Task) => string, todayKey: string): LabelTotal[] {
  const today = fromDateKey(todayKey)
  const week = new Set(reviewPeriodDays('week', today).map(toDateKey))
  const month = new Set(reviewPeriodDays('month', today).map(toDateKey))
  const out = new Map<string, LabelTotal>()
  for (const log of tasks) {
    if (!isLogTask(log) || isSleepTask(log) || !isActiveTask(log) || log.parentId || !log.startTime || !log.endTime) continue
    const key = labelOf(log)
    for (const day of daysOf(log)) {
      if (day > todayKey) continue
      const min = minutesOfLogOnCalendarDay(log, day)
      const row = out.get(key) ?? { key, week: 0, month: 0, all: 0 }
      row.all += min
      if (week.has(day)) row.week += min
      if (month.has(day)) row.month += min
      out.set(key, row)
    }
  }
  return [...out.values()].filter((r) => r.all > 0).sort((a, b) => b.all - a.all || a.key.localeCompare(b.key))
}
