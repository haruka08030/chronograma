import { useTranslation } from 'react-i18next'
import { useAuth } from '../contexts/AuthContext'
import { useTaskStore } from '../store/taskStore'
import { usePushLost } from '../lib/pushLost'
import { ReconnectLine } from './ReconnectLine'

/** アプリを閉じていても届いていた通知が届かなくなったときの 1 行（#470）。押すと設定の通知の欄へ */
export function PushLostNotice() {
  const { t } = useTranslation()
  const { user } = useAuth()
  const openSettingsWithScroll = useTaskStore((s) => s.openSettingsWithScroll)
  const { lost, dismiss } = usePushLost()
  // ログアウトしている間は、ログアウトの知らせの方を出す
  if (!user || !lost) return null
  return (
    <ReconnectLine
      quiet
      className="border-b border-zinc-200 px-4 dark:border-zinc-800"
      message={t('settings.pushLost')}
      actionLabel={t('settings.pushLostOpen')}
      onAction={() => openSettingsWithScroll('notifications')}
      onDismiss={dismiss}
    />
  )
}
