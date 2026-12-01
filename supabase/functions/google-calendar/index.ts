import { createClient } from 'npm:@supabase/supabase-js@2.103.0'
import { withCors } from '../_shared/cors.ts'
import { BAD_JSON, errorResponse, jsonResponse, readJsonBody } from '../_shared/http.ts'
import { RATE_LIMITS, withinRateLimit } from '../_shared/rateLimit.ts'
import { withServerTiming } from '../_shared/serverTiming.ts'
import { runInBackground } from '../_shared/background.ts'
import { collectEventPages, type EventPage } from './pages.ts'
import { withAccessToken, type AccessTokenDeps } from './accessToken.ts'
import { classifyGoogleError, GoogleApiError, isRetryableGoogleError, parseGoogleErrorReasons } from './googleError.ts'
import {
  type DeletedPushed,
  GoogleEventDeletedError,
  type ParentItem,
  patchExisting,
  skippedCandidates,
  splitDeleted,
  upsertEvent,
} from './deleted.ts'
import { needsReseal, openSecret, requireSecretKey, sealSecret, SecretKeyMissingError, secretContext } from '../_shared/secretBox.ts'
import {
  type CalendarInfo,
  type CalendarListEntry,
  calendarsToRead,
  eventEditable,
  PRIMARY,
  readCalendarId,
  readVisibility,
  toCalendars,
} from './calendars.ts'

// 見られるカレンダー（自分の・共有された・登録した）の予定の読み書き（calendar.events）＋カレンダーの一覧と色（calendarlist.readonly）。
// Google カレンダーと同じく全部のカレンダーを出すため（#730）。`src/lib/googleCalendar.ts` とそろえる
const SCOPES = 'https://www.googleapis.com/auth/calendar.events https://www.googleapis.com/auth/calendar.calendarlist.readonly'
/** 自分のもの以外（共有された・登録した）のカレンダーも読める許可。前の版でつないだ `calendar.events.owned` は自分のカレンダーだけ */
const FULL_SCOPES = ['https://www.googleapis.com/auth/calendar.events', 'https://www.googleapis.com/auth/calendar']
/** 予定を書き換えられるスコープ。前の版でつないだ接続は calendar.events を持っている */
const WRITE_SCOPES = [
  'https://www.googleapis.com/auth/calendar.events.owned',
  'https://www.googleapis.com/auth/calendar.events',
  'https://www.googleapis.com/auth/calendar',
]
const CALENDAR_API = 'https://www.googleapis.com/calendar/v3'

type CalendarEvent = {
  id: string
  summary: string
  description?: string
  start: string
  end: string
  startTime: string | null
  endTime: string | null
  date: string
  isAllDay: boolean
  colorId?: string
  recurringEventId?: string
  /** 自分が主催者、またはゲストに変更が許されている（= このアプリから動かせる） */
  editable: boolean
  htmlLink?: string
  /** primary 以外のカレンダーの予定だけ。そのカレンダーの ID */
  calendarId?: string
  /** 空き時間だけ見えるカレンダーの予定（題名が無い） */
  busy?: boolean
}

type GoogleEventItem = {
  id: string
  /** 消された予定は cancelled（`showDeleted` で取ったとき・消された予定を直したとき） */
  status?: string
  /** 最後に変わった時刻（消された予定は消された時刻） */
  updated?: string
  summary?: string
  description?: string
  start: { dateTime?: string; date?: string }
  end: { dateTime?: string; date?: string }
  /** 繰り返しの回の元の開始（取り消された回はこれだけが確かに入っている） */
  originalStartTime?: { dateTime?: string; date?: string }
  colorId?: string
  recurringEventId?: string
  htmlLink?: string
  organizer?: { self?: boolean; email?: string }
  guestsCanModify?: boolean
  locked?: boolean
}

function intlPart(parts: Intl.DateTimeFormatPart[], type: Intl.DateTimeFormatPartTypes): string {
  return parts.find((p) => p.type === type)?.value ?? '00'
}

function formatYmdInTz(iso: string, timeZone: string): string {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date(iso))
  return `${intlPart(parts, 'year')}-${intlPart(parts, 'month')}-${intlPart(parts, 'day')}`
}

function formatHmInTz(iso: string, timeZone: string): string {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(new Date(iso))
  return `${intlPart(parts, 'hour')}:${intlPart(parts, 'minute')}`
}

/** 予定を読んだカレンダー（primary のときは ID を付けない） */
type Source = { calendar: CalendarInfo; rawId: string }

const PRIMARY_SOURCE: Source = {
  calendar: {
    id: PRIMARY,
    name: '',
    color: null,
    colorId: null,
    accessRole: 'owner',
    primary: true,
    shown: true,
    googleShown: true,
    readable: true,
  },
  rawId: PRIMARY,
}

function normalizeEvents(items: GoogleEventItem[], timeZone: string, source: Source = PRIMARY_SOURCE): CalendarEvent[] {
  const { calendar } = source
  return items.map((item) => {
    const isAllDay = !item.start.dateTime
    const startDt = item.start.dateTime ?? item.start.date!
    const endDt = item.end.dateTime ?? item.end.date!

    let date: string
    let startTime: string | null = null
    let endTime: string | null = null

    if (isAllDay) {
      date = startDt
    } else {
      date = formatYmdInTz(startDt, timeZone)
      startTime = formatHmInTz(startDt, timeZone)
      endTime = formatHmInTz(endDt, timeZone)
    }

    const busy = calendar.accessRole === 'freeBusyReader' && !item.summary
    return {
      id: item.id,
      summary: busy ? '' : (item.summary ?? '(無題)'),
      description: item.description,
      start: startDt,
      end: endDt,
      startTime,
      endTime,
      date,
      isAllDay,
      colorId: item.colorId,
      recurringEventId: item.recurringEventId,
      // 主催者でなくても guestsCanModify なら動かせる。organizer が無い（自分だけの予定）も自分のもの
      editable: eventEditable(item, calendar, source.rawId),
      htmlLink: item.htmlLink,
      ...(calendar.primary ? {} : { calendarId: calendar.id }),
      ...(busy ? { busy: true } : {}),
    }
  })
}

async function refreshGoogleAccessToken(refreshToken: string): Promise<{ accessToken: string; expiresIn: number }> {
  const clientId = Deno.env.get('GOOGLE_CLIENT_ID')
  const clientSecret = Deno.env.get('GOOGLE_CLIENT_SECRET')
  if (!clientId || !clientSecret) {
    throw new Error('Google OAuth secrets are not configured on the server')
  }

  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'refresh_token',
      client_id: clientId,
      client_secret: clientSecret,
      refresh_token: refreshToken,
    }),
  })

  if (!res.ok) {
    const body = await res.text()
    throw new GoogleApiError('token', res.status, parseGoogleErrorReasons(body), body)
  }

  const data = (await res.json()) as { access_token?: string; expires_in?: number }
  if (!data.access_token) {
    throw new Error('Google token refresh returned no access_token')
  }
  return { accessToken: data.access_token, expiresIn: typeof data.expires_in === 'number' ? data.expires_in : 3600 }
}

/** カレンダー自体の色（予定に個別の色が無いときの色）。取れなくても予定は返すので、失敗は null */
async function fetchCalendarColor(accessToken: string): Promise<{ calendarColor: string | null; calendarColorId: string | null }> {
  try {
    const res = await fetch(`${CALENDAR_API}/users/me/calendarList/primary`, { headers: { Authorization: `Bearer ${accessToken}` } })
    if (!res.ok) return { calendarColor: null, calendarColorId: null }
    const entry = (await res.json()) as { backgroundColor?: string; colorId?: string }
    return { calendarColor: entry.backgroundColor ?? null, calendarColorId: entry.colorId ?? null }
  } catch {
    return { calendarColor: null, calendarColorId: null }
  }
}

/** calendarList の 1 ページ */
type CalendarListPage = { items?: CalendarListEntry[]; nextPageToken?: string }

/** カレンダーの一覧（消した・外したものも含めて読み、`toCalendars` で外す）。読めなければ null（primary だけで続ける） */
async function fetchCalendarList(accessToken: string): Promise<CalendarListEntry[] | null> {
  try {
    const { items } = await collectEventPages<CalendarListEntry>(async (pageToken) => {
      const params = new URLSearchParams({ maxResults: '250' })
      if (pageToken) params.set('pageToken', pageToken)
      const res = await fetch(`${CALENDAR_API}/users/me/calendarList?${params}`, { headers: { Authorization: `Bearer ${accessToken}` } })
      if (!res.ok) {
        const body = await res.text()
        throw new GoogleApiError('calendar', res.status, parseGoogleErrorReasons(body), body)
      }
      return (await res.json()) as CalendarListPage
    })
    return items
  } catch (e) {
    console.error('[google] calendar list failed', e instanceof Error ? e.message : String(e))
    return null
  }
}

/** API の URL に入れるカレンダー（primary はそのまま） */
const calendarPath = (calendarId: string) => `${CALENDAR_API}/calendars/${encodeURIComponent(calendarId)}`

/** 保存してある接続を読む操作（回数制限を数えるのと同時に読み始める） */
const CONNECTION_ACTIONS = new Set(['status', 'events', 'calendars', 'create', 'update', 'delete', 'upsert', 'move'])

async function fetchGoogleEvents(
  accessToken: string,
  timeMin: string,
  timeMax: string,
  timeZone: string,
  source: Source = PRIMARY_SOURCE,
): Promise<{ events: CalendarEvent[]; deletedPushed: DeletedPushed[]; skipped: SkippedEvent[]; truncated: boolean }> {
  // 消された予定（アプリから送った予定・やらなかった予定）を見るのは primary だけ
  const primary = source.calendar.primary
  const load = async (pageToken: string | undefined) => {
    const params = new URLSearchParams({
      timeMin,
      timeMax,
      singleEvents: 'true',
      // Google で消されたアプリの予定を見つける（アプリでもゴミ箱に入れる）
      showDeleted: primary ? 'true' : 'false',
      orderBy: 'startTime',
      // 1 ページの上限（2500）。続きは nextPageToken でたどる
      maxResults: '2500',
    })
    if (pageToken) params.set('pageToken', pageToken)
    const res = await fetch(`${calendarPath(source.rawId)}/events?${params}`, { headers: { Authorization: `Bearer ${accessToken}` } })
    if (!res.ok) {
      const body = await res.text()
      throw new GoogleApiError('calendar', res.status, parseGoogleErrorReasons(body), body)
    }
    return (await res.json()) as EventPage<GoogleEventItem>
  }

  const { items, truncated } = await collectEventPages(async (pageToken) => {
    try {
      return await load(pageToken)
    } catch (e) {
      // 利用上限は一瞬のことが多いので、読み取りだけ一度だけ待ってやり直す
      if (!isRetryableGoogleError(e)) throw e
      await new Promise((resolve) => setTimeout(resolve, 1000 + Math.random() * 500))
      return await load(pageToken)
    }
  })

  if (!primary) {
    return {
      events: normalizeEvents(
        items.filter((i) => i.status !== 'cancelled'),
        timeZone,
        source,
      ),
      deletedPushed: [],
      skipped: [],
      truncated,
    }
  }
  const { live, deletedPushed, deletedOthers } = splitDeleted(items)
  const skipped = await findSkipped(accessToken, deletedOthers, timeZone)
  return { events: normalizeEvents(live, timeZone), deletedPushed, skipped, truncated }
}

/** やらなかった予定（`skippedEvents` の 1 件。`skippedAt` は消された時刻、#528） */
type SkippedEvent = CalendarEvent & { skippedAt: string }

/** 1 回の取得で親を読みに行く繰り返しの数（多くても数件。読めなかった回は数えない） */
const SKIP_PARENT_MAX = 10

/** 消された予定から、やらなかった予定を探す。繰り返しの回は親を読んで題名・長さを補い、まるごと消したかを見る */
async function findSkipped(accessToken: string, deleted: GoogleEventItem[], timeZone: string): Promise<SkippedEvent[]> {
  // 親を読みに行くのは、時刻でやらなかった予定になりうる回の繰り返しだけ
  const seriesIds = [
    ...new Set(deleted.filter((d) => d.recurringEventId && d.updated && withinSkipWindow(d, timeZone)).map((d) => d.recurringEventId!)),
  ].slice(0, SKIP_PARENT_MAX)
  const parents = new Map<string, ParentItem>()
  await Promise.all(
    seriesIds.map(async (id) => {
      try {
        const res = await fetch(`${CALENDAR_API}/calendars/primary/events/${encodeURIComponent(id)}`, {
          headers: { Authorization: `Bearer ${accessToken}` },
        })
        if (res.status === 404 || res.status === 410) parents.set(id, { id, status: 'cancelled' })
        else if (res.ok) parents.set(id, (await res.json()) as ParentItem)
      } catch {
        /* 読めなかった繰り返しは数えない */
      }
    }),
  )
  return skippedCandidates(deleted, parents, timeZone).map((s) => ({
    ...normalizeEvents(
      [{ id: s.id, summary: s.summary, start: s.start, end: s.end, colorId: s.colorId, recurringEventId: s.recurringEventId }],
      timeZone,
    )[0],
    editable: false,
    skippedAt: s.skippedAt,
  }))
}

/** 親が消えていないとしたら、やらなかった予定になる時刻か（親を読みに行く回を絞る） */
function withinSkipWindow(item: GoogleEventItem, timeZone: string): boolean {
  return skippedCandidates([item], new Map([[item.recurringEventId!, { id: item.recurringEventId! }]]), timeZone).length > 0
}

type EventTime = { date?: string; dateTime?: string; timeZone?: string }

/** 書き込みで受け付ける項目だけを取り出す（任意のフィールドを Google に流さない） */
function pickEventFields(raw: unknown): Record<string, unknown> {
  const src = (raw ?? {}) as Record<string, unknown>
  const out: Record<string, unknown> = {}
  if (typeof src.summary === 'string') out.summary = src.summary
  if (typeof src.description === 'string') out.description = src.description
  // 予定の色（1〜11）。null は色を外す（カレンダーの色に戻る）
  if (src.colorId === null || (typeof src.colorId === 'string' && /^(?:[1-9]|1[01])$/.test(src.colorId))) out.colorId = src.colorId
  for (const key of ['start', 'end'] as const) {
    const v = src[key] as EventTime | undefined
    if (!v) continue
    // 終日 ⇄ 時刻つきを切り替えるとき、もう片方は明示的に消す必要がある
    if (typeof v.date === 'string') out[key] = { date: v.date, dateTime: null }
    else if (typeof v.dateTime === 'string') out[key] = { dateTime: v.dateTime, timeZone: v.timeZone, date: null }
  }
  return out
}

async function writeGoogleEvent(
  accessToken: string,
  method: 'POST' | 'PATCH' | 'DELETE',
  eventId: string | null,
  fields: Record<string, unknown> | null,
  calendarId: string = PRIMARY,
): Promise<GoogleEventItem | null> {
  const path = eventId ? `${calendarPath(calendarId)}/events/${encodeURIComponent(eventId)}` : `${calendarPath(calendarId)}/events`
  const res = await fetch(path, {
    method,
    headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
    body: fields ? JSON.stringify(fields) : undefined,
  })
  // 既に消えている予定の削除は成功扱い
  if (method === 'DELETE' && (res.status === 404 || res.status === 410)) return null
  if (!res.ok) {
    const body = await res.text()
    throw new GoogleApiError('calendar', res.status, parseGoogleErrorReasons(body), body)
  }
  if (method === 'DELETE') return null
  return (await res.json()) as GoogleEventItem
}

/** 予定を別のカレンダーへ移す（Google の「カレンダー」を変えるのと同じ。ID はそのまま） */
async function moveGoogleEvent(accessToken: string, from: string, eventId: string, to: string): Promise<GoogleEventItem> {
  // 行き先は本当の ID が要る（`primary` は受け付けない）
  let destination = to
  if (to === PRIMARY) {
    const res = await fetch(`${CALENDAR_API}/users/me/calendarList/primary`, { headers: { Authorization: `Bearer ${accessToken}` } })
    if (!res.ok) {
      const body = await res.text()
      throw new GoogleApiError('calendar', res.status, parseGoogleErrorReasons(body), body)
    }
    destination = ((await res.json()) as { id: string }).id
  }
  const res = await fetch(`${calendarPath(from)}/events/${encodeURIComponent(eventId)}/move?${new URLSearchParams({ destination })}`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${accessToken}` },
  })
  if (!res.ok) {
    const body = await res.text()
    throw new GoogleApiError('calendar', res.status, parseGoogleErrorReasons(body), body)
  }
  return (await res.json()) as GoogleEventItem
}

/** `deleted.ts` に渡す書き込み（PATCH はその ID、POST は新しく作る） */
const eventWriter =
  (accessToken: string, eventId: string, calendarId: string = PRIMARY) =>
  async (method: 'PATCH' | 'POST', fields: Record<string, unknown>): Promise<GoogleEventItem> =>
    (await writeGoogleEvent(accessToken, method, method === 'PATCH' ? eventId : null, fields, calendarId))!

/**
 * 利用上限の文言。"too many requests" を含めておくと、古いクライアントも「少し待って」と出し、連携も外さない
 * （古いクライアントは文言に reconnect / authorization expired / invalid_grant があると連携を外す）
 */
const RATE_LIMITED_CODE = 'google_rate_limited'
const RATE_LIMITED_MESSAGE = 'Google Calendar: too many requests. Wait a moment, then try again.'
const AUTH_EXPIRED_MESSAGE = 'Google Calendar authorization expired. Disconnect and reconnect.'
const DELETED_MESSAGE = 'Google Calendar event was deleted.'
const NOT_CONNECTED_MESSAGE = 'Google Calendar not connected. Reconnect in settings.'
const WRITE_SCOPE_MESSAGE = 'Google Calendar write scope not granted. Reconnect and approve calendar access.'

/** 予定の取得の失敗。前と同じ形（events: [] と connected）に code を足して返す */
function eventsError(status: number, connected: boolean, code: string, error: string): Response {
  return jsonResponse({ ok: false, events: [], connected, code, error }, status)
}

/** 保存してある接続（`refresh_token` は開いたもの。`stored_refresh_token` は行にある暗号のまま） */
type Connection = {
  refresh_token: string
  stored_refresh_token: string
  scope: string | null
  access_token: string | null
  access_token_expires_at: string | null
}

function hasWriteScope(scope: string | null | undefined): boolean {
  return (scope ?? '').split(/\s+/).some((s) => WRITE_SCOPES.includes(s))
}

/** 自分のもの以外のカレンダーも読める許可か */
function hasFullAccess(scope: string | null | undefined): boolean {
  return (scope ?? '').split(/\s+/).some((s) => FULL_SCOPES.includes(s))
}

// Server-Timing の名前: auth（ログイン確認）・rate（回数制限）・db（接続の読み込み）・token（Google のアクセストークン）・
// events（予定の一覧）・color（カレンダーの色）・write（予定の書き込み）
Deno.serve(
  withCors(
    withServerTiming(async (req, timing) => {
      try {
        const supabaseUrl = Deno.env.get('SUPABASE_URL')
        const supabaseAnonKey = Deno.env.get('SUPABASE_ANON_KEY')
        const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')

        if (!supabaseUrl || !supabaseAnonKey || !serviceRoleKey) {
          return errorResponse(500, 'Server misconfigured')
        }

        const authHeader = req.headers.get('Authorization')
        if (!authHeader) {
          return errorResponse(401, 'Missing Authorization header')
        }

        const userClient = createClient(supabaseUrl, supabaseAnonKey, {
          global: { headers: { Authorization: authHeader } },
        })

        const {
          data: { user },
          error: userError,
        } = await timing.time('auth', () => userClient.auth.getUser())

        if (userError || !user) {
          return errorResponse(401, 'Unauthorized')
        }

        const admin = createClient(supabaseUrl, serviceRoleKey)
        const body = await readJsonBody(req)
        const action = (body?.action as string | undefined) ?? ''

        const tokenContext = secretContext.google(user.id)
        /**
         * 保存してある接続（リフレッシュトークンは開いたもの）。前の鍵・前の形の行は、読んだついでに今の鍵で閉じ直す
         */
        const loadConnection = (): Promise<{ row: Connection | null; error: { message: string } | null }> =>
          timing.time('db', async () => {
            const { data, error } = await admin
              .from('google_oauth')
              .select('refresh_token, scope, access_token, access_token_expires_at')
              .eq('user_id', user.id)
              .maybeSingle()
            if (error || !data?.refresh_token) return { row: null, error }
            let stored = data.refresh_token as string
            const refreshToken = await openSecret(stored, tokenContext)
            if (await needsReseal(stored)) {
              const resealed = await sealSecret(refreshToken, tokenContext)
              const { error: resealError } = await admin
                .from('google_oauth')
                .update({ refresh_token: resealed })
                .eq('user_id', user.id)
                .eq('refresh_token', stored)
              if (!resealError) stored = resealed
            }
            return {
              row: {
                refresh_token: refreshToken,
                stored_refresh_token: stored,
                scope: data.scope as string | null,
                access_token: (data.access_token as string | null) ?? null,
                access_token_expires_at: (data.access_token_expires_at as string | null) ?? null,
              },
              error: null,
            }
          })

        // 回数制限を数えるのと、接続を読むのは互いに関係しないので同時に始める
        const connection = CONNECTION_ACTIONS.has(action) ? loadConnection() : null
        // 回数制限や本文の誤りで先に返したとき、読み込みの失敗が「誰も受け取らない失敗」にならないように
        connection?.catch(() => {})
        if (!(await timing.time('rate', () => withinRateLimit(admin, user.id, RATE_LIMITS.google)))) {
          return errorResponse(429, 'Too many requests. Wait a moment, then try again.', RATE_LIMITED_CODE)
        }
        if (!body) return errorResponse(400, BAD_JSON)

        const accessContext = secretContext.googleAccess(user.id)
        /** アクセストークンを使い回す（`accessToken.ts`）。作り直したら行に保存する（応答は待たせない） */
        const accessDeps = (row: Connection): AccessTokenDeps => ({
          cached: { sealed: row.access_token, expiresAt: row.access_token_expires_at },
          open: (sealed) => timing.time('token-cached', () => openSecret(sealed, accessContext)),
          refresh: () => timing.time('token', () => refreshGoogleAccessToken(row.refresh_token)),
          save: (accessToken, expiresAt) =>
            runInBackground(
              (async () => {
                // つなぎ直しで替わった行には書かない（前の許可のトークンになる）
                const { error } = await admin
                  .from('google_oauth')
                  .update({ access_token: await sealSecret(accessToken, accessContext), access_token_expires_at: expiresAt.toISOString() })
                  .eq('user_id', user.id)
                  .eq('refresh_token', row.stored_refresh_token)
                if (error) console.error('[google] save access token failed', error.message)
              })().catch((e) => console.error('[google] save access token failed', e instanceof Error ? e.message : String(e))),
            ),
        })

        if (action === 'exchange') {
          const code = body.code as string | undefined
          const redirectUri = body.redirect_uri as string | undefined
          if (!code?.trim() || !redirectUri?.trim()) {
            return errorResponse(400, 'code and redirect_uri are required')
          }

          const clientId = Deno.env.get('GOOGLE_CLIENT_ID')
          const clientSecret = Deno.env.get('GOOGLE_CLIENT_SECRET')
          if (!clientId || !clientSecret) {
            return errorResponse(500, 'Google OAuth secrets are not configured on the server')
          }
          // コードは 1 回しか交換できないので、保存できないと分かっていれば交換する前に止める
          requireSecretKey()

          const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
            method: 'POST',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            body: new URLSearchParams({
              code: code.trim(),
              client_id: clientId,
              client_secret: clientSecret,
              redirect_uri: redirectUri.trim(),
              grant_type: 'authorization_code',
            }),
          })

          if (!tokenRes.ok) {
            // 応答の本文はログにだけ残す。クライアントが見分ける error（invalid_grant / redirect_uri_mismatch /
            // invalid_client など）だけを返す
            const bodyText = await tokenRes.text()
            console.error('[google] code exchange failed', tokenRes.status, bodyText)
            let code = ''
            try {
              const parsed = JSON.parse(bodyText) as { error?: unknown }
              if (typeof parsed.error === 'string' && /^[a-z_]{1,64}$/.test(parsed.error)) code = parsed.error
            } catch {
              /* JSON でなければ code なし */
            }
            return errorResponse(502, `Google code exchange failed: ${code || tokenRes.status}`)
          }

          const tokenData = (await tokenRes.json()) as {
            refresh_token?: string
            access_token?: string
            scope?: string
          }

          const refreshToken = tokenData.refresh_token
          if (!refreshToken) {
            return errorResponse(502, 'Google did not return a refresh token. Revoke app access in your Google account, then reconnect.')
          }

          const { error } = await admin.from('google_oauth').upsert(
            {
              user_id: user.id,
              refresh_token: await sealSecret(refreshToken, tokenContext),
              // 前の許可のアクセストークンは使わない
              access_token: null,
              access_token_expires_at: null,
              // ユーザーが同意画面で書き込みを外すこともあるので、実際に許可された範囲を保存する
              scope: tokenData.scope ?? SCOPES,
              updated_at: new Date().toISOString(),
            },
            { onConflict: 'user_id' },
          )

          if (error) {
            console.error('[google] save token failed', error.message)
            return errorResponse(500, 'Failed to save Google connection')
          }
          return jsonResponse({ ok: true })
        }

        if (action === 'disconnect') {
          // 行を消すだけでは Google 側の許可が残るので、先に取り消す（失敗しても切断は進める）
          const { row: current } = await loadConnection().catch(() => ({ row: null }))
          if (current?.refresh_token) {
            await fetch('https://oauth2.googleapis.com/revoke', {
              method: 'POST',
              headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
              body: new URLSearchParams({ token: current.refresh_token }),
            }).catch((err) => console.error('[google] revoke failed', err))
          }
          const { error } = await admin.from('google_oauth').delete().eq('user_id', user.id)

          if (error) {
            console.error('[google] disconnect failed', error.message)
            return errorResponse(500, 'Failed to disconnect')
          }
          return jsonResponse({ ok: true })
        }

        if (action === 'status') {
          const { row, error: fetchError } = await connection!

          if (fetchError) {
            console.error('[google] load connection failed', fetchError.message)
            return errorResponse(500, 'Failed to load Google connection')
          }
          if (!row?.refresh_token) {
            return jsonResponse({ connected: false })
          }

          try {
            await timing.time('token', () => refreshGoogleAccessToken(row.refresh_token))
            // canWrite: 予定を書き換える許可があるか（カレンダーを開かなくても、アプリの予定を Google に送れるか分かる）
            // fullAccess: 共有された・登録したカレンダーも読めるか（前の許可なら「もう一度接続する」で広げる）
            return jsonResponse({ connected: true, canWrite: hasWriteScope(row.scope), fullAccess: hasFullAccess(row.scope) })
          } catch (e) {
            // 取り消された・期限切れのときだけ「切れた」と返す。通信の失敗や Google の一時的なエラー、
            // サーバーの設定ミスでは切れた扱いにしない。行は消さない（消すと、ほかの端末で切れたことが分からず未接続に見える）。
            // つなぎ直しで上書きされ、接続を解除で消える
            const message = e instanceof Error ? e.message : String(e)
            if (classifyGoogleError(e) === 'auth_expired') return jsonResponse({ connected: false, stale: true })
            console.error('[google] status refresh failed', message)
            return jsonResponse({ connected: true, error: 'Google is temporarily unavailable' })
          }
        }

        if (action === 'calendars') {
          const { row, error: fetchError } = await connection!
          if (fetchError) {
            console.error('[google] load connection failed', fetchError.message)
            return errorResponse(500, 'Failed to load Google connection')
          }
          if (!row?.refresh_token) return errorResponse(409, NOT_CONNECTED_MESSAGE, 'google_not_connected')
          try {
            const fullAccess = hasFullAccess(row.scope)
            const entries = await withAccessToken(accessDeps(row), (accessToken) =>
              timing.time('color', () => fetchCalendarList(accessToken)),
            )
            if (!entries) return errorResponse(502, 'Google Calendar request failed', 'google_failed')
            return jsonResponse({ calendars: toCalendars(entries, readVisibility(body.visibility), fullAccess), fullAccess })
          } catch (e) {
            const kind = classifyGoogleError(e)
            if (kind === 'rate_limited') return errorResponse(429, RATE_LIMITED_MESSAGE, RATE_LIMITED_CODE)
            if (kind === 'auth_expired') return errorResponse(409, AUTH_EXPIRED_MESSAGE, 'google_auth_expired')
            console.error('[google] calendars failed', e instanceof Error ? e.message : String(e))
            return errorResponse(502, 'Google Calendar request failed', 'google_failed')
          }
        }

        if (action === 'events') {
          const timeMin = body.timeMin as string | undefined
          const timeMax = body.timeMax as string | undefined
          if (!timeMin || !timeMax) {
            return errorResponse(400, 'timeMin and timeMax are required')
          }

          const { row, error: fetchError } = await connection!

          if (fetchError) {
            console.error('[google] load connection failed', fetchError.message)
            return errorResponse(500, 'Failed to load Google connection')
          }
          if (!row?.refresh_token) {
            return eventsError(409, false, 'google_not_connected', NOT_CONNECTED_MESSAGE)
          }

          try {
            const timeZone = (body.timeZone as string | undefined)?.trim() || 'UTC'
            // 前の版のクライアントは `visibility` を送らない（primary だけ読む）
            const listing = body.visibility !== undefined
            const fullAccess = hasFullAccess(row.scope)
            const result = await withAccessToken(accessDeps(row), async (accessToken) => {
              // 予定（primary）とカレンダーの一覧は互いに関係しないので同時に聞く。ほかのカレンダーは一覧が来てから
              const [primaryResult, entries] = await Promise.all([
                timing.time('events', () => fetchGoogleEvents(accessToken, timeMin, timeMax, timeZone)),
                listing
                  ? timing.time('color', () => fetchCalendarList(accessToken))
                  : timing.time('color', async () => {
                      const { calendarColor, calendarColorId } = await fetchCalendarColor(accessToken)
                      return [
                        {
                          id: PRIMARY,
                          primary: true,
                          accessRole: 'owner',
                          backgroundColor: calendarColor ?? undefined,
                          colorId: calendarColorId ?? undefined,
                        },
                      ] as CalendarListEntry[]
                    }),
              ])
              const calendars = toCalendars(entries ?? [], readVisibility(body.visibility), fullAccess)
              const primaryInfo = calendars.find((c) => c.primary)!
              // primary を出さない（アプリでチェックを外した）ときも、消された予定・やらなかった予定は見る
              const others = listing ? calendarsToRead(calendars).filter((c) => !c.primary) : []
              const failed: string[] = []
              const otherEvents = await timing.time('others', () =>
                Promise.all(
                  others.map(async (calendar) => {
                    try {
                      return (await fetchGoogleEvents(accessToken, timeMin, timeMax, timeZone, { calendar, rawId: calendar.id })).events
                    } catch (e) {
                      // 1 つのカレンダーが読めなくても、ほかは出す（その日の予定が欠けたことはカレンダーの印で分かる）
                      if (classifyGoogleError(e) === 'auth_expired') throw e
                      console.error('[google] calendar events failed', e instanceof Error ? e.message : String(e))
                      failed.push(calendar.id)
                      return []
                    }
                  }),
                ),
              )
              return { primaryResult, calendars, primaryInfo, otherEvents: otherEvents.flat(), failed }
            })
            const { primaryResult, calendars, primaryInfo, otherEvents, failed } = result
            const { deletedPushed, skipped, truncated } = primaryResult
            const events = [...(primaryInfo.shown ? primaryResult.events : []), ...otherEvents]
            // truncated: 上限までページをたどっても続きがあった（範囲の後ろの予定が欠けている）
            // deletedPushed: Google で消されたアプリの予定の ID（アプリでもゴミ箱に入れる）
            // skipped: 開始を過ぎてから消された予定（アプリにやらなかった予定として残す、#528）
            // calendars: カレンダーの一覧（色・出すか・読めるか）。前の版のクライアントには primary の色だけ（calendarColor）
            return jsonResponse({
              events,
              deletedPushed,
              skipped,
              truncated,
              calendarColor: primaryInfo.color,
              calendarColorId: primaryInfo.colorId,
              ...(listing ? { calendars, failedCalendars: failed, fullAccess } : {}),
              connected: true,
              canWrite: hasWriteScope(row.scope),
            })
          } catch (e) {
            const kind = classifyGoogleError(e)
            if (kind === 'rate_limited') return eventsError(429, true, RATE_LIMITED_CODE, RATE_LIMITED_MESSAGE)
            if (kind === 'auth_expired') return eventsError(409, false, 'google_auth_expired', AUTH_EXPIRED_MESSAGE)
            // 自分の primary を読めない 403 は許可（スコープ）の不足として扱う
            if (kind === 'scope' || kind === 'forbidden') {
              return eventsError(
                409,
                false,
                'google_scope_missing',
                'Google Calendar scope not granted. Reconnect and approve calendar access.',
              )
            }
            console.error('[google] events failed', e instanceof Error ? e.message : String(e))
            return eventsError(502, true, 'google_failed', 'Google Calendar request failed')
          }
        }

        if (action === 'create' || action === 'update' || action === 'delete' || action === 'upsert' || action === 'move') {
          const { row, error: fetchError } = await connection!
          if (fetchError) {
            console.error('[google] load connection failed', fetchError.message)
            return errorResponse(500, 'Failed to load Google connection')
          }
          if (!row?.refresh_token) return errorResponse(409, NOT_CONNECTED_MESSAGE, 'google_not_connected')
          if (!hasWriteScope(row.scope)) return errorResponse(409, WRITE_SCOPE_MESSAGE, 'google_scope_missing')
          const eventId = (body.eventId as string | undefined)?.trim() || null
          if (action !== 'create' && !eventId) return errorResponse(400, 'eventId is required')
          // upsert の ID はアプリが決める（Google の ID に使える英小文字 a〜v と数字、5〜1024 文字）
          if (action === 'upsert' && !/^[a-v0-9]{5,1024}$/.test(eventId!)) return errorResponse(400, 'eventId is invalid')
          // どのカレンダーの予定か（無ければ primary）。アプリの予定を送る upsert はいつも primary
          const calendarId = action === 'upsert' ? PRIMARY : readCalendarId(body.calendarId)
          const destination = action === 'move' ? readCalendarId(body.destination) : null
          if (!calendarId || (action === 'move' && !destination)) return errorResponse(400, 'calendarId is invalid')
          try {
            const timeZone = (body.timeZone as string | undefined)?.trim() || 'UTC'
            const fields = action === 'delete' ? null : pickEventFields(body.fields)
            // Google で消された予定を戻すか（アプリが Google から消した予定だけ戻す）。送らない前の版のクライアントは今までどおり戻す
            const revive = body.revive !== false
            // 断られた書き込みは何も変えていないので、トークンを作り直してやり直してよい
            const item = await withAccessToken(accessDeps(row), (accessToken) =>
              timing.time('write', () => {
                if (action === 'upsert') return upsertEvent(eventWriter(accessToken, eventId!), eventId!, fields!, revive)
                if (action === 'move') return moveGoogleEvent(accessToken, calendarId, eventId!, destination!)
                // 出ている予定を直す: Google で消されていたら戻さない
                if (action === 'update') return patchExisting(eventWriter(accessToken, eventId!, calendarId), fields!, true)
                return writeGoogleEvent(
                  accessToken,
                  action === 'create' ? 'POST' : 'DELETE',
                  action === 'create' ? null : eventId,
                  fields,
                  calendarId,
                )
              }),
            )
            // 返す予定の ID は、書いた（移したなら移した先の）カレンダーのもの。役割は書けたので書き込める扱い
            const at = action === 'move' ? destination! : calendarId
            const source: Source = {
              calendar: { ...PRIMARY_SOURCE.calendar, id: at, primary: at === PRIMARY, accessRole: 'writer' },
              rawId: at,
            }
            return jsonResponse({ ok: true, event: item ? normalizeEvents([item], timeZone, source)[0] : null })
          } catch (e) {
            if (e instanceof GoogleEventDeletedError) return errorResponse(409, DELETED_MESSAGE, 'google_deleted')
            const kind = classifyGoogleError(e)
            if (kind === 'rate_limited') return errorResponse(429, RATE_LIMITED_MESSAGE, RATE_LIMITED_CODE)
            if (kind === 'auth_expired') return errorResponse(409, AUTH_EXPIRED_MESSAGE, 'google_auth_expired')
            // 権限（scope）不足と、他人の予定で変更できないのを分ける
            if (kind === 'scope') {
              return errorResponse(409, WRITE_SCOPE_MESSAGE, 'google_scope_missing')
            }
            if (kind === 'forbidden') return errorResponse(409, 'Google Calendar event is read-only for you.', 'google_read_only')
            console.error('[google] write failed', e instanceof Error ? e.message : String(e))
            return errorResponse(502, 'Google Calendar write failed', 'google_failed')
          }
        }

        return errorResponse(400, 'Unknown action')
      } catch (e) {
        if (e instanceof SecretKeyMissingError) {
          console.error('[google]', e.message)
          return errorResponse(500, 'Server misconfigured')
        }
        // 内部のエラーは中身を返さず、サーバーのログにだけ残す
        console.error('[google]', e)
        return errorResponse(500, 'Internal error')
      }
    }),
  ),
)
