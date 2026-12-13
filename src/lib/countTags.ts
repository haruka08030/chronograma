import { isLogTask, isSleepTask, type Task } from '../types/task'
import { isActiveTask } from './taskLifecycle'
import { minutesOfLogOnCalendarDay } from './taskTimeRange'
import { reviewPeriodDays } from './reviewPeriod'
import { fromDateKey, toDateKey } from './dateKey'
import { addDays } from 'date-fns'

/**
 * 時間を数えるタグ（#763）。中国語・統計学のように細かく数えたいものだけに付ける印。属するラベル（中国語 → 勉強）と、
 * 数え始めた日（それより前の記録は数えない。推しはかって足さない）を持つ。利用者ごとに 1 つの並びで、追加機能の設定の行で同期する
 */
export type CountedTag = {
  tag: string
  /** 属するラベル（`recordLabelKey`）。そのラベルの「分けていない」時間の見出しに使う */
  label: string
  /** 数え始めた日（`yyyy-MM-dd`） */
  since: string
}

export const COUNTED_TAG_MAX = 50
const DATE_KEY = /^\d{4}-\d{2}-\d{2}$/

/** 比べる形（全角半角・大文字小文字・空白の違いを無くす） */
export const countTagKey = (tag: string) => tag.normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase()

export function normalizeCountedTags(raw: unknown): CountedTag[] {
  if (!Array.isArray(raw)) return []
  const out: CountedTag[] = []
  const seen = new Set<string>()
  for (const x of raw) {
    if (!x || typeof x !== 'object') continue
    const { tag, label, since } = x as Record<string, unknown>
    if (typeof tag !== 'string' || !tag.trim() || typeof since !== 'string' || !DATE_KEY.test(since)) continue
    const key = countTagKey(tag)
    if (seen.has(key)) continue
    seen.add(key)
    out.push({ tag: tag.trim(), label: typeof label === 'string' ? label : '', since })
    if (out.length >= COUNTED_TAG_MAX) break
  }
  return out
}

/** 記録に付ける数えるタグの並び（前後の空白を落とし、同じものは 1 つ） */
export function normalizeCountTagList(tags: readonly string[]): string[] {
  const out: string[] = []
  for (const t of tags) {
    const v = t.trim()
    if (v && !out.some((o) => countTagKey(o) === countTagKey(v))) out.push(v)
  }
  return out
}

/** `tags` のうち数えるタグ（数えるタグの書き方にそろえる。重ねない） */
export function countedOf(tags: readonly string[] | undefined, counted: readonly CountedTag[]): string[] {
  if (!tags?.length || counted.length === 0) return []
  const byKey = new Map(counted.map((c) => [countTagKey(c.tag), c.tag]))
  const out: string[] = []
  for (const t of tags) {
    const hit = byKey.get(countTagKey(t))
    if (hit && !out.includes(hit)) out.push(hit)
  }
  return out
}

/**
 * 新しい記録に付ける数えるタグ（入力は増やさない）: To-Do から始めた記録はその To-Do の、習慣から始めた記録はその習慣の、
 * 数えるタグ。もう付いていれば（自分で選んだ）そのまま
 */
export function withCountTags<T extends Task>(
  log: T,
  state: { tasks: readonly Task[]; habits: readonly { id: string; tags?: string[] }[]; counted: readonly CountedTag[] },
): T {
  if (!isLogTask(log) || log.countTags?.length || state.counted.length === 0) return log
  const source = log.sourceTaskId ? state.tasks.find((t) => t.id === log.sourceTaskId)?.tags : undefined
  const habit = log.habitId ? state.habits.find((h) => h.id === log.habitId)?.tags : undefined
  const tags = countedOf([...(source ?? []), ...(habit ?? [])], state.counted)
  return tags.length > 0 ? { ...log, countTags: tags } : log
}

const isCountable = (log: Task) =>
  isLogTask(log) && !isSleepTask(log) && isActiveTask(log) && !log.parentId && !!log.startTime && !!log.endTime && !!log.dueDate

/** 記録が載っている日（日をまたぐ記録は翌日にも） */
function daysOf(log: Task): string[] {
  const next = toDateKey(addDays(fromDateKey(log.dueDate!), 1))
  return [log.dueDate!, next].filter((k) => minutesOfLogOnCalendarDay(log, k) > 0)
}

export type CountedTotal = CountedTag & { week: number; month: number; all: number }

/**
 * 数えるタグごとの今週・今月・これまで（数え始めた日から今日まで）。1 つの記録が複数のタグに入るので、タグどうしは足さない
 */
export function countedTotals(tasks: readonly Task[], counted: readonly CountedTag[], todayKey: string): CountedTotal[] {
  const today = fromDateKey(todayKey)
  const week = new Set(reviewPeriodDays('week', today).map(toDateKey))
  const month = new Set(reviewPeriodDays('month', today).map(toDateKey))
  const rows = new Map(counted.map((c) => [countTagKey(c.tag), { ...c, week: 0, month: 0, all: 0 }]))
  for (const log of tasks) {
    if (!isCountable(log) || !log.countTags?.length) continue
    for (const tag of log.countTags) {
      const row = rows.get(countTagKey(tag))
      if (!row) continue
      for (const day of daysOf(log)) {
        if (day < row.since || day > todayKey) continue
        const min = minutesOfLogOnCalendarDay(log, day)
        row.all += min
        if (week.has(day)) row.week += min
        if (month.has(day)) row.month += min
      }
    }
  }
  return [...rows.values()]
}

/**
 * そのラベルの「分けていない」記録（#763）: そのラベルに数えるタグがあるとき、いちばん早い数え始めた日から今日までの、
 * そのラベルの記録のうち、そのラベルの数えるタグが 1 つも付いていないもの。新しい順の id と時間（分）
 */
export function unsplitLogs(
  tasks: readonly Task[],
  counted: readonly CountedTag[],
  label: string,
  labelOf: (log: Task) => string,
  todayKey: string,
): { ids: string[]; minutes: number } {
  const mine = counted.filter((c) => c.label === label)
  if (mine.length === 0) return { ids: [], minutes: 0 }
  const since = mine.map((c) => c.since).sort()[0]!
  const keys = new Set(mine.map((c) => countTagKey(c.tag)))
  const hits: Task[] = []
  let minutes = 0
  for (const log of tasks) {
    if (!isCountable(log) || labelOf(log) !== label) continue
    if (log.countTags?.some((t) => keys.has(countTagKey(t)))) continue
    const m = daysOf(log)
      .filter((d) => d >= since && d <= todayKey)
      .reduce((a, d) => a + minutesOfLogOnCalendarDay(log, d), 0)
    if (m === 0) continue
    minutes += m
    hits.push(log)
  }
  hits.sort((a, b) => `${b.dueDate} ${b.startTime}`.localeCompare(`${a.dueDate} ${a.startTime}`))
  return { ids: hits.map((x) => x.id), minutes }
}

/** 数えるタグを足した並び（もう数えていればそのまま。数え始めは `today`）。授業の科目のタグを足すときに使う（#765） */
export function withCountedTag(list: readonly CountedTag[], tag: string, label: string, today: string): CountedTag[] {
  if (!tag.trim() || list.some((c) => countTagKey(c.tag) === countTagKey(tag))) return [...list]
  return normalizeCountedTags([...list, { tag: tag.trim(), label, since: today }])
}
