import { useMemo } from 'react'
import { useTaskStore } from '../store/taskStore'
import { unplannedListIds } from '../lib/listKind'
import { isActiveTask } from '../lib/taskLifecycle'
import { compareByOrder } from '../lib/orderCompare'
import { isLogTask } from '../types/task'

/**
 * カレンダーの「時間未定の To-Do」: 時刻の無い To-Do（全部。いつか・チェックリストは入れない）を締切の近い順に。
 * 置き場（CalendarTaskDock）と、スマホの見出しの件数で使う
 */
export function useUnscheduledTasks() {
  const tasks = useTaskStore((s) => s.tasks)
  const lists = useTaskStore((s) => s.lists)
  const excludedListIds = useMemo(() => unplannedListIds(lists), [lists])
  return useMemo(
    () =>
      tasks
        .filter(
          (t) =>
            !t.parentId &&
            isActiveTask(t) &&
            !t.completed &&
            !isLogTask(t) &&
            !excludedListIds.has(t.listId) &&
            !(t.startTime && t.endTime),
        )
        .sort((a, b) => (a.dueDate ?? '9999').localeCompare(b.dueDate ?? '9999') || compareByOrder(a, b)),
    [tasks, excludedListIds],
  )
}
