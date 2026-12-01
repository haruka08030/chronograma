/** Google カレンダーの予定と接続の状態 */
import { eventChoiceKey, normalizeEventColorChoices, resolveEventColors, seriesChoiceKey } from '../../lib/googleEventColors'
import { withMyEventTimes } from '../../lib/myEventTimes'
import { withCalendarShown } from '../../lib/googleCalendars'
import type { TaskState } from '../storeTypes'
import type { SliceContext } from './sliceTypes'

type GoogleActions = Pick<
  TaskState,
  | 'setCalendarEvents'
  | 'setGoogleEventColor'
  | 'setGoogleConnected'
  | 'setGoogleAccessToken'
  | 'setGoogleConnectionError'
  | 'setGoogleReconnectNeeded'
  | 'setGoogleCanWrite'
  | 'setGoogleCalendars'
  | 'setGoogleCalendarShown'
  | 'setGooglePushFailed'
  | 'setGoogleUndo'
>

export function createGoogleSlice({ set, get }: SliceContext): GoogleActions {
  return {
    // 自分の時間（#625）はここで当てる（画面・空き時間・今と次の予定・記録へのコピーがみな自分の時間を使う）
    setCalendarEvents: (events) =>
      set((s) => ({ calendarEvents: withMyEventTimes(resolveEventColors(events, s.googleEventColors), s.myEventTimes) })),
    // アプリだけの色（Google には送らない）。付けた順に並べ、上限を超えたら古いものから落とす（`normalizeEventColorChoices`）。
    // 出ている予定への当て直しは `taskStore.ts` の購読（同期・他のタブで届いたときも）
    setGoogleEventColor: (event, hex, scope) => {
      set((s) => {
        const choices = { ...s.googleEventColors }
        const eKey = eventChoiceKey(event.id)
        const sKey = event.recurringEventId ? seriesChoiceKey(event.recurringEventId) : null
        delete choices[eKey]
        if (hex === null) {
          if (sKey && scope === 'series') delete choices[sKey]
        } else if (scope === 'series' && sKey) {
          delete choices[sKey]
          choices[sKey] = { hex, title: event.summary }
        } else {
          choices[eKey] = { hex, title: event.summary }
        }
        return { googleEventColors: normalizeEventColorChoices(choices) }
      })
    },
    // つながったら「もう一度つなぐ」は要らない
    setGoogleConnected: (connected) =>
      set(connected ? { googleConnected: true, googleReconnectNeeded: false } : { googleConnected: false }),
    setGoogleAccessToken: (token) => set({ googleAccessToken: token }),
    setGoogleConnectionError: (error) => set({ googleConnectionError: error }),
    setGoogleReconnectNeeded: (needed) => set({ googleReconnectNeeded: needed }),
    setGoogleCanWrite: (canWrite) => set({ googleCanWrite: canWrite }),
    setGoogleCalendars: (calendars, fullAccess) =>
      set((s) => ({ googleCalendars: calendars, googleFullAccess: fullAccess ?? s.googleFullAccess })),
    // 出す・出さないは画面の設定なので ⌘Z の対象にしない（Google のチェックと同じ）。一覧の印もすぐ変え、予定は取り直しで入れ替わる
    setGoogleCalendarShown: (calendarId, shown) => {
      const { addons, googleCalendars } = get()
      const calendar = googleCalendars.find((c) => c.id === calendarId)
      if (!calendar) return
      const googleCalendarsVisibility = withCalendarShown(addons.googleCalendars ?? {}, calendar, shown)
      set({
        addons: { ...addons, googleCalendars: googleCalendarsVisibility },
        googleCalendars: googleCalendars.map((c) => (c.id === calendarId ? { ...c, shown } : c)),
      })
    },
    setGooglePushFailed: (count) => set((s) => (s.googlePushFailed === count ? s : { googlePushFailed: count })),

    setGoogleUndo: (next) => set({ googleUndo: next ? { ...next, at: Date.now() } : null }),
  }
}
