import type { FormEvent } from 'react'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useAuth } from '../contexts/AuthContext'
import {
  clearPendingEmailCode,
  dismissPendingEmailCode,
  pendingEmailCode,
  RESEND_WAIT_MS,
  savePendingEmailCode,
} from '../lib/pendingEmailCode'
import { buttonClass } from './ui/buttonClass'
import { HINT_TEXT, ERROR_TEXT } from './ui/textClass'
import { CodeInput, ResendCodeButton } from './EmailCodeParts'

/**
 * ログインし直す本人確認（サーバーが最近のログインを求めたとき、`_shared/reauth.ts`）。
 * ログイン中のメールアドレスにコードを送り、届いたコードでログインし直してから `onVerified` で元の操作をもう一度送る。
 * アカウントの削除（`AccountMenu`）と API トークンの発行（`ApiTokenSettings`）で共有する。
 * `persist` のときは、コードを見に行く間にアプリが閉じられても開き直したらコードの欄へ戻れるよう送った宛先を端末に残す（削除だけ）
 */
export function ReauthCodeForm({
  intro,
  confirmLabel,
  confirmingLabel,
  danger = false,
  persist = false,
  onVerified,
  onCancel,
}: {
  intro: string
  confirmLabel: string
  confirmingLabel: string
  danger?: boolean
  persist?: boolean
  onVerified: () => Promise<void> | void
  onCancel: () => void
}) {
  const { t } = useTranslation()
  const { user, signInWithOtp, verifyEmailOtp } = useAuth()
  const email = user?.email ?? null
  const resumed = persist && email ? pendingEmailCode('reauth') : null
  const [step, setStep] = useState<'needed' | 'codeSent'>(() => (resumed?.email === email ? 'codeSent' : 'needed'))
  const [code, setCode] = useState('')
  /** この時刻までは送り直せない（Supabase が待たせる） */
  const [resendAt, setResendAt] = useState(() => (resumed ? resumed.sentAt + RESEND_WAIT_MS : 0))
  const [pending, setPending] = useState(false)
  const [message, setMessage] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  // 欄を離れたら、開き直してもコードの欄へ連れ戻さない（コードは押せば打てる）
  const stepRef = useRef(step)
  useEffect(() => {
    stepRef.current = step
  })
  useEffect(
    () => () => {
      if (persist && stepRef.current === 'codeSent') dismissPendingEmailCode('reauth')
    },
    [persist],
  )

  if (!email) return <p className={ERROR_TEXT}>{t('account.reauthSignInAgain')}</p>

  const send = async () => {
    setError(null)
    setMessage(null)
    setPending(true)
    const res = await signInWithOtp(email)
    setPending(false)
    if (res.error) {
      setError(res.error)
      if (res.retryAfter != null) setResendAt(Date.now() + res.retryAfter * 1000)
      return
    }
    if (persist) savePendingEmailCode('reauth', email)
    setResendAt(Date.now() + RESEND_WAIT_MS)
    setStep('codeSent')
    setCode('')
    setMessage(t('account.reauthCodeSent'))
  }

  const confirm = async (e: FormEvent) => {
    e.preventDefault()
    if (!code.trim()) return
    setError(null)
    setPending(true)
    const res = await verifyEmailOtp(email, code)
    if (res.error) {
      setPending(false)
      setError(res.error)
      return
    }
    if (persist) clearPendingEmailCode('reauth')
    try {
      await onVerified()
    } finally {
      setPending(false)
    }
  }

  const cancel = () => {
    if (persist) clearPendingEmailCode('reauth')
    onCancel()
  }

  return (
    <form onSubmit={(e) => void confirm(e)} className="flex max-w-sm flex-col gap-2">
      <p className={`break-all ${HINT_TEXT}`}>{intro}</p>
      {step === 'codeSent' && <CodeInput value={code} onChange={setCode} />}
      {message && <p className="text-xs text-emerald-600 dark:text-emerald-400">{message}</p>}
      <div className="flex flex-wrap gap-2">
        {step === 'codeSent' && (
          <button
            type="submit"
            disabled={pending || !code.trim()}
            className={buttonClass({ variant: danger ? 'danger' : 'secondary', size: 'sm' })}
          >
            {pending ? confirmingLabel : confirmLabel}
          </button>
        )}
        {step === 'codeSent' ? (
          <ResendCodeButton key={resendAt} resendAt={resendAt} disabled={pending} onClick={() => void send()} />
        ) : (
          <button
            type="button"
            onClick={() => void send()}
            disabled={pending}
            className={buttonClass({ variant: 'secondary', size: 'sm' })}
          >
            {pending ? t('account.sending') : t('account.reauthSend')}
          </button>
        )}
        <button type="button" onClick={cancel} disabled={pending} className={buttonClass({ variant: 'ghost', size: 'sm' })}>
          {t('common.cancel')}
        </button>
      </div>
      {error && <p className={ERROR_TEXT}>{error}</p>}
    </form>
  )
}
