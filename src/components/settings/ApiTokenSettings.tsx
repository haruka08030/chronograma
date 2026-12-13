import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useAuth } from '../../contexts/AuthContext'
import { isSupabaseConfigured } from '../../lib/supabase'
import { ApiTokenError, createApiToken, listApiTokens, maskedToken, revokeApiToken, type ApiToken } from '../../lib/apiTokens'
import { askConfirm } from '../../lib/confirmDialog'
import { formatDate } from '../../lib/dateFormat'
import { SettingsGroup, SettingsLoadingRow, SettingsRow, Switch } from './SettingsPrimitives'
import { fieldClass } from '../ui/fieldClass'
import { ReauthCodeForm } from '../ReauthCodeForm'
import { buttonClass } from '../ui/buttonClass'
import { ERROR_TEXT, HINT_TEXT } from '../ui/textClass'

const field = fieldClass({}, 'min-w-0 flex-1')

/**
 * API トークン（#732）。Claude などの AI から To-Do・やりたいことを読み書きするための鍵を発行・取り消す。
 * 平文は発行した直後にこの画面で 1 回だけ出す（コピーしてもらう。閉じたら二度と出ない）
 */
export function ApiTokenSettings() {
  const { t } = useTranslation()
  const { user } = useAuth()
  const [tokens, setTokens] = useState<ApiToken[] | null>(null)
  const [created, setCreated] = useState<{ name: string; token: string } | null>(null)
  const [copied, setCopied] = useState(false)
  const [name, setName] = useState('')
  /** 書き込み（追加・変更・完了）も許可するか。既定は読むだけ（AI が読む文に紛れた指示で書き換えさせない） */
  const [allowWrite, setAllowWrite] = useState(false)
  /** サーバーがログインし直しを求めた（10 分より前のログイン）。コードでログインし直したら発行を送り直す */
  const [reauth, setReauth] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const errorText = (e: unknown) => {
    const code = e instanceof ApiTokenError ? e.code : null
    return t(`apiTokens.errors.${code ?? 'generic'}`, { defaultValue: t('apiTokens.errors.generic') })
  }

  const userId = user?.id ?? null
  useEffect(() => {
    if (!userId) return
    let cancelled = false
    listApiTokens()
      .then((list) => !cancelled && setTokens(list))
      .catch((e: unknown) => {
        if (cancelled) return
        setTokens([])
        setError(errorText(e))
      })
    return () => {
      cancelled = true
    }
    // errorText は言語だけで決まる。読み直すのはログインした人が替わったときだけ
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId])

  if (!isSupabaseConfigured) return null

  const create = async () => {
    const trimmed = name.trim()
    if (!trimmed) return
    setBusy(true)
    setError(null)
    try {
      const res = await createApiToken(trimmed, allowWrite ? 'write' : 'read')
      setCreated({ name: res.info.name, token: res.token })
      setCopied(false)
      setTokens((list) => [...(list ?? []), res.info])
      setName('')
      setAllowWrite(false)
    } catch (e) {
      if (e instanceof ApiTokenError && e.code === 'agent_reauth_required') setReauth(true)
      else setError(errorText(e))
    } finally {
      setBusy(false)
    }
  }

  const revoke = async (token: ApiToken) => {
    const ok = await askConfirm({
      message: t('apiTokens.revokeConfirm', { name: token.name }),
      confirmLabel: t('apiTokens.revoke'),
      danger: true,
    })
    if (!ok) return
    setBusy(true)
    setError(null)
    try {
      await revokeApiToken(token.id)
      setTokens((list) => (list ?? []).filter((x) => x.id !== token.id))
    } catch (e) {
      setError(errorText(e))
    } finally {
      setBusy(false)
    }
  }

  const copy = async () => {
    if (!created) return
    try {
      await navigator.clipboard.writeText(created.token)
      setCopied(true)
    } catch {
      // コピーできない端末では、欄を選んで手でコピーしてもらう
      setCopied(false)
    }
  }

  const scopeText = (tok: ApiToken) => (tok.scope === 'write' ? t('apiTokens.scopeWrite') : t('apiTokens.scopeRead'))

  const lastUsed = (tok: ApiToken) =>
    tok.lastUsedAt ? t('apiTokens.lastUsed', { date: formatDate(new Date(tok.lastUsedAt), 'monthDay') }) : t('apiTokens.neverUsed')

  return (
    <SettingsGroup id="settings-api-tokens" title={t('apiTokens.title')}>
      {!user ? (
        <SettingsRow label={t('apiTokens.needsLogin')} />
      ) : tokens === null ? (
        <SettingsLoadingRow label={t('common.loading')} />
      ) : (
        <>
          {tokens.length === 0 && !created && <p className={`px-4 py-3 ${HINT_TEXT}`}>{t('apiTokens.intro')}</p>}
          {created && (
            <div className="space-y-2 px-4 py-3">
              <p className="text-sm text-zinc-800 dark:text-zinc-200">{t('apiTokens.createdTitle', { name: created.name })}</p>
              <div className="flex items-center gap-2">
                <input
                  readOnly
                  value={created.token}
                  aria-label={t('apiTokens.tokenLabel')}
                  className={`${field} font-mono text-xs`}
                  onFocus={(e) => e.currentTarget.select()}
                />
                <button type="button" className={buttonClass({ variant: 'secondary', size: 'md' })} onClick={() => void copy()}>
                  {copied ? t('apiTokens.copied') : t('apiTokens.copy')}
                </button>
              </div>
              <p className={HINT_TEXT}>{t('apiTokens.shownOnce')}</p>
            </div>
          )}
          {tokens.map((tok) => (
            <SettingsRow
              key={tok.id}
              label={tok.name}
              help={
                <>
                  <span className="font-mono">{maskedToken(tok.prefix)}</span> · {scopeText(tok)} · {lastUsed(tok)}
                </>
              }
            >
              <button
                type="button"
                className={buttonClass({ variant: 'secondary', size: 'md' })}
                disabled={busy}
                onClick={() => void revoke(tok)}
              >
                {t('apiTokens.revoke')}
              </button>
            </SettingsRow>
          ))}
          {reauth && user.email ? (
            <div className="px-4 py-3">
              <ReauthCodeForm
                intro={t('apiTokens.reauthNeeded', { email: user.email })}
                confirmLabel={t('apiTokens.reauthConfirm')}
                confirmingLabel={t('apiTokens.creating')}
                onVerified={async () => {
                  setReauth(false)
                  await create()
                }}
                onCancel={() => setReauth(false)}
              />
            </div>
          ) : (
            <form
              className="space-y-2 px-4 py-3"
              onSubmit={(e) => {
                e.preventDefault()
                void create()
              }}
            >
              <div className="flex items-center gap-2">
                <input
                  value={name}
                  maxLength={100}
                  onChange={(e) => setName(e.target.value)}
                  placeholder={t('apiTokens.namePlaceholder')}
                  aria-label={t('apiTokens.nameLabel')}
                  className={field}
                />
                <button
                  type="submit"
                  className={`${buttonClass({ variant: 'secondary', size: 'md' })} disabled:opacity-50`}
                  disabled={busy || !name.trim()}
                >
                  {t('apiTokens.create')}
                </button>
              </div>
              <div className="flex items-start justify-between gap-4">
                <span className="text-sm text-zinc-800 dark:text-zinc-200">
                  {t('apiTokens.allowWrite')}
                  {allowWrite && <span className={`mt-0.5 block ${HINT_TEXT}`}>{t('apiTokens.allowWriteHint')}</span>}
                </span>
                <Switch checked={allowWrite} onChange={setAllowWrite} label={t('apiTokens.allowWrite')} />
              </div>
            </form>
          )}
        </>
      )}
      {error && <p className={`px-4 py-3 ${ERROR_TEXT}`}>{error}</p>}
    </SettingsGroup>
  )
}
