import { useTaskStore } from '../store/taskStore'
import { classTags, courseKey, eventCourse, lmsCourses, withCourseTag } from './courseLinks'
import { withCountedTag } from './countTags'
import { labelForHex } from './logCategoryColors'
import { sameValue } from './sameValue'
import { appTodayKey } from './timeZone'

/**
 * 授業（その名前の予定すべて）の科目のタグを付け替える（#760）。前の科目のタグは外し、前の版のアプリのために名前のつながりも同じに残す。
 * 選んだ科目のタグは時間を数える印が付いた状態で始まる（#765。属するラベルは授業の色のラベル）。1 回で元に戻る。
 * 使うのは授業のカードと授業のページだけなので、起動時に読むストアの外に置く
 */
export function setCourseTag(eventTitle: string, course: string): void {
  const s0 = useTaskStore.getState()
  const courses = lmsCourses(s0.tasks)
  const key = courseKey(eventTitle)
  const previous = eventCourse({ title: eventTitle, tags: classTags(s0.tasks, eventTitle) }, s0.courseLinks, courses).course
  const classes = s0.tasks.filter((t) => t.kind === 'event' && !t.deletedAt && courseKey(t.title) === key)
  s0.asOneUndo(() => {
    for (const t of classes) {
      const tags = withCourseTag(t.tags, course, courses, [previous, eventTitle])
      if (!sameValue(tags, t.tags)) useTaskStore.getState().updateTask(t.id, { tags })
    }
    if (course.trim()) {
      const cls = classes[0]
      const label = cls?.color ? (labelForHex(cls.color, s0.timeLogTagPresets, s0.logCategoryColors) ?? '') : ''
      const cur = useTaskStore.getState().addons
      const countedTags = withCountedTag(cur.countedTags ?? [], course, label, appTodayKey())
      if (countedTags.length !== (cur.countedTags ?? []).length) useTaskStore.setState({ addons: { ...cur, countedTags } })
    }
    useTaskStore.getState().setCourseLink(eventTitle, course)
  })
}
