import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { useTaskStore } from '../../store/taskStore'
import { useAppTodayKey, useNowMinutes } from '../../hooks/useAppClock'
import { useDateFormat } from '../../hooks/useDateFormat'
import { busySpans, freeGaps } from '../../lib/freeSlots'
import { todosForSlot } from '../../lib/slotFitTodo'
import { useEstimateScale } from '../../hooks/useEstimateScale'
import { scaledEstimateText } from '../../lib/scaledEstimateText'
import { unplannedListIds } from '../../lib/listKind'
import { minutesToTime } from '../../lib/clockTime'
import { formatDuration } from '../../lib/timeGrid'
import { timeRange } from '../../lib/timeRange'
import { toastTitle } from '../../lib/undoWindow'
import { menuDateHint } from '../../lib/menuDateHint'
import { ActionMenu, type ActionEntry } from '../ui/ActionMenu'
import { ClockIcon } from '../icons'

/** 先の日は朝から探す（`TimeSlotMenu` と同じ） */
const FUTURE_DAY_FROM = 9 * 60
/** 空き 1 つに出す To-Do の数 */
const PER_GAP = 5

/**
 * 今日の計画の「空き」を押したときのメニュー（#741）。その日の予定（授業・バイト・Google の予定）の間の空きを並べ、
 * 1 つ開くとそこに入る To-Do を締切の順に出す（見積もりの無いものは後ろに「見積もりなし」）。押すと空きの始まりに置く
 */
export function FreeTimeMenu({ x, y, dateKey, onClose }: { x: number; y: number; dateKey: string; onClose: () => void }) {
  const { t, i18n } = useTranslation()
  const df = useDateFormat()
  const tasks = useTaskStore((s) => s.tasks)
  const events = useTaskStore((s) => s.calendarEvents)
  const lists = useTaskStore((s) => s.lists)
  const updateTask = useTaskStore((s) => s.updateTask)
  const defaultBlockMinutes = useTaskStore((s) => s.defaultBlockMinutes)
  const todayKey = useAppTodayKey()
  const nowMinutes = useNowMinutes()
  const scale = useEstimateScale()

  const entries = useMemo<ActionEntry[]>(() => {
    const excluded = unplannedListIds(lists)
    // ふさがっているのは時刻の決まった予定・To-Do と Google の予定（記録は数えない、`busySpans`）
    const busy = busySpans(tasks, events, dateKey)
    const from = dateKey === todayKey ? nowMinutes : dateKey > todayKey ? FUTURE_DAY_FROM : 24 * 60
    return freeGaps(busy, { from, minLength: 15 }).map((gap) => {
      const length = gap.end - gap.start
      const todos = todosForSlot(tasks, dateKey, length, excluded, { limit: PER_GAP, withoutEstimate: true, scale })
      const range = timeRange(minutesToTime(gap.start), minutesToTime(Math.min(gap.end, 24 * 60 - 1)))
      return {
        kind: 'sub' as const,
        id: `gap-${gap.start}`,
        label: range,
        hint: formatDuration(length),
        icon: <ClockIcon className="h-4 w-4" />,
        leaves: todos.map((task) => {
          // 見積もりはくせを掛けた長さ（#742）、無ければ既定の長さ
          const scaled = scale(task)
          const minutes = Math.min(scaled.minutes || defaultBlockMinutes, length)
          const start = minutesToTime(gap.start)
          const end = minutesToTime(Math.min(gap.start + minutes, 24 * 60 - 1))
          const due = task.dueDate ? menuDateHint([{ date: task.dueDate, time: task.dueTime }], i18n.resolvedLanguage) : null
          return {
            id: task.id,
            label: task.title || t('quickCreate.untitled'),
            detail: [scaled.minutes ? scaledEstimateText(t, task.estimateMinutes ?? 0, scaled) : t('freeTime.noEstimate'), due]
              .filter(Boolean)
              .join(' · '),
            run: () =>
              updateTask(
                task.id,
                { scheduledDate: dateKey, startTime: start, endTime: end },
                t('undo.timeSet', { title: toastTitle(task.title), time: timeRange(start, end) }),
              ),
          }
        }),
        extra:
          todos.length === 0 ? () => <p className="px-3 py-2 text-sm text-zinc-500 dark:text-zinc-400">{t('freeTime.none')}</p> : undefined,
      }
    })
  }, [tasks, events, lists, dateKey, todayKey, nowMinutes, defaultBlockMinutes, updateTask, t, i18n.resolvedLanguage, scale])

  return (
    <ActionMenu
      x={x}
      y={y}
      header={t('freeTime.header', { date: df.monthDayWeekday(dateKey) })}
      note={entries.length === 0 ? <p className="px-3 py-2 text-sm text-zinc-500 dark:text-zinc-400">{t('freeTime.noGaps')}</p> : undefined}
      entries={entries}
      onClose={onClose}
      searchable={false}
    />
  )
}
