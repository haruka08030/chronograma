import { describe, expect, it } from 'vitest'
import {
  commonSleepPlan,
  everyDaySleepSchedule,
  normalizeSleepPast,
  normalizeSleepSchedule,
  sleepEditFrom,
  sameSleepPlan,
  sleepPlanOn,
  sleepSlotsOnDay,
  withSleepScheduleFrom,
  type SleepPast,
  type SleepSchedule,
} from './sleepSchedule'
import { wallMinutes } from './wallTime'

describe('睡眠の予定（#652）', () => {
  // 2026-10-27 は火曜（ISO 2）
  const schedule = normalizeSleepSchedule({
    2: { bed: '23:30', wake: '07:00' },
    3: { bed: '01:00', wake: '09:00' },
    4: { bed: '1:00', wake: 'x' },
  })

  it('壊れた曜日は落とし、曜日は起きる日で引く', () => {
    expect(Object.keys(schedule)).toEqual(['2', '3'])
    expect(sleepPlanOn(schedule, '2026-10-27')).toEqual({ bed: '23:30', wake: '07:00' })
    expect(sleepPlanOn(schedule, '2026-10-26')).toBeNull()
  })

  it('その日の列には、その朝の睡眠（前の晩から）とその夜の睡眠の、この日にかかる区間', () => {
    // 月曜の列: 火曜の朝の睡眠が 23:30 から 24:00 まで
    expect(sleepSlotsOnDay(schedule, '2026-10-26').map((s) => [s.wakeDate, s.seg.startTime, s.seg.endTime])).toEqual([
      ['2026-10-27', '23:30', '24:00'],
    ])
    // 火曜の列: 0:00–7:00（火曜の朝）と、水曜の朝の 1:00–9:00 は水曜の列なので出ない
    expect(sleepSlotsOnDay(schedule, '2026-10-27').map((s) => [s.wakeDate, s.seg.startTime, s.seg.endTime])).toEqual([
      ['2026-10-27', '00:00', '07:00'],
    ])
    expect(sleepSlotsOnDay(schedule, '2026-10-28').map((s) => [s.wakeDate, s.seg.startTime, s.seg.endTime])).toEqual([
      ['2026-10-28', '01:00', '09:00'],
    ])
  })
})

describe('毎日同じ・曜日ごと（#659）', () => {
  const a = { bed: '23:30', wake: '07:00' }
  const b = { bed: '01:00', wake: '09:00' }
  it('7 日とも同じ時刻のときだけ 1 つの時刻', () => {
    expect(sameSleepPlan(everyDaySleepSchedule(a))).toEqual(a)
    expect(sameSleepPlan({ ...everyDaySleepSchedule(a), 7: b })).toBeNull()
    const six = everyDaySleepSchedule(a)
    delete six[3]
    expect(sameSleepPlan(six)).toBeNull()
    expect(sameSleepPlan({})).toBeNull()
  })
  it('まとめるときはいちばん多い時刻、同じ数なら月曜に近い曜日', () => {
    expect(commonSleepPlan({ ...everyDaySleepSchedule(a), 6: b, 7: b })).toEqual(a)
    expect(commonSleepPlan({ 2: b, 3: a })).toEqual(b)
    expect(commonSleepPlan({})).toBeNull()
  })
})

describe('睡眠の予定を直しても前の朝は変えない（#790）', () => {
  // 2026-10-27 は火曜
  const before = everyDaySleepSchedule({ bed: '23:30', wake: '07:00' })
  const after = everyDaySleepSchedule({ bed: '01:00', wake: '08:00' })

  it('まだ寝る時刻になっていなければ今日の朝から、過ぎていれば明日の朝から', () => {
    // 10/27 の朝の睡眠は 10/26 23:30 から。10/26 22:00 に直せば 10/27 の朝から新しい予定
    expect(sleepEditFrom(before, undefined, undefined, '2026-10-27', wallMinutes('2026-10-26', '22:00'))).toBe('2026-10-27')
    // 10/27 12:00 に直したら、今日の朝はもう寝た（10/26 23:30 に始まった）ので 10/28 の朝から
    expect(sleepEditFrom(before, undefined, undefined, '2026-10-27', wallMinutes('2026-10-27', '12:00'))).toBe('2026-10-28')
    expect(sleepEditFrom({}, undefined, undefined, '2026-10-27', wallMinutes('2026-10-27', '12:00'))).toBe('2026-10-27')
  })

  it('直す前の予定を until より前の朝に残し、同じ日に 2 度目は最初の前の予定のまま', () => {
    const next = withSleepScheduleFrom<{ sleepSchedule?: SleepSchedule; sleepPast?: SleepPast }>(
      { sleepSchedule: before },
      after,
      '2026-10-28',
    )
    expect(next.sleepPast).toEqual([{ until: '2026-10-28', schedule: before }])
    expect(sleepPlanOn(next.sleepSchedule!, '2026-10-27', undefined, next.sleepPast)).toEqual({ bed: '23:30', wake: '07:00' })
    expect(sleepPlanOn(next.sleepSchedule!, '2026-10-28', undefined, next.sleepPast)).toEqual({ bed: '01:00', wake: '08:00' })
    const again = withSleepScheduleFrom(next, {}, '2026-10-28')
    expect(again.sleepPast).toEqual(next.sleepPast)
    expect(sleepSlotsOnDay(again.sleepSchedule!, '2026-10-27', undefined, again.sleepPast).map((s) => s.wakeDate)).toEqual(['2026-10-27'])
  })

  it('その朝だけの時刻は前の日でも優先', () => {
    const past = [{ until: '2026-10-28', schedule: before }]
    expect(sleepPlanOn(after, '2026-10-27', { '2026-10-27': null }, past)).toBeNull()
  })

  it('壊れた前の予定は落とし、古い順に並べる', () => {
    expect(
      normalizeSleepPast([
        { until: '2026-10-28', schedule: { 1: { bed: '23:00', wake: '06:00' } } },
        { until: 'x', schedule: {} },
        { until: '2026-10-20', schedule: null },
      ]),
    ).toEqual([
      { until: '2026-10-20', schedule: {} },
      { until: '2026-10-28', schedule: { 1: { bed: '23:00', wake: '06:00' } } },
    ])
  })
})
