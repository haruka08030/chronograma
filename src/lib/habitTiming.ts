/**
 * 習慣の時間とその日の結果。中身は Edge Function と同じもの（`supabase/functions/_shared/habitTiming.ts`）。
 * ここでは記録の選び方（記録・睡眠のうちサブタスクでないもの、ゴミ箱・アーカイブは習慣につながったものだけ）と `Task` の型を足す
 */
import { isLogTask, type Task } from '../types/task'
import { isActiveTask } from './taskLifecycle'
import { indexHabitRecords, type HabitRecordIndex as SharedHabitRecordIndex } from '../../supabase/functions/_shared/habitTiming.ts'
import { asLivedTask } from './zoneHistory'

export {
  HABIT_ON_TIME_TOLERANCE_MIN,
  habitAsOf,
  habitDayStatus,
  habitMinutesOn,
  habitRecordFor,
  habitRecordsFor,
  habitTimesOn,
  habitUsualTimesOn,
  isHabitExtraOn,
  isoWeekdayOf,
  isTimedHabit,
  plannedRecordTimes,
  type HabitDayStatus,
} from '../../supabase/functions/_shared/habitTiming.ts'

export type HabitRecordIndex = SharedHabitRecordIndex<Task>

/** 習慣の判定に使う記録の索引。今と違うタイムゾーンで過ごした日の記録は、その日の時刻に戻して入れる（`asLivedTask`、#791） */
export function buildHabitRecordIndex(tasks: readonly Task[]): HabitRecordIndex {
  return indexHabitRecords(tasks.filter((t) => isLogTask(t) && !t.parentId).map(asLivedTask), isActiveTask)
}
