import { calendarColorHex, googleEventHex, hasOwnEventColor } from './googleColors'
import type { CalendarEvent } from '../types/calendarEvent'
import { getSupabase, isSupabaseConfigured } from './supabase'
import { isNetworkErrorMessage } from './errorMessages'
import { reportFailure } from './errorReport'
import { classifyFunctionError, functionErrorMessage } from './functionError'
import { appTimeZone, fromAppWall, instantFromWall, wallInZone } from './timeZone'
import { fromDateKey } from './dateKey'
import { minutesToTime, pad2, timeToMinutes } from './clockTime'
import { forgetGoogleConnected } from './googleConnectedHint'
import { clearGoogleEventCache, dropCachedGoogleEvent } from './googleEventCache'
import i18n from '../i18n/config'
import {
  type CalendarVisibility,
  type GoogleCalendarInfo,
  googleEventRef,
  PRIMARY_CALENDAR,
  scopedGoogleId,
  visibilityKey,
} from './googleCalendars'

type GoogleCalendarPayload = {
  ok?: boolean
  connected?: boolean
  events?: CalendarEvent[]
  error?: string
  code?: string
}

/** 関数が断ったときのエラー。`code` は関数が付けた見分け（`google_auth_expired` など。付いていなければ null） */
export class GoogleCalendarError extends Error {
  readonly code: string | null
  /** 関数まで届かなかった（待てば直る） */
  readonly network: boolean
  constructor(message: string, code: string | null, network = false) {
    super(message)
    this.name = 'GoogleCalendarError'
    this.code = code
    this.network = network
  }
}

async function invokeGoogleCalendar<T extends GoogleCalendarPayload>(body: Record<string, unknown>): Promise<T> {
  const sb = getSupabase()
  if (!sb) throw new Error('Supabase is not configured')

  const { data, error } = await sb.functions.invoke('google-calendar', { body })

  // 関数は失敗を 4xx / 5xx で返す（本文は { ok: false, error, code? }）。古い関数は 200 で { ok: false } を返す
  if (error) {
    const info = await classifyFunctionError(error)
    throw new GoogleCalendarError(await functionErrorMessage(error), info.code, info.kind === 'network')
  }

  const payload = (data ?? {}) as T
  if (payload.error && payload.ok === false) {
    throw new GoogleCalendarError(payload.error, payload.code ?? null)
  }
  return payload
}

/**
 * Google への書き込みが断られた理由。
 * - `not_connected` / `auth_expired`: つながっていない・切れた（つなぎ直すまで送れない）
 * - `scope`: 書き込みの許可が無い
 * - `read_only`: その予定を変える権限が無い（その予定だけ送れない）
 * - `deleted`: Google で消された予定
 * - `rate_limited` / `network`: 待てば送れる
 * - `failed`: それ以外（Google の一時的な失敗など）
 */
export type GoogleWriteFailure =
  'not_connected' | 'auth_expired' | 'scope' | 'read_only' | 'deleted' | 'rate_limited' | 'network' | 'failed'

const FAILURE_BY_CODE: Record<string, GoogleWriteFailure> = {
  google_not_connected: 'not_connected',
  google_auth_expired: 'auth_expired',
  google_scope_missing: 'scope',
  google_read_only: 'read_only',
  google_deleted: 'deleted',
  google_rate_limited: 'rate_limited',
}

/** 関数の `code` で見分ける。code の無いエラーは、回線の失敗・送りすぎと、前の版の関数が code を付けずに返す 2 つだけ文言で見る */
export function googleWriteFailure(e: unknown): GoogleWriteFailure {
  if (e instanceof GoogleCalendarError && e.network) return 'network'
  const code = e instanceof GoogleCalendarError ? e.code : null
  if (code) return FAILURE_BY_CODE[code] ?? 'failed'
  const message = e instanceof Error ? e.message : String(e)
  // 関数まで届かなかった（supabase-js の FunctionsFetchError）
  if (isNetworkErrorMessage(message) || /failed to send a request to the edge function/i.test(message)) return 'network'
  if (isGoogleRateLimitMessage(message)) return 'rate_limited'
  // 前の版の関数（code なし）: つながっていない・書き込みの許可が無い
  if (/google calendar not connected/i.test(message)) return 'not_connected'
  if (/write scope not granted/i.test(message)) return 'scope'
  return 'failed'
}

// 見られるカレンダー（自分の・共有された・登録した）の予定の読み書き（calendar.events）＋カレンダーの一覧と色（calendarlist.readonly）。
// Edge Function `google-calendar` の SCOPES とそろえる
const SCOPES = 'https://www.googleapis.com/auth/calendar.events https://www.googleapis.com/auth/calendar.calendarlist.readonly'
const GCAL_OAUTH_STATE_KEY = 'chronograma_gcal_oauth_state'
const GOOGLE_AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth'

export function getClientId(): string | undefined {
  return import.meta.env.VITE_GOOGLE_CLIENT_ID as string | undefined
}

export function isGoogleAvailable(): boolean {
  return isSupabaseConfigured && Boolean(getClientId())
}

export function getGoogleRedirectUri(): string {
  if (typeof window === 'undefined') return ''
  return window.location.origin
}

export function initGoogleAuth(): Promise<void> {
  if (!isSupabaseConfigured) {
    return Promise.reject(new Error('Supabase is not configured'))
  }
  return Promise.resolve()
}

function startDirectGoogleOAuth(): void {
  const clientId = getClientId()
  if (!clientId) {
    throw new Error('VITE_GOOGLE_CLIENT_ID is not configured')
  }

  const state = crypto.randomUUID()
  sessionStorage.setItem(GCAL_OAUTH_STATE_KEY, state)

  const redirectUri = getGoogleRedirectUri()
  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: 'code',
    scope: SCOPES,
    access_type: 'offline',
    prompt: 'consent',
    include_granted_scopes: 'true',
    state,
  })

  window.location.assign(`${GOOGLE_AUTH_URL}?${params}`)
}

/** 読み取りだけでつないでいる人が、書き込みを許可し直す（同意画面を出し直す） */
export function requestGoogleWriteAccess(): void {
  startDirectGoogleOAuth()
}

export async function signIn(): Promise<string> {
  const sb = getSupabase()
  if (!sb) throw new Error('Supabase is not configured')
  if (!getClientId()) throw new Error('VITE_GOOGLE_CLIENT_ID is not configured')

  if ((await googleConnectionState()) === 'connected') return ''

  startDirectGoogleOAuth()
  return ''
}

export function hasGoogleOAuthCallbackInUrl(): boolean {
  if (typeof window === 'undefined') return false
  const params = new URLSearchParams(window.location.search)
  return params.has('code') && params.has('state')
}

export async function handleGoogleOAuthCallback(): Promise<boolean> {
  if (typeof window === 'undefined' || !hasGoogleOAuthCallbackInUrl()) return false

  const params = new URLSearchParams(window.location.search)
  const code = params.get('code')
  const state = params.get('state')
  const savedState = sessionStorage.getItem(GCAL_OAUTH_STATE_KEY)
  const oauthError = params.get('error')

  if (oauthError) {
    sessionStorage.removeItem(GCAL_OAUTH_STATE_KEY)
    throw new Error(oauthError)
  }
  if (!code || !state || state !== savedState) return false

  const redirectUri = getGoogleRedirectUri()
  const payload = await invokeGoogleCalendar<{ ok?: boolean; error?: string }>({
    action: 'exchange',
    code,
    redirect_uri: redirectUri,
    scope: SCOPES,
  })

  if (payload.ok === false) {
    throw new Error(payload.error ?? 'Failed to exchange Google authorization code')
  }

  sessionStorage.removeItem(GCAL_OAUTH_STATE_KEY)
  // OAuth の戻りの値だけ消す（画面の `?view=` などは残す）
  const cleanUrl = new URL(window.location.href)
  for (const key of ['code', 'state', 'scope', 'authuser', 'hd', 'prompt', 'error']) cleanUrl.searchParams.delete(key)
  window.history.replaceState(window.history.state, '', cleanUrl.pathname + cleanUrl.search + cleanUrl.hash)
  return true
}

/** @deprecated Use Edge Function; kept for disconnect local cleanup */
export function signOut(): void {
  // no-op; server token cleared via disconnectGoogleCalendar
}

/**
 * Google の利用上限・送りすぎか（関数の `google_rate_limited` / 429 の文言）。
 * 待てば直るので、連携は外さない
 */
export function isGoogleRateLimitMessage(message: string): boolean {
  return /too many requests|rate.?limit|quota/i.test(message)
}

export function shouldDisconnectAfterFetchError(message: string): boolean {
  if (isGoogleRateLimitMessage(message)) return false
  const lower = message.toLowerCase()
  return (
    lower.includes('not connected') ||
    lower.includes('reconnect') ||
    lower.includes('authorization expired') ||
    lower.includes('invalid_grant')
  )
}

export async function disconnectGoogleCalendar(): Promise<void> {
  // 次に開いたときは、いきなり予定を取りに行かずに確かめる
  forgetGoogleConnected()
  clearGoogleEventCache()
  const sb = getSupabase()
  if (!sb) return
  await invokeGoogleCalendar({ action: 'disconnect' })
}

/**
 * つながっているか・予定を書き換えられるか。`canWrite` は前の版の関数が返さないので、分からなければ null。
 * 聞けなかったら投げる
 */
export async function googleCalendarStatus(): Promise<{ connected: boolean; canWrite: boolean | null }> {
  const payload = await invokeGoogleCalendar<{ connected?: boolean; canWrite?: boolean }>({ action: 'status' })
  return { connected: payload.connected === true, canWrite: typeof payload.canWrite === 'boolean' ? payload.canWrite : null }
}

/** カレンダーの一覧（設定に並べる）と、共有された・登録したカレンダーも読める許可か。聞けなかったら投げる */
export async function fetchGoogleCalendars(
  visibility: CalendarVisibility,
): Promise<{ calendars: GoogleCalendarInfo[]; fullAccess: boolean }> {
  const payload = await invokeGoogleCalendar<{ ok?: boolean; calendars?: unknown; fullAccess?: boolean }>({
    action: 'calendars',
    visibility,
  })
  const calendars = readCalendars(payload.calendars) ?? []
  rememberCalendarColors(calendars)
  return { calendars, fullAccess: payload.fullAccess === true }
}

const ROLES = new Set(['owner', 'writer', 'reader', 'freeBusyReader'])

/** 関数が返したカレンダーの一覧。前の版の関数は返さない（null） */
function readCalendars(raw: unknown): GoogleCalendarInfo[] | null {
  if (!Array.isArray(raw)) return null
  const out: GoogleCalendarInfo[] = []
  for (const x of raw as Partial<GoogleCalendarInfo>[]) {
    if (!x || typeof x.id !== 'string' || !ROLES.has(x.accessRole as string)) continue
    out.push({
      id: x.id,
      name: typeof x.name === 'string' ? x.name : '',
      color: typeof x.color === 'string' ? x.color : null,
      colorId: typeof x.colorId === 'string' ? x.colorId : null,
      accessRole: x.accessRole!,
      primary: x.primary === true,
      shown: x.shown !== false,
      googleShown: x.googleShown !== false,
      readable: x.readable !== false,
    })
  }
  return out
}

/** `connected`: つながっている / `lost`: つながっていたのに Google に断られた（つなぎ直しが要る） / `none`: つないでいない・聞けなかった */
export type GoogleConnectionState = 'connected' | 'lost' | 'none'

export async function googleConnectionState(): Promise<GoogleConnectionState> {
  const sb = getSupabase()
  if (!sb) return 'none'

  try {
    const payload = await invokeGoogleCalendar<{ connected?: boolean; stale?: boolean }>({
      action: 'status',
    })
    if (payload.connected === true) return 'connected'
    return payload.stale === true ? 'lost' : 'none'
  } catch {
    return 'none'
  }
}

export function localizeGoogleError(message: string, t: (key: string, options?: Record<string, string>) => string): string {
  const lower = message.toLowerCase()
  if (isNetworkErrorMessage(message)) return t('planVsActual.networkError')
  if (lower.includes('supabase is not configured')) return t('planVsActual.supabaseNotConfigured')
  if (lower.includes('not connected')) return t('planVsActual.notConnected')
  if (isGoogleRateLimitMessage(message)) return t('planVsActual.rateLimited')
  if (lower.includes('authorization expired') || lower.includes('invalid_grant')) {
    return t('planVsActual.tokenExpired')
  }
  if (lower.includes('non-2xx')) return t('planVsActual.storeTokenFailed')
  if (lower.includes('refresh token missing')) return t('planVsActual.oauthRefreshMissing')
  if (lower.includes('write scope not granted')) return t('googleEdit.needWriteAccess')
  if (lower.includes('read-only for you')) return t('googleEdit.readOnlyEvent')
  if (lower.includes('scope not granted')) return t('planVsActual.scopeNotGranted')
  // ここから下はサーバーやアプリの設定の誤り。利用者には直せないので、開発中だけ詳しく出す
  console.error('[google]', message)
  reportFailure('integration', 'google', message)
  if (!import.meta.env.DEV) return t('planVsActual.connectFailed')
  if (lower.includes('redirect_uri_mismatch')) {
    return t('planVsActual.redirectUriMismatch', { uri: getGoogleRedirectUri() })
  }
  if (lower.includes('invalid_client') || lower.includes('client secret is invalid')) {
    return t('planVsActual.invalidClientSecret')
  }
  return message
}

function formatYmdLocal(d: Date): string {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`
}

/** Edge Function は UTC で HH:mm を算出するため、アプリのタイムゾーンで再正規化する */
export function normalizeCalendarEventTimes(event: CalendarEvent): CalendarEvent {
  if (event.isAllDay) return event

  const tz = appTimeZone()
  const start = wallInZone(new Date(event.start).getTime(), tz)
  const end = wallInZone(new Date(event.end).getTime(), tz)
  return {
    ...event,
    date: start.date,
    startTime: start.time,
    endTime: end.time,
  }
}

/** 最後に取れたカレンダーごとの色（予定に色が無いときの色。色の付いていない新しい予定にも使う） */
const calendarHexes = new Map<string, string | null>()

function rememberCalendarColors(calendars: readonly GoogleCalendarInfo[]) {
  for (const c of calendars) calendarHexes.set(c.id, calendarColorHex(c.color, c.colorId))
}

/** そのカレンダーの色（予定に色が無いとき）。分からなければ null */
export function googleCalendarHex(calendarId: string | null | undefined): string | null {
  return calendarHexes.get(calendarId || PRIMARY_CALENDAR) ?? null
}

function withColors(e: CalendarEvent): CalendarEvent {
  const baseColor = googleEventHex(e.colorId, googleCalendarHex(e.calendarId))
  return { ...e, baseColor, ownColor: hasOwnEventColor(e.colorId), color: baseColor }
}

/**
 * 関数が返した予定を、アプリの中の形にする: primary 以外は ID・繰り返しの ID にカレンダーを付ける（`googleCalendars.ts`）。
 * 空き時間だけ見えるカレンダーの予定は「予定あり」
 */
function fromServer(e: CalendarEvent): CalendarEvent {
  const calendarId = e.calendarId && e.calendarId !== PRIMARY_CALENDAR ? e.calendarId : undefined
  const scoped: CalendarEvent = calendarId
    ? {
        ...e,
        calendarId,
        id: scopedGoogleId(calendarId, e.id),
        ...(e.recurringEventId ? { recurringEventId: scopedGoogleId(calendarId, e.recurringEventId) } : {}),
      }
    : e
  return withColors(normalizeCalendarEventTimes(e.busy ? { ...scoped, summary: i18n.t('googleCalendars.busy') } : scoped))
}

/**
 * 書き込み中・書き込み直後に始まった取得の結果で、楽観的に動かした予定を巻き戻さないための世代。
 * 取得は開始時の世代を覚え、結果が来たときに世代が変わっていたら捨てる（次の取得で正しくなる）
 */
let writeGeneration = 0
let writesInFlight = 0
export function googleWriteGeneration(): number {
  return writesInFlight > 0 ? -1 : writeGeneration
}

/** Google で消されたアプリの予定（Google の ID と、消された時刻） */
export type DeletedPushedEvent = { id: string; updated: string | null }

/** やらなかった予定（開始を過ぎてから消された予定、#528）と、消された時刻 */
export type SkippedGoogleEvent = CalendarEvent & { skippedAt: string }

/**
 * `deletedPushed`・`skipped` は前の版の関数は返さない（空）。`calendars` も返さない（null）。
 * `failedCalendars`: 読めなかったカレンダー（ほかのカレンダーの予定は出ている）
 */
type FetchedEvents = {
  events: CalendarEvent[]
  canWrite: boolean
  deletedPushed: DeletedPushedEvent[]
  skipped: SkippedGoogleEvent[]
  calendars: GoogleCalendarInfo[] | null
  fullAccess: boolean | null
  failedCalendars: string[]
}

function readSkipped(raw: unknown): SkippedGoogleEvent[] {
  if (!Array.isArray(raw)) return []
  return raw
    .filter(
      (x): x is SkippedGoogleEvent => !!x && typeof x.id === 'string' && typeof x.start === 'string' && typeof x.skippedAt === 'string',
    )
    .map((x) => ({ ...withColors(normalizeCalendarEventTimes(x)), skippedAt: x.skippedAt }))
}

function readDeletedPushed(raw: unknown): DeletedPushedEvent[] {
  if (!Array.isArray(raw)) return []
  const out: DeletedPushedEvent[] = []
  for (const x of raw) {
    const e = x as Partial<DeletedPushedEvent> | null
    if (e && typeof e.id === 'string') out.push({ id: e.id, updated: typeof e.updated === 'string' ? e.updated : null })
  }
  return out
}

/** 取得中の範囲。同じ範囲を同時に何度も頼まれたら（画面に戻ったときの focus と visibilitychange など）、1 回の取得を分け合う */
const fetchesInFlight = new Map<string, Promise<FetchedEvents>>()

/** `visibility`: アプリで変えたカレンダーのチェック（`addons.googleCalendars`） */
export function fetchCalendarEvents(timeMin: Date, timeMax: Date, visibility: CalendarVisibility = {}): Promise<FetchedEvents> {
  const key = `${timeMin.getTime()}|${timeMax.getTime()}|${appTimeZone()}|${visibilityKey(visibility)}`
  const running = fetchesInFlight.get(key)
  if (running) return running
  const fetching = loadCalendarEvents(timeMin, timeMax, visibility).finally(() => fetchesInFlight.delete(key))
  fetchesInFlight.set(key, fetching)
  return fetching
}

async function loadCalendarEvents(timeMin: Date, timeMax: Date, visibility: CalendarVisibility): Promise<FetchedEvents> {
  const sb = getSupabase()
  if (!sb) throw new Error('Supabase is not configured')

  type EventsPayload = {
    events?: CalendarEvent[]
    calendarColor?: string | null
    calendarColorId?: string | null
    connected?: boolean
    canWrite?: boolean
    deletedPushed?: unknown
    skipped?: unknown
    calendars?: unknown
    failedCalendars?: unknown
    fullAccess?: boolean
    /** 範囲の予定が多すぎて、関数がページ送りの上限で止めた（後ろの予定が欠けている） */
    truncated?: boolean
    error?: string
  }
  // 断られても、ここでは連携を外さない（外すと合鍵まで消え、つなぎ直すまで戻らない）。呼んだ側が「もう一度つなぐ」を出す
  const payload = await invokeGoogleCalendar<EventsPayload>({
    action: 'events',
    // 範囲はアプリのタイムゾーンの壁時計で作られているので、本当の瞬間に戻す
    timeMin: fromAppWall(timeMin).toISOString(),
    timeMax: fromAppWall(timeMax).toISOString(),
    timeZone: appTimeZone(),
    visibility,
  })
  // 古い関数は失敗も 200 で { events: [], error } を返す
  if (payload.error) throw new Error(payload.error)
  if (payload.truncated) console.warn('[google] too many events in the range; later events were left out')
  // 自分で色を付けていない予定はカレンダーの色（前の版の関数は primary の色だけ返す）
  const calendars = readCalendars(payload.calendars)
  if (calendars) rememberCalendarColors(calendars)
  else calendarHexes.set(PRIMARY_CALENDAR, calendarColorHex(payload.calendarColor, payload.calendarColorId))
  return {
    events: (payload.events ?? []).map(fromServer),
    canWrite: payload.canWrite === true,
    deletedPushed: readDeletedPushed(payload.deletedPushed),
    skipped: readSkipped(payload.skipped),
    calendars,
    fullAccess: typeof payload.fullAccess === 'boolean' ? payload.fullAccess : null,
    failedCalendars: Array.isArray(payload.failedCalendars)
      ? payload.failedCalendars.filter((x): x is string => typeof x === 'string')
      : [],
  }
}

/** アプリ内の日付・時刻（終日なら時刻 null）。`endDate` は最終日（含む）。省略時は日をまたぐなら翌日 */
export interface GoogleEventTiming {
  date: string
  endDate?: string | null
  startTime: string | null
  endTime: string | null
  /** 日付・時刻がどのタイムゾーンの壁時計か（予定のタイムゾーンとして Google に送る）。省略時はアプリのタイムゾーン */
  timeZone?: string | null
}

function addDaysYmd(ymd: string, days: number): string {
  const d = fromDateKey(ymd)
  d.setDate(d.getDate() + days)
  return formatYmdLocal(d)
}

type GoogleTimes =
  | { start: { date: string }; end: { date: string } }
  | { start: { dateTime: string; timeZone: string }; end: { dateTime: string; timeZone: string } }

export function toGoogleTimes(t: GoogleEventTiming): GoogleTimes {
  if (!t.startTime || !t.endTime) {
    // Google の終日は終わりの日を含まない
    return { start: { date: t.date }, end: { date: addDaysYmd(t.endDate ?? t.date, 1) } }
  }
  const timeZone = t.timeZone || appTimeZone()
  const endDate = t.endDate ?? (t.endTime <= t.startTime ? addDaysYmd(t.date, 1) : t.date)
  return {
    start: { dateTime: `${t.date}T${t.startTime}:00`, timeZone },
    end: { dateTime: `${endDate}T${t.endTime}:00`, timeZone },
  }
}

/** 予定の今の日付・時刻（終日の複数日は最終日つき） */
export function googleEventTiming(e: CalendarEvent): GoogleEventTiming {
  if (e.isAllDay) {
    const last = addDaysYmd(e.end.slice(0, 10), -1)
    return { date: e.date, endDate: last > e.date ? last : null, startTime: null, endTime: null }
  }
  const end = wallInZone(new Date(e.end).getTime(), appTimeZone())
  return { date: e.date, endDate: end.date, startTime: e.startTime, endTime: e.endTime }
}

function daysBetweenYmd(from: string, to: string): number {
  return Math.round((fromDateKey(to).getTime() - fromDateKey(from).getTime()) / 86_400_000)
}

/**
 * 予定を別の日（時刻つきなら別の開始時刻）へ動かしたあとの日付・時刻。長さは保つ
 * （終日は日数、時刻つきは開始から終わりまで。日をまたぐ予定も終わりの日をずらす）。`startTime` 省略時は今の開始時刻のまま
 */
export function movedGoogleEventTiming(e: CalendarEvent, date: string, startTime?: string | null): GoogleEventTiming {
  const cur = googleEventTiming(e)
  if (!cur.startTime || !cur.endTime) {
    const span = cur.endDate ? daysBetweenYmd(cur.date, cur.endDate) : 0
    return { date, endDate: span > 0 ? addDaysYmd(date, span) : null, startTime: null, endTime: null }
  }
  const length = daysBetweenYmd(cur.date, cur.endDate ?? cur.date) * 1440 + timeToMinutes(cur.endTime) - timeToMinutes(cur.startTime)
  const start = startTime ?? cur.startTime
  const end = timeToMinutes(start) + Math.max(0, length)
  return { date, endDate: addDaysYmd(date, Math.floor(end / 1440)), startTime: start, endTime: minutesToTime(end % 1440) }
}

/** 楽観表示用に、Google から返る形をローカルで組み立てる */
export function applyTimingLocally(e: CalendarEvent, t: GoogleEventTiming): CalendarEvent {
  const g = toGoogleTimes(t)
  const isAllDay = !('dateTime' in g.start)
  const instant = (x: { dateTime: string; timeZone: string }) =>
    new Date(instantFromWall(x.dateTime.slice(0, 10), x.dateTime.slice(11, 16), x.timeZone)).toISOString()
  const start = 'dateTime' in g.start ? instant(g.start) : g.start.date
  const end = 'dateTime' in g.end ? instant(g.end) : g.end.date
  return normalizeCalendarEventTimes({
    ...e,
    isAllDay,
    date: t.date,
    startTime: isAllDay ? null : t.startTime,
    endTime: isAllDay ? null : t.endTime,
    start,
    end,
  })
}

/**
 * `eventId` はアプリの中の ID（ほかのカレンダーの予定は「カレンダー ID / 予定 ID」）。関数にはカレンダーと Google の ID に分けて送る
 */
async function writeGoogle(body: Record<string, unknown>): Promise<CalendarEvent | null> {
  writesInFlight++
  writeGeneration++
  // 覚えている予定は書き込む前のもの。次に開いたとき、動かす前の位置が一瞬出ないように外す
  if (typeof body.eventId === 'string') dropCachedGoogleEvent(body.eventId)
  const ref = typeof body.eventId === 'string' ? googleEventRef(body.eventId) : null
  const calendarId = ref?.calendarId ?? (typeof body.calendarId === 'string' ? body.calendarId : PRIMARY_CALENDAR)
  try {
    const payload = await invokeGoogleCalendar<{ ok?: boolean; event?: CalendarEvent | null; error?: string }>({
      ...body,
      ...(ref ? { eventId: ref.eventId } : {}),
      // primary は送らない（前の版の関数も受け付ける形のまま）
      ...(calendarId !== PRIMARY_CALENDAR ? { calendarId } : { calendarId: undefined }),
      timeZone: appTimeZone(),
    })
    if (payload.ok === false) throw new Error(payload.error ?? 'Google Calendar write failed')
    return payload.event ? fromServer(payload.event) : null
  } finally {
    writesInFlight--
    writeGeneration++
  }
}

/** `extra`: コピーのときに写すメモ・予定の色。`calendarId`: 作るカレンダー（省略は primary） */
export async function createGoogleEvent(
  summary: string,
  timing: GoogleEventTiming,
  extra: { description?: string; colorId?: string } = {},
  calendarId: string = PRIMARY_CALENDAR,
): Promise<CalendarEvent | null> {
  return writeGoogle({ action: 'create', calendarId, fields: { summary, ...extra, ...toGoogleTimes(timing) } })
}

/** 予定を別のカレンダーへ移す（Google の予定の「カレンダー」を変えるのと同じ）。返る予定の ID は移した先のカレンダーのもの */
export async function moveGoogleEventToCalendar(eventId: string, destination: string): Promise<CalendarEvent | null> {
  return writeGoogle({ action: 'move', eventId, destination })
}

export async function updateGoogleEvent(
  eventId: string,
  change: { summary?: string; timing?: GoogleEventTiming },
): Promise<CalendarEvent | null> {
  const fields: Record<string, unknown> = {}
  if (change.summary !== undefined) fields.summary = change.summary
  if (change.timing) Object.assign(fields, toGoogleTimes(change.timing))
  return writeGoogle({ action: 'update', eventId, fields })
}

export async function deleteGoogleEvent(eventId: string): Promise<void> {
  await writeGoogle({ action: 'delete', eventId })
}

/**
 * ID を決めて Google の予定を作る・直す。アプリの予定を Google に送るのに使う。
 * Google で消された予定は戻さず `google_deleted` で断られる。`revive`（アプリが Google から消した予定）なら戻す
 */
export async function upsertGoogleEvent(eventId: string, fields: Record<string, unknown>, revive = false): Promise<CalendarEvent | null> {
  return writeGoogle({ action: 'upsert', eventId, fields, revive })
}
