// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest'
import { authLinkErrorKey, parseAuthLinkError } from './authLinkError'

describe('parseAuthLinkError', () => {
  it('reads the error code Supabase puts in the hash', () => {
    expect(
      parseAuthLinkError('#error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid+or+has+expired&sb='),
    ).toBe('otp_expired')
  })

  it('falls back to the error when there is no code', () => {
    expect(parseAuthLinkError('#error=server_error')).toBe('server_error')
  })

  it('ignores a successful sign-in and empty hashes', () => {
    expect(parseAuthLinkError('#access_token=abc&refresh_token=def&type=magiclink')).toBeNull()
    expect(parseAuthLinkError('')).toBeNull()
  })
})

describe('authLinkErrorKey', () => {
  it('explains an expired or used link separately', () => {
    expect(authLinkErrorKey('otp_expired', false)).toBe('account.linkExpired')
    expect(authLinkErrorKey('access_denied', false)).toBe('account.linkFailed')
  })

  it('explains a cancelled or failed Google sign-in as such', () => {
    expect(authLinkErrorKey('access_denied', true)).toBe('account.googleFailed')
  })
})

describe('takeOAuthSignInReturn', () => {
  async function loadWith(hash: string) {
    vi.resetModules()
    sessionStorage.setItem('chronograma_oauth_sign_in', '1')
    window.history.replaceState(null, '', `/${hash}`)
    return import('./authLinkError')
  }

  it('Google のログインから戻ってきたら 1 回だけ true', async () => {
    const mod = await loadWith('')
    expect(mod.takeOAuthSignInReturn()).toBe(true)
    expect(mod.takeOAuthSignInReturn()).toBe(false)
  })

  it('やめた・失敗して戻ってきたら false', async () => {
    const mod = await loadWith('#error=access_denied')
    expect(mod.takeOAuthSignInReturn()).toBe(false)
  })
})
