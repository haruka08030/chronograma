import type { ComponentProps } from 'react'
import { lazyNamed } from '../../lib/lazyComponent'
import { OverlaySuspense } from './OverlaySuspense'

export type { SelectionAction } from './SelectionBarBody'

// 選んでいる間だけ出すので、起動時には読まない（#768）
const SelectionBarBody = lazyNamed(() => import('./SelectionBarBody'), 'SelectionBarBody')

/**
 * 行を選んでいる間だけ下に浮かぶバー（中身は `SelectionBarBody`）。何も選んでいない・「選ぶ」に入っていない間は何も読まない
 */
export function SelectionBar(props: ComponentProps<typeof SelectionBarBody>) {
  if (props.selectedIds.size === 0 && !props.selecting) return null
  return (
    <OverlaySuspense onLoadFailed={props.onClear}>
      <SelectionBarBody {...props} />
    </OverlaySuspense>
  )
}
