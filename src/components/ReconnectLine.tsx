import { useTranslation } from 'react-i18next'
import { ERROR_TEXT, HINT_TEXT, PHRASE_WRAP } from './ui/textClass'
import { iconButtonClass } from './ui/iconButtonClass'
import { CloseIcon } from './icons'
import { tip } from '../lib/tooltip'

/**
 * 連携の接続が切れたときの 1 行（Google・Notion・Canvas で共通、#449・#450）。何が起きたかと、直すための 1 つのボタン。
 * × では消さない（つなぎ直すか、設定で外すまで出す）。Google に送れていない予定の 1 行も同じ形（`quiet`）。
 * そのままでもよい知らせ（通知がアプリを開いている間だけになった、など）は `onDismiss` で × を出す
 */
export function ReconnectLine({
  message,
  actionLabel,
  onAction,
  busy = false,
  detail,
  quiet = false,
  onDismiss,
  className = '',
}: {
  message: string
  actionLabel: string
  onAction: () => void
  busy?: boolean
  /** ボタンを押して失敗したときの説明など */
  detail?: string | null
  /** 急がない知らせ（赤くしない）。Google に送れていない予定など */
  quiet?: boolean
  /** × で閉じられる（そのままでもよい知らせだけ） */
  onDismiss?: () => void
  className?: string
}) {
  const { t } = useTranslation()
  return (
    <div className={`flex shrink-0 flex-wrap items-center gap-x-2 gap-y-1 py-1 text-xs ${className}`}>
      <span className={`min-w-0 flex-1 md:flex-none ${quiet ? HINT_TEXT : ERROR_TEXT} ${PHRASE_WRAP}`}>{message}</span>
      <button
        type="button"
        onClick={onAction}
        disabled={busy}
        className="shrink-0 rounded-md px-1.5 py-0.5 font-medium text-accent-600 transition-colors hover:bg-accent-50 disabled:opacity-50 dark:text-accent-400 dark:hover:bg-accent-500/10"
      >
        {actionLabel}
      </button>
      {onDismiss && (
        <button
          type="button"
          onClick={onDismiss}
          aria-label={t('common.close')}
          {...tip(t('common.close'))}
          className={iconButtonClass('ml-auto p-1')}
        >
          <CloseIcon className="h-3.5 w-3.5" />
        </button>
      )}
      {detail && <span className={`w-full ${ERROR_TEXT}`}>{detail}</span>}
    </div>
  )
}
