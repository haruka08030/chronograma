import { describe, expect, it } from 'vitest'
import {
  formatSomedayMonths,
  readSomedayMonths,
  somedayMonthRuns,
  toggleSomedayMonth,
  wishPickOrder,
  withSomedayMonths,
} from './somedayMonths'
import { TASK_DEFAULTS } from './taskDefaults'
import type { Task } from '../types/task'

const ja = {
  names: ['1月', '2月', '3月', '4月', '5月', '6月', '7月', '8月', '9月', '10月', '11月', '12月'],
  short: ['1', '2', '3', '4', '5', '6', '7', '8', '9', '10', '11', '12'],
  range: (a: string, b: string) => `${a}–${b}月`,
  join: '・',
}
const en = {
  names: ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'],
  short: ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'],
  range: (a: string, b: string) => `${a}–${b}`,
  join: ', ',
}

describe('行きやすい月の読み取り（#733）', () => {
  it('1〜12 の整数だけを重複なしの小さい順にし、空と 12 か月ぜんぶは null（いつでも）', () => {
    expect(readSomedayMonths([11, 3, 3, 0, 13, 2.5, '5', null])).toEqual([3, 5, 11])
    expect(readSomedayMonths([])).toBeNull()
    expect(readSomedayMonths([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12])).toBeNull()
    expect(readSomedayMonths(null)).toBeNull()
    expect(readSomedayMonths('11')).toBeNull()
  })

  it('チップの付け外し。最後の 1 つを外す・12 か月目を付けると null', () => {
    expect(toggleSomedayMonth(undefined, 11)).toEqual([11])
    expect(toggleSomedayMonth([11], 11)).toBeNull()
    expect(toggleSomedayMonth([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], 12)).toBeNull()
  })

  it('月を持たない行は項目ごと無い（同期で余計な差分を出さない）', () => {
    const t = { ...TASK_DEFAULTS, id: 'a' } as unknown as Task
    expect('somedayMonths' in withSomedayMonths(t, null)).toBe(false)
    expect(withSomedayMonths(t, null)).toBe(t)
    const withM = withSomedayMonths(t, [11])
    expect(withM.somedayMonths).toEqual([11])
    expect(withSomedayMonths(withM, [11])).toBe(withM)
    expect('somedayMonths' in withSomedayMonths(withM, [])).toBe(false)
  })
})

describe('月のまとめ表示（#733）', () => {
  it('続く月はまとめ、年をまたいでも 1 つ', () => {
    expect(somedayMonthRuns([11])).toEqual([[11, 11]])
    expect(somedayMonthRuns([3, 4, 5])).toEqual([[3, 5]])
    expect(somedayMonthRuns([1, 2, 12])).toEqual([[12, 2]])
    expect(somedayMonthRuns([3, 4, 5, 11])).toEqual([
      [3, 5],
      [11, 11],
    ])
  })

  it('日本語は「11月」「3–5月」「12–2月」「3–5月・11月」、英語は月の名前', () => {
    expect(formatSomedayMonths([11], ja)).toBe('11月')
    expect(formatSomedayMonths([3, 4, 5], ja)).toBe('3–5月')
    expect(formatSomedayMonths([12, 1, 2], ja)).toBe('12–2月')
    expect(formatSomedayMonths([3, 4, 5, 11], ja)).toBe('3–5月・11月')
    expect(formatSomedayMonths([1, 3], ja)).toBe('1月・3月')
    expect(formatSomedayMonths([3, 4, 5, 11], en)).toBe('Mar–May, Nov')
    expect(formatSomedayMonths(undefined, ja)).toBe('')
  })
})

describe('「今週これどう？」の候補の並び（#733）', () => {
  const wishes = [
    { id: 'f1', somedayMonths: [11] },
    { id: 'spring', somedayMonths: [3, 4, 5] },
    { id: 'any1' },
    { id: 'napa', somedayMonths: [9, 10, 11] },
    { id: 'any2' },
  ]

  it('今月を含む行を先に、次に月を持たない行。今月以外の月だけを持つ行は出さない', () => {
    for (const seed of [1, 7, 42, 999]) {
      const ids = wishPickOrder(wishes, 11, seed).map((t) => t.id)
      expect(ids).toHaveLength(4)
      expect(new Set(ids.slice(0, 2))).toEqual(new Set(['f1', 'napa']))
      expect(new Set(ids.slice(2))).toEqual(new Set(['any1', 'any2']))
    }
  })

  it('今月を含む行が無ければ月を持たない行だけ', () => {
    expect(new Set(wishPickOrder(wishes, 6, 3).map((t) => t.id))).toEqual(new Set(['any1', 'any2']))
  })
})
