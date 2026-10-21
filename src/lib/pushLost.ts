import { useEffect, useState, useSyncExternalStore } from 'react'
import { subscribeWebPushStatus, webPushStatus, type WebPushStatus } from './webPush'

/**
 * アプリを閉じていても届いていた通知が、届かなくなった（#470）。設定の通知の欄には #495 で出しているが、
 * 設定を開かないと気づけないので、この端末で一度「閉じていても届く」になったことがあれば、画面の上にも出す。
 * もともと届かないブラウザ（ホーム画面に追加していない iPhone など）では出さない（設定に説明がある）。
 * 自分で通知を切ったら出さない。× で閉じたら、次にまた届くようになるまで出さない
 */
const WAS_ACTIVE_KEY = 'chronograma.pushWasActive'
const DISMISSED_KEY = 'chronograma.pushLostDismissed'

function read(key: string): boolean {
  try {
    return localStorage.getItem(key) === '1'
  } catch {
    return false
  }
}
function write(key: string, on: boolean): void {
  try {
    if (on) localStorage.setItem(key, '1')
    else localStorage.removeItem(key)
  } catch {
    /* 覚えられなければ、知らせを出さない・出し続けるだけ */
  }
}

/** 届き方が変わった（覚え直す） */
export function notePushStatus(status: WebPushStatus): void {
  if (status === 'active') {
    write(WAS_ACTIVE_KEY, true)
    write(DISMISSED_KEY, false)
  } else if (status === 'off') {
    // 自分で通知を全部切った
    write(WAS_ACTIVE_KEY, false)
    write(DISMISSED_KEY, false)
  }
}

export function isPushLost(status: WebPushStatus): boolean {
  return (status === 'failed' || status === 'tab-only') && read(WAS_ACTIVE_KEY) && !read(DISMISSED_KEY)
}

/** 届かなくなったか。閉じる（`dismiss`）と、次に届くようになるまで出さない */
export function usePushLost(): { lost: boolean; dismiss: () => void } {
  const status = useSyncExternalStore(subscribeWebPushStatus, webPushStatus)
  const [, rerender] = useState(0)
  useEffect(() => notePushStatus(status), [status])
  return {
    lost: isPushLost(status),
    dismiss: () => {
      write(DISMISSED_KEY, true)
      rerender((n) => n + 1)
    },
  }
}
