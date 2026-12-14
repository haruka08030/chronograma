import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Habit } from '../types/habit'
import type { Task } from '../types/task'
import { buildHabitRecordIndex, habitDayStatus } from './habitTiming'
import { habitSlotsOnDay } from './habitSlots'
import { sleepNightOn } from './sleep'
import { reanchorTasks } from './taskTimeZone'
import { instantFromWall, setAppTimeZoneSetting } from './timeZone'
import {
  inferZoneHistory,
  livedZoneOn,
  normalizeZoneHistory,
  setZoneHistory,
  withZoneChange,
  zoneHistoryAfter,
  ZONE_HISTORY_START,
  type ZoneChange,
} from './zoneHistory'

const TOKYO = 'Asia/Tokyo'
const NY = 'America/New_York'
const TODAY_NY = '2026-12-13'

function habit(patch: Partial<Habit> = {}): Habit {
  return {
    id: 'h',
    title: 'ジム',
    color: '#E67C73',
    timeMode: 'range',
    startTime: '18:00',
    endTime: '19:00',
    frequency: { type: 'daily' },
    createdAt: '2026-11-01T00:00:00.000Z',
    updatedAt: '2026-11-01T00:00:00.000Z',
    completedDates: [],
    archivedAt: null,
    ...patch,
  }
}

function log(id: string, patch: Partial<Task>): Task {
  return {
    id,
    title: 'ジム',
    kind: 'log',
    description: '',
    completed: true,
    completedAt: null,
    createdAt: '2026-11-01T00:00:00.000Z',
    updatedAt: '2026-11-01T00:00:00.000Z',
    order: 0,
    listId: 'inbox',
    sectionId: null,
    parentId: null,
    dueDate: null,
    dueTime: null,
    scheduledDate: null,
    endDate: null,
    startTime: null,
    endTime: null,
    location: null,
    color: null,
    priority: 'none',
    tags: [],
    recurrence: null,
    timeZoneAnchor: TOKYO,
    ...patch,
  } as Task
}

describe('zoneHistory', () => {
  it('normalizeZoneHistory: 並べ、同じ日は後のもの、続けて同じタイムゾーンは 1 つ、知らない名前は落とす', () => {
    expect(
      normalizeZoneHistory([
        { from: '2026-12-10', zone: NY },
        { from: ZONE_HISTORY_START, zone: TOKYO },
        { from: '2026-12-10', zone: 'Europe/London' },
        { from: '2026-12-11', zone: 'Europe/London' },
        { from: '2026-12-12', zone: 'Mars/Base' },
        'x',
      ]),
    ).toEqual([
      { from: ZONE_HISTORY_START, zone: TOKYO },
      { from: '2026-12-10', zone: 'Europe/London' },
    ])
  })

  it('livedZoneOn: 変わり目より前の日は前のタイムゾーン、今日から先は今のタイムゾーン', () => {
    const list: ZoneChange[] = [
      { from: ZONE_HISTORY_START, zone: TOKYO },
      { from: '2026-12-10', zone: 'Europe/London' },
    ]
    expect(livedZoneOn('2026-12-01', list, NY, TODAY_NY)).toBe(TOKYO)
    expect(livedZoneOn('2026-12-11', list, NY, TODAY_NY)).toBe('Europe/London')
    expect(livedZoneOn(TODAY_NY, list, NY, TODAY_NY)).toBe(NY)
    expect(livedZoneOn('2026-12-01', [], NY, TODAY_NY)).toBe(NY)
  })

  it('withZoneChange: 初めての変化は前のタイムゾーンを最初に置き、同じ日に戻したら消える', () => {
    const moved = withZoneChange([], TOKYO, NY, TODAY_NY)
    expect(moved).toEqual([
      { from: ZONE_HISTORY_START, zone: TOKYO },
      { from: TODAY_NY, zone: NY },
    ])
    expect(withZoneChange(moved, NY, NY, TODAY_NY)).toBe(moved)
    expect(withZoneChange(moved, NY, TOKYO, TODAY_NY)).toEqual([{ from: ZONE_HISTORY_START, zone: TOKYO }])
    expect(withZoneChange([], NY, NY, TODAY_NY)).toEqual([])
  })

  it('inferZoneHistory: 書き直す前の記録の印から日ごとに推す。今と違う印が無ければ null', () => {
    const tasks = [
      log('a', { dueDate: '2026-12-01', startTime: '18:00', endTime: '19:00', timeZoneAnchor: TOKYO }),
      log('b', { dueDate: '2026-12-08', startTime: '18:00', endTime: '19:00', timeZoneAnchor: 'Europe/London' }),
      log('c', { dueDate: '2026-12-12', startTime: '18:00', endTime: '19:00', timeZoneAnchor: NY }),
    ]
    expect(inferZoneHistory(tasks, NY, TODAY_NY)).toEqual([
      { from: ZONE_HISTORY_START, zone: TOKYO },
      { from: '2026-12-08', zone: 'Europe/London' },
      { from: '2026-12-12', zone: NY },
    ])
    expect(inferZoneHistory([tasks[2]!], NY, TODAY_NY)).toBeNull()
  })

  it('zoneHistoryAfter: 履歴があれば最後と今を比べ、無ければ記録から推す', () => {
    const list: ZoneChange[] = [{ from: ZONE_HISTORY_START, zone: TOKYO }]
    expect(zoneHistoryAfter(list, [], NY, TODAY_NY)).toEqual([...list, { from: TODAY_NY, zone: NY }])
    expect(zoneHistoryAfter([], [], NY, TODAY_NY)).toEqual([])
  })
})

describe('タイムゾーンを変えた後の前の日の習慣・睡眠（#791）', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(instantFromWall(TODAY_NY, '13:00', NY))
    setAppTimeZoneSetting(NY)
  })
  afterEach(() => {
    setZoneHistory([])
    setAppTimeZoneSetting(null)
    vi.useRealTimers()
  })

  // 東京で 12/10 18:00–19:00 にジムをした記録と、12/9 23:30 → 12/10 7:00 の睡眠。ニューヨークに移ると同じ瞬間の 12/10 4:00–5:00・12/9 9:30–17:00
  const tokyoTasks = () => [
    log('gym', { dueDate: '2026-12-10', startTime: '18:00', endTime: '19:00', habitId: 'h' }),
    log('sleep', { title: '睡眠', kind: 'sleep', dueDate: '2026-12-09', endDate: '2026-12-10', startTime: '23:30', endTime: '07:00' }),
  ]

  it('履歴が無いと、ずれた記録で時間外になる（前のふるまい）', () => {
    const tasks = reanchorTasks(tokyoTasks(), NY)
    expect(tasks[0]).toMatchObject({ dueDate: '2026-12-10', startTime: '04:00', endTime: '05:00' })
    expect(habitDayStatus(habit(), '2026-12-10', buildHabitRecordIndex(tasks))).toBe('offTime')
  })

  it('その日を過ごしたタイムゾーンの時刻で比べるので、達成のまま', () => {
    const before = tokyoTasks()
    setZoneHistory(inferZoneHistory(before, NY, TODAY_NY)!)
    const tasks = reanchorTasks(before, NY)
    expect(habitDayStatus(habit(), '2026-12-10', buildHabitRecordIndex(tasks))).toBe('done')
  })

  it('前の日の枠は、同じ瞬間の今のタイムゾーンの位置に出し、動かさない印を付ける', () => {
    const before = tokyoTasks()
    setZoneHistory(inferZoneHistory(before, NY, TODAY_NY)!)
    const tasks = reanchorTasks(before, NY)
    const slots = habitSlotsOnDay([habit()], '2026-12-10', buildHabitRecordIndex(tasks)).filter((s) => s.slotDate === '2026-12-10')
    expect(slots).toHaveLength(1)
    expect(slots[0]).toMatchObject({ seg: { startTime: '04:00', endTime: '05:00' }, foreignZone: true })
    expect(slots[0]!.slot).toMatchObject({ startTime: '04:00', endTime: '05:00' })
  })

  it('睡眠の寝た・起きた時刻はその日を過ごしたタイムゾーンの時刻', () => {
    const before = tokyoTasks()
    setZoneHistory(inferZoneHistory(before, NY, TODAY_NY)!)
    const tasks = reanchorTasks(before, NY)
    expect(sleepNightOn(tasks, '2026-12-10')).toMatchObject({ bed: '23:30', wake: '07:00', minutes: 450 })
  })
})
