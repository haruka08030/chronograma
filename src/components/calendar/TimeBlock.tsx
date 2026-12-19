import { useTimelineSelection } from '../../lib/timelineSelection'
import { useTranslation } from 'react-i18next'
import { HOUR_HEIGHT, timeToY } from '../../lib/timeGrid'
import { getResizeCursor, type CreatePopup } from '../../lib/useTimelineDrag'
import { useNowMinutes } from '../../hooks/useAppClock'
import { colorVars } from '../../lib/logCategoryColors'
import { NEUTRAL_HEX } from '../../lib/googleColors'
import { planTileClass, planVisualState } from '../../lib/planVisual'
import { CalendarCheck } from '../timeline/CalendarCheck'
import { DueIcon, MoonSolidIcon } from '../icons'
import { tip } from '../../lib/tooltip'
import { DUE_TONE_CLASS } from '../ui/dueTone'
import { SKIPPED_EVENT_CLASS } from '../ui/rowStateClass'
import { dueToneOf } from '../../lib/dueTone'
import { blockGeometry, type TimeBlockTask } from './timeBlockGeometry'
import { timeRange } from '../../lib/timeRange'

/** 睡眠の予定の枠の色（テーマで変わる睡眠の色。`gc-plan` の `--c`） */
const SLEEP_PLAN_VARS = { '--c': 'var(--color-sleep)', '--on-c': '#fff' } as React.CSSProperties

/**
 * タイムライン上の 1 ブロック（Google カレンダー風）。
 * 記録（実績）とこれからの予定（Google の予定も）は薄い塗り＋枠（`gc-plan`）。記録は右、予定は左の列で見分ける。
 * ラベルなしのこれからの予定は塗らずに灰の縁だけ（`gc-plan-none`）。終わった・完了した予定は灰色（`gc-missed`）。完了は右上の ✓ の塗りだけで見せる（題名に ✓ は付けない、#638）。
 * 背景色の細い縁で、隣り合う・重なるブロックの境目を見せる。
 * 文字はブロックの上端に寄せる（button は既定で縦中央。長いブロックに後の予定が重なっても題名・時刻が隠れないように）。
 */
export function TimeBlock({
  task,
  dayKey,
  onPointerDown,
  onOpenDetail,
  onTap,
  isLog,
  sleep,
  hStyle,
  colorHex,
  withCheck,
  skipped,
  running,
  planned,
}: {
  task: TimeBlockTask
  /** 記録した予定と 1 つにまとめた記録のタイル（#724）の、元の予定の時刻。記録と違えば小さく添える */
  planned?: { startTime: string; endTime: string }
  /** 記録中（タイマーが動いている）。題名の前に赤い点、終わりの代わりに「記録中」 */
  running?: boolean
  /** やらなかった予定（#528）。灰色に重ねて薄く・取り消し線 */
  skipped?: boolean
  /** 右上に ✓（`SlotCheck`）を重ねる。文字を避ける */
  withCheck?: boolean
  /** クリック・タップで開く（ドラッグしない Google の予定用） */
  onTap?: () => void
  /** 週グリッド上の列の日付（ログのセグメント表示用） */
  dayKey?: string
  onPointerDown: (e: React.PointerEvent) => void
  onOpenDetail: () => void
  isLog?: boolean
  /** 睡眠。記録は色の付いた記録と並べても目立たない落ち着いた帯、予定の枠（`isLog` なし）は習慣の枠と同じ見せ方 */
  sleep?: boolean
  /** 重なり回避の横位置（left/width） */
  hStyle?: React.CSSProperties
  /** 予定はリストの色、記録は分類の色、外部の予定は Google の青 */
  colorHex: string
}) {
  // まとめて動かすために選んでいるタイル（#786）
  const selected = useTimelineSelection((st) => st.ids.includes(task.id))
  const { t } = useTranslation()
  const { top, height } = blockGeometry(task, dayKey, Boolean(isLog))

  const handlePointerMoveLocal = (e: React.PointerEvent) => {
    if (onTap) {
      // 押すとカードが開くだけ（動かせない）
      ;(e.currentTarget as HTMLElement).style.cursor = 'pointer'
      return
    }
    const cursor = getResizeCursor(e)
    ;(e.currentTarget as HTMLElement).style.cursor = cursor ?? 'grab'
  }

  // 記録（実績）は分類の色、予定はその色で、どちらも薄い塗り＋枠。予定は終わったら（完了・未完了とも）グレー
  // Google の予定（外部）も予定と同じ見せ方
  // 睡眠の予定の枠は習慣の枠と同じ見せ方（これからは睡眠の色の縁つきの薄い塗り、時間が過ぎた・済んだらグレー、#790）。
  // 日をまたぐ枠は、この列の区間の終わりで過ぎたかを見る。睡眠の記録は夜の色の帯のまま
  const sleepPlan = sleep && !isLog
  const state =
    !isLog && dayKey ? planVisualState(sleepPlan && task.segment ? { ...task, endTime: task.segment.endTime } : task, dayKey) : 'upcoming'
  const fillHex = colorHex
  const variant = sleepPlan
    ? state === 'upcoming'
      ? 'gc-plan'
      : 'gc-missed'
    : sleep
      ? 'gc-sleep'
      : isLog
        ? 'gc-plan'
        : planTileClass(state, fillHex)
  const plannedRange = planned ? timeRange(planned.startTime, planned.endTime) : null
  // 予定と記録の時刻が違うときだけ、予定の時刻を添える
  const showPlanned = plannedRange !== null && plannedRange !== timeRange(task.startTime, task.endTime)
  const moon = sleep && <MoonSolidIcon className="mr-1 inline h-3 w-3 -translate-y-px" />
  // 締切がこの日まで（過ぎた・この予定では間に合わなければ赤、当日は黄）の予定は、題名の前に締切の →| を付ける（先の締切は出さない）（予定を入れても締切を見失わない）
  const dueTone =
    !isLog && !sleep && state === 'upcoming' && dayKey && task.dueDate && task.dueDate <= dayKey
      ? dueToneOf(task.dueDate, task.dueTime ?? null, dayKey, { atTime: task.startTime })
      : null
  const runningDot = running && (
    <span aria-hidden className="mr-1 inline-block h-1.5 w-1.5 -translate-y-px animate-breathe rounded-full bg-red-500" />
  )
  const endLabel = running ? t('activityLog.timerRunning') : task.endTime
  const dueDot = dueTone && <DueIcon aria-hidden className={`mr-0.5 inline h-3 w-3 -translate-y-px ${DUE_TONE_CLASS[dueTone]}`} />
  // 30 分未満の短いブロックは Google と同じく「タイトル、9:00」を 1 行に。
  // 20 分未満は余白を詰め、1 行が入らない 13 分未満は文字を出さない（ホバーのヒントで読める）
  const compact = height < 32
  const tight = height < 20
  const bare = height < 13
  const timeLabel = `${task.title}  ${timeRange(task.startTime, endLabel)}`
  // 読み上げは種類（予定・記録・睡眠）と状態も（題名と時刻だけでは、左右の列や色で見分けているものが伝わらない・#718）
  const kindLabel = t(sleep ? 'timeBlock.kindSleep' : isLog ? 'timeBlock.kindLog' : 'timeBlock.kindPlan')
  const stateLabel =
    plannedRange !== null
      ? showPlanned
        ? t('timeBlock.plannedAt', { range: plannedRange })
        : t('timeBlock.followed')
      : isLog || sleep
        ? null
        : skipped
          ? t('timeBlock.skipped')
          : state === 'done'
            ? t('timeBlock.done')
            : null
  const ariaLabel = [kindLabel, task.title, timeRange(task.startTime, endLabel), stateLabel].filter(Boolean).join(t('common.listSeparator'))

  return (
    <button
      onPointerDown={(e) => {
        e.stopPropagation()
        // 右クリックはメニュー（ドラッグを始めない）
        if (e.button !== 0) return
        onPointerDown(e)
      }}
      onPointerMove={handlePointerMoveLocal}
      onClick={onTap}
      onKeyDown={(e) => {
        // 入力欄でないボタン（予定カード）の Enter / Space。日本語の変換は来ない
        // eslint-disable-next-line no-restricted-syntax
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault()
          e.stopPropagation()
          onOpenDetail()
        }
      }}
      className={`${variant} ${skipped ? SKIPPED_EVENT_CLASS : ''} absolute flex flex-col justify-start overflow-hidden ${bare ? 'rounded-[2px]' : 'rounded-[5px]'} ${tight ? 'py-0 leading-none' : 'py-0.5 leading-tight'} pl-1.5 ${withCheck ? 'pr-1.5 @[5.5rem]:pr-5' : 'pr-1.5'} @container text-left text-[11px]
        cursor-grab select-none touch-none pointer-coarse:touch-auto ${selected ? 'z-30 ring-2 ring-date-500 shadow-md dark:ring-date-400' : 'ring-1 ring-[var(--gc-surface)]'} transition-shadow hover:z-30! hover:shadow-md active:cursor-grabbing
        `}
      data-block-id={task.id}
      data-selected={selected || undefined}
      aria-label={ariaLabel}
      {...tip(timeLabel)}
      style={{
        top,
        height,
        left: 2,
        right: 2,
        ...hStyle,
        ...(sleepPlan ? SLEEP_PLAN_VARS : colorVars(fillHex)),
      }}
    >
      {bare ? null : compact ? (
        <span className="block truncate">
          <span className="font-medium">
            {runningDot}
            {dueDot}
            {moon}
            {task.title}
          </span>
          <span className="opacity-80">
            {t('common.listSeparator')}
            {task.startTime}
          </span>
        </span>
      ) : (
        // 狭いカード（週表示の重なり・1 日表示の横並び）は Google と同じく「タイトル、20:00」（終了時刻は省く）。
        // 1 行に入らなければ時刻ごと次の行へ送り、題名は 1 行で切る。時刻は折り返さない。
        // 狭い＝「開始 – 終了」の行が入らない中身の幅 5rem 未満（ブロック自身の `@container` で測る）
        <span className="block @max-[5rem]:flex @max-[5rem]:flex-wrap">
          <span className="block truncate font-medium">
            {runningDot}
            {dueDot}
            {moon}
            {task.title}
            <span className="hidden @max-[5rem]:inline">{t('common.listSeparator')}</span>
          </span>
          <span className="block truncate text-[10px] opacity-80 @max-[5rem]:text-[11px]">
            {task.startTime}
            <span className="@max-[5rem]:hidden">
              {t('common.timeRangeSeparator')}
              {endLabel}
            </span>
          </span>
          {showPlanned && (
            <span className="block truncate text-[10px] opacity-60 @max-[5rem]:hidden">
              {t('timeBlock.plannedAt', { range: plannedRange })}
            </span>
          )}
        </span>
      )}
    </button>
  )
}

/**
 * 予定ブロックの右上に重ねる ✓。意味は「終わった」（#638）: To-Do は完了、習慣は予定どおりやった、予定・Google の予定は記録にする。
 * 予定と 1 つにまとめた記録のタイル（#724）にも、その予定の ✓ として重ねる。
 * ブロック自体が button なので入れ子にせず、同じ位置に重ねる。
 */
export function SlotCheck({
  top,
  height,
  hStyle,
  label,
  done,
  onCheck,
}: {
  top: number
  height: number
  hStyle?: React.CSSProperties
  label: string
  done?: boolean
  onCheck: () => void
}) {
  // ブロックからはみ出さない大きさにする。入らない短いブロックでは出さない（完了はカード・メニューから）
  if (height < 14) return null
  const small = height < 20
  return (
    // 細いブロック（週表示の予定・記録の 2 列など）では出さない。題名を隠し、つかむ場所で完了になってしまう。完了はカード・メニューから
    // 重なった予定は hStyle の zIndex が z-[31] を上書きするので、予定にカーソルが乗って z-30 で手前に来ても ✓ が隠れないよう、
    // 予定と ✓ を包む `group/slot` に乗っている間は ✓ を z-[31] にする
    <div
      className={`@container pointer-events-none absolute z-[31] group-hover/slot:z-[31]! flex justify-end ${small ? 'px-0.5' : 'p-0.5'}`}
      style={{ top, left: 2, right: 2, ...hStyle }}
    >
      <span className="pointer-events-auto hidden @[5.5rem]:block">
        <CalendarCheck size={small ? 'sm' : 'md'} done={done} label={label} onCheck={onCheck} />
      </span>
    </div>
  )
}

/** クリック / ドラッグで作成中の枠（作成カードの位置の基準にもなる）。見た目は予定・記録と同じ `gc-plan` */
export function CreateGhost({
  popup,
  onAnchor,
  laneClass,
}: {
  popup: CreatePopup
  onAnchor: (el: HTMLDivElement | null) => void
  laneClass: string
}) {
  const { t } = useTranslation()
  const top = timeToY(popup.startTime)
  // 終わりが開始より前（日をまたぐ枠、#799）は、この日の終わりまで描く
  const endY = timeToY(popup.endTime) <= top ? 24 * HOUR_HEIGHT : timeToY(popup.endTime)
  const height = Math.max(endY - top, 20)
  return (
    <div
      ref={onAnchor}
      className={`gc-plan pointer-events-none absolute ${laneClass} z-30 rounded-[5px] px-1.5 py-0.5 text-[11px] leading-tight shadow-lg`}
      style={{ top, height, ...colorVars(NEUTRAL_HEX) }}
    >
      <span className="block font-medium">{t('quickCreate.untitled')}</span>
      <span className="block text-[10px] opacity-80">{timeRange(popup.startTime, popup.endTime)}</span>
    </div>
  )
}

export function NowIndicator() {
  const minutes = useNowMinutes()
  const top = (minutes / 60) * HOUR_HEIGHT

  return (
    <div className="absolute left-0 right-0 z-10 pointer-events-none" style={{ top }}>
      <div className="relative">
        <div className="absolute -left-1 -top-[3px] w-2 h-2 rounded-full bg-red-500" />
        <div className="h-px bg-red-500" />
      </div>
    </div>
  )
}
