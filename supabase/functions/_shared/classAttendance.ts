/**
 * 授業の出欠の数え方（#452・#622）と、欠席の上限が近い授業の知らせ（#761）。アプリ（`src/lib/schoolTerms.ts`）と
 * 通知（`daily-reminders`、Deno）の両方から読むので依存は持たない（純粋な関数だけ）
 */

/** 比べるための形（全角英数・半角カナの違い、大文字小文字、前後と続く空白の違いを無くす） */
export function courseKey(text: string): string {
  return text.normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase()
}

/** 出欠に使う学期の項目（アプリの `Term` も満たす） */
export type AttendanceTerm = {
  id: string
  termStart: string
  termEnd: string
  /** 授業名（`courseKey`）→ 欠席した日 */
  absences: Record<string, string[]>
  /** 授業名（`courseKey`）→ 休める回数 */
  absenceLimits: Record<string, number>
  /** 「授業を追加」で入れた授業の名前 */
  courses: string[]
}

export type AttendancePeriod = { start: string; end: string }

/** 出欠を数える予定の項目（アプリのタスクも、サーバーで読んだ行も満たす） */
export type ClassEventFields = {
  title: string
  scheduledDate: string | null
  startTime: string | null
  /** 毎週の予定の id。無ければ 1 回だけの予定（数えない） */
  seriesId: string | null
}

/** 時間割に並ぶ曜日（月〜土、ISO の 1〜6） */
export const ATTENDANCE_WEEKDAYS = [1, 2, 3, 4, 5, 6] as const

const inTerm = (date: string, term: Pick<AttendanceTerm, 'termStart' | 'termEnd'>) => date >= term.termStart && date <= term.termEnd

/** `yyyy-MM-dd` の ISO の曜日（月 = 1 … 日 = 7） */
function isoWeekdayOf(date: string): number {
  const [y, m, d] = date.split('-').map(Number)
  return new Date(Date.UTC(y!, m! - 1, d!)).getUTCDay() || 7
}

export const attendanceTermOn = <T extends AttendanceTerm>(terms: readonly T[], date: string): T | null =>
  terms.find((t) => inTerm(date, t)) ?? null

/**
 * 欠席を数える授業の回か: 学期の間の毎週の予定で、その学期に「授業を追加」した名前か、時間割の曜日・時限に始まるもの
 * （1 回だけの予定・ほかの毎週の予定は数えない）。`termId` を渡すとその学期の回だけ
 */
export function isClassEvent(
  e: ClassEventFields,
  periods: readonly AttendancePeriod[],
  terms: readonly AttendanceTerm[],
  termId?: string,
): boolean {
  if (!e.seriesId || !e.scheduledDate || !e.startTime) return false
  const at = attendanceTermOn(terms, e.scheduledDate)
  if (!at || (termId && at.id !== termId)) return false
  const key = courseKey(e.title)
  if (key && at.courses.some((c) => courseKey(c) === key)) return true
  if (!(ATTENDANCE_WEEKDAYS as readonly number[]).includes(isoWeekdayOf(e.scheduledDate))) return false
  const time = e.startTime
  return periods.some((p) => p.start <= time && time < p.end)
}

export type Attendance = {
  /** 学期の回の数（同じ名前の毎週の予定を合わせる） */
  total: number
  absent: number
  /** 休める回数。決めていなければ回の数の 1/3（回が無ければ null） */
  limit: number | null
  limitSet: boolean
  /** あと何回休めるか（0 は上限ちょうど、負は超えた） */
  remaining: number | null
}

/** その学期のその授業の出欠。`classes` はその学期の授業の回（`isClassEvent`） */
export function attendanceOf(classes: readonly ClassEventFields[], term: AttendanceTerm, title: string): Attendance {
  const key = courseKey(title)
  const seriesIds = new Set(classes.filter((t) => courseKey(t.title) === key).map((t) => t.seriesId))
  const total = classes.filter((t) => seriesIds.has(t.seriesId)).length
  const absent = term.absences[key]?.length ?? 0
  const set = term.absenceLimits[key]
  const limit = set ?? (total > 0 ? Math.floor(total / 3) : null)
  return { total, absent, limit, limitSet: set !== undefined, remaining: limit === null ? null : limit - absent }
}

/** 知らせるのは、あと何回まで休めるときから（1 = あと 1 回で上限） */
export const ABSENCE_ALERT_REMAINING = 1

export type AbsenceAlert = { title: string; remaining: number }

/**
 * 欠席の上限が近い授業の知らせ（#761）。`today` に回がある授業のうち、あと 1 回以下しか休めないもの（もう超えたものも）。
 * 1 度も休んでいない授業は出さない（休める回数が 0〜1 の授業を毎回知らせない）。名前は今日の回の題名。名前の順
 */
export function absenceAlertsOn(
  events: readonly ClassEventFields[],
  periods: readonly AttendancePeriod[],
  terms: readonly AttendanceTerm[],
  today: string,
): AbsenceAlert[] {
  const term = attendanceTermOn(terms, today)
  if (!term) return []
  const classes = events.filter((e) => isClassEvent(e, periods, terms, term.id))
  const todays = new Map<string, string>()
  for (const e of classes) if (e.scheduledDate === today && !todays.has(courseKey(e.title))) todays.set(courseKey(e.title), e.title)
  const out: AbsenceAlert[] = []
  for (const title of todays.values()) {
    const a = attendanceOf(classes, term, title)
    if (a.remaining !== null && a.absent > 0 && a.remaining <= ABSENCE_ALERT_REMAINING) out.push({ title, remaining: a.remaining })
  }
  return out.sort((a, b) => a.title.localeCompare(b.title))
}

const DATE_KEY = /^\d{4}-\d{2}-\d{2}$/
const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/
const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)

function readAbsences(raw: unknown): Record<string, string[]> {
  if (!isRecord(raw)) return {}
  const out: Record<string, string[]> = {}
  for (const [k, v] of Object.entries(raw)) {
    if (Array.isArray(v)) out[courseKey(k)] = v.filter((d): d is string => typeof d === 'string' && DATE_KEY.test(d))
  }
  return out
}

function readLimits(raw: unknown): Record<string, number> {
  if (!isRecord(raw)) return {}
  const out: Record<string, number> = {}
  for (const [k, v] of Object.entries(raw)) if (typeof v === 'number' && Number.isInteger(v) && v >= 0) out[courseKey(k)] = v
  return out
}

/** 時間割の時限（`user_timetable.timetable.periods`）。形の合わないものは落とす */
export function readAttendancePeriods(timetable: unknown): AttendancePeriod[] {
  const raw = isRecord(timetable) ? timetable.periods : null
  if (!Array.isArray(raw)) return []
  return raw.flatMap((p) =>
    isRecord(p) && typeof p.start === 'string' && typeof p.end === 'string' && HHMM.test(p.start) && HHMM.test(p.end)
      ? [{ start: p.start, end: p.end }]
      : [],
  )
}

/**
 * 出欠を数える学期（通知で読む）。学校（`user_addons.addons.school`）があればその学期、無ければ前の版の時間割から 1 つ
 * （アプリの `schoolOf` / `legacySchool` と同じ: 学期の日が無ければ欠席した日の幅）
 */
export function readAttendanceTerms(school: unknown, timetable: unknown, absenceCourses: unknown): AttendanceTerm[] {
  if (isRecord(school) && Array.isArray(school.terms)) {
    return school.terms.flatMap((t) =>
      isRecord(t) && typeof t.id === 'string' && typeof t.termStart === 'string' && typeof t.termEnd === 'string'
        ? [
            {
              id: t.id,
              termStart: t.termStart,
              termEnd: t.termEnd,
              absences: readAbsences(t.absences),
              absenceLimits: readLimits(t.absenceLimits),
              courses: Array.isArray(t.courses) ? t.courses.filter((c): c is string => typeof c === 'string') : [],
            },
          ]
        : [],
    )
  }
  const tt = isRecord(timetable) ? timetable : {}
  const absences = readAbsences(tt.absences)
  let termStart = typeof tt.termStart === 'string' && DATE_KEY.test(tt.termStart) ? tt.termStart : null
  let termEnd = typeof tt.termEnd === 'string' && DATE_KEY.test(tt.termEnd) ? tt.termEnd : null
  if (!termStart || !termEnd) {
    const dates = Object.values(absences).flat().sort()
    if (dates.length === 0) return []
    termStart = termStart ?? dates[0]!
    termEnd = termEnd ?? dates[dates.length - 1]!
    if (termStart > termEnd) [termStart, termEnd] = [termEnd, termStart]
  }
  const courses = Array.isArray(absenceCourses) ? absenceCourses.filter((c): c is string => typeof c === 'string') : []
  return [{ id: 'legacy', termStart, termEnd, absences, absenceLimits: readLimits(tt.absenceLimits), courses }]
}
