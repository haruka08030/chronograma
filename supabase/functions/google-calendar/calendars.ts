/**
 * 1 つのアカウントのカレンダー（#730）。Google カレンダーと同じく、自分のカレンダー・共有された・登録したカレンダーを全部並べ、
 * 出すかどうかは Google のサイドバーのチェック（`selected`）を初期値にして、アプリで変えたもの（`visibility`）を上に重ねる。
 * primary はアプリの中ではいつも `primary` と呼ぶ（予定の ID にカレンダーを付けないので、今までの予定の ID のまま）
 */

export const PRIMARY = 'primary'

/** 一度に読むカレンダーの上限（primary を含む）。これより多く選んでいても、並び順で先のものだけ読む */
export const MAX_SHOWN_CALENDARS = 30

/** カレンダーの ID の長さの上限（受け取る値を絞る） */
const MAX_ID_LENGTH = 512

export type AccessRole = 'owner' | 'writer' | 'reader' | 'freeBusyReader'

/** Calendar API の calendarList の 1 件（使う項目だけ） */
export type CalendarListEntry = {
  id: string
  summary?: string
  summaryOverride?: string
  backgroundColor?: string
  colorId?: string
  accessRole?: string
  primary?: boolean
  selected?: boolean
  hidden?: boolean
  deleted?: boolean
}

/** アプリに返すカレンダー */
export type CalendarInfo = {
  /** primary は `primary` */
  id: string
  name: string
  color: string | null
  colorId: string | null
  accessRole: AccessRole
  primary: boolean
  /** 出すか（アプリで変えたもの → Google のチェック） */
  shown: boolean
  /** Google のチェック（primary はいつも出す）。アプリのチェックをこれと同じにしたら覚えない */
  googleShown: boolean
  /** 今の許可で読めるか（前の許可 `calendar.events.owned` では自分のカレンダーだけ読める） */
  readable: boolean
}

const ROLES: readonly AccessRole[] = ['owner', 'writer', 'reader', 'freeBusyReader']

const isRole = (v: unknown): v is AccessRole => typeof v === 'string' && (ROLES as readonly string[]).includes(v)

/** アプリで変えたチェック（カレンダー ID → 出すか）を受け取れる形にそろえる。おかしな値は捨てる */
export function readVisibility(raw: unknown): Record<string, boolean> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {}
  const out: Record<string, boolean> = {}
  for (const [id, shown] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof shown === 'boolean' && id && id.length <= MAX_ID_LENGTH) out[id] = shown
  }
  return out
}

/**
 * calendarList の行を、アプリに返すカレンダーにする。消した・一覧から外した（`hidden`）カレンダーは出さない。
 * `fullAccess` が無い（前の許可）ときは、自分のもの（owner）だけ読める
 */
export function toCalendars(
  entries: readonly CalendarListEntry[],
  visibility: Record<string, boolean>,
  fullAccess: boolean,
): CalendarInfo[] {
  const out: CalendarInfo[] = []
  for (const e of entries) {
    if (!e.id || e.deleted || e.hidden || !isRole(e.accessRole)) continue
    const primary = e.primary === true
    const id = primary ? PRIMARY : e.id
    const readable = primary || fullAccess || e.accessRole === 'owner'
    // primary は Google でチェックを外していても、アプリで外さない限り出す（今までどおり）
    const googleShown = primary || e.selected === true
    out.push({
      id,
      name: e.summaryOverride || e.summary || e.id,
      color: e.backgroundColor ?? null,
      colorId: e.colorId ?? null,
      accessRole: e.accessRole,
      primary,
      shown: visibility[id] ?? googleShown,
      googleShown,
      readable,
    })
  }
  // primary が一覧に無い（読めなかった）ときも primary は出す
  if (!out.some((c) => c.primary)) {
    out.unshift({
      id: PRIMARY,
      name: '',
      color: null,
      colorId: null,
      accessRole: 'owner',
      primary: true,
      shown: visibility[PRIMARY] ?? true,
      googleShown: true,
      readable: true,
    })
  }
  return out
}

/** 読むカレンダー（出す・読める。primary を先に、上限まで） */
export function calendarsToRead(calendars: readonly CalendarInfo[]): CalendarInfo[] {
  const shown = calendars.filter((c) => c.shown && c.readable)
  return [...shown.filter((c) => c.primary), ...shown.filter((c) => !c.primary)].slice(0, MAX_SHOWN_CALENDARS)
}

/** 書き込みで受け取るカレンダー ID。無ければ primary。おかしな値は null（断る） */
export function readCalendarId(raw: unknown): string | null {
  if (raw === undefined || raw === null || raw === '') return PRIMARY
  if (typeof raw !== 'string') return null
  const id = raw.trim()
  if (!id || id.length > MAX_ID_LENGTH || /[\s/]/.test(id)) return null
  return id
}

/** 書き込める役割（Google と同じく、書き込みの権限があるカレンダーの予定は動かせる） */
export const canWriteRole = (role: AccessRole) => role === 'owner' || role === 'writer'

type Organizer = { self?: boolean; email?: string }

/**
 * その予定をアプリから変えられるか。primary は今までどおり（自分が主催者・変更を許されたゲスト）。
 * ほかのカレンダーは書き込める役割で、主催者が自分かそのカレンダー（共有カレンダーで作った予定）か、変更を許されたもの
 */
export function eventEditable(
  item: { locked?: boolean; organizer?: Organizer; guestsCanModify?: boolean },
  calendar: { id: string; accessRole: AccessRole; primary: boolean },
  calendarRawId: string,
): boolean {
  if (item.locked) return false
  if (!canWriteRole(calendar.accessRole)) return false
  const mine = item.organizer?.self !== false || item.guestsCanModify === true
  if (calendar.primary) return mine
  return mine || item.organizer?.email === calendarRawId
}
