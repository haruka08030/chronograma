import type { Habit } from '../types/habit'

/**
 * 習慣の並び（#753）。並び順（`order`）の小さい順、まだ並べ替えていない習慣（`order` 無し）は後ろに今の並び（作った順）のまま。
 * 同じなら今の並び。並べ替えていなければ同じ配列を返す
 */
export function sortHabits<T extends Pick<Habit, 'order'>>(habits: readonly T[]): readonly T[] {
  if (!habits.some((h) => h.order != null)) return habits
  return habits
    .map((h, i) => ({ h, i }))
    .sort((a, b) => (a.h.order ?? Infinity) - (b.h.order ?? Infinity) || a.i - b.i)
    .map((x) => x.h)
}

/**
 * `id` の習慣を、同じまとまり（`sameGroup` が true の習慣どうし。使用中の習慣・ルーティン・アーカイブ）の中で `delta` だけ動かした並び順。
 * 全部の習慣に今の並びの番号を振り直して返す（id → order）。端まで来ていて動かせなければ null
 */
export function movedHabitOrder(
  habits: readonly Habit[],
  id: string,
  delta: number,
  sameGroup: (a: Habit, b: Habit) => boolean,
): Map<string, number> | null {
  const all = [...sortHabits(habits)]
  const me = all.find((h) => h.id === id)
  if (!me) return null
  const group = all.filter((h) => sameGroup(h, me))
  const from = group.indexOf(me)
  const to = from + delta
  if (to < 0 || to >= group.length || delta === 0) return null
  const nextGroup = [...group]
  nextGroup.splice(from, 1)
  nextGroup.splice(to, 0, me)
  // まとまりの場所はそのままで、中身だけ新しい順に入れ替える
  let k = 0
  const next = all.map((h) => (sameGroup(h, me) ? nextGroup[k++]! : h))
  return new Map(next.map((h, i) => [h.id, i]))
}
