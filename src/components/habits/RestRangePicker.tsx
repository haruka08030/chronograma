import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { fromDateKey } from '../../lib/dateKey'
import { useDateFormat } from '../../hooks/useDateFormat'
import { MenuLabel } from '../ui/Menu'
import { DatePickerBody } from '../DatePickerBody'

/** 休み始める日 → 終わりの日（同じ日を押せばその日だけ）を続けて選ぶ */
export function RestRangePicker({ min, onPick }: { min: string; onPick: (from: string, to: string) => void }) {
  const { t } = useTranslation()
  const df = useDateFormat()
  const [from, setFrom] = useState<string | null>(null)
  return (
    <>
      <MenuLabel>{from ? t('habits.restFromEnd', { date: df.monthDayWeekday(from) }) : t('habits.restFromStart')}</MenuLabel>
      <DatePickerBody
        key={from ?? 'start'}
        footer={false}
        kind="date"
        value={from}
        min={from ?? min}
        month={fromDateKey(from ?? min)}
        onPick={(key) => {
          if (!key) return
          if (from) onPick(from, key)
          else setFrom(key)
        }}
      />
    </>
  )
}
