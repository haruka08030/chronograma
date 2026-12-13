import { isHabitDeleted, type Habit } from '../types/habit'
import type { TaskState } from './storeTypes'
import { sortHabits } from '../lib/habitOrder'

let lastHabits: Habit[] | null = null
let lastLive: Habit[] = []

/**
 * ゴミ箱に無い習慣（アーカイブしたものは含む）。習慣を出す画面・統計はここから読む。
 * 同じ `habits` には同じ配列を返す（`useTaskStore(selectLiveHabits)` で描き直しを増やさない）
 */
export function selectLiveHabits(s: Pick<TaskState, 'habits'>): Habit[] {
  const ordered = selectHabitsByDay(s)
  if (ordered !== lastHabits) {
    lastHabits = ordered
    lastLive = ordered.some(isHabitDeleted) ? ordered.filter((h) => !isHabitDeleted(h)) : ordered
  }
  return lastLive
}

/**
 * 日ごとに出す画面・数字（タイムライン・今日の計画・ふりかえり・まとめ・書き出し）の習慣（並べ替えた順）。ゴミ箱の習慣も含む:
 * やめた日より前はそのときの習慣のまま出し、やめた日から先は日の判定（`isHabitScheduledOn`）が外す
 */
export function selectHabitsByDay(s: Pick<TaskState, 'habits'>): Habit[] {
  // 並べ替えた順（#753）。同じ `habits` には同じ配列を返す
  if (s.habits !== lastSource) {
    lastSource = s.habits
    lastSorted = sortHabits(s.habits) as Habit[]
  }
  return lastSorted
}

let lastSource: Habit[] | null = null
let lastSorted: Habit[] = []
