import { useMemo, useSyncExternalStore } from 'react'
import { useTranslation } from 'react-i18next'
import { useTaskStore, selectHabitsByDay } from '../store/taskStore'
import { requestPermission } from '../lib/notifications'
import { subscribeWebPushStatus, webPushStatus } from '../lib/webPush'
import { isIosBrowserNotInstalled } from '../lib/onboardingNudge'
import { isAddonNotifyOn, isAddonOn } from '../lib/addons'
import { SettingsGroup, SettingsLinkRow, SettingsRow, Switch } from './settings/SettingsPrimitives'
import { fieldClass } from './ui/fieldClass'
import { formatDuration } from '../lib/timeGrid'
import { DEFAULT_BLOCK_OPTIONS } from '../lib/defaultBlock'
import { HOUR_HEIGHT_PRESETS, nearestHourHeightPreset, setHourHeight } from '../lib/timeGrid'
import { useHourHeight } from '../hooks/useHourHeight'
import { Segmented } from './ui/Segmented'
import { recentDailyLoggedMinutes } from '../lib/weekReview'
import { unplannedListIds } from '../lib/listKind'
import { useAppTodayKey } from '../hooks/useAppClock'

const CAPACITY_HOURS = [4, 5, 6, 7, 8, 9, 10, 12]
const EVENT_REMINDER_OPTIONS = [5, 10, 15, 30, 60]
/** 夜のまとめをオンにしたときの時刻 */
const DEFAULT_WRAP_UP_TIME = '22:00'

const selectClass = fieldClass({ size: 'sm' })

/**
 * 設定「通知」: 放っておくと逃すことを、手を打てるときだけ知らせる。
 * 朝のまとめ・予定の前・締切の前・予定のあとの記録の確認・夜のまとめ（タイマーの止め忘れは常に）。
 * 1 日に使える時間・既定の予定の長さは通知ではないので別のまとまり（計画）。
 */
export function DailyRhythmSettings() {
  const { t } = useTranslation()
  const dailyReminders = useTaskStore((s) => s.dailyReminders)
  const setDailyReminders = useTaskStore((s) => s.setDailyReminders)
  const dailyCapacityMinutes = useTaskStore((s) => s.dailyCapacityMinutes)
  const setDailyCapacityMinutes = useTaskStore((s) => s.setDailyCapacityMinutes)
  const tasks = useTaskStore((s) => s.tasks)
  const habits = useTaskStore(selectHabitsByDay)
  const lists = useTaskStore((s) => s.lists)
  const todayKey = useAppTodayKey()
  // 目安を決める材料に、直近 2 週（昨日まで）の記録のある日の平均（#275）。記録が無ければ出さない
  const recent = useMemo(
    () => recentDailyLoggedMinutes(tasks, habits, unplannedListIds(lists)),
    // 日が変わったら数え直す
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [tasks, habits, lists, todayKey],
  )
  const defaultBlockMinutes = useTaskStore((s) => s.defaultBlockMinutes)
  const hourHeight = useHourHeight()
  const setDefaultBlockMinutes = useTaskStore((s) => s.setDefaultBlockMinutes)
  const notificationsEnabled = useTaskStore((s) => s.notificationsEnabled)
  const toggleNotifications = useTaskStore((s) => s.toggleNotifications)
  const eventReminderMinutes = useTaskStore((s) => s.eventReminderMinutes)
  const setEventReminderMinutes = useTaskStore((s) => s.setEventReminderMinutes)
  const recordPrompts = useTaskStore((s) => s.recordPrompts)
  const addons = useTaskStore((s) => s.addons)
  const setAddonNotify = useTaskStore((s) => s.setAddonNotify)
  const duesOn = isAddonOn(addons, 'dues', tasks)
  const schoolOn = isAddonOn(addons, 'school', tasks)
  // 追加機能の通知は朝のまとめの時刻（無ければ締切の前がオンのとき 8:00）に届く。どちらもオフなら届かないことを添える
  const addonTimeOn = Boolean(dailyReminders.planTime) || notificationsEnabled
  const setRecordPrompts = useTaskStore((s) => s.setRecordPrompts)
  const unsupported = typeof window === 'undefined' || !('Notification' in window)
  const denied = !unsupported && Notification.permission === 'denied'
  const off = unsupported || denied
  // iPhone / iPad の Safari は、ホーム画面に追加して開くと通知が使える（「対応していません」ではない）
  const needsInstall = unsupported && isIosBrowserNotInstalled()
  // 閉じていても届くか、開いている間だけか（通知を使っているときだけ、見出しの下に小さく）
  const push = useSyncExternalStore(subscribeWebPushStatus, webPushStatus)
  const pushText =
    push === 'active'
      ? t('settings.pushActive')
      : push === 'failed' || push === 'tab-only' || push === 'unsupported'
        ? t('settings.pushTabOnly')
        : undefined

  /** オンにするときだけ通知の許可を聞く */
  const turnOn = async (apply: () => void) => {
    if (await requestPermission()) apply()
  }

  return (
    <>
      <SettingsGroup
        id="settings-rhythm"
        title={t('settings.notificationsTitle')}
        description={
          needsInstall
            ? undefined
            : unsupported
              ? t('settings.notificationsUnsupported')
              : denied
                ? t('settings.notificationsDenied')
                : pushText
        }
      >
        {needsInstall && (
          <SettingsLinkRow
            label={t('settings.notificationsNeedInstall')}
            hint={t('settings.notificationsNeedInstallHint')}
            onClick={() => document.getElementById('settings-app')?.scrollIntoView({ block: 'start' })}
          />
        )}
        <SettingsRow label={t('settings.morningSummary')}>
          {dailyReminders.planTime && (
            <input
              type="time"
              value={dailyReminders.planTime}
              onChange={(e) => e.target.value && setDailyReminders({ planTime: e.target.value })}
              aria-label={t('settings.morningSummary')}
              className={selectClass}
            />
          )}
          <Switch
            checked={Boolean(dailyReminders.planTime)}
            disabled={off}
            onChange={(on) => (on ? void turnOn(() => setDailyReminders({ planTime: '08:00' })) : setDailyReminders({ planTime: null }))}
            label={t('settings.morningSummary')}
          />
        </SettingsRow>
        <SettingsRow label={t('settings.eventReminder')} htmlFor="event-reminder">
          <select
            id="event-reminder"
            value={eventReminderMinutes ?? 'off'}
            disabled={off}
            onChange={(e) => {
              const v = e.target.value
              if (v === 'off') return setEventReminderMinutes(null)
              void turnOn(() => setEventReminderMinutes(Number(v)))
            }}
            className={selectClass}
          >
            <option value="off">{t('settings.eventReminderOff')}</option>
            {EVENT_REMINDER_OPTIONS.map((m) => (
              <option key={m} value={m}>
                {t('settings.eventReminderBefore', { count: m })}
              </option>
            ))}
          </select>
        </SettingsRow>
        <SettingsRow label={t('settings.dueNotifications')}>
          <Switch
            checked={notificationsEnabled}
            disabled={off}
            onChange={(on) => (on ? void turnOn(toggleNotifications) : toggleNotifications())}
            label={t('settings.dueNotifications')}
          />
        </SettingsRow>
        {/* 追加機能の通知（#761）: オンにしている機能の分だけ、ほかの通知と同じ所に並べる */}
        {duesOn && (
          <SettingsRow label={t('settings.duesNotify')} help={addonTimeOn ? t('settings.duesNotifyHint') : t('settings.addonNotifyNoTime')}>
            <Switch
              checked={isAddonNotifyOn(addons, 'dues')}
              disabled={off}
              onChange={(on) => (on ? void turnOn(() => setAddonNotify('dues', true)) : setAddonNotify('dues', false))}
              label={t('settings.duesNotify')}
            />
          </SettingsRow>
        )}
        {schoolOn && (
          <SettingsRow
            label={t('settings.absenceNotify')}
            help={addonTimeOn ? t('settings.absenceNotifyHint') : t('settings.addonNotifyNoTime')}
          >
            <Switch
              checked={isAddonNotifyOn(addons, 'absence')}
              disabled={off}
              onChange={(on) => (on ? void turnOn(() => setAddonNotify('absence', true)) : setAddonNotify('absence', false))}
              label={t('settings.absenceNotify')}
            />
          </SettingsRow>
        )}
        <SettingsRow label={t('settings.recordPrompts')}>
          <Switch
            checked={recordPrompts}
            disabled={off}
            onChange={(on) => (on ? void turnOn(() => setRecordPrompts(true)) : setRecordPrompts(false))}
            label={t('settings.recordPrompts')}
          />
        </SettingsRow>
        <SettingsRow label={t('settings.wrapUpReminder')}>
          {dailyReminders.wrapUpTime && (
            <input
              type="time"
              value={dailyReminders.wrapUpTime}
              onChange={(e) => e.target.value && setDailyReminders({ wrapUpTime: e.target.value })}
              aria-label={t('settings.wrapUpReminder')}
              className={selectClass}
            />
          )}
          <Switch
            checked={Boolean(dailyReminders.wrapUpTime)}
            disabled={off}
            onChange={(on) =>
              on ? void turnOn(() => setDailyReminders({ wrapUpTime: DEFAULT_WRAP_UP_TIME })) : setDailyReminders({ wrapUpTime: null })
            }
            label={t('settings.wrapUpReminder')}
          />
        </SettingsRow>
      </SettingsGroup>

      <SettingsGroup id="settings-planning" title={t('settings.planningTitle')}>
        <SettingsRow
          label={t('settings.dailyCapacity')}
          htmlFor="daily-capacity"
          help={recent ? t('settings.dailyCapacityRecent', { time: formatDuration(recent.average), count: recent.days }) : undefined}
        >
          <select
            id="daily-capacity"
            value={Math.round(dailyCapacityMinutes / 60)}
            onChange={(e) => setDailyCapacityMinutes(Number(e.target.value) * 60)}
            className={selectClass}
          >
            {CAPACITY_HOURS.map((h) => (
              <option key={h} value={h}>
                {t('settings.capacityHours', { count: h })}
              </option>
            ))}
          </select>
        </SettingsRow>
        <SettingsRow label={t('settings.defaultBlock')} htmlFor="default-block">
          <select
            id="default-block"
            value={defaultBlockMinutes}
            onChange={(e) => setDefaultBlockMinutes(Number(e.target.value))}
            className={selectClass}
          >
            {DEFAULT_BLOCK_OPTIONS.map((m) => (
              <option key={m} value={m}>
                {formatDuration(m)}
              </option>
            ))}
          </select>
        </SettingsRow>
        {/* タイムラインの 1 時間の高さ（スマホのピンチと同じ値。ピンチを知らなくても・PC でも変えられる） */}
        <SettingsRow label={t('settings.hourHeight')}>
          <Segmented
            ariaLabel={t('settings.hourHeight')}
            value={nearestHourHeightPreset(hourHeight)}
            options={(['compact', 'normal', 'roomy'] as const).map((k) => ({ value: k, label: t(`settings.hourHeightOptions.${k}`) }))}
            onChange={(k) => setHourHeight(HOUR_HEIGHT_PRESETS[k])}
          />
        </SettingsRow>
      </SettingsGroup>
    </>
  )
}
