import { isLogTask, isSleepTask, type Task } from '../types/task'
import { addDays, startOfWeek } from 'date-fns'
import { courseKey } from './courseLinks'
import { fromDateKey, toDateKey } from './dateKey'
import { isDeletedTask } from './taskLifecycle'
import { durationMinutesForTaskSlot } from './taskTimeRange'
import type { Term } from './schoolTerms'
import { parseCanvasTaskId } from './canvasIds'

/**
 * 授業ごとの勉強時間（#672・#765）。記録に付いた数えるタグ（`countTags`）が授業の科目のタグ（#760。無ければ授業名）の記録を数える。
 * 学期の間（今日まで）に始めた記録を、元で分ける:
 * - 授業: 元が授業の予定（予定のカードの ✓・▶・「記録にする」）
 * - 課題: 元が Canvas・Moodle から取り込んだ課題
 * - 自習: それ以外（自分で書いた To-Do・習慣・後から記録）
 * 題名で数えるのはやめ、題名が授業名と同じか授業名＋空白で始まる、タグの付いていない記録は「付ける候補」にだけ出す（`studyCandidates`）。
 * 睡眠・削除・子の記録は入れない
 */

export type StudyKind = 'assignment' | 'class' | 'self'

export interface CourseStudy {
  total: number
  byKind: Record<StudyKind, number>
  /** 学期の始まりの週から今週（学期の終わりまで）の、週（月曜はじまり）ごとの合計 */
  weeks: { start: string; minutes: number }[]
  /** 数えた記録（新しい順） */
  ids: string[]
}

function isStudyLog(t: Task): boolean {
  return isLogTask(t) && !isSleepTask(t) && !isDeletedTask(t) && !t.parentId && !!t.dueDate && !!t.startTime && !!t.endTime
}

/** 題名が授業名と同じか、授業名＋空白で始まる */
export function titleIsCourse(title: string, course: string): boolean {
  const k = courseKey(title)
  const c = courseKey(course)
  return !!c && (k === c || k.startsWith(`${c} `))
}

/** 記録に授業の科目のタグが付いているか */
export function hasCourseTag(log: Task, courseTag: string): boolean {
  const key = courseKey(courseTag)
  return !!key && !!log.countTags?.some((t) => courseKey(t) === key)
}

/** 授業の記録の中の分け方（元が授業の予定 → 授業、取り込んだ課題 → 課題、ほか → 自習） */
export function studyKindOf(log: Task, byId: ReadonlyMap<string, Task>): StudyKind {
  const src = log.sourceTaskId ? byId.get(log.sourceTaskId) : undefined
  if (src?.kind === 'event') return 'class'
  if (src && parseCanvasTaskId(src.id) !== null) return 'assignment'
  return 'self'
}

const weekStart = (dateKey: string) => toDateKey(startOfWeek(fromDateKey(dateKey), { weekStartsOn: 1 }))

export function courseStudyTime(tasks: readonly Task[], term: Term, courseTag: string, today: string): CourseStudy {
  const until = today < term.termEnd ? today : term.termEnd
  const byId = new Map(tasks.map((t) => [t.id, t]))
  const byKind: Record<StudyKind, number> = { assignment: 0, class: 0, self: 0 }
  const perWeek = new Map<string, number>()
  const ids: string[] = []
  for (const log of tasks) {
    if (!isStudyLog(log) || log.dueDate! < term.termStart || log.dueDate! > until || !hasCourseTag(log, courseTag)) continue
    const min = durationMinutesForTaskSlot(log) ?? 0
    if (min <= 0) continue
    byKind[studyKindOf(log, byId)] += min
    ids.push(log.id)
    const w = weekStart(log.dueDate!)
    perWeek.set(w, (perWeek.get(w) ?? 0) + min)
  }
  const weeks: CourseStudy['weeks'] = []
  if (term.termStart <= until) {
    for (let w = weekStart(term.termStart); w <= until; w = toDateKey(addDays(fromDateKey(w), 7))) {
      weeks.push({ start: w, minutes: perWeek.get(w) ?? 0 })
    }
  }
  return { total: byKind.assignment + byKind.class + byKind.self, byKind, weeks, ids: newestFirst(ids, byId) }
}

/**
 * 付ける候補（#765）: 学期の間の、題名が授業名と同じか授業名＋空白で始まる（「統計学 復習」）、授業の科目のタグが付いていない記録。
 * 部分一致はしない（「統計学演習」は入れない）。新しい順
 */
export function studyCandidates(tasks: readonly Task[], term: Term, course: { title: string; tag: string }, today: string): string[] {
  const until = today < term.termEnd ? today : term.termEnd
  const byId = new Map(tasks.map((t) => [t.id, t]))
  const ids = tasks
    .filter(
      (log) =>
        isStudyLog(log) &&
        log.dueDate! >= term.termStart &&
        log.dueDate! <= until &&
        titleIsCourse(log.title, course.title) &&
        !hasCourseTag(log, course.tag),
    )
    .map((t) => t.id)
  return newestFirst(ids, byId)
}

function newestFirst(ids: string[], byId: ReadonlyMap<string, Task>): string[] {
  const at = (id: string) => `${byId.get(id)?.dueDate ?? ''} ${byId.get(id)?.startTime ?? ''}`
  return [...ids].sort((a, b) => at(b).localeCompare(at(a)))
}
