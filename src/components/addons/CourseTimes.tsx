import { useTranslation } from 'react-i18next'
import { useTaskStore } from '../../store/taskStore'
import { toMinutes } from '../../lib/clockTime'
import { newId } from '../../lib/id'
import { TimeRangeFields } from '../TimeRangeFields'
import { buttonClass } from '../ui/buttonClass'
import { fieldClass } from '../ui/fieldClass'
import { iconButtonClass } from '../ui/iconButtonClass'
import { ERROR_TEXT } from '../ui/textClass'
import { CloseIcon, PlusIcon } from '../icons'

/** 書きかけの授業の時間の行（#518）。曜日は 1（月）〜7（日） */
export type CourseTimeDraft = { key: string; weekday: number; startTime: string; endTime: string }

/** 始まり・終わりのどちらかを入れた行（何も入れていない行は無視する） */
export const filledDrafts = (drafts: readonly CourseTimeDraft[]) => drafts.filter((d) => d.startTime || d.endTime)

const draftOk = (d: CourseTimeDraft) => {
  const s = toMinutes(d.startTime)
  const e = toMinutes(d.endTime)
  return s !== null && e !== null && e > s
}

/** 入れた行がどれも始まり・終わりの両方そろって、終わりが始まりより後 */
export const draftsOk = (drafts: readonly CourseTimeDraft[]) => filledDrafts(drafts).every(draftOk)

/** 保存する時間（`addCourseTimes` に渡す形） */
export const draftSlots = (drafts: readonly CourseTimeDraft[]) =>
  filledDrafts(drafts).map(({ weekday, startTime, endTime }) => ({ weekday, startTime, endTime }))

/**
 * 授業の時間の行を書く欄（#518。授業を足すダイアログと授業のページで共通）。1 行は 曜日・始まり〜終わりで、行は足せる。
 * 保存は使う側（学期の間の毎週の予定になる）
 */
export function CourseTimeDrafts({ drafts, onChange }: { drafts: CourseTimeDraft[]; onChange: (drafts: CourseTimeDraft[]) => void }) {
  const { t } = useTranslation()
  const defaultBlockMinutes = useTaskStore((s) => s.defaultBlockMinutes)
  const weekdayLabels = t('habits.weekdays', { returnObjects: true }) as string[]
  const patch = (key: string, next: Partial<CourseTimeDraft>) => onChange(drafts.map((d) => (d.key === key ? { ...d, ...next } : d)))

  return (
    <div>
      {drafts.map((d) => (
        <div key={d.key} className="mb-2 flex flex-wrap items-center gap-2">
          <select
            value={d.weekday}
            onChange={(e) => patch(d.key, { weekday: Number(e.target.value) })}
            aria-label={t('absences.weekday')}
            className={fieldClass({ size: 'sm' })}
          >
            {weekdayLabels.map((label, i) => (
              <option key={label} value={i + 1}>
                {label}
              </option>
            ))}
          </select>
          <TimeRangeFields
            startTime={d.startTime}
            endTime={d.endTime}
            onChange={(range) => patch(d.key, range)}
            fillMinutes={defaultBlockMinutes}
            startLabel={t('absences.startTime')}
            endLabel={t('absences.endTime')}
            wrap={false}
          />
          <button
            type="button"
            onClick={() => onChange(drafts.filter((x) => x.key !== d.key))}
            aria-label={t('absences.removeDraftAria')}
            className={iconButtonClass('p-1')}
          >
            <CloseIcon className="h-3.5 w-3.5" />
          </button>
        </div>
      ))}
      {!draftsOk(drafts) && <p className={`mb-1 ${ERROR_TEXT}`}>{t('absences.timesInvalid')}</p>}
      <button
        type="button"
        onClick={() => onChange([...drafts, { key: newId(), weekday: drafts.at(-1)?.weekday ?? 1, startTime: '', endTime: '' }])}
        className={buttonClass({ variant: 'ghost', size: 'sm' }, '-ml-2')}
      >
        <PlusIcon className="h-3.5 w-3.5" />
        {t('absences.addTime')}
      </button>
    </div>
  )
}
