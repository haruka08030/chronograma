/**
 * 撮影用の種データ。
 *
 * 画面の見た目を確かめるのが目的なので、空っぽでは意味がない。
 * 想定ユーザー（学生・就活生）の使い方に合わせて、課題 / ES / バイト / ジムを置く。
 * 日付は撮影日を基準に組み立てて、「今日」「期限切れ」「近日中」が毎回同じ構図になるようにする。
 */

const PERSIST_KEY = 'chronograma-storage'
/** `taskStore.ts` の persist version と合わせる。古いと migrate が走って構図が変わる */
const PERSIST_VERSION = 40

const INBOX_ID = '__inbox__'
const SOMEDAY_ID = 'seed-someday'
const SHOPPING_ID = 'seed-shopping'

const p2 = (n) => String(n).padStart(2, '0')
const dayKey = (d) => `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`
const shift = (base, days) => {
  const d = new Date(base)
  d.setDate(d.getDate() + days)
  return d
}

function task(fields, stamp) {
  const iso = stamp.toISOString()
  return {
    id: fields.id,
    title: fields.title,
    description: fields.description ?? '',
    completed: fields.completed ?? false,
    completedAt: fields.completed ? iso : null,
    createdAt: iso,
    updatedAt: iso,
    order: fields.order ?? 0,
    listId: fields.listId ?? INBOX_ID,
    sectionId: fields.sectionId ?? null,
    parentId: fields.parentId ?? null,
    dueDate: fields.dueDate ?? null,
    dueTime: fields.dueTime ?? null,
    scheduledDate: fields.scheduledDate ?? null,
    endDate: fields.endDate ?? null,
    startTime: fields.startTime ?? null,
    endTime: fields.endTime ?? null,
    location: null,
    color: fields.color ?? null,
    priority: fields.priority ?? 'none',
    tags: fields.tags ?? [],
    recurrence: fields.recurrence ?? null,
    kind: fields.kind ?? 'todo',
    carriedDays: fields.carriedDays ?? 0,
    habitId: null,
    estimateMinutes: fields.estimateMinutes ?? null,
    sourceTaskId: fields.sourceTaskId ?? null,
    ...(fields.movedPlans ? { movedPlans: fields.movedPlans } : {}),
    ...(fields.somedayTier ? { somedayTier: fields.somedayTier } : {}),
    ...(fields.somedayMonths ? { somedayMonths: fields.somedayMonths } : {}),
    archivedAt: null,
    deletedAt: fields.deletedAt ?? null,
  }
}

/**
 * 撮影用の state を作る。`theme` は 'light' | 'dark'。
 * `now` は撮るタイムゾーンの壁時計をローカル時刻として読める Date（日付の構図はこれで作る）。
 * `instant` は撮る瞬間そのもの（完了・作成・更新の時刻に使う）。`now` を ISO にすると
 * ホストと撮るタイムゾーンのずれの分だけ先の時刻になり、完了したタスクがカレンダーの明日に出る。
 */
export function buildSeedState({ theme = 'light', now = new Date(), instant = now } = {}) {
  const thisMonth = now.getMonth() + 1
  const nextMonth = (thisMonth % 12) + 1
  const today = dayKey(now)
  const yesterday = dayKey(shift(now, -1))
  const inTwoDays = dayKey(shift(now, 2))

  const tasks = [
    // 期限切れ（赤）と今日（オレンジ）が並ぶように置く
    task(
      { id: 's1', title: '統計学レポート 提出', dueDate: yesterday, priority: 'high', order: 0, color: '#33B679', tags: ['レポート'] },
      instant,
    ),
    // メモ（長い URL を短く出すか、編集で欄が伸びるか）
    task(
      {
        id: 's2',
        title: 'ES 書く（第一志望）',
        dueDate: today,
        dueTime: '18:00',
        priority: 'high',
        order: 1,
        color: '#F6BF26',
        description:
          '志望動機 400 字・ガクチカ 600 字\n下書き: https://docs.google.com/document/d/1AbCdEfGhIjKlMnOpQrStUvWxYz/edit?usp=sharing\n先輩の ES を参考にする\n提出はマイページから（18:00 締切）\n出す前に誤字を見直す',
      },
      instant,
    ),
    // 曜日つきの毎週（月・木）。詳細の曜日のピルを撮る
    task(
      {
        id: 's3',
        title: 'バイトのシフト提出',
        dueDate: today,
        order: 2,
        color: '#7986CB',
        recurrence: { type: 'weekly', interval: 1, weekdays: [1, 4] },
      },
      instant,
    ),
    task({ id: 's4', title: 'TOEIC 申し込み', dueDate: inTwoDays, order: 3, color: '#F6BF26' }, instant),
    task({ id: 's5', title: '研究室のゼミ資料を読む', order: 4, tags: ['ゼミ'] }, instant),
    // 予定（タイムラインに出る薄い枠）
    task(
      {
        id: 's6',
        title: 'ゼミ',
        scheduledDate: today,
        startTime: '15:00',
        endTime: '16:30',
        order: 5,
        description: '3 章の発表（15 分）\nスライド: https://www.canva.com/design/DAGabcdefgh/view',
      },
      instant,
    ),
    task(
      { id: 's7', title: '英語のプレゼン準備', scheduledDate: today, startTime: '19:00', endTime: '20:00', order: 6, carriedDays: 2 },
      instant,
    ),
    // 記録（色が付く主役）。完了済みのタイムログ
    task(
      {
        id: 's8',
        title: '課題（確率論）',
        dueDate: today,
        startTime: '10:00',
        endTime: '11:30',
        kind: 'log',
        completed: true,
        order: 7,
        tags: ['課題'],
        // ▶ で始めた記録（元の To-Do を覚えている）。統計の「見積もりと記録」に出る
        sourceTaskId: 's60',
      },
      instant,
    ),
    task(
      {
        id: 's9',
        title: '授業',
        dueDate: today,
        startTime: '13:00',
        endTime: '14:30',
        kind: 'log',
        completed: true,
        order: 8,
        tags: ['授業'],
      },
      instant,
    ),
    task(
      {
        id: 's10',
        title: '睡眠',
        dueDate: yesterday,
        endDate: today,
        startTime: '23:30',
        endTime: '07:00',
        kind: 'sleep',
        completed: true,
        order: 9,
        tags: ['睡眠'],
      },
      instant,
    ),
    // ラベルなしの記録（夕方の「ラベルなしの記録 N 件」を出す）
    task(
      {
        id: 's17',
        title: '昼ごはん',
        dueDate: today,
        startTime: '12:00',
        endTime: '12:45',
        kind: 'log',
        completed: true,
        order: 12,
        tags: [],
      },
      instant,
    ),
    task(
      {
        id: 's18',
        title: 'メール返信',
        dueDate: today,
        startTime: '16:45',
        endTime: '17:15',
        kind: 'log',
        completed: true,
        order: 13,
        tags: [],
        color: '#F6BF26',
      },
      instant,
    ),
    // 短い記録・予定（タイムラインのカードが実際の分数どおりの高さになるか: 5・10・15 分）
    task(
      {
        id: 's40',
        title: '出欠連絡',
        dueDate: today,
        startTime: '11:30',
        endTime: '11:35',
        kind: 'log',
        completed: true,
        order: 14,
        tags: [],
      },
      instant,
    ),
    task(
      {
        id: 's41',
        title: '移動',
        dueDate: today,
        startTime: '11:45',
        endTime: '11:55',
        kind: 'log',
        completed: true,
        order: 15,
        tags: [],
        color: '#33B679',
      },
      instant,
    ),
    task({ id: 's42', title: '出席登録', scheduledDate: today, startTime: '14:30', endTime: '14:45', order: 16 }, instant),
    // 完了したタスク（統計の数字を埋める）
    // 見積もり 1 時間で始めて 1 時間半かかった To-Do（記録 s8 が ▶ で結び付いている）
    task({ id: 's60', title: '確率論の課題', completed: true, dueDate: today, estimateMinutes: 60, order: 17 }, instant),
    task({ id: 's11', title: '履修登録', completed: true, dueDate: yesterday, order: 10 }, instant),
    task({ id: 's12', title: '健康診断の予約', completed: true, dueDate: yesterday, order: 11 }, instant),
    // 企業を親にして、選考の締切を子に置く（#308: 今日の計画の締切間近に親の名前つきで出て、親の行に次の締切）
    task({ id: 's90', title: 'B 商事', order: 12 }, instant),
    task({ id: 's91', title: 'ES 提出', parentId: 's90', dueDate: inTwoDays, estimateMinutes: 180, order: 0 }, instant),
    task({ id: 's92', title: '一次面接', parentId: 's90', scheduledDate: inTwoDays, dueDate: dayKey(shift(now, 6)), order: 1 }, instant),
    // いつか（Wish）と買い物（チェックリスト）は別リスト
    // 行きやすい月（#733）: 今月と来月・今月だけ・春だけ。月を持たない行もある
    task(
      {
        id: 's13',
        title: '北海道に行く',
        listId: SOMEDAY_ID,
        sectionId: 'seed-travel',
        order: 0,
        somedayMonths: [thisMonth, nextMonth].sort((a, b) => a - b),
      },
      instant,
    ),
    task({ id: 's14', title: '『人を動かす』を読む', listId: SOMEDAY_ID, order: 1 }, instant),
    task({ id: 's17', title: 'イルミネーションを見に行く', listId: SOMEDAY_ID, order: 5, somedayMonths: [thisMonth] }, instant),
    task({ id: 's18', title: 'お花見', listId: SOMEDAY_ID, sectionId: 'seed-travel', order: 6, somedayMonths: [3, 4] }, instant),
    // 下に置いた子（目標の下の一歩、メニューの下の材料）
    // 一歩を置いた夢（いつかの上の段、#221）
    task({ id: 's21', title: '中国語', listId: SOMEDAY_ID, order: 2, somedayTier: 'dream' }, instant),
    task({ id: 's22', title: 'HSK 4 級に合格', listId: SOMEDAY_ID, parentId: 's21', order: 0 }, instant),
    task({ id: 's23', title: '単語帳を 1 冊終える', listId: SOMEDAY_ID, parentId: 's21', order: 1, completed: true }, instant),
    // 一歩の無い夢は夢の段の行（セクションごと、#434）
    task(
      {
        id: 'dream-machu',
        title: 'マチュピチュに行く',
        listId: SOMEDAY_ID,
        sectionId: 'seed-travel',
        order: 3,
        somedayTier: 'dream',
        somedayMonths: [5, 6, 7, 8, 9],
      },
      instant,
    ),
    task({ id: 'dream-marathon', title: 'フルマラソンを完走する', listId: SOMEDAY_ID, order: 4, somedayTier: 'dream' }, instant),
    task({ id: 's15', title: '牛乳', listId: SHOPPING_ID, order: 0 }, instant),
    task({ id: 's16', title: 'シャンプー', listId: SHOPPING_ID, order: 1 }, instant),
    task({ id: 's24', title: 'カレー', listId: SHOPPING_ID, order: 2 }, instant),
    task({ id: 's25', title: '玉ねぎ', listId: SHOPPING_ID, parentId: 's24', order: 0, completed: true }, instant),
    task({ id: 's26', title: 'にんじん', listId: SHOPPING_ID, parentId: 's24', order: 1 }, instant),
    task({ id: 's27', title: '豚こま', listId: SHOPPING_ID, parentId: 's24', order: 2 }, instant),
    // 前の日の予定と記録（終わった日の週カレンダーで、予定と記録を見分けられるか）
    task(
      {
        id: 's50',
        title: '2 限 授業',
        scheduledDate: yesterday,
        startTime: '10:40',
        endTime: '12:10',
        completed: true,
        color: '#33B679',
        order: 20,
        estimateMinutes: 90,
      },
      // 前の日のうちに終えた（今日の時刻で終えると、前の日の予定の枠から外れて「後日に回した」に入る）
      shift(instant, -1),
    ),
    task(
      {
        id: 's51',
        title: '2 限 授業',
        dueDate: yesterday,
        startTime: '10:40',
        endTime: '12:10',
        kind: 'log',
        completed: true,
        order: 21,
        sourceTaskId: 's50',
        tags: ['授業'],
      },
      instant,
    ),
    task(
      { id: 's52', title: 'ES 下書き', scheduledDate: yesterday, startTime: '14:00', endTime: '16:00', color: '#F6BF26', order: 22 },
      instant,
    ),
    task(
      {
        id: 's53',
        title: 'ES 下書き',
        dueDate: yesterday,
        startTime: '14:30',
        endTime: '15:15',
        kind: 'log',
        completed: true,
        order: 23,
        tags: ['就活'],
      },
      instant,
    ),
    task({ id: 's54', title: 'バイト', scheduledDate: yesterday, startTime: '18:00', endTime: '21:00', order: 24 }, instant),
    // 昨日の 10:00 に予定していて、明日へ移したレポート（過ぎた日に控えが出る、#158）
    task(
      {
        id: 's56',
        title: '統計のレポート',
        scheduledDate: dayKey(shift(now, 1)),
        startTime: '16:00',
        endTime: '17:30',
        order: 26,
        movedPlans: [{ date: yesterday, startTime: '16:00', endTime: '17:30', to: dayKey(shift(now, 1)) }],
      },
      instant,
    ),
    // 今日の 10:00 に始まってから 16:30 へずらした予定と、始まってから消した予定（元の位置に跡が出る、#682）
    task(
      {
        id: 's70',
        title: '図書館で勉強',
        kind: 'event',
        scheduledDate: today,
        startTime: '16:30',
        endTime: '18:00',
        order: 30,
        movedPlans: [{ date: today, startTime: '10:00', endTime: '11:30', to: today }],
      },
      instant,
    ),
    task(
      {
        id: 's71',
        title: '面談',
        kind: 'event',
        scheduledDate: today,
        startTime: '11:30',
        endTime: '12:30',
        order: 31,
        deletedAt: instant.toISOString(),
      },
      instant,
    ),
    // 昨日に置いて今日終えた（過ぎた日の「後日に回した」、#522）
    task({ id: 's57', title: 'ゼミの発表資料', scheduledDate: yesterday, completed: true, order: 27 }, instant),
    task(
      {
        id: 's55',
        title: 'バイト',
        dueDate: yesterday,
        startTime: '18:00',
        endTime: '21:00',
        kind: 'log',
        completed: true,
        order: 25,
        tags: [],
      },
      instant,
    ),
    // やり残し（前の日に置いて終わっていない。今日の計画の「やり残し N 件」に出る）
    task({ id: 's19', title: '参考文献を集める', scheduledDate: yesterday, order: 14, carriedDays: 2, tags: ['レポート'] }, instant),
    // 先週より前・前の月の記録（月のふりかえりの日のマスと、前の月との差が見えるように。#304）
    ...[
      [-5, '企業研究', '13:00', '15:30', '就活'],
      [-12, 'レポート', '10:00', '12:00', '課題'],
      [-16, '面接対策', '19:00', '20:30', '就活'],
      [-20, '2 限 授業', '10:40', '12:10', '授業'],
      [-31, '説明会', '14:00', '16:00', '就活'],
      [-34, 'レポート', '13:00', '16:00', '課題'],
      [-36, '2 限 授業', '10:40', '12:10', '授業'],
    ].map(([days, title, startTime, endTime, tag], i) =>
      task(
        {
          id: `p${i}`,
          title,
          dueDate: dayKey(shift(now, days)),
          startTime,
          endTime,
          kind: 'log',
          completed: true,
          order: 40 + i,
          tags: [tag],
        },
        instant,
      ),
    ),
    task({ id: 's20', title: '就活サイトのプロフィール更新', scheduledDate: dayKey(shift(now, -2)), order: 15 }, instant),
    // ルーティン「お風呂」（21:00〜）の記録。詳細のいつもの時間からのずれ（#601）
    ...[
      [-1, '21:30', '22:00'],
      [-2, '21:20', '21:50'],
      [-4, '21:05', '21:35'],
    ].map(([days, startTime, endTime], i) =>
      task(
        {
          id: `bath${i}`,
          title: 'お風呂',
          dueDate: dayKey(shift(now, days)),
          startTime,
          endTime,
          kind: 'log',
          completed: true,
          order: 90 + i,
        },
        instant,
      ),
    ),
  ]

  const habits = [
    {
      id: 'h1',
      title: '朝に 10 分ストレッチ',
      color: '#7986CB',
      timeMode: 'fixed',
      startTime: '07:30',
      endTime: null,
      frequency: { type: 'daily' },
      createdAt: shift(instant, -30).toISOString(),
      updatedAt: instant.toISOString(),
      completedDates: [yesterday, dayKey(shift(now, -2)), dayKey(shift(now, -3))],
      archivedAt: null,
    },
    {
      id: 'h2',
      title: '単語アプリ',
      color: '#33B679',
      timeMode: 'none',
      startTime: null,
      endTime: null,
      frequency: { type: 'weekly', weekdays: [1, 3, 5] },
      createdAt: shift(instant, -30).toISOString(),
      updatedAt: instant.toISOString(),
      completedDates: [yesterday],
      archivedAt: null,
      // 時間の目標（1 回 20 分以上。#293）
      goalMinutes: 20,
    },
    // 週に◯回の習慣（曜日は決めない。回数を満たした週は「今週は達成」）
    {
      id: 'h4',
      title: 'ジム',
      color: '#F4511E',
      timeMode: 'none',
      startTime: null,
      endTime: null,
      frequency: { type: 'timesPerWeek', count: 2 },
      createdAt: shift(instant, -30).toISOString(),
      updatedAt: instant.toISOString(),
      completedDates: [yesterday, dayKey(shift(now, -7)), dayKey(shift(now, -9))],
      archivedAt: null,
    },
    // ルーティン（毎日の予定のプリセット。タイムラインに枠が出るだけで、今日の計画の行・連続・達成率には出ない。#601）
    {
      id: 'r1',
      title: '昼ご飯',
      color: '#8E24AA',
      timeMode: 'range',
      startTime: '12:10',
      endTime: '13:00',
      frequency: { type: 'daily' },
      createdAt: shift(instant, -30).toISOString(),
      updatedAt: instant.toISOString(),
      completedDates: [],
      archivedAt: null,
      kind: 'routine',
    },
    {
      id: 'r2',
      title: 'お風呂',
      color: '#039BE5',
      timeMode: 'range',
      startTime: '21:00',
      endTime: '21:30',
      frequency: { type: 'daily' },
      createdAt: shift(instant, -30).toISOString(),
      updatedAt: instant.toISOString(),
      completedDates: [],
      archivedAt: null,
      kind: 'routine',
    },
    // アーカイブした習慣（習慣の画面の下の「アーカイブ」にだけ出る）
    {
      id: 'h3',
      title: '日記を書く',
      color: '#F6BF26',
      timeMode: 'none',
      startTime: null,
      endTime: null,
      frequency: { type: 'daily' },
      createdAt: shift(instant, -30).toISOString(),
      updatedAt: instant.toISOString(),
      completedDates: [dayKey(shift(now, -10))],
      archivedAt: instant.toISOString(),
    },
  ]

  return {
    state: {
      tasks,
      lists: [
        { id: INBOX_ID, name: '未分類', color: '#7986CB', order: 0, kind: 'tasks' },
        { id: SOMEDAY_ID, name: 'やりたいこと', color: '#F6BF26', order: 1, kind: 'someday' },
        { id: SHOPPING_ID, name: '買い物', color: '#33B679', order: 2, kind: 'checklist' },
      ],
      // いつかの段の中のセクション（#427）
      sections: [{ id: 'seed-travel', listId: SOMEDAY_ID, name: '旅行', order: 0 }],
      habits,
      selectedListId: INBOX_ID,
      selectedView: 'planner',
      theme,
      calendarMode: 'week',
      selectedCalendarDateKey: today,
      sortMode: 'manual',
      notificationsEnabled: false,
      // 使っている人の画面を撮る（はじめの案内は出さない）
      onboardingDone: true,
      timeLogTagPresets: ['睡眠', '授業', '課題', 'バイト', '就活'],
      // 新規ユーザーと同じ割り当て順（assignColorsInOrder）。To‑Do の色ラベル（color）もこの色で名前が付く
      logCategoryColors: { 睡眠: 'peacock', 授業: 'sage', 課題: 'tangerine', バイト: 'lavender', 就活: 'banana' },
      // 1 日の気分（#324）。昨日は締めで付けた（前の日の見出しに出る）
      dayMoods: {
        [yesterday]: { mood: 4, note: '面接の準備が進んだ', updatedAt: instant.toISOString(), syncedAt: null },
      },
    },
    version: PERSIST_VERSION,
  }
}

/**
 * 統計の「日の違い」（#326）を撮るための過去 2 週間（昨日〜14 日前）の睡眠・記録・気分。ほかの画面の構図を変えないよう、
 * その画面（`insightHistory`）でだけ足す。3 日に 1 回は短く遅い夜（記録が少ない・気分 ◔）、
 * 3 日に 1 回はよく寝た早い夜（記録が多い・気分 ◕）、残りは遅いがよく寝た夜。短い夜のうち 2 日に 1 回は昼寝（15:00–17:30、#645）
 */
export function addInsightHistory(state, { now, instant }) {
  for (let i = 1; i <= 14; i++) {
    const wake = dayKey(shift(now, -i))
    const prev = dayKey(shift(now, -i - 1))
    const type = i % 3 // 1: 短く遅い 2: よく寝た早い 0: 遅いがよく寝た
    const [bed, up] = type === 1 ? ['01:30', '07:00'] : type === 2 ? ['23:00', '07:00'] : ['00:30', '08:00']
    const crosses = bed > up
    state.tasks.push(
      task(
        {
          id: `hist-${i}-sleep`,
          title: '睡眠',
          dueDate: crosses ? prev : wake,
          endDate: crosses ? wake : null,
          startTime: bed,
          endTime: up,
          kind: 'sleep',
          completed: true,
          tags: ['睡眠'],
        },
        instant,
      ),
    )
    if (type === 1 && i % 2 === 1)
      state.tasks.push(
        task(
          {
            id: `hist-${i}-nap`,
            title: '睡眠',
            dueDate: wake,
            startTime: '15:00',
            endTime: '17:30',
            kind: 'sleep',
            completed: true,
            tags: ['睡眠'],
          },
          instant,
        ),
      )
    const logs = [
      ['課題', '10:00', type === 1 ? '11:00' : type === 2 ? '12:30' : '12:00'],
      ['授業', '13:00', '14:30'],
      ...(type === 2 ? [['就活', '16:00', '17:30']] : []),
    ]
    logs.forEach(([tag, start, end], j) =>
      state.tasks.push(
        task(
          { id: `hist-${i}-log${j}`, title: tag, dueDate: wake, startTime: start, endTime: end, kind: 'log', completed: true, tags: [tag] },
          instant,
        ),
      ),
    )
    const mood = type === 1 ? 2 : type === 2 ? 4 : i % 2 === 0 ? 5 : 3
    state.dayMoods[wake] ??= { mood, note: '', updatedAt: instant.toISOString(), syncedAt: null }
  }
}

export { PERSIST_KEY }
