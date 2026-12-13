import { useMemo } from 'react'
import { useTaskStore } from '../store/taskStore'
import { frequentLogLabels } from '../lib/timeLogTags'
import { categoryHex } from '../lib/logCategoryColors'
import { isSleepName } from '../lib/sleep'

/** 記録のラベルを選ぶ所に並べるチップの数（#750） */
export const LABEL_CHIPS = 4

/**
 * 記録のラベルを 1 回押しで選ぶチップ（よく使う順、`frequentLogLabels`）。止めたあとの「ラベルは？」・後から記録・
 * 作成カードの記録・完了＋記録・記録のカード・ラベルを直す一覧で同じものを使う
 */
export function useFrequentLabelChips(limit = LABEL_CHIPS): { name: string; hex: string }[] {
  const tasks = useTaskStore((s) => s.tasks)
  const presets = useTaskStore((s) => s.timeLogTagPresets)
  const colors = useTaskStore((s) => s.logCategoryColors)
  return useMemo(
    () =>
      frequentLogLabels(presets, tasks, Number.MAX_SAFE_INTEGER)
        // 睡眠のラベルは記録を睡眠に変えるので、ふつうの記録のチップには出さない（睡眠は睡眠の欄で入れる）
        .filter((name) => !isSleepName(name))
        .slice(0, limit)
        .map((name) => ({ name, hex: categoryHex(name, colors) })),
    [presets, tasks, colors, limit],
  )
}
