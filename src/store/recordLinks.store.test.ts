import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

/** どの道で作った記録にも、元の To-Do・習慣が付く（#747） */
beforeAll(() => {
  const mem = new Map<string, string>()
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => mem.get(k) ?? null,
    setItem: (k: string, v: string) => void mem.set(k, v),
    removeItem: (k: string) => void mem.delete(k),
  })
})
vi.mock('../i18n/config', () => ({
  default: { t: (k: string, o?: { returnObjects?: boolean }) => (o?.returnObjects ? [] : k), language: 'ja' },
}))

const { useTaskStore } = await import('./taskStore')
const { makeTask } = await import('./taskHelpers')
const { frequentLogs } = await import('../lib/logCategory')
const { normalizeActiveTimer, sameActiveTimer } = await import('../lib/timerSync')
const { INBOX_ID } = await import('./storeConstants')
const { appTodayKey } = await import('../lib/timeZone')
const { setCountedTag, setLogCountTags } = await import('../lib/countTagActions')

const NOW = '2026-10-08T03:00:00.000Z'

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date(NOW))
  useTaskStore.setState({ tasks: [], activeTimer: null, completePromptTaskId: null, labelPromptLogId: null })
})
afterEach(() => vi.useRealTimers())

const logs = () => useTaskStore.getState().tasks.filter((t) => t.kind === 'log')

describe('習慣の ▶', () => {
  it('タイマーに習慣を持ち、止めた記録の habitId になる', () => {
    useTaskStore.getState().startTimer('ジム', [], null, null, { habitId: 'gym' })
    expect(useTaskStore.getState().activeTimer?.habitId).toBe('gym')
    vi.setSystemTime(new Date('2026-10-08T03:30:00.000Z'))
    useTaskStore.getState().stopTimer()
    expect(logs()).toHaveLength(1)
    expect(logs()[0]).toMatchObject({ title: 'ジム', habitId: 'gym', sourceTaskId: null })
  })

  it('習慣からでなければ項目を持たない', () => {
    useTaskStore.getState().startTimer('散歩')
    expect(useTaskStore.getState().activeTimer).not.toHaveProperty('habitId')
  })

  it('端末間の同期でも習慣を落とさず、違う習慣は別のタイマー', () => {
    const a = normalizeActiveTimer({ taskTitle: 'ジム', startedAt: NOW, tags: [], taskId: null, color: null, habitId: 'gym' })
    expect(a?.habitId).toBe('gym')
    expect(sameActiveTimer(a, { ...a!, habitId: 'run' })).toBe(false)
  })
})

describe('予定どおり・後から記録', () => {
  it('通知の「予定どおり」で作った記録は元の To-Do を持つ', () => {
    const todo = makeTask({ title: 'レポート', listId: INBOX_ID, scheduledDate: '2026-10-07', startTime: '09:00', endTime: '10:00' }, 1)
    useTaskStore.setState({ tasks: [todo] })
    useTaskStore.getState().logPlanAsPlanned(todo.id)
    expect(logs()[0]).toMatchObject({ title: 'レポート', sourceTaskId: todo.id })
  })

  it('addTimeLog は元の To-Do と習慣を受け取る', () => {
    useTaskStore.getState().addTimeLog('ジム', '2026-10-07', '18:00', '19:00', [], undefined, null, null, null, 'gym')
    expect(logs()[0]).toMatchObject({ habitId: 'gym', sourceTaskId: null })
  })
})

describe('よく使う記録の候補', () => {
  it('いちばん新しい記録の色・習慣・終わっていない元の To-Do を引き継ぐ', () => {
    const todo = makeTask({ title: '統計学の課題', listId: INBOX_ID }, 1)
    const done = { ...makeTask({ title: 'ES', listId: INBOX_ID }, 2), completed: true }
    const log = (title: string, extra: object) => ({
      ...makeTask(
        { title, listId: INBOX_ID, kind: 'log', dueDate: '2026-10-07', startTime: '09:00', endTime: '10:00', completed: true },
        3,
      ),
      ...extra,
    })
    const tasks = [
      todo,
      done,
      log('統計学の課題', { sourceTaskId: todo.id, color: '#123456' }),
      log('ジム', { habitId: 'gym' }),
      log('ES', { sourceTaskId: done.id }),
    ]
    const byTitle = Object.fromEntries(frequentLogs(tasks, 5, '2026-10-08').map((r) => [r.title, r]))
    expect(byTitle['統計学の課題']).toMatchObject({ taskId: todo.id, color: '#123456' })
    expect(byTitle['ジム']).toMatchObject({ habitId: 'gym' })
    expect(byTitle['ES']).not.toHaveProperty('taskId')
  })
})

describe('時間を数えるタグ（#763）', () => {
  beforeEach(() => {
    useTaskStore.setState((s) => ({ addons: { ...s.addons, countedTags: [] } }))
    setCountedTag('中国語', '勉強')
  })

  it('印を付けた日から数える。To-Do から始めた記録（▶・後から記録）にその To-Do の数えるタグが付く', () => {
    expect(useTaskStore.getState().addons.countedTags).toEqual([{ tag: '中国語', label: '勉強', since: appTodayKey() }])
    const todo = makeTask({ title: '単語帳', listId: INBOX_ID, tags: ['中国語', '毎日'] }, 1)
    useTaskStore.setState({ tasks: [todo] })
    useTaskStore.getState().startTimer('単語帳', [], todo.id)
    vi.setSystemTime(new Date('2026-10-08T03:30:00.000Z'))
    useTaskStore.getState().stopTimer()
    useTaskStore.getState().addTimeLog('単語帳', '2026-10-08', '20:00', '20:30', [], undefined, null, null, todo.id)
    expect(logs().map((l) => l.countTags)).toEqual([['中国語'], ['中国語']])
  })

  it('数えるタグの無い記録を止めたら、同じ所で聞く。記録のタグは付け外しできる', () => {
    useTaskStore.getState().startTimer('散歩', ['運動'])
    vi.setSystemTime(new Date('2026-10-08T03:30:00.000Z'))
    useTaskStore.getState().stopTimer()
    const id = logs()[0]!.id
    expect(useTaskStore.getState().labelPromptLogId).toBe(id)
    setLogCountTags(id, ['中国語'])
    expect(logs()[0]!.countTags).toEqual(['中国語'])
    setLogCountTags(id, [])
    expect(logs()[0]!.countTags ?? []).toEqual([])
  })
})

describe('習慣のタグ（#764）', () => {
  beforeEach(() => {
    useTaskStore.setState((s) => ({ addons: { ...s.addons, countedTags: [] }, habits: [] }))
    setCountedTag('中国語', '勉強')
  })

  it('習慣の ▶ で作った記録に、習慣の数えるタグが付く', () => {
    const id = useTaskStore.getState().addHabit({
      title: '単語アプリ',
      color: '#33B679',
      timeMode: 'none',
      startTime: null,
      endTime: null,
      frequency: { type: 'daily' },
    } as Parameters<ReturnType<typeof useTaskStore.getState>['addHabit']>[0])
    useTaskStore.getState().updateHabit(id, { tags: ['中国語', '毎日'] })
    expect(useTaskStore.getState().habits[0]!.tags).toEqual(['中国語', '毎日'])
    useTaskStore.getState().startTimer('単語アプリ', [], null, null, { habitId: id })
    vi.setSystemTime(new Date('2026-10-08T03:30:00.000Z'))
    useTaskStore.getState().stopTimer()
    expect(logs()[0]!.countTags).toEqual(['中国語'])
    useTaskStore.getState().updateHabit(id, { tags: [] })
    expect(useTaskStore.getState().habits[0]).not.toHaveProperty('tags')
  })
})
