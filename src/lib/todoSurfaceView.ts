import type { SectionGrouping, SectionGroupingScope, SortMode } from '../store/storeTypes'
import { hasTaskFilter, NO_TODO_FILTER, type TodoFilter } from './taskFilter'

const TODO_SURFACE_VIEWS = new Set(['all', 'today', 'upcoming', 'overdue'])

/** 検索ヘッダーを出す To‑Do 本体ビュー（リスト選択 = null を含む） */
export function isTodoSurfaceView(selectedView: string | null | undefined): boolean {
  return selectedView == null || TODO_SURFACE_VIEWS.has(selectedView)
}

/** To‑Do の細いサブナビ（期限別ビュー / リスト / 完了済み・アーカイブ・ゴミ箱）を出すビュー */
export function isTodoNavView(selectedView: string | null | undefined): boolean {
  return isTodoSurfaceView(selectedView) || selectedView === 'completed' || selectedView === 'archived' || selectedView === 'deleted'
}

/**
 * 並び順・絞り込みを覚える鍵。リストを開いているならそのリスト、色ラベル（「すべて」を色で絞る）なら `label:<色>`、
 * ビューなら `view:<ビュー>`
 */
export function sortKeyOf(selectedListId: string | null, selectedView: string | null, filterColor: string | null = null): string {
  if (selectedListId) return selectedListId
  if (filterColor && (selectedView ?? 'all') === 'all') return `label:${filterColor}`
  return `view:${selectedView ?? 'all'}`
}

/** 締切で集めるビュー（近日中・締切切れ）。並び順を選んだことが無ければ締切順 */
const DUE_SORTED_KEYS = new Set(['view:upcoming', 'view:overdue'])

/** そのリスト・ビューの並び順。選んだことが無ければ手動（締切で集めるビューは締切順） */
export function sortModeOf(sortByKey: Record<string, SortMode> | undefined, key: string): SortMode {
  return sortByKey?.[key] ?? (DUE_SORTED_KEYS.has(key) ? 'dueDate' : 'manual')
}

/** 開いているリスト・ビュー・色ラベルの絞り込み（じょうご）。選んだことが無ければ指定なし */
export function openTodoFilter(s: {
  todoFilterByKey: Record<string, TodoFilter>
  selectedListId: string | null
  selectedView: string | null
  filterColor: string | null
}): TodoFilter {
  return s.todoFilterByKey[sortKeyOf(s.selectedListId, s.selectedView, s.filterColor)] ?? NO_TODO_FILTER
}

/** 鍵の絞り込みを替えた表。全部外したら鍵ごと消す */
export function withTodoFilter(byKey: Record<string, TodoFilter>, key: string, patch: Partial<TodoFilter>): Record<string, TodoFilter> {
  const next = { ...NO_TODO_FILTER, ...byKey[key], ...patch }
  if (hasTaskFilter(next)) return { ...byKey, [key]: next }
  return Object.fromEntries(Object.entries(byKey).filter(([k]) => k !== key))
}

/** セクションの塊で分けるか。手動はセクションの中で並べ替えるので常に分ける。サイドバーのセクション行もこれに合わせる */
export function groupsBySection(sortMode: SortMode, sectionGrouping: SectionGrouping, scope: SectionGroupingScope): boolean {
  if (sortMode === 'manual') return true
  if (typeof scope === 'object') return sectionGrouping.byList?.[scope.listId] ?? true
  return sectionGrouping[scope]
}
