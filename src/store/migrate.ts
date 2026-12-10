/**
 * 保存データの移行。`STORE_VERSION`（`storeConstants.ts`）を上げたら、ここに手順を足す
 */
import { taskKindFromFlags, type Task } from '../types/task'
import type { TaskList } from '../types/list'
import type { ListSection } from '../types/section'
import { inferHabitTimeMode } from '../types/habit'
import { migrateLegacyCanvasIds } from '../lib/canvasLegacyMigration'
import { normalizeTimeLogTagPresetList } from '../lib/timeLogTags'
import { assignColorsInOrder, labelForHex } from '../lib/logCategoryColors'
import { GOOGLE_COLOR_HEXES, nearestGoogleHex } from '../lib/googleColors'
import { looksLikeSleep } from '../lib/sleep'
import { normalizeExtraTimeZones } from '../lib/extraTimeZones'
import { hasExistingData } from '../lib/onboarding'
import { INBOX_COLOR, INBOX_ID, LEGACY_DATA_OWNER, PERSIST_STORAGE_KEY, STORE_VERSION } from './storeConstants'
import { blockPersisting } from '../lib/persistStorage'
import { readStored } from '../lib/dataStore'
import { BEFORE_MIGRATION_COPY_PREFIX, keepStorageCopy } from '../lib/deviceCleanup'
import { defaultLogCategories } from './storeDefaults'
import type { TaskState } from './storeTypes'
import { appTodayKey } from '../lib/timeZone'
import { withDreamsFromSteps } from '../lib/somedayTier'
import { withSomedayMonths } from '../lib/somedayMonths'
import { fillLabelIds, labelIndex, normalizeLabelIds } from '../lib/labelIds'
import { renamedLegacySomeday } from '../locales/builtinNames'

/** v38 より前のタスク。種類を「記録か」「睡眠か」の 2 つの印で持つ */
type LegacyTask = Omit<Task, 'kind'> & { isTimeLog?: boolean; isSleep?: boolean }

/** 2 つの印を kind に置き換える */
function withKindFromFlags(t: LegacyTask): Task {
  const { isTimeLog, isSleep, ...rest } = t
  return { ...rest, kind: taskKindFromFlags(isTimeLog === true, isSleep === true) } as Task
}

/**
 * persist の `migrate`（保存されていたデータの版 `version` が今の版と違うとき）。
 * - 新しい版のアプリが書いたデータ（古いキャッシュ・戻した版で開いた）は移さず、保存を止める（#485）。
 *   そのまま読むと知らない項目を落とし、古い版の番号で書き戻していた。画面には読める分だけ出し、再読み込みを促す
 * - 古い版のデータは、移す前の本体を別のキーに写してから移す（`BEFORE_MIGRATION_COPY_PREFIX`）
 */
export function migratePersistedState(persisted: unknown, version: number): TaskState {
  if (version > STORE_VERSION) {
    blockPersisting('newer')
    return (persisted ?? {}) as TaskState
  }
  try {
    const raw = readStored(PERSIST_STORAGE_KEY)
    if (raw) keepStorageCopy(BEFORE_MIGRATION_COPY_PREFIX, raw)
  } catch {
    /* 写せなくても移す */
  }
  return migrateTaskState(persisted, version)
}

/** 保存データを版ごとに移す。`version` は保存されていたデータの版 */
export function migrateTaskState(persisted: unknown, version: number): TaskState {
  const state = persisted as Record<string, unknown>
  if (version < 2) {
    const tasks = (state.tasks as Record<string, unknown>[]) ?? []
    state.tasks = tasks.map((t) => ({
      ...t,
      description: (t as Record<string, unknown>).description ?? '',
      updatedAt: (t as Record<string, unknown>).updatedAt ?? (t as Record<string, unknown>).createdAt ?? new Date().toISOString(),
    }))
  }
  if (version < 3) {
    const tasks = (state.tasks as Record<string, unknown>[]) ?? []
    state.tasks = tasks.map((t) => ({
      ...t,
      recurrence: (t as Record<string, unknown>).recurrence ?? null,
      description: (t as Record<string, unknown>).description ?? '',
      updatedAt: (t as Record<string, unknown>).updatedAt ?? new Date().toISOString(),
    }))
    state.searchQuery = state.searchQuery ?? ''
    state.sortMode = state.sortMode ?? 'manual'
    // 直近の削除は保存しない（前の版の deletedTasks は捨てる）
    delete state.deletedTasks
    state.recentDeletes = []
  }
  if (version < 4) {
    const tasks = (state.tasks as Record<string, unknown>[]) ?? []
    state.tasks = tasks.map((t) => ({
      ...t,
      startTime: (t as Record<string, unknown>).startTime ?? null,
      endTime: (t as Record<string, unknown>).endTime ?? null,
    }))
  }
  if (version < 5) {
    const lists = (state.lists as Record<string, unknown>[]) ?? []
    const cols = GOOGLE_COLOR_HEXES
    state.lists = lists.map((l, i) => ({
      ...l,
      color: (l as Record<string, unknown>).color ?? cols[i % cols.length],
    }))
  }
  if (version < 6) {
    state.notificationsEnabled = state.notificationsEnabled ?? false
  }
  if (version < 7) {
    state.googleConnected = state.googleConnected ?? false
  }
  if (version < 8) {
    const tasks = (state.tasks as Record<string, unknown>[]) ?? []
    state.tasks = tasks.map((t) => ({
      ...t,
      isTimeLog: (t as Record<string, unknown>).isTimeLog ?? false,
    }))
    state.activeTimer = state.activeTimer ?? null
  }
  if (version < 9) {
    state.habits = state.habits ?? []
  }
  if (version < 11) {
    state.sections = Array.isArray(state.sections) ? state.sections : []
    state.quickAddSectionId =
      typeof state.quickAddSectionId === 'string' || state.quickAddSectionId === null ? state.quickAddSectionId : null
    const tasks = (state.tasks as Record<string, unknown>[]) ?? []
    state.tasks = tasks.map((t) => ({
      ...t,
      sectionId: (t as Record<string, unknown>).sectionId ?? null,
    }))
  }
  if (version < 12) {
    if (state.selectedView === 'week-calendar') {
      state.selectedView = 'calendar'
      state.calendarMode = 'week'
    } else {
      const cm = state.calendarMode
      state.calendarMode = cm === 'week' || cm === 'month' ? cm : 'month'
    }
  }
  if (version < 13) {
    const tasks = (state.tasks as Record<string, unknown>[]) ?? []
    state.tasks = tasks.map((t) => ({
      ...t,
      isTimeLog: t.isTimeLog === true || t.is_time_log === true,
    }))
  }
  if (version < 14) {
    const lists = (state.lists as Record<string, unknown>[]) ?? []
    state.lists = lists.map((l) => {
      const rec = l as Record<string, unknown>
      if (rec.id === INBOX_ID && rec.name === '受信トレイ') {
        return { ...rec, name: '未分類' }
      }
      return l
    })
  }
  if (version < 15) {
    const habits = (state.habits as Record<string, unknown>[]) ?? []
    state.habits = habits.map((h) => {
      const rec = h as Record<string, unknown>
      const startTime = typeof rec.startTime === 'string' ? rec.startTime : null
      const endTime = typeof rec.endTime === 'string' ? rec.endTime : null
      const timeMode =
        rec.timeMode === 'none' || rec.timeMode === 'fixed' || rec.timeMode === 'range'
          ? rec.timeMode
          : inferHabitTimeMode(startTime, endTime)
      return {
        ...rec,
        timeMode,
        startTime,
        endTime,
      }
    })
  }
  if (version < 16) {
    const raw = state.timeLogTagPresets
    state.timeLogTagPresets = Array.isArray(raw) ? normalizeTimeLogTagPresetList(raw.filter((x): x is string => typeof x === 'string')) : []
  }
  if (version < 17) {
    const raw = state.selectedCalendarDateKey
    state.selectedCalendarDateKey = typeof raw === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(raw) ? raw : appTodayKey()
  }
  if (version < 18) {
    state.todayIncludeOverdue = state.todayIncludeOverdue === true
  }
  if (version < 19) {
    const tasks = (state.tasks as Record<string, unknown>[]) ?? []
    state.tasks = tasks.map((t) => ({
      ...t,
      endDate: typeof (t as Record<string, unknown>).endDate === 'string' ? ((t as Record<string, unknown>).endDate as string) : null,
    }))
  }
  if (version < 20) {
    const tasks = (state.tasks as Record<string, unknown>[]) ?? []
    state.tasks = tasks.map((t) => {
      const { pinned, ...rest } = t as Record<string, unknown>
      void pinned
      return rest
    })
  }
  if (version < 21) {
    const tasks = (state.tasks as Record<string, unknown>[]) ?? []
    state.tasks = tasks.map((t) => {
      const rec = t as Record<string, unknown>
      const completed = rec.completed === true
      const has = typeof rec.completedAt === 'string'
      if (completed && !has) {
        return {
          ...rec,
          completedAt: typeof rec.updatedAt === 'string' ? rec.updatedAt : null,
        }
      }
      if (!completed) {
        return { ...rec, completedAt: null }
      }
      return { ...rec }
    })
  }
  if (version < 22) {
    delete state.todayIncludeOverdue
  }
  if (version < 23) {
    const tasks = (state.tasks as Record<string, unknown>[]) ?? []
    state.tasks = tasks.map((t) => ({
      ...t,
      location: typeof (t as Record<string, unknown>).location === 'string' ? ((t as Record<string, unknown>).location as string) : null,
    }))
  }
  if (version < 24) {
    const tasks = (state.tasks as Record<string, unknown>[]) ?? []
    state.tasks = tasks.map((t) => {
      const rec = t as Record<string, unknown>
      const dueTime = typeof rec.dueTime === 'string' ? rec.dueTime : null
      // 既存の「時間付き通常タスク」は期限日に予定されていたものとして予定日へ引き継ぐ
      const isLog = rec.isTimeLog === true
      const hasRange = typeof rec.startTime === 'string' && typeof rec.endTime === 'string'
      let scheduledDate: string | null = typeof rec.scheduledDate === 'string' ? (rec.scheduledDate as string) : null
      if (scheduledDate === null && !isLog && hasRange && typeof rec.dueDate === 'string') {
        scheduledDate = rec.dueDate as string
      }
      return { ...rec, dueTime, scheduledDate }
    })
  }
  if (version < 25) {
    const tasks = (state.tasks as Record<string, unknown>[]) ?? []
    state.tasks = tasks.map((t) => {
      const rec = t as Record<string, unknown>
      return {
        ...rec,
        archivedAt: typeof rec.archivedAt === 'string' ? rec.archivedAt : null,
        deletedAt: typeof rec.deletedAt === 'string' ? rec.deletedAt : null,
      }
    })
  }
  if (version < 26) {
    // 分類を 1 つも持っていないと記録がほぼ「未分類」になるので、既定の分類を入れる
    const presets = state.timeLogTagPresets
    if (!Array.isArray(presets) || presets.length === 0) state.timeLogTagPresets = defaultLogCategories()
  }
  if (version < 28) {
    // パレットを Google カレンダーの 11 色に統一: 既存の色を色味の最も近い色へ
    const lists = (state.lists as Record<string, unknown>[] | undefined) ?? []
    state.lists = lists.map((l) => ({
      ...l,
      color: l.id === INBOX_ID ? INBOX_COLOR : nearestGoogleHex(String(l.color ?? '')),
    }))
    const habits = (state.habits as Record<string, unknown>[] | undefined) ?? []
    state.habits = habits.map((h) => ({ ...h, color: nearestGoogleHex(String(h.color ?? '')) }))
  }
  if (version < 27) {
    // 色は並び順から決めていたので、今見えている色のまま固定する（並べ替えで変わらないように）
    const presets = Array.isArray(state.timeLogTagPresets) ? (state.timeLogTagPresets as string[]) : []
    if (!state.logCategoryColors || typeof state.logCategoryColors !== 'object') {
      state.logCategoryColors = assignColorsInOrder(presets)
    }
  }
  if (version < 29) {
    // 記録画面は「今日」に統合した
    if (state.selectedView === 'activity-log') state.selectedView = 'planner'
  }
  if (version < 30) {
    // 色＝ラベル: Google の色だけ写した記録は、同じ色のラベル（分類）があればそれにする。
    // updatedAt は変えない（久しぶりに開いた端末の古い行が、ほかの端末の新しい編集に勝たないように）
    const presets = Array.isArray(state.timeLogTagPresets) ? (state.timeLogTagPresets as string[]) : []
    const colors = (state.logCategoryColors as Record<string, string> | undefined) ?? {}
    const tasks = (state.tasks as LegacyTask[] | undefined) ?? []
    state.tasks = tasks.map((t) => {
      if (!t.isTimeLog || t.tags.length > 0) return t
      const name = labelForHex(t.color, presets, colors)
      return name ? { ...t, tags: [name], color: null } : t
    })
  }
  if (version < 31) {
    // 「予定と記録」画面はカレンダー（週・予定｜記録の 2 列）に統合した
    if (state.selectedView === 'plan-vs-actual') {
      state.selectedView = 'calendar'
      state.calendarMode = 'week'
    }
  }
  if (version < 32) {
    // 睡眠は専用の記録にした: 「睡眠」で付けていた記録に印を付ける（updatedAt は変えない。v30 と同じ理由）
    const tasks = (state.tasks as LegacyTask[] | undefined) ?? []
    state.tasks = tasks.map((t) => (looksLikeSleep(withKindFromFlags(t)) ? { ...t, isSleep: true } : t))
  }
  if (version < 33) {
    // 持ち主の記録はこの版から。それまでのデータは、この端末で同期していた本人のものとみなす
    state.dataOwner = LEGACY_DATA_OWNER
  }
  if (version < 34) {
    // 夕方の締めの通知は廃止した（予定ごとの記録の確認に置き換え）
    const r = state.dailyReminders as Record<string, unknown> | undefined
    if (r) state.dailyReminders = { planTime: typeof r.planTime === 'string' ? r.planTime : null }
  }
  if (version < 35) {
    // Canvas の最初の版の id を学校名入りに（重複は利用者の書いたものを写してまとめる。サーバーの行も同じ規則で書き換え済み）。
    // ここだけは今の時刻にする: まとめた行が、サーバーに残る古い重複より新しくないと同期で負けるため
    const migrated = migrateLegacyCanvasIds(
      {
        lists: (state.lists as TaskList[]) ?? [],
        sections: (state.sections as ListSection[]) ?? [],
        tasks: (state.tasks as Task[]) ?? [],
      },
      new Date().toISOString(),
    )
    state.sections = migrated.sections
    state.tasks = migrated.tasks
  }
  if (version < 36) {
    // 他のタイムゾーンに名前を付けられるようにした: 文字列の配列から { tz, label } の並びに
    state.extraTimeZones = normalizeExtraTimeZones(state.extraTimeZones)
  }
  if (version < 37) {
    // 習慣のアーカイブはこの版から。それまでの習慣は使用中（updatedAt は変えない）
    const habits = (state.habits as Record<string, unknown>[] | undefined) ?? []
    state.habits = habits.map((h) => ({ ...h, archivedAt: typeof h.archivedAt === 'string' ? h.archivedAt : null }))
  }
  if (version < 38) {
    // タスクの種類は kind 1 つで持つ（それまでは「記録か」「睡眠か」の 2 つの印）。updatedAt は変えない（v30 と同じ理由）
    const tasks = (state.tasks as LegacyTask[] | undefined) ?? []
    state.tasks = tasks.map(withKindFromFlags)
  }
  if (version < 39) {
    // はじめの 3 ステップの案内はこの版から。すでにタスク・記録・習慣のある人には出さない
    state.onboardingDone = hasExistingData(state as { tasks?: unknown[]; habits?: unknown[] })
  }
  if (version < 40) {
    // 「予定のあとに記録を確認」はそれまで最初から ON だったが、通知の許可を聞かないので届いていなかった。
    // 許可のない端末では OFF に揃える（ON にし直すと許可を聞く）
    const granted = typeof Notification !== 'undefined' && Notification.permission === 'granted'
    if (!granted) state.recordPrompts = false
  }
  if (version < 41) {
    // いつかを「夢」と「やりたい」の 2 段に分けた（#221）。一歩（子）を持つ行は夢、ほかはやりたい。
    // updatedAt は変えない（同期は中身の違いで送る。サーバーの行も 034 で同じ規則で直す）
    const lists = (state.lists as TaskList[] | undefined) ?? []
    const somedayIds = new Set(lists.filter((l) => l.kind === 'someday').map((l) => l.id))
    state.tasks = withDreamsFromSteps((state.tasks as Task[] | undefined) ?? [], somedayIds)
  }
  if (version < 42) {
    // ラベルに id（#365）: 記録は名前、To-Do・予定は色から、指しているラベルの id を付ける（id は名前から決まる。
    // どの端末もサーバーの埋め戻し `033` も同じ値なので、付けただけでは送らない）。updatedAt は変えない（v30 と同じ理由）
    const presets = Array.isArray(state.timeLogTagPresets) ? (state.timeLogTagPresets as string[]) : []
    const colors = (state.logCategoryColors as Record<string, string> | undefined) ?? {}
    state.logLabelIds = normalizeLabelIds(state.logLabelIds)
    const tasks = Array.isArray(state.tasks) ? (state.tasks as Task[]) : []
    state.tasks = fillLabelIds(
      tasks,
      labelIndex({ timeLogTagPresets: presets, logCategoryColors: colors, logLabelIds: state.logLabelIds as Record<string, string> }),
    )
  }
  if (version < 43) {
    // 最初から作るいつかのリストの名前を「やりたいこと」/ Bucket list にした（#517・#526）。前の初期の名前のままのものだけ直す。
    // updatedAt は変えない（サーバーの行も 044 で同じ規則で直す）
    const lists = (state.lists as TaskList[] | undefined) ?? []
    state.lists = lists.map((l) => {
      const name = l.kind === 'someday' ? renamedLegacySomeday(l.name) : null
      return name ? { ...l, name } : l
    })
  }
  if (version < 44) {
    // いつかの「行きやすい月」（#733）はこの版から。前の版の端末は持たないので、手で直したデータの形だけそろえる
    // （1〜12・重複なし・空と 12 か月ぜんぶは持たない）。updatedAt は変えない
    const tasks = Array.isArray(state.tasks) ? (state.tasks as Task[]) : []
    state.tasks = tasks.map((t) => ('somedayMonths' in t ? withSomedayMonths(t, t.somedayMonths) : t))
  }
  return state as unknown as TaskState
}
