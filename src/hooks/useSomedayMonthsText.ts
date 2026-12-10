import { useCallback } from 'react'
import { useTranslation } from 'react-i18next'
import { formatSomedayMonths } from '../lib/somedayMonths'

/** いつかの行・夢のタイルに出す行きやすい月の書き方（「11月」「3–5月」、#733） */
export function useSomedayMonthsText(): (months: readonly number[] | undefined) => string {
  const { t } = useTranslation()
  return useCallback(
    (months) =>
      formatSomedayMonths(months, {
        names: t('someday.monthNames', { returnObjects: true }) as string[],
        short: t('someday.monthShort', { returnObjects: true }) as string[],
        range: (from, to) => t('someday.monthRange', { from, to }),
        join: t('someday.monthJoin'),
      }),
    [t],
  )
}
