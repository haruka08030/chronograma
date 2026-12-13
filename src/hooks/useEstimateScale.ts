import { useMemo } from 'react'
import { useTaskStore } from '../store/taskStore'
import { estimateScale, type EstimateScale } from '../lib/estimateActual'
import { unplannedListIds } from '../lib/listKind'
import { useAppTodayKey } from './useAppClock'

/** 見積もりのくせを掛けた長さ（#742、`estimateScale`）。空き・入りきらない・枠に入る To-Do で同じものを使う */
export function useEstimateScale(): EstimateScale {
  const tasks = useTaskStore((s) => s.tasks)
  const lists = useTaskStore((s) => s.lists)
  const todayKey = useAppTodayKey()
  return useMemo(() => estimateScale(tasks, unplannedListIds(lists), todayKey), [tasks, lists, todayKey])
}
