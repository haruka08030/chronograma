import { describe, expect, it } from 'vitest'
import i18n, { i18nReady } from './config'

describe('タブの題名（#782）', () => {
  it('表示中の言語のキャッチコピーになり、言語を変えると変わる', async () => {
    await i18nReady
    await i18n.changeLanguage('en')
    expect(document.title).toBe(`Chronograma — ${i18n.t('account.tagline')}`)
    expect(document.title).not.toMatch(/時間割/)
    await i18n.changeLanguage('ja')
    expect(document.title).toBe('Chronograma — 予定と実際のずれが見える時間割')
    await i18n.changeLanguage('en')
  })
})
