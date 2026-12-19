import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { setLogCountTags } from '../../lib/countTagActions'
import { useTaskStore } from '../../store/taskStore'
import { displayListName } from '../../lib/displayListName'
import { planTiming } from '../../lib/planTiming'
import { colorVars, labelForHex, recordHex, recordLabelKey } from '../../lib/logCategoryColors'
import { CountTagChips } from '../counted/CountTagChips'
import { CourseAssignments } from './CourseAssignments'
import { ClassAttendance } from './ClassAttendance'
import { NEUTRAL_HEX } from '../../lib/googleColors'
import { isAnchoredSheet, useAnchoredCard, type AnchorRect } from './anchoredCard'
import { ColorLabelPicker } from '../labels/ColorLabelPicker'
import { useDismiss } from '../../hooks/useDismiss'
import { useHotkey } from '../../hooks/useHotkey'
import { anchoredCardClass } from '../ui/surface'
import { startTimerForTask } from '../../lib/timerDrop'
import { ChevronRightIcon, CloseIcon, PencilIcon, TrashIcon } from '../icons'
import { useOverlays } from '../../lib/overlays'
import { CardActions } from './CardActions'
import { iconButtonClass } from '../ui/iconButtonClass'
import { shortcutTip, tip } from '../../lib/tooltip'
import { useDateFormat } from '../../hooks/useDateFormat'
import { SHORTCUTS } from '../../lib/shortcuts'
import { META_TEXT, SUBTLE_TEXT } from '../ui/textClass'
import { PASSED_TEXT_CLASS } from '../../lib/planVisual'
import { sourceLinkOf } from '../../lib/sourceLink'
import { TaskSourceLink } from '../ui/TaskSourceLink'
import { MemoPreview } from '../ui/MemoPreview'
import { isEventTask, isLogTask, type Task } from '../../types/task'
import { isOvernightTimeLog } from '../../lib/taskTimeRange'
import { useTaskTimes } from '../detail/useTaskTimes'
import { TimeRangeFields } from '../TimeRangeFields'
import { TaskCardMeta } from './TaskCardMeta'
import { nudgeBlockByKey } from '../../lib/timelineBlockEdit'
import { deleteTaskAsking } from '../../lib/seriesScope'
import { SeriesScopeField, SeriesSummary } from '../detail/SeriesScopeField'
import { useExitGhost } from '../../hooks/useExitGhost'
import { timeRange } from '../../lib/timeRange'
import { planRecordOn } from '../../lib/planCheck'
import type { MergedPlanLink } from '../../hooks/useCalendarCards'

const WIDTH = 320

/**
 * タイムラインの予定・記録を押したときの小さなカード（Google カレンダーのイベントカード相当）。
 * よく使う操作（完了・記録開始・削除）はここで済ませ、細かい編集だけ「詳細」へ。予定（完了の無いもの）には完了を出さない。
 * キー: Esc 閉じる / e 詳細 / Delete・Backspace 削除 / Alt+↑↓ 15 分ずつ動かす / Alt+Shift+↑↓ 終わりを伸び縮み
 */
export function EventPopover({
  taskId,
  anchor,
  onClose,
  onOpenDetail,
  plan,
  onOpenPlan,
}: {
  taskId: string
  anchor: AnchorRect
  onClose: () => void
  onOpenDetail: (taskId: string) => void
  /** 記録と 1 つのタイルにまとめた予定（#724）。カードから予定のカードへ進める（#727） */
  plan?: MergedPlanLink
  onOpenPlan?: (planId: string) => void
}) {
  const task = useTaskStore((s) => s.tasks.find((x) => x.id === taskId) ?? null)
  const ref = useRef<HTMLDivElement>(null)
  const layer = useDismiss({ open: true, onClose, inside: [ref], swallow: isAnchoredSheet })

  // カードが一番上のときだけ（上に色の一覧などが重なっていれば効かない）
  useHotkey(SHORTCUTS.edit.hotkeys, () => onOpenDetail(taskId), { scope: layer })
  useHotkey(
    SHORTCUTS.delete.hotkeys,
    () => {
      // 毎週の予定は範囲を聞いてから（取消ならカードは開いたまま）
      void deleteTaskAsking(taskId).then((ok) => ok && onClose())
    },
    { scope: layer },
  )

  // カードを開いたまま Alt+↑↓ で 15 分ずつ動かし、Alt+Shift+↑↓ で終わりを伸び縮み（時刻の欄で打ち直さずに）
  useHotkey([...SHORTCUTS.nudgeBlock.hotkeys, ...SHORTCUTS.resizeBlock.hotkeys], (e) => void nudgeBlockByKey(taskId, e), {
    scope: layer,
  })

  useEffect(() => {
    ref.current?.focus()
  }, [])

  // 詳細を開いたら、カードは閉じる。開く前から出ていた詳細では閉じない
  const detailTaskId = useOverlays((s) => s.detailTaskId)
  const [detailAtOpen] = useState(detailTaskId)
  useEffect(() => {
    if (detailTaskId !== null && detailTaskId !== detailAtOpen) onClose()
  }, [detailTaskId, detailAtOpen, onClose])

  if (!task) return null
  return (
    <EventPopoverBody
      task={task}
      anchor={anchor}
      onClose={onClose}
      onOpenDetail={onOpenDetail}
      cardRef={ref}
      plan={plan}
      onOpenPlan={onOpenPlan}
    />
  )
}

function EventPopoverBody({
  task,
  anchor,
  onClose,
  onOpenDetail,
  cardRef: ref,
  plan,
  onOpenPlan,
}: {
  task: Task
  anchor: AnchorRect
  onClose: () => void
  onOpenDetail: (taskId: string) => void
  cardRef: React.RefObject<HTMLDivElement | null>
  plan?: MergedPlanLink
  onOpenPlan?: (planId: string) => void
}) {
  const exitRef = useExitGhost(ref)
  const { t } = useTranslation()
  const df = useDateFormat()
  const lists = useTaskStore((s) => s.lists)
  const logCategoryColors = useTaskStore((s) => s.logCategoryColors)
  const timeLogTagPresets = useTaskStore((s) => s.timeLogTagPresets)
  const activeTimer = useTaskStore((s) => s.activeTimer)
  const toggleTask = useTaskStore((s) => s.toggleTask)
  const openRecordPrompt = useTaskStore((s) => s.openRecordPrompt)
  // タイムゾーンを決めたタスクはそのタイムゾーンの時刻で見せて直す（詳細と同じ）
  const { tv, updateTimes } = useTaskTimes(task)

  const isLog = isLogTask(task)
  const isEvent = isEventTask(task)
  const list = lists.find((l) => l.id === task.listId)
  // カレンダーの予定と同じ色（タスク自身の色 → リストの色）
  const hex = isLog ? recordHex(task, logCategoryColors) : task.color || NEUTRAL_HEX
  const { dateKey, canLogAsPlanned } = planTiming(task)
  // 記録した予定（同じ題名で時間がかぶる記録、タイムラインの ✓ 済みと同じ）には「記録にする」を出さない（二重の記録にしない）
  const recorded = useTaskStore(
    (s) =>
      isEvent &&
      !!dateKey &&
      !!task.startTime &&
      !!task.endTime &&
      !!planRecordOn(
        s.tasks.filter((x) => isLogTask(x) && !x.deletedAt && x.dueDate === dateKey),
        task.title,
        { startTime: task.startTime, endTime: task.endTime },
      ),
  )
  const dateText = dateKey ? df.monthDayWeekdayLong(dateKey) : ''
  // メモがリンクだけ（Canvas・Notion の取り込み）なら URL の文字は出さず、上の列の「開く」ボタンにする
  const sourceLink = sourceLinkOf(task.description)
  const memo = sourceLink ? '' : task.description.trim()
  // 時刻はカードでそのまま分単位に直せる（詳細まで行かずに）。日をまたぐ記録は終わりの日付もあるので詳細で
  const editableTimes = !!tv.startTime && !!tv.endTime && !isOvernightTimeLog(task)
  const { style, sheet } = useAnchoredCard(ref, anchor, WIDTH)
  // 始まった予定は「記録して完了」が主役（予定どおり / ずれた時刻を選ぶ画面）。完了だけは控えめに。予定（完了の無いもの）は「記録にする」
  const recordAndComplete = () => {
    openRecordPrompt(task.id)
    onClose()
  }

  return (
    <div ref={exitRef} role="dialog" aria-label={task.title} tabIndex={-1} className={anchoredCardClass(sheet)} style={style}>
      <div className="flex justify-end gap-0.5 px-2 pt-2">
        {/* Google の予定のカードの「Google カレンダーで開く」と同じ位置 */}
        {sourceLink && <TaskSourceLink link={sourceLink} className={iconButtonClass()} iconClassName="h-4 w-4" />}
        <button
          type="button"
          onClick={() => onOpenDetail(task.id)}
          className={iconButtonClass()}
          aria-label={t('eventCard.edit')}
          {...tip(t('eventCard.edit'), 'e')}
        >
          <PencilIcon className="h-4 w-4" strokeWidth={1.75} />
        </button>
        <button
          type="button"
          onClick={() => void deleteTaskAsking(task.id).then((ok) => ok && onClose())}
          className={iconButtonClass()}
          aria-label={t('common.delete')}
          {...shortcutTip(t('common.delete'), 'delete')}
        >
          <TrashIcon className="h-4 w-4" strokeWidth={1.75} />
        </button>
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

      <div className="grid grid-cols-[20px_1fr] gap-x-3 gap-y-1 px-5 pb-4">
        <span className="gc-dot mt-1.5 h-3.5 w-3.5 rounded" style={colorVars(hex)} aria-hidden />
        <div className="min-w-0">
          <p
            // 完了は取り消し線にせず灰色の文字（カレンダーの行・タイムラインの枠と同じ。済んだことはカードの「未完了に戻す」でも分かる）
            className={`break-words text-lg leading-snug ${task.completed && !isLog ? PASSED_TEXT_CLASS : 'text-zinc-900 dark:text-zinc-100'}`}
          >
            {task.title}
          </p>
          {editableTimes ? (
            <>
              <p className={`mt-0.5 ${SUBTLE_TEXT}`}>{dateText}</p>
              <div className="mt-1.5">
                <TimeRangeFields
                  kind={isLog ? 'log' : 'plan'}
                  overnight
                  nextDayNote={!isLog}
                  required
                  startTime={tv.startTime!}
                  endTime={tv.endTime!}
                  // 予定は長さを保って終わりもずらし、記録は開始だけ直す（`TimeRangeFields`）
                  onChange={(next) =>
                    updateTimes(
                      next.startTime !== tv.startTime ? (isLog ? { startTime: next.startTime } : next) : { endTime: next.endTime },
                    )
                  }
                />
              </div>
            </>
          ) : (
            <p className={`mt-0.5 ${SUBTLE_TEXT}`}>
              {dateText}
              {tv.startTime && tv.endTime && ` · ${timeRange(tv.startTime, tv.endTime)}`}
            </p>
          )}
          {/* To-Do は一覧の行と同じ締切・ラベル・タグ（記録・予定には無い） */}
          {!isLog && !isEvent && <TaskCardMeta task={task} />}
          {/* 操作は題名・時刻のすぐ下（色・課題はその下）。予定（バイト・授業）には完了を出さない */}
          {!isLog && (
            <CardActions
              record={
                canLogAsPlanned && !recorded
                  ? { label: isEvent ? t('eventCard.toRecord') : t('eventCard.recordAndComplete'), onClick: recordAndComplete }
                  : undefined
              }
              complete={
                isEvent
                  ? undefined
                  : {
                      label: task.completed
                        ? t('eventCard.markIncomplete')
                        : canLogAsPlanned
                          ? t('eventCard.markDoneOnly')
                          : t('eventCard.markDone'),
                      onClick: () => {
                        toggleTask(task.id)
                        onClose()
                      },
                    }
              }
              // 終わった予定も、やり忘れて今からやるときのために出す
              onStart={
                !task.completed
                  ? () => {
                      if (startTimerForTask(task.id)) onClose()
                    }
                  : undefined
              }
              startDisabled={activeTimer?.taskId === task.id}
            />
          )}
        </div>
        {isEvent && task.series && (
          <>
            <span />
            <SeriesSummary series={task.series} />
          </>
        )}
        <span />
        <p className={META_TEXT}>{isLog ? t('eventCard.log') : list ? displayListName(list.id, list.name) : ''}</p>
        {/* 記録とまとめた予定（タイムラインに予定のタイルが無い）へ進む */}
        {plan && onOpenPlan && (
          <>
            <span />
            <button
              type="button"
              onClick={() => onOpenPlan(plan.planId)}
              className={`-ml-1 inline-flex items-center gap-0.5 justify-self-start rounded px-1 py-0.5 tabular-nums ${META_TEXT} hover:bg-zinc-100 hover:text-zinc-700 dark:hover:bg-zinc-700/60 dark:hover:text-zinc-200`}
            >
              {t('eventCard.openPlan', { range: timeRange(plan.startTime, plan.endTime) })}
              <ChevronRightIcon className="h-3.5 w-3.5" aria-hidden />
            </button>
          </>
        )}
        {memo && (
          <>
            <span />
            <MemoPreview text={memo} />
          </>
        )}
      </div>

      {/* 記録は色＝分類なのでカードで選ぶ。予定の色は編集画面の「色とラベル」で（カードに出しっぱなしにしない）。
          毎週の予定は、時刻を直す範囲をここで選ぶ */}
      {(isLog || task.series) && (
        <div className="space-y-2 border-t border-zinc-100 px-4 py-3 dark:border-zinc-700">
          <SeriesScopeField task={task} />
          {isLog && <ColorLabelPicker task={task} compact withChips label={t('labels.pickerAria')} />}
          {/* 記録に付いた数えるタグ（#763）。その場で付け外す */}
          {isLog && (
            <CountTagChips
              value={task.countTags ?? []}
              label={recordLabelKey(task, timeLogTagPresets, logCategoryColors)}
              onChange={(tags) => setLogCountTags(task.id, tags)}
            />
          )}
        </div>
      )}

      {/* 授業（時間割の授業・欠席の一覧にある名前の予定）: 欠席の数と、休める上限まであと何回か（#452・#503） */}
      {isEvent && task.scheduledDate && <ClassAttendance title={task.title} date={task.scheduledDate} task={task} />}

      {/* 授業の予定（時刻のある予定）: その科目の未完了の課題（#309） */}
      {isEvent && task.startTime && (
        <CourseAssignments
          title={task.title}
          labelName={labelForHex(task.color, timeLogTagPresets, logCategoryColors)}
          tags={task.tags}
          onOpenTask={onOpenDetail}
        />
      )}
    </div>
  )
}
