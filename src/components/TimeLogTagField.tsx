import { useFrequentLabelChips } from '../hooks/useFrequentLabelChips'
import { useLogLabelChoice } from '../hooks/useLogLabelChoice'
import { NEUTRAL_HEX } from '../lib/googleColors'
import type { LogLabel } from '../lib/logCategoryColors'
import { ColorLabelSelect } from './labels/ColorLabelSelect'

/**
 * 記録のラベル（色＝ラベル）。予定・記録の詳細と同じ色のドロップダウンで選ぶ（候補は設定のラベルだけ）。
 * 名前の付いた色を選ぶとその分類に、名前の無い色は色だけ付く。「ラベルなし」で外す。
 * 選ばずに記録しても、同じタイトルの前回の分類がストア側で補われる（`inferLogCategory`）。
 */
export function TimeLogTagField({
  value,
  color = null,
  onChange,
  compact,
  withChips = false,
}: {
  /** 分類（ラベル名）。無ければ '' */
  value: string
  /** 名前の無い色（分類が無いときだけ使う） */
  color?: string | null
  onChange: (v: LogLabel) => void
  compact?: boolean
  /** 記録のラベル: よく使うラベルのチップを前に並べる（#750） */
  withChips?: boolean
}) {
  const label = useLogLabelChoice(value, color, onChange)
  // よく使うラベルは 1 回押しで（#750）。残りは「ほかのラベル ▾」の一覧から
  const chips = useFrequentLabelChips()
  return (
    <ColorLabelSelect
      current={label.current}
      currentText={label.text}
      onChoose={label.choose}
      defaultLabel={label.defaultLabel}
      defaultHex={NEUTRAL_HEX}
      compact={compact}
      chips={withChips ? chips : undefined}
    />
  )
}
