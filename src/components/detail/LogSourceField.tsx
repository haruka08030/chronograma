import { useTranslation } from 'react-i18next'
import { useTaskStore } from '../../store/taskStore'
import type { Task } from '../../types/task'
import { isActiveTask } from '../../lib/taskLifecycle'
import { openTaskDetail } from '../../lib/overlays'
import { requestHabitDetail } from '../../lib/habitEditRequest'
import { sectionLabelClass } from '../ui/sectionLabelClass'
import { ChevronRightIcon } from '../icons'

/**
 * 記録の元（▶・✓・予定どおり・候補で作った記録の元の To-Do・予定と、習慣の記録の習慣）。押すとその詳細を開く（#747）。
 * 元が消えた・ゴミ箱にあるものは出さない
 */
export function LogSourceField({ task }: { task: Task }) {
  const { t } = useTranslation()
  const source = useTaskStore((s) => (task.sourceTaskId ? (s.tasks.find((x) => x.id === task.sourceTaskId) ?? null) : null))
  const habit = useTaskStore((s) => (task.habitId ? (s.habits.find((h) => h.id === task.habitId && !h.deletedAt) ?? null) : null))
  const item =
    source && isActiveTask(source)
      ? {
          label: t(source.kind === 'event' ? 'taskDetail.logSourceEvent' : 'taskDetail.logSourceTodo'),
          title: source.title,
          open: () => openTaskDetail(source.id),
        }
      : habit
        ? { label: t('taskDetail.logSourceHabit'), title: habit.title, open: () => requestHabitDetail(habit.id, task.dueDate ?? null) }
        : null
  if (!item) return null
  return (
    <div>
      <p className={sectionLabelClass('field', 'mb-1')}>{item.label}</p>
      <button
        type="button"
        onClick={item.open}
        className="-mx-2 flex w-[calc(100%+1rem)] items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm text-zinc-800 transition-colors hover:bg-zinc-100 dark:text-zinc-100 dark:hover:bg-zinc-800"
      >
        <span className="min-w-0 flex-1 truncate">{item.title}</span>
        <ChevronRightIcon className="h-4 w-4 shrink-0 text-zinc-400" />
      </button>
    </div>
  )
}
