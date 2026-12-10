import { useTaskStore } from '../store/taskStore'
import { compareByOrder } from './orderCompare'

/**
 * サブタスクを 1 段上げる（行を左へドラッグ・メニューの「サブタスクをやめる」で共通）。
 * 親もサブタスクなら祖父母の直下（元の親のすぐ後ろ）、親がルートならルートへ。サブタスクでなければ何もしない
 */
export function outdentTask(taskId: string): boolean {
  const state = useTaskStore.getState()
  const moved = state.tasks.find((t) => t.id === taskId)
  const parent = moved?.parentId ? state.tasks.find((t) => t.id === moved.parentId) : null
  if (!moved?.parentId || !parent) return false
  if (parent.parentId != null) {
    const gpChildren = state.tasks
      .filter((t) => t.parentId === parent.parentId && t.id !== taskId)
      .sort(compareByOrder)
      .map((t) => t.id)
    const parentIdx = gpChildren.indexOf(parent.id)
    const insertBefore = parentIdx >= 0 ? (gpChildren[parentIdx + 1] ?? null) : null
    state.moveSubtaskInList(taskId, parent.parentId, insertBefore)
  } else {
    state.promoteSubtaskToRoot(taskId)
  }
  return true
}
