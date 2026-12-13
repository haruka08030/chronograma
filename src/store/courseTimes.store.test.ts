import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_PERIODS, type Timetable } from '../lib/timetable'
import { courseAttendance, courseSlots, emptyTerm, termCourses, type School } from '../lib/schoolTerms'

// ストアを node で読み込むための最小限の localStorage
beforeAll(() => {
  const mem = new Map<string, string>()
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => mem.get(k) ?? null,
    setItem: (k: string, v: string) => void mem.set(k, v),
    removeItem: (k: string) => void mem.delete(k),
  })
  vi.useFakeTimers({ toFake: ['Date'] })
  // 2026-10-08（木）
  vi.setSystemTime(new Date('2026-10-08T12:00:00'))
})
afterAll(() => {
  vi.useRealTimers()
})
vi.mock('../i18n/config', () => ({
  default: { t: (k: string, o?: { returnObjects?: boolean }) => (o?.returnObjects ? [] : k), language: 'ja' },
}))

const { useTaskStore } = await import('./taskStore')
const { schoolOfState } = await import('./schoolOfState')

const S = () => useTaskStore.getState()
const school = (): School => schoolOfState(S())
const live = () => S().tasks.filter((t) => t.kind === 'event' && !t.deletedAt)
const timetable: Timetable = {
  periods: [...DEFAULT_PERIODS],
  termStart: null,
  termEnd: null,
  skipHolidays: false,
  absences: {},
  absenceLimits: {},
}
/** 後期 2026-10-01〜2026-12-31 */
const TERM = emptyTerm('t1', { termStart: '2026-10-01', termEnd: '2026-12-31' }, '後期')
const term = () => school().terms[0]!

beforeEach(() => {
  useTaskStore.setState({
    tasks: [],
    recentDeletes: [],
    timetable,
    addons: { ...S().addons, school: { terms: [TERM] } },
  })
  while (S().undoLastOperation()) {
    /* 前のテストの履歴を空にする */
  }
})

describe('授業の時間（#518）', () => {
  it('時限に合わない時刻でも、学期の間の毎週の予定を作り、授業の一覧に入れて欠席を数える（休める回数の既定は 1/3）', () => {
    // 火曜 13:10〜14:40（既定の時限に合わない）
    const n = S().addCourseTimes('t1', '統計学', [{ weekday: 2, startTime: '13:10', endTime: '14:40' }])
    // 10/13〜12/29 の火曜 12 回
    expect(n).toBe(12)
    expect(live()).toHaveLength(12)
    expect(live().every((t) => t.startTime === '13:10' && t.endTime === '14:40' && t.title === '統計学')).toBe(true)
    expect(term().courses).toEqual(['統計学'])

    const row = termCourses(S().tasks, timetable.periods, school(), term(), [], []).find((c) => c.title === '統計学')!
    expect(row).toMatchObject({ added: true, fromTimetable: false })
    expect(row.attendance).toMatchObject({ total: 12, limit: 4, limitSet: false })
    expect(courseSlots(S().tasks, term(), '統計学', '2026-10-08')).toEqual([
      expect.objectContaining({ weekdays: [2], startTime: '13:10', endTime: '14:40' }),
    ])
  })

  it('曜日ごとに時刻が違う授業も入る。⌘Z 1 回で授業も予定も戻る', () => {
    S().addCourseTimes('t1', '英語', [
      { weekday: 1, startTime: '09:00', endTime: '10:30' },
      { weekday: 4, startTime: '15:00', endTime: '16:30' },
    ])
    expect(courseSlots(S().tasks, term(), '英語', '2026-10-08').map((s) => [s.weekdays[0], s.startTime])).toEqual([
      [1, '09:00'],
      [4, '15:00'],
    ])
    expect(courseAttendance(S().tasks, timetable.periods, school(), term(), '英語').total).toBe(live().length)
    S().undoLastOperation()
    expect(live()).toHaveLength(0)
    expect(term().courses).toEqual([])
  })

  it('名前を直すと、毎週の予定（過ぎた回も）と欠席も新しい名前になる', () => {
    S().addCourseTimes('t1', '統計学', [{ weekday: 2, startTime: '13:10', endTime: '14:40' }])
    S().setCourseAbsent('統計学', '2026-10-13', true)
    S().renameAddedCourse('統計学', '統計学 I')
    expect(live().every((t) => t.title === '統計学 I')).toBe(true)
    expect(term().courses).toEqual(['統計学 I'])
    expect(courseAttendance(S().tasks, timetable.periods, school(), term(), '統計学 I')).toMatchObject({ total: 12, absent: 1 })
  })

  it('一覧から外すと、今日から後の回をゴミ箱へ（過ぎた回は残す）', () => {
    // 月曜 10/5（過ぎた回）から作れるように、学期の始まりの前の日付にする
    vi.setSystemTime(new Date('2026-09-30T12:00:00'))
    S().addCourseTimes('t1', '統計学', [{ weekday: 1, startTime: '13:10', endTime: '14:40' }])
    vi.setSystemTime(new Date('2026-10-08T12:00:00'))
    S().removeCourse('t1', '統計学', false)
    expect(term().courses).toEqual([])
    expect(live().map((t) => t.scheduledDate)).toEqual(['2026-10-05'])
  })
})
