import { useTranslation } from 'react-i18next'
import { useTaskStore } from '../../store/taskStore'
import type { Task } from '../../types/task'
import { toggleSomedayMonth } from '../../lib/somedayMonths'
import { PillToggle } from '../ui/PillToggle'
import { sectionLabelClass } from '../ui/sectionLabelClass'
import { META_TEXT } from '../ui/textClass'

const MONTHS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12] as const

/**
 * いつか（夢・やりたい）の詳細の「行きやすい月」（#733）。12 個のチップからいくつでも選ぶ（習慣の曜日と同じ `PillToggle`）。
 * 何も選ばない・12 か月ぜんぶは「いつでも」（項目ごと外す）
 */
export function SomedayMonthsField({ task }: { task: Task }) {
  const { t } = useTranslation()
  const setSomedayMonths = useTaskStore((s) => s.setSomedayMonths)
  const names = t('someday.monthNames', { returnObjects: true }) as string[]
  const months = task.somedayMonths ?? []
  return (
    <div>
      <div className="mb-2 flex items-baseline gap-2">
        <span className={sectionLabelClass('field')}>{t('someday.months')}</span>
        {months.length === 0 && <span className={META_TEXT}>{t('someday.monthsAnytime')}</span>}
      </div>
      <PillToggle
        ariaLabel={t('someday.months')}
        options={MONTHS.map((m) => ({ value: m, label: names[m - 1]! }))}
        values={months}
        onToggle={(m) => setSomedayMonths(task.id, toggleSomedayMonth(task.somedayMonths, m))}
        className="max-w-[22rem]"
      />
    </div>
  )
}
