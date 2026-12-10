/** 画面の選択・絞り込み・トーストなど、表示の状態 */
import { isTodoSurfaceView, sortKeyOf, withTodoFilter } from '../../lib/todoSurfaceView'
import type { TaskState } from '../storeTypes'
import type { SliceContext } from './sliceTypes'

type UiActions = Pick<
  TaskState,
  | 'selectList'
  | 'selectView'
  | 'selectColor'
  | 'openSettingsWithScroll'
  | 'clearSettingsScrollTarget'
  | 'selectListSection'
  | 'clearSectionScrollTarget'
  | 'setCalendarMode'
  | 'setSelectedCalendarDateKey'
  | 'setPlannerDateKey'
  | 'setHabitsDateKey'
  | 'setSearchQuery'
  | 'setSortMode'
  | 'setSectionGrouping'
  | 'setPlannerCandidateView'
  | 'setTodoFilter'
  | 'setCompletedFilter'
  | 'setCalendarDockFilter'
  | 'filterByTag'
  | 'requestQuickAdd'
  | 'clearQuickAddRequest'
  | 'showMoveBanner'
  | 'clearMoveBanner'
  | 'clearUndoBanner'
  | 'setTaskDragHoverListId'
>

export function createUiSlice({ set, get, undo }: SliceContext): UiActions {
  const { pushUndo } = undo
  return {
    // 色ラベルの絞り込みはラベルを開いている間だけ。別のリスト・ビューへ移ったら外す
    selectList: (id) =>
      set({
        selectedListId: id,
        selectedView: null,
        quickAddSectionId: null,
        settingsScrollTarget: null,
        filterColor: null,
      }),
    selectView: (view) =>
      set({
        selectedView: view,
        selectedListId: null,
        quickAddSectionId: null,
        settingsScrollTarget: null,
        filterColor: null,
      }),
    selectColor: (hex) =>
      set({
        selectedView: 'all',
        selectedListId: null,
        quickAddSectionId: null,
        settingsScrollTarget: null,
        filterColor: hex.toUpperCase(),
      }),
    openSettingsWithScroll: (target) =>
      set({
        selectedView: 'settings',
        selectedListId: null,
        quickAddSectionId: null,
        settingsScrollTarget: target,
      }),
    clearSettingsScrollTarget: () => set({ settingsScrollTarget: null }),
    selectListSection: (listId, sectionId) =>
      set({
        selectedListId: listId,
        selectedView: null,
        quickAddSectionId: sectionId,
        sectionScrollTarget: sectionId,
        settingsScrollTarget: null,
        filterColor: null,
      }),
    clearSectionScrollTarget: () => set({ sectionScrollTarget: null }),
    setCalendarMode: (mode) => {
      pushUndo()
      set({ calendarMode: mode })
    },
    // 見ている日は画面の状態（取り消しの対象にしない）。カレンダー・今日の計画・習慣でそれぞれ持つ
    setSelectedCalendarDateKey: (key) => set({ selectedCalendarDateKey: key }),
    setPlannerDateKey: (key) => set({ plannerDateKey: key }),
    setHabitsDateKey: (key) => set({ habitsDateKey: key }),
    setSearchQuery: (q) => set({ searchQuery: q }),
    setSortMode: (mode) => {
      pushUndo()
      set((s) => ({ sortByKey: { ...s.sortByKey, [sortKeyOf(s.selectedListId, s.selectedView, s.filterColor)]: mode } }))
    },
    setSectionGrouping: (scope, on) =>
      set((s) => ({
        sectionGrouping:
          typeof scope === 'object'
            ? { ...s.sectionGrouping, byList: { ...s.sectionGrouping.byList, [scope.listId]: on } }
            : { ...s.sectionGrouping, [scope]: on },
      })),
    setPlannerCandidateView: (patch) => set((s) => ({ plannerCandidateView: { ...s.plannerCandidateView, ...patch } })),
    setTodoFilter: (patch) =>
      set((s) => ({
        todoFilterByKey: withTodoFilter(s.todoFilterByKey, sortKeyOf(s.selectedListId, s.selectedView, s.filterColor), patch),
      })),
    setCalendarDockFilter: (patch) => set((s) => ({ calendarDockFilter: { ...s.calendarDockFilter, ...patch } })),
    setCompletedFilter: (patch) => set((s) => ({ completedFilter: { ...s.completedFilter, ...patch } })),
    filterByTag: (tag) => {
      // カレンダーなど一覧でない画面から押したら「すべて」を絞って開く
      if (!isTodoSurfaceView(get().selectedView)) get().selectView('all')
      get().setTodoFilter({ tag })
      // タグで絞るのは一覧なので、検索結果から押したら検索を抜ける
      set({ searchQuery: '' })
    },
    requestQuickAdd: (prefill) => {
      const s = get()
      const quickAddPrefill = prefill ?? null
      // To-Do の一覧（すべて・今日など・いつか・買い物）ならその場で追加する（色ラベルを開いていれば、追加したタスクにその色が付く）。
      // ほかの画面からは「すべて」へ
      if (!isTodoSurfaceView(s.selectedView)) {
        set({
          selectedListId: null,
          selectedView: 'all',
          filterColor: null,
          quickAddSectionId: null,
          quickAddRequested: true,
          quickAddPrefill,
        })
      } else {
        set({ quickAddRequested: true, quickAddPrefill })
      }
    },
    clearQuickAddRequest: () => set({ quickAddRequested: false, quickAddPrefill: null }),

    showMoveBanner: (text) => set({ moveBannerText: text }),
    clearMoveBanner: () => set({ moveBannerText: null }),

    clearUndoBanner: () => set({ undoBanner: null }),

    setTaskDragHoverListId: (id) => set({ taskDragHoverListId: id }),
  }
}
