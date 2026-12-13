import { describe, expect, it } from 'vitest'
import type { Task } from '../types/task'
import type { CalendarEvent } from '../types/calendarEvent'
import { dayLoad, daysBeforeDue, dueFits, freeMinutesOfDay, plannedTodoMinutes } from './dayLoad'
import { busyMinutes } from './freeSlots'
import type { EstimateScale } from './estimateActual'
import { TASK_DEFAULTS } from './taskDefaults'

const task = (id: string, over: Partial<Task> = {}): Task => ({
  ...TASK_DEFAULTS,
  id,
  title: id,
  description: '',
  completed: false,
  completedAt: null,
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-01T00:00:00Z',
  order: 0,
  listId: 'inbox',
  sectionId: null,
  parentId: null,
  dueDate: null,
  startTime: null,
  endTime: null,
  priority: 'none',
  tags: [],
  recurrence: null,
  ...over,
})

const DAY = '2026-10-12'
const h = (hh: number, mm = 0) => hh * 60 + mm

const gEvent = (id: string, startTime: string, endTime: string, over: Partial<CalendarEvent> = {}): CalendarEvent => ({
  id,
  summary: id,
  start: '',
  end: '',
  startTime,
  endTime,
  date: DAY,
  isAllDay: false,
  ...over,
})

describe('busyMinutes', () => {
  it('counts overlapping spans once', () => {
    expect(
      busyMinutes([
        { start: h(9), end: h(12) },
        { start: h(11), end: h(13) },
        { start: h(15), end: h(16) },
        { start: h(15, 15), end: h(15, 45) },
      ]),
    ).toBe(h(5))
  })

  it('is 0 with nothing', () => {
    expect(busyMinutes([])).toBe(0)
  })
})

describe('freeMinutesOfDay', () => {
  it('subtracts events (授業・バイト) and Google events from the daily target, not To-Dos or logs', () => {
    const tasks = [
      task('class', { kind: 'event', scheduledDate: DAY, startTime: '09:00', endTime: '12:00' }),
      task('es', { scheduledDate: DAY, startTime: '13:00', endTime: '14:00' }),
      task('log', { kind: 'log', dueDate: DAY, startTime: '13:00', endTime: '14:00' }),
      task('other-day', { kind: 'event', scheduledDate: '2026-10-13', startTime: '09:00', endTime: '12:00' }),
    ]
    const events = [gEvent('zemi', '11:00', '12:30'), gEvent('allday', '', '', { isAllDay: true })]
    // 予定 9:00–12:30（重なりは 1 回）= 3.5 時間
    expect(freeMinutesOfDay(tasks, events, DAY, h(8))).toBe(h(4, 30))
  })

  it('does not go below 0 when events fill more than the target', () => {
    const tasks = [
      task('class', { kind: 'event', scheduledDate: DAY, startTime: '09:00', endTime: '16:00' }),
      task('shift', { kind: 'event', scheduledDate: DAY, startTime: '17:00', endTime: '22:00' }),
    ]
    expect(freeMinutesOfDay(tasks, [], DAY, h(8))).toBe(0)
  })
})

describe('plannedTodoMinutes', () => {
  it('adds timed To-Dos by length and untimed ones by estimate; skips ones without an estimate', () => {
    const tasks = [
      task('report', { scheduledDate: DAY, estimateMinutes: 240 }),
      task('es', { scheduledDate: DAY, startTime: '20:00', endTime: '21:30', estimateMinutes: 30 }),
      task('no-estimate', { scheduledDate: DAY }),
      task('due-only', { dueDate: DAY, estimateMinutes: 30 }),
    ]
    expect(plannedTodoMinutes(tasks, DAY)).toBe(240 + 90 + 30)
  })

  it('leaves out events, logs, deleted, other days and someday / checklist lists; a subtask placed on the day counts (#308)', () => {
    const tasks = [
      task('class', { kind: 'event', scheduledDate: DAY, startTime: '09:00', endTime: '12:00' }),
      task('log', { kind: 'log', dueDate: DAY, startTime: '13:00', endTime: '14:00' }),
      task('child', { scheduledDate: DAY, estimateMinutes: 60, parentId: 'p' }),
      task('deleted', { scheduledDate: DAY, estimateMinutes: 60, deletedAt: '2026-10-01T00:00:00Z' }),
      task('later', { scheduledDate: '2026-10-13', estimateMinutes: 60 }),
      task('someday', { scheduledDate: DAY, estimateMinutes: 60, listId: 'someday' }),
    ]
    expect(plannedTodoMinutes(tasks, DAY, new Set(['someday']))).toBe(60)
  })
})

describe('dayLoad', () => {
  // 授業 9〜12 時・バイト 17〜21 時（7 時間）、目安 8 時間 → 空き 1 時間
  const busyDay = [
    task('class', { kind: 'event', scheduledDate: DAY, startTime: '09:00', endTime: '12:00' }),
    task('shift', { kind: 'event', scheduledDate: DAY, startTime: '17:00', endTime: '21:00' }),
  ]

  it('is over when the placed To-Dos do not fit the free time', () => {
    const tasks = [...busyDay, task('report', { scheduledDate: DAY, estimateMinutes: 120 })]
    expect(dayLoad(tasks, [], DAY, { capacityMinutes: h(8) })).toEqual({
      freeMinutes: h(1),
      plannedMinutes: h(2),
      unscaledMinutes: h(2),
      over: true,
    })
  })

  it('is not over when they fit exactly', () => {
    const tasks = [...busyDay, task('report', { scheduledDate: DAY, estimateMinutes: 60 })]
    expect(dayLoad(tasks, [], DAY, { capacityMinutes: h(8) }).over).toBe(false)
  })

  it('a day with no events has the whole target free', () => {
    expect(dayLoad([], [], DAY, { capacityMinutes: h(8) })).toEqual({
      freeMinutes: h(8),
      plannedMinutes: 0,
      unscaledMinutes: 0,
      over: false,
    })
  })
})

describe('dueFits（締切の見出しの「入りきらない」、#332）', () => {
  it('締切の前日までの日。今日・明日までの締切は今日だけ', () => {
    expect(daysBeforeDue('2026-10-13', '2026-10-13')).toEqual(['2026-10-13'])
    expect(daysBeforeDue('2026-10-13', '2026-10-14')).toEqual(['2026-10-13'])
    expect(daysBeforeDue('2026-10-13', '2026-10-16')).toEqual(['2026-10-13', '2026-10-14', '2026-10-15'])
  })

  it('前の締切の見積もりも足して、締切の前日までの空きと比べる。見積もりの無い行は数えない', () => {
    const free: Record<string, number> = { '2026-10-13': 60, '2026-10-14': 60, '2026-10-15': 60 }
    const fits = dueFits(
      [
        { dueDate: '2026-10-14', tasks: [{ estimateMinutes: 60 }, { estimateMinutes: null }] },
        { dueDate: '2026-10-16', tasks: [{ estimateMinutes: 240 }] },
      ],
      '2026-10-13',
      (k) => free[k] ?? 0,
    )
    expect(fits.get('2026-10-14')).toEqual({ estimateMinutes: 60, unscaledMinutes: 60, freeMinutes: 60, over: false })
    expect(fits.get('2026-10-16')).toEqual({ estimateMinutes: 300, unscaledMinutes: 300, freeMinutes: 180, over: true })
  })

  it('見積もりが無ければ空きが 0 でも入りきる', () => {
    expect(dueFits([{ dueDate: '2026-10-14', tasks: [{ estimateMinutes: null }] }], '2026-10-13', () => 0).get('2026-10-14')!.over).toBe(
      false,
    )
  })
})

describe('見積もりのくせを掛ける（#742）', () => {
  const double: EstimateScale = (task) => ({ minutes: (task.estimateMinutes ?? 0) * 2, ratio: task.estimateMinutes ? 2 : null })

  it('時刻なしの To-Do の見積もりに掛け、掛ける前の時間も返す', () => {
    const tasks = [task('r', { scheduledDate: DAY, estimateMinutes: 60 })]
    expect(dayLoad(tasks, [], DAY, { capacityMinutes: 90, scale: double })).toEqual({
      freeMinutes: 90,
      plannedMinutes: 120,
      unscaledMinutes: 60,
      over: true,
    })
  })

  it('締切までの見積もりにも掛ける', () => {
    const fits = dueFits([{ dueDate: '2026-10-14', tasks: [{ estimateMinutes: 60 }] }], '2026-10-13', () => 90, double)
    expect(fits.get('2026-10-14')).toMatchObject({ estimateMinutes: 120, unscaledMinutes: 60, over: true })
  })
})
