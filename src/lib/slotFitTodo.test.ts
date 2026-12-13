import { describe, expect, it } from 'vitest'
import type { Task } from '../types/task'
import { makeTask } from '../store/taskHelpers'
import { pickTodoForSlot, todosForSlot } from './slotFitTodo'

const DAY = '2026-10-13'
const SOMEDAY = 'someday'

function todo(id: string, fields: Partial<Parameters<typeof makeTask>[0]> & { parentId?: string }, order = 0): Task {
  const { parentId, ...rest } = fields
  return { ...makeTask({ title: id, listId: 'inbox', ...rest }, order), id, parentId: parentId ?? null }
}

const pick = (tasks: Task[], minutes = 60) => pickTodoForSlot(tasks, DAY, minutes, new Set([SOMEDAY]))?.id ?? null

describe('pickTodoForSlot', () => {
  it('picks a to-do whose estimate fits the slot', () => {
    expect(pick([todo('a', { estimateMinutes: 45, dueDate: '2026-10-14' })])).toBe('a')
  })

  it('shows nothing when no estimate fits (too long, or none)', () => {
    expect(pick([todo('long', { estimateMinutes: 90 }), todo('none', {})])).toBeNull()
  })

  it('leaves out someday / checklist lists, events, logs, done, timed and sub-tasks', () => {
    expect(
      pick([
        todo('someday', { estimateMinutes: 30, listId: SOMEDAY }),
        todo('event', { estimateMinutes: 30, kind: 'event' }),
        todo('log', { estimateMinutes: 30, kind: 'log' }),
        todo('done', { estimateMinutes: 30, completed: true }),
        todo('timed', { estimateMinutes: 30, scheduledDate: DAY, startTime: '09:00', endTime: '09:30' }),
        todo('sub', { estimateMinutes: 30, parentId: 'x' }),
        todo('later', { estimateMinutes: 30, scheduledDate: '2026-10-20' }),
      ]),
    ).toBeNull()
  })

  it('orders by nearest due, then the day’s own rows, then list order', () => {
    expect(pick([todo('noDue', { estimateMinutes: 30 }), todo('due', { estimateMinutes: 30, dueDate: '2026-10-20' })])).toBe('due')
    expect(
      pick([todo('later', { estimateMinutes: 30, dueDate: '2026-10-20' }), todo('soon', { estimateMinutes: 30, dueDate: '2026-10-14' })]),
    ).toBe('soon')
    expect(pick([todo('undated', { estimateMinutes: 30 }, 0), todo('today', { estimateMinutes: 30, scheduledDate: DAY }, 1)])).toBe('today')
    expect(pick([todo('second', { estimateMinutes: 30 }, 2), todo('first', { estimateMinutes: 30 }, 1)])).toBe('first')
  })
})

describe('todosForSlot (#741)', () => {
  it('lists fitting to-dos by deadline, then to-dos without an estimate when asked', () => {
    const tasks = [
      todo('late', { estimateMinutes: 30, dueDate: '2026-10-20' }),
      todo('soon', { estimateMinutes: 30, dueDate: '2026-10-14' }),
      todo('long', { estimateMinutes: 120 }),
      todo('none', {}),
    ]
    const ids = (withoutEstimate: boolean) =>
      todosForSlot(tasks, DAY, 60, new Set([SOMEDAY]), { limit: 5, withoutEstimate }).map((t) => t.id)
    expect(ids(false)).toEqual(['soon', 'late'])
    expect(ids(true)).toEqual(['soon', 'late', 'none'])
  })
})

describe('todosForSlot with estimate bias (#742)', () => {
  it('decides fit by the scaled length', () => {
    const tasks = [todo('a', { estimateMinutes: 45 })]
    const x2 = (t: Pick<Task, 'estimateMinutes'>) => ({ minutes: (t.estimateMinutes ?? 0) * 2, ratio: 2 })
    expect(todosForSlot(tasks, DAY, 60, new Set(), { scale: x2 })).toEqual([])
    expect(todosForSlot(tasks, DAY, 90, new Set(), { scale: x2 }).map((t) => t.id)).toEqual(['a'])
  })
})
