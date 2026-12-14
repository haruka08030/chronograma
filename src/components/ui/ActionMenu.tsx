import type { ComponentProps } from 'react'
import { ActionMenuBody } from '../lazyOverlays'
import { OverlaySuspense } from './OverlaySuspense'

export type { ActionEntry, ActionLeaf, ActionSub } from './ActionMenuBody'

/**
 * 右クリック・… で出すメニュー（中身と操作は `ActionMenuBody`）。開いている間だけ描くので、初めて開くときに読む。
 * 読めなかったら閉じて知らせる（`OverlaySuspense`）
 */
export function ActionMenu(props: ComponentProps<typeof ActionMenuBody>) {
  return (
    <OverlaySuspense onLoadFailed={props.onClose}>
      <ActionMenuBody {...props} />
    </OverlaySuspense>
  )
}
