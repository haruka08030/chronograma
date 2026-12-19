import { describe, expect, it } from 'vitest'
import { makeTask, applyTaskPatch } from '../store/taskHelpers'
import { planCrossesDay, planDateKeys, planEndDate, planSegmentOnDay } from './planEndDate'

const plan = (startTime: string, endTime: string) =>
  makeTask({ title: 'バイト', listId: 'inbox', kind: 'event', scheduledDate: '2026-12-19', startTime, endTime }, 0)

describe('日をまたぐ予定（#799）', () => {
  it('終わりが開始より前なら翌日まで（作るとき・直したとき）', () => {
    const t = plan('22:00', '01:00')
    expect(t.endDate).toBe('2026-12-20')
    expect(planCrossesDay(t)).toBe(true)
    expect(planDateKeys(t)).toEqual(['2026-12-19', '2026-12-20'])
    expect(planSegmentOnDay(t, '2026-12-19')).toEqual({ startTime: '22:00', endTime: '24:00' })
    expect(planSegmentOnDay(t, '2026-12-20')).toEqual({ startTime: '00:00', endTime: '01:00' })
    const back = applyTaskPatch(t, { endTime: '23:00' })
    expect(back.endDate).toBeNull()
    expect(applyTaskPatch(back, { scheduledDate: '2026-12-24', endTime: '02:00' }).endDate).toBe('2026-12-25')
  })

  it('0:00 ちょうどに終わる予定は翌日の 0:00 までで、翌日の列には出さない', () => {
    const t = plan('23:00', '00:00')
    expect(t.endDate).toBe('2026-12-20')
    expect(planCrossesDay(t)).toBe(false)
    expect(planDateKeys(t)).toEqual(['2026-12-19'])
  })

  it('記録・睡眠は触らない', () => {
    expect(planEndDate({ kind: 'log', scheduledDate: null, startTime: '23:00', endTime: '01:00', endDate: null })).toBeUndefined()
  })

  it('時刻の無い何日もの予定は、実行日を動かすと同じ日数ずらす（#802）', () => {
    const t = makeTask({ title: '文化祭', listId: 'inbox', kind: 'event', scheduledDate: '2026-11-01', endDate: '2026-11-03' }, 0)
    expect(t.endDate).toBe('2026-11-03')
    expect(applyTaskPatch(t, { scheduledDate: '2026-11-08' }).endDate).toBe('2026-11-10')
    expect(applyTaskPatch(t, { endDate: '2026-10-30' }).endDate).toBeNull()
  })
})
