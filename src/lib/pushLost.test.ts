// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest'
import { isPushLost, notePushStatus } from './pushLost'

beforeEach(() => localStorage.clear())

describe('通知が届かなくなったか（#470）', () => {
  it('一度「閉じていても届く」になった端末で、失敗・未許可になったら届かなくなった', () => {
    notePushStatus('active')
    expect(isPushLost('active')).toBe(false)
    expect(isPushLost('failed')).toBe(true)
    expect(isPushLost('tab-only')).toBe(true)
  })

  it('もともと届かないブラウザ・まだ確かめていないときは出さない', () => {
    expect(isPushLost('failed')).toBe(false)
    notePushStatus('active')
    expect(isPushLost('unsupported')).toBe(false)
    expect(isPushLost('unknown')).toBe(false)
  })

  it('自分で通知を切ったら出さない', () => {
    notePushStatus('active')
    notePushStatus('off')
    expect(isPushLost('tab-only')).toBe(false)
  })
})
