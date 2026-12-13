/**
 * いつかの「行きやすい月」（#733）。時期で実現性が決まるもの（Las Vegas F1 は 11 月、Napa は収穫期）に 1〜12 の月を持たせ、
 * 「今月」の絞り込みと「今週これどう？」の提案に使う。持たない行（＝いつでも）は項目ごと無い。
 * いつかのリストのルートの行だけ。サーバーでは `tasks.someday_months`（`054`）
 */
import type { Task } from '../types/task'

/**
 * サーバー・バックアップ・画面の値を正す: 1〜12 の整数だけ、重複なし、小さい順。
 * 空と 12 か月ぜんぶは「いつでも」なので null
 */
export function readSomedayMonths(raw: unknown): number[] | null {
  if (!Array.isArray(raw)) return null
  const set = new Set<number>()
  for (const v of raw) {
    const n = typeof v === 'string' && v.trim() !== '' ? Number(v) : v
    if (typeof n === 'number' && Number.isInteger(n) && n >= 1 && n <= 12) set.add(n)
  }
  if (set.size === 0 || set.size === 12) return null
  return [...set].sort((a, b) => a - b)
}

/** 月を持つ行だけ項目を持つ形（持たない行は項目ごと無い。同期で「変わった」と見ないため） */
export function withSomedayMonths<T extends Task>(t: T, months: readonly number[] | null | undefined): T {
  const next = readSomedayMonths(months)
  if (next) return sameMonths(t.somedayMonths, next) ? t : { ...t, somedayMonths: next }
  if (!('somedayMonths' in t)) return t
  const rest = { ...t }
  delete rest.somedayMonths
  return rest
}

function sameMonths(a: readonly number[] | undefined, b: readonly number[]): boolean {
  return !!a && a.length === b.length && a.every((m, i) => m === b[i])
}

/** 1 つの月を付け外しした後の月（詳細のチップ）。12 か月ぜんぶ・0 か月になったら null（いつでも） */
export function toggleSomedayMonth(months: readonly number[] | undefined, month: number): number[] | null {
  const cur = new Set(months ?? [])
  if (cur.has(month)) cur.delete(month)
  else cur.add(month)
  return readSomedayMonths([...cur])
}

/** その月を含むか（月を持たない行は含まない） */
export function hasSomedayMonth(task: Pick<Task, 'somedayMonths'>, month: number): boolean {
  return task.somedayMonths?.includes(month) ?? false
}

/**
 * 続く月をまとめた範囲（年をまたいでも 1 つ: 12・1・2 → [12, 2]）。始まりは前の月が選ばれていない月で、
 * 並びは 1 月に近い始まりから（[[3, 5], [11, 11]]）
 */
export function somedayMonthRuns(months: readonly number[]): [number, number][] {
  const set = new Set(months)
  if (set.size === 0) return []
  if (set.size >= 12) return [[1, 12]]
  const prev = (m: number) => (m === 1 ? 12 : m - 1)
  const next = (m: number) => (m === 12 ? 1 : m + 1)
  const runs: [number, number][] = []
  for (let m = 1; m <= 12; m++) {
    if (!set.has(m) || set.has(prev(m))) continue
    let end = m
    while (set.has(next(end))) end = next(end)
    runs.push([m, end])
  }
  return runs
}

/**
 * 「今週これどう？」の候補の並び（#733）: 今月を含むやりたいを先に、次に月を持たないやりたい。今月以外の月だけを持つ行は出さない。
 * それぞれのまとまりの中は `seed` で決まる順（開くたびに違うものから、↻ で次へ）
 */
export function wishPickOrder<T extends Pick<Task, 'id' | 'somedayMonths'>>(wishes: readonly T[], month: number, seed: number): T[] {
  const shuffle = (rows: T[]) =>
    rows
      .map((t) => ({ t, k: hash(`${seed}:${t.id}`) }))
      .sort((a, b) => a.k - b.k)
      .map((x) => x.t)
  const now = wishes.filter((t) => hasSomedayMonth(t, month))
  const anytime = wishes.filter((t) => !t.somedayMonths?.length)
  return [...shuffle(now), ...shuffle(anytime)]
}

function hash(s: string): number {
  let h = 2166136261
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return h >>> 0
}

/** 月の名前の書き方（言語ごと。`someday.monthNames` など） */
export type SomedayMonthWords = {
  /** 1 つの月（「11月」/ "Nov"） */
  names: readonly string[]
  /** 範囲の両端（「3」/ "Mar"） */
  short: readonly string[]
  /** 範囲（「3–5月」/ "Mar–May"） */
  range: (from: string, to: string) => string
  /** まとまりのつなぎ（「・」/ ", "） */
  join: string
}

/** 「11月」「3–5月」「12–2月」「3–5月・11月」。月を持たなければ空 */
export function formatSomedayMonths(months: readonly number[] | undefined, w: SomedayMonthWords): string {
  if (!months?.length) return ''
  return somedayMonthRuns(months)
    .map(([a, b]) => (a === b ? w.names[a - 1]! : w.range(w.short[a - 1]!, w.short[b - 1]!)))
    .join(w.join)
}

/** アプリの今日（`yyyy-MM-dd`）の月 */
export function monthOfDateKey(dateKey: string): number {
  return Number(dateKey.slice(5, 7))
}
