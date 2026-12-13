import type { TFunction } from 'i18next'
import type { ScaledEstimate } from './estimateActual'
import { ratioText } from './estimateActual'
import { formatDuration } from './timeGrid'

/**
 * 枠に入る To-Do の行の長さ（#742）。くせを掛けたときは「1時間（見積もり 45分 × 1.4）」、掛けていなければ「45分」
 */
export function scaledEstimateText(t: TFunction, estimateMinutes: number, scaled: ScaledEstimate): string {
  const time = formatDuration(scaled.minutes)
  if (scaled.ratio == null) return time
  return t('common.withNote', {
    title: time,
    note: t('estimateBias.scaled', { estimate: formatDuration(estimateMinutes), ratio: ratioText(scaled.ratio) }),
  })
}
