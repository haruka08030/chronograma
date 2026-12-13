import { describe, expect, it } from 'vitest'
import { pastLogRange } from './pastLogRange'

const today = { viewingToday: true, nowMinutes: 90 } // 01:30
const past = { viewingToday: false, nowMinutes: 90 }

describe('後から記録の日（#787）', () => {
  it('深夜に今日の画面で昨夜の 23:00–01:00 を入れると、前の日から今日までの記録', () => {
    expect(pastLogRange('2026-12-15', '23:00', '01:00', today)).toEqual({
      startDate: '2026-12-14',
      endDate: '2026-12-15',
      untilNextDay: false,
      fromPrevDay: true,
      future: false,
    })
  })

  it('前の日から始まっても、終わりが今より後なら記録できない', () => {
    expect(pastLogRange('2026-12-15', '23:00', '02:00', today).future).toBe(true)
  })

  it('過ぎた日の 23:00–01:00 は今までどおり「翌日まで」', () => {
    expect(pastLogRange('2026-12-14', '23:00', '01:00', past)).toMatchObject({
      startDate: '2026-12-14',
      endDate: '2026-12-15',
      untilNextDay: true,
      fromPrevDay: false,
      future: false,
    })
  })

  it('今日の日中に開始が今より前で日をまたぐなら、今より先にかかるので記録できない', () => {
    expect(pastLogRange('2026-12-15', '01:00', '00:30', { viewingToday: true, nowMinutes: 14 * 60 }).future).toBe(true)
  })

  it('またがない記録は見ている日。今日は終わりが今より後なら記録できない', () => {
    expect(pastLogRange('2026-12-15', '00:30', '01:00', today)).toMatchObject({ startDate: '2026-12-15', endDate: null, future: false })
    expect(pastLogRange('2026-12-15', '01:00', '02:00', today).future).toBe(true)
  })
})
