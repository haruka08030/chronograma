import { useEffect, useMemo, useRef, useState } from 'react'
import { useDismiss } from '../../hooks/useDismiss'
import { anchoredCardClass } from '../ui/surface'
import { useTranslation } from 'react-i18next'
import { useTaskStore, INBOX_LIST_ID } from '../../store/taskStore'
import { displayListName } from '../../lib/displayListName'
import { unplannedListIds } from '../../lib/listKind'
import { categoryHex, colorVars, logLabelFromTask, type LogLabel } from '../../lib/logCategoryColors'
import { planColorForTitle, planTitleSuggestions } from '../../lib/eventSuggestions'
import { templateEndInDay, templatesMatching, templateTimeLabel, type EventTemplate } from '../../lib/eventTemplates'
import { foldTitle } from '../../lib/logCategory'
import { chipClass } from '../ui/chipClass'
import type { LogSuggestion } from '../../lib/logSuggestions'
import { isAnchoredSheet, useAnchoredCard, type AnchorRect } from './anchoredCard'
import { TimeLogTagField } from '../TimeLogTagField'
import { LogTitleInput } from '../LogTitleInput'
import { useLogDraft } from '../../hooks/useLogDraft'
import { addGoogleEvent } from '../../lib/googleEventEdit'
import { inferEventDestination } from '../../lib/eventDestination'
import { googleSkipKey } from '../../lib/googleSkip'
import { calendarColorHex, DEFAULT_GOOGLE_EVENT_HEX } from '../../lib/googleColors'
import { PRIMARY_CALENDAR, writableCalendars } from '../../lib/googleCalendars'
import { appTimeZone, gmtLabel, zoneCityName, zoneLongName, zoneOptionLabel } from '../../lib/timeZone'
import { timesPatchFromZone } from '../../lib/taskTimeZone'
import { TimeZonePicker } from '../TimeZonePicker'
import { ClockIcon, CloseIcon } from '../icons'
import { buttonClass } from '../ui/buttonClass'
import { PillToggle } from '../ui/PillToggle'
import { isCancelEscape, isModKey, isSubmitEnter } from '../../lib/keyboard'
import { shortcutTip, tip } from '../../lib/tooltip'
import { iconButtonClass } from '../ui/iconButtonClass'
import { addTaskFromQuickText } from '../../lib/quickAddTask'
import { useDateFormat } from '../../hooks/useDateFormat'
import { minutesToTime, toMinutes } from '../../lib/clockTime'
import { TimeRangeFields } from '../TimeRangeFields'
import { DueDatePopover } from '../DueDatePopover'
import { fieldClass } from '../ui/fieldClass'
import { compareByOrder } from '../../lib/orderCompare'
import { todosForSlot } from '../../lib/slotFitTodo'
import { useEstimateScale } from '../../hooks/useEstimateScale'
import { scaledEstimateText } from '../../lib/scaledEstimateText'
import { menuDateHint } from '../../lib/menuDateHint'
import { toastTitle } from '../../lib/undoWindow'
import { MENU_ROW_HOVER, MENU_ROW_PRESS } from '../ui/surface'
import { RecentLogChips } from '../RecentLogChips'
import { useExitGhost } from '../../hooks/useExitGhost'
import { habitsMatchingTitle } from '../../lib/habitSuggest'
import { buildHabitRecordIndex } from '../../lib/habitTiming'
import { isLogTask, type Recurrence, type Task } from '../../types/task'
import { placeHabitAt } from '../../lib/timelineBlockEdit'
import { timeRange } from '../../lib/timeRange'

/** 枠に入る To-Do を出す数 */
const FIT_LIMIT = 3
const WIDTH = 340
let lastListId: string = INBOX_LIST_ID
/** リストの欄で Google のカレンダーを選んだとき（予定だけ。Google の予定として作る）。後ろにカレンダー ID */
const GOOGLE_TARGET = '__google__:'
/** 「◯◯を置く」の文の中で題名の入る所の目印 */
const FIT_TITLE = '\u0001'

/** 作るもの（Google カレンダーのクイック作成の「予定 / タスク」と同じ切り替え）と、予定を Google に作るか・どのカレンダーか。端末に覚える */
type QuickCreateChoice = { kind: 'todo' | 'event'; eventToGoogle: boolean; googleCalendarId?: string }
const CHOICE_KEY = 'chronograma-quick-create-v1'

function readChoice(): QuickCreateChoice {
  try {
    const raw = JSON.parse(globalThis.localStorage?.getItem(CHOICE_KEY) ?? 'null') as Partial<QuickCreateChoice> | null
    return {
      kind: raw?.kind === 'event' ? 'event' : 'todo',
      eventToGoogle: raw?.eventToGoogle === true,
      ...(typeof raw?.googleCalendarId === 'string' ? { googleCalendarId: raw.googleCalendarId } : {}),
    }
  } catch {
    return { kind: 'todo', eventToGoogle: false }
  }
}

function saveChoice(choice: QuickCreateChoice) {
  try {
    globalThis.localStorage?.setItem(CHOICE_KEY, JSON.stringify(choice))
  } catch {
    /* 覚えられなくても今回の作成はできる */
  }
}

const TITLE_INPUT =
  'w-full border-b-2 border-zinc-200 bg-transparent pb-1.5 text-lg text-zinc-900 outline-none transition-colors placeholder:text-zinc-400 focus:border-accent-500 dark:border-zinc-600 dark:text-zinc-100'

/**
 * 空き時間をクリック / ドラッグしたときの作成カード（Google カレンダーのクイック作成相当）。
 * 上で To-Do（完了の丸つき）か予定（バイト・授業など。完了の丸なし）かを選び、タイトルとリストだけ決めて保存。
 * Google とつないで書き込めるときは、予定のリストの欄に「Google カレンダー」も並ぶ（Google の予定として作る）。
 * リストを選んだ予定はアプリの中だけ（Google には送らない）。予定の名前を打つと、前のその名前の予定から作成先を先に選ぶ
 * （`inferEventDestination`。自分で選び直したら、その名前を打っている間は変えない）。
 * 選んだもの（To-Do / 予定、予定を Google に作るか）は次に開いたときも同じ（名前から分からないときの作成先）。
 * 日時を押すと開始・終了の時刻欄になり、その場で分単位に直せる（Google と同じ。仮の枠も動く）。
 * 細かい設定は「その他のオプション」で作ってから詳細を開く。外側クリック・Esc は破棄（Google と同じ）。
 * `asLog`（「今日」の記録の列）では、リストの代わりに分類を選んで記録として保存する。
 */
export function QuickCreatePopover({
  anchor,
  dateKey,
  startTime,
  endTime,
  asLog = false,
  onTimesChange,
  onDateChange,
  onClose,
  onCreated,
}: {
  anchor: AnchorRect
  dateKey: string
  startTime: string
  endTime: string
  asLog?: boolean
  /** 時刻欄で直したとき（開始・終了の両方） */
  onTimesChange: (startTime: string, endTime: string) => void
  /** 日付を変えたとき（仮の枠もその日へ動く） */
  onDateChange?: (dateKey: string) => void
  onClose: () => void
  /** 作成後。`openDetail` が true なら詳細を開く */
  onCreated: (taskId: string, openDetail: boolean) => void
}) {
  const { t, i18n } = useTranslation()
  const lists = useTaskStore((s) => s.lists)
  const updateTask = useTaskStore((s) => s.updateTask)
  const addTimeLog = useTaskStore((s) => s.addTimeLog)
  // 記録の列では、名前を打つと推定したラベルを先に選び、過去の記録を候補に出す
  const { title, category, taskId, habitId, color, setTitle, setLabel, pick } = useLogDraft({ infer: asLog })
  const googleWritable = useTaskStore((s) => s.googleConnected && s.googleCanWrite)
  const [choice, setChoice] = useState<QuickCreateChoice>(readChoice)
  const asEvent = !asLog && choice.kind === 'event'
  const tasks = useTaskStore((s) => s.tasks)
  const calendarEvents = useTaskStore((s) => s.calendarEvents)
  const skipNames = useTaskStore((s) => s.addons.googleSkip)
  // 自分で作成先を選んだときの名前（その名前の間は名前から選び直さない）
  const nameKey = googleSkipKey(title)
  const [pickedFor, setPickedFor] = useState<string | null>(null)
  const inferred = useMemo(
    () => (asEvent && pickedFor !== nameKey ? inferEventDestination(title, tasks, calendarEvents, skipNames) : null),
    [asEvent, pickedFor, nameKey, title, tasks, calendarEvents, skipNames],
  )
  const inferredGoogle = inferred?.kind === 'google' && googleWritable
  const toGoogle = asEvent && googleWritable && (inferred ? inferredGoogle : choice.eventToGoogle)
  // 作れるカレンダー（書き込めるもの。一覧をまだ取っていなければ primary だけ）。名前から分かればその予定のカレンダー、無ければ前に選んだもの
  const googleCalendars = useTaskStore((s) => s.googleCalendars)
  const googleTargets = useMemo(() => writableCalendars(googleCalendars), [googleCalendars])
  const canTarget = (id: string | undefined): id is string => !!id && (id === PRIMARY_CALENDAR || googleTargets.some((c) => c.id === id))
  const wantedCalendar = inferred?.kind === 'google' ? inferred.calendarId : choice.googleCalendarId
  const googleCalendarId = canTarget(wantedCalendar) ? wantedCalendar : PRIMARY_CALENDAR
  const googleTarget = googleTargets.find((c) => c.id === googleCalendarId)
  // 予定・To-Do の名前の候補と、同じ名前の一番新しいものの色（ラベル）。自分でラベルを選んだらそちらのまま（#704）
  const presets = useTaskStore((s) => s.timeLogTagPresets)
  const labelColors = useTaskStore((s) => s.logCategoryColors)
  const planKind = asEvent ? 'event' : 'todo'
  // よく入れる予定（#311）。予定のときだけ、書く前はチップで、打ったら名前の候補の先頭に出す。選ぶと時刻・ラベルも入る
  const eventTemplates = useTaskStore((s) => s.eventTemplates)
  const templateHits = useMemo(() => (asEvent ? templatesMatching(eventTemplates, title) : []), [asEvent, eventTemplates, title])
  const planSuggestions = useMemo<LogSuggestion[] | undefined>(() => {
    if (asLog) return undefined
    const toSuggestion = (p: { title: string; color: string | null }): LogSuggestion => {
      const label = logLabelFromTask(p, presets, labelColors)
      return { title: p.title, category: label.tags[0] ?? null, color: label.color, typicalMinutes: null, source: 'log' }
    }
    const fromTemplates = title.trim() ? templateHits.map(toSuggestion) : []
    const seen = new Set(fromTemplates.map((x) => foldTitle(x.title)))
    const rest = planTitleSuggestions(planKind, title, tasks, calendarEvents)
      .filter((p) => !seen.has(foldTitle(p.title)))
      .map(toSuggestion)
    return [...fromTemplates, ...rest].slice(0, Math.max(3, fromTemplates.length))
  }, [asLog, planKind, title, tasks, calendarEvents, presets, labelColors, templateHits])
  const autoColor = useMemo(
    () => (asLog ? null : planColorForTitle(planKind, title, tasks, calendarEvents)),
    [asLog, planKind, title, tasks, calendarEvents],
  )
  const [chosenLabel, setChosenLabel] = useState<LogLabel | null>(null)
  const planLabel = chosenLabel ?? logLabelFromTask({ color: autoColor }, presets, labelColors)
  const planHex = planLabel.tags[0] ? categoryHex(planLabel.tags[0], labelColors) : planLabel.color
  /** よく入れる予定を選んだとき: 名前・時刻（この日のまま）・ラベル */
  const applyTemplate = (tpl: EventTemplate) => {
    setTitle(tpl.title)
    onTimesChange(tpl.startTime, templateEndInDay(tpl.endTime))
    setChosenLabel(logLabelFromTask({ color: tpl.color }, presets, labelColors))
    inputRef.current?.focus()
  }
  const [editingTime, setEditingTime] = useState(false)
  /** 時間を決めない（その日の時間未定・Google の終日として作る、#801）。外すと前の時刻に戻る */
  const [noTime, setNoTime] = useState(false)
  /** 時間を決めない何日もの予定の終わりの日（文化祭・旅行、#802）。null は 1 日 */
  const [endDay, setEndDay] = useState<string | null>(null)
  /** To-Do の繰り返し（詳細の繰り返しと同じ値、#801） */
  const [repeat, setRepeat] = useState<Recurrence['type'] | 'none'>('none')
  /** 別のタイムゾーンで作る（Google と同じく、時刻の数字はそのままでそのタイムゾーンの時刻になる）。記録はいつも手元の時刻 */
  const [zone, setZone] = useState<string | null>(null)
  const excludedListIds = useMemo(() => unplannedListIds(lists), [lists])
  const plannable = useMemo(() => [...lists].filter((l) => !excludedListIds.has(l.id)).sort(compareByOrder), [lists, excludedListIds])
  const slotStart = toMinutes(startTime) ?? 0
  // 日をまたぐ枠（23:00〜1:00）も長さは正（#799）
  const slotMinutes = ((toMinutes(endTime) ?? 0) - slotStart + 1440) % 1440 || 1440
  // 枠に入る To-Do を 1 件だけ（記録の列では出さない。書き始めたら消す）
  // 入るかどうか・置く長さは見積もりのくせを掛けた長さ（#742）
  const scale = useEstimateScale()
  const fits = useMemo(
    () => (asLog ? [] : todosForSlot(tasks, dateKey, slotMinutes, excludedListIds, { limit: FIT_LIMIT, scale })),
    [asLog, tasks, dateKey, slotMinutes, excludedListIds, scale],
  )
  const showFit = fits.length > 0 && title.trim() === ''
  // 題名に名前の合う習慣（選ぶと予定は作らず、その日の習慣の枠をこの時間に置く。決めた曜日以外の日は「この日もやる」日）
  const habits = useTaskStore((s) => s.habits)
  const habitRecords = useMemo(() => buildHabitRecordIndex(tasks.filter(isLogTask)), [tasks])
  const habitMatches = useMemo(
    () => (asLog ? [] : habitsMatchingTitle(habits, title, dateKey, habitRecords)),
    [asLog, habits, title, dateKey, habitRecords],
  )
  const [pickedListId, setListId] = useState(() => (plannable.some((l) => l.id === lastListId) ? lastListId : INBOX_LIST_ID))
  // 名前からアプリの予定と分かったら、その予定のリスト（選べないリストなら今のまま）
  const inferredList = inferred?.kind === 'app' ? inferred.listId : null
  const listId = inferredList && plannable.some((l) => l.id === inferredList) ? inferredList : pickedListId
  const ref = useRef<HTMLDivElement>(null)
  const exitRef = useExitGhost(ref)
  const inputRef = useRef<HTMLInputElement>(null)

  useDismiss({ open: true, onClose, inside: [ref], swallow: isAnchoredSheet })
  useEffect(() => {
    inputRef.current?.focus()
  }, [])

  const save = (openDetail: boolean) => {
    if (asLog) {
      // 空欄なら分類名で記録（記録の入力はどこでも同じ規則）
      const name = title.trim() || category.trim() || t('quickCreate.untitled')
      const id = addTimeLog(
        name,
        dateKey,
        startTime,
        endTime,
        category.trim() ? [category.trim()] : [],
        undefined,
        undefined,
        color,
        taskId,
        habitId,
      )
      onCreated(id, openDetail)
      return
    }
    const name = title.trim() || t('quickCreate.untitled')
    saveChoice(choice)
    const lastDay = noTime && endDay && endDay > dateKey ? endDay : null
    if (toGoogle) {
      void addGoogleEvent(
        name,
        noTime
          ? { date: dateKey, endDate: lastDay, startTime: null, endTime: null }
          : { date: dateKey, startTime, endTime, timeZone: zone },
        undefined,
        googleCalendarId,
      )
      onClose()
      return
    }
    // 題名はクイック追加と同じに読む。ドラッグした日・時間帯は「書かなかったときの既定値」で、
    // 「明日」「16時」のように書いたらそちらが勝つ（書いたのはドラッグのあとなので、より新しい意図）。
    // 「金曜まで」は締切だけ付き、予定はドラッグした枠のまま。`@リスト` は選んだリストより優先
    let id: string | undefined
    // 作成とタイムゾーンの書き直しは 1 回の取り消しで戻す
    useTaskStore.getState().asOneUndo(() => {
      id = addTaskFromQuickText(name, {
        defaultListId: listId,
        currentListId: listId,
        defaultDate: dateKey,
        defaultTime: noTime ? undefined : { startTime, endTime },
        kind: asEvent ? 'event' : undefined,
        color: planHex ?? undefined,
      })
      if (!id) return
      // 時間を決めない何日もの予定・繰り返し（カードで選んだもの）
      const made = useTaskStore.getState().tasks.find((x) => x.id === id)
      if (lastDay && made?.scheduledDate && !made.startTime) updateTask(id, { endDate: lastDay })
      if (repeat !== 'none' && !asEvent && made && !made.recurrence) {
        const base = made.dueDate ? {} : { baseDate: made.scheduledDate ?? dateKey }
        updateTask(id, {
          recurrence: { type: repeat, interval: 1, ...base },
          ...(made.scheduledDate || made.dueDate ? {} : { scheduledDate: dateKey }),
        })
      }
      const created = useTaskStore.getState().tasks.find((x) => x.id === id)
      if (!id || noTime || !zone || !created?.scheduledDate || !created.startTime || !created.endTime) return
      // 別のタイムゾーンで作るときは、書いた（またはドラッグした）時刻をそのタイムゾーンの時刻として読む
      const times = { scheduledDate: created.scheduledDate, startTime: created.startTime, endTime: created.endTime }
      updateTask(id, {
        ...timesPatchFromZone({ ...times, kind: created.kind, dueDate: created.dueDate, dueTime: null, endDate: null }, {}, zone),
        timeZone: zone,
      })
    })
    if (!id) return
    lastListId = pickedListId
    onCreated(id, openDetail)
  }

  const placeFit = (fit: Task) => {
    const minutes = scale(fit).minutes
    if (!minutes) return
    // 日をまたぐ枠では翌日の時刻になる（#799）
    const end = minutesToTime((slotStart + minutes) % (24 * 60))
    updateTask(
      fit.id,
      { scheduledDate: dateKey, startTime, endTime: end },
      t('undo.timeSet', { title: toastTitle(fit.title), time: timeRange(startTime, end) }),
    )
    onClose()
  }

  const placeHabit = (habitId: string) => {
    placeHabitAt(habitId, dateKey, startTime, endTime)
    onClose()
  }
  const habitText = t('quickCreate.habit', { title: FIT_TITLE }).split(FIT_TITLE)

  // 題名だけ切り詰めるので、文の前後（言語で語順が違う）を分けて出す
  const fitText = (fit: Task) =>
    t('quickCreate.fit', {
      title: FIT_TITLE,
      meta: fit.dueDate
        ? t('quickCreate.fitMetaDue', {
            length: scaledEstimateText(t, fit.estimateMinutes ?? 0, scale(fit)),
            due: menuDateHint([{ date: fit.dueDate, time: fit.dueTime }], i18n.resolvedLanguage),
          })
        : scaledEstimateText(t, fit.estimateMinutes ?? 0, scale(fit)),
    }).split(FIT_TITLE)

  const onTitleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (isSubmitEnter(e)) {
      e.preventDefault()
      // ⌘/Ctrl+Enter は「その他のオプション」と同じ（保存して詳細へ。Google の予定は詳細が無いのでふつうに保存）
      if (isModKey(e)) e.stopPropagation()
      save(isModKey(e) && !toGoogle)
    }
  }

  const df = useDateFormat()
  const { style, sheet } = useAnchoredCard(ref, anchor, WIDTH)
  const listColor = toGoogle
    ? (calendarColorHex(googleTarget?.color, googleTarget?.colorId) ?? DEFAULT_GOOGLE_EVENT_HEX)
    : (plannable.find((l) => l.id === listId)?.color ?? '#7986CB')

  return (
    // eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions -- ダイアログの中のキー（Esc で閉じる）をまとめて受ける
    <div
      ref={exitRef}
      role="dialog"
      aria-label={asLog ? t('quickCreate.logAria') : t('quickCreate.aria')}
      className={`${anchoredCardClass(sheet)} p-4`}
      style={style}
      onKeyDown={(e) => {
        // 時刻欄が自分で使った Esc（打ちかけの取り消し）ではカードを閉じない
        if (isCancelEscape(e) && !e.defaultPrevented) onClose()
      }}
    >
      {/* 上の行: 「予定 / To-Do」と、ほかのカードと同じ右上の × */}
      <div className="-mr-2 -mt-2 mb-2 flex items-center justify-between gap-2">
        {!asLog ? (
          // Google と同じく「予定 / To-Do」。予定には完了の丸が付かない
          <PillToggle
            ariaLabel={t('quickCreate.kind')}
            options={[
              { value: 'event', label: t('quickCreate.kindEvent') },
              { value: 'todo', label: t('quickCreate.kindTodo') },
            ]}
            value={choice.kind}
            onChange={(kind) => {
              setChoice((c) => ({ ...c, kind }))
              inputRef.current?.focus()
            }}
          />
        ) : (
          <span />
        )}
        <button
          type="button"
          onClick={onClose}
          className={iconButtonClass()}
          aria-label={t('common.close')}
          {...shortcutTip(t('common.close'), 'close')}
        >
          <CloseIcon className="h-4 w-4" />
        </button>
      </div>
      {asLog ? (
        <LogTitleInput
          inputRef={inputRef}
          value={title}
          onChange={setTitle}
          onPick={pick}
          when={{ dateKey, start: startTime, end: endTime }}
          // 書く前の候補は下の 1 タップで記録するチップに任せる
          emptySuggestions={false}
          onKeyDown={onTitleKeyDown}
          placeholder={t('quickCreate.logPlaceholder')}
          className={TITLE_INPUT}
        />
      ) : (
        // 打つと前の同じ種類（予定 / To-Do）の名前を候補に出す。選ぶと名前が入り、その色（ラベル）が下の欄に付く
        <LogTitleInput
          inputRef={inputRef}
          value={title}
          onChange={setTitle}
          onPick={(s) => {
            const tpl = asEvent ? eventTemplates.find((x) => x.title === s.title) : undefined
            if (tpl) applyTemplate(tpl)
            else setTitle(s.title)
          }}
          suggestions={planSuggestions}
          emptySuggestions={false}
          onKeyDown={onTitleKeyDown}
          placeholder={t('quickCreate.titlePlaceholder')}
          className={TITLE_INPUT}
        />
      )}
      {asLog && title.trim() === '' && (
        // 書く前に、よく記録するものから 1 タップでこの時間を埋める（今日の画面の締めにあった記録の無い時間の埋め方）
        <RecentLogChips
          className="mt-2"
          when={{ dateKey, start: startTime, end: endTime }}
          ariaLabel={(name) => t('planner.gapRecordAs', { title: name, start: startTime, end: endTime })}
          onPick={(r) => {
            addTimeLog(
              r.title,
              dateKey,
              startTime,
              endTime,
              r.category ? [r.category] : [],
              undefined,
              undefined,
              r.color,
              r.taskId,
              r.habitId,
            )
            onClose()
          }}
        />
      )}
      {asEvent && title.trim() === '' && templateHits.length > 0 && (
        // 書く前は、よく入れる予定から 1 タップで名前・時刻・ラベルを入れる（保存は自分で）
        <div className="mt-2 flex flex-wrap items-center gap-1.5" role="group" aria-label={t('eventTemplates.title')}>
          {templateHits.map((tpl) => (
            <button
              key={tpl.id}
              type="button"
              onClick={() => applyTemplate(tpl)}
              className={chipClass({ variant: 'outline', size: 'md' }, 'min-h-9 max-w-[14rem] gap-1.5 md:min-h-7')}
            >
              <span
                aria-hidden
                className={`${tpl.color ? 'gc-dot' : 'gc-dot-none'} h-2 w-2 shrink-0 rounded-full`}
                style={tpl.color ? colorVars(tpl.color) : undefined}
              />
              <span className="truncate">{tpl.title}</span>
              <span className="shrink-0 tabular-nums text-zinc-400">{templateTimeLabel(tpl, t('common.timeRangeSeparator'))}</span>
            </button>
          ))}
        </div>
      )}
      {habitMatches.map((h) => (
        <button
          key={h.id}
          type="button"
          onClick={() => placeHabit(h.id)}
          className={`-mx-1.5 mt-1.5 flex w-[calc(100%+0.75rem)] min-w-0 items-center gap-1.5 rounded-md px-1.5 py-1 text-left text-sm text-zinc-600 transition-colors dark:text-zinc-300 ${MENU_ROW_HOVER} ${MENU_ROW_PRESS}`}
        >
          <span className="gc-dot h-2 w-2 shrink-0 rounded-full" style={colorVars(h.color)} aria-hidden />
          <span className="flex min-w-0 items-center">
            <span className="shrink-0 whitespace-pre">{habitText[0]}</span>
            <span className="min-w-0 truncate font-medium text-zinc-800 dark:text-zinc-100">{h.title}</span>
            <span className="shrink-0 whitespace-pre">{habitText[1]}</span>
          </span>
        </button>
      ))}
      {showFit &&
        // 既にある To-Do を枠の開始に見積もりの長さで置く（締切の近い順に 3 件まで、#741）
        fits.map((fit) => {
          const text = fitText(fit)
          return (
            <button
              key={fit.id}
              type="button"
              onClick={() => placeFit(fit)}
              className={`-mx-1.5 mt-1.5 flex w-[calc(100%+0.75rem)] min-w-0 items-center rounded-md px-1.5 py-1 text-left text-sm text-zinc-600 transition-colors dark:text-zinc-300 ${MENU_ROW_HOVER} ${MENU_ROW_PRESS}`}
            >
              <span className="shrink-0 whitespace-pre">{text[0]}</span>
              <span className="min-w-0 truncate font-medium text-zinc-800 dark:text-zinc-100">
                {fit.title || t('quickCreate.untitled')}
              </span>
              <span className="shrink-0 whitespace-pre">{text[1]}</span>
            </button>
          )
        })}
      <div className={`mt-3 flex gap-2 text-sm text-zinc-600 dark:text-zinc-300 ${editingTime ? 'items-start' : 'items-center'}`}>
        <ClockIcon className={`h-4 w-4 shrink-0 text-zinc-400 ${editingTime ? 'mt-0.5' : ''}`} strokeWidth={1.75} />
        {editingTime ? (
          <div className="min-w-0">
            {onDateChange ? (
              // 日付も押して変えられる（Google のクイック作成と同じ。仮の枠もその日へ動く）
              <DueDatePopover
                kind="date"
                align="left"
                value={dateKey}
                onChange={(v) => v && v !== dateKey && onDateChange(v)}
                wrapperClassName="relative inline-block"
                trigger={({ open, toggle }) => (
                  <button
                    type="button"
                    aria-haspopup="dialog"
                    aria-expanded={open}
                    aria-label={t('quickCreate.changeDate', { date: df.monthDayWeekdayLong(dateKey) })}
                    onClick={toggle}
                    className={`-mx-1.5 rounded-md px-1.5 py-0.5 text-left transition-colors hover:bg-zinc-100 dark:hover:bg-zinc-700 ${open ? 'bg-zinc-100 dark:bg-zinc-700' : ''}`}
                  >
                    {df.monthDayWeekdayLong(dateKey)}
                  </button>
                )}
              />
            ) : (
              <p>{df.monthDayWeekdayLong(dateKey)}</p>
            )}
            {noTime ? (
              !asLog && (
                // 何日もの予定（文化祭・旅行）は終わりの日を足す（#802）
                <div className="mt-1.5 flex items-center gap-1.5">
                  <span className="text-zinc-400">{t('common.timeRangeSeparator')}</span>
                  <DueDatePopover
                    kind="scheduled"
                    align="left"
                    value={endDay}
                    min={dateKey}
                    onChange={(v) => setEndDay(v && v > dateKey ? v : null)}
                    wrapperClassName="relative inline-block"
                    trigger={({ open, toggle }) => (
                      <button
                        type="button"
                        aria-haspopup="dialog"
                        aria-expanded={open}
                        onClick={toggle}
                        className={`-mx-1.5 rounded-md px-1.5 py-0.5 text-left transition-colors hover:bg-zinc-100 dark:hover:bg-zinc-700 ${endDay ? '' : 'text-zinc-400'}`}
                      >
                        {endDay ? df.monthDayWeekdayLong(endDay) : t('quickCreate.addEndDay')}
                      </button>
                    )}
                  />
                </div>
              )
            ) : (
              <div className="mt-1.5">
                <TimeRangeFields
                  required
                  overnight
                  nextDayNote={!asLog}
                  startTime={startTime}
                  endTime={endTime}
                  onChange={(next) =>
                    next.startTime !== startTime
                      ? onTimesChange(next.startTime, next.endTime)
                      : // 終わりが開始より前なら翌日まで（日をまたぐ予定、#799）。同じ時刻だけは受け付けない
                        next.endTime !== startTime && onTimesChange(startTime, next.endTime)
                  }
                />
              </div>
            )}
            {!asLog && (
              // Google のクイック作成の「終日」「繰り返さない ▾」と同じ並び（#801）
              <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1.5">
                <label className="flex items-center gap-1.5">
                  <input
                    type="checkbox"
                    checked={noTime}
                    onChange={(e) => {
                      setNoTime(e.target.checked)
                      if (!e.target.checked) setEndDay(null)
                    }}
                    className="h-4 w-4 accent-accent-600"
                  />
                  {t('quickCreate.noTime')}
                </label>
                {!asEvent && (
                  <select
                    aria-label={t('taskDetail.recurrence')}
                    value={repeat}
                    onChange={(e) => setRepeat(e.target.value as Recurrence['type'] | 'none')}
                    className={fieldClass({ size: 'sm' })}
                  >
                    {(['none', 'daily', 'weekly', 'monthly', 'yearly'] as const).map((r) => (
                      <option key={r} value={r}>
                        {r === 'none' ? t('taskDetail.recurrenceNone') : t(`taskDetail.recurrenceIntervals.${r}`)}
                      </option>
                    ))}
                  </select>
                )}
              </div>
            )}
          </div>
        ) : (
          // Google のクイック作成と同じく、日時を押すと時刻を直せる
          <button
            type="button"
            onClick={() => setEditingTime(true)}
            className="-mx-1.5 min-w-0 rounded-md px-1.5 py-0.5 text-left transition-colors hover:bg-zinc-100 dark:hover:bg-zinc-700"
          >
            {df.monthDayWeekdayLong(dateKey)} · {timeRange(startTime, endTime)}
          </button>
        )}
        {!asLog && (
          <TimeZonePicker
            ariaLabel={t('timeZone.field')}
            value={zone}
            nullOption={t('timeZone.useApp', { zone: zoneLongName(appTimeZone(), i18n.resolvedLanguage) })}
            onChange={(tz) => setZone(tz && tz !== appTimeZone() ? tz : null)}
            trigger={({ open, toggle }) => (
              <button
                type="button"
                aria-haspopup="listbox"
                aria-expanded={open}
                aria-label={t('timeZone.field')}
                {...tip(zone ? zoneOptionLabel(zone, i18n.resolvedLanguage) : t('timeZone.field'))}
                onClick={toggle}
                className={`ml-auto shrink-0 rounded-md px-1.5 py-0.5 text-xs transition-colors hover:bg-zinc-100 dark:hover:bg-zinc-700 ${
                  zone ? 'text-zinc-700 dark:text-zinc-200' : 'text-zinc-400'
                }`}
              >
                {zone ? `${zoneCityName(zone)} (${gmtLabel(zone)})` : gmtLabel(appTimeZone())}
              </button>
            )}
          />
        )}
      </div>
      {asLog ? (
        <div className="mt-3">
          <TimeLogTagField value={category} color={color} onChange={setLabel} compact withChips />
        </div>
      ) : (
        <label className="mt-2 flex items-center gap-2 text-sm text-zinc-600 dark:text-zinc-300">
          <span className="gc-dot h-3 w-3 shrink-0 rounded-full" style={colorVars(listColor)} aria-hidden />
          <span className="sr-only">{t('quickCreate.list')}</span>
          <select
            value={toGoogle ? `${GOOGLE_TARGET}${googleCalendarId}` : listId}
            onChange={(e) => {
              const v = e.target.value
              const google = v.startsWith(GOOGLE_TARGET)
              // Google の予定のカレンダー選びと同じく、予定の作成先はリストの欄で選ぶ（To-Do のリスト選びでは変えない）
              if (asEvent) {
                setChoice((c) => ({
                  ...c,
                  eventToGoogle: google,
                  ...(google ? { googleCalendarId: v.slice(GOOGLE_TARGET.length) } : {}),
                }))
                setPickedFor(nameKey)
              }
              if (!google) setListId(v)
            }}
            className="min-w-0 flex-1 rounded-md bg-transparent py-1 outline-none hover:bg-zinc-50 dark:hover:bg-zinc-700"
          >
            {plannable.map((l) => (
              <option key={l.id} value={l.id}>
                {displayListName(l.id, l.name)}
              </option>
            ))}
            {asEvent &&
              googleWritable &&
              (googleTargets.length > 1 ? (
                // カレンダーが 2 つ以上あれば、Google と同じくカレンダーごとに選ぶ（選んだ後もリストと見分けられるよう「Google カレンダー · 名前」）
                googleTargets.map((c) => (
                  <option key={c.id} value={`${GOOGLE_TARGET}${c.id}`}>
                    {c.name ? t('googleEdit.destCalendar', { name: c.name }) : t('googleEdit.destGoogle')}
                  </option>
                ))
              ) : (
                <option value={`${GOOGLE_TARGET}${PRIMARY_CALENDAR}`}>{t('googleEdit.destGoogle')}</option>
              ))}
          </select>
        </label>
      )}
      {!asLog && !toGoogle && (
        // 色＝ラベル。名前から先に選んだものを、ここで選び直せる
        <div className="mt-2">
          <TimeLogTagField value={planLabel.tags[0] ?? ''} color={planLabel.color} onChange={setChosenLabel} compact />
        </div>
      )}
      <div className="mt-4 flex items-center justify-end gap-2">
        {!toGoogle && (
          <button
            type="button"
            onClick={() => save(true)}
            {...tip(t('quickAdd.expandHint'))}
            className={buttonClass({ variant: 'ghost', size: 'md' })}
          >
            {t('quickCreate.more')}
          </button>
        )}
        <button type="button" onClick={() => save(false)} className={buttonClass({ variant: 'primary', size: 'md' })}>
          {/* 記録を作るボタンはどこでも「記録する」 */}
          {asLog ? t('records.save') : t('common.save')}
        </button>
      </div>
    </div>
  )
}
