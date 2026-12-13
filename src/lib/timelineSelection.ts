import { create } from 'zustand'

/**
 * タイムラインで選んでいるタイル（ブロックの id。予定・To-Do は task id、Google の予定は `event-<id>`、#786）。
 * タッチは長押しで選び始め、選んでいる間はタップで付け外し。PC は Shift / ⌘（Ctrl）＋クリックでも。
 * 選んだうちの 1 つを動かすと全部が同じだけ動く（`applyGroupMove`）。画面の状態なので保存しない
 */
type TimelineSelection = {
  ids: readonly string[]
  toggle: (id: string) => void
  clear: () => void
}

export const useTimelineSelection = create<TimelineSelection>((set) => ({
  ids: [],
  toggle: (id) => set((s) => ({ ids: s.ids.includes(id) ? s.ids.filter((x) => x !== id) : [...s.ids, id] })),
  clear: () => set((s) => (s.ids.length === 0 ? s : { ids: [] })),
}))

export const timelineSelectionIds = () => useTimelineSelection.getState().ids
