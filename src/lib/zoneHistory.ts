import { isLogTask, type Task } from '../types/task'
import { appTimeZone, appTodayKey, convertWall, readTimeZone } from './timeZone'
import { convertTaskTimes } from './taskTimeZone'

/**
 * 前の日をどのタイムゾーンで過ごしたか（#791）。習慣の時刻（壁時計）は、その日を過ごしたタイムゾーンの時刻として見る。
 * 記録はアプリのタイムゾーンを変えると同じ瞬間のまま時刻がずれる（東京 7:30 → ニューヨーク前日 17:30）ので、
 * 習慣の判定ではその日を過ごしたタイムゾーンの時刻に戻して比べ、タイムラインの前の日の習慣の枠は同じ瞬間の今のタイムゾーンの位置に出す。
 *
 * `from` の日から次の変わり目の前の日までが `zone`。最初の変わり目より前の日は最初の `zone`。今日から先はいつもアプリのタイムゾーン。
 * 空（タイムゾーンを変えたことが無い）ならどの日もアプリのタイムゾーン。端末間で同期する（追加機能と同じ設定の行 `user_addons` の `zoneHistory`）
 */
export type ZoneChange = { from: string; zone: string }

/** 覚える変わり目の数 */
const MAX_CHANGES = 60
/** 最初の変わり目より前の日を表す `from` */
export const ZONE_HISTORY_START = '0001-01-01'

const isDateKey = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v)

export function normalizeZoneHistory(raw: unknown): ZoneChange[] {
  if (!Array.isArray(raw)) return []
  const out: ZoneChange[] = []
  for (const c of raw) {
    if (!c || typeof c !== 'object') continue
    const { from, zone } = c as Record<string, unknown>
    const tz = readTimeZone(zone)
    if (!isDateKey(from) || !tz) continue
    out.push({ from, zone: tz })
  }
  out.sort((a, b) => a.from.localeCompare(b.from))
  return compact(out).slice(-MAX_CHANGES)
}

/** 同じ日の変わり目は後のもの、続けて同じタイムゾーンは 1 つに */
function compact(list: ZoneChange[]): ZoneChange[] {
  const out: ZoneChange[] = []
  for (const c of list) {
    if (out.length && out[out.length - 1]!.from === c.from) out.pop()
    if (out.length && out[out.length - 1]!.zone === c.zone) continue
    out.push(c)
  }
  return out
}

let history: ZoneChange[] = []
let version = 0

/** ストアが読み込み時・変更時に呼ぶ（React の外の判定から読めるように） */
export function setZoneHistory(list: readonly ZoneChange[] | undefined) {
  const next = list ? [...list] : []
  if (next.length === history.length && next.every((c, i) => c.from === history[i]!.from && c.zone === history[i]!.zone)) return
  history = next
  version++
}

export function zoneHistory(): readonly ZoneChange[] {
  return history
}

/** 履歴が変わるたびに増える（記録の書き直しの覚えを捨てる） */
export function zoneHistoryVersion(): number {
  return version
}

/** 履歴の最後のタイムゾーン（空なら null） */
export function lastHistoryZone(list: readonly ZoneChange[] = history): string | null {
  return list.length ? list[list.length - 1]!.zone : null
}

/** その日を過ごしたタイムゾーン */
export function livedZoneOn(
  dateKey: string,
  list: readonly ZoneChange[] = history,
  current: string = appTimeZone(),
  todayKey: string = appTodayKey(),
): string {
  if (list.length === 0 || dateKey >= todayKey) return current
  let zone = list[0]!.zone
  for (const c of list) {
    if (c.from > dateKey) break
    zone = c.zone
  }
  return zone
}

/** その日を今と違うタイムゾーンで過ごしたか */
export function isForeignDay(dateKey: string, list: readonly ZoneChange[] = history, current: string = appTimeZone()): boolean {
  return list.length > 0 && livedZoneOn(dateKey, list, current) !== current
}

/** タイムゾーンが `zone` に変わった（今日から）。履歴の最後と同じなら同じ配列 */
export function withZoneChange(list: readonly ZoneChange[], prev: string, zone: string, todayKey: string): ZoneChange[] {
  const last = lastHistoryZone(list)
  if (last === zone || (last === null && prev === zone)) return list as ZoneChange[]
  const base = list.length ? [...list] : [{ from: ZONE_HISTORY_START, zone: prev }]
  return compact([...base, { from: todayKey, zone }]).slice(-MAX_CHANGES)
}

/**
 * 履歴が無いときに、記録の書き方の印（`timeZoneAnchor`。書き直す前の値）から前の日のタイムゾーンを推す。
 * 日ごとにいちばん多い印をその日のタイムゾーンにし、記録の無い日は前の日のまま。今のタイムゾーンと違う印が無ければ null
 */
export function inferZoneHistory(tasks: readonly Task[], current: string, todayKey: string): ZoneChange[] | null {
  const byDay = new Map<string, Map<string, number>>()
  let foreign = false
  for (const t of tasks) {
    if (!isLogTask(t) || !t.dueDate || !t.startTime || !t.timeZoneAnchor || t.dueDate >= todayKey) continue
    const zone = readTimeZone(t.timeZoneAnchor)
    if (!zone) continue
    if (zone !== current) foreign = true
    const counts = byDay.get(t.dueDate) ?? new Map<string, number>()
    counts.set(zone, (counts.get(zone) ?? 0) + 1)
    byDay.set(t.dueDate, counts)
  }
  if (!foreign) return null
  const days = [...byDay.keys()].sort()
  const list: ZoneChange[] = []
  for (const day of days) {
    const counts = byDay.get(day)!
    const zone = [...counts].sort((a, b) => b[1] - a[1])[0]![0]
    list.push({ from: list.length ? day : ZONE_HISTORY_START, zone })
  }
  list.push({ from: todayKey, zone: current })
  return compact(list).slice(-MAX_CHANGES)
}

/** その日を過ごしたタイムゾーンの壁時計に（今のタイムゾーンの壁時計から） */
export function toLivedWall(date: string, time: string, list: readonly ZoneChange[] = history, current: string = appTimeZone()) {
  const zone = livedZoneOn(date, list, current)
  return { ...convertWall(date, time, current, zone), zone }
}

/** その日を過ごしたタイムゾーンの壁時計（その日の時刻）を、今のタイムゾーンの壁時計に */
export function fromLivedWall(date: string, time: string, list: readonly ZoneChange[] = history, current: string = appTimeZone()) {
  return convertWall(date, time, livedZoneOn(date, list, current), current)
}

/**
 * タイムゾーンを書き直す前の記録（`timeZoneAnchor` がまだ前の値）を見て、履歴を進める。
 * 履歴があれば最後のタイムゾーンと今が違うときに今日から今のタイムゾーンを足す。無ければ記録の印から推す（`inferZoneHistory`）。
 * 変わらなければ同じ配列
 */
export function zoneHistoryAfter(
  list: readonly ZoneChange[],
  tasksBefore: readonly Task[],
  current: string = appTimeZone(),
  todayKey: string = appTodayKey(),
): readonly ZoneChange[] {
  if (list.length) return withZoneChange(list, lastHistoryZone(list)!, current, todayKey)
  return inferZoneHistory(tasksBefore, current, todayKey) ?? list
}

/** 書き直した記録の覚え（同じ記録・同じ履歴・同じタイムゾーンなら書き直さない） */
const livedCache = new WeakMap<Task, { key: string; task: Task }>()

/**
 * 今と違うタイムゾーンで過ごした日の記録を、その日を過ごしたタイムゾーンの時刻にした写し（それ以外は同じオブジェクト）。
 * 習慣の判定・睡眠の寝た・起きた時刻はその日の壁時計で見る（東京で 7:30 にやった記録は、ニューヨークに移っても 7:30）。
 * 写しは判定・集計にだけ使い、保存・編集には元の記録を使う（id は同じ）
 */
export function asLivedTask(t: Task): Task {
  if (history.length === 0 || !t.dueDate) return t
  const current = appTimeZone()
  const zone = livedZoneOn(t.dueDate, history, current)
  if (zone === current) return t
  const key = `${version}|${current}|${appTodayKey()}`
  const hit = livedCache.get(t)
  if (hit?.key === key) return hit.task
  const task = { ...t, ...convertTaskTimes(t, current, zone) }
  livedCache.set(t, { key, task })
  return task
}
