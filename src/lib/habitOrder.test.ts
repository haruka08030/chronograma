import { describe, expect, it } from 'vitest'
import type { Habit } from '../types/habit'
import { movedHabitOrder, sortHabits } from './habitOrder'

const h = (id: string, over: Partial<Habit> = {}) => ({ id, archivedAt: null, ...over }) as Habit

describe('sortHabits（#753）', () => {
  it('並び順の小さい順、並び順の無いものは後ろに今の順のまま。並べ替えていなければ同じ配列', () => {
    const list = [h('a'), h('b', { order: 2 }), h('c', { order: 1 }), h('d')]
    expect(sortHabits(list).map((x) => x.id)).toEqual(['c', 'b', 'a', 'd'])
    const plain = [h('a'), h('b')]
    expect(sortHabits(plain)).toBe(plain)
  })
})

describe('movedHabitOrder（#753）', () => {
  const same = (a: Habit, b: Habit) => !!a.archivedAt === !!b.archivedAt

  it('同じまとまりの中だけで入れ替え、全部に番号を振り直す。端なら null', () => {
    const list = [h('a'), h('x', { archivedAt: '2026-01-01T00:00:00Z' }), h('b'), h('c')]
    const next = movedHabitOrder(list, 'c', -1, same)!
    const order = [...list].sort((p, q) => next.get(p.id)! - next.get(q.id)!).map((x) => x.id)
    expect(order).toEqual(['a', 'x', 'c', 'b'])
    expect(movedHabitOrder(list, 'a', -1, same)).toBeNull()
    expect(movedHabitOrder(list, 'x', 1, same)).toBeNull()
  })
})
