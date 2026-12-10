import { describe, expect, it } from 'vitest'
import { bearerOf, cleanTokenName, generateToken, parseToken, sameHash, sha256Hex } from './tokens.ts'

describe('generateToken', () => {
  it('chg_<prefix>_<秘密> の形で、ハッシュは平文の SHA-256、prefix は平文の先頭と同じ', async () => {
    const { token, prefix, hash } = await generateToken()
    expect(token).toMatch(/^chg_[A-Za-z0-9]{8}_[A-Za-z0-9_-]{43}$/)
    expect(token.slice(4, 12)).toBe(prefix)
    expect(hash).toBe(await sha256Hex(token))
    expect(hash).toMatch(/^[0-9a-f]{64}$/)
    expect(parseToken(token)).toEqual({ prefix })
  })

  it('毎回違う', async () => {
    const a = await generateToken()
    const b = await generateToken()
    expect(a.token).not.toBe(b.token)
    expect(a.hash).not.toBe(b.hash)
  })
})

describe('parseToken / bearerOf', () => {
  it('ログインの JWT や壊れた値はトークンとして読まない', () => {
    expect(parseToken('eyJhbGciOiJIUzI1NiJ9.e30.sig')).toBeNull()
    expect(parseToken('chg_short_x')).toBeNull()
    expect(parseToken(`chg_ABCDEFGH_${'a'.repeat(42)}`)).toBeNull()
  })

  it('Authorization: Bearer の中身だけ取り出す', () => {
    expect(bearerOf('Bearer abc')).toBe('abc')
    expect(bearerOf('bearer  abc ')).toBe('abc')
    expect(bearerOf('Basic abc')).toBeNull()
    expect(bearerOf(null)).toBeNull()
  })
})

describe('sameHash', () => {
  it('同じなら true、1 文字でも・長さが違えば false', () => {
    expect(sameHash('ab12', 'ab12')).toBe(true)
    expect(sameHash('ab12', 'ab13')).toBe(false)
    expect(sameHash('ab12', 'ab1')).toBe(false)
  })
})

describe('cleanTokenName', () => {
  it('前後の空白を除いて 1〜100 文字', () => {
    expect(cleanTokenName('  Claude  ')).toBe('Claude')
    expect(cleanTokenName('   ')).toBeNull()
    expect(cleanTokenName('x'.repeat(101))).toBeNull()
    expect(cleanTokenName(3)).toBeNull()
  })
})
