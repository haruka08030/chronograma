import { isLogTask, type Task, type TaskKind } from '../types/task'
import { dateKeyOfDayIndex, dayIndexOf } from './wallTime'
import { toMinutes } from './clockTime'
import { logSegmentClockOnDay, taskWallInterval } from './taskTimeRange'

type PlanFields = Pick<Task, 'scheduledDate' | 'startTime' | 'endTime' | 'endDate'> & { kind?: TaskKind }

/**
 * 予定・To-Do の終わりの日（#799・#802）。記録・睡眠は自分で持つので触らない（undefined）。
 * - 時刻があれば、終わりが開始より前なら翌日（22:00〜1:00。0:00 終わりも翌日の 0:00）、そうでなければ同じ日（null）
 * - 時刻が無い何日もの予定（文化祭など）は、実行日より後の終わりの日だけ残す
 */
export function planEndDate(t: PlanFields): string | null | undefined {
  if (isLogTask(t) || t.kind === 'sleep') return undefined
  if (!t.scheduledDate) return null
  if (t.startTime && t.endTime) {
    const s = toMinutes(t.startTime)
    const e = toMinutes(t.endTime)
    if (s === null || e === null) return null
    return e < s || (e === 0 && s > 0) ? dateKeyOfDayIndex(dayIndexOf(t.scheduledDate) + 1) : null
  }
  return t.endDate && t.endDate > t.scheduledDate ? t.endDate : null
}

/**
 * 実行日を動かしたときの、時刻の無い何日もの予定の終わりの日（同じ日数ずらす）。時刻のある予定は `planEndDate` が決め直す
 */
export function shiftedPlanEndDate(before: PlanFields, nextDate: string): string | null {
  if (!before.endDate || !before.scheduledDate) return null
  return dateKeyOfDayIndex(dayIndexOf(before.endDate) + dayIndexOf(nextDate) - dayIndexOf(before.scheduledDate))
}

/** 時刻のある予定・To-Do が 0 時をまたぐか（0:00 ちょうどに終わるものは含まない） */
export function planCrossesDay(t: Task): boolean {
  if (!t.endDate || !t.scheduledDate || t.endDate === t.scheduledDate || !t.startTime || !t.endTime) return false
  return !(t.endTime === '00:00' && dayIndexOf(t.endDate) === dayIndexOf(t.scheduledDate) + 1)
}

/** その日の列に描く区間の時刻（日をまたぐ予定は始まった日は '24:00' まで、次の日は '00:00' から）。またがなければ予定の時刻 */
export function planSegmentOnDay(t: Task, dateKey: string): { startTime: string; endTime: string } {
  const whole = { startTime: t.startTime!, endTime: t.endTime! }
  if (!planCrossesDay(t)) return whole
  return logSegmentClockOnDay(t, dateKey) ?? whole
}

/** 時刻のある予定・To-Do がかかる日（`yyyy-MM-dd`。0:00 ちょうどに終わる日は含まない） */
export function planDateKeys(t: Task): string[] {
  const iv = planCrossesDay(t) ? taskWallInterval(t) : null
  if (!iv || !t.scheduledDate) return t.scheduledDate ? [t.scheduledDate] : []
  const keys: string[] = []
  for (let d = dayIndexOf(t.scheduledDate); d * 24 * 60 < iv.end; d++) keys.push(dateKeyOfDayIndex(d))
  return keys
}
