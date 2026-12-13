/**
 * Edge Function `agent` の中身（#732）。AI などの外のプログラムが個人用アクセストークンで To-Do・いつかを読み書きする。
 * DB は `AgentStore` で受け取る（本物は `index.ts` の supabase-js、テストは `handler.test.ts` の手元の表）。
 *
 * - データの action（lists / someday / tasks / add / update / complete）は API トークン（`chg_…`）だけで受け付ける
 * - トークンの action（token.create / token.list / token.revoke）はログインの JWT だけで受け付ける（API トークンでトークンを作らせない）。
 *   発行は 10 分以内にログインしたセッションだけ（`_shared/reauth.ts`、アカウントの削除と同じ）
 * - 書き込みの action（add / update / complete）は「書き込みも許可する」で発行したトークン（scope 'write'）だけ。
 *   AI が読む行には本人以外が書いた文（Canvas・Notion）もあり、紛れた指示で書き換えさせないため。その行には `source` を付けて返す
 * - 書く行はアプリが書く行と同じ形（`_shared/taskRow.ts`）。`base_updated_at` を送り、`sync_write_guard` がサーバーの時刻を付けるので
 *   `sync_changes_since` と Realtime の通知でほかの端末に届く。アプリが同時に変えた行は断られる（409 `agent_conflict`）
 * - 削除は作らない。繰り返しの To-Do の完了・チェックリストの完了・時間帯のある行の実行日の変更は断る（アプリは複数の行を変えるため）
 * - エラーは `{ ok: false, code, error }`。トークンそのものは応答にもログにも出さない
 */
import { errorResponse, jsonResponse } from '../_shared/http.ts'
import { RATE_LIMITS, type RateLimit } from '../_shared/rateLimit.ts'
import { decodeJwtPayload, isRecentSignIn, signedInAt } from '../_shared/reauth.ts'
import { dreamSteps, stepDateKey } from '../_shared/somedaySteps.ts'
import {
  BASE_ABSENT,
  INBOX_LIST_ID,
  newTodoRow,
  orderForNewSiblingAtFront,
  todoPatchColumns,
  type TodoPatch,
  type TodoRow,
} from '../_shared/taskRow.ts'
import {
  bearerOf,
  cleanTokenName,
  generateToken,
  LAST_USED_WRITE_MS,
  MAX_ACTIVE_TOKENS,
  parseToken,
  sameHash,
  sha256Hex,
} from './tokens.ts'

export type TokenRow = {
  id: string
  user_id: string
  name: string
  token_hash: string
  prefix: string
  created_at: string
  last_used_at: string | null
  revoked_at: string | null
  /** 'read'（読むだけ）か 'write'（追加・変更・完了も）。`055` */
  scope: TokenScope
}
export type TokenScope = 'read' | 'write'
export type ListRow = { id: string; name: string; kind: string; color: string; sort_order: number }
export type SectionRow = { id: string; list_id: string; name: string; sort_order: number }
export type LabelRow = { id: string; name: string; color: string }

export type TaskQuery = {
  /** このリストの行だけ */
  listIds?: readonly string[]
  /** 夢の一歩を予定にした To-Do（`dream_id` のある行）だけ */
  dreamLinked?: boolean
  /** false なら済んでいない行だけ */
  includeCompleted: boolean
  /** false ならアーカイブした行を除く */
  includeArchived: boolean
}

export type WriteResult = { updatedAt: string } | 'stale' | { error: string }

/** `agent` が使う DB の操作。どれも利用者の行だけを読む・書く */
export interface AgentStore {
  /** ログインの JWT の持ち主と、どの端末でも最後にログインした時刻。確かめられなければ null */
  userFromJwt(jwt: string): Promise<{ id: string; lastSignInAt: string | null } | null>
  tokensByPrefix(prefix: string): Promise<TokenRow[]>
  touchToken(id: string, at: string): Promise<void>
  /** 取り消していないトークン（作った順） */
  activeTokens(userId: string): Promise<TokenRow[]>
  insertToken(row: Pick<TokenRow, 'user_id' | 'name' | 'token_hash' | 'prefix' | 'scope'>): Promise<TokenRow | 'limit'>
  revokeToken(userId: string, id: string, at: string): Promise<boolean>
  rateLimit(userId: string, rule: RateLimit): Promise<boolean>
  lists(userId: string): Promise<ListRow[]>
  sections(userId: string): Promise<SectionRow[]>
  labels(userId: string): Promise<LabelRow[]>
  /** To-Do の行（記録・睡眠・予定・ゴミ箱は除く） */
  tasks(userId: string, q: TaskQuery): Promise<TodoRow[]>
  /** 1 行（ゴミ箱も含む。記録・予定も含むので呼ぶ側で見る） */
  task(userId: string, id: string): Promise<TodoRow | null>
  /** 兄弟のうち order のいちばん小さい行（ゴミ箱・アーカイブも含む）。無ければ null */
  firstSibling(userId: string, listId: string, parentId: string | null, sectionId: string | null): Promise<{ sort_order: number } | null>
  insertTask(row: TodoRow & { base_updated_at: string }): Promise<WriteResult>
  updateTask(userId: string, id: string, cols: Partial<TodoRow> & { base_updated_at: string; label_id_sent: true }): Promise<WriteResult>
  /** 「今日」を決めるタイムゾーン（通知の購読の新しいもの）。分からなければ null */
  timeZone(userId: string): Promise<string | null>
}

export type AgentEnv = {
  store: AgentStore
  now: () => string
  newId: () => string
  /** 応答を返したあとも続ける（最終使用の時刻の書き込み） */
  background?: (p: Promise<unknown>) => void
}

class AgentError extends Error {
  constructor(
    public status: number,
    public code: string,
    message?: string,
    public extra: Record<string, unknown> = {},
  ) {
    super(message ?? code)
  }
}

const bad = (message: string) => new AgentError(400, 'agent_bad_input', message)

const TOKEN_ACTIONS = new Set(['token.create', 'token.list', 'token.revoke'])
const DATA_ACTIONS = new Set(['lists', 'someday', 'tasks', 'add', 'update', 'complete'])
/** 書き込みのできるトークン（scope 'write'）だけが使える action */
const WRITE_ACTIONS = new Set(['add', 'update', 'complete'])

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/
const MAX_TITLE = 2000
const MAX_DESCRIPTION = 200_000
const MAX_TASKS = 500

// ---------------------------------------------------------------------------
// 入力の読み取り
// ---------------------------------------------------------------------------

function optString(body: Record<string, unknown>, key: string, max: number): string | undefined {
  const v = body[key]
  if (v === undefined || v === null) return undefined
  if (typeof v !== 'string' || v.length > max) throw bad(`${key} must be a string of at most ${max} characters`)
  return v
}

function optId(body: Record<string, unknown>, key: string): string | undefined {
  const v = optString(body, key, 200)
  return v === '' ? undefined : v
}

/** 日付（`yyyy-MM-dd`）。null は外す、undefined は変えない */
function optDate(body: Record<string, unknown>, key: string): string | null | undefined {
  if (!(key in body)) return undefined
  const v = body[key]
  if (v === null) return null
  if (typeof v !== 'string' || !DATE_RE.test(v)) throw bad(`${key} must be yyyy-MM-dd or null`)
  const d = new Date(`${v}T00:00:00Z`)
  if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== v) throw bad(`${key} is not a real date`)
  return v
}

function readTitle(v: unknown): string {
  if (typeof v !== 'string' || !v.trim() || v.length > MAX_TITLE)
    throw bad(`title must be a non-empty string of at most ${MAX_TITLE} characters`)
  return v.trim()
}

/** 段。`dream`（人生で）/ `wish`（近いうちに）。undefined は指定なし */
function optTier(body: Record<string, unknown>): 'dream' | null | undefined {
  const v = body.tier
  if (v === undefined || v === null) return undefined
  if (v === 'dream') return 'dream'
  if (v === 'wish') return null
  throw bad('tier must be "dream" or "wish"')
}

/** 名前を比べる形（アプリの @リスト と同じ。大文字小文字・全角半角だけ同じに数える） */
export function nameKey(s: string): string {
  return s.normalize('NFKC').trim().toLowerCase()
}

/** 未分類（To-Do の行がすべて入るリスト）の名前。アプリでは「To-Do」と出る */
const INBOX_NAMES = ['to-do', 'todo', 'inbox']

/** そのタイムゾーンの今（`yyyy-MM-dd HH:mm`）。読めないタイムゾーンは UTC */
export function nowWallIn(timeZone: string | null, nowIso: string): string {
  const at = new Date(nowIso)
  const fmt = (tz: string) => {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: tz,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    }).formatToParts(at)
    const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '00'
    return `${get('year')}-${get('month')}-${get('day')} ${get('hour')}:${get('minute')}`
  }
  try {
    return fmt(timeZone ?? 'UTC')
  } catch {
    return fmt('UTC')
  }
}

// ---------------------------------------------------------------------------
// 返す形
// ---------------------------------------------------------------------------

type Ctx = { userId: string; lists: ListRow[]; sections: SectionRow[] }

function listName(list: ListRow): string {
  return list.id === INBOX_LIST_ID ? 'To-Do' : list.name
}

function resolveLabel(row: TodoRow, labels: readonly LabelRow[]): LabelRow | null {
  if (row.label_id) {
    const byId = labels.find((l) => l.id === row.label_id)
    if (byId) return byId
  }
  if (!row.color) return null
  const color = row.color.toLowerCase()
  return labels.find((l) => l.color.toLowerCase() === color) ?? null
}

/**
 * 外から取り込んだ行の出どころ（id の形で決まる。`src/lib/notion.ts` の `notion-…`・`src/lib/canvas.ts` の `canvas-…`）。
 * 本人以外が書いた文（課題の説明・共有のデータベースの行）なので、AI が中の指示に従わないよう印を付けて返す
 */
export function sourceOf(id: string): 'notion' | 'canvas' | null {
  if (id.startsWith('notion-')) return 'notion'
  if (id.startsWith('canvas-')) return 'canvas'
  return null
}

function taskView(row: TodoRow, ctx: Ctx, labels: readonly LabelRow[]) {
  const list = ctx.lists.find((l) => l.id === row.list_id)
  const isSomedayRoot = list?.kind === 'someday' && row.parent_id === null
  const label = resolveLabel(row, labels)
  return {
    id: row.id,
    title: row.title,
    description: row.description,
    listId: row.list_id,
    listName: list ? listName(list) : null,
    sectionId: row.section_id,
    parentId: row.parent_id,
    ...(isSomedayRoot ? { tier: row.someday_tier === 'dream' ? 'dream' : 'wish' } : {}),
    dueDate: row.due_date,
    dueTime: row.due_time,
    scheduledDate: row.scheduled_date,
    startTime: row.start_time,
    endTime: row.end_time,
    completed: row.completed,
    completedAt: row.completed_at,
    archived: row.archived_at !== null,
    label: label ? { id: label.id, name: label.name, color: label.color } : null,
    tags: row.tags,
    priority: row.priority,
    recurring: row.recurrence !== null,
    ...(row.dream_id ? { dreamId: row.dream_id } : {}),
    source: sourceOf(row.id),
    updatedAt: row.updated_at,
  }
}

/** `dreamSteps` が読む形 */
function stepFields(row: TodoRow) {
  return {
    id: row.id,
    order: row.sort_order,
    parentId: row.parent_id,
    ...(row.dream_id ? { dreamId: row.dream_id } : {}),
    completed: row.completed,
    scheduledDate: row.scheduled_date,
    dueDate: row.due_date,
    deletedAt: row.deleted_at,
    archivedAt: row.archived_at,
    title: row.title,
  }
}

function byOrder<T extends { sort_order: number; id: string }>(a: T, b: T): number {
  if (a.sort_order !== b.sort_order) return a.sort_order - b.sort_order
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0
}

// ---------------------------------------------------------------------------
// リストを決める
// ---------------------------------------------------------------------------

function findList(ctx: Ctx, body: Record<string, unknown>, fallback: string | null): ListRow | null {
  const listId = optId(body, 'listId')
  const name = optString(body, 'list', 500)
  if (listId !== undefined) {
    const list = ctx.lists.find((l) => l.id === listId)
    if (!list) throw new AgentError(404, 'agent_list_not_found', `No list with id ${listId}`)
    return list
  }
  if (name !== undefined && name.trim()) {
    const key = nameKey(name)
    const hits = ctx.lists.filter((l) => nameKey(l.name) === key || (l.id === INBOX_LIST_ID && INBOX_NAMES.includes(key)))
    if (hits.length === 0) throw new AgentError(404, 'agent_list_not_found', `No list named "${name}"`)
    if (hits.length > 1) {
      throw new AgentError(409, 'agent_list_ambiguous', `More than one list is named "${name}"; pass listId`, {
        candidates: hits.map((l) => ({ id: l.id, name: listName(l), kind: l.kind })),
      })
    }
    return hits[0]!
  }
  if (fallback === null) return null
  const list = ctx.lists.find((l) => l.id === fallback)
  if (!list) throw new AgentError(404, 'agent_list_not_found', 'The To-Do list does not exist yet; open the app once while signed in')
  return list
}

function checkSection(ctx: Ctx, listId: string, sectionId: string | null | undefined) {
  if (!sectionId) return
  if (!ctx.sections.some((s) => s.id === sectionId && s.list_id === listId)) {
    throw new AgentError(404, 'agent_not_found', `No section ${sectionId} in list ${listId}`)
  }
}

// ---------------------------------------------------------------------------
// action
// ---------------------------------------------------------------------------

async function actionLists(ctx: Ctx) {
  const lists = [...ctx.lists].sort(byOrder).map((l) => ({
    id: l.id,
    name: listName(l),
    kind: l.kind,
    color: l.color,
    sections: ctx.sections
      .filter((s) => s.list_id === l.id)
      .sort(byOrder)
      .map((s) => ({ id: s.id, name: s.name })),
  }))
  return { ok: true, lists }
}

async function actionSomeday(env: AgentEnv, ctx: Ctx) {
  const somedayLists = [...ctx.lists].filter((l) => l.kind === 'someday').sort(byOrder)
  if (somedayLists.length === 0) return { ok: true, lists: [] }
  const [rows, linked] = await Promise.all([
    env.store.tasks(ctx.userId, { listIds: somedayLists.map((l) => l.id), includeCompleted: true, includeArchived: true }),
    env.store.tasks(ctx.userId, { dreamLinked: true, includeCompleted: true, includeArchived: true }),
  ])
  const all = [...rows, ...linked.filter((r) => !rows.some((x) => x.id === r.id))]
  const steps = all.map(stepFields)
  const lists = somedayLists.map((list) => {
    const sections = ctx.sections.filter((s) => s.list_id === list.id).sort(byOrder)
    const roots = rows.filter((r) => r.list_id === list.id && r.parent_id === null && r.archived_at === null).sort(byOrder)
    const item = (r: TodoRow) => {
      const progress = dreamSteps(steps, r.id)
      const section = sections.find((s) => s.id === r.section_id)
      const tier = r.someday_tier === 'dream' ? 'dream' : 'wish'
      const stepRows = steps
        .filter((s) => (s.parentId === r.id && !s.archivedAt) || (s.dreamId === r.id && s.parentId !== r.id))
        .map((s) => ({ id: s.id, title: s.title, completed: s.completed, date: stepDateKey(s) }))
      return {
        id: r.id,
        title: r.title,
        description: r.description,
        tier,
        sectionId: r.section_id,
        sectionName: section?.name ?? null,
        completed: r.completed,
        completedAt: r.completed_at,
        createdAt: r.created_at,
        nextStep: progress?.next ? { id: progress.next.id, title: progress.next.title, date: stepDateKey(progress.next) } : null,
        progress: progress ? { done: progress.done, total: progress.total } : null,
        steps: stepRows,
        updatedAt: r.updated_at,
      }
    }
    const open = roots.filter((r) => !r.completed)
    return {
      id: list.id,
      name: listName(list),
      sections: sections.map((s) => ({ id: s.id, name: s.name })),
      dreams: open.filter((r) => r.someday_tier === 'dream').map(item),
      wishes: open.filter((r) => r.someday_tier !== 'dream').map(item),
      achieved: roots
        .filter((r) => r.completed)
        .sort((a, b) => (b.completed_at ?? '').localeCompare(a.completed_at ?? ''))
        .map(item),
    }
  })
  return { ok: true, lists }
}

async function actionTasks(env: AgentEnv, ctx: Ctx, body: Record<string, unknown>) {
  const list = findList(ctx, body, null)
  const from = optDate(body, 'from') ?? null
  const to = optDate(body, 'to') ?? null
  if (from && to && from > to) throw bad('from must not be after to')
  const includeCompleted = body.includeCompleted === true
  const limitRaw = body.limit
  const limit = typeof limitRaw === 'number' && Number.isInteger(limitRaw) && limitRaw > 0 ? Math.min(limitRaw, MAX_TASKS) : 200
  const labelArg = optString(body, 'label', 200)
  const labels = await env.store.labels(ctx.userId)
  let label: LabelRow | null = null
  if (labelArg !== undefined && labelArg.trim()) {
    const key = nameKey(labelArg)
    label = labels.find((l) => l.id === labelArg) ?? labels.find((l) => nameKey(l.name) === key) ?? null
    if (!label) throw new AgentError(404, 'agent_not_found', `No label named "${labelArg}"`)
  }
  // リストを決めなければ To-Do（種類 tasks のリスト。いつか・チェックリストは入れない、アプリの期限別ビューと同じ）
  const listIds = list ? [list.id] : ctx.lists.filter((l) => l.kind === 'tasks').map((l) => l.id)
  const rows = await env.store.tasks(ctx.userId, { listIds, includeCompleted, includeArchived: false })
  const inRange = (d: string | null) => d !== null && (!from || d >= from) && (!to || d <= to)
  const picked = rows
    .filter((r) => !label || resolveLabel(r, labels)?.id === label.id)
    .filter((r) => (!from && !to) || inRange(r.scheduled_date) || inRange(r.due_date))
    .sort((a, b) => {
      const da = a.scheduled_date ?? a.due_date ?? '9999'
      const db = b.scheduled_date ?? b.due_date ?? '9999'
      return da.localeCompare(db) || byOrder(a, b)
    })
  return {
    ok: true,
    tasks: picked.slice(0, limit).map((r) => taskView(r, ctx, labels)),
    truncated: picked.length > limit,
  }
}

function writeOutcome(res: WriteResult): string {
  if (res === 'stale') throw new AgentError(409, 'agent_conflict', 'The row changed in the app at the same time; read it again and retry')
  if ('error' in res) {
    if (/row_limit_exceeded/.test(res.error)) throw new AgentError(409, 'agent_row_limit', 'Row limit reached')
    throw new Error(res.error)
  }
  return res.updatedAt
}

async function loadTodo(env: AgentEnv, ctx: Ctx, id: string | undefined): Promise<TodoRow> {
  if (!id) throw bad('id is required')
  const row = await env.store.task(ctx.userId, id)
  if (!row || row.deleted_at || row.is_time_log || row.is_sleep) throw new AgentError(404, 'agent_not_found', `No To-Do with id ${id}`)
  if (row.is_event) throw new AgentError(409, 'agent_not_todo', 'This is an event (a time block), not a To-Do')
  return row
}

async function actionAdd(env: AgentEnv, ctx: Ctx, body: Record<string, unknown>) {
  const title = readTitle(body.title)
  const description = optString(body, 'description', MAX_DESCRIPTION) ?? ''
  const parentId = optId(body, 'parentId') ?? null
  let sectionId = optId(body, 'sectionId') ?? null
  const tier = optTier(body)
  const dueDate = optDate(body, 'dueDate') ?? null
  const scheduledDate = optDate(body, 'scheduledDate') ?? null

  let list: ListRow
  if (parentId) {
    const parent = await loadTodo(env, ctx, parentId)
    if (parent.parent_id !== null) throw bad('parentId must be a top-level row (one level of steps)')
    if (tier !== undefined) throw bad('tier is only for top-level rows in a someday list')
    list = ctx.lists.find((l) => l.id === parent.list_id)!
    if (body.listId !== undefined || body.list !== undefined) {
      const named = findList(ctx, body, null)
      if (named && named.id !== list.id) throw bad('parentId is in another list')
    }
    sectionId = null
  } else {
    list = findList(ctx, body, INBOX_LIST_ID)!
  }
  if (!list) throw new AgentError(404, 'agent_list_not_found', 'List not found')
  if (list.kind !== 'tasks' && (dueDate || scheduledDate)) {
    throw new AgentError(400, 'agent_dates_not_allowed', 'Someday and checklist lists do not take dates')
  }
  if (tier !== undefined && list.kind !== 'someday') throw bad('tier is only for someday lists')
  checkSection(ctx, list.id, sectionId)

  const first = await env.store.firstSibling(ctx.userId, list.id, parentId, sectionId)
  const order = orderForNewSiblingAtFront(
    first ? [{ listId: list.id, parentId, sectionId, order: first.sort_order }] : [],
    list.id,
    parentId,
    sectionId,
  )
  const row = newTodoRow({
    userId: ctx.userId,
    id: env.newId(),
    title,
    listId: list.id,
    sectionId,
    parentId,
    order,
    description,
    dueDate,
    scheduledDate,
    somedayTier: list.kind === 'someday' && parentId === null ? (tier ?? null) : null,
    now: env.now(),
  })
  const updatedAt = writeOutcome(await env.store.insertTask({ ...row, base_updated_at: BASE_ABSENT }))
  const labels = await env.store.labels(ctx.userId)
  return { ok: true, task: taskView({ ...row, updated_at: updatedAt }, ctx, labels) }
}

async function applyPatch(env: AgentEnv, ctx: Ctx, row: TodoRow, patch: TodoPatch, body: Record<string, unknown>) {
  const tz = typeof body.timeZone === 'string' ? body.timeZone : await env.store.timeZone(ctx.userId)
  const now = env.now()
  const cols = todoPatchColumns(row, patch, now, nowWallIn(tz, now))
  const labels = await env.store.labels(ctx.userId)
  if (Object.keys(cols).length === 0) return { ok: true, changed: false, task: taskView(row, ctx, labels) }
  const updatedAt = writeOutcome(
    await env.store.updateTask(ctx.userId, row.id, { ...cols, base_updated_at: row.updated_at, label_id_sent: true }),
  )
  return { ok: true, changed: true, task: taskView({ ...row, ...cols, updated_at: updatedAt }, ctx, labels) }
}

async function actionUpdate(env: AgentEnv, ctx: Ctx, body: Record<string, unknown>) {
  const row = await loadTodo(env, ctx, optId(body, 'id'))
  if (body.listId !== undefined || body.list !== undefined || body.parentId !== undefined) {
    throw bad('Moving to another list or parent is not supported; do it in the app')
  }
  const list = ctx.lists.find((l) => l.id === row.list_id)
  const patch: TodoPatch = {}
  if (body.title !== undefined) patch.title = readTitle(body.title)
  const description = optString(body, 'description', MAX_DESCRIPTION)
  if (description !== undefined || body.description === null) patch.description = description ?? ''
  if ('sectionId' in body) {
    if (row.parent_id !== null) throw bad('Steps (rows with a parent) have no section')
    const sectionId = optId(body, 'sectionId') ?? null
    checkSection(ctx, row.list_id, sectionId)
    patch.sectionId = sectionId
  }
  const tier = optTier(body)
  if (tier !== undefined) {
    if (list?.kind !== 'someday' || row.parent_id !== null) throw bad('tier is only for top-level rows in a someday list')
    patch.somedayTier = tier
  }
  const dueDate = optDate(body, 'dueDate')
  const scheduledDate = optDate(body, 'scheduledDate')
  if ((dueDate !== undefined || scheduledDate !== undefined) && list?.kind !== 'tasks') {
    if (dueDate || scheduledDate) throw new AgentError(400, 'agent_dates_not_allowed', 'Someday and checklist lists do not take dates')
  }
  if (dueDate !== undefined) patch.dueDate = dueDate
  if (scheduledDate !== undefined) {
    if (row.start_time && scheduledDate !== row.scheduled_date) {
      throw new AgentError(409, 'agent_timed_task', 'This To-Do has a time on the timeline; move it in the app')
    }
    patch.scheduledDate = scheduledDate
  }
  return applyPatch(env, ctx, row, patch, body)
}

async function actionComplete(env: AgentEnv, ctx: Ctx, body: Record<string, unknown>) {
  const row = await loadTodo(env, ctx, optId(body, 'id'))
  const list = ctx.lists.find((l) => l.id === row.list_id)
  if (row.recurrence !== null) {
    throw new AgentError(409, 'agent_recurring_unsupported', 'Completing a repeating To-Do creates the next one; do it in the app')
  }
  if (list?.kind === 'checklist') throw new AgentError(409, 'agent_checklist_unsupported', 'Check off checklist items in the app')
  const labels = await env.store.labels(ctx.userId)
  if (row.completed) return { ok: true, changed: false, task: taskView(row, ctx, labels) }
  return applyPatch(env, ctx, row, { completed: true }, body)
}

// ---------------------------------------------------------------------------
// トークンの action（ログインの JWT）
// ---------------------------------------------------------------------------

function tokenView(t: TokenRow) {
  return { id: t.id, name: t.name, prefix: t.prefix, scope: t.scope, createdAt: t.created_at, lastUsedAt: t.last_used_at }
}

async function tokenAction(env: AgentEnv, user: { id: string; signedInAt: number | null }, action: string, body: Record<string, unknown>) {
  const userId = user.id
  if (!(await env.store.rateLimit(userId, RATE_LIMITS.agentTokens))) {
    throw new AgentError(429, 'agent_rate_limited', 'Too many requests')
  }
  if (action === 'token.list') {
    return { ok: true, tokens: (await env.store.activeTokens(userId)).map(tokenView) }
  }
  if (action === 'token.create') {
    const name = cleanTokenName(body.name)
    if (!name) throw bad('name must be 1 to 100 characters')
    if (body.scope !== undefined && body.scope !== 'read' && body.scope !== 'write') throw bad('scope must be "read" or "write"')
    const scope: TokenScope = body.scope === 'write' ? 'write' : 'read'
    // ログアウトしても使える鍵なので、開いたままの端末・盗まれたセッションからは作らせない（アカウントの削除と同じ）
    if (!isRecentSignIn(user.signedInAt, Date.parse(env.now()))) {
      throw new AgentError(403, 'agent_reauth_required', 'Sign in again before creating a token')
    }
    if ((await env.store.activeTokens(userId)).length >= MAX_ACTIVE_TOKENS) {
      throw new AgentError(409, 'agent_token_limit', `At most ${MAX_ACTIVE_TOKENS} tokens; revoke one first`)
    }
    const { token, prefix, hash } = await generateToken()
    const row = await env.store.insertToken({ user_id: userId, name, token_hash: hash, prefix, scope })
    if (row === 'limit') throw new AgentError(409, 'agent_token_limit', `At most ${MAX_ACTIVE_TOKENS} tokens; revoke one first`)
    // 平文はこの応答だけ
    return { ok: true, token, info: tokenView(row) }
  }
  // token.revoke
  const id = optId(body, 'id')
  if (!id) throw bad('id is required')
  if (!(await env.store.revokeToken(userId, id, env.now()))) throw new AgentError(404, 'agent_not_found', 'No such token')
  return { ok: true }
}

// ---------------------------------------------------------------------------
// 入口
// ---------------------------------------------------------------------------

/** API トークンを確かめて持ち主と権限を返す。違う・取り消し済みなら null（どちらも同じ 401 にする） */
async function userFromToken(env: AgentEnv, bearer: string): Promise<{ userId: string; scope: TokenScope } | null> {
  const parsed = parseToken(bearer)
  if (!parsed) return null
  const hash = await sha256Hex(bearer)
  const rows = await env.store.tokensByPrefix(parsed.prefix)
  // 見つけても途中で抜けず、どの行とも同じ時間で比べる
  let hit: TokenRow | null = null
  for (const row of rows) if (sameHash(row.token_hash, hash) && !hit) hit = row
  if (!hit || hit.revoked_at) return null
  const now = env.now()
  if (!hit.last_used_at || Date.parse(now) - Date.parse(hit.last_used_at) >= LAST_USED_WRITE_MS) {
    const write = env.store.touchToken(hit.id, now).catch((e) => console.error('[agent] touch token', e instanceof Error ? e.message : e))
    if (env.background) env.background(write)
    else await write
  }
  return { userId: hit.user_id, scope: hit.scope === 'write' ? 'write' : 'read' }
}

export async function handleAgent(env: AgentEnv, authorization: string | null, body: Record<string, unknown> | null): Promise<Response> {
  try {
    const bearer = bearerOf(authorization)
    if (!bearer) return errorResponse(401, 'Missing Authorization: Bearer <token>', 'agent_unauthorized')
    if (!body) return errorResponse(400, 'Invalid JSON body', 'agent_bad_input')
    const action = typeof body.action === 'string' ? body.action : ''
    if (!TOKEN_ACTIONS.has(action) && !DATA_ACTIONS.has(action))
      return errorResponse(400, `Unknown action "${action}"`, 'agent_unknown_action')

    const isApiToken = parseToken(bearer) !== null
    if (TOKEN_ACTIONS.has(action)) {
      // トークンを作る・消すのはアプリ（ログイン）からだけ
      if (isApiToken) return errorResponse(403, 'Manage tokens from the app while signed in', 'agent_login_required')
      const user = await env.store.userFromJwt(bearer)
      if (!user) return errorResponse(401, 'Unauthorized', 'agent_unauthorized')
      const signedIn = signedInAt(decodeJwtPayload(bearer), user.lastSignInAt)
      return jsonResponse(await tokenAction(env, { id: user.id, signedInAt: signedIn }, action, body))
    }

    if (!isApiToken) return errorResponse(401, 'Use a personal access token (chg_…)', 'agent_unauthorized')
    const auth = await userFromToken(env, bearer)
    if (!auth) return errorResponse(401, 'Unauthorized', 'agent_unauthorized')
    const userId = auth.userId
    if (WRITE_ACTIONS.has(action) && auth.scope !== 'write') {
      return errorResponse(403, 'This token can only read; create a token that allows writing in the app', 'agent_read_only')
    }
    if (!(await env.store.rateLimit(userId, RATE_LIMITS.agent))) return errorResponse(429, 'Too many requests', 'agent_rate_limited')

    const [lists, sections] = await Promise.all([env.store.lists(userId), env.store.sections(userId)])
    const ctx: Ctx = { userId, lists, sections }
    if (action === 'lists') return jsonResponse(await actionLists(ctx))
    if (action === 'someday') return jsonResponse(await actionSomeday(env, ctx))
    if (action === 'tasks') return jsonResponse(await actionTasks(env, ctx, body))
    if (action === 'add') return jsonResponse(await actionAdd(env, ctx, body))
    if (action === 'update') return jsonResponse(await actionUpdate(env, ctx, body))
    return jsonResponse(await actionComplete(env, ctx, body))
  } catch (e) {
    if (e instanceof AgentError) {
      return jsonResponse({ ok: false, code: e.code, error: e.message, ...e.extra }, e.status)
    }
    // DB などの中身は返さず、ログにだけ残す（トークンは e に入らない）
    console.error('[agent]', e instanceof Error ? e.message : e)
    return errorResponse(500, 'Internal error', 'agent_internal')
  }
}
