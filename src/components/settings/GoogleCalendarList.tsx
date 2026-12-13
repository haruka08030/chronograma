import { useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { useTaskStore } from '../../store/taskStore'
import { fetchGoogleCalendars, requestGoogleWriteAccess } from '../../lib/googleCalendar'
import { isMyCalendar, type GoogleCalendarInfo } from '../../lib/googleCalendars'
import { calendarColorHex, DEFAULT_GOOGLE_EVENT_HEX } from '../../lib/googleColors'
import { colorVars } from '../../lib/logCategoryColors'
import { SettingsRow, Switch } from './SettingsPrimitives'
import { buttonClass } from '../ui/buttonClass'
import { sectionLabelClass } from '../ui/sectionLabelClass'

/**
 * Google のカレンダーの一覧（#730）。Google のサイドバーと同じく「マイカレンダー」（自分のもの）と「他のカレンダー」（共有された・登録した）に分け、
 * 色の丸・名前・出すかのスイッチを並べる。最初は Google のチェックのまま、変えたものは端末間で同期する（`addons.googleCalendars`）。
 * 前の許可（自分のカレンダーだけ）でつないでいるなら、読めないカレンダーは押せず、下に「もう一度接続する」
 */
export function GoogleCalendarList() {
  const { t } = useTranslation()
  const calendars = useTaskStore((s) => s.googleCalendars)
  const fullAccess = useTaskStore((s) => s.googleFullAccess)
  const setShown = useTaskStore((s) => s.setGoogleCalendarShown)

  // 開いたときに読み直す（Google でカレンダーを足した・名前を変えたのを拾う）。読めなければ前に取った一覧のまま
  useEffect(() => {
    let cancelled = false
    const { addons, setGoogleCalendars } = useTaskStore.getState()
    fetchGoogleCalendars(addons.googleCalendars ?? {})
      .then(({ calendars: next, fullAccess: full }) => {
        if (!cancelled && next.length > 0) setGoogleCalendars(next, full)
      })
      .catch(() => {
        /* 一覧は予定を取ったときにも入る */
      })
    return () => {
      cancelled = true
    }
  }, [])

  // カレンダーが 1 つ（primary だけ）なら選ぶものが無いので出さない
  if (calendars.length < 2) return null
  const mine = calendars.filter(isMyCalendar)
  const others = calendars.filter((c) => !isMyCalendar(c))
  const locked = fullAccess === false && calendars.some((c) => !c.readable)

  const row = (c: GoogleCalendarInfo) => {
    const name = c.name || t('googleSettings.title')
    return (
      <SettingsRow
        key={c.id}
        label={
          <span className="flex min-w-0 items-center gap-2">
            <span
              className="gc-dot h-3 w-3 shrink-0 rounded-full"
              style={colorVars(calendarColorHex(c.color, c.colorId) ?? DEFAULT_GOOGLE_EVENT_HEX)}
              aria-hidden
            />
            <span className="min-w-0 truncate">{name}</span>
          </span>
        }
      >
        <Switch checked={c.shown && c.readable} disabled={!c.readable} onChange={(v) => setShown(c.id, v)} label={name} />
      </SettingsRow>
    )
  }

  return (
    <>
      {[
        { key: 'mine', title: t('googleCalendars.mine'), list: mine },
        { key: 'others', title: t('googleCalendars.others'), list: others },
      ].map(
        (group) =>
          group.list.length > 0 && (
            <div key={group.key}>
              <p className={sectionLabelClass('section', 'px-4 pt-3')}>{group.title}</p>
              {group.list.map(row)}
            </div>
          ),
      )}
      {locked && (
        <SettingsRow label={t('googleCalendars.reconnectForShared')}>
          <button type="button" className={buttonClass({ variant: 'secondary', size: 'md' })} onClick={() => requestGoogleWriteAccess()}>
            {t('googleReconnect.reconnect')}
          </button>
        </SettingsRow>
      )}
    </>
  )
}
