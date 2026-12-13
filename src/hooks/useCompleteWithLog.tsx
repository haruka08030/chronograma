import { useCallback, useState } from 'react'
import { OverlaySuspense } from '../components/ui/OverlaySuspense'
import { useTaskStore } from '../store/taskStore'
import { isEventTask, isLogTask, type Task } from '../types/task'
import type { CompleteWithLogDraft } from '../components/CompleteWithLogModal'
import { CompleteWithLogModal } from '../components/lazyOverlays'
import { endDateFor, isCompleteDraftValid } from '../lib/completeWithLogDraft'
import { taskPlacementDate } from '../lib/taskTimeRange'
import { logLabelFromTask } from '../lib/logCategoryColors'
import { PartBoundary } from '../components/ui/ErrorBoundary'
import { closeTaskNotifications } from '../lib/notificationCleanup'
import type { CalendarEvent } from '../types/calendarEvent'
import { googleEventTiming } from '../lib/googleCalendar'
import { htmlToPlainText } from '../lib/linkify'
import { appTimeZone, instantFromWall } from '../lib/timeZone'

/** `openRecordPrompt` に Google の予定を渡すときの id（タイムラインのブロックと同じ `event-` 付き） */
export const googleRecordPromptId = (eventId: string) => `event-${eventId}`

/**
 * 時間を決めた予定を「完了＋記録」にする（時刻欄は予定の時刻、ラベルは予定のラベルで埋めておき、ずれたらそこを直す）。
 * 通知の「記録する」から開く（完了の丸は記録を足さず完了だけ）。`modal` を描画しておくこと。
 */
export function useCompleteWithLog() {
  const toggleTask = useTaskStore((s) => s.toggleTask)
  const addTimeLog = useTaskStore((s) => s.addTimeLog)
  const [draft, setDraft] = useState<CompleteWithLogDraft | null>(null)

  /** 時刻の無い予定・完了済みは何もしない */
  const open = useCallback((task: Task) => {
    const placement = taskPlacementDate(task)
    if (task.completed || isLogTask(task) || !placement || !task.startTime || !task.endTime) return
    setDraft({
      taskId: task.id,
      title: task.title,
      date: placement,
      endDate: task.endDate ?? endDateFor(placement, task.startTime, task.endTime),
      startTime: task.startTime,
      endTime: task.endTime,
      memo: task.description.trim(),
      fromEvent: isEventTask(task),
      ...logLabelFromTask(task, useTaskStore.getState().timeLogTagPresets, useTaskStore.getState().logCategoryColors),
    })
  }, [])

  /** Google の予定を記録にする（完了は無い。始まっていない・終日の予定は何もしない） */
  const openGoogle = useCallback((event: CalendarEvent) => {
    const timing = googleEventTiming(event)
    if (!timing.startTime || !timing.endTime) return
    setDraft({
      taskId: googleRecordPromptId(event.id),
      title: event.summary,
      date: timing.date,
      endDate: timing.endDate ?? timing.date,
      startTime: timing.startTime,
      endTime: timing.endTime,
      memo: event.description ? htmlToPlainText(event.description).trim() : '',
      fromEvent: true,
      ...logLabelFromTask(event, useTaskStore.getState().timeLogTagPresets, useTaskStore.getState().logCategoryColors),
    })
  }, [])

  const submit = useCallback(() => {
    if (!draft) return
    // 終了が開始より前なら、画面の赤字と押せない保存ボタンで知らせている
    if (!isCompleteDraftValid(draft)) return
    const memo = draft.memo.trim()
    // 題名を空にしたら記録パネルと同じくラベル名、それも無ければ元の題名
    const title = draft.title.trim() || draft.tags[0] || useTaskStore.getState().tasks.find((x) => x.id === draft.taskId)?.title || ''
    const endDateArg = draft.endDate !== draft.date ? draft.endDate : null
    // 記録を足して完了にする 1 つの操作なので、元に戻すも 1 回で両方戻す。予定は記録を足すだけ（完了が無い）
    useTaskStore.getState().asOneUndo(() => {
      // 元の To-Do・予定を覚える（Google の予定は行が無いので付けない）
      const source = useTaskStore.getState().tasks.some((x) => x.id === draft.taskId) ? draft.taskId : null
      addTimeLog(title, draft.date, draft.startTime, draft.endTime, draft.tags, memo || undefined, endDateArg, draft.color, source)
      // 完了の時刻は記録の終わり（今より先なら今）。押した今にすると、過ぎた日の予定は今日へ移って予定の日から消える
      if (!draft.fromEvent) {
        const end = Math.min(instantFromWall(draft.endDate, draft.endTime, appTimeZone()), Date.now())
        toggleTask(draft.taskId, new Date(end).toISOString())
      }
    })
    // 記録した件の通知（記録の確認・開始前）を通知センターから閉じる。予定は完了にならないのでここで閉じる
    void closeTaskNotifications(draft.taskId)
    setDraft(null)
  }, [draft, addTimeLog, toggleTask])

  const modal = draft ? (
    <PartBoundary name="completeWithLog" onCrash={() => setDraft(null)}>
      <OverlaySuspense onLoadFailed={() => setDraft(null)}>
        <CompleteWithLogModal
          draft={draft}
          onClose={() => {
            // 記録の確認を閉じたら、同じ件の通知も閉じる（残しておいても押して何も起きない）
            void closeTaskNotifications(draft.taskId)
            setDraft(null)
          }}
          onChange={(patch) => setDraft((prev) => (prev ? { ...prev, ...patch } : prev))}
          onSubmit={submit}
        />
      </OverlaySuspense>
    </PartBoundary>
  ) : null

  return { open, openGoogle, modal }
}
