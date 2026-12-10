import type { Recurrence, Task } from '../types/task'
import { fromDateKey } from './dateKey'

/** ISO の曜日（1=月 … 7=日） */
export function isoWeekday(d: Date): number {
  return d.getDay() === 0 ? 7 : d.getDay()
}

/** 曜日の配列を読む（1〜7 の整数だけ、重複なし、月曜から順）。空・不正なら undefined */
export function readRecurrenceWeekdays(v: unknown): number[] | undefined {
  if (!Array.isArray(v)) return undefined
  const days = [...new Set(v.filter((d): d is number => Number.isInteger(d) && d >= 1 && d <= 7))].sort((a, b) => a - b)
  return days.length > 0 ? days : undefined
}

const readDateKey = (v: unknown): string | undefined =>
  typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(fromDateKey(v).getTime()) ? v : undefined

/**
 * 繰り返しを数える基準の日: 締切、無ければこの回の元の日（`baseDate`）、無ければ実行日。どれも無ければ null（繰り返せない）
 */
export function recurrenceBaseOf(task: Pick<Task, 'dueDate' | 'scheduledDate' | 'recurrence'>): string | null {
  return task.dueDate ?? (task.scheduledDate ? (task.recurrence?.baseDate ?? task.scheduledDate) : null)
}

/** 任意の項目を 1 つ外した繰り返し */
export function recurrenceWithout(recurrence: Recurrence, key: 'weekdays' | 'monthDay' | 'until' | 'baseDate'): Recurrence {
  const out = { ...recurrence }
  delete out[key]
  return out
}

/** 実行日で回る繰り返しを `date` から数え直す（毎月・毎年の元の日も忘れる） */
export function rebased(recurrence: Recurrence, date: string): Recurrence {
  return { ...recurrenceWithout(recurrence, 'monthDay'), baseDate: date }
}

/** 同期・バックアップの JSON から繰り返しを組み立てる。曜日は毎週のときだけ持つ */
export function buildRecurrence(type: Recurrence['type'], interval: number, raw: Record<string, unknown> = {}): Recurrence {
  const { weekdays: rawWeekdays, monthDay: rawMonthDay } = raw
  const until = readDateKey(raw.until)
  const baseDate = readDateKey(raw.baseDate)
  const weekdays = type === 'weekly' ? readRecurrenceWeekdays(rawWeekdays) : undefined
  const monthDay =
    (type === 'monthly' || type === 'yearly') &&
    typeof rawMonthDay === 'number' &&
    Number.isInteger(rawMonthDay) &&
    rawMonthDay >= 1 &&
    rawMonthDay <= 31
      ? rawMonthDay
      : undefined
  return {
    type,
    interval,
    ...(weekdays ? { weekdays } : {}),
    ...(monthDay ? { monthDay } : {}),
    ...(until ? { until } : {}),
    ...(baseDate ? { baseDate } : {}),
  }
}

/**
 * 毎週の繰り返しで回る曜日（月曜から順）。曜日の指定が無ければ基準の日（`recurrenceBaseOf`）の曜日だけ。
 * 毎週以外、または基準の日が無くて決められなければ空
 */
export function recurrenceWeekdays(recurrence: Recurrence, base: string | null): number[] {
  if (recurrence.type !== 'weekly') return []
  const days = readRecurrenceWeekdays(recurrence.weekdays)
  if (days) return days
  return base ? [isoWeekday(fromDateKey(base))] : []
}
