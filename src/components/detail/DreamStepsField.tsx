import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useShallow } from 'zustand/react/shallow'
import { useTaskStore } from '../../store/taskStore'
import type { Task } from '../../types/task'
import { addTaskFromQuickText } from '../../lib/quickAddTask'
import { stepDateKey } from '../../lib/somedayTier'
import { compareByOrder } from '../../lib/orderCompare'
import { useAppTodayKey } from '../../hooks/useAppClock'
import { TaskItem } from '../TaskItem'
import { InlineAddInput } from '../ui/InlineAddInput'
import { DateField } from '../DateField'
import { sectionLabelClass } from '../ui/sectionLabelClass'

/**
 * 夢の詳細の「予定にした一歩」（#759）。夢の一歩を予定にして To-Do になった行（`dreamId`）を日付の順に並べ（済んだものも）、
 * 押すとその一歩の詳細。下の欄で次の一歩を書き、日付（既定は今日）を選んで足すと、夢の一歩として予定にする（`promoteToPlanned`）
 */
export function DreamStepsField({ task }: { task: Task }) {
  const { t } = useTranslation()
  const todayKey = useAppTodayKey()
  const linked = useTaskStore(useShallow((s) => s.tasks.filter((x) => x.dreamId === task.id && !x.deletedAt && x.parentId !== task.id)))
  const steps = useMemo(
    () => [...linked].sort((a, b) => (stepDateKey(a) ?? '9999').localeCompare(stepDateKey(b) ?? '9999') || compareByOrder(a, b)),
    [linked],
  )
  const [text, setText] = useState('')
  const [date, setDate] = useState<string | null>(null)
  const dateKey = date ?? todayKey

  const add = () => {
    const trimmed = text.trim()
    if (!trimmed) return
    const s = useTaskStore.getState()
    // 書いて足すのと予定にするのは 1 回の取り消しで戻す。「明日」などを書いたらそちらの日
    s.asOneUndo(() => {
      const id = addTaskFromQuickText(trimmed, { parentId: task.id })
      if (!id) return
      const written = useTaskStore.getState().tasks.find((x) => x.id === id)?.scheduledDate
      useTaskStore.getState().promoteToPlanned(id, written ?? dateKey)
    })
    setText('')
  }

  return (
    <div>
      <label className={sectionLabelClass('field', 'mb-2 block')}>{t('dreamSteps.title', { count: steps.length })}</label>
      <div className="space-y-1">
        {steps.map((st) => (
          <TaskItem key={st.id} task={st} />
        ))}
      </div>
      {/* かなえた夢は見るだけ */}
      {!task.completed && (
        <div className="mt-2 space-y-1.5">
          <InlineAddInput
            value={text}
            onValueChange={setText}
            onSubmit={add}
            onCancel={() => setText('')}
            placeholder={t('dreamSteps.placeholder')}
          />
          {/* 予定する日（既定は今日） */}
          <div className="flex items-center gap-2 text-xs text-zinc-500 dark:text-zinc-400">
            <span>{t('dreamSteps.dateLabel')}</span>
            <DateField inline value={dateKey} min={todayKey} onChange={(v) => setDate(v || null)} ariaLabel={t('dreamSteps.dateAria')} />
          </div>
        </div>
      )}
    </div>
  )
}
