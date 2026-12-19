import { SelectionBar } from './ui/SelectionBar'
import { timelineSelectionIds, useTimelineSelection } from '../lib/timelineSelection'
import { wallMinutes } from '../lib/wallTime'
import { habitDurationMinutes, isPlacedPointHabitOn, parseHabitSlotId } from '../lib/habitSlots'
import { useState, useMemo, useRef, useCallback, useEffect } from 'react'
import { OverlaySuspense } from './ui/OverlaySuspense'
import { addDays } from 'date-fns'
import { useTaskStore } from '../store/taskStore'
import { useShownCalendarEvents } from '../hooks/useShownCalendarEvents'
import { timeToMinutes } from '../lib/timeGrid'
import { durationMinutesForTaskId } from '../lib/taskTimeRange'
import {
  applyBlockMove,
  applyBlockResize,
  applyGroupMove,
  blockSelectable,
  logLimitAt,
  nudgeBlockByKey,
  setHabitDayTimeFromSlot,
  unplaceHabitSlot,
} from '../lib/timelineBlockEdit'
import { canCopyOnDrop, isCopyModifierHeld, placeCopies, useCopyModifier } from '../lib/dragCopy'
import { useHotkey } from '../hooks/useHotkey'
import { SHORTCUTS } from '../lib/shortcuts'
import { useTimelineDrag, type BlockStop, type CreateIntent } from '../lib/useTimelineDrag'
import { useTimelineDrop, useTaskNativeDragActive } from '../lib/useTimelineDrop'
import {
  getCalendarItemDrag,
  isOverUnscheduleDrop,
  setCalendarItemDragActive,
  setUnscheduleHover,
  UNSCHEDULE_PATCH,
  useCalendarItemDrag,
} from '../lib/calendarItemDrag'
import { useGoogleCalendarEvents } from '../hooks/useGoogleCalendarEvents'
import type { CalendarEvent } from '../types/calendarEvent'
import { useNow } from '../hooks/useAppClock'
import { useIsDesktop } from '../hooks/useMediaQuery'
import { isEventTask, isLogTask, planKindOf, type Task } from '../types/task'
import { logLabelFromTask } from '../lib/logCategoryColors'
import { buildHabitRecordIndex } from '../lib/habitTiming'
import { QuickCreatePopover } from './lazyOverlays'
import { CalendarCards } from './calendar/CalendarCards'
import { appTodayKey, zonedNow } from '../lib/timeZone'
import { TimeGutter } from './timeline/TimeGutter'
import { useTimeGutterWidth } from '../hooks/useTimeGutterWidth'
import { ChevronLeftIcon, ChevronRightIcon, PlusIcon } from './icons'
import { shortcutTip } from '../lib/tooltip'
import { useTranslation } from 'react-i18next'
import { fromDateKey, toDateKey } from '../lib/dateKey'
import { shortDate } from '../lib/moveToast'
import { addClockMinutes, minutesToTime } from '../lib/clockTime'
import { useQuickAddAction } from '../lib/quickAddFocus'
import { openTaskDetail, openTaskMenu } from '../lib/overlays'
import { WeekDayHeader } from './calendar/WeekDayHeader'
import { WeekAllDayRow } from './calendar/WeekAllDayRow'
import { WeekDayColumn } from './calendar/WeekDayColumn'
import { WeekHabitRow } from './calendar/WeekHabitRow'
import { useWeekBuckets } from '../hooks/useWeekBuckets'
import { useStableRows } from '../hooks/useStableRows'
import { useHolidayName } from '../hooks/useHolidayName'
import { useWeekScrollPosition } from '../hooks/useWeekScrollPosition'
import { useCalendarCards, type MergedPlanLink } from '../hooks/useCalendarCards'
import { useWeekEdgeFlip } from '../hooks/useWeekEdgeFlip'
import { useSwipeNav } from '../hooks/useSwipeNav'
import { useTouchContextMenu } from '../hooks/useTouchContextMenu'
import { useDragEdgeScroll } from '../hooks/useDragEdgeScroll'
import { useHourHeight, usePinchHourHeight } from '../hooks/useHourHeight'
import { useWeekStartsOn } from '../hooks/useWeekStartsOn'
import { calendarWeekDays } from '../lib/weekStart'
import { useDayLoads } from '../hooks/useDayLoads'
import { canEditGoogleEvent } from '../lib/googleEventEdit'
import { timeRange } from '../lib/timeRange'

const NO_TASKS: Task[] = []
const NO_EVENTS: CalendarEvent[] = []

export function WeekCalendarView({
  anchor,
  selectedDateKey,
  onSelectDate,
  singleDay = false,
  threeDay = false,
  onNavigateWeek,
  onNavigateStrip,
}: {
  anchor: Date
  selectedDateKey?: string
  onSelectDate?: (dateKey: string) => void
  /** true のとき `selectedDateKey` の 1 日だけを描画し、曜日ヘッダーを出さない（「今日の計画」用） */
  singleDay?: boolean
  /** `anchor` から 3 日（スマホ幅の 3 日表示）。予定の列だけで、記録の列は出さない */
  threeDay?: boolean
  /** ドラッグ中に左右の端で止めたとき前後の週へめくる（未指定ならめくらない） */
  onNavigateWeek?: (dir: -1 | 1) => void
  /** スマホ幅で上の曜日の帯を横に払ったとき（1 日表示は前後の週へ） */
  onNavigateStrip?: (dir: -1 | 1) => void
}) {
  const { t } = useTranslation()
  const tasks = useTaskStore((s) => s.tasks)
  const lists = useTaskStore((s) => s.lists)
  const defaultBlockMinutes = useTaskStore((s) => s.defaultBlockMinutes)
  // やらなかった予定（#528）も薄く出す
  const calendarEvents = useShownCalendarEvents()
  /** つかんでいる Google の予定（週をめくって一覧から消えても動かせるよう、つかんだ時点のものを持つ） */
  const googleDragRef = useRef<CalendarEvent | null>(null)
  const updateTask = useTaskStore((s) => s.updateTask)
  const addTimeLog = useTaskStore((s) => s.addTimeLog)
  // 習慣の達成は記録だけで決まる。記録が変わらない変更（予定を動かすなど）では作り直さず、日の列（memo）を描き直さない
  const logRows = useStableRows(useMemo(() => tasks.filter(isLogTask), [tasks]))
  const habitIndex = useMemo(() => buildHabitRecordIndex(logRows), [logRows])
  // To‑Do の一覧と同じく、時間を決めた予定の ✓ は「完了＋記録」
  const dropLaneRef = useRef<CreateIntent>('schedule')
  const openDetail = openTaskDetail
  const isDesktop = useIsDesktop()
  const [allDayAddDate, setAllDayAddDate] = useState<string | null>(null)
  /** 終日の行で ToDo を別の日へドラッグ中に、落とし先の日を光らせる */
  const [allDayDragOver, setAllDayDragOver] = useState<string | null>(null)
  /** ToDo 一覧などから ToDo をドラッグしている間は、終日の行を空でも出して落とせるようにする */
  const taskDragActive = useTaskNativeDragActive()
  const { overUnschedule: unscheduleHover } = useCalendarItemDrag()
  const scrollRef = useRef<HTMLDivElement>(null)
  const keepScrollOnFlipRef = useRef(false)
  const gridRef = useRef<HTMLDivElement>(null)
  /** 横に払うと前後へ送る所（終日の行と時間の格子）と、曜日の帯 */
  const swipeBodyRef = useRef<HTMLDivElement>(null)
  const swipeStripRef = useRef<HTMLDivElement>(null)
  const rootRef = useRef<HTMLDivElement>(null)

  /** 上の帯に並べる日（週。3 日表示はその 3 日） */
  const weekStartsOn = useWeekStartsOn()
  const days = useMemo(() => {
    if (threeDay) return [0, 1, 2].map((i) => addDays(anchor, i))
    return calendarWeekDays(anchor, weekStartsOn)
  }, [anchor, threeDay, weekStartsOn])

  const todayKey = appTodayKey()
  const focusKey = selectedDateKey ?? todayKey
  /** 見出しに出す各日の空きと置いた To-Do（過ぎた日は出さない。1 日だけの表示は見出しが無いので作らない） */
  const dayLoads = useDayLoads(singleDay ? [] : days.map((d) => toDateKey(d)).filter((key) => key >= todayKey))
  const gridDays = useMemo(() => {
    if ((isDesktop && !singleDay) || threeDay) return days
    const hit = days.find((d) => toDateKey(d) === focusKey)
    return [hit ?? days[0]!]
  }, [isDesktop, singleDay, threeDay, days, focusKey])
  /** 時間バーの他のタイムゾーンの時刻は、表示している最初の日で計算する */
  const gridKey0 = toDateKey(gridDays[0]!)
  const gutterWidth = useTimeGutterWidth()
  const gridColsClass = gridDays.length === 7 ? 'grid-cols-7' : gridDays.length === 3 ? 'grid-cols-3' : 'grid-cols-1'
  const hourHeight = useHourHeight()
  const gridHeight = hourHeight * 24
  /** 予定（左）と 記録（右）の 2 列（今日・週とも。3 日表示は狭いので予定だけ）。押した・落とした列で作るものが決まる */
  const splitLanes = !threeDay
  // 日の列（memo）に渡すので、描くたびに作り直さない
  const laneAt = useCallback(
    (clientX: number, el: HTMLElement): CreateIntent => {
      if (!splitLanes) return 'schedule'
      const rect = el.getBoundingClientRect()
      return clientX >= rect.left + rect.width / 2 ? 'log' : 'schedule'
    },
    [splitLanes],
  )
  const laneClass = useCallback(
    (lane: CreateIntent | null | undefined) =>
      !splitLanes ? 'left-0.5 right-0.5' : lane === 'log' ? 'left-[calc(50%+2px)] right-0.5' : 'left-0.5 right-[calc(50%+2px)]',
    [splitLanes],
  )
  const [dropLane, setDropLane] = useState<CreateIntent>('schedule')
  const [dropBlocked, setDropBlocked] = useState(false)
  /** 記録は今より先には作れない。その日の記録に使える最後の分（null は制限なし＝過去の日） */
  const now = useNow()
  const logLimitMin = useMemo(() => logLimitAt(now), [now])
  const logLimitRef = useRef(logLimitMin)
  // eslint-disable-next-line react-hooks/refs -- ドラッグの終わりで今の制限を読むため、描画のたびに入れ替える
  logLimitRef.current = logLimitMin

  const { allDayByDate, timedByDate, timeLogsByDate, eventsByDate, timedEventsByDate, dueByDate, movedByDate } = useWeekBuckets(
    tasks,
    lists,
    calendarEvents,
    days,
  )
  const fetchRange = useMemo(() => {
    const ws = new Date(days[0]!)
    const we = new Date(days[days.length - 1]!)
    we.setHours(23, 59, 59)
    return { ws, we }
  }, [days])
  useGoogleCalendarEvents(fetchRange.ws, fetchRange.we)

  useWeekScrollPosition({ scrollRef, keepScrollOnFlipRef, anchor, days, singleDay })

  const getRelativeY = useCallback((clientY: number, dateKey: string) => {
    if (!gridRef.current) return 0
    const cols = gridRef.current.querySelectorAll<HTMLElement>('[data-datekey]')
    for (const col of cols) {
      if (col.dataset.datekey === dateKey) {
        const rect = col.getBoundingClientRect()
        return Math.max(0, Math.min(clientY - rect.top, rect.height))
      }
    }
    return 0
  }, [])

  const getDateKeyFromX = useCallback((clientX: number): string | null => {
    if (!gridRef.current) return null
    const cols = gridRef.current.querySelectorAll<HTMLElement>('[data-datekey]')
    for (const col of cols) {
      const rect = col.getBoundingClientRect()
      if (clientX >= rect.left && clientX <= rect.right) {
        return col.dataset.datekey ?? null
      }
    }
    return null
  }, [])

  const cards = useCalendarCards(gridRef)
  const {
    setEventCard,
    openCard,
    setGoogleCard,
    openGoogleCard,
    openHabitCard,
    openHabitMenu,
    openSleepCard,
    createAnchor,
    setCreateAnchorFromEl,
  } = cards

  // 日ごとの列の、記録と 1 つのタイルにまとめた予定（記録の id → 予定。列が描くたびに知らせる、#727）
  const mergedPlansRef = useRef(new Map<string, ReadonlyMap<string, MergedPlanLink>>())
  const registerMergedPlans = useCallback((dateKey: string, plans: ReadonlyMap<string, MergedPlanLink>) => {
    mergedPlansRef.current.set(dateKey, plans)
  }, [])
  const mergedPlanOf = useCallback((recordId: string): MergedPlanLink | undefined => {
    for (const day of mergedPlansRef.current.values()) {
      const link = day.get(recordId)
      if (link) return link
    }
    return undefined
  }, [])
  /** ブロックを押したとき: 習慣の枠・Google の予定・予定と記録のカード（まとめたタイルは記録のカードから予定へ進める） */
  const openBlockCard = useCallback(
    (id: string) => {
      if (parseHabitSlotId(id)) openHabitCard(id)
      else if (openSleepCard(id)) return
      else if (id.startsWith('event-')) openGoogleCard(id.slice('event-'.length))
      else openCard(id, undefined, mergedPlanOf(id))
    },
    [openCard, openGoogleCard, openHabitCard, openSleepCard, mergedPlanOf],
  )

  // ref だけを読むので作り直さない（フックの中の useCallback が描くたびに作り直されないように）
  const onMoveDone = useCallback(
    (taskId: string, dateKey: string, startTime: string, endTime: string, from: { dateKey: string; startTime: string }) => {
      // 選んだタイルの 1 つを動かしたら、選んだ全部を同じだけずらす（#786。⌥ の複製は 1 つだけ）
      const selected = timelineSelectionIds()
      if (selected.length > 1 && selected.includes(taskId) && !isCopyModifierHeld()) {
        applyGroupMove(selected, wallMinutes(dateKey, startTime) - wallMinutes(from.dateKey, from.startTime))
        return
      }
      applyBlockMove(taskId, dateKey, startTime, endTime, {
        logLimit: logLimitRef.current,
        googleEvent: googleDragRef.current,
        copy: isCopyModifierHeld(),
      })
    },
    [],
  )
  const onResizeDone = useCallback((taskId: string, startTime: string, endTime: string, dateKey: string) => {
    applyBlockResize(taskId, startTime, endTime, dateKey, { logLimit: logLimitRef.current, googleEvent: googleDragRef.current })
  }, [])
  /**
   * 右クリック・タッチの長押しのメニュー。習慣の枠は習慣の画面と同じメニュー、予定・To-Do は完了 / 未完了・コピーだけ、
   * 書き込める Google の予定はコピーだけ（ほかはカードと編集画面）。記録・書き込めない Google の予定には出さない。出したときだけ true
   */
  const openBlockMenu = useCallback(
    (blockId: string, x: number, y: number): boolean => {
      // 記録と 1 つにまとめたタイルは、予定のメニュー（記録にはメニューが無い。予定のタイルは描いていない）
      const id = mergedPlanOf(blockId)?.planId ?? blockId
      if (openHabitMenu(id, x, y)) return true
      // 睡眠の予定の枠はメニューの代わりにカード（同じ操作がカードにある）
      if (openSleepCard(id)) return true
      if (id.startsWith('event-')) {
        const s = useTaskStore.getState()
        const event = s.calendarEvents.find((e) => e.id === id.slice('event-'.length))
        if (!event || !canEditGoogleEvent(event, s.googleCanWrite)) return false
        setEventCard(null)
        setGoogleCard(null)
        openTaskMenu({ kind: 'google', x, y, eventId: event.id, brief: true })
        return true
      }
      const task = useTaskStore.getState().tasks.find((t) => t.id === id)
      if (!task || isLogTask(task)) return false
      setEventCard(null)
      setGoogleCard(null)
      openTaskMenu({ kind: 'event', x, y, taskId: id, brief: true })
      return true
    },
    [openHabitMenu, openSleepCard, setEventCard, setGoogleCard, mergedPlanOf],
  )
  // タッチの長押し: メニューを出せないもの（記録・書き込めない Google の予定）は押したときと同じカード
  const onBlockLongPress = useCallback(
    (id: string, x: number, y: number) => {
      if (!openBlockMenu(id, x, y)) openBlockCard(id)
    },
    [openBlockMenu, openBlockCard],
  )
  // 日ごとの列のブロックの上下（列が描くたびに知らせる）。動かす・伸び縮みさせる端を、同じ列のブロックの境目で止める
  const blockStopsRef = useRef(new Map<string, Record<CreateIntent, BlockStop[]>>())
  const registerBlockStops = useCallback((dateKey: string, stops: Record<CreateIntent, BlockStop[]>) => {
    blockStopsRef.current.set(dateKey, stops)
  }, [])
  const getBlockStops = useCallback((dateKey: string, taskId: string): BlockStop[] => {
    const day = blockStopsRef.current.get(dateKey)
    if (!day) return []
    // 記録は記録の列、ほかは予定の列のブロックで止める
    const isLog = [...blockStopsRef.current.values()].some((d) => d.log.some((b) => b.id === taskId))
    return day[isLog ? 'log' : 'schedule'].filter((b) => b.id !== taskId)
  }, [])
  // タイルの選択（#786）: 選んでいる間はタップで付け外し、長押し・Shift / ⌘＋クリックで選び始める
  const selectedBlockIds = useTimelineSelection((s) => s.ids)
  const toggleBlockSelected = useTimelineSelection((s) => s.toggle)
  const clearBlockSelection = useTimelineSelection((s) => s.clear)
  const onBlockTap = useCallback(
    (id: string) => {
      if (timelineSelectionIds().length > 0 && blockSelectable(id)) toggleBlockSelected(id)
      else openBlockCard(id)
    },
    [openBlockCard, toggleBlockSelected],
  )
  const onBlockSelectToggle = useCallback(
    (id: string) => {
      if (!blockSelectable(id)) return false
      toggleBlockSelected(id)
      return true
    },
    [toggleBlockSelected],
  )
  // 長押しは選ぶ（まとめて動かせるタイル）。選べないもの（記録・習慣・睡眠の枠など）は今までどおりメニュー・カード
  const onBlockLongPressOrSelect = useCallback(
    (id: string, x: number, y: number) => {
      if (blockSelectable(id)) {
        if (!timelineSelectionIds().includes(id)) toggleBlockSelected(id)
        return
      }
      onBlockLongPress(id, x, y)
    },
    [onBlockLongPress, toggleBlockSelected],
  )
  // 画面を離れたら選択を外す
  useEffect(() => clearBlockSelection, [clearBlockSelection])
  useHotkey('Escape', () => clearBlockSelection(), { scope: 'global', enabled: selectedBlockIds.length > 0 })
  const timelineDrag = useTimelineDrag({
    getRelativeY,
    getDateKeyFromX,
    onMoveDone,
    onResizeDone,
    onBlockTap,
    clickCreateMinutes: defaultBlockMinutes,
    onBlockLongPress: onBlockLongPressOrSelect,
    getBlockStops,
    onBlockSelectToggle,
  })
  // Tab で止めたブロック: Alt+↑↓ で 15 分ずつ動かし、Alt+Shift+↑↓ で終わりを伸び縮み（ドラッグと同じ決まり・元に戻せる）。
  // カードを開いているときはカードのほうで受ける（層が開いていると 'global' は効かない）
  useHotkey([...SHORTCUTS.nudgeBlock.hotkeys, ...SHORTCUTS.resizeBlock.hotkeys], (e) => {
    const active = document.activeElement
    const block = active instanceof HTMLElement && rootRef.current?.contains(active) ? active.closest<HTMLElement>('[data-block-id]') : null
    const id = block?.dataset.blockId
    if (!id || timelineDrag.drag) return false
    const column = block.closest<HTMLElement>('[data-datekey]')?.dataset.datekey
    if (nudgeBlockByKey(id, e)) {
      // 動いたブロックは描き直しで別の要素・別の日の列になることがあるので、同じブロックにフォーカスを戻す
      requestAnimationFrame(() => {
        const root = rootRef.current
        if (!root) return
        const sel = `[data-block-id="${CSS.escape(id)}"]`
        const next = root.querySelector<HTMLElement>(`[data-datekey="${column}"] ${sel}`) ?? root.querySelector<HTMLElement>(sel)
        if (next && document.activeElement !== next) next.focus()
      })
    }
    // 動かせなかった（日の端・今より先・書き換えられない予定）ときもキーは使ったことにする（格子がスクロールしない）
  })
  // タッチで持ち上げている間は縦スクロールを止め（指で動かす）、上下の端に寄せたら送る
  useEffect(() => {
    const el = scrollRef.current
    if (!el) return
    const hold = (e: TouchEvent) => {
      if (timelineDrag.touchLiftedRef.current && e.cancelable) e.preventDefault()
    }
    el.addEventListener('touchmove', hold, { passive: false })
    return () => el.removeEventListener('touchmove', hold)
  }, [timelineDrag.touchLiftedRef])
  useDragEdgeScroll(scrollRef, timelineDrag.touchLifted, timelineDrag.repoint)
  // 2 本指でつまむと 1 時間の高さが変わる（ブラウザの拡大は止めてある）
  usePinchHourHeight(scrollRef, timelineDrag.handlePointerCancel)

  // 落とすときにだけ読む。tasks に依存させると、変更のたびに列（memo）に渡す落とす処理が変わる
  const getTaskDuration = useCallback((taskId: string): number | null => {
    // 習慣はいつもの長さ（範囲・1 回の目標）。時刻ひとつ・時間なしは既定の予定の長さ
    const habitSlot = parseHabitSlotId(taskId)
    if (habitSlot) {
      const habit = useTaskStore.getState().habits.find((h) => h.id === habitSlot.habitId)
      return habit ? habitDurationMinutes(habit, habitSlot.dateKey) : null
    }
    return durationMinutesForTaskId(useTaskStore.getState().tasks, taskId)
  }, [])

  /** 時刻つきの予定を時間グリッドより上（終日の行）へ持っていったときの落とし先の日 */
  const [allDayMoveKey, setAllDayMoveKey] = useState<string | null>(null)
  /** 格子に置いた時刻ひとつの習慣の枠を、習慣の段（格子より上）へ持っていったときの日。離すとチップに戻す */
  const [habitRowMoveKey, setHabitRowMoveKey] = useState<string | null>(null)
  const { activeEdge, setEdgeDir, edgeDirAt } = useWeekEdgeFlip({
    onNavigateWeek,
    gridDays,
    gridRef,
    scrollRef,
    keepScrollOnFlipRef,
    timelineDrag,
    taskDragActive,
  })

  // スマホ幅は横に払って前後へ（PC 幅は ‹ › とキー）。予定をつかんでいる間は払いとみなさない
  const swipeBlocked = () => (!!timelineDrag.drag && timelineDrag.didMove.current) || timelineDrag.touchLiftedRef.current
  // タッチは予定の長押しで右クリックと同じメニュー。持ち上げられる予定は持ち上げに任せ、動かさずに離したらメニュー（空き時間の長押しは扱わない）
  useTouchContextMenu(rootRef, (target) => !target.closest('[data-block-id],[data-touch-menu]') || timelineDrag.touchPressRef.current)
  useSwipeNav(swipeBodyRef, !isDesktop && !singleDay ? onNavigateWeek : undefined, swipeBlocked)
  useSwipeNav(swipeStripRef, !isDesktop && !singleDay && gridDays.length === 1 ? onNavigateStrip : undefined)

  const endMoveExtras = () => {
    setAllDayMoveKey(null)
    setHabitRowMoveKey(null)
    setEdgeDir(null)
    setCalendarItemDragActive(false)
  }
  const handleGridPointerMove = (e: React.PointerEvent) => {
    timelineDrag.handlePointerMove(e)
    const d = timelineDrag.drag
    if (!d || d.kind !== 'move' || !timelineDrag.didMove.current) return
    setEdgeDir(edgeDirAt(e.clientX, e.clientY))
    const habitSlot = parseHabitSlotId(d.taskId)
    if (habitSlot) {
      // 習慣の枠は、格子に置いた時刻ひとつの習慣だけ習慣の段へ戻せる（どの日の上でもその枠の日のチップに戻す）。
      // スマホは空の段を出さないので、戻すのは長押しメニューだけ
      const habit = useTaskStore.getState().habits.find((h) => h.id === habitSlot.habitId)
      const gridTop = scrollRef.current?.getBoundingClientRect().top ?? 0
      const back = isDesktop && !singleDay && !!habit && isPlacedPointHabitOn(habit, habitSlot.dateKey) && e.clientY < gridTop
      setHabitRowMoveKey(back ? habitSlot.dateKey : null)
      return
    }
    // 記録は「やったこと」なので終日・ToDo には戻さない
    const task = tasks.find((x) => x.id === d.taskId)
    if (!task || isLogTask(task)) return
    // 今あるブロックを動かすときは「計測開始」「To-Do に戻す」の帯を出さない（格子に重なり、動かしすぎると誤って効く）。
    // 開いている To-Do の置き場に落とせば To-Do に戻る（置き場は前から出ているので画面は動かない）。計測はカード・メニューから
    setCalendarItemDragActive(true, { fromGrid: true })
    const gridTop = scrollRef.current?.getBoundingClientRect().top ?? 0
    if (e.clientY < gridTop && !singleDay) {
      setAllDayMoveKey(getDateKeyFromX(e.clientX))
      setUnscheduleHover(false)
    } else {
      setAllDayMoveKey(null)
      // 予定は To-Do の置き場に戻さない（日時の無い予定はどこにも出ない）
      setUnscheduleHover(!isEventTask(task) && isOverUnscheduleDrop(e.clientX, e.clientY))
    }
  }
  const handleGridPointerUp = () => {
    const d = timelineDrag.drag
    const toUnschedule = getCalendarItemDrag().overUnschedule
    if (d?.kind === 'move' && timelineDrag.didMove.current && habitRowMoveKey) {
      unplaceHabitSlot(d.taskId)
      timelineDrag.handlePointerCancel()
    } else if (d?.kind === 'move' && timelineDrag.didMove.current && (allDayMoveKey || toUnschedule)) {
      const task = useTaskStore.getState().tasks.find((x) => x.id === d.taskId)
      if (task && !isLogTask(task) && allDayMoveKey && isCopyModifierHeld()) {
        // ⌥ を押して終日の行へ = その日の終日に複製を置く（元はそのまま）
        placeCopies([task.id], () => ({ scheduledDate: allDayMoveKey, startTime: null, endTime: null }))
      } else if (task && !isLogTask(task) && (allDayMoveKey || !isEventTask(task))) {
        updateTask(
          d.taskId,
          allDayMoveKey ? { scheduledDate: allDayMoveKey, startTime: null, endTime: null } : UNSCHEDULE_PATCH,
          allDayMoveKey
            ? { key: 'undo.blockToAllDay', params: { title: task.title, date: shortDate(allDayMoveKey) } }
            : { key: 'undo.blockUnscheduled', params: { title: task.title } },
        )
      }
      timelineDrag.handlePointerCancel()
    } else {
      timelineDrag.handlePointerUp()
    }
    endMoveExtras()
  }
  const handleGridPointerCancel = () => {
    timelineDrag.handlePointerCancel()
    endMoveExtras()
  }

  // 列（memo）に渡す落とす処理が描くたびに変わらないよう、作り直さない（読むのはストアと ref だけ）
  const onDrop = useCallback(
    (taskId: string, dateKey: string, startTime: string, endTime: string) => {
      // 記録の列は今より先に置けない（終わりは今で切る）。置けなければ null
      const clampToLogLimit = () => {
        const limit = logLimitRef.current(dateKey)
        if (limit === null) return endTime
        if (timeToMinutes(startTime) >= limit) return null
        return timeToMinutes(endTime) > limit || endTime <= startTime ? minutesToTime(limit) : endTime
      }
      // 習慣（習慣の段のチップ・今日の計画の行）: その日の格子にだけ置ける（ほかの日には置かない）。
      // 予定の列はその日だけその時間の枠、記録の列はその時間にやった記録にして達成
      const habitSlot = parseHabitSlotId(taskId)
      if (habitSlot) {
        if (habitSlot.dateKey !== dateKey) return
        if (dropLaneRef.current === 'log') {
          const end = clampToLogLimit()
          if (end !== null) useTaskStore.getState().recordHabitAt(habitSlot.habitId, dateKey, startTime, end)
        } else setHabitDayTimeFromSlot(habitSlot, startTime, endTime)
        return
      }
      if (dropLaneRef.current === 'log') {
        // 記録の列に落とした = その時間にやった（今より先は不可）。記録だけ作り、To-Do は途中までのこともあるので完了にするか聞く
        const task = useTaskStore.getState().tasks.find((x) => x.id === taskId)
        if (!task) return
        const end = clampToLogLimit()
        if (end === null) return
        endTime = end
        const { timeLogTagPresets, logCategoryColors } = useTaskStore.getState()
        const label = logLabelFromTask(task, timeLogTagPresets, logCategoryColors)
        addTimeLog(task.title, dateKey, startTime, endTime, label.tags, undefined, null, label.color, task.id)
        useTaskStore.getState().askComplete(taskId)
        return
      }
      const task = useTaskStore.getState().tasks.find((x) => x.id === taskId)
      if (!task) return
      updateTask(
        taskId,
        { scheduledDate: dateKey, startTime, endTime, kind: planKindOf(task) },
        { key: 'undo.blockPlaced', params: { title: task.title, date: shortDate(dateKey), time: timeRange(startTime, endTime) } },
      )
    },
    [addTimeLog, updateTask],
  )
  const timelineDrop = useTimelineDrop({ getRelativeY, getTaskDuration, onDrop })

  /** 選んでいる日（表示に無ければ最初の日）の次の正時で作成カードを開く（Google カレンダーと同じ） */
  const openCreateAtNextHour = () => {
    if (timelineDrag.popup) return
    const baseKey = gridDays.some((d) => toDateKey(d) === focusKey) ? focusKey : gridKey0
    // 23 時台なら翌日の 0:00（Google と同じ。翌日が見えていなければその日の 23:00）。長さは既定の予定の長さ（0 時をまたいでよい、#800）
    const nextHour = zonedNow().getHours() + 1
    const nextDayKey = toDateKey(addDays(fromDateKey(baseKey), 1))
    const toNextDay = nextHour >= 24 && gridDays.some((d) => toDateKey(d) === nextDayKey)
    const dateKey = toNextDay ? nextDayKey : baseKey
    const startMin = toNextDay ? 0 : Math.min(nextHour, 23) * 60
    const startTime = minutesToTime(startMin)
    timelineDrag.openPopup({ dateKey, startTime, endTime: addClockMinutes(startTime, defaultBlockMinutes), intent: 'schedule' })
    // 見えていない時間なら、作る枠が見える所まで送る
    const el = scrollRef.current
    const y = (startMin / 60) * hourHeight
    if (el && (y < el.scrollTop || y + hourHeight > el.scrollTop + el.clientHeight)) el.scrollTop = Math.max(0, y - hourHeight)
  }
  // C / ⌘N も同じ（今日の計画は自分の追加欄があるので、そちらに任せる）
  useQuickAddAction(singleDay ? null : openCreateAtNextHour)

  /** 祝日の名前は終日の行に出す（今日の計画は自分の見出しがあるので出さない） */
  const holidayNameOf = useHolidayName()
  const holidayName = singleDay ? () => null : holidayNameOf
  const hasAnyAllDay = useMemo(() => {
    return gridDays.some((d) => {
      const key = toDateKey(d)
      // 1 日表示では終日タスクは左のリストに出るので、外部の終日予定だけを数える
      const taskCount = singleDay ? 0 : (allDayByDate.get(key)?.length ?? 0) + (dueByDate.get(key)?.length ?? 0)
      const eventCount = (eventsByDate.get(key) ?? []).filter((e) => e.isAllDay).length
      return taskCount + eventCount > 0 || (!singleDay && holidayNameOf(key) !== null)
    })
  }, [gridDays, singleDay, allDayByDate, eventsByDate, dueByDate, holidayNameOf])

  const { dragPreview, activeCreateIntent, popup } = timelineDrag
  // ⌥ を押しながら動かしている間は複製になるので、元は薄くせずその場に残す（カーソルもコピーの形）
  const copyHeld = useCopyModifier()
  const copying = copyHeld && timelineDrag.drag?.kind === 'move' && canCopyOnDrop(timelineDrag.drag.taskId)
  const movingTaskId = copying ? null : timelineDrag.movingTaskId
  /** 動かしている予定がこの日の列にあるか（ある列にだけ渡し、つかむ・離すときに全部の列を描き直さない） */
  const movingIn = (key: string): string | null => {
    const id = movingTaskId
    if (!id) return null
    if (id.startsWith('event-')) return timedEventsByDate.get(key)?.some((e) => `event-${e.id}` === id) ? id : null
    const slot = parseHabitSlotId(id)
    if (slot) return slot.dateKey === key ? id : null
    const has = (rows: Task[] | undefined) => rows?.some((t) => t.id === id) ?? false
    return has(timedByDate.get(key)) || (splitLanes && has(timeLogsByDate.get(key))) ? id : null
  }
  const { dropPreview } = timelineDrop
  /** 日の列（memo）に渡すもの。その日だけの行・枠は下で列ごとに渡す */
  const columnProps = {
    gridDays,
    singleDay,
    selectedDateKey,
    onSelectDate,
    habitIndex,
    splitLanes,
    laneAt,
    laneClass,
    logLimitMin,
    getRelativeY,
    gridRef,
    popupOpen: popup !== null,
    handleCreatePointerDown: timelineDrag.handleCreatePointerDown,
    handleBlockPointerDown: timelineDrag.handleBlockPointerDown,
    openPopup: timelineDrag.openPopup,
    registerBlockStops,
    registerMergedPlans,
    handleDragEnter: timelineDrop.handleDragEnter,
    handleDragOver: timelineDrop.handleDragOver,
    handleDragLeave: timelineDrop.handleDragLeave,
    handleDropEvent: timelineDrop.handleDropEvent,
    dropLane,
    setDropLane,
    dropBlocked,
    setDropBlocked,
    dropLaneRef,
    googleDragRef,
    // 習慣の段へ持っていっている間も、格子の行き先の影は出さない
    allDayMoveKey: allDayMoveKey ?? habitRowMoveKey,
    unscheduleHover,
    openCard,
    openGoogleCard,
    openHabitCard,
    openSleepCard,
    setCreateAnchorFromEl,
  }

  return (
    <div
      ref={rootRef}
      className="flex min-h-0 min-w-0 flex-1 flex-row"
      // タイルの外（空いた時間・見出し）を押したら選択を外す（#786）
      onPointerDownCapture={(e) => {
        if (selectedBlockIds.length > 0 && !(e.target as Element).closest?.('[data-block-id]')) clearBlockSelection()
      }}
      onContextMenu={(e) => {
        const id = (e.target as Element).closest?.('[data-block-id]')?.getAttribute('data-block-id')
        if (id && openBlockMenu(id, e.clientX, e.clientY)) e.preventDefault()
      }}
    >
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <div ref={swipeStripRef} className="flex-shrink-0">
          <WeekDayHeader
            singleDay={singleDay}
            days={days}
            gridDays={gridDays}
            gridKey0={gridKey0}
            gutterWidth={gutterWidth}
            selectedDateKey={selectedDateKey}
            onSelectDate={onSelectDate}
            setAllDayAddDate={setAllDayAddDate}
            dayLoads={dayLoads}
          />
        </div>

        <div ref={swipeBodyRef} className="flex min-h-0 flex-1 flex-col">
          {(hasAnyAllDay || allDayAddDate || allDayMoveKey || (taskDragActive && !singleDay)) && (
            <WeekAllDayRow
              gridDays={gridDays}
              singleDay={singleDay}
              gutterWidth={gutterWidth}
              gridColsClass={gridColsClass}
              allDayByDate={allDayByDate}
              dueByDate={dueByDate}
              eventsByDate={eventsByDate}
              holidayName={holidayName}
              allDayDragOver={allDayDragOver}
              setAllDayDragOver={setAllDayDragOver}
              allDayMoveKey={allDayMoveKey}
              allDayAddDate={allDayAddDate}
              setAllDayAddDate={setAllDayAddDate}
              openGoogleCard={openGoogleCard}
              openCard={openCard}
            />
          )}
          {/* 今日の計画の 1 日表示では習慣は左の一覧に出るので出さない */}
          {!singleDay && (
            <WeekHabitRow
              gridDays={gridDays}
              gutterWidth={gutterWidth}
              gridColsClass={gridColsClass}
              habitIndex={habitIndex}
              logLimitMin={logLimitMin}
              openHabitCard={openHabitCard}
              openHabitMenu={openHabitMenu}
              dropKey={habitRowMoveKey}
              keepEmpty={isDesktop}
            />
          )}

          <div className="relative flex min-h-0 flex-1 flex-col">
            {/* 予定を作る見える道（空き時間を押す・引くのと同じ作成カードを、次の正時で開く） */}
            {!popup && (
              <button
                type="button"
                onClick={openCreateAtNextHour}
                className="timer-lift absolute bottom-3 right-3 z-20 flex h-12 w-12 items-center justify-center rounded-full bg-accent-600 text-on-accent shadow-lg transition-[background-color,scale] hover:bg-accent-700 active:scale-95 md:h-10 md:w-10"
                {...shortcutTip(t('calendarHub.create'), singleDay ? undefined : 'create')}
                aria-label={t('calendarHub.create')}
              >
                <PlusIcon className="h-5 w-5" />
              </button>
            )}
            {activeEdge && (
              <div
                className={`pointer-events-none absolute inset-y-0 z-30 flex w-10 items-center justify-center bg-accent-500/10
              ${activeEdge < 0 ? 'left-0' : 'right-0'}`}
                aria-hidden
              >
                {activeEdge < 0 ? (
                  <ChevronLeftIcon className="h-5 w-5 text-accent-600 dark:text-accent-300" />
                ) : (
                  <ChevronRightIcon className="h-5 w-5 text-accent-600 dark:text-accent-300" />
                )}
              </div>
            )}
            <div
              ref={scrollRef}
              className="flex-1 overflow-y-auto overflow-x-hidden px-2"
              onDragOver={(e) => {
                if (taskDragActive) setEdgeDir(edgeDirAt(e.clientX, e.clientY))
              }}
              onDragLeave={(e) => {
                if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setEdgeDir(null)
              }}
              onDropCapture={() => setEdgeDir(null)}
            >
              <div className="flex" style={{ height: gridHeight }}>
                <TimeGutter dateKey={gridKey0} />

                <div
                  ref={gridRef}
                  className={`flex-1 grid relative ${gridColsClass} ${copying && timelineDrag.didMove.current ? 'copy-drag' : ''}`}
                  onPointerMove={handleGridPointerMove}
                  onPointerUp={handleGridPointerUp}
                  onPointerCancel={handleGridPointerCancel}
                >
                  {gridDays.map((day) => {
                    const key = toDateKey(day)
                    return (
                      <WeekDayColumn
                        key={key}
                        day={day}
                        {...columnProps}
                        dayTimed={timedByDate.get(key) ?? NO_TASKS}
                        dayLogs={splitLanes ? (timeLogsByDate.get(key) ?? NO_TASKS) : NO_TASKS}
                        dayMoved={movedByDate.get(key) ?? NO_TASKS}
                        timedEvents={timedEventsByDate.get(key) ?? NO_EVENTS}
                        movingTaskId={movingIn(key)}
                        dragPreview={dragPreview?.dateKey === key ? dragPreview : null}
                        activeCreateIntent={dragPreview?.dateKey === key ? activeCreateIntent : null}
                        popup={popup?.dateKey === key ? popup : null}
                        dropPreview={dropPreview?.dateKey === key ? dropPreview : null}
                      />
                    )
                  })}
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* 読めなかったら、遅れて読むカード（予定・Google の予定・習慣の枠・睡眠の予定の枠・作成）を閉じる */}
      <OverlaySuspense
        onLoadFailed={() => {
          cards.closeCard()
          cards.closeGoogleCard()
          cards.closeHabitCard()
          cards.closeSleepCard()
          timelineDrag.dismissPopup()
        }}
      >
        <CalendarCards cards={cards} />
        {timelineDrag.popup && createAnchor && (
          <QuickCreatePopover
            anchor={createAnchor}
            dateKey={timelineDrag.popup.dateKey}
            startTime={timelineDrag.popup.startTime}
            endTime={timelineDrag.popup.endTime}
            asLog={timelineDrag.popup.intent === 'log'}
            onTimesChange={timelineDrag.setPopupTimes}
            onDateChange={(key) => {
              timelineDrag.setPopupDate(key)
              // 見ている週・日の外なら、その日へ移る（仮の枠と同じ列にカードを付ける）
              if (!gridDays.some((d) => toDateKey(d) === key)) onSelectDate?.(key)
            }}
            onClose={timelineDrag.dismissPopup}
            onCreated={(id, more) => {
              timelineDrag.dismissPopup()
              if (more) openDetail(id)
            }}
          />
        )}
      </OverlaySuspense>
      {/* タイルを選んでいる間: 件数と外す ×。選んだうちの 1 つを動かすと全部が動く（#786） */}
      <SelectionBar selectedIds={new Set(selectedBlockIds)} onClear={clearBlockSelection} menu={false} />
    </div>
  )
}
