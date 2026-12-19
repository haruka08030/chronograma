import { memo, useEffect, type Dispatch, type MutableRefObject, type RefObject, type SetStateAction } from 'react'
import { useTranslation } from 'react-i18next'
import { useTaskStore, selectHabitsByDay } from '../../store/taskStore'
import { formatDuration, HOUR_HEIGHT, HOURS, timeToMinutes, yToTime } from '../../lib/timeGrid'
import type { BlockStop, CreateIntent, CreatePopup, CreateStop, DragPreview, useTimelineDrag } from '../../lib/useTimelineDrag'
import type { DropPreview, useTimelineDrop } from '../../lib/useTimelineDrop'
import { canSetMyEventTime } from '../../lib/googleEventEdit'
import type { CalendarEvent } from '../../types/calendarEvent'
import { isEventTask, isSleepTask, type Task } from '../../types/task'
import { layoutPlanAndLog } from '../../lib/overlapLayout'
import { logLabelFromTask, recordHex } from '../../lib/logCategoryColors'
import { checkRecordTimes, planRecordOn } from '../../lib/planCheck'
import { endDateFor } from '../../lib/completeWithLogDraft'
import { planCrossesDay, planSegmentOnDay } from '../../lib/planEndDate'
import { DEFAULT_GOOGLE_EVENT_HEX } from '../../lib/googleColors'
import { planHex } from '../../lib/planVisual'
import { habitSlotsOnDay, parseHabitSlotId } from '../../lib/habitSlots'
import { habitDayStatus, type HabitRecordIndex } from '../../lib/habitTiming'
import { appTimeZone, fromAppWall, instantFromWall, isAppToday, isNowOnDay } from '../../lib/timeZone'
import { SELECTED_COLUMN, TODAY_COLUMN } from '../../lib/dayMarker'
import { toDateKey } from '../../lib/dateKey'
import { formatDate } from '../../lib/dateFormat'
import { planTraces } from '../../lib/movedPlans'
import { minutesToTime } from '../../lib/clockTime'
import { timeRange } from '../../lib/timeRange'
import type { MergedPlanLink } from '../../hooks/useCalendarCards'
import { blockGeometry, type TimeBlockTask } from './timeBlockGeometry'
import { CreateGhost, NowIndicator, SlotCheck, TimeBlock } from './TimeBlock'
import { OnboardingPlaceSlot } from './OnboardingPlaceSlot'
import { logSegmentClockOnDay } from '../../lib/taskTimeRange'
import { RUNNING_LOG_ID, runningLogTimes } from '../../lib/timerRecord'
import { makeTask } from '../../store/taskHelpers'
import { useNowWhile } from '../../hooks/useAppClock'
import { googleEventCrossesDay, googleEventSegmentOnDay } from '../../lib/googleEventSpan'
import { eventSpansOnDay, unrecordedGapsForDay } from '../../lib/unrecordedGaps'
import { useAbsentOn } from '../../hooks/useAbsentOn'
import { tip } from '../../lib/tooltip'
import { useDateFormat } from '../../hooks/useDateFormat'
import { sleepPlanSpan, sleepSlotsOnDay } from '../../lib/sleepSchedule'
import { sleepEndingOn } from '../../lib/sleep'

type TimelineDrag = ReturnType<typeof useTimelineDrag>
type TimelineDrop = ReturnType<typeof useTimelineDrop>

/**
 * 週タイムラインの 1 日の列（予定・記録・習慣・Google の予定のブロックと、ドラッグ・作成中の枠）。
 * `memo` で、渡すのはその日の行・その日のドラッグの枠だけ（ドラッグ中は枠のある日の列だけ描き直す、#265）
 */
export const WeekDayColumn = memo(function WeekDayColumn({
  day,
  gridDays,
  singleDay,
  selectedDateKey,
  onSelectDate,
  dayTimed,
  dayLogs,
  dayMoved,
  timedEvents,
  habitIndex,
  splitLanes,
  laneAt,
  laneClass,
  logLimitMin,
  getRelativeY,
  gridRef,
  dragPreview,
  activeCreateIntent,
  movingTaskId,
  popup,
  popupOpen,
  handleCreatePointerDown,
  handleBlockPointerDown,
  openPopup,
  registerBlockStops,
  registerMergedPlans,
  dropPreview,
  handleDragEnter,
  handleDragOver,
  handleDragLeave,
  handleDropEvent,
  dropLane,
  setDropLane,
  dropBlocked,
  setDropBlocked,
  dropLaneRef,
  googleDragRef,
  allDayMoveKey,
  unscheduleHover,
  openCard,
  openGoogleCard,
  openHabitCard,
  openSleepCard,
  setCreateAnchorFromEl,
}: {
  day: Date
  gridDays: Date[]
  singleDay: boolean
  selectedDateKey?: string
  onSelectDate?: (dateKey: string) => void
  /** この日の時刻つきの予定・To-Do */
  dayTimed: Task[]
  /** この日にかかる記録 */
  dayLogs: Task[]
  /** この日（今日まで）に元の位置の跡がある予定（動かした・始まってから消した、`planTraces`） */
  dayMoved: Task[]
  /** この日にかかる時刻つきの Google の予定（日をまたぐものは重なる日すべて） */
  timedEvents: CalendarEvent[]
  habitIndex: HabitRecordIndex
  splitLanes: boolean
  laneAt: (clientX: number, el: HTMLElement) => CreateIntent
  laneClass: (lane: CreateIntent | null | undefined) => string
  logLimitMin: (key: string) => number | null
  getRelativeY: (clientY: number, dateKey: string) => number
  gridRef: RefObject<HTMLDivElement | null>
  /** この日の列に出すドラッグの枠（ほかの日なら null） */
  dragPreview: DragPreview | null
  activeCreateIntent: CreateIntent | null
  movingTaskId: string | null
  /** この日の作成カードの仮の枠（ほかの日なら null） */
  popup: CreatePopup | null
  /** どこかの日で作成カードを開いている */
  popupOpen: boolean
  handleCreatePointerDown: TimelineDrag['handleCreatePointerDown']
  handleBlockPointerDown: TimelineDrag['handleBlockPointerDown']
  openPopup: TimelineDrag['openPopup']
  /** この日の列ごとのブロックの上下を知らせる（動かす・伸び縮みさせる端を境目で止める） */
  registerBlockStops?: (dateKey: string, stops: Record<CreateIntent, BlockStop[]>) => void
  /** この日の列の、記録と 1 つにまとめた予定（記録の id → 予定）を知らせる。タイルを押す・右クリック・長押しで予定に進む（#727） */
  registerMergedPlans?: (dateKey: string, plans: ReadonlyMap<string, MergedPlanLink>) => void
  /** この日の列に出す To-Do を落とす枠（ほかの日なら null） */
  dropPreview: DropPreview | null
  handleDragEnter: TimelineDrop['handleDragEnter']
  handleDragOver: TimelineDrop['handleDragOver']
  handleDragLeave: TimelineDrop['handleDragLeave']
  handleDropEvent: TimelineDrop['handleDropEvent']
  dropLane: CreateIntent
  setDropLane: Dispatch<SetStateAction<CreateIntent>>
  dropBlocked: boolean
  setDropBlocked: Dispatch<SetStateAction<boolean>>
  dropLaneRef: MutableRefObject<CreateIntent>
  googleDragRef: MutableRefObject<CalendarEvent | null>
  allDayMoveKey: string | null
  unscheduleHover: boolean
  openCard: (taskId: string, el?: Element | null, plan?: MergedPlanLink) => void
  openGoogleCard: (eventId: string, el?: Element | null) => void
  /** 習慣の枠のカード */
  openHabitCard: (slotId: string, el?: Element | null) => void
  /** 睡眠の予定の枠のカード（#660） */
  openSleepCard: (slotId: string, el?: Element | null) => boolean
  setCreateAnchorFromEl: (el: HTMLDivElement | null) => void
}) {
  const { t } = useTranslation()
  /** 予定を `t` で回す箇所でも使えるように */
  const tr = t
  const logCategoryColors = useTaskStore((s) => s.logCategoryColors)
  const habits = useTaskStore(selectHabitsByDay)
  const toggleHabitDate = useTaskStore((s) => s.toggleHabitDate)
  const sleepSchedule = useTaskStore((s) => s.addons.sleepSchedule)
  const sleepDays = useTaskStore((s) => s.addons.sleepDays)
  const sleepPast = useTaskStore((s) => s.addons.sleepPast)
  const logSleep = useTaskStore((s) => s.logSleep)
  const deleteTasks = useTaskStore((s) => s.deleteTasks)
  const df = useDateFormat()
  const addTimeLog = useTaskStore((s) => s.addTimeLog)
  const deleteTask = useTaskStore((s) => s.deleteTask)
  const activeTimer = useTaskStore((s) => s.activeTimer)
  const absentOn = useAbsentOn()
  const key = toDateKey(day)
  const sleepSlots = sleepSchedule || sleepDays ? sleepSlotsOnDay(sleepSchedule ?? {}, key, sleepDays, sleepPast) : []
  // 睡眠の枠の朝の睡眠の記録の id（文字で受けて、ほかの記録が変わっても列を描き直さない）
  const sleepRecordIds = useTaskStore((s) => sleepSlots.map((x) => sleepEndingOn(s.tasks, x.wakeDate)?.id ?? '').join('|')).split('|')
  // 記録中は、記録の列に始めた時刻から今まで伸びる枠（止めたら入る記録と同じ形。分の境目で描き直す）
  const wallNow = useNowWhile(activeTimer !== null && splitLanes)
  const runningLog = (() => {
    if (!splitLanes || !activeTimer) return null
    const times = runningLogTimes(activeTimer.startedAt, fromAppWall(wallNow).getTime())
    if (!times) return null
    const log = {
      ...makeTask({ title: activeTimer.taskTitle, listId: '', kind: 'log', completed: true, tags: activeTimer.tags, ...times }, 0),
      id: RUNNING_LOG_ID,
      category: activeTimer.tags[0] ?? null,
      color: activeTimer.color ?? null,
    }
    return logSegmentClockOnDay(log, key) ? log : null
  })()
  // 日をまたぐ予定は、この日にかかる区間だけ描く（始まった日は 24:00 まで、次の日は 0:00 から）
  const dayTimedEvents = timedEvents.map((e) => ({
    e,
    seg: googleEventSegmentOnDay(e, key) ?? { startTime: e.startTime!, endTime: e.endTime! },
  }))
  const today = isAppToday(day)
  // 始まりと終わりを決めた習慣は予定の列に出す（✓ で予定どおりの記録を作って達成）。時刻ひとつの習慣は習慣の段（`WeekHabitRow`）
  // 日をまたぐ習慣（睡眠など）は、この日にかかる区間だけ描く（前の日に始まった枠も 0:00 から）
  const dayHabitSlots = habitSlotsOnDay(habits, key, habitIndex).map((s) => ({
    ...s,
    done: habitDayStatus(s.habit, s.slotDate, habitIndex) !== 'missed',
  }))
  // 睡眠の予定（#652）: その日の朝に起きる睡眠（前の晩から）と、その夜に寝る睡眠の枠。その朝の睡眠の記録があれば済み
  const daySleepSlots = sleepSlots.map((s, i) => ({ ...s, recordId: sleepRecordIds[i] || null }))
  // 始まってから動かした・消した予定は元の時間に点線の枠で残す（「予定どおりだったか」を見る、#158・#682）
  const dayMovedPlans = dayMoved.flatMap((t) =>
    planTraces(t)
      .filter((p) => p.date === key && p.startTime && p.endTime)
      .map((p, i) => ({
        task: t,
        startTime: p.startTime!,
        endTime: p.endTime!,
        to: p.to,
        id: i === 0 ? `moved-${t.id}` : `moved-${t.id}-${i}`,
      })),
  )
  const limitMin = logLimitMin(key)
  /** 始まった（記録にできる）時間か */
  const hasStarted = (start: string) => limitMin === null || timeToMinutes(start) < limitMin
  // 過ぎた時間の「記録の無い時間」（0:00〜24:00・今日は今まで、30 分以上）。記録の列に点線の枠で出し、押すとその時間で記録を作る
  // 過ぎた予定（授業・バイト）は出たものとして抜けを埋める（欠席にした回・記録した予定は埋めない。見出し・ふりかえりの「記録なし」と同じ）
  const gaps = splitLanes
    ? unrecordedGapsForDay(dayLogs, key, limitMin, activeTimer, eventSpansOnDay(dayTimed, key, absentOn, undefined, dayLogs))
    : []
  const gapId = (g: { start: number }) => `gap-${g.start}`
  // 時間が重なるところだけ 予定=左 / ログ=右 に分け、同じ種類の重なりは列（週表示はずらし重ね）にする
  const mode = gridDays.length > 1 ? 'cascade' : 'columns'
  // 予定 / 記録 の 2 列に固定（週表示も。予定だけ・記録だけの時間帯も点線をまたいで広げない、#403）
  const fixedLanes = splitLanes
  // カレンダー（今日の計画の 1 日表示ではない）は、記録を置けない未来の時間を予定に全幅で使う（#409）
  const fullFromMin = splitLanes && !singleDay ? limitMin : null
  const fullFromTop = fullFromMin === null ? undefined : (fullFromMin / 60) * HOUR_HEIGHT
  /** この時刻（分）は予定に全幅を使う未来か */
  const isFullAt = (min: number) => fullFromMin !== null && min >= fullFromMin
  // 予定と、それを記録したもの（同じ題名で時間がかぶる記録、`planRecordOn`）は 1 つのタイルにする（#724）。
  // タイルは記録（時刻は記録の時刻、予定と違えば予定の時刻を添える）で、予定と記録の 2 列にまたがる。予定のほうは出さない。
  // ✓ は記録のタイルに付き、押すと予定の ✓ と同じく外す。To-Do は完了しているときだけ（完了していなければ左右に並べる）。睡眠は除く
  const mergedPlanOf = new Map<string, MergedPlan>()
  const mergedPlanIds = new Set<string>()
  if (splitLanes) {
    const records = dayLogs.filter((l) => !isSleepTask(l))
    const merge = (planId: string, title: string, seg: { startTime: string; endTime: string }, check: (rec: Task) => MergedCheck) => {
      const rec = planRecordOn(
        records.filter((r) => !mergedPlanOf.has(r.id)),
        title,
        seg,
      )
      if (!rec) return
      mergedPlanOf.set(rec.id, { planId, planned: seg, ...check(rec) })
      mergedPlanIds.add(planId)
    }
    for (const t of dayTimed) {
      if (!isEventTask(t) && !t.completed) continue
      const seg = planSegmentOnDay(t, key)
      merge(t.id, t.title, seg, (rec) =>
        isEventTask(t)
          ? { label: tr('weekCalendar.eventUnrecord'), uncheck: () => deleteTask(rec.id) }
          : { label: tr('taskItem.markIncomplete'), uncheck: () => checkTodoOnTimeline(t, key, seg, limitMin, rec) },
      )
    }
    for (const { habit, slot, slotDate, seg, done } of dayHabitSlots) {
      if (!done) continue
      merge(slot.id, slot.summary, seg, () => ({
        label: tr('weekCalendar.habitUndo'),
        uncheck: () => toggleHabitDate(habit.id, slotDate),
      }))
    }
    for (const { e, seg } of dayTimedEvents) {
      if (e.skipped) continue
      merge(`event-${e.id}`, e.summary, seg, (rec) => ({ label: tr('weekCalendar.eventUnrecord'), uncheck: () => deleteTask(rec.id) }))
    }
  }
  const shownLogs = dayLogs
  /** まとめたタイル（記録の id）→ 予定。タイルを押した記録のカードから予定へ進む */
  const mergedLinks = new Map(
    [...mergedPlanOf].map(([recId, m]) => [recId, { planId: m.planId, startTime: m.planned.startTime, endTime: m.planned.endTime }]),
  )
  // まとめた予定のうち、記録が覆っていない時間（15 分以上）は予定の列に点線の枠で残す（記録を動かしても予定の時間が見える、#727）。
  // 記録とは重ならないので、タイルは 2 列にまたがったまま
  const mergedPlanRests = [...mergedPlanOf].flatMap(([recId, m]) => {
    const rec = dayLogs.find((l) => l.id === recId)
    const recSeg = rec ? (logSegmentClockOnDay(rec, key) ?? { startTime: rec.startTime!, endTime: rec.endTime! }) : null
    if (!rec || !recSeg) return []
    const span = (seg: { startTime: string; endTime: string }) => {
      const s0 = timeToMinutes(seg.startTime)
      const e0 = timeToMinutes(seg.endTime)
      return [s0, e0 <= s0 ? 24 * 60 : e0] as const
    }
    const [ps, pe] = span(m.planned)
    const [rs, re] = span(recSeg)
    const rests: [number, number][] = [
      [ps, Math.min(pe, rs)],
      [Math.max(ps, re), pe],
    ]
    return rests
      .filter(([a, b]) => b - a >= 15)
      .map(([a, b], i) => ({
        id: `planrest-${m.planId}-${i}`,
        planId: m.planId,
        title: rec.title,
        startTime: minutesToTime(a),
        endTime: minutesToTime(b),
        planned: m.planned,
      }))
  })
  /** 作る・動かす・落とす枠の横位置。未来の予定は全幅 */
  const previewClass = (lane: CreateIntent | null | undefined, top: number) =>
    lane !== 'log' && fullFromTop !== undefined && top >= fullFromTop ? 'left-0.5 right-0.5' : laneClass(lane)
  /** 押した・落とした列。未来は記録の列が無いので予定 */
  const laneAtPoint = (clientX: number, clientY: number, el: HTMLElement): CreateIntent => {
    const lane = laneAt(clientX, el)
    return lane === 'log' && isFullAt(timeToMinutes(yToTime(getRelativeY(clientY, key)))) ? 'schedule' : lane
  }
  const planBlocks = [
    ...dayTimed
      .filter((t) => !mergedPlanIds.has(t.id))
      .map((t) => ({ id: t.id, ...blockGeometry({ ...(t as TimeBlockTask), segment: planSegmentOnDay(t, key) }, key, false) })),
    ...dayHabitSlots
      .filter(({ slot }) => !mergedPlanIds.has(slot.id))
      .map(({ slot, seg }) => ({
        id: slot.id,
        ...blockGeometry(
          { id: slot.id, title: slot.summary, startTime: seg.startTime, endTime: seg.endTime, completed: false },
          key,
          false,
        ),
      })),
    ...mergedPlanRests.map((r) => ({
      id: r.id,
      ...blockGeometry({ id: r.id, title: r.title, startTime: r.startTime, endTime: r.endTime, completed: false }, key, false),
    })),
    ...daySleepSlots.map(({ id, seg }) => ({
      id,
      ...blockGeometry({ id, title: '', startTime: seg.startTime, endTime: seg.endTime, completed: false }, key, false),
    })),
    ...dayMovedPlans.map((m) => ({
      id: m.id,
      ...blockGeometry({ id: m.id, title: m.task.title, startTime: m.startTime, endTime: m.endTime, completed: false }, key, false),
    })),
    ...dayTimedEvents
      .filter(({ e }) => !mergedPlanIds.has(`event-${e.id}`))
      .map(({ e, seg }) => ({
        id: `event-${e.id}`,
        ...blockGeometry({ id: e.id, title: e.summary, startTime: seg.startTime, endTime: seg.endTime, completed: false }, key, false),
      })),
  ]
  const logBlocks = [
    ...shownLogs.map((t) => ({ id: t.id, ...blockGeometry(t as TimeBlockTask, key, true) })),
    ...(runningLog ? [{ id: RUNNING_LOG_ID, ...blockGeometry(runningLog as TimeBlockTask, key, true) }] : []),
  ]
  const blockStyles = layoutPlanAndLog(
    planBlocks,
    [
      ...logBlocks,
      // 記録の無い時間も記録の列のもの（週表示でも予定と左右に分け、枠が予定の下に隠れないように）
      ...gaps.map((g) => {
        const top = (g.start / 60) * HOUR_HEIGHT
        const height = ((g.end - g.start) / 60) * HOUR_HEIGHT
        return { id: gapId(g), top, height, span: height }
      }),
    ],
    mode,
    fixedLanes,
    { fromTop: fullFromTop, ids: new Set(mergedPlanOf.keys()) },
  )
  /**
   * ドラッグで作る枠を止める、押した列のブロックの上下（予定の列は予定・習慣・Google の予定、記録の列は記録と全幅の予定）。
   * 移した予定の跡と記録の無い時間の枠は止めない
   */
  const laneStops = (lane: CreateIntent): BlockStop[] =>
    (lane === 'log'
      ? logBlocks
      : [
          ...planBlocks.filter((b) => !b.id.startsWith('moved-') && !b.id.startsWith('planrest-')),
          ...logBlocks.filter((b) => mergedPlanOf.has(b.id)),
        ]
    ).map((b) => ({ id: b.id, top: b.top, bottom: b.top + b.span }))
  const createStops = (lane: CreateIntent): CreateStop[] => laneStops(lane)
  // 動かす・伸び縮みさせるときも同じブロックで止める（描くたびに知らせ直す）
  useEffect(() => {
    registerBlockStops?.(key, { schedule: laneStops('schedule'), log: laneStops('log') })
    registerMergedPlans?.(key, mergedLinks)
  })
  const planStyle = (id: string) => blockStyles.get(`plan:${id}`)
  /** まとめた予定のカードを、押した所（点線の枠）の横に出す */
  const openPlanAt = (planId: string, el: Element) => {
    if (parseHabitSlotId(planId)) openHabitCard(planId, el)
    else if (planId.startsWith('event-')) openGoogleCard(planId.slice('event-'.length), el)
    else openCard(planId, el)
  }
  const logStyle = (id: string) => blockStyles.get(`log:${id}`)

  return (
    <div
      key={key}
      data-datekey={key}
      className={`relative border-l border-zinc-200 dark:border-zinc-700 cursor-crosshair
        ${today && !singleDay ? TODAY_COLUMN : ''}
        ${selectedDateKey === key && !singleDay ? SELECTED_COLUMN : ''}`}
      style={{ height: 24 * HOUR_HEIGHT }}
      onPointerDown={(e) => {
        // 右クリックで予定を作り始めない
        if (e.button !== 0) return
        onSelectDate?.(key)
        const lane = laneAtPoint(e.clientX, e.clientY, e.currentTarget)
        const limit = lane === 'log' ? logLimitMin(key) : null
        handleCreatePointerDown(e, key, lane, limit === null ? undefined : (limit / 60) * HOUR_HEIGHT, createStops(lane))
      }}
      onDragEnter={handleDragEnter}
      onDragOver={(e) => {
        const lane = laneAtPoint(e.clientX, e.clientY, e.currentTarget)
        if (lane !== dropLane) setDropLane(lane)
        const limit = lane === 'log' ? logLimitMin(key) : null
        const blocked = limit !== null && timeToMinutes(yToTime(getRelativeY(e.clientY, key))) >= limit
        if (blocked !== dropBlocked) setDropBlocked(blocked)
        // 記録の列の「今より先」には落とせない（preventDefault しない＝ドロップ不可）
        if (!blocked) handleDragOver(e, key)
      }}
      onDragLeave={handleDragLeave}
      onDrop={(e) => {
        dropLaneRef.current = laneAtPoint(e.clientX, e.clientY, e.currentTarget)
        handleDropEvent(e, key)
      }}
    >
      {/* 予定｜記録の境目は点線にして、日の境目（実線）と見分ける。終わった日も 2 列だと分かる */}
      {/* カレンダーの未来は予定が全幅なので、境目は今までだけ */}
      {splitLanes && fullFromTop !== 0 && (
        <div
          className="pointer-events-none absolute top-0 left-1/2 border-l border-dashed border-zinc-200 dark:border-zinc-700"
          style={{ height: fullFromTop ?? '100%' }}
        />
      )}
      {/* 記録の列の「今より先」は使えないので薄く塗る（今日の計画。カレンダーは未来を予定に使う） */}
      {splitLanes && fullFromTop === undefined && logLimitMin(key) !== null && (
        <div
          className="absolute bottom-0 left-1/2 right-0 cursor-default bg-zinc-50 dark:bg-zinc-800/30"
          style={{ top: ((logLimitMin(key) ?? 0) / 60) * HOUR_HEIGHT }}
        />
      )}
      {HOURS.map((h) => (
        <div
          key={h}
          className="absolute left-0 right-0 border-t border-zinc-100 dark:border-zinc-800/60"
          style={{ top: h * HOUR_HEIGHT }}
        />
      ))}

      {isNowOnDay(day) && <NowIndicator />}

      {gaps.map((g) => {
        const startTime = minutesToTime(g.start)
        const endTime = minutesToTime(g.end)
        return (
          <button
            key={gapId(g)}
            type="button"
            data-unrecorded-gap
            className="group absolute flex items-start justify-center overflow-hidden rounded-[5px] border border-dashed
              border-zinc-300 pt-0.5 text-[10px] leading-tight text-zinc-400 transition-colors
              hover:border-accent-400 hover:bg-accent-500/5 hover:text-accent-600
              focus-visible:border-accent-500 focus-visible:outline-none
              dark:border-zinc-600 dark:text-zinc-500 dark:hover:border-accent-400 dark:hover:text-accent-300"
            // 記録の無い時間は記録の列（右半分）に収める
            style={{
              left: 'calc(50% + 2px)',
              width: 'calc(50% - 4px)',
              top: (g.start / 60) * HOUR_HEIGHT + 1,
              height: ((g.end - g.start) / 60) * HOUR_HEIGHT - 2,
            }}
            {...tip(t('weekCalendar.unrecordedGapAria', { start: startTime, end: endTime }), { name: true })}
            // 列の「押して作る」を始めない（押すと枠の時間そのままで後から記録のカードを出す）
            onPointerDown={(e) => e.stopPropagation()}
            onClick={() => {
              if (popupOpen) return
              onSelectDate?.(key)
              openPopup({ dateKey: key, startTime, endTime, intent: 'log' })
            }}
          >
            <span className="truncate px-1 tabular-nums">
              <span aria-hidden>+</span>
              {/* 週表示は列が狭いので「+」だけ（長さは押す前にヒントで分かる） */}
              {mode === 'columns' && <span> {t('weekCalendar.unrecordedGap', { time: formatDuration(g.end - g.start) })}</span>}
            </span>
          </button>
        )
      })}

      {/* はじめの案内の間、今日の計画のタイムラインに「ここに置く」（ドラッグ・作成中は出さない） */}
      {singleDay && !dragPreview && !dropPreview && !popup && <OnboardingPlaceSlot dateKey={key} splitLanes={splitLanes} />}

      {dayMovedPlans.map((m) => {
        const geo = blockGeometry(
          { id: m.id, title: m.task.title, startTime: m.startTime, endTime: m.endTime, completed: false },
          key,
          false,
        )
        // 行き先: 同じ日の中でずらしたら今の時刻、別の日なら日付、消したら「やめた」
        const to = m.to === null ? null : m.to === key ? (m.task.startTime ?? '') : formatDate(m.to, 'shortDate')
        const className = `absolute flex items-start gap-1 overflow-hidden rounded-[5px] border border-dashed border-zinc-300 px-1 pt-0.5
              text-left text-[10px] leading-tight text-zinc-400 dark:border-zinc-600 dark:text-zinc-500`
        const style = { left: 2, right: 2, ...planStyle(m.id), top: geo.top + 1, height: Math.max(geo.height - 2, 14) }
        const body = (
          <>
            <span className="min-w-0 truncate">{m.task.title}</span>
            <span className="shrink-0 tabular-nums">{to === null ? t('weekCalendar.cancelledPlan') : `→${to}`}</span>
          </>
        )
        // 消した予定はカードが無いので、押せない枠（ゴミ箱から戻せば元の予定に戻る）
        if (to === null) {
          return (
            <div
              key={m.id}
              data-moved-plan
              role="note"
              className={className}
              style={style}
              aria-label={t('weekCalendar.cancelledPlanAria', { title: m.task.title, start: m.startTime, end: m.endTime })}
              onPointerDown={(e) => e.stopPropagation()}
            >
              {body}
            </div>
          )
        }
        return (
          <button
            key={m.id}
            type="button"
            data-moved-plan
            className={`${className} hover:border-zinc-400 focus-visible:border-accent-500 focus-visible:outline-none dark:hover:border-zinc-500`}
            style={style}
            {...tip(t('weekCalendar.movedPlanAria', { title: m.task.title, start: m.startTime, end: m.endTime, date: to }), { name: true })}
            onPointerDown={(e) => e.stopPropagation()}
            onClick={(e) => openCard(m.task.id, e.currentTarget)}
          >
            {body}
          </button>
        )
      })}

      {mergedPlanRests.map((r) => {
        const geo = blockGeometry({ id: r.id, title: r.title, startTime: r.startTime, endTime: r.endTime, completed: false }, key, false)
        const range = timeRange(r.planned.startTime, r.planned.endTime)
        return (
          <button
            key={r.id}
            type="button"
            data-merged-plan-rest
            className="absolute flex items-start gap-1 overflow-hidden rounded-[5px] border border-dashed border-zinc-300 px-1 pt-0.5
              text-left text-[10px] leading-tight text-zinc-400 hover:border-zinc-400 focus-visible:border-accent-500 focus-visible:outline-none
              dark:border-zinc-600 dark:text-zinc-500 dark:hover:border-zinc-500"
            style={{ left: 2, right: 2, ...planStyle(r.id), top: geo.top + 1, height: Math.max(geo.height - 2, 14) }}
            {...tip(t('weekCalendar.mergedPlanRestAria', { title: r.title, range }), { name: true })}
            onPointerDown={(e) => e.stopPropagation()}
            onClick={(e) => openPlanAt(r.planId, e.currentTarget)}
          >
            <span className="min-w-0 truncate">{r.title}</span>
            {/* 週表示は列が狭いので題名だけ（「予定」はヒント・読み上げで分かる） */}
            {mode === 'columns' && <span className="shrink-0">{t('weekCalendar.mergedPlanRest')}</span>}
          </button>
        )
      })}

      {dayTimed.map((t) => {
        if (mergedPlanIds.has(t.id)) return null
        // ✓ は「終わった」（#638）。To-Do はいつも出して完了。予定（バイト・授業）は始まってから出して記録にする（Google の予定と同じ）
        const event = isEventTask(t)
        // 日をまたぐ予定（#799）は、この日にかかる区間だけ描く（始まった日は 24:00 まで、次の日は 0:00 から）
        const seg = planSegmentOnDay(t, key)
        const crosses = planCrossesDay(t)
        const record = planRecordOn(dayLogs, t.title, seg)
        // 日をまたぐ予定は列ごとに区間しか描いていないので ✓ は出さない（カードの「記録にする」で記録にする）
        const canCheck = event ? !!record || (hasStarted(seg.startTime) && (!t.endDate || t.endDate === key)) : true
        const done = event ? !!record : t.completed
        return (
          <div className="group/slot" key={t.id} style={{ opacity: movingTaskId === t.id ? 0.3 : 1 }}>
            <TimeBlock
              task={{ ...(t as TimeBlockTask), completed: done, segment: crosses ? seg : null }}
              onPointerDown={(e) => {
                // 日をまたぐ予定は列ごとに区間しか描いていないので、ドラッグでは動かさない（押すとカードで直せる。Google の予定と同じ）
                if (crosses) {
                  e.preventDefault()
                  e.stopPropagation()
                  return
                }
                handleBlockPointerDown(e, t.id, key, t.startTime!, t.endTime!, gridRef.current, {
                  startTime: t.startTime!,
                  endTime: t.endTime!,
                  kind: 'todo',
                })
              }}
              onTap={crosses ? () => openCard(t.id) : undefined}
              dayKey={key}
              onOpenDetail={() => openCard(t.id)}
              hStyle={planStyle(t.id)}
              colorHex={planHex(t)}
              withCheck={canCheck}
            />
            {canCheck && (
              <SlotCheck
                {...blockGeometry({ ...(t as TimeBlockTask), segment: crosses ? seg : null }, key, false)}
                hStyle={planStyle(t.id)}
                done={done}
                label={
                  event
                    ? record
                      ? tr('weekCalendar.eventUnrecord')
                      : tr('weekCalendar.eventToRecord')
                    : t.completed
                      ? tr('taskItem.markIncomplete')
                      : hasStarted(seg.startTime) && !record
                        ? tr('weekCalendar.todoDoneAsPlanned')
                        : tr('taskItem.markComplete')
                }
                onCheck={() => {
                  if (!event) return checkTodoOnTimeline(t, key, seg, limitMin, record)
                  if (record) return deleteTask(record.id)
                  // 途中で押したら今まで（#638）。ラベルはカードの「記録にする」と同じく予定のラベル
                  const times = checkRecordTimes(seg, limitMin)
                  const { timeLogTagPresets } = useTaskStore.getState()
                  const label = logLabelFromTask(t, timeLogTagPresets, logCategoryColors)
                  addTimeLog(t.title, key, times.startTime, times.endTime, label.tags, undefined, null, label.color, t.id)
                }}
              />
            )}
          </div>
        )
      })}
      {shownLogs.map((t) => {
        const merged = mergedPlanOf.get(t.id)
        return (
          <div className="group/slot" key={`${t.id}::${key}`} style={{ opacity: movingTaskId === t.id ? 0.3 : 1 }}>
            <TimeBlock
              task={t as TimeBlockTask}
              dayKey={key}
              planned={merged?.planned}
              withCheck={!!merged}
              isLog
              sleep={isSleepTask(t)}
              hStyle={logStyle(t.id)}
              colorHex={recordHex(t, logCategoryColors)}
              onPointerDown={(e) => {
                // 日をまたぐ記録は、この列に描いている区間を端の元の値にする（記録全体の時刻だと 1 日ぶん長くなる）
                const seg = logSegmentClockOnDay(t, key) ?? { startTime: t.startTime!, endTime: t.endTime! }
                handleBlockPointerDown(e, t.id, key, seg.startTime, seg.endTime, gridRef.current, {
                  startTime: t.startTime!,
                  endTime: t.endTime!,
                  kind: 'log',
                  dueDate: t.dueDate,
                  endDate: t.endDate,
                })
              }}
              onOpenDetail={() => openCard(t.id, undefined, mergedLinks.get(t.id))}
            />
            {merged && (
              <SlotCheck
                {...blockGeometry(t as TimeBlockTask, key, true)}
                hStyle={logStyle(t.id)}
                done
                label={merged.label}
                onCheck={merged.uncheck}
              />
            )}
          </div>
        )
      })}
      {runningLog && (
        // 動かせない・開かない（タイマーは下の浮いている欄で直す・止める）
        <div data-running-log className="pointer-events-none">
          <TimeBlock
            task={runningLog as TimeBlockTask}
            dayKey={key}
            isLog
            running
            hStyle={logStyle(RUNNING_LOG_ID)}
            colorHex={recordHex(runningLog, logCategoryColors)}
            onPointerDown={() => {}}
            onOpenDetail={() => {}}
          />
        </div>
      )}
      {daySleepSlots.map(({ id, wakeDate, plan, seg, recordId }) => {
        // ✓ は起きる時刻を過ぎてから（寝ている間に先の時刻まで睡眠にしない）。もう一度押すとその朝の睡眠を外す（「元に戻す」付き）
        const done = !!recordId
        const woke = limitMin === null ? wakeDate <= key : wakeDate < key || (wakeDate === key && timeToMinutes(plan.wake) <= limitMin)
        return (
          // 習慣の枠と同じく、動かしている間は元の枠を薄く
          <div className="group/slot" key={id} style={{ opacity: movingTaskId === id ? 0.3 : 1 }}>
            <TimeBlock
              task={{ id, title: t('sleep.title'), startTime: plan.bed, endTime: plan.wake, completed: done, segment: seg }}
              dayKey={key}
              hStyle={planStyle(id)}
              colorHex=""
              sleep
              // 動かす・伸ばすとその朝だけの時刻になる（#660）。日をまたぐ枠は、日をまたぐ記録と同じく 1 つの睡眠として動く
              onPointerDown={(evt) => {
                const span = sleepPlanSpan(wakeDate, plan)
                handleBlockPointerDown(evt, id, key, seg.startTime, seg.endTime, gridRef.current, {
                  startTime: plan.bed,
                  endTime: plan.wake,
                  kind: 'log',
                  dueDate: span.dueDate,
                  endDate: span.endDate,
                })
              }}
              onOpenDetail={() => openSleepCard(id)}
              withCheck={done || woke}
            />
            {(done || woke) && (
              <SlotCheck
                {...blockGeometry({ id, title: '', startTime: seg.startTime, endTime: seg.endTime, completed: false }, key, false)}
                hStyle={planStyle(id)}
                done={done}
                label={done ? t('weekCalendar.sleepUndo') : t('weekCalendar.sleepAsPlanned')}
                onCheck={() =>
                  recordId
                    ? deleteTasks([recordId], { key: 'undo.sleepDeleted', params: { day: df.shortDateWeekday(wakeDate) } })
                    : logSleep(wakeDate, plan.bed, plan.wake)
                }
              />
            )}
          </div>
        )
      })}
      {dayHabitSlots.map(({ habit, slot, slotDate, seg, crossesDay, foreignZone, done }) => {
        if (mergedPlanIds.has(slot.id)) return null
        // 日をまたぐ枠は列ごとに区間しか描いていないので、済んだ枠と同じくドラッグでは動かさない（押すとカード）。
        // 今と違うタイムゾーンで過ごした日の枠も動かさない（前の日の時刻はそのタイムゾーンの時刻、#791）
        const fixed = done || crossesDay || foreignZone
        return (
          <div className="group/slot" key={slot.id} style={{ opacity: movingTaskId === slot.id ? 0.3 : 1 }}>
            <TimeBlock
              task={{ id: slot.id, title: slot.summary, startTime: slot.startTime, endTime: slot.endTime, completed: done, segment: seg }}
              dayKey={key}
              hStyle={planStyle(slot.id)}
              colorHex={habit.color}
              onPointerDown={(evt) => {
                // まだの枠は動かす・伸ばすと、その日だけの時間になる（済んだ枠は記録のほうを動かす）
                if (fixed) {
                  evt.preventDefault()
                  evt.stopPropagation()
                  return
                }
                handleBlockPointerDown(evt, slot.id, key, slot.startTime, slot.endTime, gridRef.current)
              }}
              // 動かせない枠は押すとそのままカード（まだの枠はドラッグの仕組みが押したと判断して開く）
              onTap={fixed ? () => openHabitCard(slot.id) : undefined}
              onOpenDetail={() => openHabitCard(slot.id)}
              withCheck={done || hasStarted(seg.startTime)}
            />
            {(done || hasStarted(seg.startTime)) && (
              // 習慣画面・今日画面と同じく、もう一度押すと外す（その日の記録も外れる）
              <SlotCheck
                {...blockGeometry(
                  { id: slot.id, title: slot.summary, startTime: seg.startTime, endTime: seg.endTime, completed: false },
                  key,
                  false,
                )}
                hStyle={planStyle(slot.id)}
                done={done}
                label={done ? t('weekCalendar.habitUndo') : t('weekCalendar.habitDoneAsPlanned')}
                onCheck={() => toggleHabitDate(habit.id, slotDate)}
              />
            )}
          </div>
        )
      })}
      {dayTimedEvents.map(({ e, seg }) => {
        if (mergedPlanIds.has(`event-${e.id}`)) return null
        // Google の予定も予定。✓ は始まってから出して記録にし、もう一度押すと記録を外す（#638）。時間が過ぎたらグレー。
        // やらなかった予定（#528）は薄く・取り消し線で、✓ は出さない
        const record = planRecordOn(dayLogs, e.summary, seg)
        const recorded = !!record
        const canCheck = (recorded || hasStarted(seg.startTime)) && !e.skipped
        // ドラッグで動かした時間は自分の時間になる（Google の予定は変えない、#625）。
        // 日をまたぐ予定は列ごとに区間しか描いていないので、ドラッグでは動かさない（押すとカードで直せる）
        const editable = canSetMyEventTime(e) && !googleEventCrossesDay(e)
        return (
          <div className="group/slot" key={`event-${e.id}`} style={{ opacity: movingTaskId === `event-${e.id}` ? 0.3 : 1 }}>
            <TimeBlock
              task={{
                id: `event-${e.id}`,
                title: e.summary,
                startTime: e.startTime!,
                endTime: e.endTime!,
                completed: recorded,
                segment: seg,
              }}
              dayKey={key}
              hStyle={planStyle(`event-${e.id}`)}
              colorHex={e.color ?? DEFAULT_GOOGLE_EVENT_HEX}
              onPointerDown={(evt) => {
                if (!editable) {
                  evt.preventDefault()
                  evt.stopPropagation()
                  return
                }
                // Google の予定も、アプリの予定と同じくドラッグで移動・長さ変更（自分の時間になる）
                googleDragRef.current = e
                handleBlockPointerDown(evt, `event-${e.id}`, key, e.startTime!, e.endTime!, gridRef.current)
              }}
              onTap={editable ? undefined : () => openGoogleCard(e.id)}
              onOpenDetail={() => openGoogleCard(e.id)}
              withCheck={canCheck}
              skipped={e.skipped}
            />
            {canCheck && (
              <SlotCheck
                {...blockGeometry(
                  { id: e.id, title: e.summary, startTime: seg.startTime, endTime: seg.endTime, completed: false },
                  key,
                  false,
                )}
                hStyle={planStyle(`event-${e.id}`)}
                done={recorded}
                label={recorded ? t('weekCalendar.eventUnrecord') : t('weekCalendar.eventToRecord')}
                onCheck={() => {
                  if (record) return deleteTask(record.id)
                  // 今より先までの予定は、今までの分だけ記録にする。日をまたぐ予定はこの日の区間（24:00 までは 0:00 終わり）
                  const times = checkRecordTimes(seg, limitMin)
                  // ラベルはアプリの予定と同じく予定の色から（ラベルの色なら そのラベル、違えば色だけ）
                  const label = logLabelFromTask(
                    { color: e.color ?? DEFAULT_GOOGLE_EVENT_HEX },
                    useTaskStore.getState().timeLogTagPresets,
                    logCategoryColors,
                  )
                  addTimeLog(e.summary, key, times.startTime, times.endTime, label.tags, undefined, null, label.color)
                }}
              />
            )}
          </div>
        )
      })}

      {dragPreview && !allDayMoveKey && !unscheduleHover && (
        <div
          className={`absolute ${previewClass(
            dragPreview.kind === 'create' ? activeCreateIntent : dayLogs.some((x) => x.id === dragPreview.taskId) ? 'log' : 'schedule',
            dragPreview.top,
          )} rounded-md pointer-events-none z-20
            ${
              dragPreview.kind === 'create'
                ? 'bg-accent-500/20 border-2 border-accent-500/60'
                : 'bg-accent-400/30 border-2 border-accent-500 shadow-lg'
            }`}
          style={{ top: dragPreview.top, height: dragPreview.height }}
        >
          <span className="text-[10px] text-accent-700 dark:text-accent-300 px-1.5 font-medium">{dragPreview.label}</span>
        </div>
      )}

      {dropPreview && !dropBlocked && (
        <div
          className={`absolute ${previewClass(dropLane, dropPreview.top)} rounded-md pointer-events-none z-20
                     bg-accent-500/20 border-2 border-accent-500/60 border-dashed`}
          style={{ top: dropPreview.top, height: dropPreview.height }}
        >
          <span className="text-[10px] text-accent-700 dark:text-accent-300 px-1.5 font-medium">{dropPreview.label}</span>
        </div>
      )}

      {popup && (
        <CreateGhost
          popup={popup}
          onAnchor={setCreateAnchorFromEl}
          laneClass={previewClass(popup.intent, (timeToMinutes(popup.startTime) / 60) * HOUR_HEIGHT)}
        />
      )}
    </div>
  )
})

/**
 * タイムラインの To-Do の ✓（「予定どおりやった」、#723）。予定・習慣・睡眠の ✓ と同じく記録も残す。
 * - 完了にするとき: 始まっていれば予定の時刻（途中なら今まで）の記録を作る。同じ題名で重なる記録がもうあれば作らない。
 *   完了の時刻は記録の終わり（過ぎた日の To-Do が今日へ移らない）。始まる前なら完了だけ
 * - 完了を外すとき: その記録（同じ題名で重なる記録）も外す
 * どちらも元に戻すは 1 回
 */
function checkTodoOnTimeline(
  t: Task,
  dateKey: string,
  seg: { startTime: string; endTime: string },
  limitMin: number | null,
  record: Task | undefined,
) {
  const store = useTaskStore.getState()
  store.asOneUndo(() => {
    if (t.completed) {
      store.toggleTask(t.id)
      if (record) store.deleteTask(record.id)
      return
    }
    const started = limitMin === null || timeToMinutes(seg.startTime) < limitMin
    if (!started || record) return store.toggleTask(t.id)
    const times = checkRecordTimes(seg, limitMin)
    const label = logLabelFromTask(t, store.timeLogTagPresets, store.logCategoryColors)
    store.addTimeLog(t.title, dateKey, times.startTime, times.endTime, label.tags, undefined, null, label.color, t.id)
    const endKey = endDateFor(dateKey, times.startTime, times.endTime)
    const end = Math.min(instantFromWall(endKey, times.endTime, appTimeZone()), Date.now())
    store.toggleTask(t.id, new Date(end).toISOString())
  })
}

/** 記録した予定と 1 つにまとめた記録のタイルの ✓（押すと予定の ✓ と同じく外す） */
type MergedCheck = { label: string; uncheck: () => void }
/** 1 つにまとめた記録のタイル（#724）: 元の予定の時刻と ✓ */
type MergedPlan = MergedCheck & { planId: string; planned: { startTime: string; endTime: string } }
