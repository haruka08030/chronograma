import { describe, expect, it } from 'vitest'
import { absenceAlertsOn, readAttendanceTerms, type AttendanceTerm, type ClassEventFields } from './classAttendance.ts'

const periods = [{ start: '09:00', end: '10:30' }]
const term = (over: Partial<AttendanceTerm> = {}): AttendanceTerm => ({
  id: 'fall',
  termStart: '2026-10-01',
  termEnd: '2026-10-31',
  absences: {},
  absenceLimits: {},
  courses: [],
  ...over,
})
// 10 月の月曜（5・12・19・26）9:00 の統計学（4 回、休める回数は既定で 1）
const stats: ClassEventFields[] = ['2026-10-05', '2026-10-12', '2026-10-19', '2026-10-26'].map((d) => ({
  title: '統計学',
  scheduledDate: d,
  startTime: '09:00',
  seriesId: 's1',
}))

describe('absenceAlertsOn（#761）', () => {
  it('今日その授業があり、休んだことがあって、あと 1 回以下しか休めない授業だけ', () => {
    const terms = [term({ absences: { 統計学: ['2026-10-05'] } })]
    expect(absenceAlertsOn(stats, periods, terms, '2026-10-12')).toEqual([{ title: '統計学', remaining: 0 }])
    // 授業の無い日・1 度も休んでいない学期は出さない
    expect(absenceAlertsOn(stats, periods, terms, '2026-10-13')).toEqual([])
    expect(absenceAlertsOn(stats, periods, [term()], '2026-10-12')).toEqual([])
    // 休める回数を多く決めていれば出さない
    expect(
      absenceAlertsOn(stats, periods, [term({ absences: { 統計学: ['2026-10-05'] }, absenceLimits: { 統計学: 5 } })], '2026-10-12'),
    ).toEqual([])
  })

  it('時間割の時限に入らない毎週の予定は数えない（授業を追加した名前なら数える）', () => {
    const late = stats.map((e) => ({ ...e, startTime: '19:00' }))
    const terms = [term({ absences: { 統計学: ['2026-10-05'] } })]
    expect(absenceAlertsOn(late, periods, terms, '2026-10-12')).toEqual([])
    expect(
      absenceAlertsOn(late, periods, [term({ absences: { 統計学: ['2026-10-05'] }, courses: ['統計学'] })], '2026-10-12'),
    ).toHaveLength(1)
  })
})

describe('readAttendanceTerms', () => {
  it('学校が無ければ前の版の時間割から 1 つ（学期の日が無ければ欠席した日の幅）', () => {
    const terms = readAttendanceTerms(null, { absences: { 統計学: ['2026-10-12', '2026-10-05'] }, absenceLimits: { 統計学: 2 } }, ['体育'])
    expect(terms).toEqual([
      {
        id: 'legacy',
        termStart: '2026-10-05',
        termEnd: '2026-10-12',
        absences: { 統計学: ['2026-10-12', '2026-10-05'] },
        absenceLimits: { 統計学: 2 },
        courses: ['体育'],
      },
    ])
  })
})
