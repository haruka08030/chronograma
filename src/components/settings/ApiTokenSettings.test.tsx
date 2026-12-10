import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ApiToken } from '../../lib/apiTokens'

const api = vi.hoisted(() => ({
  tokens: [] as ApiToken[],
  create: vi.fn(),
  revoke: vi.fn(),
}))

vi.mock('../../lib/supabase', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../lib/supabase')>()),
  isSupabaseConfigured: true,
}))
// 描くたびに別の user を返す（AuthContext と同じく、同じ人でも参照は替わりうる）
vi.mock('../../contexts/AuthContext', () => ({ useAuth: () => ({ user: { id: 'u1' } }) }))
vi.mock('../../lib/confirmDialog', () => ({ askConfirm: async () => true }))
vi.mock('../../lib/apiTokens', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../lib/apiTokens')>()),
  listApiTokens: async () => api.tokens,
  createApiToken: api.create,
  revokeApiToken: api.revoke,
}))

const { ApiTokenSettings } = await import('./ApiTokenSettings')

const TOKEN = 'chg_AbCd1234_' + 'x'.repeat(43)

beforeEach(() => {
  api.tokens = []
  api.create.mockReset()
  api.revoke.mockReset()
})

describe('API トークン', () => {
  it('発行すると平文をその場で 1 回だけ出し、一覧には先頭だけ出す', async () => {
    const user = userEvent.setup()
    api.create.mockResolvedValue({
      token: TOKEN,
      info: { id: 't1', name: 'Claude', prefix: 'AbCd1234', createdAt: '2026-11-28T00:00:00Z', lastUsedAt: null },
    })
    render(<ApiTokenSettings />)
    await screen.findByText(/A key that lets an AI/)
    await user.type(screen.getByRole('textbox', { name: 'Token name' }), 'Claude')
    await user.click(screen.getByRole('button', { name: 'Create' }))
    expect(api.create).toHaveBeenCalledWith('Claude')
    expect(await screen.findByRole('textbox', { name: 'API token' })).toHaveValue(TOKEN)
    expect(screen.getByText(/only time the token is shown/)).toBeInTheDocument()
    expect(screen.getByText('chg_AbCd1234_…')).toBeInTheDocument()
    expect(screen.getByText(/Never used/)).toBeInTheDocument()
  })

  it('開き直すと平文は出ない。取り消すと一覧から消える', async () => {
    const user = userEvent.setup()
    api.tokens = [{ id: 't1', name: 'Claude', prefix: 'AbCd1234', createdAt: '2026-11-28T00:00:00Z', lastUsedAt: '2026-11-29T03:00:00Z' }]
    api.revoke.mockResolvedValue({ ok: true })
    render(<ApiTokenSettings />)
    await screen.findByText('Claude')
    expect(screen.queryByRole('textbox', { name: 'API token' })).toBeNull()
    expect(screen.getByText(/Last used/)).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Revoke' }))
    expect(api.revoke).toHaveBeenCalledWith('t1')
    await waitFor(() => expect(screen.queryByText('Claude')).toBeNull())
  })
})
