import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { useTaskStore } from '../../store/taskStore'
import { classTags, COURSE_ASSIGNMENT_LIMIT, courseAssignments, eventCourse, lmsCourses } from '../../lib/courseLinks'
import { fieldClass } from '../ui/fieldClass'
import { sectionLabelClass } from '../ui/sectionLabelClass'
import { META_TEXT } from '../ui/textClass'
import { DUE_TONE_CLASS } from '../ui/dueTone'
import { dueDateLabel } from '../ui/dueDateLabel'
import { FirstUseHint } from '../ui/FirstUseHint'
import { openHelp } from '../../lib/overlays'

/** 「つながない」を選ぶ値（科目のタグは前後の空白を落としてあるので、空白で始まる値と重ならない） */
const NONE = ' none'

/**
 * 授業の予定のカードに出す、その科目（Canvas・Moodle から取り込んだ課題のタグ）の未完了の課題（締切順に 3 件まで、#309）。
 * 押すとその課題の詳細を開く。科目の決め方は `lib/courseLinks.ts`（授業の科目のタグ → 選んだつながり → 名前・ラベル名が科目と同じ）。
 * 選び直すと、その名前の授業の予定すべての科目のタグを付け替える（`setCourseTag`、#760）。
 * - つながる科目があり課題があれば、見出しの横で科目を選び直せる（「つながない」も）
 * - つながる科目が無い予定（授業でない予定も）には何も出さない（科目を選ぶ欄も出さない、#394）
 * - 課題が無い・「つながない」を選んだ予定は何も出さない
 */
export function CourseAssignments({
  title,
  labelName,
  tags,
  onOpenTask,
}: {
  /** 予定の名前 */
  title: string
  /** 予定のラベル名（時間割で科目名のラベルを選んだ予定） */
  labelName?: string | null
  /** 予定に付いたタグ（授業の科目のタグ、#760）。無ければ同じ名前の授業の予定のタグ */
  tags?: readonly string[]
  onOpenTask: (taskId: string) => void
}) {
  const { t, i18n } = useTranslation()
  const tasks = useTaskStore((s) => s.tasks)
  const links = useTaskStore((s) => s.courseLinks)
  const setCourseTag = useTaskStore((s) => s.setCourseTag)
  const courses = useMemo(() => lmsCourses(tasks), [tasks])
  const ownTags = tags && tags.length > 0 ? tags : classTags(tasks, title)
  const match = eventCourse({ title, labelName, tags: ownTags }, links, courses)
  const items = useMemo(() => (match.course ? courseAssignments(tasks, match.course) : []), [tasks, match.course])

  if (!title.trim() || courses.length === 0) return null
  if (!match.course || items.length === 0) return null

  const select = (
    <select
      value={match.course ?? ''}
      onChange={(e) => setCourseTag(title, e.target.value === NONE ? '' : e.target.value)}
      aria-label={t('courseTasks.selectAria', { title })}
      className={fieldClass({ size: 'sm' }, 'max-w-[11rem] truncate')}
    >
      {courses.map((c) => (
        <option key={c} value={c}>
          {c}
        </option>
      ))}
      {!courses.includes(match.course) && <option value={match.course}>{match.course}</option>}
      <option value={NONE}>{t('courseTasks.none')}</option>
    </select>
  )

  const shown = items.slice(0, COURSE_ASSIGNMENT_LIMIT)
  const rest = items.length - shown.length
  return (
    <section aria-label={t('courseTasks.heading')} className="border-t border-zinc-100 px-4 py-3 dark:border-zinc-700">
      <div className="mb-1.5 flex items-center justify-between gap-2">
        <h3 className={sectionLabelClass('section')}>{t('courseTasks.heading')}</h3>
        {select}
      </div>
      <ul className="-mx-2">
        {shown.map((task) => {
          const due = task.dueDate ? dueDateLabel(task.dueDate, task.dueTime, t, i18n.resolvedLanguage) : null
          return (
            <li key={task.id}>
              <button
                type="button"
                onClick={() => onOpenTask(task.id)}
                className="flex w-full items-baseline gap-2 rounded-md px-2 py-1 text-left hover:bg-zinc-50 dark:hover:bg-zinc-700/50"
              >
                <span className="min-w-0 flex-1 truncate text-sm text-zinc-800 dark:text-zinc-100">{task.title}</span>
                {due && <span className={`shrink-0 text-xs ${DUE_TONE_CLASS[due.tone]}`}>{due.text}</span>}
              </button>
            </li>
          )
        })}
      </ul>
      {rest > 0 && <p className={`mt-1 ${META_TEXT}`}>{t('courseTasks.more', { count: rest })}</p>}
      <FirstUseHint id="card-course" show={links.length === 0} onMore={() => openHelp('school.assignments')} className="-mr-2 mt-1">
        {t('courseTasks.hint')}
      </FirstUseHint>
    </section>
  )
}
