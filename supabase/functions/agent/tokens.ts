/**
 * 個人用アクセストークン（#732、表は `053_api_tokens.sql`）。
 * - 形は `chg_<prefix>_<秘密>`。prefix は英数字 8 文字（画面で見分ける・表を引く）、秘密は 32 バイトの乱数の base64url
 * - 表に置くのは SHA-256 のハッシュ（16 進）と prefix だけ。秘密は 256 ビットの乱数なので、遅いハッシュ（bcrypt など）は要らない
 * - 確かめるときは prefix で引いた行のハッシュと、受け取ったトークンのハッシュを定数時間で比べる（`sameHash`）
 * - トークンそのものはログ・エラーの文に出さない
 */

export const TOKEN_PREFIX = 'chg_'
const ALNUM = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789'
const TOKEN_RE = /^chg_([A-Za-z0-9]{8})_([A-Za-z0-9_-]{43})$/

function base64url(bytes: Uint8Array): string {
  let bin = ''
  for (const b of bytes) bin += String.fromCharCode(b)
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

/** 英数字 8 文字（偏りが出ないよう、62 で割り切れない値は捨てて引き直す） */
function randomPrefix(): string {
  let out = ''
  while (out.length < 8) {
    for (const b of crypto.getRandomValues(new Uint8Array(16))) {
      if (b < 248 && out.length < 8) out += ALNUM[b % 62]
    }
  }
  return out
}

export async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

/** 新しいトークン。平文（`token`）は発行の応答で 1 回だけ返し、表には `hash` と `prefix` だけを置く */
export async function generateToken(): Promise<{ token: string; prefix: string; hash: string }> {
  const prefix = randomPrefix()
  const token = `${TOKEN_PREFIX}${prefix}_${base64url(crypto.getRandomValues(new Uint8Array(32)))}`
  return { token, prefix, hash: await sha256Hex(token) }
}

/** Authorization の値がこの形のトークンなら prefix を返す（ログインの JWT や壊れた値は null） */
export function parseToken(bearer: string): { prefix: string } | null {
  const m = TOKEN_RE.exec(bearer)
  return m ? { prefix: m[1]! } : null
}

/** `Authorization: Bearer …` の中身。無い・形が違えば null */
export function bearerOf(header: string | null): string | null {
  const m = /^Bearer\s+(\S+)\s*$/i.exec(header ?? '')
  return m ? m[1]! : null
}

/** 長さの同じ 16 進の文字列を、どこで違っても同じ時間で比べる */
export function sameHash(a: string, b: string): boolean {
  if (a.length !== b.length) return false
  let diff = 0
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return diff === 0
}

/** トークンの名前（画面で付ける）。前後の空白を除いて 1〜100 文字 */
export function cleanTokenName(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  const name = raw.trim()
  return name.length >= 1 && name.length <= 100 ? name : null
}

/** 同時に使えるトークンの数（`053` のトリガーと同じ） */
export const MAX_ACTIVE_TOKENS = 10

/** 最終使用の時刻を書き直す間隔（毎回書かない） */
export const LAST_USED_WRITE_MS = 60 * 60 * 1000
