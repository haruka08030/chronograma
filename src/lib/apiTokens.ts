import { readFunctionErrorBody } from './functionError'
import { getSupabase } from './supabase'

/**
 * 個人用アクセストークン（#732）。Claude などの AI が Edge Function `agent` で To-Do・やりたいことを読み書きするための鍵。
 * 発行・一覧・取り消しは `agent` をログインのまま呼ぶ（表 `api_tokens` はブラウザから読めない）。
 * 平文は発行の応答で 1 回だけ届き、どこにも保存しない（画面に出してコピーしてもらうだけ）
 */

export type ApiToken = { id: string; name: string; prefix: string; createdAt: string; lastUsedAt: string | null }

/** サーバーが返すエラーコード（`agent_token_limit` など）。画面ではこれを訳す */
export class ApiTokenError extends Error {
  code: string | null
  constructor(code: string | null, message: string) {
    super(message)
    this.code = code
  }
}

async function invokeAgent<T>(body: Record<string, unknown>): Promise<T> {
  const sb = getSupabase()
  if (!sb) throw new ApiTokenError(null, 'Supabase is not configured')
  const { data, error } = await sb.functions.invoke('agent', { body })
  if (error) {
    const b = await readFunctionErrorBody(error)
    throw new ApiTokenError(b?.code ?? null, b?.error ?? b?.code ?? error.message)
  }
  return data as T
}

export const listApiTokens = async () => (await invokeAgent<{ tokens: ApiToken[] }>({ action: 'token.list' })).tokens
export const createApiToken = (name: string) => invokeAgent<{ token: string; info: ApiToken }>({ action: 'token.create', name })
export const revokeApiToken = (id: string) => invokeAgent<{ ok: true }>({ action: 'token.revoke', id })

/** 一覧に出すトークンの見分け（先頭だけ。残りは伏せる） */
export function maskedToken(prefix: string): string {
  return `chg_${prefix}_…`
}
