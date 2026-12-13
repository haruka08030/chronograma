import { selectLiveHabits, useTaskStore } from '../store/taskStore'
import { habitGroup } from './habitGroup'

/** 習慣の画面で行をつかんで並べ替えるときの id（#753） */
export const HABIT_DRAG_PREFIX = 'habit-row:'
export const habitDragId = (id: string) => `${HABIT_DRAG_PREFIX}${id}`

/** 行を別の行の上に落としたとき: 同じまとまりの中なら、落とした行の位置へ動かす */
export function dropHabitRow(activeId: string, overId: string): boolean {
  if (!activeId.startsWith(HABIT_DRAG_PREFIX) || !overId.startsWith(HABIT_DRAG_PREFIX)) return false
  const state = useTaskStore.getState()
  const live = selectLiveHabits(state)
  const a = live.find((h) => h.id === activeId.slice(HABIT_DRAG_PREFIX.length))
  const b = live.find((h) => h.id === overId.slice(HABIT_DRAG_PREFIX.length))
  if (!a || !b || habitGroup(a) !== habitGroup(b)) return true
  const group = live.filter((h) => habitGroup(h) === habitGroup(a))
  state.moveHabit(a.id, group.indexOf(b) - group.indexOf(a))
  return true
}
