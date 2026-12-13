import { useEffect, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { useTaskStore } from '../../store/taskStore'
import { openTaskMenu } from '../../lib/overlays'
import { CloseIcon, TrashIcon } from '../icons'
import { INVERSE_SURFACE } from './surface'
import { FLOAT_BOTTOM, FLOAT_BOTTOM_ABOVE_TIMER } from './toastClass'

export interface SelectionAction {
  label: string
  icon?: ReactNode
  onClick: () => void
}

/**
 * 行を選んでいる間だけ下に浮かぶバー（To-Do 一覧・検索結果・今日の計画・アーカイブ・ゴミ箱で共通）。
 * 何件選んでいるかと、その画面でよく使う操作・削除を並べ、残りは「操作」でタスクのメニューを開く。
 * 見出しの「選ぶ」で入った（`selecting`）ときは 0 件でも出し、「行を押して選ぶ」と「すべて選択」だけにする。
 * 全部を選んでいなければ「すべて選択」（`onSelectAll`）を出す。
 * 操作したら選択を外す。スマホ幅は印のある操作を印だけにして 1 行に収め、入らなければ折り返す
 */
export function SelectionBarBody({
  selectedIds,
  actions = [],
  onClear,
  onOpenMenu,
  selecting = false,
  onSelectAll,
  allSelected = false,
  onDelete,
  menu = true,
}: {
  selectedIds: ReadonlySet<string>
  actions?: SelectionAction[]
  onClear: () => void
  /** 「操作」で開くメニュー（(x, y) の上に出す）。省略するとタスクの右クリックメニュー */
  onOpenMenu?: (x: number, y: number) => void
  /** 見出しの「選ぶ」で選択に入っている（0 件でもバーを出す） */
  selecting?: boolean
  /** 「すべて選択」（その画面で操作できる行を全部） */
  onSelectAll?: () => void
  allSelected?: boolean
  /** 「削除」（元に戻す付きで消す）。渡さない画面（ゴミ箱など）は出さない */
  onDelete?: (ids: string[]) => void
  /** 「操作」（メニュー）を出すか。タイムラインのタイルを選んでいる間は出さない（動かすだけ、#786） */
  menu?: boolean
}) {
  const { t } = useTranslation()
  const timerOpen = useTaskStore((s) => s.activeTimer !== null)
  const open = selectedIds.size > 0 || selecting
  const none = selectedIds.size === 0
  // バーが一番下の行に重ならないよう、出ている間はスクロールする面の下に余白を足す（`timer-safe`、index.css）
  useEffect(() => {
    if (!open) return
    document.documentElement.dataset.selectionOpen = ''
    return () => {
      delete document.documentElement.dataset.selectionOpen
    }
  }, [open])
  if (!open) return null
  const button =
    'touch-hit whitespace-nowrap rounded-full px-3 py-1.5 font-medium max-[359px]:px-2 transition-colors touch-manipulation hover:bg-white/15 dark:hover:bg-zinc-900/10'
  return (
    <div
      data-selection-bar
      className={`fixed left-1/2 z-40 w-max max-w-[calc(100vw-1rem)] -translate-x-1/2 animate-toast-in ${timerOpen ? FLOAT_BOTTOM_ABOVE_TIMER : FLOAT_BOTTOM}`}
    >
      <div
        role="toolbar"
        aria-label={t('taskList.selectedCount', { count: selectedIds.size })}
        className={`flex flex-wrap items-center justify-center gap-0.5 rounded-3xl py-1 pl-4 pr-1 text-sm max-[359px]:pl-3 ${INVERSE_SURFACE}`}
      >
        <span className="mr-2 whitespace-nowrap tabular-nums max-[359px]:mr-0.5">
          {none ? t('taskList.selectingHint') : t('taskList.selectedCount', { count: selectedIds.size })}
        </span>
        {onSelectAll && !allSelected && (none || !selecting) && (
          <button type="button" data-select-all className={button} onClick={onSelectAll}>
            {t('taskList.selectAllRows')}
          </button>
        )}
        {!none &&
          actions.map((a) => (
            <button
              key={a.label}
              type="button"
              className={`inline-flex items-center gap-1.5 ${button}`}
              onClick={() => {
                a.onClick()
                onClear()
              }}
            >
              {/* スマホ幅は印だけ（1 行に収める）。名前は読み上げに残す */}
              {a.icon}
              <span className={a.icon ? 'max-sm:sr-only' : ''}>{a.label}</span>
            </button>
          ))}
        {!none && onDelete && (
          <button
            type="button"
            data-selection-delete
            className={`inline-flex items-center gap-1.5 ${button}`}
            onClick={() => {
              onDelete([...selectedIds])
              onClear()
            }}
          >
            <TrashIcon className="h-3.5 w-3.5" />
            <span className="max-sm:sr-only">{t('common.delete')}</span>
          </button>
        )}
        {!none && menu && (
          <button
            type="button"
            className={button}
            onClick={(e) => {
              const r = e.currentTarget.getBoundingClientRect()
              if (onOpenMenu) {
                onOpenMenu(r.left, r.top)
                return
              }
              openTaskMenu({ kind: 'task', x: r.left, y: r.top, taskIds: [...selectedIds], above: true, onDone: onClear })
            }}
          >
            {t('taskMenu.actions')}
          </button>
        )}
        <button type="button" aria-label={t('taskList.clearSelection')} className={`p-2 ${button}`} onClick={onClear}>
          <CloseIcon className="h-4 w-4" />
        </button>
      </div>
    </div>
  )
}
