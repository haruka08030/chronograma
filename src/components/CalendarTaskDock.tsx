import { useCallback, useEffect, useMemo, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { useTaskStore } from '../store/taskStore'
import { unplannedListIds } from '../lib/listKind'
import { isActiveTask } from '../lib/taskLifecycle'
import { compareByOrder } from '../lib/orderCompare'
import { DOCK_FILTER_KEYS, filterTasks, hasTaskFilter } from '../lib/taskFilter'
import { TaskItem } from './TaskItem'
import { useTaskListSelection } from '../hooks/useTaskListSelection'
import { useBulkTaskActions } from '../hooks/useBulkTaskActions'
import { EmptyState } from './ui/EmptyState'
import { CheckCircleIcon } from './icons'
import { FilterChips, FilterNoMatch } from './ui/FilterChips'
import { FilterMenuButton } from './ui/SortMenuButton'
import { useTaskFilterMenu } from './ui/useTaskFilterMenu'
import { openTaskDetail, openTaskMenu } from '../lib/overlays'
import { META_TEXT } from './ui/textClass'
import { isLogTask } from '../types/task'

/**
 * カレンダーの「時間未定のタスク」: 時刻の無い To-Do（全部。いつか・チェックリストは入れない）を締切の近い順に。
 * 絞り込みは To-Do 一覧・今日やる候補と同じじょうご（ラベル・タグ・優先度・見積もり。覚えておく）
 */
export function CalendarTaskDock() {
  const { t } = useTranslation()
  const tasks = useTaskStore((s) => s.tasks)
  const lists = useTaskStore((s) => s.lists)
  const filter = useTaskStore((s) => s.calendarDockFilter)
  const setFilter = useTaskStore((s) => s.setCalendarDockFilter)
  const openDetail = openTaskDetail
  const toggleTask = useTaskStore((s) => s.toggleTask)
  const deleteTasks = useTaskStore((s) => s.deleteTasks)
  const bulk = useBulkTaskActions()

  const excludedListIds = useMemo(() => unplannedListIds(lists), [lists])
  const unscheduled = useMemo(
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
  const filterMenu = useTaskFilterMenu({ filter, setFilter, keys: DOCK_FILTER_KEYS, pool: unscheduled })
  const filtering = hasTaskFilter(filter)
  const active = useMemo(() => filterTasks(unscheduled, filter), [unscheduled, filter])
  const activeIds = useMemo(() => active.map((t) => t.id), [active])

  // 選択とキー操作は To-Do 一覧と同じ（Shift の範囲・⌘A・↑↓・Delete・⌘Enter・⌘/・Enter・Space・Esc）
  // メニューの「実行したら選択を解除」は、選択のフックを作ったあとに入れる
  const clearSelectedRef = useRef<() => void>(() => {})
  const {
    selected,
    clearSelection: clearSelected,
    makeRowClick,
    makeSelection,
    soloIds,
    listboxProps,
  } = useTaskListSelection({
    rowIds: activeIds,
    openDetail,
    toggleRow: toggleTask,
    removeRows: deleteTasks,
    completeRows: bulk.toggleComplete,
    openMenu: (m) => openTaskMenu({ kind: 'task', ...m, onDone: () => clearSelectedRef.current() }),
    resetOn: [filter],
  })
  useEffect(() => {
    clearSelectedRef.current = clearSelected
  }, [clearSelected])

  const selectedInOrder = useMemo(() => active.map((t) => t.id).filter((id) => selected.has(id)), [active, selected])
  const getDragGroupIds = useCallback(
    (id: string): string[] => (selected.has(id) && selectedInOrder.length >= 2 ? selectedInOrder : soloIds(id)),
    [selected, selectedInOrder, soloIds],
  )

  return (
    <div className="flex h-full min-h-0 min-w-0 flex-1 flex-row">
      <div className="flex h-full min-h-0 min-w-0 flex-1 flex-col bg-zinc-50/80 dark:bg-zinc-900/80">
        {(unscheduled.length > 0 || filtering) && (
          <div className="flex flex-shrink-0 items-center justify-between gap-2 border-b border-zinc-200 px-3 py-1 dark:border-zinc-800">
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <p className={META_TEXT}>{t('taskList.incompleteTasks', { count: active.length })}</p>
              <FilterChips chips={filterMenu.chips} />
            </div>
            <FilterMenuButton entries={filterMenu.entries} ariaLabel={t('calendarDock.filterMenu')} active={filtering} />
          </div>
        )}
        <div className="min-h-0 flex-1 space-y-0.5 overflow-y-auto px-2 py-2">
          {active.length === 0 && filtering && (
            <FilterNoMatch text={t('taskList.noMatch')} onClear={filterMenu.clear} className="px-2 py-2" />
          )}
          {active.length === 0 && !filtering && (
            <EmptyState size="sm" icon={<CheckCircleIcon strokeWidth={1} />} title={t('calendarDock.empty')} />
          )}
          {selected.size > 0 && (
            <div className={`flex items-center justify-between px-2 py-1 ${META_TEXT}`}>
              <span>{t('taskList.selectedCount', { count: selected.size })}</span>
              <button
                type="button"
                onClick={clearSelected}
                className="rounded px-1.5 py-0.5 hover:bg-zinc-200/60 dark:hover:bg-zinc-700/60"
              >
                {t('taskList.clearSelection')}
              </button>
            </div>
          )}
          <div {...listboxProps} aria-label={t('calendarDock.unscheduled')} className="space-y-0.5 outline-none">
            {active.map((t) => (
              <TaskItem
                key={t.id}
                task={t}
                hideDueDatePicker
                showChildDue
                onRowClick={makeRowClick(t.id)}
                selection={makeSelection(t.id)}
                dragGroupIds={getDragGroupIds(t.id)}
                onNativeDragEnd={clearSelected}
                onTagClick={(tag) => setFilter({ tag })}
              />
            ))}
          </div>
        </div>
      </div>
    </div>
  )
}
