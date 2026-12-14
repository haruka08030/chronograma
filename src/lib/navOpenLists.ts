/**
 * To-Do のナビで、セクションを出しているリスト（#788）。リストを開くと出し、開いているリストをもう一度押すと畳む。
 * 端末に覚える（同期しない）。読めない・書けない端末では毎回畳んだところから
 */
const KEY = 'chronograma_nav_open_lists'

export function loadNavOpenLists(): string[] {
  try {
    const raw = localStorage.getItem(KEY)
    const parsed: unknown = raw ? JSON.parse(raw) : []
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : []
  } catch {
    return []
  }
}

export function saveNavOpenLists(ids: readonly string[]) {
  try {
    localStorage.setItem(KEY, JSON.stringify(ids))
  } catch {
    // 保存できない端末は覚えないだけ
  }
}
