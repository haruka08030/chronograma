import type { CSSProperties, ReactNode } from 'react'
import { useSortable } from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { useRowGrip } from '../../hooks/useRowGrip'
import { habitDragId } from '../../lib/habitDnD'

/**
 * 習慣の画面の行をつまみ ⠿ でつかんで並べ替える（#753。To-Do の行と同じつまみ `useRowGrip`）。
 * 行の長押しは習慣のメニューのままにするので、運ぶのはつまみからだけ
 */
export function useHabitSortable(habitId: string): {
  setNodeRef: (el: HTMLElement | null) => void
  style: CSSProperties
  grip: ReactNode
  dragging: boolean
} {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: habitDragId(habitId) })
  const { dragHandle } = useRowGrip(attributes, listeners)
  return {
    setNodeRef,
    style: { transform: CSS.Transform.toString(transform), transition, position: 'relative', zIndex: isDragging ? 10 : undefined },
    grip: dragHandle,
    dragging: isDragging,
  }
}
