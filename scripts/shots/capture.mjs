/**
 * 画面を撮る（原則 9「自分で画面を見て確かめる」を 1 コマンドにする）。
 *
 *   npm run shots              # 全画面 × デスクトップ/スマホ × ライト/ダーク
 *   npm run shots -- --only=planner,stats
 *   npm run shots -- --dark-only
 *   npm run shots -- --out=/tmp/shots
 *   npm run shots -- --at=19:30         # 時刻を変える（既定 13:00。--at=now で実時刻）
 *   npm run shots -- --mobile-size=390x420 --desktop-size=1280x560   # 低い画面（スマホのキーボード相当）
 *   npm run shots -- --mobile-only --mobile-size=320x568
 *   npm run shots -- --audit=/tmp/audit.jsonl   # 面・タップの範囲の確かめの結果を 1 場面 1 行で書き出す
 *
 * 保存先の既定は `.shots/`（git 管理外）。
 * 毎回この作業ツリーをビルドし、空いているポートで自分のサーバーを起こして最後に止める。
 * （既に開いている 5173 を使い回すと、別の worktree や別の作業の画面を撮ってしまう）
 */
import { chromium } from 'playwright'
import { spawn } from 'node:child_process'
import { appendFile, mkdir, rm } from 'node:fs/promises'
import { createServer } from 'node:net'
import path from 'node:path'
import { addInsightHistory, buildSeedState, PERSIST_KEY } from './seed.mjs'

/** ここから順に空いているポートを探す（5173 は普段の dev サーバー用に空けておく） */
const FIRST_PORT = 5180

/** 設定のトップから「データ」のページを開く（#541） */
const OPEN_DATA_PAGE = 'button:has-text("バックアップ・取り込み・書き出し") >> visible=true'

/**
 * 撮影するブラウザのタイムゾーン。種データの日付もこれで組み立てる
 * （ホストの時刻で作ると、日付が 1 日ずれて予定・記録がタイムラインから消える）
 */
const TIMEZONE = 'Asia/Tokyo'

/** `iosSafari` の画面で名乗る iPhone の Safari */
const IOS_SAFARI_UA =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1'

/** ローカル時刻として読む Date の日付（`yyyy-MM-dd`） */
const dayKeyOf = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`

/** `at` を決めていない画面を撮る時刻（TIMEZONE の今日） */
const DEFAULT_AT = '13:00'

/** スマホで題名の左の ≡（リストのドロワーを開く） */
const OPEN_LISTS = 'button[aria-label="リストを開く"] >> visible=true'
/** ナビの色ラベル「就活」（種データの #F6BF26） */
const LABEL_JOBHUNT = 'button:has-text("就活") >> visible=true'
/** 見出しの並び順のボタン（種データはどこも手動） */
const SORT_BUTTON = 'button[aria-haspopup="menu"]:has-text("手動") >> visible=true'
/** To-Do 一覧の絞り込み（じょうご）のボタン */
const TODO_FILTER = 'button[aria-label="絞り込む"] >> visible=true'
/** 今日やる候補の並び順のボタンと、絞り込み（じょうご）のボタン */
const CANDIDATE_BUTTON = 'button[aria-label="候補の並び順"] >> visible=true'
const CANDIDATE_FILTER = 'button[aria-label="候補を絞り込む"] >> visible=true'
/** 月表示の見出しの「よく入れる予定」と、撮るときに登録しておくもの（#311） */
const TEMPLATES_BUTTON = 'button:has-text("よく入れる予定") >> visible=true'
const SEED_TEMPLATES = [
  { id: 'tpl-early', title: 'バイト 早番', startTime: '09:00', endTime: '15:00', color: '#7986CB' },
  { id: 'tpl-late', title: 'バイト 遅番', startTime: '17:00', endTime: '22:00', color: '#7986CB' },
  { id: 'tpl-class', title: 'ゼミ', startTime: '13:00', endTime: '14:30', color: null },
]
/** 時間割は追加機能「学校」のページから開く（#702） */
const OPEN_SCHOOL = { click: '[data-addon="school"] button:has-text("学校")' }
/** 学校のページで授業を入れたあと、カレンダーへ移る */
const GO_CALENDAR = { click: 'nav button:has-text("カレンダー") >> visible=true' }
/** TIMEZONE の今日から n 日後の日付キー */
const tzDayKey = (n) => {
  const [y, m, d] = new Intl.DateTimeFormat('en-CA', { timeZone: TIMEZONE }).format(new Date()).split('-').map(Number)
  return dayKeyOf(new Date(y, m - 1, d + n))
}
/** 引き落とし・期限の日（#454）をオンにして、今日・明日・3 日後・先のものを入れた状態 */
const DUES_ON = {
  addons: {
    enabled: { dues: true },
    dues: [
      { id: 'due-scholar', title: '奨学金の引き落とし', date: tzDayKey(0), repeat: 'none', notifyDays: 0 },
      { id: 'due-trial', title: 'Amazon 無料体験の終わり', date: tzDayKey(1), repeat: 'none', notifyDays: 3 },
      { id: 'due-rent', title: '家賃の引き落とし', date: tzDayKey(3), repeat: 'monthly', notifyDays: 3 },
      { id: 'due-netflix', title: 'Netflix', date: tzDayKey(9), repeat: 'monthly', notifyDays: 0 },
      { id: 'due-passport', title: 'パスポートの期限', date: '2029-03-01', repeat: 'none', notifyDays: 30 },
    ],
  },
}
/** 今日の学期（前期・後期。`suggestTerm` と同じ） */
const SHOT_TERM = (() => {
  const today = new Date()
  const y = today.getFullYear()
  const m = today.getMonth() + 1
  return m >= 3 && m <= 8
    ? { termStart: `${y}-04-01`, termEnd: `${y}-07-31`, name: `${y} 前期` }
    : m >= 9
      ? { termStart: `${y}-10-01`, termEnd: `${y + 1}-01-31`, name: `${y} 後期` }
      : { termStart: `${y - 1}-10-01`, termEnd: `${y}-01-31`, name: `${y - 1} 後期` }
})()
const shotTerm = (extra = {}) => ({ id: 'shot-term', ...SHOT_TERM, absences: {}, absenceLimits: {}, courses: [], hidden: [], ...extra })
/**
 * 追加機能「学校」（#503・#622）をオンにして、今日の学期に授業を入れた状態。体育・ゼミは「授業を追加」で入れた授業（ゼミは今日の予定と同じ名前）、
 * 統計学は時間割の授業で Canvas の科目 stat につないだもの、econ は課題のある科目から自動で並んだもの
 */
const SCHOOL_ON = {
  addons: {
    enabled: { school: true },
    dues: [],
    school: {
      terms: [
        shotTerm({
          courses: ['体育', 'ゼミ'],
          absences: { 統計学: [tzDayKey(-14), tzDayKey(-7), tzDayKey(-3)], ゼミ: [tzDayKey(-7)] },
          absenceLimits: { 統計学: 4, ゼミ: 3 },
        }),
      ],
    },
  },
  courseLinks: [{ title: '統計学', course: 'stat' }],
}
/** 学校のページで撮る Canvas の課題（科目 stat・econ） */
const lmsTask = (id, title, course, days) => ({
  id: `canvas-shot-assignment-${id}`,
  title,
  tags: [course],
  dueDate: tzDayKey(days),
  dueTime: '23:59',
  listId: '__inbox__',
})
const SCHOOL_LMS = [
  lmsTask('1', '第 5 回 小テスト', 'stat', 1),
  lmsTask('2', '中間レポート', 'econ', 3),
  lmsTask('3', '第 6 回 課題', 'econ', 10),
]
/** 授業の勉強時間（#672）の記録: 課題から ▶・授業名で始まる題名 */
const studyLog = (id, title, days, startTime, endTime, sourceTaskId = null) => ({
  id: `shot-study-${id}`,
  title,
  kind: 'log',
  dueDate: tzDayKey(days),
  startTime,
  endTime,
  sourceTaskId,
  tags: [],
  listId: '__inbox__',
})
const SCHOOL_STUDY = [
  studyLog('1', '小テストの準備', -2, '20:00', '21:30', 'canvas-shot-assignment-1'),
  studyLog('2', '統計学 復習', -9, '19:00', '20:00'),
  studyLog('3', '統計学 復習', -16, '19:00', '19:45'),
  studyLog('4', '統計学 予習', -5, '21:00', '22:00'),
]
const SCHOOL_CLASSES = () => [...addClass('2:0', '統計学'), ...addClass('4:1', '英語コミュニケーション')]
/** 時間割は追加機能の学校（#453・#617）。撮るときはオンにし、今日の学期を入れておく */
const TIMETABLE_ON = { addons: { enabled: { school: true }, dues: [], school: { terms: [shotTerm()] } } }
/** 前の版の時間割（学期・欠席を時間割の設定に持っていた）のまま学校をオンにした状態。学校は時間割の設定から 1 つめの学期を作る */
const LEGACY_SCHOOL_ON = { addons: { enabled: { school: true }, dues: [] } }
const addClass = (cell, title) => [
  { click: `[data-timetable-cell="${cell}"]` },
  { fill: { selector: '[role=dialog] input[placeholder="例: 経済学入門"]', text: title } },
  { click: '[role=dialog] button:has-text("保存")' },
]
/** 足す To-Do で種データの To-Do から引き継がない値 */
/** 今日の昼寝（11:00–12:30。種データの今日の睡眠 s10 と同じ日に起きた睡眠） */
/** 長い名前の To-Do（行・カード・詳細が崩れないか。折り返せない長い英数字も入れる） */
const LONG_TASK = (state) => ({
  id: 'long-1',
  title:
    '第一志望の企業のエントリーシート（志望動機 400 字・ガクチカ 600 字・自己 PR）を提出前にもう一度読み直して誤字を探す https://example.com/recruit/2027/entry/form-a1b2c3d4e5f6g7h8i9j0',
  dueDate: state.tasks.find((x) => x.id === 's7').scheduledDate,
  scheduledDate: state.tasks.find((x) => x.id === 's7').scheduledDate,
  startTime: '21:30',
  endTime: '22:30',
  tags: ['就活', 'とても長いタグの名前をここに入れておく'],
  order: 1,
})

/** 今日の予定・To-Do が多い日 */
const MANY_TODAY = Array.from({ length: 30 }, (_, i) => (state) => ({
  id: `many-${i}`,
  title: `課題 ${i + 1}（第 ${i + 1} 回の小テストの準備）`,
  dueDate: state.tasks.find((x) => x.id === 's7').scheduledDate,
  scheduledDate: state.tasks.find((x) => x.id === 's7').scheduledDate,
  ...(i % 3 === 0
    ? { startTime: `${String(8 + (i % 12)).padStart(2, '0')}:00`, endTime: `${String(9 + (i % 12)).padStart(2, '0')}:00` }
    : {}),
  order: 100 + i,
}))

const TODAY_NAP = (state) => ({
  id: 'nap-today',
  title: '睡眠',
  kind: 'sleep',
  completed: true,
  tags: ['睡眠'],
  dueDate: state.tasks.find((x) => x.id === 's10').endDate,
  endDate: null,
  startTime: '11:00',
  endTime: '12:30',
  order: 200,
})

/** 元の To-Do（s5）から ▶ で始めた記録（#747 の記録の詳細の「元の To-Do」） */
const SOURCED_LOG = (state) => ({
  id: 'log-sourced',
  title: '研究室のゼミ資料を読む',
  kind: 'log',
  completed: true,
  tags: ['課題'],
  dueDate: state.tasks.find((x) => x.id === 's6').scheduledDate,
  endDate: null,
  startTime: '10:00',
  endTime: '11:00',
  sourceTaskId: 's5',
  order: 201,
})

const BLANK_TASK = {
  description: '',
  completed: false,
  completedAt: null,
  parentId: null,
  sectionId: null,
  scheduledDate: null,
  startTime: null,
  endTime: null,
  kind: 'task',
  series: null,
  recurrence: null,
  deletedAt: null,
  archivedAt: null,
  color: null,
  priority: 'none',
}
const SEED_CLASSES = [
  ...addClass('1:0', '経済学入門'),
  ...addClass('3:1', '英語コミュニケーション'),
  ...addClass('4:0', '情報科学概論'),
  ...addClass('5:2', '統計学'),
]
/** TIMEZONE の今日の曜日（0=日 … 6=土。ホストの時刻で出すと日付がずれる） */
const TODAY_WEEKDAY = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(
  new Intl.DateTimeFormat('en-US', { timeZone: TIMEZONE, weekday: 'short' }).format(new Date()),
)
/**
 * 欠席の数（#452）を撮るときの時間割の設定。学期は今日を含む前期・後期（`suggestTerm` と同じ）、
 * 経済学入門は 2 回休み（上限は学期の 1/3）、統計学は休める 3 回を使い切った
 */
const ABSENCE_TIMETABLE = (() => {
  const today = new Date()
  const y = today.getFullYear()
  const m = today.getMonth() + 1
  const term =
    m >= 3 && m <= 8
      ? { termStart: `${y}-04-01`, termEnd: `${y}-07-31` }
      : m >= 9
        ? { termStart: `${y}-10-01`, termEnd: `${y + 1}-01-31` }
        : { termStart: `${y - 1}-10-01`, termEnd: `${y}-01-31` }
  const daysAgo = (n) => dayKeyOf(new Date(today.getFullYear(), today.getMonth(), today.getDate() - n))
  return {
    periods: [
      { start: '09:00', end: '10:30' },
      { start: '10:40', end: '12:10' },
      { start: '13:00', end: '14:30' },
      { start: '14:40', end: '16:10' },
      { start: '16:20', end: '17:50' },
    ],
    ...term,
    skipHolidays: false,
    absences: { 経済学入門: [daysAgo(1), daysAgo(2)], 統計学: [daysAgo(1), daysAgo(2), daysAgo(3)] },
    absenceLimits: { 統計学: 3 },
  }
})()
/** ラベルの週の目安（分、#291）。種データのラベル名 */
const SEED_TARGETS = { 授業: 600, 課題: 480, 就活: 180 }
/** ふりかえりのラベル別の時間の行（スマホでも行が見えるところまで送る） */
const TARGET_ROWS = 'ul[aria-labelledby="review-by-label"]'
/** 習慣の表の「朝に 10 分ストレッチ」の水曜のマス */
const HABIT_TOMORROW = 'li[data-habit-row]:has-text("朝に 10 分ストレッチ") [data-habit-day] >> nth=2'
/** 今日やる候補を開く見出し */
const OPEN_CANDIDATES = 'button[aria-expanded]:has-text("締切が近い") >> visible=true'

/**
 * 開いている面（カード・メニュー・シート・候補・ダイアログ）と画面全体を確かめる。
 * - offscreen: 面が画面の外にはみ出していて、はみ出した分をスクロールできない・下に浮かぶ面どうしが重なっている（失敗にする。#650）
 * - clippedByParent: 面が親の枠で切られている。親の中をスクロールすれば見える面もあるので、失敗にはせず一覧に出す
 * - pageOverflow: 画面が横にはみ出している（はみ出した要素を出す）
 * - covered: 面の中のボタンが別のものの下にあって押せない
 * - smallTargets: タッチで 32px 未満のボタン
 * 閉じる動きの写し（inert）・見えない面は見ない
 */
function auditPage(page, hasTouch) {
  return page.evaluate((touch) => {
    const vw = window.innerWidth
    const vh = window.innerHeight
    const visible = (el) => {
      const cs = getComputedStyle(el)
      const r = el.getBoundingClientRect()
      // 読み上げ用の見えない欄（sr-only・1px）は見ない
      return (
        cs.visibility !== 'hidden' &&
        cs.display !== 'none' &&
        Number(cs.opacity) !== 0 &&
        r.width > 1 &&
        r.height > 1 &&
        !el.closest('[inert]')
      )
    }
    const nameOf = (el) =>
      el.getAttribute('aria-label') ||
      el.getAttribute('role') ||
      el.textContent?.trim().slice(0, 24) ||
      el.className.toString().slice(0, 40)
    const box = (r) => `${Math.round(r.left)},${Math.round(r.top)}–${Math.round(r.right)},${Math.round(r.bottom)}`
    const out = { offscreen: [], clippedByParent: [], pageOverflow: false, covered: [], smallTargets: [] }
    const SURFACE = '[role=dialog],[role=menu],[role=listbox],[data-popover-keep],.animate-pop-in,.animate-sheet-in'
    const surfaces = new Set(document.body.querySelectorAll(SURFACE))
    for (const el of document.body.querySelectorAll('*')) if (getComputedStyle(el).position === 'fixed') surfaces.add(el)
    for (const el of surfaces) {
      if (!visible(el)) continue
      const cs = getComputedStyle(el)
      // 流れの中の一覧（To-Do の listbox など）は画面と一緒にスクロールするので面ではない
      if (cs.position !== 'fixed' && cs.position !== 'absolute') continue
      const r = el.getBoundingClientRect()
      const outside = r.top < -1 || r.left < -1 || r.bottom > vh + 1 || r.right > vw + 1
      // 12px までは押せる範囲の広げ（touch-hit）がはみ出した分で、中身は切れていない
      const clipped = cs.position === 'fixed' && el.scrollHeight > el.clientHeight + 12 && !/(auto|scroll)/.test(cs.overflowY)
      if (outside || clipped) out.offscreen.push(`${nameOf(el)}（${box(r)}${clipped ? '・中が切れている' : ''}）`)
      if (cs.position !== 'fixed') {
        for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
          const ps = getComputedStyle(p)
          if (ps.position === 'fixed') break
          if (ps.overflowY === 'visible' && ps.overflowX === 'visible') continue
          const b = p.getBoundingClientRect()
          if (r.bottom > b.bottom + 1 || r.top < b.top - 1 || r.right > b.right + 1 || r.left < b.left - 1) {
            out.clippedByParent.push(`${nameOf(el)}（${box(r)} ⊄ ${box(b)}・親は ${ps.overflowY}）`)
            break
          }
        }
      }
      for (const b of el.querySelectorAll('button,a[href],[role=menuitem],[role=option],input')) {
        if (!visible(b)) continue
        const q = b.getBoundingClientRect()
        const cx = q.left + q.width / 2
        const cy = q.top + q.height / 2
        if (cx < 0 || cy < 0 || cx > vw || cy > vh) continue
        const hit = document.elementFromPoint(cx, cy)
        if (hit && !b.contains(hit) && !hit.contains(b) && !hit.closest(SURFACE)?.contains(b))
          out.covered.push(`${nameOf(b)} ← ${nameOf(hit)}`)
      }
    }
    if (document.documentElement.scrollWidth > vw + 1) {
      out.pageOverflow = [...document.body.querySelectorAll('*')]
        .filter((el) => visible(el) && el.getBoundingClientRect().right > vw + 1)
        .slice(0, 5)
        .map((el) => `${nameOf(el)}（${box(el.getBoundingClientRect())}）`)
    }
    // 下に浮かぶ面（タイマー・選択中のバー・トースト）どうしが重なっていないか
    const floats = [...document.body.querySelectorAll('[data-floating-timer],[data-selection-bar],[data-toast]')].filter(visible)
    floats.forEach((a, i) => {
      for (const b of floats.slice(i + 1)) {
        const p = a.getBoundingClientRect()
        const q = b.getBoundingClientRect()
        if (p.left < q.right && q.left < p.right && p.top < q.bottom && q.top < p.bottom) {
          out.offscreen.push(`${nameOf(a)} と ${nameOf(b)} が重なっている（${box(p)} / ${box(q)}）`)
        }
      }
    })
    if (touch) {
      for (const b of document.body.querySelectorAll('button,a[href],[role=button],[role=menuitem],[role=tab]')) {
        if (!visible(b)) continue
        const q = b.getBoundingClientRect()
        if (q.bottom < 0 || q.top > vh) continue
        // 擬似要素（touch-hit・after:-inset-2）で広げた範囲も押せる範囲に数える
        const hit = getComputedStyle(b, '::after')
        const hitW = hit.position === 'absolute' ? parseFloat(hit.width) || 0 : 0
        const hitH = hit.position === 'absolute' ? parseFloat(hit.height) || 0 : 0
        if (Math.min(Math.max(q.width, hitW), Math.max(q.height, hitH)) < 32)
          out.smallTargets.push(`${nameOf(b)}（${Math.round(q.width)}×${Math.round(q.height)}）`)
      }
    }
    return out
  }, hasTouch)
}

/** 撮る画面。`view` は store の selectedView、`click` は撮る前に押すもの（配列なら順に。`mobileClick` はスマホ幅だけその前に押す）、`hover` は撮る前にマウスを乗せるもの（PC 幅だけ）、`swipeRight` は画面の中ほどを右へ払う（スマホ幅だけ）、`swipeRowLeft` はその行を左へ少し払って止める（スマホ幅だけ）、`mobileOnly` / `desktopOnly` はその幅だけ撮る、`at` は時刻を固定する（'HH:MM'、TIMEZONE の今日）、`iosSafari` は iPhone の Safari（ホーム画面に未追加・通知なし）として開く、`doneNow` はその ID の To-Do を撮る瞬間に完了にする、`state` は種データに上書きする store の値、`timer` は動いているタイマー（題名・ラベル・何分前に始めたか・何分後に終わるか）、`steps` は最後に順に行う操作（PC の click / rightClick と、スマホで代わりにする longPress / mobileClick。キーを押す press、欄に書く fill、今日の列の空きを時刻でドラッグする dragTime、要素を枠の下の端まで送る scrollToEnd、待つ wait）、`estimates` はその ID の To-Do の見積もり（分）、`query` は開く URL に付ける（通知から開いたときの `?record=<id>` など）、`taskPatch` はその ID の To-Do に上書きする値、`extraTasks` は種データに足す To-Do（種データから作る関数でもよい）、`habitsDeleted` はその ID の習慣を消した状態にする、`seedVersion` は保存データの版を変える、`rawSeed` は保存データの文字列そのもの、`blockRequests` は失敗させる読み込み（URL のパターン）、`ignoreErrors` はわざと起こしたエラー（正規表現）、`notificationsGranted` は通知を許可した状態にする、`lang` は表示の言語（既定は 'ja'）、`mobileWidth` はスマホ幅の横幅（既定 390）。手の `select` は <select> の選択肢を選ぶ */
/** 撮影用の睡眠の予定（平日は 23:30–7:00、土日の朝は 1:00–9:00） */
const SLEEP_SCHEDULE = {
  1: { bed: '23:30', wake: '07:00' },
  2: { bed: '23:30', wake: '07:00' },
  3: { bed: '23:30', wake: '07:00' },
  4: { bed: '23:30', wake: '07:00' },
  5: { bed: '23:30', wake: '07:00' },
  6: { bed: '01:00', wake: '09:00' },
  7: { bed: '01:00', wake: '09:00' },
}

const SCREENS = [
  // 初めて開いた人が見る画面（種データなし。`fresh` は保存データを入れずに開く）
  { name: 'first-run', fresh: true },
  { name: 'first-run-todo', fresh: true, view: 'all' },
  // 深夜に初めて開き 1 件入れたとき、「ここに置く」は深夜でなく朝の空きに出る（#774）
  {
    name: 'first-run-night-place',
    fresh: true,
    at: '02:00',
    desktopOnly: true,
    steps: [{ fill: { selector: 'input[data-quickadd] >> visible=true', text: 'ゼミの文献を読む' } }, { press: 'Enter' }, { wait: 500 }],
  },
  { name: 'first-run-calendar', fresh: true, view: 'calendar' },
  { name: 'first-run-habits', fresh: true, view: 'habits' },
  // 習慣がまだないときに追加フォームを開いた状態（空の案内は出さない）
  { name: 'first-run-habits-add', fresh: true, view: 'habits', click: 'button:has-text("習慣を追加") >> visible=true' },
  { name: 'first-run-stats', fresh: true, view: 'stats' },
  { name: 'first-run-settings', fresh: true, view: 'settings' },
  // ログインの欄（一文・説明・ボタン）。Supabase の設定（.env）があるビルドでだけ出る
  {
    name: 'edge-calendar-picker',
    view: 'calendar',
    desktopOnly: true,
    click: 'button[aria-haspopup="dialog"][aria-expanded] >> visible=true',
  },
  { name: 'first-run-signin', fresh: true, view: 'settings', click: 'button:has-text("ログイン") >> visible=true' },
  { name: 'planner', view: 'planner' },
  // 見出しの「空き ▾」から空き時間と、そこに入る To-Do（#741）
  {
    name: 'planner-free-time',
    view: 'planner',
    at: '13:10',
    click: ['button[data-day-free] >> visible=true', '[role=menuitem] >> nth=0'],
  },
  // 睡眠のタイマー（#519）: 夜は睡眠の行に寝る（▶）、押すと ☾ 23:40 ▬╌ と起きた（☀）
  { name: 'sleep-bedtime', view: 'planner', at: '22:30' },
  {
    name: 'sleep-sleeping',
    view: 'planner',
    at: '23:40',
    click: 'button[aria-label="寝る"] >> visible=true',
  },
  // 睡眠の行の残りの形: 朝まだ記録が無い（入力欄）・夜更かし中（月と ▶ だけ）・寝たまま 16 時間を過ぎた（起きた時刻を聞く）
  {
    name: 'sleep-morning-empty',
    view: 'planner',
    at: '08:00',
    taskPatch: { s10: { dueDate: '2000-01-01', endDate: '2000-01-02' } },
  },
  {
    name: 'sleep-late-night',
    view: 'planner',
    at: '01:30',
    taskPatch: { s10: { dueDate: '2000-01-01', endDate: '2000-01-02' } },
  },
  // 昼寝（#645）: 夜の睡眠の右に「＋昼寝」、行を押すと夜の睡眠の欄の下に昼寝の欄と「昼寝を追加」
  { name: 'sleep-nap', view: 'planner', extraTasks: [TODAY_NAP] },
  {
    name: 'sleep-nap-edit',
    view: 'planner',
    extraTasks: [TODAY_NAP],
    click: 'button[aria-label^="睡眠の時刻を編集"] >> visible=true',
  },
  { name: 'sleep-row-narrow', view: 'planner', at: '22:30', mobileOnly: true, mobileWidth: 320 },
  { name: 'sleep-row-en', view: 'planner', at: '22:30', lang: 'en' },
  // 浮いているタイマーの「あと何分」（#290）: 残り時間・長さを選ぶ並び・時間を過ぎた（`timer` は撮る瞬間からの分で動いているタイマーを置く）
  // 行の ▶ で記録しているとき、行の同じ場所は ■（#772）、スマホの一番上の行は「記録中」（#776）
  { name: 'planner-recording-row', view: 'planner', timer: { title: 'ES 書く（第一志望）', taskId: 's2', startedAgo: 8 } },
  // 記録中のカレンダー: 右下の ＋ はタイマーの上へ逃げる（#779）
  { name: 'calendar-timer', view: 'calendar', timer: { title: 'レポート', tags: ['課題'], startedAgo: 3 } },
  // 英語のスマホの今日の計画: 見出しの日付が切れずに読める（#780）
  { name: 'planner-en', view: 'planner', lang: 'en', mobileOnly: true },
  // 深夜に今日の画面の「後から記録」で昨夜の 23:00–01:00 を入れる: 「前日から」（#787）
  {
    name: 'log-later-prev-day',
    view: 'planner',
    at: '01:30',
    steps: [
      { click: 'button:has-text("後から記録") >> visible=true' },
      { fill: { selector: '[role=combobox][aria-label="開始"] >> visible=true', text: '23:00' } },
      { press: 'Tab' },
      { fill: { selector: '[role=combobox][aria-label="終了"] >> visible=true', text: '01:00' } },
      { press: 'Tab' },
    ],
  },
  // タイルを選んでまとめて動かす（#786）: PC は Shift＋クリック、スマホは長押しで選び、続けてタップで足す
  {
    name: 'timeline-select',
    view: 'calendar',
    steps: [
      { click: '[data-block-id="s6"] >> visible=true', modifiers: ['Shift'], longPress: '[data-block-id="s6"] >> visible=true' },
      { click: '[data-block-id="s7"] >> visible=true', modifiers: ['Shift'], mobileClick: '[data-block-id="s7"] >> visible=true' },
      { wait: 300 },
    ],
  },
  // ナビのリストを開くとセクションが出る（#788）。スマホはドロワーを開いて撮る
  {
    name: 'nav-sections-open',
    list: 'seed-someday',
    steps: [
      { mobileClick: 'button[aria-label="リストを開く"] >> visible=true' },
      { click: 'button[aria-expanded="false"]:has-text("やりたいこと") >> visible=true' },
    ],
  },
  { name: 'timer-remaining', view: 'planner', timer: { title: 'レポート', tags: ['課題'], startedAgo: 12.4, endsIn: 12.6 } },
  {
    name: 'timer-length-menu',
    view: 'planner',
    timer: { title: 'レポート', tags: ['課題'], startedAgo: 3 },
    click: 'button:has-text("あと何分") >> visible=true',
  },
  { name: 'timer-time-up', view: 'planner', timer: { title: 'レポート', tags: ['課題'], startedAgo: 52, endsIn: -2 } },
  // 今日の「後から記録」を開いた所（直前の記録の終わり〜今、#393）
  { name: 'planner-unrecorded', view: 'planner', click: 'button:has-text("後から記録") >> visible=true' },
  {
    name: 'planner-yesterday-later',
    view: 'planner',
    click: ['button[aria-label="前の日"] >> visible=true', 'button:has-text("後から記録") >> visible=true'],
  },
  // 振り返るとき（今日の締めの時刻から・前の日）はラベル別の時間だけ（#542）
  { name: 'planner-evening-top', view: 'planner', at: '19:30' },
  { name: 'planner-yesterday', view: 'planner', click: 'button[aria-label="前の日"] >> visible=true' },
  // 通知の「記録する」（#392）。記録パネルの「後から記録」と同じフォーム
  { name: 'record-prompt', view: 'planner', query: '?record=s6' },
  // 記録中に題名・ラベルを直す（#391）
  {
    name: 'timer-edit',
    view: 'planner',
    timer: { title: 'レポート', tags: ['課題'], startedAgo: 3 },
    click: ['[data-floating-timer] button:has-text("課題")', '[data-floating-timer] button:has-text("レポート")'],
  },
  // 後から記録のラベルを色の一覧で選ぶ所（#539）
  {
    name: 'record-label-palette',
    view: 'planner',
    click: ['button:has-text("後から記録") >> visible=true', 'button[aria-label="色とラベル"] >> visible=true'],
  },
  // 名前の無い色に名前を付けると、パレットの丸のヒントにその名前が出る（#596）
  {
    name: 'record-label-named-hover',
    view: 'planner',
    desktopOnly: true,
    click: ['button:has-text("後から記録") >> visible=true', 'button[aria-label="色とラベル"] >> visible=true'],
    steps: [
      { click: 'button[aria-label="ラベルを編集"] >> visible=true' },
      { fill: { selector: '[role=dialog] input[placeholder="ラベルを追加"][value=""] >> nth=0', text: '趣味' } },
      { click: '[role=dialog] button:has-text("保存")' },
      { wait: 400 },
      { hover: '[role=radiogroup][aria-label="色とラベル"] [role=radio] >> nth=0' },
    ],
  },
  // To-Do のリストの色も、丸のヒントにラベル名（無ければ色名）が出る（#596）
  {
    name: 'todo-list-color-hover',
    view: 'all',
    desktopOnly: true,
    click: 'button[aria-label="色を変更"] >> nth=0',
    steps: [{ hover: '[role=dialog][aria-label="リストの色"] [role=radio][data-tip*="（"] >> nth=0' }],
  },
  // 記録の名前を打つと過去の記録が候補に出る（#415）。後から記録と、記録中に題名を直すところ
  {
    name: 'record-suggest',
    view: 'planner',
    click: 'button:has-text("後から記録") >> visible=true',
    steps: [{ fill: { selector: 'input[placeholder^="何をした"] >> visible=true', text: '課' } }],
  },
  // 空欄のまま、記録する時間に重なる予定（ゼミ 15:00–16:30）を出す（#416）
  { name: 'record-suggest-plan', view: 'planner', at: '16:00', click: 'button:has-text("後から記録") >> visible=true' },
  {
    name: 'timer-suggest',
    view: 'planner',
    timer: { title: 'レポート', tags: ['課題'], startedAgo: 3 },
    click: '[data-floating-timer] button:has-text("レポート")',
    steps: [{ fill: { selector: '[data-floating-timer] input', text: '授' } }],
  },
  // 記録の帯の凡例の「ラベルなし」を押して、ラベルなしの記録を行のチップで付ける所（#390・#501）
  {
    name: 'planner-untagged',
    view: 'planner',
    at: '19:30',
    mobileClick: 'button[aria-label="分類ごとの時間"] >> visible=true',
    click: 'button[aria-expanded]:has-text("ラベルなし") >> visible=true',
  },
  // タイムラインの記録の列の「＋ 記録なし」を押したところ（書く前は、よく記録するもののチップで 1 タップで埋める、#501）
  { name: 'planner-gap-card', view: 'planner', at: '21:00', desktopOnly: true, click: '[data-unrecorded-gap] >> visible=true >> nth=0' },
  {
    name: 'settings-untagged',
    view: 'settings',
    click: 'button:has-text("直近 30 日でラベルなし") >> visible=true',
    scrollTo: '[data-untagged-logs]',
  },
  // 見出しの「予定 / 空き」で、置いた To-Do が空きを超える日（目安を 2 時間にして今日を超えさせる。「（超過）」を締切の色で）
  { name: 'planner-free-over', view: 'planner', state: { dailyCapacityMinutes: 120 } },
  // 下の「習慣」（週に◯回で今週の回数を満たした習慣は「今週は達成」と薄く出す）
  { name: 'planner-habits', view: 'planner', scrollToBottom: true },
  // アイコンだけのボタンに乗せたときのヒント（aria-label を出す。スマホは出ない）
  {
    name: 'planner-tip',
    view: 'planner',
    click: 'button[aria-expanded]:has-text("やり残し")',
    hover: 'button[aria-label$="完了にする"] >> nth=0',
  },
  // 追加欄に書いている間の詳細のチップ（日付・時間・見積もり・締切・リスト・ラベル）と、見積もりを開いたところ
  {
    name: 'planner-add-details',
    view: 'planner',
    typeInto: { selector: 'input[data-quickadd] >> visible=true', text: '金曜まで ES 1時間' },
  },
  {
    name: 'todo-add-details-estimate',
    view: 'all',
    typeInto: { selector: 'input[data-quickadd] >> visible=true', text: '明日 レポート' },
    thenClick: ['button[aria-expanded][aria-label="見積もり"] >> visible=true'],
  },
  {
    name: 'todo-add-details-time',
    view: 'all',
    typeInto: { selector: 'input[data-quickadd] >> visible=true', text: '明日 レポート' },
    thenClick: ['button[aria-expanded][aria-label="時間"] >> visible=true'],
  },
  // 追加欄を押した状態（書き方のヒントは浮かせて出し、下の行を動かさない）
  { name: 'planner-add-hint', view: 'planner', click: 'input[data-quickadd]' },
  // タイムラインの予定の ✓ を押したとき（記録は足さず完了だけ）
  { name: 'planner-timeline-check', view: 'planner', click: 'button[aria-label="To-Do を完了にする"] >> visible=true >> nth=-1' },
  // やり残しを開いた状態（行ごとの「今日やる」アイコン）
  // 指で行を押したときの短いシート（題名の下にメモ）
  { name: 'planner-row-sheet', view: 'planner', mobileOnly: true, click: 'button:has-text("ES 書く（第一志望）") >> visible=true' },
  // シートの「締切 › 日時を指定…」（日付と時刻を一度に選ぶ）
  {
    name: 'planner-due-datetime',
    view: 'planner',
    mobileOnly: true,
    click: [
      'button:has-text("ES 書く（第一志望）") >> visible=true',
      '[role=menuitem]:has-text("締切")',
      '[role=menuitem]:has-text("日時を指定")',
    ],
  },
  { name: 'planner-left-over', view: 'planner', click: 'button[aria-expanded]:has-text("やり残し")' },
  // 持ち越しが続いているタスク（#300）: ふりかえりの下の段
  { name: 'stats-carried', view: 'stats', scrollTo: '[aria-labelledby="review-carried"]' },
  // 今日やる候補の並び順・絞り込み（To-Do 一覧と同じボタン）と、見積もり順＋優先度で絞ったところ
  // 締切の近い候補を開いたところ（子の締切は親の名前つき、#308）
  {
    name: 'planner-candidates-open',
    view: 'planner',
    click: 'button[aria-expanded]:has-text("To-Do から追加") >> visible=true',
    scrollToBottom: true,
  },
  // 締切順の候補で、見積もりが締切までの空きに入りきらない見出しに「入りきらない」（#332）
  {
    name: 'planner-due-fit',
    view: 'planner',
    state: {
      dailyCapacityMinutes: 60,
      plannerCandidateView: { sort: 'dueDate', listId: null, color: null, tag: null, priority: null, estimate: null },
    },
    click: OPEN_CANDIDATES,
    scrollToBottom: true,
  },
  // 既定の優先度順では見出しを足さず、入りきらない締切の行の締切を赤く（#332）
  {
    name: 'planner-due-fit-priority',
    view: 'planner',
    state: {
      dailyCapacityMinutes: 60,
      plannerCandidateView: { sort: 'priority', listId: null, color: null, tag: null, priority: null, estimate: null },
    },
    click: 'button[aria-expanded]:has-text("To-Do から追加") >> visible=true',
    scrollToBottom: true,
  },
  { name: 'planner-candidates-menu', view: 'planner', click: [OPEN_CANDIDATES, CANDIDATE_BUTTON] },
  { name: 'planner-candidates-filter-menu', view: 'planner', click: [OPEN_CANDIDATES, CANDIDATE_FILTER] },
  {
    name: 'planner-candidates-sorted',
    view: 'planner',
    click: [
      OPEN_CANDIDATES,
      CANDIDATE_BUTTON,
      '[role=menu] >> text=見積もりが短い順 >> visible=true',
      CANDIDATE_FILTER,
      '[role=menu] >> text=優先度で絞る >> visible=true',
      '[role=menu] >> text=中以上 >> visible=true',
    ],
  },
  // 夕方以降だけ出る締め（気分の記号だけ）
  { name: 'planner-evening', view: 'planner', at: '19:30', scrollToBottom: true },
  // 習慣を 1 つ済ませて「完了 N 件」を開いたところ（終えた To-Do の後ろに済んだ習慣、#504）
  {
    name: 'planner-done-habit',
    view: 'planner',
    at: '19:30',
    click: ['[role="checkbox"][aria-label="単語アプリ"] >> visible=true', 'button[aria-expanded]:has-text("完了") >> visible=true'],
    scrollToBottom: true,
  },
  // 全部終わった日の締め（おつかれさまでした）
  { name: 'planner-evening-clear', view: 'planner', at: '19:30', scrollToBottom: true, allDone: true },
  // 夜中に開いたとき（日付が変わった直後のタイムライン）
  { name: 'planner-midnight', view: 'planner', at: '00:30' },
  // 1 日の気分（#324）: 締めの所で記号を押して一言を書いたところ・前の日の見出しの記号を押して一言を開いたところ
  {
    name: 'planner-mood',
    view: 'planner',
    at: '21:30',
    steps: [
      { click: 'button[aria-label="良い"] >> visible=true' },
      { fill: { selector: 'input[aria-label="ひとこと"]', text: 'ES が 1 本書けた' } },
    ],
    scrollToBottom: true,
  },
  {
    name: 'planner-mood-past',
    view: 'planner',
    click: ['button[aria-label="前の日"] >> visible=true', 'button[aria-label="気分: 良い"] >> visible=true'],
  },
  // 過ぎた日の見出しの右のその日の結果（#282）と、押して開いた週のふりかえり
  { name: 'planner-past-result', view: 'planner', click: 'button[aria-label="前の日"] >> visible=true' },
  {
    name: 'planner-past-result-review',
    view: 'planner',
    click: ['button[aria-label="前の日"] >> visible=true', '[data-day-result] >> visible=true'],
  },
  // 見出しの期間を押したときの月のカレンダー（期限のカレンダーと同じ DatePickerBody）
  { name: 'calendar-date-jump', view: 'calendar', click: 'button[aria-label="日付を選択"]' },
  // タイムラインの予定を押したときのカード（右上の丸いアイコンボタン）
  { name: 'calendar-event-card', view: 'calendar', click: '[data-block-id="s6"] >> visible=true' },
  // カレンダーの To-Do のカードに締切・ラベル・タグ、締切がこの日までのタイルに →|（#615）
  {
    name: 'calendar-todo-card-due',
    view: 'calendar',
    taskPatch: { s7: (x) => ({ dueDate: x.scheduledDate, dueTime: '18:00', tags: ['体力', '週2'], color: '#F6BF26' }) },
    click: '[data-block-id="s7"] >> visible=true',
  },
  // 習慣の枠のカード（上の並びに ✎・この日は休む・✕、#616・#621）
  { name: 'calendar-habit-card', view: 'calendar', click: '[data-block-id^="habit-slot::r1::"] >> visible=true >> nth=-1' },
  // 済んだ枠のカード: ✓ の下にその日の習慣の記録の行（押すと記録のカード・🗑、#661）
  {
    name: 'habit-card-records',
    view: 'planner',
    mobileClick: 'button:has-text("タイムライン") >> visible=true',
    click: '[data-block-id^="habit-slot::r1::"] >> visible=true',
    steps: [
      { click: '[role="dialog"] button:has-text("予定どおり達成")' },
      { click: '[data-block-id^="habit-slot::r1::"] >> visible=true' },
    ],
  },
  // ✎ で開いた編集画面の上で、その日の時間を直す（この日だけ / これ以降の◯曜日・期限。#612・#621）
  {
    name: 'calendar-habit-time',
    view: 'calendar',
    click: '[data-block-id^="habit-slot::r1::"] >> visible=true >> nth=-1',
    steps: [
      { click: '[role="dialog"] button[aria-label="詳細を編集"]' },
      { click: '[role="dialog"] button:has-text("時間を変える")' },
      { click: '[role="dialog"] [role="radio"]:has-text("これ以降の")' },
      { click: '[role="dialog"] [role="radio"]:has-text("日付まで")' },
    ],
  },
  // ✎ は画面を移らず、カレンダーの上に習慣の編集を開く（#612）
  {
    name: 'calendar-habit-edit',
    view: 'calendar',
    click: '[data-block-id^="habit-slot::r1::"] >> visible=true >> nth=-1',
    steps: [{ click: '[role="dialog"] button[aria-label="詳細を編集"]' }],
  },
  // 時刻を押したところ（カードのままで分単位に直せる。候補は 15 分刻み）
  {
    name: 'calendar-event-card-time',
    view: 'calendar',
    click: ['[data-block-id="s6"] >> visible=true', '[role="dialog"] input[role="combobox"] >> nth=0'],
  },
  // 端の場面（ux-screen の A・H）。開いた面が画面の下・長い名前・多い件数でも見えて押せるか
  { name: 'edge-create-late', view: 'calendar', desktopOnly: true, steps: [{ dragTime: { from: '23:00', to: '23:45' } }] },
  {
    name: 'edge-card-late-time',
    view: 'calendar',
    taskPatch: { s7: () => ({ startTime: '23:00', endTime: '23:45' }) },
    steps: [
      { scrollToEnd: '[data-block-id="s7"] >> visible=true' },
      { click: '[data-block-id="s7"] >> visible=true' },
      { click: '[role="dialog"] input[role="combobox"] >> nth=1' },
    ],
  },
  {
    name: 'edge-row-menu-bottom',
    view: 'all',
    desktopOnly: true,
    steps: [{ scrollToEnd: '[data-task-row] >> nth=-1' }, { rightClick: '[data-task-row] >> nth=-1' }],
  },
  {
    name: 'edge-row-menu-label-bottom',
    view: 'all',
    desktopOnly: true,
    steps: [
      { scrollToEnd: '[data-task-row] >> nth=-1' },
      { rightClick: '[data-task-row] >> nth=-1' },
      { click: '[role="menu"] [data-sub]:has-text("ラベル")' },
      { wait: 400 },
    ],
  },
  // ナビのリストの色（押した行の下に出る）
  { name: 'edge-nav-list-color', view: 'all', desktopOnly: true, steps: [{ click: 'button[aria-label="色を変更"] >> nth=0' }] },
  {
    name: 'edge-nav-list-color-mobile',
    view: 'all',
    mobileOnly: true,
    click: OPEN_LISTS,
    steps: [{ click: 'button[aria-label="色を変更"] >> visible=true >> nth=0' }],
  },
  // 長い名前（行・カード・タイムライン）
  { name: 'edge-long-todo', view: 'all', extraTasks: [LONG_TASK] },
  { name: 'edge-long-planner', view: 'planner', extraTasks: [LONG_TASK] },
  { name: 'edge-long-card', view: 'calendar', extraTasks: [LONG_TASK], click: '[data-block-id="long-1"] >> visible=true' },
  { name: 'edge-long-detail', view: 'all', extraTasks: [LONG_TASK], click: '[data-task-row="long-1"] >> visible=true' },
  // 多い件数
  { name: 'edge-many-planner', view: 'planner', extraTasks: MANY_TODAY },
  { name: 'edge-many-calendar', view: 'calendar', extraTasks: MANY_TODAY },
  // 0 時またぎ・夜おそく
  { name: 'edge-late-planner', view: 'planner', at: '23:50' },
  { name: 'edge-late-calendar', view: 'calendar', at: '23:50' },
  { name: 'edge-timer-overnight', view: 'planner', at: '00:20', timer: { title: 'レポート', tags: ['課題'], startedAgo: 45 } },
  // タイマー＋選択中のバー＋トーストが重ならないか
  {
    name: 'edge-timer-selection',
    view: 'all',
    timer: { title: 'レポート', tags: ['課題'], startedAgo: 12 },
    steps: [{ longPress: '[data-task-row] >> nth=0', click: '[data-task-row] >> nth=0' }],
  },
  // 英語（文字が長い）
  ...['planner', 'all', 'calendar', 'habits', 'stats', 'settings'].map((view) => ({ name: `edge-en-${view}`, view, lang: 'en' })),
  // 夜おそく（画面の下）の記録のカードで色とラベルを開いても、カードが画面の中に収まる（入らない分はカードの中でスクロール。#650）
  {
    name: 'calendar-late-card-palette',
    view: 'calendar',
    at: '23:55',
    taskPatch: { s9: () => ({ startTime: '23:00', endTime: '23:45' }) },
    steps: [
      { scrollToEnd: '[data-block-id="s9"] >> visible=true' },
      { click: '[data-block-id="s9"] >> visible=true' },
      { click: '[role="dialog"] button[aria-label="色とラベル"]' },
    ],
  },

  { name: 'todo', view: 'all' },
  { name: 'todo-today', view: 'today', mobileOnly: true },
  // スマホで題名の左の ≡ を押した状態・画面を右へ払った状態（どちらもリストのドロワーが出る）
  { name: 'todo-mobile-open-lists', view: 'all', mobileOnly: true, click: 'button[aria-label="リストを開く"] >> visible=true' },
  { name: 'todo-mobile-swipe', view: 'all', mobileOnly: true, swipeRight: true },
  // 今日の計画の習慣の名前から開いた詳細（上にその日の時間。時間を決めていない習慣は「時間に置く」）
  {
    name: 'log-source-detail',
    view: 'planner',
    desktopOnly: true,
    extraTasks: [SOURCED_LOG],
    click: ['text=研究室のゼミ資料を読む >> nth=-1', 'button[aria-label="詳細を編集"] >> visible=true'],
  },
  { name: 'planner-habit-detail', view: 'planner', click: '[data-habit-row] button:has-text("ジム") >> visible=true' },
  {
    name: 'habit-rest-from',
    view: 'planner',
    click: [
      '[data-habit-row] button:has-text("ジム") >> visible=true',
      'button:has-text("休む") >> visible=true',
      '[role="menuitem"]:has-text("ほかの日から休む") >> visible=true',
    ],
  },
  // 行を左へ払って止めた状態（明日へ・削除のボタン）。今日の計画の行も同じ
  { name: 'todo-row-swipe-left', view: 'all', mobileOnly: true, swipeRowLeft: '[data-task-row] >> nth=1' },
  { name: 'planner-row-swipe-left', view: 'planner', mobileOnly: true, swipeRowLeft: '[data-task-row] >> visible=true >> nth=1' },
  // 見出しの「選ぶ」を押した状態（行に四角・下のバーに「行を押して選ぶ」「すべて選択」）と、2 件選んだ状態（削除・操作）
  { name: 'todo-select-mode', view: 'all', click: '[data-start-selecting] >> visible=true' },
  {
    name: 'todo-select-two',
    view: 'all',
    click: ['[data-start-selecting] >> visible=true', '[data-task-row] >> nth=0', '[data-task-row] >> nth=1'],
  },
  {
    name: 'planner-select-two',
    view: 'planner',
    click: [
      '[data-start-selecting] >> visible=true',
      '[data-task-row] button[id$="-title"] >> visible=true >> nth=0',
      '[data-task-row] button[id$="-title"] >> visible=true >> nth=1',
    ],
  },
  // ナビから色ラベルを開いた状態（「すべて」を色で絞る）。開いている色ラベルは保存しない値なので、種データではなくナビのラベルを押して開く
  { name: 'todo-label', view: 'all', mobileClick: OPEN_LISTS, click: LABEL_JOBHUNT },
  // ナビのタグを開いた状態（「すべて」をそのタグで絞る。足した行にそのタグが付く）
  {
    name: 'todo-nav-tag',
    view: 'all',
    mobileClick: OPEN_LISTS,
    click: 'button:has-text("レポート"):has(span:text-is("#")) >> visible=true',
  },
  // 見出しの並び順のメニュー（スマホは下から出すシート）。色ラベル・いつかでも同じメニュー
  { name: 'todo-sort-menu', view: 'all', click: SORT_BUTTON },
  // 締切で集めるビューは、選んだことが無ければ締切順
  { name: 'todo-upcoming', view: 'upcoming' },
  // To-Do 一覧の絞り込み（じょうご）と、優先度で絞ったところ（チップ・件数）
  { name: 'todo-filter-menu', view: 'all', click: [TODO_FILTER, '[role=menu] >> text=優先度で絞る >> visible=true'] },
  {
    name: 'todo-filtered',
    view: 'all',
    click: [TODO_FILTER, '[role=menu] >> text=優先度で絞る >> visible=true', '[role=menu] >> text=高のみ >> visible=true'],
  },
  // 検索（#738）: サブタスクにも当たり、親の題名を添える
  { name: 'todo-search-subtask', view: 'all', steps: [{ fill: { selector: 'input[placeholder*="検索"] >> visible=true', text: '面接' } }] },
  // じょうごのタグ（#737）: 今ある一覧の To-Do のタグから 1 つ
  {
    name: 'todo-filter-tag-menu',
    view: 'all',
    taskPatch: { s1: { tags: ['統計学'] }, s2: { tags: ['資格勉強', '中国語'] }, s5: { tags: ['ゼミ'] } },
    click: [TODO_FILTER, '[role=menu] >> text=タグで絞る >> visible=true'],
  },
  {
    name: 'calendar-dock-filtered',
    view: 'calendar',
    taskPatch: { s1: { tags: ['統計学'] }, s5: { tags: ['ゼミ'] } },
    state: { calendarDockFilter: { color: null, tag: 'ゼミ', priority: null, estimate: null } },
    click: 'button[aria-pressed]',
  },
  { name: 'todo-label-sort-menu', view: 'all', mobileClick: OPEN_LISTS, click: [LABEL_JOBHUNT, SORT_BUTTON] },
  { name: 'someday-sort-menu', list: 'seed-someday', click: SORT_BUTTON },
  // 手動以外に変えたあと（つまみの幅を空けたまま、行の文字の位置が手動と同じ）
  { name: 'todo-sorted-due', view: 'all', click: [SORT_BUTTON, '[role=menu] >> text=締切日 >> visible=true'] },
  // ナビの色ラベルの丸を押したカード（名前・24 色・削除）。スマホはドロワーを開いてから押す
  {
    name: 'todo-label-card',
    view: 'all',
    mobileClick: 'button[aria-label="リストを開く"] >> visible=true',
    click: 'button[aria-label="ラベルの名前と色"] >> visible=true >> nth=0',
  },
  // ナビのラベルの ⋯（#740）: 名前と色・上へ・下へ・削除
  {
    name: 'todo-label-menu',
    view: 'all',
    mobileClick: OPEN_LISTS,
    click: 'button[aria-label^="ラベル「"] >> visible=true >> nth=1',
  },
  { name: 'calendar', view: 'calendar' },
  // 予定の長押し（右クリック）のメニューの「時刻」を開いたところ（#744）
  {
    name: 'calendar-block-menu-time',
    view: 'calendar',
    steps: [
      { rightClick: '[data-block-id="s6"] >> visible=true', longPress: '[data-block-id="s6"] >> visible=true' },
      { click: '[role=menuitem]:has-text("時刻")' },
    ],
  },
  // タイムラインの右下の ＋ と、作成カードのよく入れる予定のチップ（#743）
  {
    name: 'calendar-create-plus',
    view: 'calendar',
    state: {
      eventTemplates: [
        { id: 'tpl-a', title: '早番', startTime: '09:00', endTime: '15:00', color: '#F4511E' },
        { id: 'tpl-b', title: '遅番', startTime: '17:00', endTime: '22:00', color: '#7986CB' },
      ],
    },
    click: ['button[aria-label="予定・To-Do を追加"] >> visible=true', '[role=dialog] button:has-text("予定") >> nth=0'],
  },
  // 習慣が多い週（#578）: 種の 3 件に、毎日・平日・週 3 の習慣を足した 7 件。習慣の段が格子を押し下げないか
  { name: 'calendar-habits-many', view: 'calendar', moreHabits: true },
  // 習慣の段の左の「習慣 ▾」を押したところ（今日の習慣の一覧。‹ › で日を替える）
  { name: 'calendar-habits-list', view: 'calendar', moreHabits: true, desktopOnly: true, click: '[data-habit-list-open] >> visible=true' },
  // スマホの 1 日表示で「習慣 ▾」を押したところ（同じ一覧）
  { name: 'calendar-habits-more', view: 'calendar', moreHabits: true, mobileOnly: true, click: '[data-habit-list-open] >> visible=true' },
  // 今日の丸を押したところ（✓ になり、「元に戻す」のトーストが出る）
  {
    name: 'calendar-habits-check',
    view: 'calendar',
    moreHabits: true,
    steps: [
      {
        click: '[data-habit-today] [data-dot]:not([aria-disabled]) >> nth=1',
        mobileClick: '[data-dot]:not([aria-disabled]) >> visible=true >> nth=0',
      },
    ],
  },
  // 狭い画面（スマホ 320px・PC 1280px）でも習慣の段が崩れないか
  { name: 'calendar-habits-narrow', view: 'calendar', moreHabits: true, mobileOnly: true, mobileWidth: 320 },
  { name: 'calendar-habits-1280', view: 'calendar', moreHabits: true, desktopOnly: true, desktopWidth: 1280 },
  // やらなかった予定（#528）: 時間が過ぎてから消した Google の予定を、薄く・取り消し線で残す。押すとカードで「やらなかった予定」と削除
  { name: 'calendar-skipped', view: 'calendar', skipped: true },
  {
    name: 'calendar-skipped-card',
    view: 'calendar',
    skipped: true,
    desktopOnly: true,
    click: '[data-block-id="event-sk-class"] >> visible=true',
  },
  { name: 'calendar-skipped-month', view: 'calendar', calendarMode: 'month', skipped: true, desktopOnly: true },
  // 過ぎた日（昨日）: 移した予定の点線の枠と、予定の見出しの「予定 n・できた n・持ち越し n」（#158。1 日だけ描くのはスマホ）
  {
    name: 'calendar-yesterday',
    view: 'calendar',
    mobileOnly: true,
    steps: [{ mobileClick: '[data-day-key="__YESTERDAY__"] >> visible=true' }],
  },
  // 見出しの空き時間で、置いた To-Do が空きを超える日（目安を 2 時間にして今日を超えさせる。「空き 2h / 3h45」を締切の色で）
  { name: 'calendar-free-over', view: 'calendar', state: { dailyCapacityMinutes: 120 } },
  // 締切が先（あさって）の To-Do を今日終えたところ（完了した日＝今日の列に出る）
  { name: 'calendar-early-done', view: 'calendar', doneNow: ['s4'] },
  // 月表示（To-Do は時刻の有無で見た目を変えない。Google の終日予定だけ塗りの帯）
  { name: 'calendar-month', view: 'calendar', calendarMode: 'month' },
  // 日パネルの記録タブ（1 行の並び。#424）
  {
    name: 'calendar-day-panel-log',
    view: 'calendar',
    desktopOnly: true,
    calendarMode: 'month',
    click: '[role=tab]:has-text("記録") >> visible=true',
  },
  // よく入れる予定（#311）: 見出しのボタンを押したところ・登録の画面・選んで日を続けて押しているところ
  {
    name: 'calendar-month-templates',
    view: 'calendar',
    calendarMode: 'month',
    state: { eventTemplates: SEED_TEMPLATES },
    click: TEMPLATES_BUTTON,
  },
  {
    name: 'calendar-month-templates-edit',
    view: 'calendar',
    calendarMode: 'month',
    state: { eventTemplates: SEED_TEMPLATES },
    click: [TEMPLATES_BUTTON, '[role=menuitem]:has-text("登録・編集") >> visible=true'],
  },
  {
    name: 'calendar-month-templates-stamp',
    view: 'calendar',
    calendarMode: 'month',
    state: { eventTemplates: SEED_TEMPLATES },
    click: [TEMPLATES_BUTTON, '[role=menuitem]:has-text("バイト 遅番") >> visible=true'],
    steps: [
      { click: 'div[aria-pressed="false"] >> nth=16' },
      { click: 'div[aria-pressed="false"] >> nth=18' },
      { click: 'div[aria-pressed="false"] >> nth=20' },
      { click: 'div[aria-pressed="false"] >> nth=22' },
      { click: 'div[aria-pressed="false"] >> nth=24' },
    ],
  },
  // 時間割（#279）: 授業を入れたマス・空きのマスを押して授業名を入れるところ・入れた授業が毎週の予定として出る次の週（スマホは翌日）
  { name: 'calendar-timetable', view: 'addons', state: TIMETABLE_ON, steps: [OPEN_SCHOOL, ...SEED_CLASSES] },
  {
    name: 'calendar-timetable-cell',
    view: 'addons',
    state: TIMETABLE_ON,
    steps: [
      OPEN_SCHOOL,
      ...SEED_CLASSES,
      { click: '[data-timetable-cell="2:1"]' },
      { fill: { selector: '[role=dialog] input[placeholder="例: 経済学入門"]', text: 'ミクロ経済学' } },
    ],
  },
  // 引き落とし・期限の日（#454）: 一覧・今日の計画の行・月と週のカレンダーの印
  { name: 'addons-dues', view: 'addons', state: DUES_ON, steps: [{ click: '[data-addon="dues"] button:has-text("引き落とし・期限")' }] },
  { name: 'planner-dues', view: 'planner', state: DUES_ON },
  { name: 'calendar-month-dues', view: 'calendar', calendarMode: 'month', state: DUES_ON },
  { name: 'calendar-week-dues', view: 'calendar', state: DUES_ON },
  // 追加機能（#453・#617）: 最初はどれもオフ・学校をオンにしたところ・学校のページ・説明のポップアップ・設定の「追加機能」
  {
    name: 'addons-school',
    view: 'addons',
    state: SCHOOL_ON,
    extraTasks: SCHOOL_LMS,
    steps: [{ click: '[data-addon="school"] button:has-text("学校")' }, ...SCHOOL_CLASSES()],
  },
  {
    name: 'addons-school-course',
    view: 'addons',
    state: SCHOOL_ON,
    extraTasks: [...SCHOOL_LMS, ...SCHOOL_STUDY],
    steps: [
      { click: '[data-addon="school"] button:has-text("学校")' },
      ...SCHOOL_CLASSES(),
      { click: 'ul[aria-labelledby="school-courses"] button:has-text("統計学") >> nth=0' },
    ],
  },
  // 授業を足す（#518）: 曜日・時刻の行を 1 つ出したところと、追加した授業（体育）のページの「時間」
  {
    name: 'addons-school-times',
    view: 'addons',
    state: SCHOOL_ON,
    steps: [
      { click: '[data-addon="school"] button:has-text("学校")' },
      { click: 'button:has-text("授業を追加")' },
      { fill: { selector: '[role=dialog] input[placeholder="例: 統計学"]', text: '線形代数' } },
      { click: '[role=dialog] button:has-text("時間を追加")' },
    ],
  },
  {
    name: 'addons-school-added-course',
    view: 'addons',
    state: SCHOOL_ON,
    steps: [
      { click: '[data-addon="school"] button:has-text("学校")' },
      { click: 'ul[aria-labelledby="school-courses"] button:has-text("体育") >> nth=0' },
    ],
  },
  {
    name: 'addons-school-term',
    view: 'addons',
    state: SCHOOL_ON,
    steps: [{ click: '[data-addon="school"] button:has-text("学校")' }, { click: 'button:has-text("学期を追加")' }],
  },
  { name: 'addons-info', view: 'addons', steps: [{ click: '[data-addon="school"] button[aria-label="学校の説明"]' }] },
  {
    name: 'addons-school-guide',
    view: 'addons',
    steps: [{ click: '[data-addon="school"] button[aria-label="学校の説明"]' }, { click: 'button:has-text("使い方")' }],
  },
  { name: 'settings-help', view: 'settings', steps: [{ click: 'button:has-text("使い方")' }] },
  {
    name: 'settings-help-article',
    view: 'settings',
    steps: [{ click: 'button:has-text("使い方")' }, { click: '[role=dialog] button:has-text("To-Do をすばやく追加する")' }],
  },
  {
    name: 'settings-help-search',
    view: 'settings',
    steps: [{ click: 'button:has-text("使い方")' }, { fill: { selector: '[role=dialog] input[type=search]', text: '欠席' } }],
  },
  // 学期だけあって授業がまだ無い学校のページ（使う前だけ出す 1 行の説明）
  { name: 'addons-school-empty', view: 'addons', state: TIMETABLE_ON, steps: [{ click: '[data-addon="school"] button:has-text("学校")' }] },
  {
    name: 'addons-school-edit',
    view: 'addons',
    state: SCHOOL_ON,
    steps: [
      { click: '[data-addon="school"] button:has-text("学校")' },
      { click: 'ul[aria-labelledby="school-courses"] button:has-text("体育") >> nth=0' },
    ],
  },
  {
    name: 'calendar-event-card-absence',
    view: 'calendar',
    state: SCHOOL_ON,
    taskPatch: { s6: { kind: 'event' } },
    click: '[data-block-id="s6"] >> visible=true',
  },
  { name: 'addons', view: 'addons' },
  { name: 'addons-on', view: 'addons', state: TIMETABLE_ON },
  // 欠席の数（#452）: 休んだ授業のマスに数・使い切った授業は赤、マスの授業の休める回数、授業の予定のカード（今日の 4 限に入れて押す）
  {
    name: 'calendar-timetable-absence',
    view: 'addons',
    state: { ...LEGACY_SCHOOL_ON, timetable: ABSENCE_TIMETABLE },
    steps: [OPEN_SCHOOL, ...SEED_CLASSES],
  },
  {
    name: 'calendar-timetable-limit',
    view: 'addons',
    state: { ...LEGACY_SCHOOL_ON, timetable: ABSENCE_TIMETABLE },
    steps: [OPEN_SCHOOL, ...SEED_CLASSES, { click: '[data-timetable-cell="5:2"]' }],
  },
  {
    name: 'calendar-class-card',
    view: 'addons',
    state: { ...LEGACY_SCHOOL_ON, timetable: ABSENCE_TIMETABLE },
    // 日曜は時間割に無いので、日曜に撮るときは次の月曜の回（週表示は次の週・スマホは翌日へ）
    steps: [
      OPEN_SCHOOL,
      ...addClass(`${TODAY_WEEKDAY === 0 ? 1 : TODAY_WEEKDAY}:3`, '経済学入門'),
      GO_CALENDAR,
      { wait: 400 },
      ...(TODAY_WEEKDAY === 0 ? [{ press: 'n' }, { wait: 400 }] : []),
      { click: '[data-block-id]:has-text("経済学入門") >> visible=true' },
    ],
  },
  {
    name: 'calendar-week-classes',
    view: 'addons',
    state: TIMETABLE_ON,
    steps: [
      OPEN_SCHOOL,
      ...SEED_CLASSES,
      GO_CALENDAR,
      { wait: 400 },
      // 次の週へ（スマホ幅は 1 日ずつなので翌日）
      { press: 'n' },
    ],
  },
  // 時刻の無い To-Do が多い日（終日の欄は 3 行までにたたみ「他 N 件」。▾ で全件）
  { name: 'calendar-allday-many', view: 'calendar', manyAllDay: true },
  {
    name: 'calendar-allday-many-open',
    view: 'calendar',
    manyAllDay: true,
    click: 'button[aria-expanded][aria-label="すべて表示"] >> visible=true',
  },
  // スマホ幅の 3 日表示（予定の列だけ。PC 幅では週になる）
  { name: 'calendar-3day', view: 'calendar', calendarMode: 'threeDay', mobileOnly: true },
  // スケジュール（予定の一覧）
  { name: 'calendar-schedule', view: 'calendar', calendarMode: 'schedule' },
  // 空きをドラッグした作成カード: 見積もりの合う To-Do（TOEIC 申し込み 45 分）を置く 1 行（#333）
  {
    name: 'calendar-quick-create-fit',
    view: 'calendar',
    estimates: { s4: 45 },
    steps: [{ dragTime: { from: '17:30', to: '18:30' } }],
  },
  // 作成カードで題名を打つと、名前の合う習慣（ジム）を「習慣「ジム」をこの時間に置く」で出す（#667）
  {
    name: 'calendar-quick-create-habit',
    view: 'calendar',
    steps: [
      { dragTime: { from: '07:00', to: '08:00' } },
      { fill: { selector: '[role=dialog] input[placeholder="タイトルを追加"] >> visible=true', text: 'ジム' } },
    ],
  },
  // 今日の計画の追加欄に習慣と同じ名前を打つと「To-Do にせず習慣「ジム」にする」（#711）
  {
    name: 'planner-add-habit',
    view: 'planner',
    steps: [{ fill: { selector: 'input[data-quickadd] >> visible=true', text: 'ジム' } }],
  },
  // 作成カードで題名を打つと、前の同じ種類の名前を色の点つきで候補に出し、下のラベルの欄に同じ名前の色が付く（#704）
  {
    name: 'calendar-quick-create-suggest',
    view: 'calendar',
    steps: [
      { dragTime: { from: '07:00', to: '08:00' } },
      { fill: { selector: '[role=dialog] input[placeholder="タイトルを追加"] >> visible=true', text: 'バイト' } },
    ],
  },
  // 祝日の名前（灰色の文字だけ。週・1 日は終日の行、月は日付の横、スケジュールは日の行）。
  // 撮る日（2026/10）の次の週の 10/12 スポーツの日。スマホは月のマスの祝日を押してその日の 1 日表示へ
  { name: 'calendar-holiday', view: 'calendar', desktopOnly: true, click: 'button[aria-label="次の週"] >> visible=true' },
  { name: 'calendar-holiday-day', view: 'calendar', mobileOnly: true, calendarMode: 'month', click: '[data-holiday] >> visible=true' },
  { name: 'calendar-holiday-month', view: 'calendar', calendarMode: 'month' },
  { name: 'calendar-holiday-schedule', view: 'calendar', calendarMode: 'schedule' },
  // 週の開始日を日曜にした週・月表示・ミニ月（`weekStartsOn` は設定の値。既定は月曜）
  { name: 'calendar-week-sunday', view: 'calendar', weekStartsOn: 0 },
  { name: 'calendar-month-sunday', view: 'calendar', calendarMode: 'month', weekStartsOn: 0 },
  {
    name: 'calendar-mobile-month-picker-sunday',
    view: 'calendar',
    mobileOnly: true,
    weekStartsOn: 0,
    click: 'button[aria-expanded][aria-label="日付を選択"] >> visible=true',
  },
  // スマホの見出しの「10月 ▾」でミニ月を開いた状態・表示の切り替えメニュー（PC 幅には無いボタン）
  {
    name: 'calendar-mobile-month-picker',
    view: 'calendar',
    mobileOnly: true,
    click: 'button[aria-expanded][aria-label="日付を選択"] >> visible=true',
  },
  {
    name: 'calendar-mobile-mode-menu',
    view: 'calendar',
    mobileOnly: true,
    click: 'button[aria-haspopup="menu"][aria-label] >> visible=true',
  },
  // 終わった日（前の週）の予定と記録
  // スマホ幅は ‹ › が無い（スワイプで動く）
  { name: 'calendar-past', view: 'calendar', desktopOnly: true, click: 'button[aria-label="前の週"] >> visible=true' },
  // 開いた状態でしか見えないもの: click のセレクタを押してから撮る
  { name: 'calendar-dock', view: 'calendar', click: 'button[aria-pressed]' },
  // タスク詳細（締切・時刻・タイムゾーン・繰り返し・リストの並び）
  // 題名を押して開く（行と同じ。スマホは短いシート）
  { name: 'task-detail', view: 'all', click: 'button[data-task-title]:has-text("ES 書く（第一志望）") >> visible=true' },
  // 曜日つきの毎週（繰り返しの下に曜日のピル）
  // メモを押して編集に入った状態（中身に合わせて欄が伸びる）
  {
    name: 'task-detail-memo-edit',
    view: 'all',
    // スマホは行を押すと短いシートが開く（詳細はそこから）
    desktopOnly: true,
    click: ['div.group.cursor-pointer:has-text("ES 書く（第一志望）")', 'div.cursor-text:has-text("志望動機")'],
    clickAt: { x: 4, y: 12 },
  },
  // 締切の無い To-Do の繰り返し（#739）: 実行日から数え、終わりの日・この回だけ飛ばす
  {
    name: 'task-detail-repeat-scheduled',
    view: 'all',
    taskPatch: { s5: { scheduledDate: '2026-10-05', recurrence: { type: 'weekly', interval: 1, weekdays: [1, 4], until: '2027-02-05' } } },
    click: 'button[data-task-title]:has-text("研究室のゼミ資料を読む") >> visible=true',
  },
  { name: 'task-detail-repeat', view: 'all', click: 'div.group.cursor-pointer:has-text("バイトのシフト提出")', clickAt: { x: 4, y: 12 } },
  {
    name: 'task-detail-scheduled',
    view: 'all',
    click: 'div.group.cursor-pointer:has-text("ゼミ"):not(:has-text("研究室"))',
    clickAt: { x: 4, y: 12 },
  },
  // 詳細の右上（スマホは上の帯）の … で開く、行の右クリックと同じタスクのメニュー（複製・明日へ回す・記録を始める…）
  {
    name: 'task-detail-more',
    view: 'all',
    click: [
      'button[data-task-title]:has-text("ES 書く（第一志望）") >> visible=true',
      '[role=dialog] button[aria-label="To-Do のメニュー"] >> visible=true',
    ],
  },
  { name: 'habits', view: 'habits' },
  // 習慣の詳細のタグの欄（#764）
  {
    name: 'habits-detail-tags',
    view: 'habits',

    click: 'li[data-habit-row] button >> visible=true >> nth=1',
    scrollTo: '[role=dialog] input[placeholder]',
  },
  // アーカイブした習慣の詳細（見るだけ、#754）
  {
    name: 'habits-archived-detail',
    view: 'habits',
    click: ['button:has-text("アーカイブ") >> visible=true >> nth=-1', 'li[data-habit-row] button >> visible=true >> nth=-3'],
  },
  // 習慣の追加欄（色選びはラベル付きの色選び）
  { name: 'habits-add', view: 'habits', click: 'button:has-text("習慣を追加")' },
  // 習慣を追加するフォームで「曜日を指定」を選んだ状態（曜日のピル）
  {
    name: 'habits-new-weekly',
    view: 'habits',
    click: ['button:has-text("習慣を追加") >> visible=true', 'button[role=radio]:has-text("曜日を指定")'],
    scrollToBottom: true,
  },
  // 「曜日を指定」で時間を決め、時間の欄の下の「曜日ごとに時間を変える」を押した状態（選んだ曜日ごとの時間の行）
  {
    name: 'habits-new-weekday-times',
    view: 'habits',
    click: [
      'button:has-text("習慣を追加") >> visible=true',
      'button[role=radio]:has-text("曜日を指定")',
      'button:has-text("時間を決める")',
      'button:has-text("曜日ごとに時間を変える")',
    ],
    scrollTo: '[role=group][aria-label="月"]',
  },
  // 「回数を指定」（週に◯回）を選んだ状態（回数のピル）
  {
    name: 'habits-new-times',
    view: 'habits',
    click: ['button:has-text("習慣を追加") >> visible=true', 'button[role=radio]:has-text("回数を指定")'],
    scrollToBottom: true,
  },
  // 習慣の名前を押した詳細（連続・最長・達成率・月のカレンダー）と、そこから編集
  { name: 'habits-detail', view: 'habits', click: 'li[data-habit-row]:has-text("朝に 10 分ストレッチ") button >> nth=0' },
  // 詳細の下の「休む」（この日だけ・この日まで休む）
  {
    name: 'habits-detail-rest',
    view: 'habits',
    click: ['li[data-habit-row]:has-text("朝に 10 分ストレッチ") button >> nth=0', 'div[role="dialog"] button:has-text("休む")'],
  },
  {
    name: 'habits-detail-edit',
    view: 'habits',
    click: ['li[data-habit-row]:has-text("ジム") button >> nth=0', 'div[role="dialog"] button:has-text("編集")'],
  },
  // 習慣の行を右クリックしたメニュー（編集・今日の記録・アーカイブ・削除）
  { name: 'habits-menu', view: 'habits', rightClick: 'li[data-habit-row]:has-text("朝に 10 分ストレッチ")' },
  // 習慣の日のマス（水曜）を右クリック（スマホは長押し）して「休む ›」を開いたところ（この日だけ・カレンダーで選んだ日まで）と、
  // 「この日だけ」で休みにした週の表（休みの日は予定の無い日と同じ点）。
  // スマホ幅は撮らない（撮影の指の長押しでは、指を離したときのクリックでメニューが閉じる。行の長押しも同じ）
  {
    name: 'habits-rest-menu',
    view: 'habits',
    desktopOnly: true,
    steps: [{ rightClick: HABIT_TOMORROW }, { click: '[role=menu] [role=menuitem]:has-text("休む") >> visible=true' }],
  },
  {
    name: 'habits-rest',
    view: 'habits',
    desktopOnly: true,
    steps: [
      { rightClick: HABIT_TOMORROW },
      { click: '[role=menu] [role=menuitem]:has-text("休む") >> visible=true' },
      { click: '[role=menuitem]:has-text("この日だけ") >> visible=true' },
    ],
  },
  // ルーティンを作るフォーム（時間帯だけ・回数を指定なし・目標なし）と、ルーティンの詳細（いつもの時間からのずれ、#601）
  {
    name: 'habits-new-routine',
    view: 'habits',
    click: ['button:has-text("習慣を追加") >> visible=true', 'button[role=radio]:has-text("ルーティン")'],
  },
  { name: 'habits-routine-detail', view: 'habits', click: 'li[data-habit-row]:has-text("お風呂") button >> nth=0' },
  // 下の「アーカイブ」を開いた状態（戻すボタン）と、その行の右クリック（戻す・削除）
  { name: 'habits-archived', view: 'habits', click: 'button[aria-expanded]:has-text("アーカイブ")', scrollToBottom: true },
  {
    name: 'habits-archived-menu',
    view: 'habits',
    click: 'button[aria-expanded]:has-text("アーカイブ")',
    scrollToBottom: true,
    rightClick: 'li:has-text("日記を書く")',
  },
  { name: 'stats', view: 'stats' },
  // 数えているもの・分けていない時間（#763）
  {
    name: 'stats-counted-tags',
    view: 'stats',
    state: {
      addons: {
        enabled: {},
        dues: [],
        googleSkip: [],
        absenceCourses: [],
        school: null,
        countedTags: [
          { tag: '確率論', label: '課題', since: '2020-01-01' },
          { tag: '中国語', label: '勉強', since: '2020-01-01' },
        ],
      },
    },
    taskPatch: { s8: { countTags: ['確率論'] } },
    scrollTo: '#label-totals',
  },
  // ラベルごとの時間（#762）
  { name: 'stats-label-totals', view: 'stats', scrollTo: '#label-totals' },
  // ふりかえりのラベル別の行を開いたところ（#749）
  { name: 'stats-label-logs', view: 'stats', click: 'ul[aria-labelledby="review-by-label"] button[aria-expanded] >> nth=0' },
  // ふりかえりの「記録・完了の無かった予定」を開いたところ（#713）
  { name: 'stats-missed', view: 'stats', click: 'button:has-text("記録・完了の無かった予定") >> visible=true' },
  // ふりかえりを画像にして共有する前の見本（#283。画像は共有先で読みやすいライトで作る）
  { name: 'stats-share', view: 'stats', click: 'button[aria-label="画像にして共有"] >> visible=true' },
  {
    name: 'stats-share-month',
    view: 'stats',
    click: ['[aria-label="ふりかえりの期間"] button:has-text("月") >> visible=true', 'button[aria-label="画像にして共有"] >> visible=true'],
  },
  // 統計のふりかえりを「月」に切り替えたところ（日のマスの濃さ・ラベル別の前の月との差。#304）
  { name: 'stats-month', view: 'stats', click: '[aria-label="ふりかえりの期間"] button:has-text("月") >> visible=true' },
  // ラベルの週の目安（#291）: ふりかえりのラベル別の行に「記録 / 目安」と細い線（月は週の目安を月の日数に合わせる）
  { name: 'stats-targets', view: 'stats', state: { logLabelTargets: SEED_TARGETS }, scrollTo: TARGET_ROWS },
  {
    name: 'stats-month-targets',
    view: 'stats',
    state: { logLabelTargets: SEED_TARGETS },
    click: '[aria-label="ふりかえりの期間"] button:has-text("月") >> visible=true',
    scrollTo: TARGET_ROWS,
  },
  // 「ラベルを編集」で週の目安を書く欄（名前の右）
  {
    name: 'labels-targets',
    view: 'settings',
    state: { logLabelTargets: SEED_TARGETS },
    click: 'button:has-text("ラベルを編集") >> visible=true',
  },
  // 睡眠のページ（#628）: 直近 14 日の図で記録の無い夜（点線の枠）を押して、図の下の入力欄で埋めるところ
  {
    name: 'sleep-page-edit',
    view: 'sleep',
    click: 'button[aria-label$="の睡眠を入れる"] >> nth=0',
    scrollTo: 'figure:has(button[aria-expanded="true"])',
  },
  // 睡眠のページの「日の違い」（#326）: 過去 2 週間の睡眠・記録・気分を足して、睡眠の長さ・寝た時刻・気分で分けた差
  { name: 'sleep-day-insights', view: 'sleep', insightHistory: true, scrollTo: 'section[aria-labelledby="day-insights-title"]' },
  // 睡眠のページの上（#577・#628）: 2 週間ぶんの睡眠で、小さい時計・平均と夜ごとの横の帯
  { name: 'sleep-page', view: 'sleep', insightHistory: true },
  {
    name: 'sleep-page-narrow',
    view: 'sleep',
    insightHistory: true,
    mobileOnly: true,
    mobileWidth: 320,
  },
  { name: 'sleep-page-en', view: 'sleep', insightHistory: true, lang: 'en' },
  // 週・月ごとの平均と平日と土日の差、夜ごとの一覧（目標 7 時間 30 分で届かなかった夜に差）、睡眠の設定
  {
    name: 'sleep-page-lists',
    view: 'sleep',
    insightHistory: true,
    state: { sleepPrefs: { usualBed: '23:30', usualWake: '07:00', goalMinutes: 450 } },
    scrollTo: 'section:has(> table)',
  },
  // 夜ごとの一覧の記録のある夜を押して開いた欄（🗑 で消せる）
  {
    name: 'sleep-page-night-edit',
    view: 'sleep',
    insightHistory: true,
    click: 'section ul button[aria-expanded="false"]:not([aria-label$="の睡眠を入れる"]) >> nth=0',
  },
  // 昼寝のある夜を押して開いた欄（夜の睡眠の欄の下に昼寝の欄と「昼寝を追加」、#645）
  {
    name: 'sleep-page-nap-edit',
    view: 'sleep',
    insightHistory: true,
    click: 'section ul button[aria-label*="昼寝"] >> nth=0',
  },
  {
    name: 'sleep-page-prefs',
    view: 'sleep',
    insightHistory: true,
    state: { sleepPrefs: { usualBed: '23:30', usualWake: '07:00', goalMinutes: 450 } },
    scrollTo: 'section:has(#sleep-goal)',
  },
  // 睡眠の予定（#652）: 睡眠のページで曜日ごとの寝る・起きる時刻、今日の計画の予定の列に睡眠の枠（朝の分は ✓ 済み、夜の分はまだ）
  {
    name: 'sleep-schedule',
    view: 'sleep',
    state: { addons: { enabled: {}, dues: [], googleSkip: [], absenceCourses: [], school: null, sleepSchedule: SLEEP_SCHEDULE } },
    scrollTo: 'section:has(button[aria-label$="の朝の予定を外す"])',
  },
  // 7 日とも同じ時刻は「毎日」の 1 行と「曜日ごとに時間を変える」（#659）
  {
    name: 'sleep-schedule-same',
    view: 'sleep',
    state: {
      addons: {
        enabled: {},
        dues: [],
        googleSkip: [],
        absenceCourses: [],
        school: null,
        sleepSchedule: { ...SLEEP_SCHEDULE, 6: SLEEP_SCHEDULE[1], 7: SLEEP_SCHEDULE[1] },
      },
    },
    scrollTo: 'section:has(button[aria-label="睡眠の予定を外す"])',
  },
  {
    name: 'sleep-schedule-timeline',
    view: 'planner',
    at: '22:30',
    mobileClick: 'button:has-text("タイムライン") >> visible=true',
    state: { addons: { enabled: {}, dues: [], googleSkip: [], absenceCourses: [], school: null, sleepSchedule: SLEEP_SCHEDULE } },
  },
  // 睡眠の枠を押したカード（#660）: その朝だけ変えた夜（明日の朝 0:30–8:00）。時刻・🗑・いつもの時間に戻す
  {
    name: 'sleep-slot-card',
    view: 'planner',
    at: '22:30',
    mobileClick: 'button:has-text("タイムライン") >> visible=true',
    state: { addons: { enabled: {}, dues: [], googleSkip: [], absenceCourses: [], school: null, sleepSchedule: SLEEP_SCHEDULE } },
    steps: [{ wait: 300 }],
    click: '[data-block-id^="sleep-slot::"] >> visible=true >> nth=-1',
  },
  // 習慣「sleep」で寝る時間を置いていた人に、睡眠のページで睡眠に移すかを聞く（#653）
  {
    name: 'sleep-habit-move',
    view: 'sleep',
    state: {
      habits: [
        {
          id: 'hs',
          title: 'sleep',
          color: '#3F51B5',
          timeMode: 'range',
          startTime: '00:00',
          endTime: '08:00',
          frequency: { type: 'daily' },
          createdAt: '2026-09-01T00:00:00.000Z',
          updatedAt: '2026-09-01T00:00:00.000Z',
          completedDates: [],
          archivedAt: null,
        },
      ],
    },
    scrollTo: 'h1',
  },
  // 統計の睡眠は要約だけ（押すと睡眠のページ）
  { name: 'stats-sleep', view: 'stats', insightHistory: true, scrollTo: 'button[aria-label="睡眠のページを開く"]' },
  { name: 'settings', view: 'settings' },
  // 通知に追加機能（期限の日・欠席の上限が近い授業）の行（#761）
  {
    name: 'settings-addon-notify',
    view: 'settings',
    desktopOnly: true,
    notificationsGranted: true,
    state: { addons: { enabled: { dues: true, school: true }, dues: [], googleSkip: [], absenceCourses: [], school: null } },
    scrollTo: '#settings-rhythm',
  },
  // 設定の「予定」（既定の予定の長さ・1 時間の高さ）
  { name: 'settings-planning', view: 'settings', scrollTo: '#settings-planning' },
  // 設定の一番下の「お問い合わせ・フィードバック」を開いたところ（ログインしていない人。Supabase の設定（.env）があるビルドでだけ出る）
  { name: 'settings-feedback', view: 'settings', click: 'button:has-text("お問い合わせ・フィードバック") >> visible=true' },
  // 設定「計画」（1 日に計画する時間・既定の予定の長さ）
  { name: 'settings-planning', view: 'settings', scrollTo: '#settings-planning' },
  // iPhone の Safari（ホーム画面に未追加）の「通知」（通知は追加すると使える。手順の行へ飛ぶ 1 行）
  { name: 'settings-ios-notifications', view: 'settings', mobileOnly: true, iosSafari: true, scrollTo: '#settings-rhythm' },
  // はじめの 3 ステップのあとの誘い（ログインしていない人）。Supabase の設定（.env）があるビルドでだけ出る
  { name: 'planner-signin-nudge', view: 'planner', state: { onboardingCompleted: true }, scrollTo: 'section[aria-label^="いまの To-Do"]' },
  // iPhone の Safari ではホーム画面への追加の誘いにログインのことを添える
  {
    name: 'planner-ios-install-nudge',
    view: 'planner',
    mobileOnly: true,
    iosSafari: true,
    state: { onboardingCompleted: true },
    scrollTo: 'section[aria-label^="ホーム画面に追加"]',
  },
  // 設定の下の方（データ・アプリ・規約）
  { name: 'settings-bottom', view: 'settings', scrollToBottom: true },
  // 設定のトップの「データ」は 1 行（#541）
  { name: 'settings-data-row', view: 'settings', scrollTo: '#settings-data' },
  // 「データ」のページ（バックアップ・取り込み・記録の書き出し（期間・予定も入れるスイッチ・件数と CSV / ICS、#281））
  { name: 'settings-data', view: 'settings', click: OPEN_DATA_PAGE },
  {
    // TickTick の CSV を選んで、ラベルの無いリスト名をどうするかを聞くところ（#306）
    name: 'settings-csv-import',
    view: 'settings',
    click: OPEN_DATA_PAGE,
    steps: [
      {
        upload: {
          selector: 'input[type="file"][accept=".csv,text/csv"]',
          name: 'TickTick-backup.csv',
          text: '"Date: 2026-10-13+0000"\n"Version: 7.1"\n"Folder Name","List Name","Title","Priority","Status"\n"","ゼミ","発表","5","0"\n"","サークル","合宿の準備","0","0"\n"","サークル","会計","0","0"\n',
        },
      },
    ],
  },
  // 他のタイムゾーン: 名前を付けた行・付けていない行（設定）と、時間バーの見出し（長い名前は切ってヒントに全体）
  { name: 'settings-time-zones', view: 'settings', extraTimeZones: true, scrollTo: '#settings-time-zone' },
  // 「日付と時刻」の週の開始日（日曜を選んだところ）
  { name: 'settings-week-start', view: 'settings', weekStartsOn: 0, scrollTo: '#settings-time-zone' },
  { name: 'calendar-time-zones', view: 'calendar', extraTimeZones: true, hover: '[data-tip^="ロンドンの友達"]' },
  { name: 'someday', list: 'seed-someday' },
  // いつかのやりたい棚と、# セクションで絞り込んだとき（夢とやりたいを上下に、#439）
  { name: 'someday-wishes', list: 'seed-someday', click: 'button[role=tab]:has-text("近いうちに") >> visible=true' },
  { name: 'someday-filter', list: 'seed-someday', click: 'button:has-text("# 旅行") >> visible=true' },
  // 行きやすい月（#733）: 「今月」で絞り込んだところと、詳細の月のチップ
  { name: 'someday-this-month', list: 'seed-someday', click: 'button[aria-pressed]:has-text("今月") >> visible=true' },
  {
    name: 'someday-months-detail',
    list: 'seed-someday',
    click: 'section[aria-label="人生で"] [data-task-row="dream-machu"] button >> nth=0',
  },
  // 夢が 1 件も無いとき（切り替えも夢ボードも出さない、#517）と、入れるときの「☆ 夢」
  { name: 'someday-no-dreams', list: 'seed-someday', noDreams: true },
  { name: 'someday-no-dreams-menu', list: 'seed-someday', noDreams: true, rightClick: '[data-task-row="s21"]' },
  {
    name: 'someday-add-dream',
    list: 'seed-someday',
    noDreams: true,
    typeInto: { selector: 'input[data-quickadd] >> visible=true', text: 'オーロラを見る' },
  },
  // 夢の詳細の「予定にした一歩」（#759）
  {
    name: 'someday-dream-steps',
    list: 'seed-someday',
    extraTasks: [
      (state) => ({
        id: 'step-hsk',
        title: 'HSK の過去問を 1 回分',
        dreamId: 's21',
        scheduledDate: state.tasks.find((x) => x.id === 's7').scheduledDate,
        order: 30,
      }),
    ],
    click: 'section[aria-label="人生で"] [data-task-row="s21"] button >> nth=0',
    scrollTo: '[role=dialog] input[placeholder="次の一歩を予定する"]',
  },
  { name: 'checklist', list: 'seed-shopping' },
  // 行に乗せたとき（PC だけ）。いつかは締切の代わりに「予定する」
  { name: 'todo-hover', view: 'all', hover: 'div.group.cursor-pointer:has-text("ES 書く（第一志望）")' },
  { name: 'checklist-hover', list: 'seed-shopping', hover: '[data-task-row="s24"]' },
  { name: 'someday-hover', list: 'seed-someday', hover: '[data-task-row="s21"]' },
  // 行を右クリックしたときのメニュー（PC だけ。いつか・買い物はリストに合わせた短いメニュー）
  { name: 'todo-menu', view: 'all', desktopOnly: true, rightClick: '[data-task-row="s2"]' },
  // 絞り込みの条件を持って足す（#693）: タグと優先度で絞って書いている所。チップにタグ・優先度が出る
  {
    name: 'todo-add-keeps-filter',
    view: 'all',
    query: '?view=all&tag=%E6%95%B0%E5%AD%A6',
    state: { todoFilterByKey: { 'view:all': { tag: '数学', priority: 'high', estimate: null } } },
    taskPatch: { s1: { tags: ['数学'], priority: 'high' } },
    typeInto: { selector: '[data-quickadd]', text: '線形代数の問題集' },
  },
  // まとめてタグ（#692）: 選んだ行のメニューの「タグ ›」。今あるタグと新しいタグの欄
  {
    name: 'todo-menu-tag',
    view: 'all',
    taskPatch: { s1: { tags: ['数学', '提出'] }, s2: { tags: ['数学'] }, s3: { tags: ['ゼミ'] } },
    steps: [
      { rightClick: '[data-task-row="s2"]', longPress: '[data-task-row="s2"]' },
      { mobileClick: 'button:has-text("操作") >> visible=true' },
      { click: '[role=menu] [role=menuitem]:has-text("タグ") >> visible=true' },
    ],
  },
  { name: 'someday-menu', list: 'seed-someday', rightClick: '[data-task-row="s21"]' },
  // 夢のタイルを押した詳細の … （かなえた・やりたいへ移す・アーカイブ・削除）
  {
    name: 'someday-dream-more',
    list: 'seed-someday',
    click: [
      'section[aria-label="人生で"] [data-task-row] button >> nth=0',
      '[role=dialog] button[aria-label="To-Do のメニュー"] >> visible=true',
    ],
  },
  { name: 'checklist-menu', list: 'seed-shopping', rightClick: '[data-task-row="s24"]' },
  { name: 'checklist-menu-checked', list: 'seed-shopping', rightClick: '[data-task-row="s25"]' },
  // ゴミ箱・アーカイブの行の右クリック（deleted・archived の ID を撮るときだけ消した・しまった状態にする）
  { name: 'trash-menu', view: 'deleted', deleted: ['s20'], rightClick: 'div.group:has-text("就活サイトのプロフィール更新")' },
  { name: 'archive-menu', view: 'archived', archived: ['s20'], rightClick: 'div.group:has-text("就活サイトのプロフィール更新")' },
  // アーカイブ・ゴミ箱で行を押して複数選んだところ（下の選択中のバー）と、選んだ行の右クリック（PC）・「操作」のシート（スマホ）
  {
    name: 'archive-select',
    view: 'archived',
    archived: ['s19', 's20', 's5'],
    steps: [{ click: '[role=option]:has-text("就活サイトのプロフィール更新")' }, { click: '[role=option]:has-text("参考文献を集める")' }],
  },
  {
    name: 'trash-select-menu',
    view: 'deleted',
    deleted: ['s19', 's20', 's5'],
    steps: [
      { click: '[role=option]:has-text("就活サイトのプロフィール更新")' },
      { click: '[role=option]:has-text("参考文献を集める")' },
      { rightClick: '[role=option]:has-text("参考文献を集める")', mobileClick: 'button:has-text("操作") >> visible=true' },
    ],
  },
  // ⌘K の検索パレット（今日の計画の上に出し、画面は替えない。選んだ結果の操作を下の段に）
  {
    name: 'palette',
    view: 'planner',
    desktopOnly: true,
    steps: [{ press: 'ControlOrMeta+k' }, { fill: { selector: '[role=dialog] input[role=combobox]', text: 'ゼミ' } }],
  },
  // 選んだ複数の To-Do の右クリック（PC）・「操作」のシート（スマホ）で「ラベル ›」を開いたところ
  {
    name: 'todo-menu-label',
    view: 'all',
    steps: [
      { click: '[data-task-row="s4"] button[role=checkbox]', longPress: '[data-task-row="s4"]' },
      { click: '[data-task-row="s5"] button[role=checkbox]' },
      { rightClick: '[data-task-row="s5"]', mobileClick: 'button:has-text("操作") >> visible=true' },
      { click: '[role=menu] [role=menuitem]:has-text("ラベル") >> visible=true' },
    ],
  },
  // 完了した To-Do を全リスト分集めた画面（完了した日ごと）
  { name: 'completed', view: 'completed' },
  // 完了済みの絞り込み（リスト・ラベル・期間）と、期間で絞ったところ
  { name: 'completed-filter-menu', view: 'completed', click: TODO_FILTER },
  {
    name: 'completed-filtered',
    view: 'completed',
    click: [TODO_FILTER, '[role=menu] >> text=期間で絞る >> visible=true', '[role=menu] >> text=過去 7 日 >> visible=true'],
  },
  // 消した習慣はゴミ箱の上に、To-Do と並べて出す（#489。`habitsDeleted` はその ID の習慣を消した状態にする）
  { name: 'trash-habit', view: 'deleted', deleted: ['s19', 's20'], habitsDeleted: ['h4'] },
  // 元に戻すトースト（#488 / #490）: 習慣の削除・買い物の「すべて戻す」・予定の繰り返しの曜日を外して消えた回
  {
    name: 'undo-habit-deleted',
    view: 'habits',
    steps: [
      { rightClick: 'li[data-habit-row]:has-text("ジム")', longPress: 'li[data-habit-row]:has-text("ジム")' },
      { click: '[role=menuitem]:has-text("削除") >> visible=true' },
    ],
  },
  {
    name: 'undo-unchecked',
    list: 'seed-shopping',
    doneNow: ['s15', 's16'],
    steps: [{ click: 'button:has-text("すべて戻す") >> visible=true' }],
  },
  {
    name: 'undo-occurrences',
    view: 'calendar',
    desktopOnly: true,
    taskPatch: { s6: { kind: 'event' } },
    steps: [
      { click: '[data-block-id="s6"] >> visible=true' },
      { click: '[role=dialog] button[aria-label="詳細を編集"]' },
      { select: { selector: 'select[id="repeat-s6"] >> visible=true', value: 'weekly' } },
      { click: '[aria-label="繰り返す曜日"] button:has-text("木") >> visible=true' },
      { click: '[aria-label="繰り返す曜日"] button:has-text("木") >> visible=true' },
    ],
  },
  // 保存を止めているときのバナー（#485）: 新しい版のアプリが書いたデータ（`seedVersion`）・読めない保存データ（`rawSeed`）
  { name: 'storage-newer', view: 'planner', seedVersion: 999 },
  { name: 'storage-unreadable', rawSeed: '{"state":{"tasks":[', ignoreErrors: /could not load saved data/ },
  // 本体（boot）を読み込めなかったときの素の画面（#492。`blockRequests` に合う読み込みを失敗させる）
  { name: 'boot-failure', blockRequests: ['**/assets/boot-*.js'], ignoreErrors: /ERR_FAILED|\[boot\]/ },
  // 通知の見出しの下の「アプリを開いている間だけ届きます」（#495。ログインしていないので閉じていると届かない）
  {
    name: 'settings-notifications',
    view: 'settings',
    notificationsGranted: true,
    state: { notificationsEnabled: true },
    scrollTo: '#settings-rhythm',
  },
  // 外側・Esc で閉じたダイアログを開き直すと、書きかけが残っている（#491）
  {
    name: 'labels-draft',
    view: 'settings',
    click: 'button:has-text("ラベルを編集") >> visible=true',
    steps: [
      { fill: { selector: '[role=dialog] input[aria-label="「課題」の週の目安（時間）"]', text: '8' } },
      { fill: { selector: '[role=dialog] input[aria-label="「就活」の週の目安（時間）"]', text: '3' } },
      { press: 'Escape' },
      { wait: 400 },
      { click: 'button:has-text("ラベルを編集") >> visible=true' },
    ],
  },
]

const VIEWPORTS = [
  { name: 'desktop', width: 1440, height: 900 },
  { name: 'mobile', width: 390, height: 844, isMobile: true, hasTouch: true },
]

/**
 * そのタイムゾーンでの「いま」を、ローカル時刻として読める Date にする。
 * 種データは `getFullYear()` などローカル時刻の API で日付を作るので、
 * ブラウザ側と同じ暦日にそろえないと予定・記録が別の日に置かれる。
 */
function nowInTimeZone(timeZone, instant = new Date()) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).formatToParts(instant)
  const get = (t) => Number(parts.find((p) => p.type === t).value)
  return new Date(get('year'), get('month') - 1, get('day'), get('hour') % 24, get('minute'), get('second'))
}

/** TIMEZONE で今日の `at`（'HH:MM'）にあたる実時刻 */
function instantAt(at, timeZone) {
  const now = new Date()
  const local = nowInTimeZone(timeZone, now)
  const [h, m] = at.split(':').map(Number)
  const target = new Date(local)
  target.setHours(h, m, 0, 0)
  return new Date(now.getTime() + (target.getTime() - local.getTime()))
}

function parseArgs(argv) {
  // 時刻を決めないと、撮るたびに「過ぎた予定」「現在線」が動いて見比べられない。既定は昼
  const out = { only: null, themes: ['light', 'dark'], outDir: '.shots', at: DEFAULT_AT }
  for (const a of argv) {
    if (a.startsWith('--only='))
      out.only = a
        .slice(7)
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)
    else if (a === '--dark-only') out.themes = ['dark']
    else if (a === '--light-only') out.themes = ['light']
    else if (a.startsWith('--out=')) out.outDir = a.slice(6)
    else if (a.startsWith('--audit=')) out.audit = a.slice(8)
    else if (a.startsWith('--mobile-size=')) out.mobileSize = a.slice(14).split('x').map(Number)
    else if (a.startsWith('--desktop-size=')) out.desktopSize = a.slice(15).split('x').map(Number)
    else if (a === '--mobile-only') out.widths = 'mobile'
    else if (a.startsWith('--at=')) out.at = a.slice(5) === 'now' ? null : a.slice(5)
  }
  return out
}

function portFreeOn(port, host) {
  return new Promise((resolve) => {
    const s = createServer()
    s.once('error', () => resolve(false))
    s.once('listening', () => s.close(() => resolve(true)))
    s.listen(port, host)
  })
}

/** IPv4・IPv6 のどちらでも空いているポート（Vite は localhost＝::1 で待ち受けることがある） */
async function findFreePort() {
  for (let port = FIRST_PORT; port < FIRST_PORT + 50; port++) {
    if ((await portFreeOn(port, '127.0.0.1')) && (await portFreeOn(port, '::1'))) return port
  }
  throw new Error(`${FIRST_PORT} 以降に空いているポートがありません`)
}

async function waitForServer(url, timeoutMs = 60_000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url)
      if (res.ok) return true
    } catch {
      /* まだ起きていない */
    }
    await new Promise((r) => setTimeout(r, 300))
  }
  return false
}

function run(cmd, args) {
  return new Promise((resolve, reject) => {
    const c = spawn(cmd, args, { cwd: process.cwd(), stdio: 'ignore' })
    c.on('exit', (code) => (code === 0 ? resolve() : reject(new Error(`${cmd} ${args.join(' ')} が失敗しました`))))
    c.on('error', reject)
  })
}

/**
 * 本番ビルドを配信して撮る。dev サーバーだと `import.meta.env.DEV` の
 * 開発者向け表示（Google OAuth の設定手順など）が写り込み、
 * 利用者が見る画面と違ってしまう。
 */
async function startServer() {
  console.log('→ ビルドします')
  await run('npm', ['run', 'build'])
  const port = await findFreePort()
  const baseUrl = `http://localhost:${port}`
  console.log(`→ プレビューサーバーを起動します（${baseUrl}）`)
  const child = spawn('npm', ['run', 'preview', '--', '--port', String(port), '--strictPort'], {
    cwd: process.cwd(),
    stdio: 'ignore',
    detached: false,
  })
  if (!(await waitForServer(baseUrl))) {
    child.kill('SIGTERM')
    throw new Error('プレビューサーバーが起動しませんでした')
  }
  return { child, baseUrl }
}

async function main() {
  const args = parseArgs(process.argv.slice(2))
  const screens = args.only ? SCREENS.filter((s) => args.only.includes(s.name)) : SCREENS
  if (screens.length === 0) {
    throw new Error(`--only に一致する画面がありません。使えるのは: ${SCREENS.map((s) => s.name).join(', ')}`)
  }

  const outDir = path.resolve(process.cwd(), args.outDir)
  await rm(outDir, { recursive: true, force: true })
  await mkdir(outDir, { recursive: true })

  const server = await startServer()
  const browser = await chromium.launch()
  let shot = 0
  const failures = []

  try {
    for (const theme of args.themes) {
      for (const vp of VIEWPORTS) {
        for (const screen of screens) {
          if (args.widths === 'mobile' && !vp.hasTouch) continue
          if (screen.mobileOnly && !vp.hasTouch) continue
          if (screen.desktopOnly && vp.hasTouch) continue
          // 画面ごとに context を作り直す。addInitScript は context に積み上がるので、
          // 使い回すと前の画面の種データが後から上書きしてしまう
          const context = await browser.newContext({
            viewport: {
              width:
                (vp.hasTouch ? (args.mobileSize?.[0] ?? screen.mobileWidth) : (args.desktopSize?.[0] ?? screen.desktopWidth)) || vp.width,
              height: (vp.hasTouch ? args.mobileSize?.[1] : args.desktopSize?.[1]) || vp.height,
            },
            isMobile: vp.isMobile ?? false,
            hasTouch: vp.hasTouch ?? false,
            // 2x は文字が読みやすい反面、固定サイドバーの左端に描画の切れ端が
            // 残ることがある（アプリ側の不具合ではない）。気になるときは 1 にする
            deviceScaleFactor: 2,
            colorScheme: theme,
            locale: 'ja-JP',
            timezoneId: TIMEZONE,
            // 時刻で構図が動く画面（タイムラインの現在線）を落ち着かせる
            reducedMotion: 'reduce',
            ...(screen.iosSafari ? { userAgent: IOS_SAFARI_UA } : {}),
          })
          // 通知を許可した状態で開く（`notificationsGranted`。ヘッドレスの Chromium は許可しても denied のままなので、値を差し替える）
          if (screen.notificationsGranted)
            await context.addInitScript(() => {
              if ('Notification' in window) Object.defineProperty(Notification, 'permission', { get: () => 'granted' })
            })
          // iPhone の Safari はホーム画面に追加するまで Notification が無い
          if (screen.iosSafari) await context.addInitScript(() => delete window.Notification)

          const at = screen.at ?? args.at
          const instant = at ? instantAt(at, TIMEZONE) : new Date()
          // 朝 4 時までは前の日の種を置く（夜中の画面で、前の日の続きをしている様子を撮るため。アプリの「今日」は 0:00 で変わる）
          const seedNow = nowInTimeZone(TIMEZONE, instant)
          // 完了・作成・更新の時刻は撮る瞬間で付ける（seedNow は壁時計なので ISO にするとホストとのずれの分だけ先になる）
          const seedInstant = new Date(instant)
          if (seedNow.getHours() < 4) {
            seedNow.setDate(seedNow.getDate() - 1)
            seedInstant.setTime(seedInstant.getTime() - 24 * 60 * 60 * 1000)
          }
          const seed = buildSeedState({ theme, now: seedNow, instant: seedInstant })
          // 手の中の `__YESTERDAY__` は種データの昨日の日付キー
          const y = new Date(seedNow)
          y.setDate(y.getDate() - 1)
          const yesterdayKey = `${y.getFullYear()}-${String(y.getMonth() + 1).padStart(2, '0')}-${String(y.getDate()).padStart(2, '0')}`
          const sel = (x) => x.replace('__YESTERDAY__', yesterdayKey)
          // selectView と同じく、ビューを開くときはリストの選択を外す
          if (screen.view) {
            seed.state.selectedView = screen.view
            seed.state.selectedListId = null
          }
          if (screen.allDone) {
            for (const x of seed.state.tasks) if (!['seed-someday', 'seed-shopping'].includes(x.listId)) x.completed = true
          }
          if (screen.extraTimeZones) {
            seed.state.extraTimeZones = [
              { tz: 'Europe/London', label: 'ロンドンの友達（大学）' },
              { tz: 'America/New_York', label: '' },
            ]
          }
          if (screen.calendarMode) seed.state.calendarMode = screen.calendarMode
          if (screen.weekStartsOn !== undefined) seed.state.weekStartsOn = screen.weekStartsOn
          if (screen.state) Object.assign(seed.state, screen.state)
          if (screen.moreHabits) {
            const base = {
              endTime: null,
              createdAt: new Date(seedInstant.getTime() - 30 * 864e5).toISOString(),
              updatedAt: seedInstant.toISOString(),
              archivedAt: null,
            }
            const ago = (n) => dayKeyOf(new Date(seedNow.getFullYear(), seedNow.getMonth(), seedNow.getDate() - n))
            seed.state.habits.push(
              {
                ...base,
                id: 'hm1',
                title: '水を 2L 飲む',
                color: '#039BE5',
                timeMode: 'none',
                startTime: null,
                frequency: { type: 'daily' },
                completedDates: [ago(1), ago(2), ago(4)],
              },
              {
                ...base,
                id: 'hm2',
                title: '読書 30 分',
                color: '#8E24AA',
                timeMode: 'fixed',
                startTime: '22:30',
                frequency: { type: 'daily' },
                completedDates: [ago(1), ago(3)],
              },
              {
                ...base,
                id: 'hm3',
                title: 'SPI の問題集',
                color: '#F6BF26',
                timeMode: 'none',
                startTime: null,
                frequency: { type: 'weekly', weekdays: [1, 2, 3, 4, 5] },
                completedDates: [ago(1), ago(2)],
              },
              {
                ...base,
                id: 'hm4',
                title: 'ランニング',
                color: '#0B8043',
                timeMode: 'fixed',
                startTime: '06:30',
                frequency: { type: 'weekly', weekdays: [2, 4, 6] },
                completedDates: [ago(1)],
              },
            )
          }
          if (screen.skipped) {
            // やらなかった予定（#528）: 昨日の gym（時刻あり）と今日の 1 限（もう過ぎた時刻）。どちらも時間が過ぎてから消した Google の予定
            const tKey = dayKeyOf(seedNow)
            const iso = (key, hm) => `${key}T${hm}:00+09:00`
            const skipped = (id, summary, key, start, end) => ({
              id,
              summary,
              start: iso(key, start),
              end: iso(key, end),
              startTime: start,
              endTime: end,
              date: key,
              isAllDay: false,
              baseColor: '#039BE5',
              skippedAt: seedInstant.toISOString(),
            })
            seed.state.skippedEvents = [
              skipped('sk-gym', 'gym', yesterdayKey, '18:00', '19:30'),
              skipped('sk-class', '英語コミュニケーション', tKey, '09:00', '10:30'),
            ]
          }
          if (screen.timer) {
            const ms = instant.getTime()
            const { title, tags = [], startedAgo, endsIn, taskId = null } = screen.timer
            seed.state.activeTimer = {
              taskTitle: title,
              startedAt: new Date(ms - startedAgo * 60_000).toISOString(),
              tags,
              taskId,
              color: null,
              ...(endsIn != null ? { endsAt: new Date(ms + endsIn * 60_000).toISOString() } : {}),
            }
          }
          if (screen.insightHistory) addInsightHistory(seed.state, { now: seedNow, instant: seedInstant })
          if (screen.manyAllDay) {
            const base = seed.state.tasks.find((x) => x.id === 's7')
            const titles = ['ES を出す', '履歴書の写真', 'Week 2 課題', '出席フォーム', 'OB 訪問のお礼', '教科書を買う', 'シフト提出']
            titles.forEach((title, i) =>
              seed.state.tasks.push({ ...base, id: `many-${i}`, title, startTime: null, endTime: null, completed: i < 2, order: 100 + i }),
            )
          }
          if (screen.noDreams) {
            // 夢の一歩（子）があると前の版のデータとして夢に戻るので、一歩ごと外す
            const roots = new Set(seed.state.tasks.filter((x) => x.somedayTier).map((x) => x.id))
            seed.state.tasks = seed.state.tasks.filter((x) => !roots.has(x.parentId) && !x.dreamId)
            for (const x of seed.state.tasks) delete x.somedayTier
          }
          // Canvas・Moodle の課題など、種データに足す To-Do（無い項目は種データの最初の To-Do から）
          // 関数なら種データから作る（今日の日付を使うときなど）
          for (const extra of screen.extraTasks ?? [])
            seed.state.tasks.push({ ...seed.state.tasks[0], ...BLANK_TASK, ...(typeof extra === 'function' ? extra(seed.state) : extra) })
          for (const x of seed.state.tasks) {
            if (screen.deleted?.includes(x.id)) x.deletedAt = seedInstant.toISOString()
            if (screen.archived?.includes(x.id)) x.archivedAt = seedInstant.toISOString()
            if (screen.estimates?.[x.id] != null) x.estimateMinutes = screen.estimates[x.id]
            // 値は関数でもよい（その To-Do から作る。置いた日を締切にするなど）
            const patch = screen.taskPatch?.[x.id]
            if (patch) Object.assign(x, typeof patch === 'function' ? patch(x) : patch)
            if (screen.doneNow?.includes(x.id)) {
              x.completed = true
              x.completedAt = seedInstant.toISOString()
            }
          }
          for (const h of seed.state.habits) {
            if (screen.habitsDeleted?.includes(h.id)) h.deletedAt = seedInstant.toISOString()
          }
          if (screen.seedVersion !== undefined) seed.version = screen.seedVersion
          if (screen.list) {
            seed.state.selectedView = null
            seed.state.selectedListId = screen.list
          }
          // アプリが動き出す前に仕込む。goto してから書くと、起動した store が
          // 作りたての state を先に保存してしまい、種データが上書きされる
          await context.addInitScript(
            ([key, value, lang]) => {
              try {
                if (value) window.localStorage.setItem(key, value)
                window.localStorage.setItem('chronograma-lang', lang)
              } catch {
                /* 読めない環境ではそのまま進む */
              }
            },
            // fresh: データは入れず、開く画面だけ決める（はじめの案内などは新しい人と同じに出る）
            [
              PERSIST_KEY,
              screen.rawSeed !== undefined
                ? screen.rawSeed
                : screen.fresh
                  ? screen.view
                    ? JSON.stringify({ state: { selectedView: screen.view, selectedListId: null }, version: seed.version })
                    : null
                  : JSON.stringify(seed),
              screen.lang ?? 'ja',
            ],
          )

          const page = await context.newPage()
          for (const pattern of screen.blockRequests ?? []) await page.route(pattern, (route) => route.abort())
          if (at) await page.clock.setFixedTime(instant)
          const consoleErrors = []
          page.on('console', (m) => {
            if (m.type() === 'error') consoleErrors.push(m.text())
          })
          page.on('pageerror', (e) => consoleErrors.push(String(e.message ?? e)))

          try {
            await page.goto(server.baseUrl + (screen.query ?? ''), { waitUntil: 'networkidle' })
            // Zustand の復元とフォントの反映を待つ
            await page.waitForTimeout(600)
            if (screen.mobileClick && vp.hasTouch) {
              // スマホ幅だけ先に押すもの（ナビのドロワーを開く、など）
              await page.click(screen.mobileClick)
              await page.waitForTimeout(300)
            }
            if (screen.click) {
              // 配列なら順に押す（フォームを開いてから中の選択肢を押す、など）。clickAt は最初の 1 つだけ
              const clicks = Array.isArray(screen.click) ? screen.click : [screen.click]
              for (const [i, sel] of clicks.entries()) {
                await page.click(sel, i === 0 && screen.clickAt ? { position: screen.clickAt } : undefined)
                // 開く動き・読み込みを待つ
                await page.waitForTimeout(600)
              }
            }
            if (screen.typeInto) {
              // 欄に書く（`text`）。そのあと `thenClick` を順に押す（書いてから出るチップを開く、など）
              await page.locator(screen.typeInto.selector).first().fill(screen.typeInto.text)
              await page.waitForTimeout(300)
              for (const sel of screen.thenClick ?? []) {
                await page.click(sel)
                await page.waitForTimeout(300)
              }
            }
            if (screen.swipeRight && vp.hasTouch) {
              // 画面の中ほど（y = 高さの半分）を指で右へ払う。左端は OS の「戻る」なので、内側から始める
              const cdp = await page.context().newCDPSession(page)
              const y = vp.height / 2
              const touch = (type, x) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] })
              await touch('touchStart', 80)
              for (let x = 100; x <= 260; x += 20) await touch('touchMove', x)
              await touch('touchEnd', 260)
              await page.waitForTimeout(400)
            }
            if (screen.swipeRowLeft && vp.hasTouch) {
              // 行を指で左へ少し払い、ボタン（明日へ・削除）を出して止めた状態
              const box = await page.locator(screen.swipeRowLeft).first().boundingBox()
              if (box) {
                const cdp = await page.context().newCDPSession(page)
                const y = box.y + box.height / 2
                const x0 = box.x + box.width - 40
                const touch = (type, x) =>
                  cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] })
                await touch('touchStart', x0)
                for (let d = 10; d <= 110; d += 10) await touch('touchMove', x0 - d)
                await touch('touchEnd', x0 - 110)
                await page.waitForTimeout(400)
              }
            }
            if (screen.hover && !vp.hasTouch) {
              // マウスを乗せたときのヒント（TooltipHost は 0.5 秒後に出す）
              await page.hover(screen.hover)
              await page.waitForTimeout(800)
            }

            if (screen.rightClick && !vp.hasTouch) {
              await page.click(screen.rightClick, { button: 'right' })
              await page.waitForTimeout(300)
            }

            // 順に行う操作（`steps`）。1 つの手に PC 用（click / rightClick）と、スマホで代わりにする操作（longPress / mobileClick）を書ける
            for (const step of screen.steps ?? []) {
              if (vp.hasTouch && step.longPress) {
                // 指で長押し（行を浮かせて選択に入れる）
                const box = await page.locator(step.longPress).first().boundingBox()
                const cdp = await page.context().newCDPSession(page)
                const point = { x: box.x + box.width / 2, y: box.y + box.height / 2 }
                await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [point] })
                await page.waitForTimeout(700)
                await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
              } else if (vp.hasTouch && step.mobileClick) {
                await page.click(sel(step.mobileClick))
              } else if (step.rightClick && !vp.hasTouch) {
                await page.click(step.rightClick, { button: 'right' })
              } else if (step.click) {
                // `modifiers`（['Shift'] など）を押しながら押す
                await page.click(step.click, step.modifiers ? { modifiers: step.modifiers } : undefined)
              } else if (step.hover && !vp.hasTouch) {
                // マウスを乗せる（ヒントが出るまで待つ。PC 幅だけ）
                await page.hover(step.hover)
                await page.waitForTimeout(800)
              } else if (step.scrollToEnd) {
                // その要素を、スクロールする枠の下の端まで送る（画面の下で開いた面を撮る）
                await page
                  .locator(step.scrollToEnd)
                  .first()
                  .evaluate((el) => el.scrollIntoView({ block: 'end' }))
                await page.waitForTimeout(200)
              } else if (step.wait) {
                // 待つ（ミリ秒。閉じる動きが終わるまでなど）
                await page.waitForTimeout(step.wait)
              } else if (step.press) {
                // キーを押す（⌘K など。'ControlOrMeta+k'）
                await page.keyboard.press(step.press)
              } else if (step.fill) {
                await page.locator(step.fill.selector).first().fill(step.fill.text)
              } else if (step.select) {
                // 選択肢を選ぶ（<select>）
                await page.locator(step.select.selector).first().selectOption(step.select.value)
              } else if (step.dragTime) {
                // 今日の列の空きを時刻でドラッグする（左の予定の側。`from` / `to` は 'HH:MM'）
                const col = page.locator(`[data-datekey="${dayKeyOf(seedNow)}"] >> visible=true`).first()
                const y = (hm) => (Number(hm.slice(0, 2)) * 60 + Number(hm.slice(3))) / 60
                const hourPx = (await col.evaluate((el) => el.clientHeight)) / 24
                await col.evaluate(
                  (el, top) => {
                    for (let p = el.parentElement; p; p = p.parentElement) {
                      if (p.scrollHeight > p.clientHeight + 1 && getComputedStyle(p).overflowY !== 'visible') {
                        p.scrollTop = top
                        return
                      }
                    }
                  },
                  y(step.dragTime.from) * hourPx - 160,
                )
                await page.waitForTimeout(200)
                const box = await col.boundingBox()
                const x = box.x + box.width / 4
                await page.mouse.move(x, box.y + y(step.dragTime.from) * hourPx + 2)
                await page.mouse.down()
                await page.mouse.move(x, box.y + y(step.dragTime.to) * hourPx - 2, { steps: 8 })
                await page.mouse.up()
              } else if (step.upload) {
                // ファイルを選んだことにする（隠れた input に直接渡す）
                const { selector, name, text } = step.upload
                await page.setInputFiles(selector, { name, mimeType: 'text/csv', buffer: Buffer.from(text) })
              }
              await page.waitForTimeout(300)
            }

            if (screen.scrollTo) {
              await page.locator(screen.scrollTo).scrollIntoViewIfNeeded()
              await page.evaluate((sel) => document.querySelector(sel)?.scrollIntoView({ block: 'start' }), screen.scrollTo)
              await page.waitForTimeout(200)
            }

            if (screen.scrollToBottom) {
              // 内側のペインがスクロールするので、スクロールできる要素をすべて下まで送る
              await page.evaluate(() => {
                for (const el of document.querySelectorAll('*')) {
                  if (el.scrollHeight > el.clientHeight + 1 && getComputedStyle(el).overflowY !== 'visible') el.scrollTop = el.scrollHeight
                }
              })
              await page.waitForTimeout(200)
            }

            // 浮かせて出す面が画面からはみ出していないか（スクロールもタップもできない所に出していないか。#650）
            const audit = await auditPage(page, vp.hasTouch ?? false)
            if (audit.offscreen.length > 0)
              failures.push(`${screen.name}/${vp.name}/${theme}: 画面からはみ出した面 ${audit.offscreen.join(' / ')}`)
            if (args.audit) await appendFile(args.audit, `${JSON.stringify({ screen: screen.name, vp: vp.name, theme, ...audit })}\n`)

            const file = path.join(outDir, `${screen.name}-${vp.name}-${theme}.png`)
            // アプリは body が overflow:hidden で、スクロールするのは内側のペイン。
            // fullPage を使うと固定サイドバーが縦に継ぎ足されて見た目が壊れるので使わない
            await page.screenshot({ path: file })
            shot++
            const errs = consoleErrors.filter(
              // Supabase 未設定・SW 未登録はローカル撮影では当然出るので無視
              // `ignoreErrors` はその画面でわざと起こしたエラー（読めない保存データ・読み込めない本体）
              (e) => !/supabase|service ?worker|manifest|favicon|VAPID/i.test(e) && !(screen.ignoreErrors && screen.ignoreErrors.test(e)),
            )
            const mark = errs.length > 0 ? ` ⚠ console: ${errs[0].slice(0, 80)}` : ''
            if (errs.length > 0) failures.push(`${screen.name}/${vp.name}/${theme}: ${errs[0]}`)
            console.log(`  ✓ ${path.basename(file)}${mark}`)
          } catch (err) {
            failures.push(`${screen.name}/${vp.name}/${theme}: ${err.message}`)
            console.log(`  ✗ ${screen.name}-${vp.name}-${theme}: ${err.message}`)
          } finally {
            await page.close()
            await context.close()
          }
        }
      }
    }
  } finally {
    await browser.close()
    server.child.kill('SIGTERM')
    console.log('→ サーバーを止めました')
  }

  console.log(`\n${shot} 枚を ${path.relative(process.cwd(), outDir)}/ に保存しました`)
  if (failures.length > 0) {
    console.log(`\n気になった点 (${failures.length}):`)
    for (const f of failures) console.log(`  - ${f}`)
    process.exitCode = 1
  }
}

main().catch((e) => {
  console.error(e.message)
  process.exit(1)
})
