import type { Habit } from '../types/habit'
import { isHabitDueOnDate } from './habitSchedule'
import {
  habitAsOf,
  habitDayStatus,
  habitTimesOn,
  habitUsualTimesOn,
  isHabitExtraOn,
  plannedRecordTimes,
  type HabitRecordIndex,
} from './habitTiming'
import type { PlannedItem } from '../types/plannedItem'
import { fromDateKey } from './dateKey'
import { timeToMinutes } from './clockTime'
import { intervalSegmentClockOnDay } from './taskTimeRange'
import { dateKeyOfDayIndex, dayIndexOf, wallMinutes, wallParts } from './wallTime'
import { habitSlotId } from '../../supabase/functions/_shared/dayResult.ts'
import { fromLivedWall, isForeignDay, zoneHistory } from './zoneHistory'

/** タイムラインの習慣の枠の id（`habit-slot::<習慣の id>::<yyyy-MM-dd>`）。通知の数え方（`dayResult.ts`）と同じ */
export { habitSlotId, parseHabitSlotId } from '../../supabase/functions/_shared/dayResult.ts'

/**
 * タイムライン用。時間を決めた習慣だけ。枠は ✓ で作る記録と同じ（時刻ひとつは許容幅ぶん）。
 * 週に◯回の習慣は、その週の回数を満たしたら、やっていない日には枠を出さない（`records` を渡したとき）
 */
export function habitToPlannedItem(habit: Habit, dateKey: string, records?: HabitRecordIndex): PlannedItem | null {
  if (!isHabitDueOnDate(habit, fromDateKey(dateKey), records)) return null
  const times = plannedRecordTimes(habit, dateKey)
  if (!times) return null
  return {
    id: habitSlotId(habit.id, dateKey),
    summary: habit.title,
    startTime: times.startTime,
    endTime: times.endTime,
    source: habit.kind === 'routine' ? 'routine' : 'habit',
  }
}

/**
 * その日の列に描く、始まりと終わりを決めた習慣の枠（時刻ひとつの習慣は習慣の段なので除く）。
 * 日をまたぐ枠（睡眠の 23:00–7:00 など）は、始まった日は 24:00 まで、次の日は 0:00 から終わりまでを `seg` に入れる。
 * `slotDate` は枠の習慣の日（達成・記録はこの日のもの）、`crossesDay` は次の日までかかるか。
 * 今と違うタイムゾーンで過ごした日の枠は、その日の時刻を同じ瞬間の今のタイムゾーンの位置に出す（記録と並ぶ。`foreignZone`、#791）。
 * `slot` の時刻は今のタイムゾーンの時刻
 */
export function habitSlotsOnDay(
  habits: Habit[],
  dateKey: string,
  records?: HabitRecordIndex,
): {
  habit: Habit
  slot: PlannedItem
  slotDate: string
  seg: { startTime: string; endTime: string }
  crossesDay: boolean
  foreignZone: boolean
}[] {
  const day = dayIndexOf(dateKey)
  // 過ごしたタイムゾーンの枠は前後の日の列にずれて入ることがある
  const shifted = zoneHistory().length > 0
  const slotDates = shifted ? [day - 1, day, day + 1].map(dateKeyOfDayIndex) : [dateKeyOfDayIndex(day - 1), dateKey]
  return habits.flatMap((habit) =>
    slotDates.flatMap((slotDate) => {
      if (isPointHabitOn(habit, slotDate)) return []
      const planned = habitToPlannedItem(habit, slotDate, records)
      if (!planned) return []
      let start = wallMinutes(slotDate, planned.startTime)
      let end = wallMinutes(slotDate, planned.endTime)
      if (end <= start) end += 24 * 60
      const foreignZone = shifted && isForeignDay(slotDate)
      let slot = planned
      if (foreignZone) {
        const s = fromLivedWall(slotDate, planned.startTime)
        start = wallMinutes(s.date, s.time)
        end = start + (end - wallMinutes(slotDate, planned.startTime))
        slot = { ...planned, startTime: s.time, endTime: wallParts(end).time }
      }
      const seg = intervalSegmentClockOnDay({ start, end }, dateKey)
      if (!seg) return []
      const slotStartDay = Math.floor(start / 1440)
      return [{ habit, slot, slotDate, seg, crossesDay: end > (slotStartDay + 1) * 1440, foreignZone }]
    }),
  )
}

/**
 * その日の時間が始まりの時刻だけで、長さの決まらない習慣か。タイムラインでは格子に置かず、終日の行の下の習慣の段に出す。
 * 「1 回の目標」があれば長さが決まるので、最初から格子の枠（開始〜開始＋目標）にする
 */
export function isPointHabitOn(habit: Habit, dateKey: string): boolean {
  return !habitAsOf(habit, dateKey).goalMinutes && habitTimesOn(habit, dateKey)?.endTime === null
}

/** 習慣の段に出す、その日の時刻ひとつの習慣（時刻順） */
export function pointHabitsOn(
  habits: Habit[],
  dateKey: string,
  records: HabitRecordIndex,
): { habit: Habit; slot: PlannedItem; done: boolean; offTime: boolean }[] {
  return habits
    .flatMap((habit) => {
      if (!isPointHabitOn(habit, dateKey)) return []
      const slot = habitToPlannedItem(habit, dateKey, records)
      const status = habitDayStatus(habit, dateKey, records)
      // 時間外（決めた時間とは違う時間にやった）も達成に数え、丸は点線の輪で見分ける（`offTime`）
      return slot ? [{ habit, slot, done: status !== 'missed', offTime: status === 'offTime' }] : []
    })
    .sort((a, b) => a.slot.startTime.localeCompare(b.slot.startTime))
}

/**
 * 時刻ひとつの習慣（目標なし）・時間を決めていない習慣を、その日だけ格子に置いた（終わりのある枠にした）か。習慣の段のチップに戻せる
 */
export function isPlacedPointHabitOn(h: Habit, dateKey: string): boolean {
  // この日もやる日は戻すチップが無い（外すのは `removeHabitExtraDay`）
  if (isHabitExtraOn(h, dateKey)) return false
  const habit = habitAsOf(h, dateKey)
  if (habit.timeMode === 'none') return isUntimedPlacedOn(habit, dateKey)
  return !habit.goalMinutes && habitUsualTimesOn(habit, dateKey)?.endTime === null && habitTimesOn(habit, dateKey)?.endTime != null
}

/** 時間を決めていない習慣を、その日だけ格子に置いたか（今日の計画の行を予定の列に落とした） */
function isUntimedPlacedOn(habit: Habit, dateKey: string): boolean {
  return habitTimesOn(habit, dateKey) !== null
}

/** 習慣の段に出す、その日にやる時間を決めていない習慣（格子に置いた日は除く。並びは習慣の順。週に◯回・休み・アーカイブは今日の計画と同じ） */
export function untimedHabitsOn(
  habits: Habit[],
  dateKey: string,
  records: HabitRecordIndex,
): { habit: Habit; id: string; done: boolean; offTime: boolean }[] {
  return habits.flatMap((habit) => {
    if (
      habitAsOf(habit, dateKey).timeMode !== 'none' ||
      isUntimedPlacedOn(habit, dateKey) ||
      !isHabitDueOnDate(habit, fromDateKey(dateKey), records)
    )
      return []
    const status = habitDayStatus(habit, dateKey, records)
    return [{ habit, id: habitSlotId(habit.id, dateKey), done: status !== 'missed', offTime: status === 'offTime' }]
  })
}

/**
 * 習慣を格子に落とすときの長さ（分）。その日の時間が範囲ならその長さ、1 回の目標があればその長さ。
 * 時刻ひとつ・時間なしは null（既定の予定の長さ）
 */
export function habitDurationMinutes(habit: Habit, dateKey: string): number | null {
  const times = habitTimesOn(habit, dateKey)
  if (times?.endTime) return (timeToMinutes(times.endTime) - timeToMinutes(times.startTime) + 1440) % 1440 || null
  return habitAsOf(habit, dateKey).goalMinutes ?? null
}
