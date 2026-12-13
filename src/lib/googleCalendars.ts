import type { CalendarEvent } from '../types/calendarEvent'

/**
 * Google のカレンダー（#730）。自分のカレンダー・共有された・登録したカレンダーを Google カレンダーと同じく全部並べ、
 * 出すかは Google のサイドバーのチェックを初期値に、アプリで変えたもの（`addons.googleCalendars`、端末間で同期）を重ねる。
 *
 * 予定の ID: primary の予定は Google の ID のまま（今までの色・自分の時間・やらなかった予定のキーをそのまま使う）。
 * ほかのカレンダーの予定は「カレンダー ID / 予定 ID」（カレンダー ID にも予定 ID にも `/` は入らない）。
 * 繰り返しの ID（`recurringEventId`）も同じ形にする
 */

export const PRIMARY_CALENDAR = 'primary'
const SEP = '/'

export type GoogleCalendarRole = 'owner' | 'writer' | 'reader' | 'freeBusyReader'

/** Edge Function `google-calendar` が返すカレンダー（`calendars.ts` の `CalendarInfo`） */
export type GoogleCalendarInfo = {
  /** primary は `primary` */
  id: string
  name: string
  color: string | null
  colorId: string | null
  accessRole: GoogleCalendarRole
  primary: boolean
  /** 出すか（アプリで変えたもの → Google のチェック） */
  shown: boolean
  /** Google のチェック（primary はいつも出す） */
  googleShown: boolean
  /** 今の許可で読めるか（前の許可では自分のカレンダーだけ） */
  readable: boolean
}

/** アプリで変えたチェック（カレンダー ID → 出すか） */
export type CalendarVisibility = Record<string, boolean>

/** 持てるチェックの数・ID の長さ（`user_addons` の大きさの上限に十分収まる） */
export const CALENDAR_VISIBILITY_MAX = 100
const ID_MAX = 512

/** アプリの中の予定の ID（primary はそのまま） */
export function scopedGoogleId(calendarId: string | null | undefined, rawId: string): string {
  return !calendarId || calendarId === PRIMARY_CALENDAR ? rawId : `${calendarId}${SEP}${rawId}`
}

/** アプリの中の予定の ID を、カレンダーと Google の予定の ID に分ける */
export function googleEventRef(id: string): { calendarId: string; eventId: string } {
  const at = id.lastIndexOf(SEP)
  return at < 0 ? { calendarId: PRIMARY_CALENDAR, eventId: id } : { calendarId: id.slice(0, at), eventId: id.slice(at + 1) }
}

/** 予定のカレンダー */
export const calendarOf = (e: Pick<CalendarEvent, 'calendarId'>): string => e.calendarId ?? PRIMARY_CALENDAR

/** 書き込める役割（Google と同じく、書き込みの権限があるカレンダーには作れる・動かせる） */
export const isWritableCalendar = (c: GoogleCalendarInfo) => c.readable && (c.accessRole === 'owner' || c.accessRole === 'writer')

/** Google の「マイカレンダー」（自分のもの）か。ほかは「他のカレンダー」 */
export const isMyCalendar = (c: GoogleCalendarInfo) => c.accessRole === 'owner'

/** 保存・同期から読んだチェックをそろえる */
export function normalizeCalendarVisibility(raw: unknown): CalendarVisibility {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {}
  const out: CalendarVisibility = {}
  let n = 0
  for (const [id, shown] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof shown !== 'boolean' || !id || id.length > ID_MAX || id.includes(SEP)) continue
    out[id] = shown
    if (++n >= CALENDAR_VISIBILITY_MAX) break
  }
  return out
}

/** そのカレンダーを出すか（アプリで変えたもの → 前に取ったカレンダーの一覧 → 出す） */
export function isCalendarShown(id: string, visibility: CalendarVisibility, calendars: readonly GoogleCalendarInfo[]): boolean {
  return visibility[id] ?? calendars.find((c) => c.id === id)?.shown ?? true
}

/** 出さないカレンダーの予定を外す（チェックを外したとき、取り直すのを待たずに消す） */
export function shownCalendarEvents<T extends Pick<CalendarEvent, 'calendarId'>>(
  events: T[],
  visibility: CalendarVisibility,
  calendars: readonly GoogleCalendarInfo[],
): T[] {
  return events.every((e) => isCalendarShown(calendarOf(e), visibility, calendars))
    ? events
    : events.filter((e) => isCalendarShown(calendarOf(e), visibility, calendars))
}

/** 同期・送るときのキー（並びを変えても同じ）。取得の範囲のキーに入れる */
export function visibilityKey(visibility: CalendarVisibility): string {
  return Object.keys(visibility)
    .sort()
    .map((id) => `${id}=${visibility[id] ? 1 : 0}`)
    .join(',')
}

/** チェックを変えた値。Google のチェックと同じにしたら覚えない（Google 側で変えたら付いていく） */
export function withCalendarShown(
  visibility: CalendarVisibility,
  calendar: Pick<GoogleCalendarInfo, 'id' | 'googleShown'>,
  shown: boolean,
): CalendarVisibility {
  const next = { ...visibility }
  if (shown === calendar.googleShown) delete next[calendar.id]
  else next[calendar.id] = shown
  return normalizeCalendarVisibility(next)
}

/** 予定の作成先・移す先に並べるカレンダー（書き込めるもの。primary を先に） */
export function writableCalendars(calendars: readonly GoogleCalendarInfo[]): GoogleCalendarInfo[] {
  const list = calendars.filter(isWritableCalendar)
  return [...list.filter((c) => c.primary), ...list.filter((c) => !c.primary)]
}
