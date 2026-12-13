import { isHabitDeleted, isRoutine, type Habit } from '../types/habit'

/** 並べ替えるまとまり（#753。使用中の習慣・ルーティン・アーカイブ。ゴミ箱は動かさない） */
export function habitGroup(h: Habit): 'trash' | 'archived' | 'routine' | 'habit' {
  return isHabitDeleted(h) ? 'trash' : h.archivedAt ? 'archived' : isRoutine(h) ? 'routine' : 'habit'
}
