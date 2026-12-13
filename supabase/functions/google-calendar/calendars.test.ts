import { describe, expect, it } from 'vitest'
import {
  calendarsToRead,
  eventEditable,
  MAX_SHOWN_CALENDARS,
  readCalendarId,
  readVisibility,
  toCalendars,
  type CalendarListEntry,
} from './calendars.ts'

const primary: CalendarListEntry = {
  id: 'me@gmail.com',
  summary: 'me@gmail.com',
  accessRole: 'owner',
  primary: true,
  selected: true,
  backgroundColor: '#9fe1e7',
}
const club: CalendarListEntry = { id: 'club@group.calendar.google.com', summary: 'サークル', accessRole: 'writer', selected: true }
const school: CalendarListEntry = {
  id: 'school@group.calendar.google.com',
  summary: '大学',
  summaryOverride: '時間割',
  accessRole: 'reader',
  selected: false,
}
const friend: CalendarListEntry = { id: 'friend@gmail.com', summary: 'friend', accessRole: 'freeBusyReader', selected: true }
const mine2: CalendarListEntry = { id: 'side@group.calendar.google.com', summary: 'バイト', accessRole: 'owner', selected: true }

describe('toCalendars', () => {
  it('primary は primary と呼び、出すかは Google のチェック（primary はいつも）・名前は自分で付けた名前', () => {
    const list = toCalendars([primary, club, school], {}, true)
    expect(list.map((c) => [c.id, c.name, c.shown, c.googleShown])).toEqual([
      ['primary', 'me@gmail.com', true, true],
      ['club@group.calendar.google.com', 'サークル', true, true],
      ['school@group.calendar.google.com', '時間割', false, false],
    ])
  })

  it('アプリで変えたチェックが Google のチェックより先', () => {
    const list = toCalendars([primary, club, school], { primary: false, 'school@group.calendar.google.com': true }, true)
    expect(list.map((c) => c.shown)).toEqual([false, true, true])
    expect(list.map((c) => c.googleShown)).toEqual([true, true, false])
  })

  it('前の許可（自分のカレンダーだけ）では、自分のもの以外は読めない', () => {
    const list = toCalendars([primary, club, mine2], {}, false)
    expect(list.map((c) => [c.id, c.readable])).toEqual([
      ['primary', true],
      ['club@group.calendar.google.com', false],
      ['side@group.calendar.google.com', true],
    ])
  })

  it('消した・一覧から外したカレンダーは出さない。primary が無くても primary は出す', () => {
    const list = toCalendars(
      [
        { ...club, hidden: true },
        { ...school, deleted: true },
      ],
      {},
      true,
    )
    expect(list.map((c) => c.id)).toEqual(['primary'])
  })
})

describe('calendarsToRead', () => {
  it('出す・読めるものだけ、primary を先に、上限まで', () => {
    const many = Array.from({ length: MAX_SHOWN_CALENDARS + 5 }, (_, i) => ({ ...club, id: `c${i}@group.calendar.google.com` }))
    const list = calendarsToRead(toCalendars([...many, primary, school], {}, true))
    expect(list[0]!.id).toBe('primary')
    expect(list).toHaveLength(MAX_SHOWN_CALENDARS)
    expect(list.some((c) => c.id === school.id)).toBe(false)
  })
})

describe('eventEditable', () => {
  const info = (entry: CalendarListEntry) => toCalendars([primary, entry], {}, true).find((c) => c.id === entry.id)!
  const primaryInfo = toCalendars([primary], {}, true)[0]!

  it('primary は今までどおり（主催者・変更を許されたゲスト）', () => {
    expect(eventEditable({}, primaryInfo, 'primary')).toBe(true)
    expect(eventEditable({ organizer: { self: false } }, primaryInfo, 'primary')).toBe(false)
    expect(eventEditable({ organizer: { self: false }, guestsCanModify: true }, primaryInfo, 'primary')).toBe(true)
    expect(eventEditable({ locked: true }, primaryInfo, 'primary')).toBe(false)
  })

  it('共有カレンダーで作った予定（主催者がそのカレンダー）は、書き込めるなら動かせる', () => {
    const organizer = { self: false, email: club.id }
    expect(eventEditable({ organizer }, info(club), club.id)).toBe(true)
    expect(eventEditable({ organizer: { self: false, email: 'x@gmail.com' } }, info(club), club.id)).toBe(false)
  })

  it('見るだけ・空き時間だけのカレンダーは動かせない', () => {
    expect(eventEditable({ organizer: { email: school.id } }, info(school), school.id)).toBe(false)
    expect(eventEditable({}, info(friend), friend.id)).toBe(false)
  })
})

describe('readVisibility / readCalendarId', () => {
  it('おかしな値は捨てる', () => {
    expect(readVisibility({ a: true, b: 'yes', c: false })).toEqual({ a: true, c: false })
    expect(readVisibility(['a'])).toEqual({})
  })

  it('カレンダー ID は無ければ primary、`/` や空白を含むものは断る', () => {
    expect(readCalendarId(undefined)).toBe('primary')
    expect(readCalendarId('club@group.calendar.google.com')).toBe('club@group.calendar.google.com')
    expect(readCalendarId('a/b')).toBeNull()
    expect(readCalendarId(3)).toBeNull()
  })
})
