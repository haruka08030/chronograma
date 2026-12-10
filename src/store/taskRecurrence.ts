/**
 * 繰り返しタスクの次回（純粋な関数。localStorage・i18n を読まない）。
 * 完了したら次の期限の回を作り、完了を取り消したらまだ手を付けていない次回を片付ける
 */
import { addDays, addWeeks, differenceInCalendarDays, getDaysInMonth } from 'date-fns'
import type { Recurrence, Task } from '../types/task'
import { fromDateKey, toDateKey } from '../lib/dateKey'
import { isoWeekday, readRecurrenceWeekdays, recurrenceBaseOf, recurrenceWithout } from '../lib/recurrence'
import { withMovedPlans } from '../lib/movedPlans'

/** 繰り返しの次回の id。元が次回（`…@日付`）でも、いちばん元の id に次の期限を付ける */
export function recurrenceNextId(id: string, nextDue: string): string {
  return `${id.replace(/@\d{4}-\d{2}-\d{2}$/, '')}@${nextDue}`
}

export function nextDueDate(current: string, recurrence: NonNullable<Task['recurrence']>): string {
  const d = new Date(current + 'T00:00:00')
  switch (recurrence.type) {
    case 'daily':
      return toDateKey(addDays(d, recurrence.interval))
    case 'weekly': {
      // 曜日つき（毎週 月・水）: 同じ週の次の曜日。週の最後の曜日の後は interval 週先の最初の曜日
      const days = readRecurrenceWeekdays(recurrence.weekdays)
      if (!days) return toDateKey(addWeeks(d, recurrence.interval))
      const dow = isoWeekday(d)
      const later = days.find((w) => w > dow)
      if (later != null) return toDateKey(addDays(d, later - dow))
      const monday = addDays(d, 1 - dow)
      return toDateKey(addDays(addWeeks(monday, recurrence.interval), days[0]! - 1))
    }
    case 'monthly':
      return toDateKey(onMonthDay(d, recurrence.interval, recurrenceMonthDay(d, recurrence)))
    case 'yearly':
      return toDateKey(onMonthDay(d, recurrence.interval * 12, recurrenceMonthDay(d, recurrence)))
  }
}

/**
 * 毎月・毎年の元の日。覚えている日（`monthDay`）が今の回と合うときだけ使う（今の回がその日か、その日が無い月の月末）。
 * 締切を手で別の日に動かしていたら、動かした日を元の日とする
 */
export function recurrenceMonthDay(current: Date, recurrence: NonNullable<Task['recurrence']>): number {
  const day = current.getDate()
  const remembered = recurrence.monthDay
  if (remembered == null || remembered === day) return day
  return day === getDaysInMonth(current) && remembered > day ? remembered : day
}

/** `months` か月先の、その月の `day` 日（無い月は月末） */
function onMonthDay(d: Date, months: number, day: number): Date {
  const first = new Date(d.getFullYear(), d.getMonth() + months, 1)
  return new Date(first.getFullYear(), first.getMonth(), Math.min(day, getDaysInMonth(first)))
}

/**
 * 次の回のやる日。曜日つきの毎週・毎月・毎年は回の間隔がそろわないので、締切と同じ日数だけずらす（締切の前日にやる、を保つ）。
 * それ以外はやる日にも同じ繰り返しを当てる
 */
function nextScheduledDate(scheduled: string, due: string, nextDue: string, recurrence: NonNullable<Task['recurrence']>): string {
  // 毎月・毎年も締切からの日数でずらす（締切の元の日（31 日など）をやる日に当てない）
  if (
    (recurrence.type === 'weekly' && readRecurrenceWeekdays(recurrence.weekdays)) ||
    recurrence.type === 'monthly' ||
    recurrence.type === 'yearly'
  ) {
    return toDateKey(addDays(fromDateKey(scheduled), differenceInCalendarDays(fromDateKey(nextDue), fromDateKey(due))))
  }
  return nextDueDate(scheduled, recurrence)
}

/** 次の回。`key` は次の回の id に付ける日 */
export interface Occurrence {
  key: string
  dueDate: string | null
  scheduledDate: string | null
  recurrence: Recurrence
}

/** 実行日で回る繰り返しで、動かした実行日に追いつくまで回を送る上限（毎日でも 10 年分） */
const MAX_STEPS = 3660

/**
 * 次の回（#739）。繰り返さない・日付が無い・終わりの日を過ぎるなら null。
 * - 締切があれば締切から数え、実行日も一緒に送る
 * - 締切が無ければこの回の元の日（`baseDate`、無ければ実行日）から数え、今の実行日より後の最初の回にする。
 *   「明日へ回す」で 1 回だけ動かしても曜日・日付はずれず、動かした日より前の回は作らない
 */
export function nextOccurrence(task: Pick<Task, 'dueDate' | 'scheduledDate' | 'recurrence'>): Occurrence | null {
  const { dueDate, recurrence } = task
  const scheduledDate = task.scheduledDate ?? null
  const base = recurrenceBaseOf(task)
  if (!recurrence || !base) return null
  // 元の日（31 日・2/29）を覚えて、短い月を通っても戻れるようにする
  const rule: Recurrence =
    recurrence.type === 'monthly' || recurrence.type === 'yearly'
      ? { ...recurrence, monthDay: recurrenceMonthDay(fromDateKey(base), recurrence) }
      : recurrence
  let key = nextDueDate(base, rule)
  if (!dueDate) for (let i = 0; key <= scheduledDate! && i < MAX_STEPS; i++) key = nextDueDate(key, rule)
  if (rule.until && key > rule.until) return null
  if (!dueDate) return { key, dueDate: null, scheduledDate: key, recurrence: { ...rule, baseDate: key } }
  return {
    key,
    dueDate: key,
    scheduledDate: scheduledDate ? nextScheduledDate(scheduledDate, dueDate, key, recurrence) : null,
    recurrence: recurrenceWithout(rule, 'baseDate'),
  }
}

/**
 * 「この回だけ飛ばす」: 行をそのまま次の回の日付にする（完了にも「移した予定」にも数えない）。次の回が無ければ null
 */
export function skipOccurrence(tasks: Task[], id: string, now: string): Task[] | null {
  const task = tasks.find((t) => t.id === id)
  const next = task && !task.completed ? nextOccurrence(task) : null
  if (!task || !next) return null
  const { dueDate, scheduledDate, recurrence } = next
  const moved = withMovedPlans({ ...task, dueDate, scheduledDate, recurrence, carriedDays: 0, updatedAt: now }, null)
  return tasks.map((t) => (t.id === id ? moved : t))
}

/**
 * 完了 ⇄ 未完了を切り替えた一覧。`id` が無ければ null。
 * 繰り返しを完了したら次回を足し、完了を取り消したらそのとき作った次回を片付ける（まだ手を付けていなければ）
 */
export function toggleTaskCompletion(tasks: Task[], id: string, now: string): Task[] | null {
  const tsk = tasks.find((t) => t.id === id)
  if (!tsk) return null
  const willComplete = !tsk.completed
  let newTasks = tasks.map((t) =>
    t.id === id
      ? {
          ...t,
          completed: willComplete,
          updatedAt: now,
          completedAt: willComplete ? now : null,
          // 終えたら続けて持ち越した日数は 0 から（戻しても数え直さない）
          ...(willComplete && t.carriedDays !== 0 ? { carriedDays: 0 } : {}),
        }
      : t,
  )
  const occurrence = nextOccurrence(tsk)
  if (occurrence) {
    const nextId = recurrenceNextId(tsk.id, occurrence.key)
    if (willComplete) {
      // 次回の id を「元の id + 次の期限」で決める。完了 → 戻す → 完了や、2 台で同じ回を完了しても次回は 1 つ
      if (!newTasks.some((t) => t.id === nextId)) {
        const next: Task = withMovedPlans(
          {
            ...tsk,
            id: nextId,
            completed: false,
            completedAt: null,
            carriedDays: 0,
            dueDate: occurrence.dueDate,
            scheduledDate: occurrence.scheduledDate,
            recurrence: occurrence.recurrence,
            createdAt: now,
            updatedAt: now,
          },
          null,
        )
        newTasks = [...newTasks, next]
      }
    } else {
      // 完了を取り消したら、そのとき作った次回を片付ける（まだ手を付けていなければ）
      newTasks = newTasks.filter((t) => !(t.id === nextId && !t.completed && t.updatedAt === t.createdAt))
    }
  }
  return newTasks
}
