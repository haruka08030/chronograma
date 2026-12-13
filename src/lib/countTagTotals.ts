import { isLogTask, isSleepTask, type Task } from '../types/task'
import { isActiveTask } from './taskLifecycle'
import { minutesOfLogOnCalendarDay } from './taskTimeRange'
import { reviewPeriodDays } from './reviewPeriod'
import { fromDateKey, toDateKey } from './dateKey'
import { addDays } from 'date-fns'
import { countTagKey, type CountedTag } from './countTags'

/**
 * 時間を数えるタグの時間（#763）。統計の画面だけで使うので、起動時に読む `countTags.ts` とは分ける
 */

const isCountable = (log: Task) =>
  isLogTask(log) && !isSleepTask(log) && isActiveTask(log) && !log.parentId && !!log.startTime && !!log.endTime && !!log.dueDate

/** 記録が載っている日（日をまたぐ記録は翌日にも） */
function daysOf(log: Task): string[] {
  const next = toDateKey(addDays(fromDateKey(log.dueDate!), 1))
  return [log.dueDate!, next].filter((k) => minutesOfLogOnCalendarDay(log, k) > 0)
}

export type CountedTotal = CountedTag & { week: number; month: number; all: number }

/**
 * 数えるタグごとの今週・今月・これまで（数え始めた日から今日まで）。1 つの記録が複数のタグに入るので、タグどうしは足さない
 */
export function countedTotals(tasks: readonly Task[], counted: readonly CountedTag[], todayKey: string): CountedTotal[] {
  const today = fromDateKey(todayKey)
  const week = new Set(reviewPeriodDays('week', today).map(toDateKey))
  const month = new Set(reviewPeriodDays('month', today).map(toDateKey))
  const rows = new Map(counted.map((c) => [countTagKey(c.tag), { ...c, week: 0, month: 0, all: 0 }]))
  for (const log of tasks) {
    if (!isCountable(log) || !log.countTags?.length) continue
    for (const tag of log.countTags) {
      const row = rows.get(countTagKey(tag))
      if (!row) continue
      for (const day of daysOf(log)) {
        if (day < row.since || day > todayKey) continue
        const min = minutesOfLogOnCalendarDay(log, day)
        row.all += min
        if (week.has(day)) row.week += min
        if (month.has(day)) row.month += min
      }
    }
  }
  return [...rows.values()]
}

/**
 * そのラベルの「分けていない」記録（#763）: そのラベルに数えるタグがあるとき、いちばん早い数え始めた日から今日までの、
 * そのラベルの記録のうち、そのラベルの数えるタグが 1 つも付いていないもの。新しい順の id と時間（分）
 */
export function unsplitLogs(
  tasks: readonly Task[],
  counted: readonly CountedTag[],
  label: string,
  labelOf: (log: Task) => string,
  todayKey: string,
): { ids: string[]; minutes: number } {
  const mine = counted.filter((c) => c.label === label)
  if (mine.length === 0) return { ids: [], minutes: 0 }
  const since = mine.map((c) => c.since).sort()[0]!
  const keys = new Set(mine.map((c) => countTagKey(c.tag)))
  const hits: Task[] = []
  let minutes = 0
  for (const log of tasks) {
    if (!isCountable(log) || labelOf(log) !== label) continue
    if (log.countTags?.some((t) => keys.has(countTagKey(t)))) continue
    const m = daysOf(log)
      .filter((d) => d >= since && d <= todayKey)
      .reduce((a, d) => a + minutesOfLogOnCalendarDay(log, d), 0)
    if (m === 0) continue
    minutes += m
    hits.push(log)
  }
  hits.sort((a, b) => `${b.dueDate} ${b.startTime}`.localeCompare(`${a.dueDate} ${a.startTime}`))
  return { ids: hits.map((x) => x.id), minutes }
}
