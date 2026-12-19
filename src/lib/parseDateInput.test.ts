import { describe, expect, it } from 'vitest'
import { isPartialDateInput, parseDateInput } from './parseDateInput'

// 2026-12-19（土）
const now = new Date(2026, 11, 19)

describe('parseDateInput（日付の欄に打った文字）', () => {
  it.each([
    ['2027/1/5', '2027-01-05'],
    ['2027-01-05', '2027-01-05'],
    ['2027年1月5日', '2027-01-05'],
    ['12/25', '2026-12-25'],
    ['12月25日', '2026-12-25'],
    ['今日', '2026-12-19'],
    ['明日', '2026-12-20'],
    ['あさって', '2026-12-21'],
    ['１２／２５', '2026-12-25'],
  ])('%s → %s', (raw, want) => {
    expect(parseDateInput(raw, true, now)).toBe(want)
  })

  it('英語も読む', () => {
    expect(parseDateInput('tomorrow', false, now)).toBe('2026-12-20')
    expect(parseDateInput('12/25', false, now)).toBe('2026-12-25')
  })

  it('曜日は次に来るその曜日', () => {
    expect(parseDateInput('金曜', true, now)).toBe('2026-12-25')
    expect(parseDateInput('来週金曜', true, now)).not.toBeNull()
  })

  it.each(['2027/2/30', 'abc', 'レポート 明日', '明日 15:00', ''])('%s は読めない', (raw) => {
    expect(parseDateInput(raw, true, now)).toBeNull()
  })

  it('打っている途中は知らせない', () => {
    for (const s of ['12', '12/', '2027/1', '来週', '12月']) expect(isPartialDateInput(s)).toBe(true)
    expect(isPartialDateInput('abc')).toBe(false)
  })
})
