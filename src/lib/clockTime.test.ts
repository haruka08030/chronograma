import { describe, expect, it } from 'vitest'
import {
  addClockMinutes,
  clockOf,
  endAfterStartEdit,
  endWithinDay,
  isPartialClockInput,
  minutesToTime,
  parseClockInput,
  timeToMinutes,
  toMinutes,
} from './clockTime'

describe('clockTime', () => {
  it('timeToMinutes は保存済みの HH:MM を分にし、欠けた分は 0 とみなす', () => {
    expect(timeToMinutes('07:30')).toBe(450)
    expect(timeToMinutes('24:00')).toBe(1440)
    expect(timeToMinutes('7')).toBe(420)
  })

  it('toMinutes は形の違う入力に null を返す', () => {
    expect(toMinutes('7:5')).toBe(425)
    expect(toMinutes('abc')).toBeNull()
  })

  it('minutesToTime は折り返さず 24:00 も書ける', () => {
    expect(minutesToTime(0)).toBe('00:00')
    expect(minutesToTime(605)).toBe('10:05')
    expect(minutesToTime(1440)).toBe('24:00')
  })

  it('addClockMinutes は 24 時で折り返す', () => {
    expect(addClockMinutes('23:30', 45)).toBe('00:15')
    expect(addClockMinutes('00:10', -20)).toBe('23:50')
  })

  it('endWithinDay は開始＋長さで、日をまたぐ分は 23:59 で止める（開始が 23:59 なら翌 0:00）', () => {
    expect(endWithinDay('10:00', 90)).toBe('11:30')
    expect(endWithinDay('23:00', 120)).toBe('23:59')
    expect(endWithinDay('22:30', 60)).toBe('23:30')
    expect(endWithinDay('23:59', 60)).toBe('00:00')
    expect(endWithinDay('abc', 60)).toBe('')
  })

  it('clockOf は Date の壁時計を HH:MM で返す', () => {
    expect(clockOf(new Date(2026, 9, 3, 9, 5))).toBe('09:05')
  })

  it('endAfterStartEdit: 開始を動かしたら長さを保って終わりをずらし、欠けていればそのまま', () => {
    expect(endAfterStartEdit('10:00', '11:30', '13:00')).toBe('14:30')
    expect(endAfterStartEdit('22:00', '23:30', '23:00')).toBe('23:59')
    expect(endAfterStartEdit('10:00', '11:00', '10:00')).toBe('11:00')
    expect(endAfterStartEdit(null, '11:00', '09:00')).toBe('11:00')
    expect(endAfterStartEdit('10:00', null, '09:00')).toBe('')
    expect(endAfterStartEdit('10:00', '', '09:00')).toBe('')
    expect(endAfterStartEdit('10:00', '', '09:00', 45)).toBe('09:45')
    expect(endAfterStartEdit(null, null, '23:30', 60)).toBe('23:59')
  })

  it('endAfterStartEdit（overnight）: 日をまたげる時間帯は 24 時間で回し、空なら長さで埋める', () => {
    expect(endAfterStartEdit('22:00', '23:30', '23:00', 60, true)).toBe('00:30')
    expect(endAfterStartEdit('23:00', '07:00', '23:30', 60, true)).toBe('07:30')
    expect(endAfterStartEdit('10:00', '10:00', '11:00', 45, true)).toBe('11:45')
    expect(endAfterStartEdit('10:00', '', '23:30', 60, true)).toBe('00:30')
  })
})

describe('parseClockInput（時刻の欄に打った文字）', () => {
  it.each([
    ['9:07', '09:07'],
    ['930', '09:30'],
    ['2130', '21:30'],
    ['21', '21:00'],
    ['21.30', '21:30'],
    ['9p', '21:00'],
    ['9pm', '21:00'],
    ['9 PM', '21:00'],
    ['9:30pm', '21:30'],
    ['930p', '21:30'],
    ['9a', '09:00'],
    ['12am', '00:00'],
    ['12pm', '12:00'],
    ['21時', '21:00'],
    ['21時30分', '21:30'],
    ['9時半', '09:30'],
    ['午後9時', '21:00'],
    ['午前9時半', '09:30'],
    ['午前12時', '00:00'],
    ['午後9:30', '21:30'],
    ['２１：３０', '21:30'],
    ['', ''],
  ])('%s → %s', (raw, want) => {
    expect(parseClockInput(raw)).toBe(want)
  })

  it.each(['25', '9:75', '13pm', '午後13時', 'abc', '9時間', 'p'])('%s は読めない', (raw) => {
    expect(parseClockInput(raw)).toBeNull()
  })

  it('打っている途中の文字は、読めなくても知らせない', () => {
    for (const s of ['9', '9:', '21.', '午後', '午', '21時', '21時3', '午後9時']) expect(isPartialClockInput(s)).toBe(true)
    for (const s of ['abc', '9時間', 'x9']) expect(isPartialClockInput(s)).toBe(false)
  })
})
