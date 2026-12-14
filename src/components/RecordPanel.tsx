import { pastLogRange } from '../lib/pastLogRange'
import { useMemo, useRef, useState } from 'react'
import { formatDuration } from '../lib/timeGrid'
import { useTranslation } from 'react-i18next'
import { shortcutTip, tip } from '../lib/tooltip'
import { useTaskStore } from '../store/taskStore'
import { frequentLogs, isUnlabeledLog } from '../lib/logCategory'
import { categoryHex, colorVars, recordLabelKey, recordLabelKeyHex } from '../lib/logCategoryColors'
import { recordLabelKeyText } from '../lib/todoColorLabels'
import { isActiveTask } from '../lib/taskLifecycle'
import { minutesOfLogOnCalendarDay } from '../lib/taskTimeRange'
import { minutesByRecordLabel } from '../lib/recordLabelMinutes'
import { TimeLogTagField } from './TimeLogTagField'
import { TimeRangeFields } from './TimeRangeFields'
import { zonedNow } from '../lib/timeZone'
import { ChevronRightIcon, PlayIcon, PlusIcon } from './icons'
import { buttonClass } from './ui/buttonClass'
import { isCancelEscape, isModKey, isSubmitEnter } from '../lib/keyboard'
import { openTaskDetail } from '../lib/overlays'
import { toDateKey } from '../lib/dateKey'
import { addClockMinutes, clockOf, minutesOfDay, minutesToTime, timeToMinutes } from '../lib/clockTime'
import { chipClass } from './ui/chipClass'
import { ERROR_TEXT } from './ui/textClass'
import { usePendingAction } from '../lib/pendingAction'
import { OPEN_LOG_LATER_ACTION } from '../lib/logLater'
import { unrecordedGapsOnDay } from '../lib/unrecordedGaps'
import { timeRange } from '../lib/timeRange'
import { useAppTodayKey, useNowMinutes } from '../hooks/useAppClock'
import { useAbsentOn } from '../hooks/useAbsentOn'
import { isLogTask } from '../types/task'
import { useIsCoarsePointer } from '../hooks/useMediaQuery'
import { useFocusBackOnClose } from '../hooks/useFocusBackOnClose'
import { LogTitleInput } from './LogTitleInput'
import { lazyNamed } from '../lib/lazyComponent'
import { OverlaySuspense } from './ui/OverlaySuspense'
import { useLogDraft } from '../hooks/useLogDraft'

/** ラベルなしの記録の一覧は凡例を押したときだけ出るので、起動時に読まない */
const UntaggedLogList = lazyNamed(() => import('./UntaggedLogList'), 'UntaggedLogList')

/** 「L」キーで今日画面の「記録する」を開くためのイベント */
/** 「l」で今日を開いて「記録する」を開く（`requestAction`） */
export const OPEN_TIMER_ACTION = 'open-timer'
/** 見出しの「記録なし」から「後から記録」を開く（直前の記録の終わり → 今） */

/** 後から記録の「長さで入れる」チップ（終了＝今、開始＝今−長さ） */
const LATER_LENGTHS_MIN = [30, 60, 120] as const
/** 後から記録の欄に並べる記録の無い時間の数（遅いほうから） */
const GAP_CHIPS = 4

/** スマホで帯を閉じている間に出す分類の数（残りは「ほか」） */
const MOBILE_BREAKDOWN_ROWS = 2

/** 今の時刻を 5 分単位に丸めた HH:MM */
function nowRounded(): string {
  const d = zonedNow()
  const m = Math.round(minutesOfDay(d) / 5) * 5
  return addClockMinutes('00:00', Math.min(m, 1435))
}

/**
 * 今日画面の「記録」ブロック（旧・記録画面を統合）。
 * 1. ラベル別の記録時間（色の帯＋凡例）— 振り返るとき（`reviewing`）で記録がある日だけ
 * 2. タイマー開始（よく使う記録はワンタップで再開）と「後から記録」— 今日だけ（過ぎた日はタイムラインの「記録なし」から）
 * 入力欄は押したときだけ開く。記録中は FloatingTimer に任せ、開始ボタンは隠す。
 */
export function RecordPanel({ dateKey, viewingToday, reviewing }: { dateKey: string; viewingToday: boolean; reviewing: boolean }) {
  const { t } = useTranslation()
  const coarse = useIsCoarsePointer()
  const tasks = useTaskStore((s) => s.tasks)
  const activeTimer = useTaskStore((s) => s.activeTimer)
  const startTimer = useTaskStore((s) => s.startTimer)
  const addTimeLog = useTaskStore((s) => s.addTimeLog)
  const logCategoryColors = useTaskStore((s) => s.logCategoryColors)
  const labelPresets = useTaskStore((s) => s.timeLogTagPresets)

  const [mode, setMode] = useState<'idle' | 'timer' | 'manual'>('idle')
  // 入力を閉じたら（始めた・記録した・やめた）、開いたボタンにフォーカスを戻す
  const timerButtonRef = useRef<HTMLButtonElement>(null)
  const laterButtonRef = useRef<HTMLButtonElement>(null)
  useFocusBackOnClose(mode === 'timer', timerButtonRef)
  useFocusBackOnClose(mode === 'manual', laterButtonRef)
  const { title, category, taskId, habitId, color, setTitle, setLabel, pick, reset } = useLogDraft()
  const [start, setStart] = useState('')
  const [end, setEnd] = useState('')
  /** 後から記録の開始を直前の記録の終わりで入れたか（名前を選んでも開始を動かさない） */
  const [startFromPrev, setStartFromPrev] = useState(false)
  const recent = useMemo(() => frequentLogs(tasks, 2), [tasks])
  const absentOn = useAbsentOn()
  /**
   * その日の記録の無い時間（タイムラインの点線の枠と同じ。今日は今まで）。後から記録の欄に押すとその時間が入る候補として並べる（#748）。
   * 開いている間だけ数える
   */
  const clockTodayKey = useAppTodayKey()
  const clockNowMin = useNowMinutes()
  const gaps = useMemo(() => {
    if (mode !== 'manual') return []
    return unrecordedGapsOnDay(tasks, dateKey, (key) => (key < clockTodayKey ? null : clockNowMin), activeTimer, undefined, absentOn)
  }, [mode, tasks, dateKey, activeTimer, absentOn, clockTodayKey, clockNowMin])
  /** スマホで分類ごとの時間（帯の下の一覧）をすべて開いているか */
  const [showBreakdown, setShowBreakdown] = useState(false)

  const dayLogs = useMemo(
    () => tasks.filter((x) => isLogTask(x) && isActiveTask(x) && minutesOfLogOnCalendarDay(x, dateKey) > 0),
    [tasks, dateKey],
  )
  const { totalMinutes, byCategory } = useMemo(
    () => minutesByRecordLabel(dayLogs, dateKey, (log) => recordLabelKey(log, labelPresets, logCategoryColors)),
    [dayLogs, dateKey, labelPresets, logCategoryColors],
  )

  // 凡例の「ラベルなし」を押して開いたラベルなしの記録（付けても行は残し、押し間違いを直せる）。閉じていれば null
  const [untaggedOpen, setUntaggedOpen] = useState<string[] | null>(null)
  const toggleUntagged = () =>
    setUntaggedOpen((v) =>
      v
        ? null
        : dayLogs
            .filter(isUnlabeledLog)
            .sort((a, b) => (a.startTime ?? '').localeCompare(b.startTime ?? ''))
            .map((x) => x.id),
    )

  // 記録中でも始められる（前の記録を保存して切り替える）
  const canStartTimer = viewingToday
  // 未来の日は「後から」記録できない
  const canLogLater = dateKey <= toDateKey(zonedNow())

  usePendingAction(OPEN_TIMER_ACTION, () => setMode('timer'))

  const close = () => {
    setMode('idle')
    reset()
  }

  const openManual = () => {
    // 今日なら「直前の記録の終わり → 今」を初期値にして、空いた時間をそのまま埋められるように
    if (viewingToday) {
      const e = nowRounded()
      const nowHm = clockOf(zonedNow())
      // 夜から続く記録（睡眠など）も、今日終わったならその終わりから。丸めた今より後に終わった記録（止めたばかりのタイマー）も入れる
      const prevEnd = dayLogs
        .filter((x) => (x.endDate ?? x.dueDate) === dateKey && x.endTime && timeToMinutes(x.endTime) <= timeToMinutes(nowHm))
        .map((x) => x.endTime!)
        .sort()
        .at(-1)
      setStart(prevEnd ?? addClockMinutes(e, -60))
      setEnd(prevEnd && timeToMinutes(prevEnd) >= timeToMinutes(e) ? nowHm : e)
      setStartFromPrev(Boolean(prevEnd))
    } else {
      // 過ぎた日は、その日の最後の記録の無い時間を初期値にする（無ければ空。下の候補からも選べる）
      const todayKey = toDateKey(zonedNow())
      const last = unrecordedGapsOnDay(tasks, dateKey, (key) => (key < todayKey ? null : 0), activeTimer, undefined, absentOn).at(-1)
      setStart(last ? minutesToTime(last.start) : '')
      setEnd(last ? minutesToTime(last.end % (24 * 60)) : '')
      setStartFromPrev(Boolean(last))
    }
    setMode('manual')
  }
  usePendingAction(OPEN_LOG_LATER_ACTION, () => {
    if (canLogLater) openManual()
  })

  // 題名もラベルも空なら「記録」で始める（あとから題名・ラベルを付けられる。押せないボタンで止めない）
  const name = title.trim() || category.trim() || t('quickLog.untitled')
  // どの日からどの日までの記録か。今日を見ていて開始が今より後で日をまたぐなら前の日から（深夜に昨夜の 23:00–01:00、#787）
  const nowMin = minutesOfDay(zonedNow())
  const range = start && end ? pastLogRange(dateKey, start, end, { viewingToday, nowMinutes: nowMin }) : null
  // 記録は今より先には作れない（今日は「今」まで）
  const inFuture = Boolean(range?.future)
  // 候補の予定・いつもやっていることを引く時間（タイマーは今、後から記録は入れた時間）
  const nowHm = clockOf(zonedNow())
  const logWhen = useMemo(
    () => (mode === 'timer' ? { dateKey, start: nowHm, end: nowHm } : start && end ? { dateKey, start, end } : null),
    [mode, dateKey, nowHm, start, end],
  )
  const canSaveManual = Boolean(name && start && end && start !== end && !inFuture)

  /** 保存する。`details`（後から記録だけ）なら続けて記録の詳細を開く */
  const submit = (details = false) => {
    if (!name) return
    const tags = category.trim() ? [category.trim()] : []
    if (mode === 'timer') {
      startTimer(name, tags, taskId, color, habitId ? { habitId } : undefined)
    } else {
      if (!canSaveManual) return
      // 終わりが始まりより前なら日をまたいだ記録（夜〜翌朝の睡眠・前の晩から今日まで）
      const id = addTimeLog(name, range!.startDate, start, end, tags, undefined, range!.endDate, color, taskId, habitId)
      if (details) openTaskDetail(id)
    }
    close()
  }

  const labelOf = (cat: string) => recordLabelKeyText(cat, labelPresets, logCategoryColors, t)

  const onEnter = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (isSubmitEnter(e)) {
      e.preventDefault()
      // ⌘/Ctrl+Enter は保存して詳細へ（選んだ行を完了する ⌘Enter には渡さない）
      if (isModKey(e)) e.stopPropagation()
      submit(isModKey(e) && mode === 'manual')
    }
    if (isCancelEscape(e)) close()
  }

  const summary = reviewing && totalMinutes > 0 && (
    <div>
      {/* 帯。スマホでは押すと分類ごとの時間をすべて開く（閉じている間は上位 2 件だけ 1 行で出す）。PC は常にすべて出す。
          押せることは右の › で伝える（開くと下向き） */}
      <button
        type="button"
        aria-expanded={showBreakdown}
        aria-label={t('records.breakdownToggle')}
        onClick={() => setShowBreakdown((v) => !v)}
        className="-my-2 flex w-full items-center gap-2 py-2 md:pointer-events-none"
      >
        <div className="flex h-2 min-w-0 flex-1 gap-px overflow-hidden rounded-full">
          {byCategory.map(([cat, min]) => (
            <span
              key={cat}
              className="gc-dot h-full"
              title={`${labelOf(cat)} ${formatDuration(min)}`}
              style={{ ...colorVars(recordLabelKeyHex(cat, logCategoryColors)), width: `${(min / totalMinutes) * 100}%` }}
            />
          ))}
        </div>
        <ChevronRightIcon
          className={`h-3.5 w-3.5 shrink-0 text-zinc-400 transition-transform md:hidden dark:text-zinc-500 ${showBreakdown ? 'rotate-90' : ''}`}
        />
      </button>
      <ul
        className={`mt-2 flex gap-x-3 gap-y-1 text-xs text-zinc-500 dark:text-zinc-400 ${showBreakdown ? 'flex-wrap' : 'overflow-hidden md:flex-wrap'}`}
      >
        {byCategory.map(([cat, min], i) => (
          <li
            key={cat}
            className={`min-w-0 items-center gap-1.5 whitespace-nowrap ${!showBreakdown && i >= MOBILE_BREAKDOWN_ROWS ? 'hidden md:inline-flex' : 'inline-flex'}`}
          >
            <span
              className="gc-dot h-2 w-2 shrink-0 rounded-full"
              style={colorVars(recordLabelKeyHex(cat, logCategoryColors))}
              aria-hidden
            />
            {cat === '' ? (
              // ラベルなしは押すとその日のラベルなしの記録を開き、その場でラベルを付ける（見出しの「記録なし」と同じ点線の下線）
              <button
                type="button"
                aria-expanded={untaggedOpen !== null}
                onClick={toggleUntagged}
                className="-mx-1 inline-flex min-w-0 items-center gap-1.5 rounded px-1 underline decoration-dotted underline-offset-2 transition-colors hover:text-zinc-700 dark:hover:text-zinc-200"
              >
                <span className="min-w-0 max-w-[8rem] truncate">{labelOf(cat)}</span>
                <span className="shrink-0 tabular-nums text-zinc-400 dark:text-zinc-500">{formatDuration(min)}</span>
              </button>
            ) : (
              <>
                <span className="min-w-0 max-w-[8rem] truncate">{labelOf(cat)}</span>
                <span className="shrink-0 tabular-nums text-zinc-400 dark:text-zinc-500">{formatDuration(min)}</span>
              </>
            )}
          </li>
        ))}
        {!showBreakdown && byCategory.length > MOBILE_BREAKDOWN_ROWS && (
          <li className="shrink-0 whitespace-nowrap md:hidden">{t('records.breakdownMore')}</li>
        )}
      </ul>
      {untaggedOpen && (
        <div className="mt-1">
          <OverlaySuspense>
            <UntaggedLogList ids={untaggedOpen} />
          </OverlaySuspense>
        </div>
      )}
    </div>
  )

  if (mode !== 'idle') {
    return (
      <div className="space-y-3">
        {summary}
        <div className="space-y-2 rounded-xl border border-zinc-200 p-3 dark:border-zinc-700">
          <LogTitleInput
            // タップの端末ではキーボードを出さない（ラベルのチップを押して始めるのがいちばん早く、キーボードがチップを隠す）
            autoFocus={!coarse}
            value={title}
            onChange={setTitle}
            when={logWhen}
            onPick={(s) => {
              pick(s)
              if (mode !== 'manual' || !end) return
              if (s.typicalMinutes && !startFromPrev) {
                // 直前の記録が無いときだけ、いつもの長さで始まりを入れる（終わりはそのまま。0 時より前にはしない）
                setStart(addClockMinutes('00:00', Math.max(0, timeToMinutes(end) - s.typicalMinutes)))
              }
            }}
            onKeyDown={onEnter}
            placeholder={mode === 'timer' ? t('quickLog.titlePlaceholder') : t('records.laterPlaceholder')}
            className="w-full bg-transparent text-sm text-zinc-900 outline-none placeholder:text-zinc-400 dark:text-zinc-100"
          />
          {mode === 'manual' && gaps.length > 0 && (
            // その日の記録の無い時間。押すとその時間を入れる（タイムラインの点線の枠を押すのと同じ。スマホの今日の計画にはタイムラインが無い）
            <div className="flex flex-wrap items-center gap-1.5" data-unrecorded-gap-chips>
              <span className="text-xs text-zinc-500 dark:text-zinc-400">{t('records.gapsLabel')}</span>
              {gaps.slice(-GAP_CHIPS).map((g) => {
                const s = minutesToTime(g.start)
                const e = minutesToTime(g.end % (24 * 60))
                const on = start === s && end === e
                return (
                  <button
                    key={g.start}
                    type="button"
                    aria-pressed={on}
                    onClick={() => {
                      setStart(s)
                      setEnd(e)
                      setStartFromPrev(true)
                    }}
                    className={chipClass({ variant: 'outline', size: 'sm', selected: on }, 'tabular-nums')}
                  >
                    {timeRange(s, e)}
                  </button>
                )
              })}
            </div>
          )}
          {mode === 'manual' && (
            <TimeRangeFields
              kind="log"
              startTime={start}
              endTime={end}
              fillMinutes={60}
              onChange={(next) => {
                setStart(next.startTime)
                setEnd(next.endTime)
              }}
            >
              {inFuture ? (
                <span className={ERROR_TEXT}>{t('records.noFuture')}</span>
              ) : (
                (range?.untilNextDay || range?.fromPrevDay) && (
                  <span className="text-xs">{t(range.fromPrevDay ? 'records.prevDay' : 'records.nextDay')}</span>
                )
              )}
            </TimeRangeFields>
          )}
          {/* 今日は「今まで◯分」で入れられる。日付をまたぐ長さ（0 時台の 2 時間など）は出さない */}
          {mode === 'manual' && viewingToday && (
            <div className="flex flex-wrap gap-1.5">
              {LATER_LENGTHS_MIN.filter((len) => len <= timeToMinutes(nowRounded())).map((len) => (
                <button
                  key={len}
                  type="button"
                  onClick={() => {
                    const e = nowRounded()
                    setStart(addClockMinutes(e, -len))
                    setEnd(e)
                  }}
                  className={chipClass({ variant: 'outline', size: 'sm' }, 'tabular-nums')}
                >
                  {formatDuration(len)}
                </button>
              ))}
            </div>
          )}
          <TimeLogTagField value={category} color={color} onChange={setLabel} compact withChips />
          <div className="flex justify-end gap-2 pt-1">
            <button type="button" onClick={close} className={buttonClass({ variant: 'ghost', size: 'sm' })}>
              {t('common.cancel')}
            </button>
            {/* 保存してそのまま記録の詳細（メモなど）へ。タイマーは始めてから詳細を開けるので出さない */}
            {mode === 'manual' && (
              <button
                type="button"
                onClick={() => submit(true)}
                disabled={!canSaveManual}
                {...tip(t('quickAdd.expandHint'))}
                className={buttonClass({ variant: 'secondary', size: 'sm' })}
              >
                {t('quickAdd.expand')}
              </button>
            )}
            <button
              type="button"
              onClick={() => submit()}
              disabled={mode === 'timer' ? !name : !canSaveManual}
              className={buttonClass({ variant: 'primary', size: 'sm' })}
            >
              {mode === 'timer' ? t('quickLog.go') : t('records.save')}
            </button>
          </div>
        </div>
      </div>
    )
  }

  // 過ぎた日も後から記録できる（その日の記録の無い時間を候補に出す、#748）。先の日には出さない
  const showLaterButton = canLogLater
  if (!canStartTimer && !showLaterButton && !summary) return null

  return (
    <div className="space-y-3">
      {summary}
      {/* 始める操作（記録する・後から）は大きく横並び。よく使う記録はその下に小さく */}
      <div className="flex gap-2">
        {canStartTimer && (
          <button
            type="button"
            ref={timerButtonRef}
            onClick={() => setMode('timer')}
            {...shortcutTip(t('quickLog.start'), 'logView')}
            className={buttonClass({ variant: 'primary', size: 'lg' }, 'flex-1 shadow-sm max-md:min-h-10')}
          >
            <PlayIcon className="h-4 w-4" />
            {t('quickLog.start')}
          </button>
        )}
        {showLaterButton && (
          <button
            type="button"
            ref={laterButtonRef}
            onClick={openManual}
            className={buttonClass({ variant: 'secondary', size: 'lg' }, 'flex-1 max-md:min-h-10')}
          >
            <PlusIcon className="h-4 w-4" strokeWidth={2.5} />
            {t('records.later')}
          </button>
        )}
      </div>
      {canStartTimer && recent.length > 0 && (
        <div className="-mt-1 flex flex-wrap items-center gap-1.5">
          {/* いま計っているものも残し、記録中の見た目にする（外すと隣のチップが押した場所へ動き、二度押しで別の記録が始まる） */}
          {recent.map((r) => {
            const running = r.title === activeTimer?.taskTitle
            const hexVars = colorVars(categoryHex(r.category, logCategoryColors))
            return (
              <button
                key={r.title}
                type="button"
                aria-pressed={running}
                onClick={() => {
                  if (!running)
                    startTimer(r.title, r.category ? [r.category] : [], r.taskId, r.color, r.habitId ? { habitId: r.habitId } : undefined)
                }}
                {...tip(running ? t('activityLog.timerRunning') : t('quickLog.resume', { title: r.title }))}
                aria-label={
                  running
                    ? t('common.withNote', { title: r.title, note: t('activityLog.timerRunning') })
                    : t('quickLog.resume', { title: r.title })
                }
                style={running ? hexVars : undefined}
                className={chipClass(
                  { variant: 'outline', size: 'md', selected: running },
                  `min-h-9 max-w-[10rem] gap-1.5 md:min-h-7 ${running ? 'cursor-default' : ''}`,
                )}
              >
                {running ? (
                  <span aria-hidden className="h-1.5 w-1.5 shrink-0 animate-breathe rounded-full bg-current" />
                ) : (
                  // 分類の色の ▶ — 押すとこの記録をもう一度始める
                  <PlayIcon className="h-2.5 w-2.5 shrink-0 text-[var(--c)]" style={hexVars} />
                )}
                <span className="truncate">{r.title}</span>
              </button>
            )
          })}
        </div>
      )}
    </div>
  )
}
