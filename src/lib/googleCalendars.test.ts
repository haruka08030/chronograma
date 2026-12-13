import { describe, expect, it } from 'vitest'
import {
  googleEventRef,
  isCalendarShown,
  normalizeCalendarVisibility,
  scopedGoogleId,
  shownCalendarEvents,
  visibilityKey,
  withCalendarShown,
  writableCalendars,
  type GoogleCalendarInfo,
} from './googleCalendars'

const cal = (id: string, over: Partial<GoogleCalendarInfo> = {}): GoogleCalendarInfo => ({
  id,
  name: id,
  color: null,
  colorId: null,
  accessRole: 'owner',
  primary: id === 'primary',
  shown: true,
  googleShown: true,
  readable: true,
  ...over,
})

describe('予定の ID', () => {
  it('primary は Google の ID のまま、ほかは「カレンダー ID / 予定 ID」', () => {
    expect(scopedGoogleId(undefined, 'abc')).toBe('abc')
    expect(scopedGoogleId('primary', 'abc')).toBe('abc')
    expect(scopedGoogleId('club@group.calendar.google.com', 'abc_20261201T010000Z')).toBe(
      'club@group.calendar.google.com/abc_20261201T010000Z',
    )
  })

  it('分けると元に戻る', () => {
    expect(googleEventRef('abc')).toEqual({ calendarId: 'primary', eventId: 'abc' })
    expect(googleEventRef('ja.japanese#holiday@group.v.calendar.google.com/x1')).toEqual({
      calendarId: 'ja.japanese#holiday@group.v.calendar.google.com',
      eventId: 'x1',
    })
  })
})

describe('出すカレンダー', () => {
  const calendars = [cal('primary'), cal('club', { shown: false, googleShown: false })]

  it('アプリで変えたもの → 一覧 → 出す', () => {
    expect(isCalendarShown('club', {}, calendars)).toBe(false)
    expect(isCalendarShown('club', { club: true }, calendars)).toBe(true)
    expect(isCalendarShown('unknown', {}, calendars)).toBe(true)
  })

  it('出さないカレンダーの予定を外す（全部出すなら同じ配列）', () => {
    const events = [{ id: 'a' }, { id: 'club/b', calendarId: 'club' }]
    expect(shownCalendarEvents(events, {}, calendars).map((e) => e.id)).toEqual(['a'])
    expect(shownCalendarEvents(events, { club: true }, calendars)).toBe(events)
  })

  it('Google のチェックと同じにしたら覚えない', () => {
    const club = calendars[1]!
    expect(withCalendarShown({}, club, true)).toEqual({ club: true })
    expect(withCalendarShown({ club: true }, club, false)).toEqual({})
  })

  it('キーは並びによらない', () => {
    expect(visibilityKey({ b: true, a: false })).toBe(visibilityKey({ a: false, b: true }))
  })

  it('読めない値は捨てる', () => {
    expect(normalizeCalendarVisibility({ a: true, 'x/y': true, b: 1 })).toEqual({ a: true })
  })
})

describe('writableCalendars', () => {
  it('書き込めて読めるものだけ、primary が先', () => {
    const list = writableCalendars([
      cal('club', { accessRole: 'writer' }),
      cal('school', { accessRole: 'reader' }),
      cal('old', { readable: false }),
      cal('primary'),
    ])
    expect(list.map((c) => c.id)).toEqual(['primary', 'club'])
  })
})
