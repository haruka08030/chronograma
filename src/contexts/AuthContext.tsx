import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import type { AuthChangeEvent, Session, SupabaseClient, User } from '@supabase/supabase-js'
import { googleConnectionState, handleGoogleOAuthCallback, hasGoogleOAuthCallbackInUrl, localizeGoogleError } from '../lib/googleCalendar'
import i18n from '../i18n/config'
import { isNetworkErrorMessage, otpRateLimit } from '../lib/errorMessages'
import { setErrorReportUser } from '../lib/errorReport'
import { markOAuthSignInStarted, pendingAuthLinkError, takeOAuthSignInReturn } from '../lib/authLinkError'
import { clearPendingEmailCode, pendingEmailCode } from '../lib/pendingEmailCode'
import { shouldReturnToEmailCode } from '../lib/pendingEmailCode'
import {
  AUTH_TOKEN_KEY,
  getSupabase,
  isSupabaseConfigured,
  loadSupabase,
  needsSupabaseAtStart,
  onSupabaseLoaded,
  signOutThisDevice,
} from '../lib/supabase'
import { useTaskStore } from '../store/taskStore'
import {
  googleCanWriteHint,
  markGoogleConnectionLost,
  rememberGoogleConnected,
  wasGoogleConnected,
  wasGoogleConnectionLost,
} from '../lib/googleConnectedHint'
import { noteSignedOut, noteUserSignOut } from '../lib/signedOutNotice'
import { clearDeletedAccount, clearLocalAccountState, isAccountGone } from '../lib/accountBoundary'
import { readFunctionErrorBody } from '../lib/functionError'
import { detachWebPush } from '../lib/webPush'

export type AuthContextValue = {
  session: Session | null
  user: User | null
  loading: boolean
  /** `retryAfter` は送りすぎで待つ秒数（わかるとき） */
  signInWithOtp: (email: string) => Promise<{ error?: string; retryAfter?: number }>
  verifyEmailOtp: (email: string, token: string) => Promise<{ error?: string }>
  /** Google の画面に移る。戻ってきたら Supabase がセッションを作る（同じメールのアカウントがあればそこに入る） */
  signInWithGoogle: () => Promise<{ error?: string }>
  signOut: () => Promise<void>
  /**
   * アカウントとクラウドのデータを全部消し、この端末のデータと自動バックアップも消す。
   * 最近ログインしていないセッションでは消さず `reauthRequired`（ログインし直してから呼び直す）
   */
  deleteAccount: () => Promise<{ error?: string; reauthRequired?: boolean }>
}

const AuthContext = createContext<AuthContextValue | null>(null)

/** Supabase の設定が無い（開発用の環境）ときのエラー */
const notConfigured = () => ({ error: i18n.t('account.notConfigured') })

const noopAuth: AuthContextValue = {
  session: null,
  user: null,
  loading: false,
  signInWithOtp: async () => notConfigured(),
  verifyEmailOtp: async () => notConfigured(),
  signInWithGoogle: async () => notConfigured(),
  signOut: async () => {},
  deleteAccount: async () => notConfigured(),
}

const GOOGLE_AUTH_EVENTS = new Set<AuthChangeEvent>(['SIGNED_IN', 'USER_UPDATED', 'TOKEN_REFRESHED', 'INITIAL_SESSION'])

const STATUS_SYNC_EVENTS = new Set<AuthChangeEvent>(['INITIAL_SESSION', 'SIGNED_IN', 'USER_UPDATED'])

let googleSyncQueue: Promise<void> = Promise.resolve()

function enqueueGoogleSync(task: () => Promise<void>) {
  googleSyncQueue = googleSyncQueue.then(task).catch((err) => {
    console.error('Google sync task failed:', err)
  })
}

/**
 * 連携しているかをもう確かめた人。起動時はセッションの読み出しと INITIAL_SESSION・SIGNED_IN の通知が続けて来るので、
 * 同じ人には 1 回だけ確かめる（毎回聞くと、予定の取得がその分だけ遅れる）。ログアウトで空にする
 */
let googleCheckedFor: string | null = null

async function handleGoogleAuthSideEffects(event: AuthChangeEvent, userId: string) {
  // 直接 Google OAuth の ?code= は、どの画面に戻ってきても必ず交換する。
  // （以前は plan-vs-actual が mount されたときだけ処理していたため取りこぼしていた）
  if (hasGoogleOAuthCallbackInUrl()) {
    try {
      const handled = await handleGoogleOAuthCallback()
      if (handled) {
        const connected = (await googleConnectionState()) === 'connected'
        useTaskStore.getState().setGoogleConnected(connected)
        useTaskStore.getState().setGoogleConnectionError(connected ? null : useTaskStore.getState().googleConnectionError)
        if (connected) {
          rememberGoogleConnected(userId)
          googleCheckedFor = userId
          // 戻ってきただけでは、つながったか分からない（#729）
          useTaskStore.getState().showMoveBanner({ key: 'googleSettings.connectedNotice' })
          return
        }
      }
    } catch (err) {
      const raw = err instanceof Error ? err.message : 'Google OAuth callback failed'
      useTaskStore.getState().setGoogleConnected(false)
      useTaskStore.getState().setGoogleConnectionError(localizeGoogleError(raw, (key) => i18n.t(key)))
      return
    }
  }

  // TOKEN_REFRESHED では接続状態を下げない（store 完了前の status が false になりやすい）
  if (!STATUS_SYNC_EVENTS.has(event)) {
    return
  }

  if (googleCheckedFor === userId) return
  googleCheckedFor = userId

  // この端末で前につながっていたなら、聞かずにすぐ予定を取りに行く（つながっていなければ予定の取得が断り、連携を外す）
  if (wasGoogleConnected(userId)) {
    useTaskStore.getState().setGoogleConnected(true)
    // 書き込めると分かっていれば、カレンダーを開く前からアプリの予定を Google に送る
    if (googleCanWriteHint(userId)) useTaskStore.getState().setGoogleCanWrite(true)
    return
  }

  // Google でログインしただけではカレンダーはつながらない（連携は設定から別に許可する）。
  // ログインの方法によらず、サーバーに連携があるかだけを見る
  try {
    const state = await googleConnectionState()
    const connected = state === 'connected'
    useTaskStore.getState().setGoogleConnected(connected)
    if (connected) {
      useTaskStore.getState().setGoogleConnectionError(null)
      rememberGoogleConnected(userId)
    } else if (state === 'lost' || wasGoogleConnectionLost(userId)) {
      // 切れている（この端末で初めて分かったときも）。つなぎ直すまで「もう一度つなぐ」を出し続ける
      useTaskStore.getState().setGoogleReconnectNeeded(true)
      markGoogleConnectionLost(userId)
    }
  } catch {
    useTaskStore.getState().setGoogleConnected(false)
  }
}

/**
 * いま自分でログインし終えたか（開き直して戻ったセッションでは false）。
 * Google はログインに出たしるしを持って戻ってきたとき、メールはリンク・コードを送った宛先が残っている間の SIGNED_IN
 */
function signInJustFinished(event: AuthChangeEvent): boolean {
  if ((event === 'SIGNED_IN' || event === 'INITIAL_SESSION') && takeOAuthSignInReturn()) return true
  if (event === 'SIGNED_IN' && pendingEmailCode('signIn')) {
    clearPendingEmailCode('signIn')
    return true
  }
  return false
}

/** 最後にログインしていた人。SIGNED_OUT のときはもうセッションが無いので、控えの持ち主はここから取る */
let lastUserId: string | null = null
/** 最後のアクセストークン。SIGNED_OUT の後に、アカウントがまだあるかをこれで聞く */
let lastAccessToken: string | null = null
/** セッションのあるイベントの数。アカウントがあるかを聞いている間にログインし直したら、前の片付けはしない */
let sessionSeq = 0

/**
 * ログアウトした（他のタブ・期限切れを含む）ときの片付け。別の端末でアカウントを消されると、この端末はトークンを更新できず
 * ここに来る。そのときは最後のアクセストークン（更新の少し前なのでまだ使える）で聞き、アカウントがもう無ければ控えを取らずに消す
 */
async function onSignedOut(sb: SupabaseClient): Promise<void> {
  const userId = lastUserId
  const token = lastAccessToken
  const seq = sessionSeq
  // 聞くのは 1 回だけ。ログアウトした後のトークンで聞くと auth-js がもう一度 SIGNED_OUT を出すことがあり、繰り返さないように
  lastAccessToken = null
  const gone = Boolean(userId && token && (await isAccountGone(sb, token)))
  // 自分でログアウトしたのでなければ、次に開いたときにも理由を出す（#468）
  if (userId && seq === sessionSeq) noteSignedOut(gone ? 'deleted' : 'expired', userId)
  if (gone && userId) {
    if (seq !== sessionSeq) return
    await clearDeletedAccount(userId)
  }
  if (seq !== sessionSeq) return
  await clearLocalAccountState(userId)
}

/** ログインを始めるときに Supabase を読む。読めなければ（オフラインなど）画面に出すエラー */
async function loadClient(): Promise<SupabaseClient | { error: string }> {
  try {
    const sb = getSupabase() ?? (await loadSupabase())
    return sb ?? notConfigured()
  } catch (err) {
    console.error('Failed to load Supabase:', err)
    return { error: i18n.t('account.networkError') }
  }
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null)
  // ログインしていない（セッションが保存されていない）人は Supabase を読まないので、待つものも無い
  const [loading, setLoading] = useState(() => getSupabase() !== null || needsSupabaseAtStart())

  useEffect(() => {
    if (!isSupabaseConfigured) return

    // ログイン用リンクが使えなかった（期限切れ・使用済み）。理由はアカウント欄に出す
    if (pendingAuthLinkError()) useTaskStore.getState().openSettingsWithScroll('account')
    // メールのコードを見に行くあいだにアプリが閉じられた（読み込み直された）。開き直したらコードを打つ欄へ戻す
    else if (needsSupabaseAtStart() ? shouldReturnToEmailCode('reauth') : shouldReturnToEmailCode('signIn')) {
      useTaskStore.getState().openSettingsWithScroll('account')
    }

    let unsubscribe: (() => void) | null = null
    /** 読み込んだクライアントのセッションを読み、変化を受ける（起動時・ログインを始めたとき・ほかのタブでログインしたとき） */
    const attach = (sb: SupabaseClient) => {
      if (unsubscribe) return
      sb.auth
        .getSession()
        .then(({ data: { session: s } }) => {
          if (s) {
            lastUserId = s.user.id
            lastAccessToken = s.access_token
            sessionSeq++
          }
          setSession(s)
          if (s) {
            enqueueGoogleSync(() => handleGoogleAuthSideEffects('INITIAL_SESSION', s.user.id))
          }
        })
        .catch((err) => {
          console.error('Failed to get session:', err)
        })
        .finally(() => {
          setLoading(false)
        })

      const { data: sub } = sb.auth.onAuthStateChange((event, s) => {
        setSession(s)
        if (s) {
          lastUserId = s.user.id
          lastAccessToken = s.access_token
          sessionSeq++
        }

        if (s && signInJustFinished(event)) {
          // Google のログインではメールも届かないので、ログインできたことをここで知らせる（#729）
          useTaskStore.getState().showMoveBanner({ key: 'account.signedInNotice', params: { email: s.user.email ?? '' } })
        }

        if (s && GOOGLE_AUTH_EVENTS.has(event)) {
          enqueueGoogleSync(() => handleGoogleAuthSideEffects(event, s.user.id))
        }

        if (event === 'SIGNED_OUT') {
          googleCheckedFor = null
          void onSignedOut(sb)
        }
      })
      unsubscribe = () => sub.subscription.unsubscribe()
    }

    const sb = getSupabase()
    const stopListening = onSupabaseLoaded(attach)
    if (!sb && needsSupabaseAtStart()) {
      loadSupabase().catch((err: unknown) => {
        console.error('Failed to load Supabase:', err)
        setLoading(false)
      })
    } else if (sb) attach(sb)
    // ほかのタブでログインした（まだ Supabase を読んでいないこのタブにはイベントが届かない）。読んで同じセッションに入る
    const onStorage = (e: StorageEvent) => {
      if (e.key && e.newValue && AUTH_TOKEN_KEY.test(e.key)) void loadSupabase().catch(() => {})
    }
    window.addEventListener('storage', onStorage)
    return () => {
      stopListening()
      window.removeEventListener('storage', onStorage)
      unsubscribe?.()
    }
  }, [])

  // エラーの報告はログイン中の人として送る（ログアウトしたら送らない）
  const reportUserId = session?.user.id ?? null
  useEffect(() => setErrorReportUser(reportUserId), [reportUserId])

  const value = useMemo<AuthContextValue>(
    () => ({
      session,
      user: session?.user ?? null,
      loading,
      signInWithOtp: async (email: string) => {
        const sb = await loadClient()
        if ('error' in sb) return sb
        try {
          const { error } = await sb.auth.signInWithOtp({
            email: email.trim(),
            options: {
              emailRedirectTo: typeof window !== 'undefined' ? window.location.origin : undefined,
            },
          })
          if (!error) return {}
          if (isNetworkErrorMessage(error.message)) return { error: i18n.t('account.networkError') }
          // 送りすぎは英語のまま出さず、待てば送れることを伝える
          const limit = otpRateLimit(error)
          if (limit) {
            if (limit.seconds != null)
              return { error: i18n.t('account.otpWaitSeconds', { count: limit.seconds }), retryAfter: limit.seconds }
            return { error: i18n.t('account.otpRateLimited') }
          }
          return { error: error.message }
        } catch (err) {
          const message = err instanceof Error ? err.message : ''
          if (isNetworkErrorMessage(message)) return { error: i18n.t('account.networkError') }
          return { error: message || i18n.t('account.genericError') }
        }
      },
      // ホーム画面に追加した PWA ではメールのリンクが Safari 側で開き、
      // セッションが PWA に渡らない。メール内のコードをアプリ内で入力して検証する。
      verifyEmailOtp: async (email: string, token: string) => {
        const sb = await loadClient()
        if ('error' in sb) return sb
        try {
          const { error } = await sb.auth.verifyOtp({
            email: email.trim(),
            token: token.trim(),
            type: 'email',
          })
          if (!error) return {}
          if (isNetworkErrorMessage(error.message)) return { error: i18n.t('account.networkError') }
          return { error: i18n.t('account.invalidCode') }
        } catch (err) {
          const message = err instanceof Error ? err.message : ''
          if (isNetworkErrorMessage(message)) return { error: i18n.t('account.networkError') }
          return { error: message || i18n.t('account.genericError') }
        }
      },
      signInWithGoogle: async () => {
        const sb = await loadClient()
        if ('error' in sb) return sb
        // 戻りが失敗（キャンセルなど）だったとき、メールのリンクの失敗と区別して出すため
        markOAuthSignInStarted()
        const { error } = await sb.auth.signInWithOAuth({
          provider: 'google',
          options: {
            redirectTo: typeof window !== 'undefined' ? window.location.origin : undefined,
            // 毎回アカウントを選ばせる（共用 PC・複数アカウントの人が別のアカウントに入らないように）
            queryParams: { prompt: 'select_account' },
          },
        })
        if (!error) return {}
        if (isNetworkErrorMessage(error.message)) return { error: i18n.t('account.networkError') }
        return { error: i18n.t('account.googleFailed') }
      },
      signOut: async () => {
        // 自分でログアウトした（理由の知らせは出さない）
        noteUserSignOut()
        const sb = getSupabase()
        // 通知の行は RLS 上ログイン中にしか消せないので、セッションを切る前に外す
        await detachWebPush()
        // この端末のセッションだけを切る。既定（global）だとほかの端末もログアウトされ、
        // そちらの Google 連携まで外れたように見えていた。オフラインでも端末からは確実に消す
        if (sb) await signOutThisDevice(sb)
        setSession(null)
        // 他のタブや期限切れでも SIGNED_OUT で同じ処理が走る。ここでも呼んで確実に消す（2 回目は何もしない）
        await clearLocalAccountState(session?.user.id ?? null)
      },
      deleteAccount: async () => {
        noteUserSignOut()
        const sb = getSupabase()
        const userId = session?.user.id
        if (!sb || !userId) return { error: i18n.t('account.genericError') }
        try {
          const { data, error } = await sb.functions.invoke('account', { body: { action: 'delete' } })
          if (error || (data as { ok?: boolean } | null)?.ok !== true) {
            const body = await readFunctionErrorBody(error)
            // 10 分より前のログインでは消せない（サーバーの本人確認）。ログインし直してから呼び直す
            if (body?.code === 'reauth_required') return { reauthRequired: true }
            const message = body ? body.error : error?.message
            if (message && isNetworkErrorMessage(message)) return { error: i18n.t('account.networkError') }
            return { error: i18n.t('account.deleteFailed') }
          }
        } catch (err) {
          const message = err instanceof Error ? err.message : ''
          return { error: i18n.t(isNetworkErrorMessage(message) ? 'account.networkError' : 'account.deleteFailed') }
        }
        // 消したデータの控えは残さない（clearLocalAccountState より先に空にする。別の端末で消されたときと同じ片付け）
        await clearDeletedAccount(userId)
        // ユーザーはもう無いので、サーバーに問い合わせずこの端末のセッションだけ消す
        await signOutThisDevice(sb)
        setSession(null)
        await clearLocalAccountState(userId)
        return {}
      },
    }),
    [session, loading],
  )

  if (!isSupabaseConfigured) {
    return <>{children}</>
  }

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

// Fast refresh: hook is intentionally co-located with provider.
// eslint-disable-next-line react-refresh/only-export-components
export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext)
  return ctx ?? noopAuth
}
