import { addDays } from 'date-fns'
import { timeToMinutes } from './clockTime'
import { fromDateKey, toDateKey } from './dateKey'

export type PastLogRange = {
  /** 記録の始まりの日 */
  startDate: string
  /** 日をまたぐときの終わりの日（またがなければ null） */
  endDate: string | null
  /** 「翌日まで」（見ている日に始まり次の日に終わる） */
  untilNextDay: boolean
  /** 「前日から」（今日を見ていて、前の日に始まり今日終わる。#787） */
  fromPrevDay: boolean
  /** 今より先にかかる（記録できない） */
  future: boolean
}

/**
 * 「後から記録」の開始・終了（時刻だけ）を、どの日からどの日までの記録にするか。
 * 終わりが開始より前なら日をまたぐ。ふつうは見ている日に始まり翌日に終わる（「翌日まで」）が、
 * 今日を見ていて開始が今より後なら、前の日に始まり今日終わったと読む（「前日から」。深夜に昨夜の 23:00–01:00 を入れる）
 */
export function pastLogRange(
  dateKey: string,
  start: string,
  end: string,
  { viewingToday, nowMinutes }: { viewingToday: boolean; nowMinutes: number },
): PastLogRange {
  const s = timeToMinutes(start)
  const e = timeToMinutes(end)
  const shift = (days: number) => toDateKey(addDays(fromDateKey(dateKey), days))
  if (e >= s) {
    return { startDate: dateKey, endDate: null, untilNextDay: false, fromPrevDay: false, future: viewingToday && e > nowMinutes }
  }
  if (viewingToday && s > nowMinutes) {
    return { startDate: shift(-1), endDate: dateKey, untilNextDay: false, fromPrevDay: true, future: e > nowMinutes }
  }
  return { startDate: dateKey, endDate: shift(1), untilNextDay: true, fromPrevDay: false, future: viewingToday }
}
