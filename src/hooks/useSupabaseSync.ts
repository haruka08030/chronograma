import { useEffect, useRef } from 'react'
import { BASELINE_KEY_PREFIX, SETTINGS_BASE_KEY_PREFIX, SETTINGS_SYNCED_KEY_PREFIX, refreshStored, usingIndexedDb } from '../lib/dataStore'
import { PERSIST_STORAGE_KEY } from '../store/storeConstants'
import { useAuth } from '../contexts/AuthContext'
import { getSupabase, signOutThisDevice } from '../lib/supabase'
import {
  decideHydrate,
  fetchCourseLinks,
  fetchSkippedEvents,
  fetchMyEventTimes,
  fetchAddons,
  fetchDayMoods,
  fetchEventTemplates,
  fetchExtraTimeZones,
  fetchLogLabels,
  fetchMinSyncVersion,
  fetchTimetable,
  pushCourseLinks,
  pushSkippedEvents,
  pushMyEventTimes,
  pushAddons,
  pushDayMoods,
  pushEventTemplates,
  pushExtraTimeZones,
  pushListsTasksHabits,
  pushLogLabels,
  pushTimetable,
  type SettingTable,
  type SyncRound,
} from '../lib/supabaseData'
import { loadSettingSyncedAt, runSettingSync, type SettingKey, type SettingSyncDeps } from '../lib/settingSync'
import { backupBeforeClearing, clearAccountData, clearDeletedAccount, clearPreviousAccount, isAccountGone } from '../lib/accountBoundary'
import { askConfirm } from '../lib/confirmDialog'
import i18n from '../i18n/config'
import { requestPersistentStorage } from '../lib/persistentStorage'
import { persistBlocked } from '../lib/persistStorage'
import { SYNC_PROTOCOL_VERSION, isAppOutdatedError } from '../lib/syncVersion'
import { noteAppVersion } from '../lib/versionSeen'
import { afterPush, loadPullState, missingWithoutTombstone, pullRemote, savePullState } from '../lib/syncPull'
import {
  clearBaseline,
  DEFAULT_LIST_IDS,
  hasOtherUsersBaseline,
  isMassDelete,
  loadBaseline,
  mergeSnapshots,
  mergeWithoutBaseline,
  withoutDuplicateDefaults,
  saveSyncedBaseline,
  syncedSnapshot,
  withServerStamps,
  adoptServerStamps,
  type SyncBaseline,
  type SyncSnapshot,
} from '../lib/syncMerge'
import {
  useTaskStore,
  INBOX_LIST_ID,
  LEGACY_DATA_OWNER,
  adoptOtherTabChanges,
  dropPendingLabelAdds,
  isAdoptingFromOtherTab,
} from '../store/taskStore'
import { backupNow } from './useAutoBackup'
import { asIncomingChange } from '../lib/changeOrigin'
import { reportSyncError } from '../lib/errorReport'
import { classifySyncError } from '../lib/syncErrorReason'
import { labelBaseIds, normalizeLabelBase, planLabelSync, settledLabelAdds } from '../lib/labelSync'
import { fillLabelIds, labelIndex, relabelTasks, resolveIncomingLabels } from '../lib/labelIds'
import { noteMergeConflicts } from '../lib/mergeConflictReport'
import { reanchorTasks } from '../lib/taskTimeZone'
import { planExtraTimeZoneSync } from '../lib/extraTimeZones'
import { fetchSleepTimer, pushSleepTimer } from '../lib/sleepTimerSync'
import { createDayMoodPullState, dayMoodSince, runDayMoodSync } from '../lib/dayMood'
import { hasExistingData } from '../lib/onboarding'
import { activeTimerSyncDeps, notifyActiveTimerSynced } from '../lib/timerSync'
import { addonsWithEventColors, splitEventColors } from '../lib/addons'
import { storeActiveTimerIo } from './activeTimerIo'
import { isKnownChange, subscribeSyncWake, type WakeEvent } from '../lib/syncWake'
import {
  planAddonsSync,
  planCourseLinkSync,
  planEventTemplateSync,
  planSkippedSync,
  planMyEventTimesSync,
  planSleepTimerSync,
  planTimetableSync,
} from '../lib/settingPlans'

const DEBOUNCE_MS = 1800
/** 他端末の変更を取り込む間隔（タブが見えている間だけ） */
const POLL_MS = 60_000
/** 変更の通知を購読できている間の取り込みの間隔（通知の取りこぼしの安全網、#410） */
const WAKE_POLL_MS = 5 * 60_000
/** 通知が続けて届いたら（1 回の送信で何行も変わる）まとめて 1 回だけ確かめる */
const WAKE_DEBOUNCE_MS = 500
/**
 * 同期で手元のタスクが減るときの控え（`beforeSync`）を取る間隔。控えは全データの文字列化と全部の控えの読み込みになるので、
 * ほかの端末で 1 件消すたびには取らない（#257）
 */
const BEFORE_SYNC_BACKUP_MS = 10 * 60_000
/** 画面に戻った・フォーカスが来たときに、どれかのタブがこれより前に同期し終えていなければ同期する（戻るたびに 2 回回していた、#258） */
const RECENT_SYNC_MS = 5_000
/** 設定ごとの表（`sync_changes_since` が返す版） */
const SETTING_TABLE: Record<SettingKey, SettingTable> = {
  labels: 'user_settings',
  zones: 'user_extra_time_zones',
  timer: 'user_active_timer',
  templates: 'user_event_templates',
  courses: 'user_course_links',
  timetable: 'user_timetable',
  addons: 'user_addons',
  sleepTimer: 'user_sleep_timer',
  skipped: 'user_skipped_events',
  myTimes: 'user_my_event_times',
}
const SETTING_KEY_OF = Object.fromEntries(Object.entries(SETTING_TABLE).map(([k, t]) => [t, k])) as Record<SettingTable, SettingKey>

/**
 * どれかのタブがこの人の同期を最後に終えた時刻（localStorage、タブで共有）。1 分ごとの取得は、ほかのタブがその間に取っていれば飛ばす
 * （タブの数だけ 1 分ごとに取りに行っていた、#258。ほかのタブの取り込んだ内容は保存の変更で届く）
 */
const SYNCED_AT_KEY = (userId: string) => `chronograma-sync-done-at-v1:${userId}`
function lastSyncedByAnyTab(userId: string): number {
  try {
    const v = Number(localStorage.getItem(SYNCED_AT_KEY(userId)))
    return Number.isFinite(v) ? v : 0
  } catch {
    return 0
  }
}
function noteSyncedByThisTab(userId: string): void {
  try {
    localStorage.setItem(SYNCED_AT_KEY(userId), String(Date.now()))
  } catch {
    /* 書けなければ、どのタブも自分の 1 分ごとに取る（前と同じ） */
  }
}

/** 差分で取りこぼして全部を取り直した回数（まだ送っていない分）と、最後に送った時刻。送るのは 1 日 1 回まで */
let deltaMisses = 0
let deltaMissReportedAt = -Infinity
const DELTA_MISS_REPORT_MS = 24 * 60 * 60_000
function noteDeltaMiss(): void {
  deltaMisses++
  if (Date.now() - deltaMissReportedAt < DELTA_MISS_REPORT_MS) return
  reportSyncError('delta-miss', 'delta fetch missed rows; fetched everything', { count: deltaMisses })
  deltaMisses = 0
  deltaMissReportedAt = Date.now()
}

/** 通知の購読が切れた・できなかった回数（まだ送っていない分）と、最後に送った時刻。送るのは 1 日 1 回まで（`delta-miss` と同じ） */
let wakeFailures = 0
let wakeFailureReportedAt = -Infinity
function noteWakeFailure(status: string): void {
  wakeFailures++
  if (Date.now() - wakeFailureReportedAt < DELTA_MISS_REPORT_MS) return
  reportSyncError('realtime', `subscription ${status}`, { count: wakeFailures })
  wakeFailures = 0
  wakeFailureReportedAt = Date.now()
}

/** 取得した後に他の端末が変えていて断られた行を、続けて取り直して送る回数（それを超えたら次の同期で） */
const MAX_STALE_RETRIES = 3

/**
 * 同じ人の同期をタブ間で 1 本ずつにする。前回同期の控え（baseline）は端末で 1 つなので、
 * 2 つのタブが同時に回すと、取得が古いほうのタブが「控えにあってサーバーに無い」を削除と読み違える
 */
function withSyncLock<T>(userId: string, fn: () => Promise<T>): Promise<T> {
  if (typeof navigator === 'undefined' || !navigator.locks) return fn()
  return navigator.locks.request(`chronograma-sync:${userId}`, fn)
}

/** 動いている同期フックの「今すぐ送る」。ログインしていなければ null */
let flushSync: (() => Promise<boolean>) | null = null

/**
 * 待っている変更（入力から 1.8 秒の待ち時間ぶん）を今すぐ送り、送れたかを返す。
 * ログアウトの直前に使う（以前は待ち時間中の編集が送られないまま端末から消えていた）
 */
export function flushPendingSync(): Promise<boolean> {
  return flushSync ? flushSync() : Promise.resolve(true)
}

/**
 * ラベル表・他のタイムゾーン・よく入れる予定・授業と科目のつながり・タイマー・1 日の気分の手元の変更を送れているか。送れたら手元の時刻はサーバーの版と同じになる
 * （送れなかったときは記録するだけでタスクの同期は止めないので、ログアウトの前にここで確かめる）
 */
function settingsSent(userId: string): boolean {
  const s = useTaskStore.getState()
  const local: [SettingKey, string | null][] = [
    ['labels', s.logLabelsUpdatedAt],
    ['zones', s.extraTimeZonesUpdatedAt],
    ['timer', s.activeTimerUpdatedAt],
    ['templates', s.eventTemplatesUpdatedAt],
    ['courses', s.courseLinksUpdatedAt],
    ['timetable', s.timetableUpdatedAt],
    ['addons', s.addonsUpdatedAt],
    ['sleepTimer', s.sleepTimerUpdatedAt],
    ['skipped', s.skippedEventsUpdatedAt],
    ['myTimes', s.myEventTimesUpdatedAt],
  ]
  return (
    local.every(([key, at]) => at === null || at === loadSettingSyncedAt(userId, key)) &&
    Object.values(s.dayMoods).every((m) => m.updatedAt === m.syncedAt)
  )
}

/** サーバーに何も無い */
const isEmptySnapshot = (s: SyncSnapshot) => s.lists.length + s.tasks.length + s.habits.length + s.sections.length === 0
/** 前回同期の控えに行がある */
const baselineHasRows = (b: SyncBaseline) =>
  Object.keys(b.lists).length + Object.keys(b.tasks).length + Object.keys(b.habits).length + Object.keys(b.sections).length > 0

/** 最初から作られるリスト（受信箱・いつか・買い物）。利用者が作ったものではないので数えない */
const INITIAL_LIST_IDS = new Set<string>([INBOX_LIST_ID, ...Object.values(DEFAULT_LIST_IDS)])

/** 手元にあってサーバーに無い行の数（最初から作られるリストは数えない）。ログインする前のデータをアカウントに入れる前に見せる */
function countLocalOnly(local: SyncSnapshot, remote: SyncSnapshot): number {
  const count = <T extends { id: string }>(mine: T[], theirs: T[], skip?: (x: T) => boolean) => {
    const ids = new Set(theirs.map((x) => x.id))
    return mine.filter((x) => !ids.has(x.id) && !skip?.(x)).length
  }
  return (
    count(local.lists, remote.lists, (l) => INITIAL_LIST_IDS.has(l.id)) +
    count(local.sections, remote.sections) +
    count(local.tasks, remote.tasks) +
    count(local.habits, remote.habits)
  )
}

function localSnapshot(): SyncSnapshot {
  const s = useTaskStore.getState()
  return { lists: s.lists, tasks: s.tasks, habits: s.habits, sections: s.sections }
}

/**
 * 手元と取得した行のラベルを同じ表でそろえる（#365）。手元はラベルの id の付け忘れを名前・色から付け、
 * 取得した行は id から今の名前・色にする（名前・色を変えても行は書き直さないので、サーバーの行は古い名前・色のことがある）。
 * そろえないと、名前・色を変えたあとの比べ合わせで全部の行が違って見え、送り直していた
 */
function withLabelsResolved(local: SyncSnapshot, remote: SyncSnapshot): { local: SyncSnapshot; remote: SyncSnapshot } {
  const idx = labelIndex(useTaskStore.getState())
  const localTasks = fillLabelIds(local.tasks, idx)
  // 取得した行はこの端末のタイムゾーンの書き方にもそろえる（手元の行と同じ書き方）。そろえた行を前回の内容に入れ、
  // 書き方の印の無い行を同期のたびに写し直して全部の行を比べ直さない（#257）
  // まだ履歴が無ければ、前のタイムゾーンで書かれたままの行から前の日を過ごしたタイムゾーンを推す（手元の行はもう書き直してあるので、#791）
  useTaskStore.getState().noteZoneHistory(remote.tasks, true)
  const remoteTasks = resolveIncomingLabels(reanchorTasks(remote.tasks), idx)
  return {
    local: localTasks === local.tasks ? local : { ...local, tasks: localTasks },
    remote: remoteTasks === remote.tasks ? remote : { ...remote, tasks: remoteTasks },
  }
}

/**
 * Supabase 同期。毎回「取得 → 前回同期との三方向マージ → ローカル反映 → push」を行う。
 * 以前はローカルの丸ごとスナップショットを push してサーバー側の差分を削除していたため、
 * 開きっぱなしの端末が他端末で追加されたタスクを消してしまうことがあった。
 */
export function useSupabaseSync() {
  const { user, loading } = useAuth()
  const userId = user?.id ?? null
  /** マージ結果を反映している間は、その変更で再び push を予約しない */
  const applyingRef = useRef(false)

  useEffect(() => {
    if (!userId || loading) {
      // ログアウト時やロード中に「同期エラー」の表示が残らないようにする
      useTaskStore.getState().setSyncState('idle')
      useTaskStore.getState().setSyncRejected([])
      return
    }
    const supabase = getSupabase()
    if (!supabase) return

    let cancelled = false
    let running = false
    let rerun = false
    let debounce: ReturnType<typeof setTimeout> | undefined
    /** 失敗後の再送タイマーと現在の待ち時間（0 = 失敗していない） */
    let retry: ReturnType<typeof setTimeout> | undefined
    let retryMs = 0
    /** この sync() の中で、断られた行のために取り直した回数 */
    let staleRetries = 0
    /** 直前の送信が行数の上限（`row_limit_exceeded`）で断られたか */
    let limitHit = false
    /** アプリの版が同期の下限より古い（送らない） */
    let outdated = false
    /** この回の同期を失敗にした値（理由の文を分けるのに使う） */
    let failure: unknown = null
    /** 前回取得したサーバーの内容と、差分の取得の目印（前に開いたときに残したものから。無ければ最初の同期は全部を取る、#258） */
    const pull = loadPullState(userId)
    /** この同期の 1 往復（`sync_changes_since`）で分かったこと（設定の版・1 日の気分）。関数が無い DB では null */
    let round: SyncRound | null = null
    /** `round` の 1 日の気分を取った目印 */
    let roundMoodSince: string | null = null
    /** 1 日の気分の取得の目印（このログインの間だけ。最初の同期は全部を取る） */
    const moodPull = createDayMoodPullState()
    /** ログインする前のデータをこのアカウントに入れてよいと答えた（送るのに失敗して回り直しても聞き直さない） */
    let mergeApproved = false
    /** 最後に同期の直前の控えを取った時刻 */
    let lastBeforeSyncBackup = -Infinity
    /** サーバーの行を大量に消してよいと答えた（送るのに失敗して回り直しても聞き直さない。同期し終えたら戻す） */
    let massDeleteApproved = false
    /**
     * 手元を消す前の控えを取れず、利用者が取消を選んだ（#486）。手元のデータを消さず、このアカウントにも送らない
     * （開き直すともう一度聞く）
     */
    let holdLocal = false

    const apply = (next: SyncSnapshot) => {
      const cur = useTaskStore.getState()
      if (cur.lists === next.lists && cur.tasks === next.tasks && cur.habits === next.habits && cur.sections === next.sections) return
      // 同期で手元のタスクが減るときは、減る前を控えておく（他端末での削除でも、取り違えでも戻せるように）。10 分に 1 回まで
      if (cur.tasks !== next.tasks && Date.now() - lastBeforeSyncBackup >= BEFORE_SYNC_BACKUP_MS) {
        const nextIds = new Set(next.tasks.map((t) => t.id))
        if (cur.tasks.some((t) => !nextIds.has(t.id))) {
          lastBeforeSyncBackup = Date.now()
          void backupNow('beforeSync')
        }
      }
      const listIds = new Set(next.lists.map((l) => l.id))
      const sel = cur.selectedListId
      applyingRef.current = true
      try {
        asIncomingChange(() =>
          useTaskStore.setState({
            ...next,
            selectedListId: sel && !listIds.has(sel) ? INBOX_LIST_ID : sel,
          }),
        )
      } finally {
        applyingRef.current = false
      }
    }

    const syncSetting = <
      R extends { updatedAt: string },
      A extends { updatedAt: string },
      P extends { updatedAt: string; base: string | null },
    >(
      s: SettingSyncDeps<R, A, P>,
    ) =>
      runSettingSync(userId, s, {
        isCancelled: () => cancelled,
        clockOffsetMs: loadBaseline(userId)?.clockOffsetMs ?? 0,
        maxStaleRetries: MAX_STALE_RETRIES,
        // 版が手元のもとにした版と同じで、手元でも変えていなければ取りに行かない
        remoteVersion: round ? round.settingVersions[SETTING_TABLE[s.key]] : undefined,
        onConflicts: noteMergeConflicts,
      })

    /** ラベル表（名前・並び・色・週の目安） */
    const syncLabels = () =>
      syncSetting({
        key: 'labels',
        fetch: () => fetchLogLabels(supabase, userId),
        plan: (remote, syncedAt, offset, base) => {
          const st = useTaskStore.getState()
          // 取り込みで足したラベルのうち、サーバーにある・手元で消したものはもう覚えない
          const settled = settledLabelAdds(st.logLabelPendingAdds, st.timeLogTagPresets, remote)
          if (settled.length > 0) dropPendingLabelAdds(settled)
          return planLabelSync(
            {
              presets: st.timeLogTagPresets,
              colors: st.logCategoryColors,
              targets: st.logLabelTargets,
              ids: st.logLabelIds,
              updatedAt: st.logLabelsUpdatedAt,
              syncedAt,
              pendingAdds: st.logLabelPendingAdds,
              baseIds: normalizeLabelBase(base),
            },
            remote,
            undefined,
            offset,
          )
        },
        // 合わせた版の表のラベルの id を控える（両方で変えたとき、片方で消したラベルを戻さない、#357）
        baseOf: (synced) => {
          const st = useTaskStore.getState()
          return labelBaseIds(synced.labels, { presets: st.timeLogTagPresets, ids: st.logLabelIds })
        },
        localUpdatedAt: () => useTaskStore.getState().logLabelsUpdatedAt,
        applyLocal: ({ presets, colors, targets, ids, updatedAt }) =>
          asIncomingChange(() =>
            useTaskStore.setState((s) => {
              const table = { timeLogTagPresets: presets, logCategoryColors: colors, logLabelIds: ids ?? {} }
              return {
                ...table,
                logLabelTargets: targets ?? {},
                logLabelsUpdatedAt: updatedAt,
                // 行の名前・色を届いた表で読み替える（端末の中だけ。行は送らない、#365）
                tasks: relabelTasks(s.tasks, labelIndex(s), labelIndex(table)),
              }
            }),
          ),
        setLocalUpdatedAt: (at) => asIncomingChange(() => useTaskStore.setState({ logLabelsUpdatedAt: at })),
        push: (p) => pushLogLabels(supabase, userId, p, p.base),
        // 送れた表に入った取り込みのラベルは、もう覚えない
        onPushed: (p) => dropPendingLabelAdds(p.labels.map((l) => l.name)),
        // 取り込みで足したラベルが残っていれば、版が同じでも合わせて送る
        idle: () => useTaskStore.getState().logLabelPendingAdds.length === 0,
      })

    /** 他のタイムゾーン（並び・名前） */
    const syncExtraTimeZones = () =>
      syncSetting({
        key: 'zones',
        fetch: () => fetchExtraTimeZones(supabase, userId),
        plan: (remote, syncedAt, offset) => {
          const st = useTaskStore.getState()
          return planExtraTimeZoneSync(
            { zones: st.extraTimeZones, updatedAt: st.extraTimeZonesUpdatedAt, syncedAt },
            remote,
            undefined,
            offset,
          )
        },
        localUpdatedAt: () => useTaskStore.getState().extraTimeZonesUpdatedAt,
        applyLocal: ({ zones, updatedAt }) =>
          asIncomingChange(() => useTaskStore.setState({ extraTimeZones: zones, extraTimeZonesUpdatedAt: updatedAt })),
        setLocalUpdatedAt: (at) => asIncomingChange(() => useTaskStore.setState({ extraTimeZonesUpdatedAt: at })),
        push: (p) => pushExtraTimeZones(supabase, userId, p, p.base),
      })

    /** よく入れる予定（バイトのシフトなど、#311） */
    const syncEventTemplates = () =>
      syncSetting({
        key: 'templates',
        fetch: () => fetchEventTemplates(supabase, userId),
        plan: (remote, syncedAt, offset, base) => {
          const st = useTaskStore.getState()
          return planEventTemplateSync(
            { templates: st.eventTemplates, updatedAt: st.eventTemplatesUpdatedAt, syncedAt },
            remote,
            undefined,
            offset,
            base,
          )
        },
        // 合わせた版の中身を控える（両方で変えたとき id ごとに合わせる）
        baseOf: (synced) => synced.templates,
        localUpdatedAt: () => useTaskStore.getState().eventTemplatesUpdatedAt,
        applyLocal: ({ templates, updatedAt }) =>
          asIncomingChange(() => useTaskStore.setState({ eventTemplates: templates, eventTemplatesUpdatedAt: updatedAt })),
        setLocalUpdatedAt: (at) => asIncomingChange(() => useTaskStore.setState({ eventTemplatesUpdatedAt: at })),
        push: (p) => pushEventTemplates(supabase, userId, p, p.base),
      })

    /** 授業の予定と科目のつながり（#309） */
    const syncCourseLinks = () =>
      syncSetting({
        key: 'courses',
        fetch: () => fetchCourseLinks(supabase, userId),
        plan: (remote, syncedAt, offset, base) => {
          const st = useTaskStore.getState()
          return planCourseLinkSync(
            { links: st.courseLinks, updatedAt: st.courseLinksUpdatedAt, syncedAt },
            remote,
            undefined,
            offset,
            base,
          )
        },
        baseOf: (synced) => synced.links,
        localUpdatedAt: () => useTaskStore.getState().courseLinksUpdatedAt,
        applyLocal: ({ links, updatedAt }) =>
          asIncomingChange(() => useTaskStore.setState({ courseLinks: links, courseLinksUpdatedAt: updatedAt })),
        setLocalUpdatedAt: (at) => asIncomingChange(() => useTaskStore.setState({ courseLinksUpdatedAt: at })),
        push: (p) => pushCourseLinks(supabase, userId, p, p.base),
      })
    /** やらなかった予定（#528） */
    const syncSkippedEvents = () =>
      syncSetting({
        key: 'skipped',
        fetch: () => fetchSkippedEvents(supabase, userId),
        plan: (remote, syncedAt, offset) => {
          const st = useTaskStore.getState()
          return planSkippedSync({ events: st.skippedEvents, updatedAt: st.skippedEventsUpdatedAt, syncedAt }, remote, undefined, offset)
        },
        localUpdatedAt: () => useTaskStore.getState().skippedEventsUpdatedAt,
        applyLocal: ({ events, updatedAt }) =>
          asIncomingChange(() => useTaskStore.setState({ skippedEvents: events, skippedEventsUpdatedAt: updatedAt })),
        setLocalUpdatedAt: (at) => asIncomingChange(() => useTaskStore.setState({ skippedEventsUpdatedAt: at })),
        push: (p) => pushSkippedEvents(supabase, userId, p, p.base),
        // まだ一度もやらなかった予定が無ければ送らない。サーバーにも行が無ければ取りに行かない
        emptyWhenUnset: true,
      })
    /** Google の予定の自分の時間（#625） */
    const syncMyEventTimes = () =>
      syncSetting({
        key: 'myTimes',
        fetch: () => fetchMyEventTimes(supabase, userId),
        plan: (remote, syncedAt, offset) => {
          const st = useTaskStore.getState()
          return planMyEventTimesSync({ times: st.myEventTimes, updatedAt: st.myEventTimesUpdatedAt, syncedAt }, remote, undefined, offset)
        },
        localUpdatedAt: () => useTaskStore.getState().myEventTimesUpdatedAt,
        applyLocal: ({ times, updatedAt }) =>
          asIncomingChange(() => useTaskStore.setState({ myEventTimes: times, myEventTimesUpdatedAt: updatedAt })),
        setLocalUpdatedAt: (at) => asIncomingChange(() => useTaskStore.setState({ myEventTimesUpdatedAt: at })),
        push: (p) => pushMyEventTimes(supabase, userId, p, p.base),
        // まだ一度も自分の時間を付けていなければ送らない。サーバーにも行が無ければ取りに行かない
        emptyWhenUnset: true,
      })
    /** 時間割の設定（時限・学期、#279） */
    const syncTimetable = () =>
      syncSetting({
        key: 'timetable',
        fetch: () => fetchTimetable(supabase, userId),
        plan: (remote, syncedAt, offset, base) => {
          const st = useTaskStore.getState()
          return planTimetableSync({ timetable: st.timetable, updatedAt: st.timetableUpdatedAt, syncedAt }, remote, undefined, offset, base)
        },
        // 合わせた版の中身を控える（両方で変えたとき、欠席は授業ごと・日ごとに合わせる）
        baseOf: (synced) => synced.timetable,
        localUpdatedAt: () => useTaskStore.getState().timetableUpdatedAt,
        applyLocal: ({ timetable, updatedAt }) =>
          asIncomingChange(() => useTaskStore.setState({ timetable, timetableUpdatedAt: updatedAt })),
        setLocalUpdatedAt: (at) => asIncomingChange(() => useTaskStore.setState({ timetableUpdatedAt: at })),
        push: (p) => pushTimetable(supabase, userId, p, p.base),
        // 一度も変えていない既定の値は送らない（`planTimetableSync`）。サーバーにも行が無ければ取りに行かない
        emptyWhenUnset: true,
      })
    /** 追加機能のオン・オフ（#453）。Google の予定に付けた色（#639）も同じ行で送る */
    const syncAddons = () =>
      syncSetting({
        key: 'addons',
        fetch: () => fetchAddons(supabase, userId),
        plan: (remote, syncedAt, offset, base) => {
          const st = useTaskStore.getState()
          const addons = addonsWithEventColors(st.addons, st.googleEventColors)
          return planAddonsSync({ addons, updatedAt: st.addonsUpdatedAt, syncedAt }, remote, undefined, offset, base)
        },
        // 合わせた版の中身を控える（両方で変えたとき、機能・支払い・名前・予定の色ごとに合わせる）
        baseOf: (synced) => synced.addons,
        localUpdatedAt: () => useTaskStore.getState().addonsUpdatedAt,
        applyLocal: ({ addons: value, updatedAt }) => {
          // 色の無い値（前の版のアプリが送った）なら手元の色のまま
          const { addons, googleEventColors } = splitEventColors(value)
          asIncomingChange(() =>
            useTaskStore.setState({ addons, addonsUpdatedAt: updatedAt, ...(googleEventColors ? { googleEventColors } : {}) }),
          )
        },
        setLocalUpdatedAt: (at) => asIncomingChange(() => useTaskStore.setState({ addonsUpdatedAt: at })),
        push: (p) => pushAddons(supabase, userId, p, p.base),
        // 一度も変えていなければ送らない（`planAddonsSync`）。サーバーにも行が無ければ取りに行かない
        emptyWhenUnset: true,
      })
    /** 睡眠のタイマー（#519）。寝ると押した端末と、起きたと押す端末が違ってもよい */
    const syncSleepTimer = () =>
      syncSetting({
        key: 'sleepTimer',
        fetch: () => fetchSleepTimer(supabase, userId),
        plan: (remote, syncedAt, offset) => {
          const st = useTaskStore.getState()
          return planSleepTimerSync({ timer: st.sleepTimer, updatedAt: st.sleepTimerUpdatedAt, syncedAt }, remote, undefined, offset)
        },
        localUpdatedAt: () => useTaskStore.getState().sleepTimerUpdatedAt,
        applyLocal: ({ timer, updatedAt }) =>
          asIncomingChange(() => useTaskStore.setState({ sleepTimer: timer, sleepTimerUpdatedAt: updatedAt })),
        setLocalUpdatedAt: (at) => asIncomingChange(() => useTaskStore.setState({ sleepTimerUpdatedAt: at })),
        push: (p) => pushSleepTimer(supabase, userId, p, p.base),
        // 一度も押していなければ送らない（`planSleepTimerSync`）。サーバーにも行が無ければ取りに行かない
        emptyWhenUnset: true,
      })
    /** 1 日の気分とひとこと（日ごとに 1 行、#324） */
    const syncDayMoods = () =>
      runDayMoodSync(
        {
          fetch: (since) => fetchDayMoods(supabase, userId, since),
          push: (rows) => pushDayMoods(supabase, userId, rows),
          get: () => useTaskStore.getState().dayMoods,
          set: (dayMoods) => asIncomingChange(() => useTaskStore.setState({ dayMoods })),
        },
        moodPull,
        {
          isCancelled: () => cancelled,
          clockOffsetMs: loadBaseline(userId)?.clockOffsetMs ?? 0,
          maxStaleRetries: MAX_STALE_RETRIES,
          // 同じ 1 往復で取ってある
          prefetched: round?.dayMoods && roundMoodSince !== null ? { since: roundMoodSince, rows: round.dayMoods } : undefined,
          serverNow: round?.now,
        },
      )

    /** 動いているタイマー（どの端末でも同じタイマー、#301） */
    const syncActiveTimer = () => syncSetting(activeTimerSyncDeps(supabase, userId, storeActiveTimerIo)).finally(notifyActiveTimerSynced)

    /** ラベル表・他のタイムゾーン・動いているタイマー・よく入れる予定（タスクとは別に、まとめて 1 つの値として合わせる設定）と 1 日の気分（日ごと） */
    const syncSettings = async () => {
      // 本体を保存できていない間（容量不足）は合わせない。版だけ進むと、再読み込みで古い本体を「手元で変えた」と読んで送る
      if (useTaskStore.getState().storageFull) {
        reportSyncError('settings', 'skipped while local storage is full')
        return
      }
      // 設定どうしは別の表・別の項目なので同時に合わせる（控えの書き込みは 1 回ずつ同期的なので混ざらない）。
      // 全部が終わるのを待ってから、最初の失敗を返す（失敗した 1 つで、ほかの設定を止めない）
      const results = await Promise.allSettled([
        syncLabels(),
        syncExtraTimeZones(),
        syncActiveTimer(),
        syncEventTemplates(),
        syncCourseLinks(),
        syncSkippedEvents(),
        syncMyEventTimes(),
        syncTimetable(),
        syncAddons(),
        syncSleepTimer(),
        syncDayMoods(),
      ])
      const failed = results.find((r): r is PromiseRejectedResult => r.status === 'rejected')
      if (failed) throw failed.reason
    }

    /**
     * アカウントがもう無ければ（別の端末で消された）、控えを取らずに手元から消してこの端末をログアウトする。消したら true。
     * 消えた人の行は外部キーで 1 行ずつ断られ、「n 件を送れません」と出ていた。ログアウトの控えにも消した人の写しが残っていた
     */
    const leaveIfAccountGone = async (): Promise<boolean> => {
      if (!(await isAccountGone(supabase))) return false
      if (cancelled) return true
      await clearDeletedAccount(userId)
      useTaskStore.getState().setSyncRejected([])
      await signOutThisDevice(supabase)
      return true
    }

    /** 1 往復ぶん。成功したか（= これ以上送るものが無いか）を返す */
    const syncOnce = (): Promise<boolean> => withSyncLock(userId, syncOnceLocked)

    const syncOnceLocked = async (): Promise<boolean> => {
      if (holdLocal) return false
      // 待っている間に他のタブが同期して保存した内容（手元のデータ・控え・設定の版）にそろえてから始める。
      // IndexedDB では他のタブの書き込みの読み直しが後から届くので、ロックを取った後に読み直す
      if (usingIndexedDb()) {
        await refreshStored([
          PERSIST_STORAGE_KEY,
          `${BASELINE_KEY_PREFIX}${userId}`,
          `${SETTINGS_SYNCED_KEY_PREFIX}${userId}`,
          `${SETTINGS_BASE_KEY_PREFIX}${userId}`,
        ])
        if (cancelled) return true
      }
      adoptOtherTabChanges()
      // 差分を取る（変わった行と消えた行の印だけ）。この端末でこの人として初めての同期は全部を取る。
      // 版の下限・設定の版・1 日の気分も同じ 1 往復で取る（`sync_changes_since`、#258）
      const known = useTaskStore.getState().dataOwner !== null ? loadBaseline(userId) : null
      const moodSince = dayMoodSince(moodPull)
      round = null
      const pulled = await pullRemote(supabase, userId, pull, { full: !known, moodSince })
      if (cancelled) return true
      if ('error' in pulled) {
        console.error('[sync]', pulled.error)
        failure = pulled.error
        reportSyncError('pull', pulled.error)
        return false
      }
      // 版の下限より古いアプリは送らない（端末の時計で書き勝たないように）。読み込み直しを促す
      const min = pulled.round ? pulled.round.minSyncVersion : await fetchMinSyncVersion(supabase)
      if (cancelled) return true
      if (typeof min !== 'number') {
        console.error('[sync]', min.error)
        failure = min.error
        reportSyncError('min-version', min.error)
        return false
      }
      // どの版がまだ同期しているかを 1 日 1 回残す（#360。下限より古い版も数える）。待たない・失敗しても同期は続ける
      void noteAppVersion(supabase, userId)
      if (min > SYNC_PROTOCOL_VERSION) {
        outdated = true
        return false
      }
      round = pulled.round ?? null
      roundMoodSince = moodSince
      let remote = pulled.snapshot
      if (!pulled.full && known) {
        // 差分で取りこぼしがあると、手元の行を「他の端末で消された」と読んでしまう。消えた印の無い行があれば全部を取り直す
        const missing = missingWithoutTombstone(localSnapshot(), known, remote, pulled.tombstoned)
        if (missing.length > 0) {
          console.warn('[sync] delta missed rows, fetching everything', missing.slice(0, 5))
          // 多ければ差分が効いていない。回数だけを間引いて記録に送る
          noteDeltaMiss()
          const again = await pullRemote(supabase, userId, pull, { full: true })
          if (cancelled) return true
          if ('error' in again) {
            console.error('[sync]', again.error)
            failure = again.error
            reportSyncError('pull', again.error, { full: true })
            return false
          }
          remote = again.snapshot
        }
      }

      // ラベル（#365）とタイムゾーンの書き方を手元にそろえる。そろえた取得は前回の内容にも入れる（次の同期で同じ行をそろえ直さない）
      const labeled = withLabelsResolved(localSnapshot(), remote)
      if (labeled.remote !== remote) {
        if (pull.mirror === remote) pull.mirror = labeled.remote
        remote = labeled.remote
      }
      if (labeled.local.tasks !== useTaskStore.getState().tasks) apply(labeled.local)

      // 前回同期したのにサーバーが空: 別の端末でアカウントごと消されたかもしれない。合わせる前に確かめる
      // （そのまま合わせると「他の端末で消された」として手元も消し、その前の控えに消した人のデータが残る）
      if (known && isEmptySnapshot(remote) && baselineHasRows(known) && (await leaveIfAccountGone())) return true
      if (cancelled) return true

      const owner = useTaskStore.getState().dataOwner
      // 持ち主の記録が無い古い版のデータ（*legacy*）は、この人として同期したことがあればこの人のもの。
      // この人としては無く、ほかの人として同期した控えがあれば、その人のもの（混ぜずに外す）
      const legacyOfOther = owner === LEGACY_DATA_OWNER && !loadBaseline(userId) && hasOtherUsersBaseline(userId)
      if ((owner !== null && owner !== userId && owner !== LEGACY_DATA_OWNER) || legacyOfOther) {
        // 別の人のデータが残っている（ログアウトの処理を通らずにアカウントが替わった）。
        // 混ぜてこの人のアカウントに送らないよう、控えを取ってから空にして、この人のデータを取り込む
        // 前の人の通知の購読もここで外す（ログアウトの道しか外していなかった）
        if (!(await clearPreviousAccount())) {
          holdLocal = true
          return false
        }
        if (cancelled) return true
      }
      // ログインせずに作ったデータは、前回同期の控え（baseline）と比べると、この人のクラウドの行が
      // 全部「この端末で消された」に見える。初回同期と同じく、両方を残して取り込む
      const baseline = useTaskStore.getState().dataOwner === null ? null : loadBaseline(userId)
      let toPush: SyncSnapshot
      let deletes: Parameters<typeof pushListsTasksHabits>[6] = { lists: [], tasks: [], habits: [], sections: [] }
      const done = (synced: SyncSnapshot, clockOffsetMs?: number) => {
        // 本体を保存できていない間（容量不足）は控えも書かずに消す。再読み込みで本体だけ古い中身に戻ると、
        // 控えにだけある行（他の端末から取り込んだ行）を「この端末で消した」と読み、サーバーから消していた
        if (useTaskStore.getState().storageFull) {
          clearBaseline(userId)
          reportSyncError('baseline', 'skipped while local storage is full')
        } else if (
          // 時計のずれは測れたときだけ替える（何も送らなかった同期では前の値のまま）。前回と同じ内容なら書かない
          !saveSyncedBaseline(userId, synced, clockOffsetMs ?? baseline?.clockOffsetMs, (err) => reportSyncError('baseline', err))
        ) {
          reportSyncError('baseline', 'could not save the baseline')
        }
        useTaskStore.getState().setDataOwner(userId)
        void requestPersistentStorage()
      }

      if (!baseline) {
        // この端末で初めての同期
        // アカウントにもうデータがある人（別の端末で使っていた人）には、はじめの案内を出さない。
        // アカウントにも手元にもデータが無ければ初めての人。前にこの端末で案内を終えていても出し直す（終えた印は端末に残るため）
        const store = useTaskStore.getState()
        if (hasExistingData(remote)) {
          if (!store.onboardingDone) store.finishOnboarding()
        } else if (store.onboardingDone && !hasExistingData(store)) store.restartOnboarding()
        // ログインする前に作ったデータ（持ち主がまだいない）。アカウントにもデータがあれば、送る前に入れてよいか確かめる
        const madeBeforeSignIn = useTaskStore.getState().dataOwner === null
        let local = withoutDuplicateDefaults(localSnapshot(), remote)
        const decision = decideHydrate(
          remote.lists,
          remote.tasks,
          remote.habits,
          remote.sections,
          local.lists,
          local.tasks,
          local.habits,
          local.sections,
        )
        const remoteListIds = new Set(remote.lists.map((l) => l.id))
        const onlyInitial =
          local.tasks.length === 0 &&
          local.habits.length === 0 &&
          local.sections.length === 0 &&
          local.lists.every((l) => l.id === INBOX_LIST_ID || remoteListIds.has(l.id))
        let declined = false
        const localOnly = countLocalOnly(local, remote)
        if (decision.kind === 'use_remote' && !onlyInitial && madeBeforeSignIn && !mergeApproved && localOnly > 0) {
          // 共用の端末などで、ほかの人がログインせずに作ったデータがこのアカウントに入っていた
          const ok = await askConfirm({
            title: i18n.t('sync.mergeLocalTitle'),
            message: i18n.t('sync.mergeLocal', { count: localOnly }),
            confirmLabel: i18n.t('sync.mergeLocalConfirm', { count: localOnly }),
          })
          if (cancelled) return true
          if (ok) {
            mergeApproved = true
            // 聞いている間の手元の変更も入れる
            local = withoutDuplicateDefaults(localSnapshot(), remote)
          } else {
            // 入れない: アカウントには送らず、持ち主のいない控え（ログアウトすると自動バックアップに出る）に残して、
            // 手元はアカウントの内容だけにする。ラベル表・他のタイムゾーン・取り消しの履歴もログインする前のものなので初期に戻す
            // 控えを取り終えてから消す。取れずに取消を選んだら消さない（#486）
            if (!(await backupBeforeClearing('beforeSignIn', null))) {
              holdLocal = true
              return false
            }
            if (cancelled) return true
            applyingRef.current = true
            try {
              void clearAccountData(null, { backup: false })
            } finally {
              applyingRef.current = false
            }
            declined = true
          }
        }
        if (decision.kind === 'use_remote' && (onlyInitial || declined)) {
          // 手元は初期リストだけ: サーバーをそのまま使う（初期リストを重複して上げない）。
          // 以前はタスクが無ければこちらに来て、手元で作った空のリストやセクションが消えていた
          apply({ lists: decision.lists, tasks: decision.tasks, habits: decision.habits, sections: decision.sections })
          done(localSnapshot())
          useTaskStore.getState().setSyncRejected([])
          await syncSettings()
          return true
        }
        if (decision.kind === 'use_remote') {
          // サーバーで置き換えると、送れていなかった手元の変更が消える。両方を残して送る
          const merged = mergeWithoutBaseline(local, remote)
          apply(merged)
          toPush = merged
        } else {
          toPush = local
        }
      } else {
        // 取得後に await を挟まずマージして反映する（この間のローカル編集を取りこぼさない）
        let local = localSnapshot()
        let result = mergeSnapshots(local, remote, baseline)
        if (!massDeleteApproved && isMassDelete(local, remote, baseline, result.deletes)) {
          // サーバーの行を大量に消す（#484）。読めなかった行・取り違えた控えで全端末から消さないよう、消える行も入れた控えを取ってから確かめる
          const count = Object.values(result.deletes).reduce((n, ids) => n + ids.length, 0)
          await backupNow('beforeSync', userId, mergeWithoutBaseline(local, remote))
          if (cancelled) return true
          const ok = await askConfirm({
            title: i18n.t('sync.massDeleteTitle', { count }),
            message: i18n.t('sync.massDelete', { count }),
            confirmLabel: i18n.t('sync.massDeleteConfirm', { count }),
            danger: true,
          })
          if (cancelled) return true
          // 聞いている間の手元の変更も入れて合わせ直す。消さないときは控えを使わず、両方にあるものを残す
          local = localSnapshot()
          if (ok) {
            massDeleteApproved = true
            result = mergeSnapshots(local, remote, baseline)
          } else {
            result = {
              merged: mergeWithoutBaseline(local, remote),
              deletes: { lists: [], tasks: [], habits: [], sections: [] },
              conflicts: {},
            }
          }
        }
        // 両方の端末で同じ項目を変えて片方を捨てた回数（表・項目の名前と回数だけ。1 日 1 回まとめて送る）
        noteMergeConflicts(result.conflicts)
        // 変わっていない種類は参照を保って再描画・再 push を避ける
        const same = <T>(a: T[], b: T[]) => a.length === b.length && a.every((x, i) => x === b[i])
        const merged: SyncSnapshot = {
          lists: same(result.merged.lists, local.lists) ? local.lists : result.merged.lists,
          tasks: same(result.merged.tasks, local.tasks) ? local.tasks : result.merged.tasks,
          habits: same(result.merged.habits, local.habits) ? local.habits : result.merged.habits,
          sections: same(result.merged.sections, local.sections) ? local.sections : result.merged.sections,
        }
        apply(merged)
        toPush = merged
        deletes = result.deletes
      }

      // クラウドの内容は手元に入った。Notion・Canvas の取り込みは、送信と設定の同期を待たずに始めてよい
      if (!useTaskStore.getState().cloudPulledAt) useTaskStore.getState().setCloudPulledAt(new Date().toISOString())
      const res = await pushListsTasksHabits(supabase, userId, toPush.lists, toPush.tasks, toPush.habits, toPush.sections, deletes, remote)
      if (cancelled) return true
      // 外部キーで断られた: アカウントが消されていれば行の問題ではない（「送れません」と出さずに片付ける）
      const fkRejected = (res.error ?? '').includes('foreign key') || res.rejected.some((r) => r.message.includes('foreign key'))
      if (fkRejected && (await leaveIfAccountGone())) return true
      if (cancelled) return true
      if (res.error) {
        console.error('[sync]', res.error)
        limitHit = res.error.includes('row_limit_exceeded')
        if (isAppOutdatedError(res.error)) outdated = true
        failure = res.error
        reportSyncError('push', res.error)
        // 途中まで届いた行・消えた行がある。次は全部を取り直す
        pull.forceFull = true
        return false
      }
      // 拒否された行があっても、ほかの行は届いている。拒否された行は控えに入れず、利用者に見せる
      if (res.rejected.length > 0) {
        console.warn('[sync] rejected rows', res.rejected)
        // 行の中身（id）は送らない。どの表で何と断られたかだけ
        const first = res.rejected[0]
        reportSyncError('rejected', `${first.table} ${first.op}: ${first.message}`, {
          count: res.rejected.length,
          rows: res.rejected.slice(0, 5).map((r) => ({ table: r.table, op: r.op, message: r.message })),
        })
      }
      // 届いた行はサーバーが付けた時刻にそろえる（手元も、送っている間に編集していない行だけ）
      const stamped = withServerStamps(toPush, res.written)
      if (stamped !== toPush) apply(adoptServerStamps(localSnapshot(), toPush, stamped))
      // 取得した後に他の端末が変えていた行は届いていない。控えは取得した版にして（次の同期で項目ごとに合わせる）、すぐ取り直す
      done(syncedSnapshot(stamped, remote, [...res.rejected, ...res.stale]), res.clockOffsetMs)
      // 送れた行・消せた行を前回取得したサーバーの内容に入れる。断られた行があれば次は全部を取る
      afterPush(pull, stamped, deletes, res)
      if (res.stale.length > 0 && staleRetries < MAX_STALE_RETRIES) {
        staleRetries++
        rerun = true
      } else if (res.stale.length > 0) {
        // 取り直しても毎回断られる（合わせ方の食い違いで回り続けている）
        reportSyncError('stale', `still stale after ${MAX_STALE_RETRIES} retries`, {
          count: res.stale.length,
          tables: [...new Set(res.stale.map((r) => r.table))],
        })
      }
      await syncSettings()
      const prevRejected = useTaskStore.getState().syncRejected
      const key = (rows: typeof res.rejected) => rows.map((r) => `${r.op}:${r.table}:${r.id}`).join('|')
      if (key(prevRejected) !== key(res.rejected)) useTaskStore.getState().setSyncRejected(res.rejected)
      return true
    }

    /**
     * 同期は常に 1 本ずつ。実行中に要求が来たら終わってからもう 1 回だけ回す。
     * 失敗したら未送信の変更が残るので、バックオフで自力再送する（オフライン対策）。
     */
    const sync = async () => {
      // 保存を止めている間（読めなかった・新しい版のデータ、#485）は同期しない。控えだけ書くと、本体と食い違って次の同期で行を消す
      if (persistBlocked()) return
      if (running) {
        rerun = true
        return
      }
      running = true
      staleRetries = 0
      limitHit = false
      outdated = false
      failure = null
      const { setSyncState } = useTaskStore.getState()
      // 60 秒ごとのポーリングでドットが点滅しないよう、
      // 「送信中」を出すのは一度失敗して未送信が残っている間だけにする
      if (retryMs > 0) setSyncState('syncing')
      let ok = false
      try {
        do {
          rerun = false
          ok = await syncOnce()
        } while (ok && rerun && !cancelled)
      } catch (err) {
        // 想定外の例外でも「失敗」として表示し、再送の予約に進む（以前は黙って止まっていた）
        console.error('[sync]', err)
        failure = err
        reportSyncError('unexpected', err)
        ok = false
      } finally {
        running = false
      }
      if (cancelled) return

      if (ok) {
        massDeleteApproved = false
        retryMs = 0
        clearTimeout(retry)
        // 前回取得したサーバーの内容と目印を残す（開き直したときも差分で取る）。本体を保存できていない間は残さない
        if (!useTaskStore.getState().storageFull && !outdated) savePullState(userId, pull)
        noteSyncedByThisTab(userId)
        useTaskStore.getState().setSyncErrorReason(null)
        setSyncState('idle', new Date().toISOString())
        return
      }
      useTaskStore.getState().setSyncErrorReason(classifySyncError(failure, navigator.onLine))
      setSyncState(outdated ? 'outdated' : limitHit ? 'limit' : 'error')
      // 10s → 30s → 60s で打ち切り（以降は 60s ごと）。復帰は online / focus でも拾う
      retryMs = retryMs === 0 ? 10_000 : Math.min(retryMs * 3, 60_000)
      clearTimeout(retry)
      retry = setTimeout(() => void sync(), retryMs)
    }

    void sync()

    flushSync = async () => {
      clearTimeout(debounce)
      await sync()
      // 実行中の同期に相乗りした場合は、それ（と予約した 1 回）が終わるまで待つ。回線が無いと長引くので 10 秒で諦める
      const until = Date.now() + 10_000
      while (running && Date.now() < until) await new Promise((r) => setTimeout(r, 100))
      // 拒否された行は手元にしか無いので、送れていない扱いにする（ログアウトの前に確かめる）
      const s = useTaskStore.getState()
      return !running && s.syncState === 'idle' && s.syncRejected.length === 0 && settingsSent(userId)
    }

    const unsub = useTaskStore.subscribe((state, prev) => {
      if (
        state.tasks === prev.tasks &&
        state.lists === prev.lists &&
        state.habits === prev.habits &&
        state.sections === prev.sections &&
        state.timeLogTagPresets === prev.timeLogTagPresets &&
        state.logCategoryColors === prev.logCategoryColors &&
        state.logLabelTargets === prev.logLabelTargets &&
        state.logLabelIds === prev.logLabelIds &&
        state.extraTimeZones === prev.extraTimeZones &&
        state.activeTimer === prev.activeTimer &&
        state.eventTemplates === prev.eventTemplates &&
        state.courseLinks === prev.courseLinks &&
        state.skippedEvents === prev.skippedEvents &&
        state.myEventTimes === prev.myEventTimes &&
        state.timetable === prev.timetable &&
        state.addons === prev.addons &&
        state.googleEventColors === prev.googleEventColors &&
        state.sleepTimer === prev.sleepTimer &&
        state.dayMoods === prev.dayMoods
      )
        return
      if (applyingRef.current || isAdoptingFromOtherTab()) return
      clearTimeout(debounce)
      debounce = setTimeout(() => void sync(), DEBOUNCE_MS)
    })

    /** 画面に戻った・フォーカスが来た（両方が続けて来る）。同期中か、どれかのタブが今さっき同期し終えていれば回さない */
    const onVisible = () => {
      if (document.visibilityState !== 'visible' || running) return
      if (Date.now() - lastSyncedByAnyTab(userId) < RECENT_SYNC_MS) return
      void sync()
    }
    /** 回線が戻ったら待たずに送る（地下鉄で編集 → 浮上してそのまま、を防ぐ） */
    const onOnline = () => {
      retryMs = 0
      void sync()
    }
    /*
     * 他の端末の変更の通知（#410）。届いたら少し待ってまとめ、この端末がもう知っている変更（自分が送った行のこだま・取得済みの行）
     * だけなら回さない。同期中に届いた分は、同期が終わってから確かめる（送った行の版は送り終えてから前回の内容に入る）。
     * 購読はタブが見えている間だけ（隠れたら外す。戻ったときは onVisible が差分で取る）
     */
    let wakeLive = false
    let stopWake: (() => void) | null = null
    let wakeQueue: WakeEvent[] = []
    let wakeTimer: ReturnType<typeof setTimeout> | undefined
    const checkWake = () => {
      if (cancelled) return
      if (running) {
        wakeTimer = setTimeout(checkWake, WAKE_DEBOUNCE_MS)
        return
      }
      const events = wakeQueue
      wakeQueue = []
      const moods = useTaskStore.getState().dayMoods
      const ctx = {
        mirror: pull.mirror,
        settingSyncedAt: (table: SettingTable) => loadSettingSyncedAt(userId, SETTING_KEY_OF[table]),
        moodSyncedAt: (day: string) => moods[day]?.syncedAt ?? null,
      }
      if (events.some((e) => !isKnownChange(e, ctx))) void sync()
    }
    const startWake = () => {
      if (stopWake || document.visibilityState !== 'visible') return
      // この購読で一度つながったか。切れてからつながり直したときは、切れていた間の通知が届いていないので差分で 1 回取る
      // （1 分ごとの取得は 5 分ごとに戻るので、待つと最大 5 分届かない）。最初につながったときは画面に戻った・開いたときの同期が取る
      let wasLive = false
      stopWake = subscribeSyncWake(supabase, userId, {
        onChange: (e) => {
          wakeQueue.push(e)
          clearTimeout(wakeTimer)
          wakeTimer = setTimeout(checkWake, WAKE_DEBOUNCE_MS)
        },
        onStatus: (live, status) => {
          const reconnected = live && !wakeLive && wasLive
          wakeLive = live
          if (live) wasLive = true
          if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') noteWakeFailure(status)
          if (reconnected && !cancelled) void sync()
        },
      })
    }
    const endWake = () => {
      stopWake?.()
      stopWake = null
    }
    const onVisibilityWake = () => (document.visibilityState === 'visible' ? startWake() : endWake())
    startWake()

    document.addEventListener('visibilitychange', onVisible)
    document.addEventListener('visibilitychange', onVisibilityWake)
    window.addEventListener('focus', onVisible)
    window.addEventListener('online', onOnline)
    // 1 分ごとの取得は、ほかのタブがこの 1 分の間に取っていれば飛ばす（2 タブ開いても 1 分に 1 本）。
    // 通知を購読できている間は 5 分ごと（通知の取りこぼしの安全網）
    const poll = setInterval(() => {
      if (document.visibilityState !== 'visible') return
      const every = wakeLive ? WAKE_POLL_MS : POLL_MS
      if (Date.now() - lastSyncedByAnyTab(userId) < every - RECENT_SYNC_MS) return
      void sync()
    }, POLL_MS)

    return () => {
      flushSync = null
      cancelled = true
      clearTimeout(debounce)
      clearTimeout(retry)
      clearTimeout(wakeTimer)
      clearInterval(poll)
      endWake()
      document.removeEventListener('visibilitychange', onVisible)
      document.removeEventListener('visibilitychange', onVisibilityWake)
      window.removeEventListener('focus', onVisible)
      window.removeEventListener('online', onOnline)
      unsub()
    }
  }, [userId, loading])
}
