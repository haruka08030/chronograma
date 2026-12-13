import { useEffect, useMemo, useState } from 'react'
import { requestAction } from '../lib/pendingAction'
import { OPEN_LOG_LATER_ACTION } from '../lib/logLater'
import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import { addDays, differenceInCalendarDays, format } from 'date-fns'
import { useAbsentOn } from '../hooks/useAbsentOn'
import { useTaskStore, selectHabitsByDay } from '../store/taskStore'
import {
  compareReviews,
  dayTooltipText,
  foldLabelMinutes,
  getPlanDriftCells,
  getPrevReview,
  getReview,
  logIdsForLabel,
  pickReviewInsight,
  reviewInsightText,
  UNPLANNED_ROWS,
  worstDriftCell,
  type DaySlot,
  type LabelSource,
  type ReviewInsight,
} from '../lib/weekReview'
import { isLogTask, isSleepTask } from '../types/task'
import { isActiveTask } from '../lib/taskLifecycle'
import { reviewPeriodStart, shiftReviewPeriod, type ReviewPeriod } from '../lib/reviewPeriod'
import { ESTIMATE_ROWS, getEstimateRows } from '../lib/estimateActual'
import { unplannedListIds } from '../lib/listKind'
import { colorVars, recordLabelKey, recordLabelKeyHex } from '../lib/logCategoryColors'
import { recordLabelKeyText } from '../lib/todoColorLabels'
import { hoursText, periodTargetMinutes, validTargetMinutes } from '../lib/labelTargets'
import { DayNav } from './ui/DayNav'
import { DisclosureButton } from './ui/Disclosure'
import { timeRange } from '../lib/timeRange'
import { dateFnsLocale, fromDateKey, toDateKey } from '../lib/dateKey'
import { formatDuration, formatDurationShort } from '../lib/timeGrid'
import { useDateFormat } from '../hooks/useDateFormat'
import { SectionLabel } from './ui/SectionLabel'
import { Segmented } from './ui/Segmented'
import { ReviewMonthHeat } from './ReviewMonthHeat'
import { CARD_TITLE_CLASS } from './ui/headingClass'
import { META_TEXT } from './ui/textClass'
import { iconButtonClass } from './ui/iconButtonClass'
import { ShareIcon } from './icons'
import { ReviewShareDialog } from './ReviewShareDialog'

/** 予定の時間の枠（棒の後ろと凡例の見本で同じ） */
const PLANNED_FRAME = 'border border-dashed border-zinc-400 dark:border-zinc-500'
import { tip } from '../lib/tooltip'
import { UntaggedLogList } from './UntaggedLogList'
import { MENU_ROW_HOVER } from './ui/surface'
import { clearReviewDay, peekReviewDay } from '../lib/reviewFocus'
import { mostCarriedTasks } from '../lib/carryDays'
import { openTaskMenu } from '../lib/overlays'
import { useAppTodayKey } from '../hooks/useAppClock'
import { useNavShortcut } from '../lib/shortcuts'

/** 期間ごとの文言のキー（週 / 月） */
const PERIOD_KEYS = {
  week: {
    title: 'weekReview.title',
    current: 'weekReview.thisWeek',
    prev: 'weekReview.prevWeek',
    next: 'weekReview.nextWeek',
    vsLast: 'weekReview.loggedVsLastWeek',
    vsPrev: 'weekReview.loggedVsPrevWeek',
    habits: 'weekReview.habits',
    habitsCurrent: 'weekReview.habitsThisWeek',
  },
  month: {
    title: 'weekReview.monthTitle',
    current: 'weekReview.thisMonth',
    prev: 'weekReview.prevMonth',
    next: 'weekReview.nextMonth',
    vsLast: 'weekReview.loggedVsLastMonth',
    vsPrev: 'weekReview.loggedVsPrevMonth',
    habits: 'weekReview.habitsMonth',
    habitsCurrent: 'weekReview.habitsThisMonth',
  },
} as const

/** 数字の枠の数ごとの、広い画面の列（1 行に並べる） */
const TILE_COLUMNS: Record<number, string> = { 1: 'sm:grid-cols-1', 2: 'sm:grid-cols-2', 3: 'sm:grid-cols-3', 4: 'sm:grid-cols-4' }

/** 差の符号つきの書き方（「+1時間20分」「−45分」）。減っても色は付けない（事実だけ） */
const signed = (diff: number, fmt: (m: number) => string) => `${diff > 0 ? '+' : '−'}${fmt(Math.abs(diff))}`

/** 記録した時間の前の期間との差の文（「先週より +1時間20分」「先月と同じ」）。今の期間以外は「前の週 / 前の月」 */
function loggedDiffText(diff: number, period: ReviewPeriod, current: boolean, t: TFunction): string {
  const prefix = current ? PERIOD_KEYS[period].vsLast : PERIOD_KEYS[period].vsPrev
  if (diff === 0) return t(`${prefix}Same`)
  return t(prefix, { diff: signed(diff, formatDuration) })
}

/**
 * 統計の先頭に置く「ふりかえり」。週 / 月を見出しで切り替える（#304。カードは 1 枚のまま）。
 * 数字は責めない言い方で、次への一言を添える
 */

/** ずれやすい時間帯の呼び名 */
const SLOT_KEY: Record<DaySlot, string> = {
  morning: 'weekReview.slotMorning',
  afternoon: 'weekReview.slotAfternoon',
  evening: 'weekReview.slotEvening',
}
export function WeekReviewCard() {
  const { t, i18n } = useTranslation()
  const tasks = useTaskStore((s) => s.tasks)
  const habits = useTaskStore(selectHabitsByDay)
  const setPlannerDateKey = useTaskStore((s) => s.setPlannerDateKey)
  const selectView = useTaskStore((s) => s.selectView)
  const [period, setPeriod] = useState<ReviewPeriod>('week')
  const todayKey = useAppTodayKey()
  // 今日の計画の過ぎた日の 1 行から開いたときは、その日を含む週を開き、その日の棒に印を付ける
  const [focusDay] = useState(() => {
    const key = peekReviewDay()
    return key !== null && key <= todayKey ? key : null
  })
  useEffect(() => clearReviewDay(), [])
  // 今の期間から何期間前か（0 = 今週 / 今月）。週 ↔ 月を切り替えたら今に戻す
  const [offset, setOffset] = useState(() =>
    focusDay === null
      ? 0
      : Math.round(
          differenceInCalendarDays(reviewPeriodStart('week', fromDateKey(focusDay)), reviewPeriodStart('week', fromDateKey(todayKey))) / 7,
        ),
  )
  const keys = PERIOD_KEYS[period]
  const atCurrent = offset === 0
  // ほかの画面と同じく T（今週・今月）/ K・J（前・次。今より先へは進まない）
  useNavShortcut({ today: () => setOffset(0), prev: () => setOffset((w) => w - 1), next: () => setOffset((w) => Math.min(0, w + 1)) })
  const dateLocale = dateFnsLocale(i18n.resolvedLanguage)
  const df = useDateFormat()

  // 週・月をまたいだら基準の期間も進める（今日の日付を依存に入れる）
  const anchor = useMemo(() => shiftReviewPeriod(period, fromDateKey(todayKey), offset), [period, todayKey, offset])
  const lists = useTaskStore((s) => s.lists)
  const logCategoryColors = useTaskStore((s) => s.logCategoryColors)
  const labelPresets = useTaskStore((s) => s.timeLogTagPresets)
  const labelTargets = useTaskStore((s) => s.logLabelTargets)
  const excluded = useMemo(() => unplannedListIds(lists), [lists])
  const absentOn = useAbsentOn()
  const labelOf = useMemo(
    () => (log: LabelSource) => recordLabelKey(log, labelPresets, logCategoryColors),
    [labelPresets, logCategoryColors],
  )
  const review = useMemo(
    () => getReview(tasks, habits, period, anchor, excluded, undefined, labelOf, absentOn),
    [tasks, habits, period, anchor, excluded, labelOf, absentOn],
  )
  // 前の期間との差（記録した時間・ラベル別）。前の期間も同じ日までで比べる
  const comparison = useMemo(
    () => compareReviews(review, getPrevReview(tasks, habits, period, anchor, excluded, undefined, labelOf, absentOn)),
    [review, tasks, habits, period, anchor, excluded, labelOf, absentOn],
  )
  const loggedDiff = comparison.loggedDiff
  // 見積もりと記録（#297）: この期間に終えた To-Do だけ（決めた後に見る）。大きく超えたものが先頭
  const estimateRows = useMemo(
    () => getEstimateRows(tasks, anchor, excluded, undefined, period).slice(0, ESTIMATE_ROWS),
    [tasks, anchor, excluded, period],
  )
  // 持ち越しが続いているタスク（#300）: 今の日数なので今の週・月だけ。押すと To-Do 一覧と同じメニュー（詳細で分ける・いつかへ移す・削除）
  const carriedRows = useMemo(() => (atCurrent ? mostCarriedTasks(tasks, todayKey, excluded) : []), [atCurrent, tasks, todayKey, excluded])
  const estimateMax = Math.max(1, ...estimateRows.map((r) => Math.max(r.estimateMinutes, r.loggedMinutes)))
  const weekStart = reviewPeriodStart(period, anchor)
  // 押すとその日の今日の計画を開く。記録の無い時間がある日は、そのまま後から記録の欄を開き、記録の無い時間を候補に出す（#748）
  const openDay = (key: string) => {
    setPlannerDateKey(key)
    selectView('planner')
    if ((review.days.find((d) => d.dateKey === key)?.unrecordedMinutes ?? 0) > 0) requestAction(OPEN_LOG_LATER_ACTION)
  }

  const pct = (r: number | null) => (r == null ? '—' : `${Math.round(r * 100)}%`)
  // 棒は分類ごとの記録を積んだ高さ（棒の上の数字も同じ。ツールチップの合計は記録時間そのもの）
  const barMinutes = (d: { tagMinutes: { minutes: number }[] }) => d.tagMinutes.reduce((a, x) => a + x.minutes, 0)
  // 予定の枠も同じ目盛りで重ねるので、高さは記録（記録の無い時間も斜線で積む。棒の上の数字には入れない）と予定の大きいほうに合わせる
  const maxMinutes = Math.max(60, ...review.days.map((d) => Math.max(barMinutes(d) + d.unrecordedMinutes, d.plannedMinutes)))
  const hasPlanned = review.plannedMinutes > 0
  // ラベル別の行に週の目安（#291）と予定した時間（#275）を添える。目安・予定のあるラベルは記録が 0 でも並べる
  // （予定はあるのに記録が無い週こそ、記録の抜けに気づける）。目安のある行は「その他」にまとめない。
  // 月は週の目安をその月の日数に合わせる（`periodTargetMinutes`）
  const labelRows = useMemo(() => {
    const weeklyOf = (tag: string) => (labelPresets.includes(tag) ? validTargetMinutes(labelTargets[tag]) : undefined)
    const plannedOf = new Map(review.labelPlans.map((p) => [p.tag, p.minutes]))
    const rows: { tag: string; minutes: number; weekly?: number; planned?: number }[] = review.labelMinutes.map((x) => ({
      ...x,
      weekly: weeklyOf(x.tag),
      planned: plannedOf.get(x.tag),
    }))
    for (const p of review.labelPlans) {
      if (!rows.some((r) => r.tag === p.tag)) rows.push({ tag: p.tag, minutes: 0, weekly: weeklyOf(p.tag), planned: p.minutes })
    }
    for (const name of labelPresets) {
      const weekly = weeklyOf(name)
      if (weekly && !rows.some((r) => r.tag === name)) rows.push({ tag: name, minutes: 0, weekly })
    }
    return foldLabelMinutes(rows, (r) => r.weekly != null)
  }, [review.labelMinutes, review.labelPlans, labelPresets, labelTargets])
  // 予定に無かった記録（#275）は、予定（時刻つきの To-Do・習慣の枠）のある期間だけ。予定を立てない人には全部の記録になるので出さない
  const unplannedRows = hasPlanned ? review.unplanned.slice(0, UNPLANNED_ROWS) : []
  // ラベル別の前の月との差は月だけ（週は記録した時間の差だけで足りる）。前の月に記録が無ければ出さない
  const showLabelDiff = period === 'month' && comparison.loggedDiff != null

  // 一言（#276）: その期間の数字から、いちばん大きいずれ 1 つ（同じ数字なら同じ文。提案はしない）。
  // はじめの案内は、一度も記録したことが無い人にだけ
  const everRecorded = useMemo(() => tasks.some((x) => isLogTask(x) && !isSleepTask(x) && isActiveTask(x)), [tasks])
  const insightValue = pickReviewInsight(review, { loggedDiff, everRecorded, todayKey })
  const insightOf = (value: ReviewInsight) =>
    reviewInsightText(value, {
      t,
      period,
      current: atCurrent,
      duration: formatDuration,
      label: (tag) => recordLabelKeyText(tag, labelPresets, logCategoryColors, t),
      day: (key) => df.monthDayWeekday(fromDateKey(key)),
    })
  const insight = insightOf(insightValue)
  // 画像にして共有（#283）。記録の無い期間は画像にするものが無いので押せない
  const [sharing, setSharing] = useState(false)
  // 「予定 N 件中 M 件」の残り（記録・完了の無かった予定）。数字だけでは次に何を変えるか決められないので、開いて辿れる（#713）
  const [showMissed, setShowMissed] = useState(false)
  // ずれやすい曜日・時間帯は直近 4 週（昨日まで）から決まるので、今の週を見ているときだけ 1 行で。数えるのは昨日までなので今日の 0 時で足りる
  const driftCell = useMemo(
    () => (period === 'week' && atCurrent ? worstDriftCell(getPlanDriftCells(tasks, habits, excluded, fromDateKey(todayKey))) : null),
    [period, atCurrent, tasks, habits, excluded, todayKey],
  )
  const drift = driftCell
    ? t('weekReview.driftLine', {
        when: t('weekReview.driftWhen', {
          // 0 = 月曜。2024-01-01 は月曜
          weekday: format(addDays(new Date(2024, 0, 1), driftCell.weekday), 'EEEE', { locale: dateLocale }),
          slot: t(SLOT_KEY[driftCell.slot]),
        }),
        plans: driftCell.plans,
        off: driftCell.drifted + driftCell.missed,
      })
    : null
  // ラベル別の行を開いたときの記録（開いたときの記録で固定し、ラベルを直しても行が消えない）
  // 週・月を替えたら閉じる（開いた期間ごとに覚える）
  const periodKey = `${period}|${toDateKey(anchor)}`
  const [opened, setOpened] = useState<{ tag: string; at: string; ids: string[] } | null>(null)
  const openLabel = opened?.at === periodKey ? opened.tag : null
  const openLabelIds = opened?.ids ?? []
  const setOpenLabel = (tag: string | null) =>
    setOpened(tag == null ? null : { tag, at: periodKey, ids: logIdsForLabel(tasks, period, anchor, tag, labelOf) })
  const missedPlans = useMemo(() => review.days.flatMap((d) => d.missed.map((m) => ({ ...m, dateKey: d.dateKey }))), [review.days])
  const shareTip = review.loggedMinutes > 0 ? t('weekReview.shareImage') : t('weekReview.shareImageEmpty')

  // 使っていないものの枠は出さない: 時間に置いた予定が無い期間は「計画どおり実行」（一言が予定の立て方を言う）、
  // 習慣の予定が 1 日も無い期間は習慣の達成。並び・形は同じ
  const tiles = [
    { label: t('weekReview.done'), value: `${review.done}/${review.total}`, sub: null },
    review.timedPlanned > 0 && {
      label: t('weekReview.followRate'),
      value: pct(review.followRate),
      // 割合だけだと 1 件中 1 件か 10 件中 10 件か分からないので、分母を添える
      sub: t('weekReview.followCount', { followed: review.followed, total: review.timedPlanned }),
    },
    {
      label: t('weekReview.logged'),
      value: formatDuration(review.loggedMinutes),
      // 前の週との差は事実だけ（減っても色を付けない）。前の週に記録が無ければ出さない
      sub: loggedDiff == null ? null : loggedDiffText(loggedDiff, period, atCurrent, t),
      // 起きている間の 30 分以上の記録の無い時間も同じ枠に小さく
      note: review.unrecordedMinutes > 0 ? t('weekReview.unrecorded', { time: formatDuration(review.unrecordedMinutes) }) : null,
      noteTitle: t('weekReview.unrecordedHint'),
    },
    review.habitRate != null && { label: t(atCurrent ? keys.habitsCurrent : keys.habits), value: pct(review.habitRate), sub: null },
  ].filter((tile) => tile !== false)

  const head = (
    <>
      <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-3">
        {/* スマホは見出しと切り替えを 2 行に分ける（週の範囲の文が長く、週 ↔ 月で並びが変わらないように） */}
        <div className="min-w-0 basis-full sm:basis-auto">
          <h2 className={CARD_TITLE_CLASS}>{t(keys.title)}</h2>
          <p className={META_TEXT}>
            {period === 'month' ? df.yearMonth(weekStart) : t('weekReview.range', { start: df.monthDayWeekday(weekStart) })}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Segmented<ReviewPeriod>
            value={period}
            options={[
              { value: 'week', label: t('weekReview.periodWeek') },
              { value: 'month', label: t('weekReview.periodMonth') },
            ]}
            onChange={(p) => {
              setPeriod(p)
              setOffset(0)
            }}
            ariaLabel={t('weekReview.periodAria')}
          />
          <DayNav
            onToday={() => setOffset(0)}
            onPrev={() => setOffset((w) => w - 1)}
            onNext={() => setOffset((w) => Math.min(0, w + 1))}
            todayLabel={t(keys.current)}
            prevLabel={t(keys.prev)}
            nextLabel={t(keys.next)}
            atToday={atCurrent}
            nextDisabled={atCurrent}
            shortcuts
          />
          {/* 見せる相手がいると記録が続く。目立たせず、切り替えの右に枠なしのアイコンだけ */}
          <button
            type="button"
            onClick={() => setSharing(true)}
            disabled={review.loggedMinutes === 0}
            className={iconButtonClass('-mr-1 disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-transparent')}
            {...tip(shareTip, { name: true })}
          >
            <ShareIcon className="h-4 w-4" />
          </button>
        </div>
      </div>
      {sharing && (
        <ReviewShareDialog
          review={review}
          period={period}
          periodStart={weekStart}
          current={atCurrent}
          insight={insightValue}
          insightText={insightOf}
          onClose={() => setSharing(false)}
        />
      )}
    </>
  )
  const insightLine = (
    <p className="mt-4 rounded-lg bg-accent-50/70 px-3 py-2 text-xs leading-relaxed text-accent-800 dark:bg-accent-500/10 dark:text-accent-300">
      {insight}
    </p>
  )
  const sectionClass = 'rounded-xl border border-zinc-200 bg-white p-5 dark:border-zinc-800 dark:bg-zinc-900/50'

  // まだ一度も記録していない人には、数字・棒・ラベル別を出さず一言（はじめの案内）だけ
  if (!everRecorded) {
    return (
      <section className={sectionClass}>
        {head}
        {insightLine}
      </section>
    )
  }

  return (
    <section className={sectionClass}>
      {head}

      <dl className={`mt-4 grid grid-cols-2 gap-3 ${TILE_COLUMNS[tiles.length]}`}>
        {tiles.map((tile) => (
          <div key={tile.label} className="rounded-lg bg-zinc-50 px-3 py-2.5 dark:bg-zinc-800/60">
            <dt className="text-[11px] text-zinc-500 dark:text-zinc-400">{tile.label}</dt>
            <dd className="mt-0.5 text-lg font-semibold tabular-nums text-zinc-900 dark:text-zinc-100">{tile.value}</dd>
            {tile.sub && <dd className="text-[11px] tabular-nums text-zinc-400 dark:text-zinc-500">{tile.sub}</dd>}
            {'note' in tile && tile.note && (
              <dd className="text-[11px] tabular-nums text-zinc-400 dark:text-zinc-500" {...tip(tile.noteTitle)}>
                {tile.note}
              </dd>
            )}
          </div>
        ))}
      </dl>

      {missedPlans.length > 0 && (
        <div className="mt-2">
          <DisclosureButton open={showMissed} onToggle={() => setShowMissed((v) => !v)} className="-mx-3 text-xs">
            {t('weekReview.missedTitle', { count: missedPlans.length })}
          </DisclosureButton>
          {showMissed && (
            <ul aria-label={t('weekReview.missedTitle', { count: missedPlans.length })} className="mt-1 max-h-64 overflow-y-auto">
              {missedPlans.map((m, i) => (
                <li key={`${m.dateKey}|${m.startTime}|${i}`}>
                  {/* 押すとその日の今日の計画を開く（ふりかえりの日ごとの棒と同じ） */}
                  <button
                    type="button"
                    onClick={() => openDay(m.dateKey)}
                    className="flex w-full items-center gap-3 rounded-md px-1 py-1.5 text-left text-xs hover:bg-zinc-50 dark:hover:bg-zinc-800/60"
                  >
                    <span className="shrink-0 tabular-nums text-zinc-500 sm:w-24 dark:text-zinc-400">
                      {df.monthDayWeekday(fromDateKey(m.dateKey))}
                    </span>
                    <span className="shrink-0 tabular-nums text-zinc-500 sm:w-24 dark:text-zinc-400">
                      {timeRange(m.startTime, m.endTime)}
                    </span>
                    <span className="min-w-0 truncate text-zinc-700 dark:text-zinc-300">{m.title}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {/* 動かした・やめた予定の数と、ずれやすい曜日・時間帯（#745）。数え方はヒントで言葉に */}
      {(review.movedPlans > 0 || review.droppedPlans > 0) && (
        <p className="mt-2 text-xs tabular-nums text-zinc-500 dark:text-zinc-400" {...tip(t('weekReview.planChangesHint'))}>
          {t('weekReview.planChanges', { moved: review.movedPlans, dropped: review.droppedPlans })}
          <span className="sr-only"> {t('weekReview.planChangesHint')}</span>
        </p>
      )}
      {drift && <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">{drift}</p>}

      {insightLine}

      <div className={`mt-4 grid gap-5 ${showLabelDiff ? 'sm:grid-cols-[1fr_15rem]' : 'sm:grid-cols-[1fr_12rem]'}`}>
        <figure>
          <figcaption className="mb-2 flex items-center justify-between gap-2">
            <SectionLabel as="span">{t('weekReview.loggedPerDay')}</SectionLabel>
            {/* 後ろの薄い枠が何かを 1 語で（予定のある週だけ。月は濃さで見せるので枠が無い） */}
            {period === 'week' && (hasPlanned || review.unrecordedMinutes > 0) && (
              <span className="inline-flex items-center gap-2.5 text-[10px] text-zinc-400 dark:text-zinc-500">
                {review.unrecordedMinutes > 0 && (
                  <span className="inline-flex items-center gap-1" {...tip(t('weekReview.unrecordedHint'))}>
                    <span className="gc-unrecorded h-2.5 w-2.5 rounded-[2px]" aria-hidden />
                    {t('weekReview.unrecordedLegend')}
                  </span>
                )}
                {hasPlanned && (
                  <span className="inline-flex items-center gap-1">
                    <span className={`h-2.5 w-2.5 rounded-[2px] ${PLANNED_FRAME}`} aria-hidden />
                    {t('weekReview.plannedLegend')}
                  </span>
                )}
              </span>
            )}
          </figcaption>
          {period === 'month' ? (
            <ReviewMonthHeat month={weekStart} days={review.days} todayKey={todayKey} onOpenDay={openDay} />
          ) : (
            <>
              <div className="flex h-32 items-end gap-2 border-b border-zinc-200 dark:border-zinc-700">
                {Array.from({ length: 7 }, (_, i) => {
                  const day = review.days[i]
                  const date = fromDateKey(toDateKey(weekStart))
                  date.setDate(date.getDate() + i)
                  const label = format(date, 'E', { locale: dateLocale })
                  const dayBar = day ? barMinutes(day) : 0
                  const dayUnrecorded = day?.unrecordedMinutes ?? 0
                  const h = Math.round(((dayBar + dayUnrecorded) / maxMinutes) * 100)
                  const plannedH = day ? Math.round((day.plannedMinutes / maxMinutes) * 100) : 0
                  const dayTip = day
                    ? dayTooltipText(t, label, day) +
                      (hasPlanned && day.unplannedMinutes > 0
                        ? t('weekReview.dayTooltipUnplanned', { time: formatDuration(day.unplannedMinutes) })
                        : '') +
                      (dayUnrecorded > 0 ? ` / ${t('weekReview.unrecorded', { time: formatDuration(dayUnrecorded) })}` : '')
                    : label
                  return (
                    // 押すとその日の今日の計画を開く（記録の中身を見に行ける）
                    <button
                      key={i}
                      type="button"
                      aria-label={dayTip}
                      {...tip(dayTip)}
                      onClick={() => openDay(toDateKey(date))}
                      aria-current={toDateKey(date) === focusDay ? 'date' : undefined}
                      // 上の余白（pt-4）は合計の数字の分。棒の高さの % はその余白を除いた高さに対して
                      className="group relative flex h-full min-w-0 flex-1 cursor-pointer flex-col items-center justify-end pt-4"
                    >
                      {/* 予定の時間は棒の後ろに点線の枠で重ねる（記録が枠に届いたか・はみ出したかで予定と比べられる）。
                      塗ると「ラベルなし」の灰色の積み上げと見分けられないので、枠だけ */}
                      {plannedH > 0 && (
                        <div
                          className={`pointer-events-none absolute inset-x-0 bottom-0 rounded-t-[3px] ${PLANNED_FRAME}`}
                          style={{ height: `calc((100% - 1rem) * ${plannedH / 100})` }}
                          aria-hidden
                        />
                      )}
                      {/* 記録は分類の色で見せる: 多い分類を下に積む（右の「ラベル別の時間」と同じ色。今日の計画の記録の棒と同じ `gc-dot` で、隙間なく積む。分類の境目は線 1 本）。
                      予定の枠が左右に見えるよう、棒は少し細くする */}
                      <div
                        className="relative flex w-[calc(100%-6px)] shrink-0 flex-col-reverse overflow-hidden rounded-t-[3px] transition-opacity group-hover:opacity-85"
                        style={{ height: `${h}%`, minHeight: dayBar + dayUnrecorded > 0 ? 2 : 0 }}
                      >
                        {day?.tagMinutes.map((x) => (
                          <div
                            key={x.tag}
                            className="gc-dot w-full basis-0 not-last:border-t-0"
                            style={{ ...colorVars(recordLabelKeyHex(x.tag, logCategoryColors)), flexGrow: x.minutes }}
                          />
                        ))}
                        {/* 記録の無い時間は一番上に斜線で（ラベルの色と隙間なく、境目は線 1 本） */}
                        {dayUnrecorded > 0 && (
                          <div className="gc-unrecorded w-full basis-0 not-last:border-t-0" style={{ flexGrow: dayUnrecorded }} />
                        )}
                      </div>
                      {/* その日の記録の合計。スマホでも読めるよう常に出す（狭いので月のマスと同じ短い書き方）。
                      記録の無い時間は数えないので、色の部分のすぐ上に置く（斜線に重なるので下地を敷く） */}
                      {dayBar > 0 && (
                        <span
                          className="absolute left-1/2 -translate-x-1/2 whitespace-nowrap rounded-[2px] bg-[var(--gc-surface)] px-0.5 text-[10px] leading-none tabular-nums text-zinc-500 dark:text-zinc-400"
                          style={{ bottom: `calc((100% - 1rem) * ${dayBar / maxMinutes} + 2px)` }}
                        >
                          {formatDurationShort(dayBar)}
                        </span>
                      )}
                    </button>
                  )
                })}
              </div>
              <div className="mt-1 flex gap-2">
                {Array.from({ length: 7 }, (_, i) => {
                  const date = fromDateKey(toDateKey(weekStart))
                  date.setDate(date.getDate() + i)
                  // 今日の計画から開いたその日は、曜日を濃く（色は足さない）
                  const focused = toDateKey(date) === focusDay
                  return (
                    <span
                      key={i}
                      className={`flex-1 text-center text-[10px] ${focused ? 'font-semibold text-zinc-700 dark:text-zinc-200' : 'text-zinc-400 dark:text-zinc-500'}`}
                    >
                      {format(date, 'E', { locale: dateLocale })}
                    </span>
                  )
                })}
              </div>
            </>
          )}
        </figure>

        <div>
          <div className="mb-2 flex items-baseline justify-between gap-2">
            <SectionLabel as="h3" id="review-by-label">
              {t('weekReview.byLabel')}
            </SectionLabel>
            {/* 月は前の月との差を右に添える（何と比べた数字かを 1 語で） */}
            {showLabelDiff && (
              <span className="text-[10px] text-zinc-400 dark:text-zinc-500">
                {t(atCurrent ? 'weekReview.labelDiffLastMonth' : 'weekReview.labelDiffPrevMonth')}
              </span>
            )}
          </div>
          {labelRows.shown.length === 0 ? (
            <p className={META_TEXT}>{t('weekReview.noLogs')}</p>
          ) : (
            <ul aria-labelledby="review-by-label" className="space-y-1.5">
              {labelRows.shown.map((x) => {
                const hex = recordLabelKeyHex(x.tag, logCategoryColors)
                const target = x.weekly ? periodTargetMinutes(x.weekly, period, weekStart) : null
                const targetTip =
                  target && x.weekly
                    ? t(period === 'month' ? 'weekReview.targetMonthTooltip' : 'weekReview.targetTooltip', {
                        logged: formatDuration(x.minutes),
                        target: formatDuration(target),
                        weekly: formatDuration(x.weekly),
                      })
                    : undefined
                const open = openLabel === x.tag
                return (
                  <li key={x.tag} className="text-xs">
                    {/* 押すとその期間・そのラベルの記録の一覧（その場でラベルを直せる、#749） */}
                    <button
                      type="button"
                      aria-expanded={open}
                      onClick={() => setOpenLabel(open ? null : x.tag)}
                      className={`-mx-1.5 flex w-[calc(100%+0.75rem)] items-center justify-between gap-2 rounded-md px-1.5 py-0.5 text-left ${MENU_ROW_HOVER}`}
                    >
                      <span className="flex min-w-0 items-center gap-1.5">
                        <span className="gc-dot h-2 w-2 shrink-0 rounded-full" style={colorVars(hex)} aria-hidden />
                        <span className="truncate text-zinc-700 dark:text-zinc-300">
                          {recordLabelKeyText(x.tag, labelPresets, logCategoryColors, t)}
                        </span>
                      </span>
                      <span className="shrink-0 tabular-nums text-zinc-500 dark:text-zinc-400">
                        {/* 目安のある行は「記録 / 目安」（時間、小数 1 桁）。届かなくても色や言葉は足さない（数字だけ） */}
                        {target ? (
                          <span aria-label={targetTip} {...tip(targetTip)}>
                            {t('weekReview.targetRow', { logged: hoursText(x.minutes), target: hoursText(target) })}
                          </span>
                        ) : (
                          formatDuration(x.minutes)
                        )}
                        {showLabelDiff && <LabelDiff diff={comparison.labelDiff.get(x.tag) ?? 0} />}
                      </span>
                    </button>
                    {/* 細い進みの線: 点線の枠が予定した時間（予定が無ければ目安）、塗りが記録（日ごとの棒の予定の枠・見積もりと記録と同じ見方）。
                        予定は超えた分も見えるよう長いほうに合わせ、目安は超えたら枠いっぱいで止める。予定は枠の横に文字でも出す（色だけに頼らない） */}
                    {(x.planned || target) && (
                      <div className="ml-3.5 mt-1 flex items-center gap-2">
                        <LabelBar hex={hex} logged={x.minutes} frame={x.planned || target!} overflow={Boolean(x.planned)} />
                        {/* 線の右端がそろうよう、文字の幅を決める */}
                        {x.planned ? (
                          <span className="min-w-[5.75rem] shrink-0 text-right text-[10px] tabular-nums text-zinc-400 dark:text-zinc-500">
                            {t('weekReview.plannedRow', { time: formatDuration(x.planned) })}
                          </span>
                        ) : null}
                      </div>
                    )}
                    {open && (
                      <div className="ml-3.5 mt-1">
                        <UntaggedLogList ids={openLabelIds} showDate stacked />
                      </div>
                    )}
                  </li>
                )
              })}
              {labelRows.others > 0 && (
                <li className="flex items-center justify-between gap-2 text-xs">
                  <span className="flex min-w-0 items-center gap-1.5">
                    <span className="h-2 w-2 shrink-0" aria-hidden />
                    <span className="truncate text-zinc-500 dark:text-zinc-400">{t('weekReview.otherLabels')}</span>
                  </span>
                  <span className="shrink-0 tabular-nums text-zinc-500 dark:text-zinc-400">{formatDuration(labelRows.others)}</span>
                </li>
              )}
            </ul>
          )}
          {/* 予定に無かった記録（#275）: どの予定とも組にならなかった記録を、ラベルと題名ごとに多い順で 3 件。0 件なら出さない */}
          {unplannedRows.length > 0 && (
            <div className="mt-4">
              <SectionLabel as="h3" id="review-unplanned" className="mb-2">
                {t('weekReview.unplannedTitle')}
              </SectionLabel>
              <ul aria-labelledby="review-unplanned" className="space-y-1.5">
                {unplannedRows.map((x) => {
                  const labelText = recordLabelKeyText(x.tag, labelPresets, logCategoryColors, t)
                  return (
                    <li key={`${x.tag}\u0000${x.title}`} className="flex items-center justify-between gap-2 text-xs">
                      <span className="flex min-w-0 items-center gap-1.5" {...tip(labelText)}>
                        <span
                          className="gc-dot h-2 w-2 shrink-0 rounded-full"
                          style={colorVars(recordLabelKeyHex(x.tag, logCategoryColors))}
                          aria-hidden
                        />
                        <span className="truncate text-zinc-700 dark:text-zinc-300">{x.title || labelText}</span>
                      </span>
                      <span className="shrink-0 tabular-nums text-zinc-500 dark:text-zinc-400">{formatDuration(x.minutes)}</span>
                    </li>
                  )
                })}
              </ul>
            </div>
          )}
        </div>
      </div>

      {/* 見積もりと記録（#297）。結び付いた記録のある完了 To-Do が無い週は出さない（ごちゃつかせない）。
          超えても色で責めない: 点線の枠が見積もり、塗りが記録（日ごとの棒の予定の枠と同じ見方） */}
      {estimateRows.length > 0 && (
        <div className="mt-5">
          <div className="mb-2 flex items-center justify-between gap-2">
            <SectionLabel as="h3">{t('weekReview.estimateTitle')}</SectionLabel>
            <span className="inline-flex items-center gap-1 text-[10px] text-zinc-400 dark:text-zinc-500">
              <span className={`h-2.5 w-2.5 rounded-[2px] ${PLANNED_FRAME}`} aria-hidden />
              {t('weekReview.estimateLegend')}
            </span>
          </div>
          {/* スマホは 題名・数字 の下に棒、広い画面は 題名・棒・数字 を 1 行に（棒が横いっぱいに伸びて読みにくくならないよう幅を決める）。
              行をまたいで列をそろえる（数字の幅が違っても棒の左端・目盛りが同じ位置）ので、表全体を 1 つのグリッドにする。
              広い画面は棒を真ん中の列に戻す（dense で同じ行の空きに詰める） */}
          <ul className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 text-xs sm:grid-flow-row-dense sm:grid-cols-[minmax(0,1fr)_12rem_auto] sm:gap-y-2">
            {estimateRows.map((r) => (
              <li key={r.task.id} className="contents">
                <span className="truncate text-zinc-700 dark:text-zinc-300">{r.task.title}</span>
                <span className="shrink-0 text-right tabular-nums text-zinc-500 sm:col-start-3 dark:text-zinc-400">
                  {t('weekReview.estimateRow', { estimate: formatDuration(r.estimateMinutes), logged: formatDuration(r.loggedMinutes) })}
                </span>
                {/* 点線の枠が見積もり、塗りが記録（いちばん長い記録のラベルの色）。日ごとの棒と同じく、塗りは枠より少し細い */}
                <div className="relative col-span-2 mb-1.5 h-3 sm:col-span-1 sm:col-start-2 sm:mb-0" aria-hidden>
                  <div
                    className="gc-dot absolute inset-y-[2px] left-0 rounded-[2px]"
                    style={{
                      ...colorVars(recordLabelKeyHex(recordLabelKey(r.mainLog, labelPresets, logCategoryColors), logCategoryColors)),
                      width: `${(r.loggedMinutes / estimateMax) * 100}%`,
                    }}
                  />
                  <div
                    className={`absolute inset-y-0 left-0 rounded-[3px] ${PLANNED_FRAME}`}
                    style={{ width: `${(r.estimateMinutes / estimateMax) * 100}%` }}
                  />
                </div>
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* 持ち越しが続いているタスク（#300）。無ければ出さない。日数は今日の計画の行と同じ「3日目」 */}
      {carriedRows.length > 0 && (
        <div className="mt-5">
          <SectionLabel as="h3" id="review-carried" className="mb-2">
            {t('weekReview.carriedTitle')}
          </SectionLabel>
          <ul aria-labelledby="review-carried" className="space-y-0.5">
            {carriedRows.map(({ task, days }) => (
              <li key={task.id}>
                <button
                  type="button"
                  aria-haspopup="menu"
                  {...tip(t('weekReview.carriedHint'))}
                  onClick={(e) => {
                    const r = e.currentTarget.getBoundingClientRect()
                    openTaskMenu({ kind: 'task', x: r.left, y: r.bottom + 4, taskIds: [task.id] })
                  }}
                  className="-mx-1 flex w-[calc(100%+0.5rem)] cursor-pointer items-center justify-between gap-2 rounded px-1 py-1 text-left text-xs hover:bg-zinc-50 dark:hover:bg-zinc-800/60"
                >
                  <span className="truncate text-zinc-700 dark:text-zinc-300">{task.title}</span>
                  <span className="shrink-0 tabular-nums text-zinc-500 dark:text-zinc-400">
                    {t('planner.carryDay', { count: days + 1 })}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  )
}

/**
 * ラベル別の行の細い線。点線の枠（予定・目安）と、記録の塗り（ラベルの色、枠より少し細い）。
 * `overflow` なら長いほうに合わせて超えた分も見せ（予定）、そうでなければ枠いっぱいで止める（目安）
 */
function LabelBar({ hex, logged, frame, overflow }: { hex: string; logged: number; frame: number; overflow: boolean }) {
  const scale = overflow ? Math.max(frame, logged) : frame
  return (
    <div className="relative h-2.5 min-w-0 flex-1" aria-hidden>
      {logged > 0 && (
        <div
          className="gc-dot absolute inset-y-[2px] left-0 rounded-[2px]"
          style={{ ...colorVars(hex), width: `${Math.min(100, (logged / scale) * 100)}%` }}
        />
      )}
      <div className={`absolute inset-y-0 left-0 rounded-[3px] ${PLANNED_FRAME}`} style={{ width: `${(frame / scale) * 100}%` }} />
    </div>
  )
}

/** ラベル別の時間に添える前の期間との差（「+3h」「±0」）。短い書き方で、色は付けない */
function LabelDiff({ diff }: { diff: number }) {
  return (
    <span className="ml-1.5 inline-block min-w-[3.25rem] text-right text-[10px] text-zinc-400 dark:text-zinc-500">
      {diff === 0 ? '±0' : signed(diff, formatDurationShort)}
    </span>
  )
}
