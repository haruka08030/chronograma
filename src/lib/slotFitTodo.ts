import { isTodoTask, type Task } from '../types/task'
import { isActiveTask } from './taskLifecycle'
import { compareByOrder } from './orderCompare'
import { NO_SCALE, type EstimateScale } from './estimateActual'

/**
 * タイムラインの空きをドラッグしたとき、その枠に置ける To-Do を 1 件だけ選ぶ（作成カードの「◯◯を置く」）。
 * 見積もりが枠の長さ以内の、未完了でまだ時刻の無い To-Do（サブタスク・いつか / チェックリストのリスト・予定・記録は出さない）。
 * 先の日に置いたもの（その日にやると決めたもの）も出さない。
 * 選び方: 締切の近い順（締切なしは後ろ）→ その日に置いた行 → 並び順。合うものが無ければ null
 */
export function pickTodoForSlot(
  tasks: readonly Task[],
  dateKey: string,
  slotMinutes: number,
  excludedListIds: ReadonlySet<string>,
  scale: EstimateScale = NO_SCALE,
): Task | null {
  return todosForSlot(tasks, dateKey, slotMinutes, excludedListIds, { limit: 1, scale })[0] ?? null
}

/** 時刻の無い・未完了の To-Do で、空きに置けるもの（見積もりは見ない） */
function slotCandidate(task: Task, dateKey: string, excludedListIds: ReadonlySet<string>): boolean {
  if (!isActiveTask(task) || !isTodoTask(task) || task.completed || task.parentId) return false
  if (excludedListIds.has(task.listId) || task.startTime) return false
  return !(task.scheduledDate && task.scheduledDate > dateKey)
}

/**
 * 空き（`slotMinutes` 分）に入る To-Do を `pickTodoForSlot` と同じ順に `limit` 件まで（今日の計画の「空き時間」・作成カード）。
 * `withoutEstimate` のときは、見積もりの無い To-Do も入るものの後ろに同じ順で足す（長さが分からないので、置くときは枠の長さで決める）
 */
export function todosForSlot(
  tasks: readonly Task[],
  dateKey: string,
  slotMinutes: number,
  excludedListIds: ReadonlySet<string>,
  { limit = 3, withoutEstimate = false, scale = NO_SCALE }: { limit?: number; withoutEstimate?: boolean; scale?: EstimateScale } = {},
): Task[] {
  const fits: Task[] = []
  const unknown: Task[] = []
  for (const task of tasks) {
    if (!slotCandidate(task, dateKey, excludedListIds)) continue
    // 入るかどうかは見積もりのくせを掛けた長さで（#742）
    const estimate = scale(task).minutes
    if (estimate > 0) {
      if (estimate <= slotMinutes) fits.push(task)
    } else if (withoutEstimate) unknown.push(task)
  }
  const byOrder = (a: Task, b: Task) => compareForSlot(a, b, dateKey)
  return [...fits.sort(byOrder), ...unknown.sort(byOrder)].slice(0, limit)
}

function compareForSlot(a: Task, b: Task, dateKey: string): number {
  if (a.dueDate !== b.dueDate) {
    if (!a.dueDate) return 1
    if (!b.dueDate) return -1
    return a.dueDate.localeCompare(b.dueDate)
  }
  const aToday = a.scheduledDate === dateKey
  const bToday = b.scheduledDate === dateKey
  if (aToday !== bToday) return aToday ? -1 : 1
  return compareByOrder(a, b)
}
