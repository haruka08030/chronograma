/**
 * ストアの操作が使う純粋な関数（localStorage・i18n を読まない）。
 * 文言（色の名前など）や「今」は呼ぶ側から渡す
 */
import { isLogTask, isTodoTask, type Task, type TaskKind } from '../types/task'
import { newId } from '../lib/id'
import { asSleepIfNamed } from '../lib/sleep'
import { inferLogCategory } from '../lib/logCategory'
import { categoryHex, type LogLabel } from '../lib/logCategoryColors'
import { appDayKeyOf, appTimeZone, toAppWall } from '../lib/timeZone'
import { wallMinutesOf } from '../lib/wallTime'
import { carriedDaysAfter } from '../lib/carryDays'
import { movedPlansAfter, withMovedPlans } from '../lib/movedPlans'
import { INBOX_ID } from './storeConstants'
import type { TaskState } from './storeTypes'
import { withLogCategory } from '../lib/taskDefaults'
import { sameValue } from '../lib/sameValue'
import { compareByOrder } from '../lib/orderCompare'
import { planEndDate, shiftedPlanEndDate } from '../lib/planEndDate'

/** `updateTask` で書き換えられる列 */

export type TaskPatch = Parameters<TaskState['updateTask']>[1]

/** 子孫（任意の深さ）を含む。一括削除・リスト移動で親子の整合を取る */
/** `nodeId` の祖先チェーンに `possibleAncestorId` が現れるか（自身含む） */
export function isAncestorInChain(tasks: Task[], possibleAncestorId: string, nodeId: string): boolean {
  const byId = new Map(tasks.map((t) => [t.id, t]))
  let cur: string | null = nodeId
  for (let i = 0; i < 10_000 && cur; i++) {
    if (cur === possibleAncestorId) return true
    cur = byId.get(cur)?.parentId ?? null
  }
  return false
}

export function siblingIdsOrdered(tasks: Task[], parentId: string | null, excludeTaskId?: string): string[] {
  return tasks
    .filter((t) => t.parentId === parentId && (!excludeTaskId || t.id !== excludeTaskId))
    .sort(compareByOrder)
    .map((t) => t.id)
}

export function expandDescendantIds(rootIds: Iterable<string>, allTasks: Task[]): Set<string> {
  const out = new Set(rootIds)
  let added = true
  while (added) {
    added = false
    for (const t of allTasks) {
      if (t.parentId && out.has(t.parentId) && !out.has(t.id)) {
        out.add(t.id)
        added = true
      }
    }
  }
  return out
}

/**
 * 戻すときに一緒に戻す行: 選んだ行と、その下で同じ時刻に入れた（一緒に消した・アーカイブした）もの。
 * 先に別に入れた子とその下は箱に残す（親を戻すと、先に消した小タスクまで戻っていた、#611）
 */
export function takenTogetherIds(
  rootIds: Iterable<string>,
  allTasks: Task[],
  stampOf: (t: Task) => string | null | undefined,
): Set<string> {
  const byId = new Map(allTasks.map((t) => [t.id, t]))
  const out = new Set(rootIds)
  let added = true
  while (added) {
    added = false
    for (const t of allTasks) {
      if (!t.parentId || !out.has(t.parentId) || out.has(t.id)) continue
      const stamp = stampOf(t)
      if (stamp && stamp === stampOf(byId.get(t.parentId)!)) {
        out.add(t.id)
        added = true
      }
    }
  }
  return out
}

export function applyTaskPatch(task: Task, patch: TaskPatch, now: string = new Date().toISOString()): Task {
  const applied = { ...task, ...patch, updatedAt: now }
  // 日付・時刻の列はいつもアプリのタイムゾーンで書く（`taskTimeZone.ts`）
  if (patch.timeZone !== undefined) applied.timeZoneAnchor = appTimeZone()
  if (patch.completed === true) {
    if (!task.completed) {
      applied.completedAt = typeof patch.completedAt === 'string' ? patch.completedAt : now
    } else if (patch.completedAt !== undefined) {
      applied.completedAt = patch.completedAt
    }
  } else if (patch.completed === false) {
    applied.completedAt = null
  } else if (patch.completedAt !== undefined) {
    applied.completedAt = patch.completedAt
  }
  if (patch.listId !== undefined && patch.listId !== task.listId) {
    applied.sectionId = null
    // いつかの段（夢）と行きやすい月はそのいつかの中だけのもの。ほかのリストへ移したら外す
    if ('somedayTier' in applied) delete applied.somedayTier
    if ('somedayMonths' in applied) delete applied.somedayMonths
  }
  // 毎週の印は予定だけ。To-Do にしたらその回は繰り返しから外れる
  if (patch.kind !== undefined && patch.kind !== 'event' && 'series' in applied) delete applied.series
  // 記録の分類は category が正。前の書き方（tags の先頭）で来た分類も category にする
  if (isLogTask(task) && patch.tags !== undefined && patch.category === undefined) applied.category = patch.tags[0] ?? null
  // 色＝分類: 記録の分類を選び直したら、Google から写した色より分類の色を優先する
  if (isLogTask(task) && patch.color === undefined && applied.category && applied.category !== task.category) {
    applied.color = null
  }
  // 予定にしたら、To-Do だけの項目（締切・繰り返し・完了・優先度）を外す（予定は締切・完了を持たない）
  if (patch.kind === 'event' && task.kind !== 'event') {
    Object.assign(applied, { dueDate: null, dueTime: null, recurrence: null, completed: false, completedAt: null, priority: 'none' })
    // 夢の一歩のつながり（#430）は To-Do だけ
    if ('dreamId' in applied) delete applied.dreamId
  }
  // 期限（dueDate）を外したら締め切り時刻もクリア（予定の時間幅は予定日側に紐づくので残す）
  if (patch.dueDate === null) applied.dueTime = null
  // 予定日（scheduledDate）を外したら予定の時間幅もクリア
  if (patch.scheduledDate === null) {
    applied.startTime = null
    applied.endTime = null
  }
  // 予定・To-Do の終わりの日: 時刻があれば終わりが開始より前なら翌日（日をまたぐ予定、#799）。
  // 時刻の無い何日もの予定は、実行日を動かしたら同じ日数ずらす（#802）
  if (
    patch.scheduledDate !== undefined ||
    patch.startTime !== undefined ||
    patch.endTime !== undefined ||
    patch.endDate !== undefined ||
    patch.kind !== undefined
  ) {
    if (patch.scheduledDate && patch.endDate === undefined && !applied.startTime && task.scheduledDate !== patch.scheduledDate)
      applied.endDate = shiftedPlanEndDate(task, patch.scheduledDate)
    const end = planEndDate(applied)
    if (end !== undefined) applied.endDate = end
  }
  // 繰り返しは締切か実行日から数える。どちらも無くなったら外す
  if ((patch.dueDate === null || patch.scheduledDate === null) && !applied.dueDate && !applied.scheduledDate) applied.recurrence = null
  // 今日・前の日に置いて終わっていない To-Do を後ろの日へ回したら、続けて持ち越した日数を足す（完了・実行日を外すと 0）
  if (isTodoTask(applied)) {
    const carried = carriedDaysAfter(task, applied, appDayKeyOf(now))
    if (carried !== task.carriedDays) applied.carriedDays = carried
  }
  // 始まった予定を別の日・別の時刻へ動かしたら、元の予定を控えに残す（元の位置に跡を出す、`movedPlans.ts`）
  const moved =
    applied.scheduledDate !== task.scheduledDate || applied.startTime !== task.startTime || applied.endTime !== task.endTime
      ? withMovedPlans(
          applied,
          movedPlansAfter(
            task,
            { date: applied.scheduledDate, startTime: applied.startTime, endTime: applied.endTime },
            wallMinutesOf(toAppWall(now)),
          ),
        )
      : applied
  const out = withLogCategory(moved)
  // ラベルは名前・色が正。名前・色・種類が変わったら id を外し、名前・色から付け直す（`labelIds.ts` の `fillLabelIds`）
  if (out.labelId !== undefined && (out.category !== task.category || out.color !== task.color || out.kind !== task.kind)) {
    delete out.labelId
  }
  return out
}

/**
 * パッチを当てると何か変わるか（`updatedAt` は除く）。同じ値を選び直しただけなら false。
 * 取り消しの履歴・トースト・同期の書き込みを、何も変えない操作で積まないために使う
 */
export function patchChangesTask(task: Task, patch: TaskPatch): boolean {
  const applied = applyTaskPatch(task, patch, task.updatedAt) as unknown as Record<string, unknown>
  const before = task as unknown as Record<string, unknown>
  const keys = new Set([...Object.keys(before), ...Object.keys(applied)])
  for (const k of keys) {
    if (k === 'updatedAt') continue
    if (!sameValue(before[k], applied[k])) return true
  }
  return false
}

/** 兄弟の先頭に入れる位置。Edge Function `agent` と同じ関数（`supabase/functions/_shared/taskRow.ts`） */
export { orderForNewSiblingAtFront } from '../../supabase/functions/_shared/taskRow.ts'

export function makeTask(
  fields: {
    title: string
    listId: string
    sectionId?: string | null
    dueDate?: string | null
    dueTime?: string | null
    scheduledDate?: string | null
    endDate?: string | null
    startTime?: string | null
    endTime?: string | null
    /** 無ければ To-Do */
    kind?: TaskKind
    completed?: boolean
    tags?: string[]
    color?: string | null
    habitId?: string | null
    estimateMinutes?: number | null
    sourceTaskId?: string | null
  },
  order: number,
  now: string = new Date().toISOString(),
): Task {
  const task: Task = {
    id: newId(),
    title: fields.title,
    description: '',
    completed: fields.completed ?? false,
    completedAt: fields.completed === true ? now : null,
    createdAt: now,
    updatedAt: now,
    order,
    listId: fields.listId,
    sectionId: fields.sectionId ?? null,
    parentId: null,
    dueDate: fields.dueDate ?? null,
    dueTime: fields.dueTime ?? null,
    scheduledDate: fields.scheduledDate ?? null,
    endDate: fields.endDate ?? null,
    startTime: fields.startTime ?? null,
    endTime: fields.endTime ?? null,
    location: null,
    estimateMinutes: fields.estimateMinutes ?? null,
    carriedDays: 0,
    color: fields.color ?? null,
    priority: 'none',
    tags: fields.tags ?? [],
    recurrence: null,
    kind: fields.kind ?? 'todo',
    habitId: fields.habitId ?? null,
    sourceTaskId: fields.sourceTaskId ?? null,
    archivedAt: null,
    deletedAt: null,
    timeZone: null,
    reminders: null,
    category: null,
    // 列を書いたタイムゾーン。アプリのタイムゾーンを変えたら同じ瞬間のまま書き直す（`taskTimeZone.ts`）
    timeZoneAnchor: appTimeZone(),
  }
  const end = planEndDate(task)
  if (end !== undefined) task.endDate = end
  // 題名・ラベルで睡眠にするのは後から記録だけ（`addTimeLog` の `sleepByName`、#519）
  return withLogCategory(task)
}

/**
 * 選んだタスクの複製（Google カレンダーの「複製」と同じく、同じ日・同じ時間に作る）。子（ゴミ箱・アーカイブを除く）も同じ規則で写す。
 * 引き継がないもの: 完了・持ち越し日数・移した予定の控え・毎週の繰り返しの印（予定の 1 回分を写すと、ふつうの予定になる）。
 * 記録・睡眠は写さない。選んだ行の祖先も選んでいれば、その行は祖先と一緒に写る（2 つ作らない）。
 * `place` を渡すと、写した行（子は除く）をその日時に置く（⌥ を押しながらのドラッグ、`dragCopy.ts`）。
 * 返すのは新しく足す行と、選んだ行ごとの複製の id（選んだ順）
 */
export function duplicateTaskTrees(
  tasks: Task[],
  ids: string[],
  now: string = new Date().toISOString(),
  place?: (src: Task) => Partial<Task>,
): { added: Task[]; copyIds: string[] } {
  const byId = new Map(tasks.map((t) => [t.id, t]))
  const picked = new Set(ids)
  const live = (t: Task) => t.deletedAt === null && t.archivedAt === null
  const hasPickedAncestor = (t: Task) => {
    for (let p = t.parentId ? byId.get(t.parentId) : undefined; p; p = p.parentId ? byId.get(p.parentId) : undefined) {
      if (picked.has(p.id)) return true
    }
    return false
  }
  const roots = ids
    .map((id) => byId.get(id))
    .filter((t): t is Task => !!t && !isLogTask(t) && t.deletedAt === null && !hasPickedAncestor(t))
    .filter((t, i, arr) => arr.indexOf(t) === i)
  const added: Task[] = []
  const copy = (src: Task, parentId: string | null, order: number): Task => {
    const out: Task = {
      ...src,
      id: newId(),
      parentId,
      order,
      completed: false,
      completedAt: null,
      carriedDays: 0,
      createdAt: now,
      updatedAt: now,
      archivedAt: null,
      deletedAt: null,
    }
    delete out.movedPlans
    delete out.series
    added.push(out)
    for (const child of tasks.filter((t) => t.parentId === src.id && live(t) && !isLogTask(t))) copy(child, out.id, child.order)
    return out
  }
  const copyIds = roots.map((src) => {
    // 元のすぐ後ろ（次の兄弟との間）に置く
    const siblings = tasks
      .filter((t) => t.listId === src.listId && t.parentId === src.parentId && (src.parentId !== null || t.sectionId === src.sectionId))
      .sort(compareByOrder)
    const next = siblings[siblings.findIndex((t) => t.id === src.id) + 1]
    const out = copy(src, src.parentId, next ? (src.order + next.order) / 2 : src.order + 1)
    // 置く先の日時はそのまま書く（`applyTaskPatch` を通すと「動かした」とみなされ、持ち越し・移した控えが付く）
    if (place) Object.assign(out, place(src))
    return out.id
  })
  return { added, copyIds }
}

/** 記録の分類を推定するのに使う状態 */
export type CategoryInferenceState = Pick<TaskState, 'tasks' | 'timeLogTagPresets' | 'logCategoryColors'>

/**
 * 分類が空なら推定で補う（`inferLogCategory`: 元タスク → 同じタイトル → 似たタイトル → Google の色 → 分類名）。
 * `colorNames` は色の名前（表示言語の「トマト」など）。分類名が色の名前だけのときは推定に使わない
 */
export function inferCategoryTags(
  tags: string[],
  state: CategoryInferenceState,
  title: string,
  colorNames: ReadonlySet<string>,
  opts: { taskId?: string | null; colorHex?: string | null } = {},
): string[] {
  if (tags.length > 0) return tags
  const inferred = inferLogCategory(state.tasks, title, {
    sourceTaskId: opts.taskId,
    colorHex: opts.colorHex,
    categoryHexes: state.timeLogTagPresets.map((n) => [n, categoryHex(n, state.logCategoryColors)] as const),
    colorNames,
  })
  return inferred ? [inferred] : []
}

/** 予定から作る記録（完了した時間ログ） */
export function completedRecordPatch(
  s: CategoryInferenceState,
  fields: {
    title: string
    dueDate: string
    startTime: string
    endTime: string
    color?: string | null
    habitId?: string | null
    /** 決まっているラベル（習慣の色）。あれば推定しない */
    label?: LogLabel
    /** 付ける数えるタグ（習慣の数えるタグ、#764） */
    countTags?: string[]
  },
  colorNames: ReadonlySet<string>,
  now: string = new Date().toISOString(),
): Pick<TaskState, 'tasks'> {
  const { title, dueDate, startTime, endTime, habitId, label } = fields
  const color = label ? label.color : fields.color
  const maxOrder = Math.max(0, ...s.tasks.map((t) => t.order))
  const tags = label ? label.tags : inferCategoryTags([], s, title, colorNames, { colorHex: color })
  return {
    tasks: [
      ...s.tasks,
      // 題名かラベルが「睡眠」なら睡眠（#651。習慣のチェックの記録はそのまま）。数えるタグを付ける（#764）
      withCountTagList(
        makeTask(
          {
            title,
            listId: INBOX_ID,
            dueDate,
            startTime,
            endTime,
            kind: 'log',
            completed: true,
            tags,
            // 色＝ラベル。ラベルが決まればその色で描き、決まらないときは Google の色をそのまま残す（名前の無い色）
            color: tags.length > 0 ? null : (color ?? null),
            habitId: habitId ?? null,
          },
          maxOrder + 1,
          now,
        ),
        fields.countTags,
      ),
    ],
  }
}

/** 記録に数えるタグを付ける（無ければそのまま）。睡眠にする判定（`asSleepIfNamed`）も一緒に */
function withCountTagList(log: Task, countTags: string[] | undefined): Task {
  const sleepAware = asSleepIfNamed(log)
  return countTags?.length && sleepAware.kind === 'log' ? { ...sleepAware, countTags } : sleepAware
}
