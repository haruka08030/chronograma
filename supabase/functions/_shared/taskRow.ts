/**
 * To-Do の行の形と、行を変えるときの決まり。アプリ（`src/`）と Edge Function `agent` で共有する（#732）。
 * サーバーから書いた行も、アプリが書いて同期した行と同じ形にするため:
 *  - 新しい行は `newTodoRow`。アプリの `makeTask` → `taskToRow`（`src/lib/supabaseData.ts`）と同じ列・同じ値
 *    （違うのは時刻と、列を書いたタイムゾーン `time_zone_anchor`。サーバーはアプリのタイムゾーンを知らないので null にし、
 *    端末が読んだときに自分のタイムゾーンを付ける。同じ瞬間に直すのは anchor のある行だけ）。`src/lib/agentTaskRow.test.ts` が縛る
 *  - 変えるときは `todoPatchColumns`。アプリの `applyTaskPatch` と同じ決まり（締切を外すと締切の時刻・繰り返しも外す、
 *    実行日を外すと時間帯も外す、続けて持ち越した日数）
 *  - 並びの位置は `orderForNewSiblingAtFront`（アプリの `addTask` と同じく先頭）
 * 純粋な関数だけ（Deno と Vite の両方で読む）
 */

/** 新しい行の版（`sync_write_guard` の「行が無いはず」）。送るとサーバーの時刻が `updated_at` に入る */
export const BASE_ABSENT = '-infinity'

export const INBOX_LIST_ID = '__inbox__'

/** `tasks` の行（サーバーの列）。アプリの `TaskRow` のうち To-Do で使う列 */
export type TodoRow = {
  id: string
  user_id: string
  list_id: string
  parent_id: string | null
  section_id: string | null
  title: string
  description: string
  completed: boolean
  completed_at: string | null
  created_at: string
  updated_at: string
  sort_order: number
  due_date: string | null
  due_time: string | null
  scheduled_date: string | null
  end_date: string | null
  start_time: string | null
  end_time: string | null
  location: string | null
  estimate_minutes: number | null
  carried_days: number
  color: string | null
  priority: string
  tags: string[]
  category: string | null
  label_id: string | null
  label_id_sent: boolean
  recurrence: unknown
  is_time_log: boolean
  habit_id: string | null
  source_task_id: string | null
  event_series: unknown
  moved_plans: unknown
  someday_tier: 'dream' | null
  /** いつかの行きやすい月（`054`）。`agent` からは変えないので、作る行は null（いつでも） */
  someday_months: number[] | null
  dream_id: string | null
  /** 記録の時間を数えるタグ（`058`、#763）。To-Do の行は null */
  count_tags: string[] | null
  is_sleep: boolean
  is_event: boolean
  time_zone: string | null
  time_zone_anchor: string | null
  reminders: unknown
  archived_at: string | null
  deleted_at: string | null
  is_vague: boolean
}

/** 並びの位置を決めるのに見る行の項目（アプリの `Task` もサーバーの行を読んだものも満たす） */
export type SiblingFields = { listId: string; parentId: string | null; sectionId: string | null; order: number }

/**
 * 兄弟の先頭に入れる位置（いちばん小さい order - 1、兄弟が無ければ 0）。
 * 兄弟は同じリスト・同じ親（ルートなら同じセクション）。ゴミ箱・アーカイブの行も数える（アプリと同じ）
 */
export function orderForNewSiblingAtFront(
  tasks: readonly SiblingFields[],
  listId: string,
  parentId: string | null,
  sectionId: string | null = null,
): number {
  const siblings = tasks.filter((t) => {
    if (t.listId !== listId || t.parentId !== parentId) return false
    if (parentId !== null) return true
    return t.sectionId === (sectionId ?? null)
  })
  if (siblings.length === 0) return 0
  return Math.min(...siblings.map((t) => t.order)) - 1
}

export type NewTodoInput = {
  userId: string
  id: string
  title: string
  listId: string
  sectionId: string | null
  parentId: string | null
  order: number
  description: string
  dueDate: string | null
  scheduledDate: string | null
  /** いつかのリストのルートの行だけ（夢）。持たないものはやりたい */
  somedayTier: 'dream' | null
  now: string
}

/** 新しい To-Do の行。列と値はアプリの `taskToRow(makeTask(…))` と同じ */
export function newTodoRow(input: NewTodoInput): TodoRow {
  return {
    id: input.id,
    user_id: input.userId,
    list_id: input.listId,
    parent_id: input.parentId,
    section_id: input.parentId === null ? input.sectionId : null,
    title: input.title,
    description: input.description,
    completed: false,
    completed_at: null,
    created_at: input.now,
    updated_at: input.now,
    sort_order: input.order,
    due_date: input.dueDate,
    due_time: null,
    scheduled_date: input.scheduledDate,
    end_date: null,
    start_time: null,
    end_time: null,
    location: null,
    estimate_minutes: null,
    carried_days: 0,
    color: null,
    priority: 'none',
    tags: [],
    category: null,
    label_id: null,
    label_id_sent: true,
    recurrence: null,
    is_time_log: false,
    habit_id: null,
    source_task_id: null,
    event_series: null,
    moved_plans: null,
    someday_tier: input.parentId === null ? input.somedayTier : null,
    someday_months: null,
    dream_id: null,
    count_tags: null,
    is_sleep: false,
    is_event: false,
    time_zone: null,
    time_zone_anchor: null,
    reminders: null,
    archived_at: null,
    deleted_at: null,
    is_vague: false,
  }
}

/** 日付（`yyyy-MM-dd`）の間の日数（b - a） */
function daysBetween(a: string, b: string): number {
  const ms = (k: string) => Date.UTC(Number(k.slice(0, 4)), Number(k.slice(5, 7)) - 1, Number(k.slice(8, 10)))
  return Math.round((ms(b) - ms(a)) / 86_400_000)
}

function nextDayKey(k: string): string {
  const d = new Date(Date.UTC(Number(k.slice(0, 4)), Number(k.slice(5, 7)) - 1, Number(k.slice(8, 10)) + 1))
  return d.toISOString().slice(0, 10)
}

export type CarryFields = { completed: boolean; scheduledDate: string | null; carriedDays: number }

/**
 * 実行日を付け替えたあとの「続けて持ち越した日数」。
 * 今日かそれより前に置いていた終わっていない To-Do を後ろの日へ回したら、やらずに過ぎた日の分だけ足す
 * （今日 → 明日で +1、3 日前 → 今日で +3、3 日前 → 来週で +4）。
 * 完了した・実行日を外したら 0。先の日どうしの付け替え・前へ戻すのは数えない
 */
export function carriedDaysAfter(prev: CarryFields, next: CarryFields, todayKey: string): number {
  if (next.completed || next.scheduledDate === null) return 0
  const from = prev.scheduledDate
  const to = next.scheduledDate
  const base = prev.carriedDays ?? 0
  if (prev.completed || from === null || from > todayKey || to <= from) return base
  const until = to > todayKey ? nextDayKey(todayKey) : to
  return base + daysBetween(from, until)
}

/** 移した予定の控え（`tasks.moved_plans`、`032`）。アプリの `MovedPlan` と同じ */
export type MovedPlanEntry = { date: string; startTime: string | null; endTime: string | null; to: string }

/** 1 つの To-Do に残す控えの数（古いものから捨てる） */
export const MAX_MOVED_PLANS = 30

/** 控えを決めるのに見る行の項目 */
export type PlanFields = {
  scheduledDate: string | null
  startTime: string | null
  endTime: string | null
  movedPlans?: readonly MovedPlanEntry[]
  /** 跡を残す種類か（予定と、完了していない To-Do。子は除く） */
  tracksPlan: boolean
}

/**
 * 予定日・時刻を `next` に変えたあとの控え（アプリの `movedPlansAfter`、`src/lib/movedPlans.ts`）。
 * 始まった予定（時刻の無いものはその日が来た）を別の日・同じ日の別の時刻へ動かしたら元の予定を足す
 * （同じ日から何度動かしても、元の時刻は最初のまま・行き先だけ新しく）。元の日・時刻へ戻したら、その控えは消す。
 * 始まったかは `started(日, 開始の時刻)` で呼ぶ側が決める（アプリは今の壁時計、サーバーは利用者のタイムゾーンの今）
 */
export function movedPlansAfter(
  task: PlanFields,
  next: { date: string | null; startTime: string | null; endTime: string | null },
  started: (date: string, startTime: string | null) => boolean,
): MovedPlanEntry[] | undefined {
  const from = task.scheduledDate
  const plans = task.movedPlans ?? []
  const same = task.movedPlans ? [...task.movedPlans] : undefined
  if (!next.date) return same
  const sameDay = from === next.date
  const timed = !!(next.startTime && next.endTime)
  if (sameDay && (task.startTime === next.startTime || !timed || !task.startTime)) return same
  // 元の日（時刻の無い控えは日だけ）・元の時刻へ戻ったら、その控えは予定どおりに戻った
  const kept = plans.filter(
    (p) => !(p.date === next.date && (!p.startTime || (p.startTime === next.startTime && p.endTime === next.endTime))),
  )
  if (sameDay && kept.length !== plans.length) return kept
  const prior = from ? kept.find((p) => p.date === from) : undefined
  if (!from || !task.tracksPlan || (!prior && !started(from, task.startTime))) {
    return kept.length === plans.length ? same : kept
  }
  const entry: MovedPlanEntry = prior
    ? { ...prior, to: next.date }
    : { date: from, startTime: task.startTime, endTime: task.endTime, to: next.date }
  return [...kept.filter((p) => p.date !== from), entry].slice(-MAX_MOVED_PLANS)
}

/** サーバーの `moved_plans` を読む（形の合わないものは捨てる） */
function readPlans(raw: unknown): MovedPlanEntry[] {
  if (!Array.isArray(raw)) return []
  return raw.filter((p): p is MovedPlanEntry => !!p && typeof p === 'object' && typeof p.date === 'string' && typeof p.to === 'string')
}

/** `agent` が変えられる項目 */
export type TodoPatch = {
  title?: string
  description?: string
  sectionId?: string | null
  somedayTier?: 'dream' | null
  dueDate?: string | null
  scheduledDate?: string | null
  completed?: true
}

/**
 * 行に当てる列の変更（変わる列だけ）。アプリの `applyTaskPatch` と同じ決まり:
 * 締切を外すと締切の時刻・繰り返しも外す、実行日を外すと時間帯も外す、完了は完了の時刻、続けて持ち越した日数は付け直す。
 * 時間帯のある行の実行日は変えない（呼ぶ側で断る。動かした予定の控え `moved_plans` はアプリの時計で決めるため）
 */
export function todoPatchColumns(
  row: TodoRow,
  patch: TodoPatch,
  now: string,
  /** 利用者のタイムゾーンの今（`yyyy-MM-dd HH:mm`）。今日の日付は先頭の 10 文字 */
  nowWall: string,
): Partial<TodoRow> {
  const todayKey = nowWall.slice(0, 10)
  const out: Partial<TodoRow> = {}
  const set = <K extends keyof TodoRow>(k: K, v: TodoRow[K]) => {
    if (row[k] !== v) out[k] = v
  }
  if (patch.title !== undefined) set('title', patch.title)
  if (patch.description !== undefined) set('description', patch.description)
  if (patch.sectionId !== undefined && row.parent_id === null) set('section_id', patch.sectionId)
  if (patch.somedayTier !== undefined && row.parent_id === null) set('someday_tier', patch.somedayTier)
  if (patch.dueDate !== undefined) {
    set('due_date', patch.dueDate)
    if (patch.dueDate === null) {
      set('due_time', null)
    }
  }
  if (patch.scheduledDate !== undefined) {
    set('scheduled_date', patch.scheduledDate)
    if (patch.scheduledDate === null) {
      set('start_time', null)
      set('end_time', null)
    }
  }
  // 繰り返しは締切か実行日から数える。どちらも無くなったら外す
  const after = { ...row, ...out }
  if ((patch.dueDate === null || patch.scheduledDate === null) && !after.due_date && !after.scheduled_date && row.recurrence !== null) {
    out.recurrence = null
  }
  if (patch.completed === true && !row.completed) {
    set('completed', true)
    set('completed_at', now)
  }
  const completed = out.completed ?? row.completed
  const scheduledDate = out.scheduled_date !== undefined ? out.scheduled_date : row.scheduled_date
  const startTime = out.start_time !== undefined ? out.start_time : row.start_time
  const endTime = out.end_time !== undefined ? out.end_time : row.end_time
  // 始まった実行日（その日が来た）から別の日へ回したら、元の日を控えに残す（ふりかえりの「計画どおり実行」の分母）
  if (scheduledDate !== row.scheduled_date || startTime !== row.start_time || endTime !== row.end_time) {
    const before = readPlans(row.moved_plans)
    const plans = movedPlansAfter(
      {
        scheduledDate: row.scheduled_date,
        startTime: row.start_time,
        endTime: row.end_time,
        ...(before.length > 0 ? { movedPlans: before } : {}),
        tracksPlan: row.parent_id === null && (row.is_event || (!row.is_time_log && !row.is_sleep && !completed)),
      },
      { date: scheduledDate, startTime, endTime },
      (date, start) => `${date} ${start ?? '00:00'}` <= nowWall,
    )
    const value = plans && plans.length > 0 ? plans : null
    if (JSON.stringify(value) !== JSON.stringify(row.moved_plans ?? null)) out.moved_plans = value
  }
  set(
    'carried_days',
    carriedDaysAfter(
      { completed: row.completed, scheduledDate: row.scheduled_date, carriedDays: row.carried_days },
      { completed, scheduledDate, carriedDays: row.carried_days },
      todayKey,
    ),
  )
  return out
}
