import { isLogTask, type Task } from '../types/task'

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

/** 数えるタグを足した並び（もう数えていればそのまま。数え始めは `today`）。授業の科目のタグを足すときに使う（#765） */
export function withCountedTag(list: readonly CountedTag[], tag: string, label: string, today: string): CountedTag[] {
  if (!tag.trim() || list.some((c) => countTagKey(c.tag) === countTagKey(tag))) return [...list]
  return normalizeCountedTags([...list, { tag: tag.trim(), label, since: today }])
}
