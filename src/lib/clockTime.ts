/** `HH:MM` の時刻文字列の計算（TimeInput と各画面で共有） */

export function pad2(n: number): string {
  return String(n).padStart(2, '0')
}

/** `HH:MM` → 0 時からの分（欠けた分は 0）。保存済みの時刻用。入力欄の検証は `toMinutes` */
export function timeToMinutes(time: string): number {
  const [h, m] = time.split(':').map(Number)
  return (h ?? 0) * 60 + (m ?? 0)
}

/** 分 → `HH:MM`。折り返さないので終わりの 24:00 も書ける（折り返すのは `addClockMinutes`） */
export function minutesToTime(min: number): string {
  return `${pad2(Math.floor(min / 60))}:${pad2(min % 60)}`
}

/** Date の壁時計の 0 時からの分（秒は切り捨て）。今の分は画面では `useNowMinutes()` */
export function minutesOfDay(d: Date): number {
  return d.getHours() * 60 + d.getMinutes()
}

/** Date の壁時計の `HH:MM` */
export function clockOf(d: Date): string {
  return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`
}

/** 入力された `HH:MM` → 分。形が違えば null */
export function toMinutes(hhmm: string): number | null {
  const m = /^(\d{1,2}):(\d{1,2})$/.exec(hhmm.trim())
  if (!m) return null
  return Number(m[1]) * 60 + Number(m[2])
}

/**
 * 開始を動かしたときの終わり（Google と同じく長さを保つ）。日の終わりを越える分は 23:59 で止める
 * （翌朝の時刻にするとタイムラインから消える）。長さが分からなければ 60 分
 */
export function endKeepingLength(startTime: string, endTime: string, nextStart: string): string {
  const s = toMinutes(startTime)
  const e = toMinutes(endTime)
  const n = toMinutes(nextStart) ?? 0
  const dur = s !== null && e !== null ? (e - s + 1440) % 1440 || 60 : 60
  return minutesToTime(Math.min(n + dur, 1439))
}

/**
 * 時間帯の欄で開始を打ち直したときの終わり。開始・終わり・新しい開始がそろっていれば長さを保ってずらし
 * （`endKeepingLength`）、どれかが欠けている・開始が同じならそのまま。
 * `fillMinutes` を渡すと、終わりが空のときは新しい開始からその長さで埋める（`endWithinDay`）。
 * `overnight`（日をまたげる習慣の時間帯）なら 23:59 で止めず 24 時間で回し、長さ 0 は `fillMinutes`（無ければ 60 分）
 */
export function endAfterStartEdit(
  startTime: string | null | undefined,
  endTime: string | null | undefined,
  nextStart: string,
  fillMinutes?: number,
  overnight = false,
): string {
  const end = endTime ?? ''
  if (!end && fillMinutes != null && toMinutes(nextStart) !== null)
    return overnight ? addClockMinutes(nextStart, fillMinutes) : endWithinDay(nextStart, fillMinutes)
  if (!startTime || !end || nextStart === startTime) return end
  const s = toMinutes(startTime)
  const e = toMinutes(end)
  if (s === null || e === null || toMinutes(nextStart) === null) return end
  if (overnight) return addClockMinutes(nextStart, (e - s + 1440) % 1440 || (fillMinutes ?? 60))
  return endKeepingLength(startTime, end, nextStart)
}

/**
 * 開始から長さぶん後の終わり（予定は日をまたげないので、越える分は 23:59 で止める）。
 * 開始が 23:59 なら翌 0:00（予定は 0:00 終わりだけ翌日まで続く）。不正なら空文字
 */
export function endWithinDay(startTime: string, lengthMinutes: number): string {
  const s = toMinutes(startTime)
  if (s === null) return ''
  if (s >= 1439) return '00:00'
  return minutesToTime(Math.min(s + Math.max(lengthMinutes, 1), 1439))
}

/** `HH:MM` に分を足した `HH:MM`（24h で折り返し）。不正なら空文字。 */
export function addClockMinutes(hhmm: string, deltaMinutes: number): string {
  const base = toMinutes(hhmm)
  if (base === null) return ''
  const total = (((base + deltaMinutes) % 1440) + 1440) % 1440
  return minutesToTime(total)
}

/**
 * 時刻の欄に打った文字 → `HH:MM`。空なら ''、読めなければ null。
 * 読む形: 9:07・930・2130・21・21.30・9p・9pm・9:30 PM・9a・12am（0 時）・12pm（12 時）・21時・21時30分・9時半・午後9時・午前9時半。
 * 全角の数字・記号も読む。12 時間制（am/pm・午前/午後）は 1〜12 時だけ
 */
export function parseClockInput(raw: string): string | null {
  const s = raw.normalize('NFKC').trim().toLowerCase().replace(/\s+/g, '')
  if (!s) return ''
  const make = (h: number, m: number): string | null =>
    Number.isInteger(h) && Number.isInteger(m) && h >= 0 && h <= 23 && m >= 0 && m <= 59 ? `${pad2(h)}:${pad2(m)}` : null
  const twelve = (h: number, m: number, pm: boolean): string | null => {
    if (h < 1 || h > 12) return h === 0 && !pm ? make(0, m) : null
    return make((h % 12) + (pm ? 12 : 0), m)
  }

  // 日本語: 午前/午後 + 9時 / 9時30分 / 9時半
  const ja = /^(午前|午後)?(\d{1,2})時(?:(半)|(\d{1,2})分?)?$/.exec(s)
  if (ja) {
    const h = Number(ja[2])
    const m = ja[3] ? 30 : ja[4] ? Number(ja[4]) : 0
    return ja[1] ? twelve(h, m, ja[1] === '午後') : make(h, m)
  }
  // 午前9:30 のように時刻の前に午前/午後
  const jaPrefix = /^(午前|午後)(\d{1,2})(?:[:.](\d{1,2}))?$/.exec(s)
  if (jaPrefix) return twelve(Number(jaPrefix[2]), jaPrefix[3] ? Number(jaPrefix[3]) : 0, jaPrefix[1] === '午後')

  // 英語: 9p / 9pm / 9:30pm / 930pm / 9a.m.
  const en = /^(\d{1,4})(?:[:.](\d{1,2}))?(a|p)\.?(?:m\.?)?$/.exec(s)
  if (en) {
    const pm = en[3] === 'p'
    if (en[2] !== undefined) return twelve(Number(en[1]), Number(en[2]), pm)
    const d = en[1]!
    if (d.length <= 2) return twelve(Number(d), 0, pm)
    return twelve(Number(d.slice(0, d.length - 2)), Number(d.slice(-2)), pm)
  }

  // 24 時間制: 9:07 / 21.30
  const colon = /^(\d{1,2})[:.](\d{1,2})$/.exec(s)
  if (colon) return make(Number(colon[1]), Number(colon[2]))
  // 数字だけ: 21 / 930 / 2130
  if (/^\d{1,4}$/.test(s)) {
    if (s.length <= 2) return make(Number(s), 0)
    return make(Number(s.slice(0, s.length - 2)), Number(s.slice(-2)))
  }
  return null
}

/**
 * 打っている途中の文字か（「9:」「午後」「9p」の手前など）。読めないことを、打ち終わる前から知らせないため
 */
export function isPartialClockInput(raw: string): boolean {
  const s = raw.normalize('NFKC').trim().toLowerCase().replace(/\s+/g, '')
  return /^(午前|午後|午)?(\d{1,2}([:.]\d?|時(\d{0,2}|半)?)?)?$/.test(s)
}
