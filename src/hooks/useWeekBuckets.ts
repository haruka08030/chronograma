import { planCrossesDay, planDateKeys } from '../lib/planEndDate'
import { useMemo, useState } from 'react'
import { isLogTask, type Task } from '../types/task'
import type { TaskList } from '../types/list'
import type { CalendarEvent } from '../types/calendarEvent'
import { logOverlapsDateKey } from '../lib/taskTimeRange'
import { isActiveTask } from '../lib/taskLifecycle'
import { planTraces } from '../lib/movedPlans'
import { unplannedListIds } from '../lib/listKind'
import { toDateKey } from '../lib/dateKey'
import { googleEventDateKeys } from '../lib/googleEventSpan'
import { sameRows } from './useStableRows'
import { calendarDayKey, dueMarkDayKey, keepsTimeSlot } from '../lib/dayPlan'
import { useAppTodayKey } from './useAppClock'

type Buckets<T> = Map<string, T[]>

/**
 * 中身（行の参照と並び）が前と同じ日は、前の配列を使い回す（`next` を書き換える）。
 * 日の列は `memo` なので、変わっていない日の列を描き直さない（#265）
 */
export function keepUnchangedDays<T>(prev: Buckets<T> | undefined, next: Buckets<T>): Buckets<T> {
  if (!prev) return next
  for (const [key, arr] of next) {
    const old = prev.get(key)
    if (old && sameRows(old, arr)) next.set(key, old)
  }
  return next
}

/** 種類（終日・締切・時刻つき・記録）ごとに前の結果を覚え、変わっていない日の配列を使い回す */
function createDayArrayCache() {
  const prev = new Map<string, Buckets<Task>>()
  return (name: string, next: Buckets<Task>): Buckets<Task> => {
    const out = keepUnchangedDays(prev.get(name), next)
    prev.set(name, out)
    return out
  }
}

/** 週タイムラインに出すものを日ごとに分ける（終日の ToDo・時刻つきの予定・記録・Google の予定） */
export function useWeekBuckets(tasks: Task[], lists: TaskList[], calendarEvents: CalendarEvent[], days: Date[]) {
  const excludedListIds = useMemo(() => unplannedListIds(lists), [lists])
  /** 前に分けた結果と比べて、変わっていない日の配列を使い回す */
  const [stabilize] = useState(createDayArrayCache)
  // 今日までの日だけに元の位置の跡を出すので、開いたまま日をまたいだら分け直す
  const todayKey = useAppTodayKey()

  const { allDayByDate, timedByDate, timeLogsByDate, dueByDate, movedByDate } = useMemo(() => {
    const allDay = new Map<string, typeof tasks>()
    /** 過ぎた日から別の日へ移した時刻つきの予定（その日の列に控えを出す、#158） */
    const moved = new Map<string, typeof tasks>()
    /** 締切の日の印（実行日が別の日のもの） */
    const due = new Map<string, typeof tasks>()
    const timed = new Map<string, typeof tasks>()
    const logs = new Map<string, typeof tasks>()
    for (const t of tasks) {
      if (t.parentId || excludedListIds.has(t.listId)) continue
      // 動かした・始まってから消した予定は、元の位置に跡を出す（`planTraces`）
      for (const plan of planTraces(t)) {
        if (plan.date > todayKey || !plan.startTime || !plan.endTime) continue
        const arr = moved.get(plan.date) ?? []
        if (!arr.includes(t)) arr.push(t)
        moved.set(plan.date, arr)
      }
      if (!isActiveTask(t)) continue
      if (isLogTask(t)) {
        if (!t.dueDate || !t.startTime || !t.endTime) continue
        for (const day of days) {
          const dk = toDateKey(day)
          if (!logOverlapsDateKey(t, dk)) continue
          const arr = logs.get(dk) ?? []
          arr.push(t)
          logs.set(dk, arr)
        }
        continue
      }
      const dueKey = dueMarkDayKey(t)
      if (dueKey) {
        const arr = due.get(dueKey) ?? []
        arr.push(t)
        due.set(dueKey, arr)
      }
      // 完了したものは終わらせた日へ。時刻つきも予定の日以外に終えたなら、終えた日の終日の行に出す
      const key = calendarDayKey(t)
      if (!key) continue
      const bucket = keepsTimeSlot(t) ? timed : allDay
      // 日をまたぐ予定（22:00〜翌 1:00、#799）は、かかる日すべての列に入れる（記録・Google の予定と同じ）
      const keys = bucket === timed && key === t.scheduledDate && planCrossesDay(t) ? planDateKeys(t) : [key]
      for (const k of keys) {
        const arr = bucket.get(k) ?? []
        arr.push(t)
        bucket.set(k, arr)
      }
    }
    const next = {
      allDay: stabilize('allDay', allDay),
      due: stabilize('due', due),
      timed: stabilize('timed', timed),
      logs: stabilize('logs', logs),
      moved: stabilize('moved', moved),
    }
    return {
      allDayByDate: next.allDay,
      timedByDate: next.timed,
      timeLogsByDate: next.logs,
      dueByDate: next.due,
      movedByDate: next.moved,
    }
  }, [tasks, days, excludedListIds, stabilize, todayKey])

  const eventsByDate = useMemo(() => {
    const map = new Map<string, typeof calendarEvents>()
    for (const e of calendarEvents) {
      const arr = map.get(e.date) ?? []
      arr.push(e)
      map.set(e.date, arr)
    }
    return map
  }, [calendarEvents])

  /** タイムラインの列に描く時刻つきの Google の予定。日をまたぐ予定は重なる日すべてに入れる（記録と同じ） */
  const timedEventsByDate = useMemo(() => {
    const map = new Map<string, typeof calendarEvents>()
    for (const e of calendarEvents) {
      if (e.isAllDay || !e.startTime || !e.endTime) continue
      for (const dk of googleEventDateKeys(e)) {
        const arr = map.get(dk) ?? []
        arr.push(e)
        map.set(dk, arr)
      }
    }
    return map
  }, [calendarEvents])

  return { allDayByDate, timedByDate, timeLogsByDate, eventsByDate, timedEventsByDate, dueByDate, movedByDate }
}
