import { createClient, type SupabaseClient } from 'npm:@supabase/supabase-js@2.103.0'
import { runInBackground } from '../_shared/background.ts'
import { withCors } from '../_shared/cors.ts'
import { errorResponse, readJsonBody } from '../_shared/http.ts'
import { withinRateLimit } from '../_shared/rateLimit.ts'
import type { TodoRow } from '../_shared/taskRow.ts'
import { handleAgent, type AgentStore, type LabelRow, type TokenRow, type WriteResult } from './handler.ts'

/**
 * AI などの外のプログラムが個人用アクセストークンで To-Do・いつかを読み書きする API（#732）。中身は `handler.ts`、使い方は `README.md`。
 * ここは DB（service_role）の読み書きだけ。どの読み書きも利用者の行（user_id）に絞る
 */

/** To-Do の行だけ（記録・睡眠・予定・ゴミ箱を除く） */
const TODO_FILTER = { is_time_log: false, is_sleep: false, is_event: false }
const PAGE = 1000
/** supabase-js の組み立て途中の問い合わせ（表ごとに型が違うので、ページ分けの所だけ型を外す） */
// deno-lint-ignore no-explicit-any
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyQuery = any
/** 1 回に読む行の上限（いつか・To-Do の未完了なら届かない数） */
const MAX_ROWS = 20_000

function supabaseStore(admin: SupabaseClient): AgentStore {
  const fail = (where: string, message: string): never => {
    throw new Error(`${where}: ${message}`)
  }
  /** keyset（id 順）でページに分けて全部読む */
  async function allPages<T extends { id: string }>(where: string, build: () => AnyQuery): Promise<T[]> {
    const out: T[] = []
    for (;;) {
      let q = build().order('id').limit(PAGE)
      const last = out[out.length - 1]
      if (last) q = q.gt('id', last.id)
      const { data, error } = await q
      if (error) fail(where, error.message)
      const page = (data ?? []) as T[]
      out.push(...page)
      if (page.length < PAGE || out.length >= MAX_ROWS) return out
    }
  }
  const write = (data: { updated_at: string }[] | null, error: { message: string } | null): WriteResult => {
    if (error) return { error: error.message }
    const back = (data ?? [])[0]
    // sync_write_guard が断った行は返らない（取得した後にアプリが変えた）
    return back ? { updatedAt: String(back.updated_at) } : 'stale'
  }
  return {
    async userFromJwt(jwt) {
      const { data, error } = await admin.auth.getUser(jwt)
      return error || !data.user ? null : { id: data.user.id, lastSignInAt: data.user.last_sign_in_at ?? null }
    },
    async tokensByPrefix(prefix) {
      const { data, error } = await admin.from('api_tokens').select('*').eq('prefix', prefix).limit(20)
      if (error) fail('api_tokens', error.message)
      return (data ?? []) as TokenRow[]
    },
    async touchToken(id, at) {
      const { error } = await admin.from('api_tokens').update({ last_used_at: at }).eq('id', id)
      if (error) fail('api_tokens touch', error.message)
    },
    async activeTokens(userId) {
      const { data, error } = await admin.from('api_tokens').select('*').eq('user_id', userId).is('revoked_at', null).order('created_at')
      if (error) fail('api_tokens', error.message)
      return (data ?? []) as TokenRow[]
    },
    async insertToken(row) {
      const { data, error } = await admin.from('api_tokens').insert(row).select('*').single()
      if (error) {
        if (/api_token_limit_exceeded|row_limit_exceeded/.test(error.message)) return 'limit'
        fail('api_tokens insert', error.message)
      }
      return data as TokenRow
    },
    async revokeToken(userId, id, at) {
      const { data, error } = await admin
        .from('api_tokens')
        .update({ revoked_at: at })
        .eq('user_id', userId)
        .eq('id', id)
        .is('revoked_at', null)
        .select('id')
      if (error) fail('api_tokens revoke', error.message)
      return (data ?? []).length > 0
    },
    rateLimit: (userId, rule) => withinRateLimit(admin, userId, rule),
    lists: (userId) => allPages('lists', () => admin.from('lists').select('id, name, kind, color, sort_order').eq('user_id', userId)),
    sections: (userId) =>
      allPages('list_sections', () => admin.from('list_sections').select('id, list_id, name, sort_order').eq('user_id', userId)),
    async labels(userId) {
      const { data, error } = await admin.from('user_settings').select('log_labels').eq('user_id', userId).maybeSingle()
      if (error) fail('user_settings', error.message)
      const raw = (data as { log_labels?: unknown } | null)?.log_labels
      if (!Array.isArray(raw)) return []
      // id のある行だけ（今のアプリは全部の行に id を付けて送る。`033` が前の行も埋めた）
      return raw.filter(
        (l): l is LabelRow =>
          !!l && typeof l === 'object' && typeof l.id === 'string' && typeof l.name === 'string' && typeof l.color === 'string',
      )
    },
    tasks: (userId, q) =>
      allPages<TodoRow>('tasks', () => {
        let b = admin.from('tasks').select('*').eq('user_id', userId).match(TODO_FILTER).is('deleted_at', null)
        if (q.listIds) b = b.in('list_id', [...q.listIds])
        if (q.dreamLinked) b = b.not('dream_id', 'is', null)
        if (!q.includeCompleted) b = b.eq('completed', false)
        if (!q.includeArchived) b = b.is('archived_at', null)
        return b
      }),
    async task(userId, id) {
      const { data, error } = await admin.from('tasks').select('*').eq('user_id', userId).eq('id', id).maybeSingle()
      if (error) fail('tasks', error.message)
      return (data as TodoRow | null) ?? null
    },
    async firstSibling(userId, listId, parentId, sectionId) {
      let q = admin.from('tasks').select('sort_order').eq('user_id', userId).eq('list_id', listId)
      q = parentId === null ? q.is('parent_id', null) : q.eq('parent_id', parentId)
      if (parentId === null) q = sectionId === null ? q.is('section_id', null) : q.eq('section_id', sectionId)
      const { data, error } = await q.order('sort_order').limit(1)
      if (error) fail('tasks sibling', error.message)
      return ((data ?? [])[0] as { sort_order: number } | undefined) ?? null
    },
    async insertTask(row) {
      // 行が無いはず（-infinity）。sync_write_guard が updated_at をサーバーの時刻にする
      const { data, error } = await admin.from('tasks').insert(row).select('updated_at')
      return write(data as { updated_at: string }[] | null, error)
    },
    async updateTask(userId, id, cols) {
      // 読んだ版（base_updated_at）のままのときだけ書ける。違えば行は返らない
      const { data, error } = await admin.from('tasks').update(cols).eq('user_id', userId).eq('id', id).select('updated_at')
      return write(data as { updated_at: string }[] | null, error)
    },
    async timeZone(userId) {
      const { data, error } = await admin
        .from('push_subscriptions')
        .select('timezone')
        .eq('user_id', userId)
        .order('updated_at', { ascending: false })
        .limit(1)
      if (error) return null
      const tz = ((data ?? [])[0] as { timezone?: unknown } | undefined)?.timezone
      return typeof tz === 'string' && tz ? tz : null
    },
  }
}

Deno.serve(
  withCors(async (req) => {
    const supabaseUrl = Deno.env.get('SUPABASE_URL')
    const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')
    if (!supabaseUrl || !serviceRoleKey) return errorResponse(500, 'Server misconfigured', 'agent_internal')
    if (req.method !== 'POST') return errorResponse(405, 'Use POST with a JSON body', 'agent_bad_input')
    const admin = createClient(supabaseUrl, serviceRoleKey, { auth: { persistSession: false } })
    return handleAgent(
      { store: supabaseStore(admin), now: () => new Date().toISOString(), newId: () => crypto.randomUUID(), background: runInBackground },
      req.headers.get('Authorization'),
      await readJsonBody(req),
    )
  }),
)
