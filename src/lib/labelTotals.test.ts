import { describe, expect, it } from 'vitest'
import { makeTask } from '../store/taskHelpers'
import { INBOX_ID } from '../store/storeConstants'
import type { Task } from '../types/task'
import { labelTotals } from './labelTotals'

const log = (id: string, day: string, start: string, end: string, category: string | null): Task => ({
  ...makeTask({ title: id, listId: INBOX_ID, dueDate: day, startTime: start, endTime: end }, 0),
  id,
  kind: 'log',
  completed: true,
  category,
})

describe('labelTotals（#762）', () => {
  it('ラベルごとに今週・今月・これまで（今日まで）。ラベルなしも 1 行、これまでの多い順', () => {
    // 2026-10-14 は水曜（週は月曜から）
    const tasks = [
      log('a', '2026-10-13', '09:00', '11:00', '勉強'),
      log('b', '2026-10-02', '09:00', '10:00', '勉強'),
      log('c', '2026-09-20', '09:00', '12:00', '勉強'),
      log('d', '2026-10-14', '20:00', '20:30', null),
      log('future', '2026-10-20', '09:00', '10:00', '勉強'),
    ]
    expect(labelTotals(tasks, (x) => x.category ?? '', '2026-10-14')).toEqual([
      { key: '勉強', week: 120, month: 180, all: 360 },
      { key: '', week: 30, month: 30, all: 30 },
    ])
  })
})
