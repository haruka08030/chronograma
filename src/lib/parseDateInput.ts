import { parseQuickAddTitle } from './parseQuickAdd'
import { appToday } from './timeZone'

const pad = (n: number) => String(n).padStart(2, '0')

/** 実在する日か（2/30 などを外す） */
function validYmd(y: number, m: number, d: number): string | null {
  const dt = new Date(y, m - 1, d)
  return dt.getFullYear() === y && dt.getMonth() === m - 1 && dt.getDate() === d ? `${y}-${pad(m)}-${pad(d)}` : null
}

/**
 * 日付の欄に打った文字 → `yyyy-MM-dd`（読めなければ null）。
 * 年つきの 2027/1/5・2027-01-05・2027年1月5日はここで読み、ほかは追加欄と同じ読み方（`parseQuickAddTitle`）:
 * 12/25・12月25日・25日・今日・明日・あさって・金曜・来週金曜・3日後・tomorrow・next fri・Dec 5 など。日付のほかの語が残れば読めない
 */
export function parseDateInput(raw: string, localeJa: boolean, now: Date = appToday()): string | null {
  const s = raw.normalize('NFKC').trim()
  if (!s) return null
  const full = /^(\d{4})\s*[/.\-年]\s*(\d{1,2})\s*[/.\-月]\s*(\d{1,2})\s*日?$/.exec(s)
  if (full) return validYmd(Number(full[1]), Number(full[2]), Number(full[3]))
  const p = parseQuickAddTitle(s, localeJa, now, { lists: false })
  // 日付だけを打つと題名は打った文字のまま残る（追加欄が空の題名にしないため）。ほかの語が残れば読めない
  const rest = p.title.trim()
  if (!p.date || (rest !== '' && rest !== s) || p.startTime || p.dueTime || p.repeat || p.tags.length > 0 || p.estimateMinutes) return null
  return p.date
}

/** 打っている途中か（「12/」「来週」など）。読めないことを打ち終わる前から知らせないため */
export function isPartialDateInput(raw: string): boolean {
  const s = raw.normalize('NFKC').trim().toLowerCase()
  return /^(\d{1,4}([/.\-年月]\d{0,2}){0,2}|今週|来週|再来週|next|this|in|\+)$/.test(s)
}
