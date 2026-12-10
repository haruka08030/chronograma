import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { buttonClass } from './ui/buttonClass'
import { fieldClass } from './ui/fieldClass'

/**
 * メールのコードの欄と「コードを送り直す」。ログイン（`AccountMenu`）と、ログインし直す本人確認（`ReauthCodeForm`）で共有する
 */

/** メールに届いたコードの欄。出たらすぐ打てるようカーソルを入れる（スマホでもう一度押さなくていい） */
export function CodeInput({ value, onChange }: { value: string; onChange: (code: string) => void }) {
  const { t } = useTranslation()
  return (
    <input
      type="text"
      inputMode="numeric"
      autoComplete="one-time-code"
      pattern="[0-9]*"
      maxLength={10}
      placeholder={t('account.codePlaceholder')}
      aria-label={t('account.codePlaceholder')}
      value={value}
      onChange={(e) => onChange(e.target.value.replace(/\D/g, ''))}
      autoFocus
      className={fieldClass({}, 'w-full tracking-widest')}
    />
  )
}

/**
 * コードを送り直す。Supabase が待たせる間は残り秒数を出して押せない（押して断られる、にしない）。
 * 送るたびに `key={resendAt}` で作り直して数え直す
 */
export function ResendCodeButton({ resendAt, disabled, onClick }: { resendAt: number; disabled: boolean; onClick: () => void }) {
  const { t } = useTranslation()
  const [now, setNow] = useState(() => Date.now())
  const waiting = resendAt > now
  useEffect(() => {
    if (resendAt <= Date.now()) return
    const id = window.setInterval(() => {
      setNow(Date.now())
      if (Date.now() >= resendAt) window.clearInterval(id)
    }, 1000)
    return () => window.clearInterval(id)
  }, [resendAt])
  return (
    <button type="button" onClick={onClick} disabled={disabled || waiting} className={buttonClass({ variant: 'ghost', size: 'sm' })}>
      {waiting ? t('account.resendCodeIn', { count: Math.ceil((resendAt - now) / 1000) }) : t('account.resendCode')}
    </button>
  )
}
