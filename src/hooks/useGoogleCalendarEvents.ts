import { useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { useAuth } from '../contexts/AuthContext'
import { useTaskStore } from '../store/taskStore'
import { fetchCalendarEvents, googleWriteGeneration, localizeGoogleError, shouldDisconnectAfterFetchError } from '../lib/googleCalendar'
import { cacheGoogleEvents, cachedGoogleEvents, rangeKey } from '../lib/googleEventCache'
import { withoutPendingDeletes } from '../lib/googleEventEdit'
import { taskIdForGoogleEventId, withoutPushedEvents } from '../lib/googlePush'
import { toSkippedEvent } from '../lib/skippedEvents'
import { appTimeZone } from '../lib/timeZone'
import { markGoogleConnectionLost, rememberGoogleCanWrite } from '../lib/googleConnectedHint'
import { notify } from '../lib/notify'
import type { CalendarEvent } from '../types/calendarEvent'
import { shownCalendarEvents, visibilityKey, type CalendarVisibility } from '../lib/googleCalendars'

const NO_VISIBILITY: CalendarVisibility = {}

/** Google 側で変えた予定を拾う間隔（画面に戻ったときはすぐ取り直す） */
const REFRESH_MS = 5 * 60 * 1000
const DAY_MS = 24 * 60 * 60 * 1000
/** 前後を先に読んでおく範囲の長さ（日・3 日・週）。月は次の月の範囲が同じ長さにならないので読まない */
const PREFETCH_MAX_DAYS = 7

function shiftDays(d: Date, days: number): Date {
  const next = new Date(d)
  next.setDate(next.getDate() + days)
  return next
}

/** 取得中・取得直後にアプリから書き換えていなければ（取得の始まりと今の世代が同じ） */
const unchangedSince = (generation: number) => generation !== -1 && generation === googleWriteGeneration()

/**
 * 表示中の期間の Google の予定を取得してストアに入れる。
 * 前に取った予定があればまずそれを出し（`googleEventCache.ts`）、取り直した結果で入れ替える。日・3 日・週は前後の期間も先に読んでおく。
 * 期間が変わったとき・画面に戻ったとき（focus / 表示）・数分おきに取り直し、Google 側の変更を反映する。
 */
export function useGoogleCalendarEvents(timeMin: Date, timeMax: Date) {
  const { t } = useTranslation()
  const owner = useAuth().user?.id ?? null
  const googleConnected = useTaskStore((s) => s.googleConnected)
  // アプリで変えたカレンダーのチェック。変えたら取り直す（中身が同じなら取り直さない）
  const visKey = useTaskStore((s) => visibilityKey(s.addons.googleCalendars ?? NO_VISIBILITY))
  const minMs = timeMin.getTime()
  const maxMs = timeMax.getTime()

  useEffect(() => {
    if (!googleConnected) return
    let cancelled = false
    const { setCalendarEvents, setGoogleConnected, setGoogleConnectionError, setGoogleCanWrite, setGoogleReconnectNeeded } =
      useTaskStore.getState()
    const timeZone = appTimeZone()
    // `visKey` が変わったら読み直す（中身は今のストアから）
    const vis = useTaskStore.getState().addons.googleCalendars ?? NO_VISIBILITY
    // チェックを外したカレンダーの予定は、取り直すのを待たずに外す
    const shown = (events: CalendarEvent[]) => shownCalendarEvents(events, vis, useTaskStore.getState().googleCalendars)
    const show = (events: CalendarEvent[]) => setCalendarEvents(withoutPendingDeletes(withoutPushedEvents(shown(events))))
    // チェックを変えていなければ範囲だけのキー（変える前に覚えた予定もそのまま使う）
    const cacheKey = (from: Date, to: Date) => (visKey ? `${rangeKey(from, to, timeZone)}|${visKey}` : rangeKey(from, to, timeZone))

    // 前に取った予定を先に出す（書き込み中なら、楽観的に動かした予定を巻き戻さないよう出さない）
    const cached = owner ? cachedGoogleEvents(owner, cacheKey(new Date(minMs), new Date(maxMs))) : null
    if (cached && googleWriteGeneration() !== -1) show(cached.events)
    // 覚えていない（チェックを変えた直後など）なら、今出ている予定から出さないカレンダーの分だけ外す
    else if (!cached) {
      const current = useTaskStore.getState().calendarEvents
      const kept = shown(current)
      if (kept !== current) setCalendarEvents(kept)
    }

    /** 前後の期間を読んで覚えておく（画面には出さない）。少し前に読んだものは読まない */
    const prefetchNeighbors = () => {
      if (!owner) return
      const days = Math.ceil((maxMs - minMs) / DAY_MS)
      if (days < 1 || days > PREFETCH_MAX_DAYS) return
      for (const dir of [-1, 1]) {
        const from = shiftDays(new Date(minMs), dir * days)
        const to = shiftDays(new Date(maxMs), dir * days)
        const key = cacheKey(from, to)
        const known = cachedGoogleEvents(owner, key)
        if (known && Date.now() - known.at < REFRESH_MS) continue
        const generation = googleWriteGeneration()
        fetchCalendarEvents(from, to, vis)
          .then(({ events }) => {
            if (unchangedSince(generation)) cacheGoogleEvents(owner, key, events)
          })
          .catch(() => {
            /* 先読みの失敗は出さない（その期間を開いたときに取り直す） */
          })
      }
    }

    const doFetch = async () => {
      const generation = googleWriteGeneration()
      try {
        const { events, canWrite, deletedPushed, skipped, calendars, fullAccess } = await fetchCalendarEvents(
          new Date(minMs),
          new Date(maxMs),
          vis,
        )
        if (cancelled) return
        setGoogleCanWrite(canWrite)
        if (calendars) useTaskStore.getState().setGoogleCalendars(calendars, fullAccess)
        if (owner) rememberGoogleCanWrite(owner, canWrite)
        setGoogleConnectionError(null)
        // 取得中にアプリから書き換えたなら、その結果を古い取得で巻き戻さない
        if (!unchangedSince(generation)) return
        if (owner) cacheGoogleEvents(owner, cacheKey(new Date(minMs), new Date(maxMs)), events)
        // 消された予定の題名が来なかったときに補う、前に出ていた予定
        const known = new Map(useTaskStore.getState().calendarEvents.map((e) => [e.id, e]))
        // アプリの予定から作った Google の予定は、アプリの予定として出ている
        show(events)
        // Google で開催時間が変わった予定は、自分の時間のはみ出した側を削る・重ならなければ外す（#625）
        useTaskStore.getState().fitMyEventTimes(events)
        // 開始を過ぎてから消された予定は、やらなかった予定として残す。題名が来なければ前に取った予定の題名で補う（#528）
        const { addSkippedEvents, dropRestoredSkipped } = useTaskStore.getState()
        // 消して送る前の予定（「元に戻す」を待っている）はまだ Google にあるが、予定に戻ったのではない
        dropRestoredSkipped(new Set(withoutPendingDeletes(events).map((e) => e.id)))
        addSkippedEvents(
          skipped.flatMap((s) => {
            const summary = s.summary || known.get(s.id)?.summary
            return summary ? [toSkippedEvent({ ...s, summary }, s.skippedAt)] : []
          }),
        )
        // Google で消されたアプリの予定は、アプリでもゴミ箱に入れる（まだ送っていない変更のある予定は除く）
        if (owner && deletedPushed.length > 0) {
          const ids: string[] = []
          const deletedAt = new Map<string, string>()
          for (const e of deletedPushed) {
            const id = taskIdForGoogleEventId(e.id)
            if (!id) continue
            ids.push(id)
            if (e.updated) deletedAt.set(id, e.updated)
          }
          // 消すときだけ読む（起動時に読まない）
          void Promise.all([import('../lib/googleDeleted'), import('../lib/googlePushQueue')]).then(
            ([{ trashGoogleDeleted }, { loadPushQueue }]) =>
              trashGoogleDeleted(ids, { pending: new Set(Object.keys(loadPushQueue(owner))), deletedAt }),
          )
        }
        prefetchNeighbors()
      } catch (e) {
        if (cancelled) return
        const raw = e instanceof Error ? e.message : t('account.genericError')
        if (shouldDisconnectAfterFetchError(raw)) {
          // つながりが切れた（取り消された・期限切れ・許可が足りない）。連携は外さず、何が起きたかと「もう一度つなぐ」を出す
          setGoogleConnected(false)
          setCalendarEvents([])
          setGoogleConnectionError(null)
          setGoogleReconnectNeeded(true)
          if (owner) markGoogleConnectionLost(owner)
          notify(t('googleReconnect.lost'))
          return
        }
        setGoogleConnectionError(localizeGoogleError(raw, t))
      }
    }

    void doFetch()
    const onVisible = () => {
      if (document.visibilityState === 'visible') void doFetch()
    }
    window.addEventListener('focus', onVisible)
    document.addEventListener('visibilitychange', onVisible)
    const timer = window.setInterval(onVisible, REFRESH_MS)
    return () => {
      cancelled = true
      window.removeEventListener('focus', onVisible)
      document.removeEventListener('visibilitychange', onVisible)
      window.clearInterval(timer)
    }
  }, [googleConnected, owner, minMs, maxMs, visKey, t])
}
