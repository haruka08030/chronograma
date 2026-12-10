import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useTaskStore } from '../store/taskStore'
import { useShallow } from 'zustand/react/shallow'
import type { Task } from '../types/task'
import { undoGoogleDelete } from '../lib/googleEventEdit'
import { UNDO_WINDOW_MS, toastTitle } from '../lib/undoWindow'
import { shortcutLabel } from '../lib/keyboard'
import { toastText } from '../lib/toastText'
import { Toast } from './ui/Toast'
import { toastButtonClass } from './ui/toastClass'
import { usePresence } from '../hooks/usePresence'

/**
 * 取り消せる操作のトースト。
 *
 * 削除は `recentDeletes`（直近にゴミ箱へ入れた id。中身は tasks から読む）から、それ以外の取り消せる操作は
 * `undoBanner`（`pushUndo` にラベルを渡した操作）から出す。以前は削除専用で、
 * 一括アーカイブやセクション削除が戻せることが画面から分からなかった。
 */
const NO_TASKS: Task[] = []

export function UndoToast() {
  const { t } = useTranslation()
  const recentDeletes = useTaskStore((s) => s.recentDeletes)
  // 消したタスクだけを購読する（ほかのタスクの変化でトーストを描き直さない）
  const deletedTasks = useTaskStore(
    useShallow((s) => {
      if (s.recentDeletes.length === 0) return NO_TASKS
      const ids = new Set(s.recentDeletes.flatMap((b) => b.ids))
      return s.tasks.filter((x) => ids.has(x.id))
    }),
  )
  const undoBanner = useTaskStore((s) => s.undoBanner)
  const googleUndo = useTaskStore((s) => s.googleUndo)
  const setGoogleUndo = useTaskStore((s) => s.setGoogleUndo)
  const undoLastOperation = useTaskStore((s) => s.undoLastOperation)
  const undoOperation = useTaskStore((s) => s.undoOperation)
  const redoLastOperation = useTaskStore((s) => s.redoLastOperation)
  const restoreDiscardedTimer = useTaskStore((s) => s.restoreDiscardedTimer)
  const restoreCancelledSleep = useTaskStore((s) => s.restoreCancelledSleep)
  const undoDelete = useTaskStore((s) => s.undoDelete)
  const clearDeletedTasks = useTaskStore((s) => s.clearDeletedTasks)
  const clearUndoBanner = useTaskStore((s) => s.clearUndoBanner)
  const [visible, setVisible] = useState(false)
  // マウスを乗せている・フォーカスがある間は消さない（離れたら 5 秒を数え直す）。
  // Google の予定の削除は、同じ時間で Google に送るので止めない
  const [held, setHeld] = useState(false)
  /** トーストの「元に戻す」で戻した時刻。しばらく「元に戻しました · やり直す」を出す（⌘⇧Z を知らない・キーの無いスマホでもやり直せる） */
  const [redoAt, setRedoAt] = useState<number | null>(null)

  const deletedIds = recentDeletes.flatMap((b) => b.ids)
  const deletedCount = deletedIds.length
  /** 削除のトーストを優先する（ゴミ箱からの復元という別の戻し方があるため） */
  // 消したばかりの Google の予定を最優先（トーストが消えると Google に送られ、戻せなくなる）
  const kind = googleUndo ? 'google' : deletedCount > 0 ? 'deleted' : undoBanner ? 'operation' : redoAt ? 'redo' : null
  const bannerAt = googleUndo?.at ?? undoBanner?.at ?? redoAt ?? 0

  useEffect(() => {
    if (!kind) {
      queueMicrotask(() => setVisible(false))
      return
    }
    queueMicrotask(() => setVisible(true))
    if (held && kind !== 'google') return
    const timer = setTimeout(() => {
      setVisible(false)
      if (kind === 'google') setGoogleUndo(null)
      else if (kind === 'deleted') clearDeletedTasks()
      else if (kind === 'redo') setRedoAt(null)
      else clearUndoBanner()
    }, UNDO_WINDOW_MS)
    return () => clearTimeout(timer)
  }, [kind, deletedCount, bannerAt, held, clearDeletedTasks, clearUndoBanner, setGoogleUndo])

  const open = visible && kind !== null
  const message = !open
    ? null
    : kind === 'google'
      ? (googleUndo?.text ?? '')
      : kind === 'deleted'
        ? deletedMessage()
        : kind === 'redo'
          ? t('undo.undone')
          : undoBanner
            ? toastText(t, undoBanner.text)
            : ''
  // 消えるときも、下へ沈む動きのあいだは前の文を出しておく（押せないようにする）
  const toast = usePresence(message)
  if (toast.shown === null) return null

  /** 何を消したか: 1 件ならタイトル、まとめてなら件数（一緒に消えたサブタスクは数えない） */
  function deletedMessage() {
    // 文を決めて消したもの（Google で消された予定など）
    if (recentDeletes.length === 1 && recentDeletes[0].label) return toastText(t, recentDeletes[0].label)
    const ids = new Set(deletedIds)
    const roots = deletedTasks.filter((x) => !x.parentId || !ids.has(x.parentId))
    if (roots.length === 1 && roots[0].title.trim()) return t('undo.taskDeleted', { title: toastTitle(roots[0].title) })
    if (roots.length > 1) return t('undo.tasksDeleted', { count: roots.length })
    return t('undo.message')
  }

  return (
    <Toast closing={toast.closing} onHoldChange={setHeld}>
      <span className="min-w-0 line-clamp-2">{toast.shown}</span>
      <button
        onClick={() => {
          if (kind === 'redo') {
            redoLastOperation()
            setRedoAt(null)
            setVisible(false)
            setHeld(false)
            return
          }
          // 元に戻せる操作（取り消しの履歴に入るもの）を戻したら、続けて「やり直す」を出す
          let offerRedo = false
          if (kind === 'google') {
            undoGoogleDelete()
          } else if (kind === 'deleted') {
            // トーストに出ている削除だけを戻す（あとにした別の操作は残す）。新しい削除から順に
            for (const batch of [...recentDeletes].reverse()) {
              if (batch.undoId === undefined || !undoOperation(batch.undoId)) undoDelete()
              else offerRedo = true
            }
          } else {
            if (undoBanner?.restoreTimer) restoreDiscardedTimer()
            else if (undoBanner?.restoreSleepTimer) restoreCancelledSleep()
            else if (undoBanner?.undoId !== undefined) offerRedo = undoOperation(undoBanner.undoId)
            else offerRedo = undoLastOperation()
            clearUndoBanner()
          }
          setVisible(false)
          setHeld(false)
          if (offerRedo) setRedoAt(Date.now())
        }}
        className={toastButtonClass()}
      >
        {kind === 'redo' ? t('shortcuts.redo') : t('undo.button')}
      </button>
      <span className="ml-1 hidden shrink-0 text-xs text-zinc-400 dark:text-zinc-500 sm:inline">
        {kind === 'redo' ? shortcutLabel(['mod', 'Shift', 'Z']) : shortcutLabel(['mod', 'Z'])}
      </span>
    </Toast>
  )
}
