import { useTranslation } from 'react-i18next'
import { useOnboardingStep } from '../../hooks/useShowsOnboarding'
import { useTaskStore } from '../../store/taskStore'
import type { Task } from '../../types/task'
import { openTimeSlotUnderRow } from '../../lib/timeSlotTarget'
import { startTimerForTask } from '../../lib/timerDrop'
import { CalendarArrowIcon, ClockIcon, PlayIcon, PostponeIcon, StopIcon } from '../icons'
import { RowActionButton } from '../ui/RowActionButton'

/** 時間未定の行の「時間を決める」（空き時間の候補を出す。マウスで乗せたときだけ。スマホは押したときのシートから） */
export function SetTimeButton({ task, dateKey }: { task: Task; dateKey: string }) {
  const { t } = useTranslation()
  return (
    <RowActionButton label={t('timeSlot.title')} onClick={() => openTimeSlotUnderRow(task.id, dateKey)} collapse mouseOnly>
      <ClockIcon className="h-3.5 w-3.5" />
    </RowActionButton>
  )
}

/** 今日やる行の「明日へ回す」（マウスで乗せたときだけ。スマホは行のスワイプで）。別の日を見ているときは、その翌日へ */
export function TomorrowButton({ task, tomorrowKey, viewingToday }: { task: Task; tomorrowKey: string; viewingToday: boolean }) {
  const { t } = useTranslation()
  const rescheduleTasks = useTaskStore((s) => s.rescheduleTasks)
  return (
    <RowActionButton
      label={viewingToday ? t('taskMenu.toTomorrow') : t('taskMenu.toNextDay')}
      onClick={() => rescheduleTasks([task.id], tomorrowKey)}
      collapse
      mouseOnly
    >
      {/* メニュー・シートの「明日へ回す」と同じ ↪（「今日やる」のカレンダーの矢印と見分ける） */}
      <PostponeIcon className="h-3.5 w-3.5" />
    </RowActionButton>
  )
}

/**
 * 記録中でも押せる（前の記録を保存して切り替える）。
 * マウスの画面では乗せたときだけ出し、タッチの画面では常に出す（記録を始める道を行に見せておく。#746）。
 * いま計っているタスクでは同じ場所を ■（記録を止める）にして、乗せなくても出しておく。
 * 消すと隣の「明日へ回す」が押した所へずれてきて、続けて押すと明日へ移ってしまう（#772）
 */
export function TimerButton({ task }: { task: Task }) {
  const { t } = useTranslation()
  const timing = useTaskStore((s) => s.activeTimer?.taskId === task.id)
  const stopTimer = useTaskStore((s) => s.stopTimer)
  // はじめの案内の ③（行の ▶ で記録する）の間は、乗せなくても出しておく
  const guided = useOnboardingStep() === 'record'
  if (timing) {
    return (
      <RowActionButton label={t('shortcuts.stopLog')} onClick={stopTimer} collapse pinned>
        <StopIcon className="h-3 w-3" />
      </RowActionButton>
    )
  }
  return (
    <RowActionButton label={t('planner.startTimer')} onClick={() => startTimerForTask(task.id)} collapse pinned={guided}>
      <PlayIcon className="h-3 w-3" />
    </RowActionButton>
  )
}

/**
 * 候補・やり残し・締切切れの行の「今日やる」（ほかの日を見ているときは「この日にやる」）。カレンダーに矢印＝その日へ移す。
 * `collapse`: 乗せたときだけ出す行（締切切れ。時刻・締切と入れ替わる）
 */
export function MoveHereButton({
  task,
  dateKey,
  viewingToday,
  collapse = false,
}: {
  task: Task
  dateKey: string
  viewingToday: boolean
  collapse?: boolean
}) {
  const { t } = useTranslation()
  const rescheduleTasks = useTaskStore((s) => s.rescheduleTasks)
  return (
    <RowActionButton
      label={viewingToday ? t('planner.doToday') : t('planner.doThisDay')}
      onClick={() => rescheduleTasks([task.id], dateKey)}
      collapse={collapse}
      mouseOnly
    >
      <CalendarArrowIcon className="h-4 w-4" />
    </RowActionButton>
  )
}
