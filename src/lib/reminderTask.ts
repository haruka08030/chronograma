import type { Task } from '../types/task'
import type { ReminderTask } from '../../supabase/functions/daily-reminders/schedule.ts'

/**
 * To-Do を通知の時刻を数える形にする（`supabase/functions/daily-reminders/schedule.ts` と同じ形）。
 * 通知を組み立てる `localReminders` は起動時に読まないので、通知から開く・詳細の欄で使う分だけここに置く
 */
export function toReminderTask(t: Task): ReminderTask {
  return {
    id: t.id,
    title: t.title,
    list_id: t.listId,
    scheduled_date: t.scheduledDate,
    due_date: t.dueDate,
    due_time: t.dueTime,
    start_time: t.startTime,
    end_time: t.endTime,
    end_date: t.endDate,
    reminders: t.reminders,
  }
}
