// 通知の文面と中身（Web Push で送る JSON）。index.ts（Deno）から使い、vitest でも確かめる
import { dayWallMs, type FiredReminder, type MorningDigest } from './schedule.ts'
import { hasDayNumbers, type WrapUpDigest } from './wrapUp.ts'
import type { DueSoon } from './dues.ts'
import type { AbsenceAlert } from '../_shared/classAttendance.ts'

export const MESSAGES = {
  ja: {
    morningTitle: '今日のまとめ',
    planned: (n: number) => `予定 ${n} 件`,
    due: (items: string) => `締切: ${items}`,
    overdue: (n: number) => `締切切れ ${n} 件`,
    emptyDay: '今日の予定はまだありません。やることを決めましょう。',
    sep: ' ・ ',
    listSep: '、',
    dueItem: (title: string, time: string | null) => (time ? `${title}（${time}）` : title),
    startBody: (min: number, range: string) => (min > 0 ? `${min} 分後 · ${range}` : `今から · ${range}`),
    dueTitle: (title: string) => `締切: ${title}`,
    dueBody: (day: string, time: string | null) => (time ? `${day} ${time} まで` : `${day}まで`),
    dueGroupTitle: '締切',
    today: '今日',
    tomorrow: '明日',
    recordTitle: (title: string) => `「${title}」は終わりましたか？`,
    asPlanned: '予定どおり',
    record: '記録する',
    timerTitle: 'タイマーが動いたままです',
    timerBody: (title: string) => `「${title}」を 3 時間以上記録しています`,
    stopTimer: '止める',
    startTimer: '記録を始める',
    timerEndTitle: (title: string) => `「${title}」の時間です`,
    timerEndBody: '記録は止めずに続けています',
    wrapUpTitle: '夜のまとめ',
    wrapUpToday: (parts: string) => `今日: ${parts}`,
    dayResult: (followed: number, planned: number) => `予定 ${planned} 件中 ${followed} 件`,
    dayResultUnplanned: (followed: number, planned: number, time: string) => `予定 ${planned} 件中 ${followed} 件・予定外 ${time}`,
    wrapUpLogged: (time: string) => `記録 ${time}`,
    yesterday: (parts: string) => `昨日: ${parts}`,
    duration: (h: number, m: number) => (h === 0 ? `${m}分` : m === 0 ? `${h}時間` : `${h}時間${m}分`),
    duesTitle: '引き落とし・期限',
    duesItem: (title: string, daysLeft: number) =>
      `${title}（${daysLeft === 0 ? '今日' : daysLeft === 1 ? '明日' : `あと ${daysLeft} 日`}）`,
    absenceTitle: '欠席の上限が近い授業',
    absenceItem: (title: string, remaining: number) =>
      `${title}（${remaining > 0 ? `あと ${remaining} 回休める` : remaining === 0 ? '休める回数の上限' : `上限を ${-remaining} 回超えた`}）`,
  },
  en: {
    morningTitle: 'Today at a glance',
    planned: (n: number) => `${n} planned`,
    due: (items: string) => `Due: ${items}`,
    overdue: (n: number) => `${n} overdue`,
    emptyDay: 'Nothing planned yet. Decide what to do today.',
    sep: ' · ',
    listSep: ', ',
    dueItem: (title: string, time: string | null) => (time ? `${title} (${time})` : title),
    startBody: (min: number, range: string) => (min > 0 ? `In ${min} min · ${range}` : `Now · ${range}`),
    dueTitle: (title: string) => `Due: ${title}`,
    dueBody: (day: string, time: string | null) => (time ? `${day} ${time}` : day),
    dueGroupTitle: 'Deadlines',
    today: 'Today',
    tomorrow: 'Tomorrow',
    recordTitle: (title: string) => `Did "${title}" happen?`,
    asPlanned: 'As planned',
    record: 'Record',
    timerTitle: 'Your timer is still running',
    timerBody: (title: string) => `"${title}" has been running for over 3 hours`,
    stopTimer: 'Stop',
    startTimer: 'Start recording',
    timerEndTitle: (title: string) => `Time's up: "${title}"`,
    timerEndBody: 'The timer keeps running until you stop it.',
    wrapUpTitle: 'Evening summary',
    wrapUpToday: (parts: string) => `Today: ${parts}`,
    dayResult: (followed: number, planned: number) => `${followed} of ${planned} plans`,
    dayResultUnplanned: (followed: number, planned: number, time: string) => `${followed} of ${planned} plans · ${time} unplanned`,
    wrapUpLogged: (time: string) => `${time} logged`,
    yesterday: (parts: string) => `Yesterday: ${parts}`,
    duration: (h: number, m: number) => (h === 0 ? `${m}m` : m === 0 ? `${h}h` : `${h}h ${m}m`),
    duesTitle: 'Payments & expiry dates',
    duesItem: (title: string, daysLeft: number) =>
      `${title} (${daysLeft === 0 ? 'today' : daysLeft === 1 ? 'tomorrow' : `in ${daysLeft} days`})`,
    absenceTitle: 'Classes near the absence limit',
    absenceItem: (title: string, remaining: number) =>
      `${title} (${remaining > 0 ? `${remaining} more absence${remaining === 1 ? '' : 's'} allowed` : remaining === 0 ? 'at the limit' : `${-remaining} over the limit`})`,
  },
} as const
export type Msg = (typeof MESSAGES)['ja'] | (typeof MESSAGES)['en']

export function range(start: string | null, end: string | null): string {
  return end ? `${start} – ${end}` : (start ?? '')
}

export function dayLabel(msg: Msg, date: string, today: string): string {
  const diff = Math.round(((dayWallMs(date) ?? 0) - (dayWallMs(today) ?? 0)) / 86_400_000)
  if (diff === 0) return msg.today
  if (diff === 1) return msg.tomorrow
  const [, m, d] = date.split('-').map(Number)
  return `${m}/${d}`
}

/** 朝のまとめを押したときに開く URL。今日の計画 */
export const MORNING_URL = '/?view=planner'

/** 分 → 「4時間10分」 */
const durationOf = (msg: Msg, minutes: number) => msg.duration(Math.floor(minutes / 60), minutes % 60)

/**
 * その日の結果「予定 4 件中 3 件・予定外 1時間」（今日の計画の見出しと同じ言葉・同じ数え方）。数えた予定が無い日は null
 */
export function dayResultText(msg: Msg, d: WrapUpDigest): string | null {
  if (d.planned === 0) return null
  return d.unplannedMinutes > 0
    ? msg.dayResultUnplanned(d.followed, d.planned, durationOf(msg, d.unplannedMinutes))
    : msg.dayResult(d.followed, d.planned)
}

/**
 * 朝のまとめの「昨日」の行（#278）: 「昨日: 予定 4 件中 3 件・予定外 1時間 ・ 記録 4時間10分」。夜のまとめと同じ言葉で、数字だけ。
 * 数えた予定が無い日は予定の部分を、記録が無い日は記録の部分を出さない。どちらも無ければ null（行ごと出さない）
 */
export function yesterdayLine(msg: Msg, d: WrapUpDigest | null): string | null {
  if (!d || !hasDayNumbers(d)) return null
  const parts = [dayResultText(msg, d), d.loggedMinutes > 0 ? msg.wrapUpLogged(durationOf(msg, d.loggedMinutes)) : null].filter(Boolean)
  return msg.yesterday(parts.join(msg.sep))
}

/**
 * 朝のまとめ。1 行目は今日（予定・締切・締切切れ。何も無ければ「まだありません」）、2 行目に昨日の数字（#278）。
 * 今日の締切を押し出さないよう、昨日は後ろの 1 行だけ（通知を畳んだときは 1 行目だけが見える）
 */
export function morningPayload(msg: Msg, d: MorningDigest, yesterday: WrapUpDigest | null): Payload {
  const parts = [
    d.planned > 0 ? msg.planned(d.planned) : null,
    d.due.length > 0 ? msg.due(d.due.map((x) => msg.dueItem(x.title, x.time)).join(msg.listSep)) : null,
    d.overdue > 0 ? msg.overdue(d.overdue) : null,
  ].filter(Boolean)
  const today = parts.length > 0 ? parts.join(msg.sep) : msg.emptyDay
  const past = yesterdayLine(msg, yesterday)
  return {
    title: msg.morningTitle,
    body: past ? `${today}\n${past}` : today,
    tag: 'chronograma-morning',
    url: MORNING_URL,
  }
}

export type Payload = {
  title: string
  body: string
  tag: string
  url: string
  taskId?: string
  /** 止め忘れの通知: どのタイマーか（開始時刻。「止める」で別のタイマーを止めないように） */
  timerStartedAt?: string
  actions?: { action: string; title: string }[]
}

/**
 * 開始前・締切の通知を押したときに開く URL。その To-Do・予定の詳細と、その日（予定の日・締切日）を開く。
 * 中身に `taskId` は入れない（前の版の Service Worker は `taskId` を記録の確認として扱う。`?task=` なら今日の計画が開くだけ）
 */
export function taskUrl(taskId: string, date: string): string {
  return `/?view=planner&task=${encodeURIComponent(taskId)}&date=${encodeURIComponent(date)}`
}

export function reminderPayload(msg: Msg, r: FiredReminder, today: string): Payload {
  if (r.kind === 'start') {
    return {
      title: r.title,
      body: msg.startBody(r.minutesBefore, range(r.startTime, r.endTime)),
      tag: `chronograma-start-${r.taskId}`,
      url: taskUrl(r.taskId, r.date),
      // 「記録を始める」: その予定のタイマーを ▶ と同じく始める（#419。Service Worker が URL の `task` から読む）
      actions: [{ action: 'start-timer', title: msg.startTimer }],
    }
  }
  if (r.kind === 'due') {
    return {
      title: msg.dueTitle(r.title),
      body: msg.dueBody(dayLabel(msg, r.date, today), r.startTime),
      tag: `chronograma-due-${r.taskId}`,
      url: taskUrl(r.taskId, r.date),
    }
  }
  return {
    title: msg.recordTitle(r.title),
    body: range(r.startTime, r.endTime),
    tag: `chronograma-record-${r.taskId}`,
    url: `/?record=${encodeURIComponent(r.taskId)}`,
    taskId: r.taskId,
    actions: [
      { action: 'as-planned', title: msg.asPlanned },
      { action: 'record', title: msg.record },
    ],
  }
}

/**
 * タイマーの止め忘れ。「止める」で、アプリを開いてそのタイマーを止め、記録の終わりを直せる詳細を開く。
 * 本文を押したときは動いているタイマーが見える今日の計画
 */
export function timerPayload(msg: Msg, title: string, startedAt: string): Payload {
  return {
    title: msg.timerTitle,
    body: msg.timerBody(title),
    tag: 'chronograma-timer',
    url: '/?view=planner',
    timerStartedAt: startedAt,
    actions: [{ action: 'stop-timer', title: msg.stopTimer }],
  }
}

/**
 * 「あと何分」の時間になった（#290）。記録は止めない。「止める」は止め忘れと同じ動き（そのタイマーを止め、記録の詳細を開く）。
 * 本文を押したときは動いているタイマーが見える今日の計画
 */
export function timerEndPayload(msg: Msg, title: string, startedAt: string): Payload {
  return {
    title: msg.timerEndTitle(title),
    body: msg.timerEndBody,
    tag: 'chronograma-timer-end',
    url: '/?view=planner',
    timerStartedAt: startedAt,
    actions: [{ action: 'stop-timer', title: msg.stopTimer }],
  }
}

/** 夜のまとめの通知を押したときに開く URL。今日の計画（スマホはタイムラインの面）。気分の記号を出す */
export const WRAP_UP_URL = '/?view=planner&wrap-up=1'

/**
 * 夜のまとめ（#299）。その日のずれを数字だけで見せる（責める言葉・残りの件数は入れない）: 「今日: 予定 4 件中 3 件・予定外 1時間 ・ 記録 5時間」。
 * 数えた予定が無い日は予定の部分を出さない。記録が 0 の日は送らない（呼び出し側で `wrapUpDue`）
 */
export function wrapUpPayload(msg: Msg, d: WrapUpDigest): Payload {
  const parts = [dayResultText(msg, d), msg.wrapUpLogged(durationOf(msg, d.loggedMinutes))].filter(Boolean)
  return {
    title: msg.wrapUpTitle,
    body: msg.wrapUpToday(parts.join(msg.sep)),
    tag: 'chronograma-wrap-up',
    url: WRAP_UP_URL,
  }
}

/**
 * 引き落とし・期限の日（#454）の通知。知らせ始める日と当日のものを 1 日 1 通にまとめる（「家賃の引き落とし（あと 3 日）、奨学金（今日）」）。
 * 押すと今日の計画（見出しの下に同じものが出る）
 */
/** 欠席の上限が近い授業（#761）。今日その授業がある朝に 1 通 */
export function absencePayload(msg: Msg, items: readonly AbsenceAlert[]): Payload {
  return {
    title: msg.absenceTitle,
    body: items.map((a) => msg.absenceItem(a.title, a.remaining)).join(msg.listSep),
    tag: 'chronograma-absence',
    url: MORNING_URL,
  }
}

export function duesPayload(msg: Msg, items: readonly DueSoon[]): Payload {
  return {
    title: msg.duesTitle,
    body: items.map((s) => msg.duesItem(s.item.title, s.daysLeft)).join(msg.listSep),
    tag: 'chronograma-dues',
    url: MORNING_URL,
  }
}
