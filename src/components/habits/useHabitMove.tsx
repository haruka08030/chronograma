import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { useTaskStore } from '../../store/taskStore'
import { movedHabitOrder } from '../../lib/habitOrder'
import { habitGroup } from '../../lib/habitGroup'
import type { ActionEntry } from '../ui/ActionMenu'
import { ChevronDownIcon, ChevronUpIcon } from '../icons'

const ICON = 'h-4 w-4'

/**
 * 習慣を同じまとまりの中で上・下へ（#753。ラベルの ⋯ の「上へ・下へ」と同じ言葉と形）。端で動かせない向きは出さない。
 * メニューの項目（`entries`）と、詳細のボタン用の `up` / `down`（動かせなければ null）
 */
export function useHabitMove(habitId: string): { entries: ActionEntry[]; up: (() => void) | null; down: (() => void) | null } {
  const { t } = useTranslation()
  const habits = useTaskStore((s) => s.habits)
  const moveHabit = useTaskStore((s) => s.moveHabit)
  return useMemo(() => {
    const can = (delta: number) => movedHabitOrder(habits, habitId, delta, (a, b) => habitGroup(a) === habitGroup(b)) !== null
    const up = can(-1) ? () => moveHabit(habitId, -1) : null
    const down = can(1) ? () => moveHabit(habitId, 1) : null
    const entries: ActionEntry[] = [
      ...(up
        ? [{ kind: 'leaf' as const, id: 'moveUp', label: t('labels.moveUp'), icon: <ChevronUpIcon className={ICON} />, run: up }]
        : []),
      ...(down
        ? [{ kind: 'leaf' as const, id: 'moveDown', label: t('labels.moveDown'), icon: <ChevronDownIcon className={ICON} />, run: down }]
        : []),
    ]
    return { entries, up, down }
  }, [habits, habitId, moveHabit, t])
}
