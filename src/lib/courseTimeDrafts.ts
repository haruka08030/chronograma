import { toMinutes } from './clockTime'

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
