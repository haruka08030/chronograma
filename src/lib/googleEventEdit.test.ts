import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { CalendarEvent } from '../types/calendarEvent'

/** 画面の状態の代わり（予定の一覧と「元に戻す」のトーストだけ） */
const store = vi.hoisted(() => {
  const s = {
    calendarEvents: [] as CalendarEvent[],
    googleCalendars: [] as { id: string }[],
    googleUndo: null as { id: string; text: string; at: number } | null,
    setCalendarEvents: (events: CalendarEvent[]) => {
      s.calendarEvents = events
    },
    setGoogleUndo: (next: { id: string; text: string } | null) => {
      s.googleUndo = next ? { ...next, at: 0 } : null
    },
    showMoveBanner: vi.fn(),
    setGoogleCanWrite: vi.fn(),
    addSkippedEvents: vi.fn(),
    dropRestoredSkipped: vi.fn(),
    setMyEventTime: vi.fn(),
  }
  return s
})
const deleteGoogleEvent = vi.hoisted(() => vi.fn(async () => {}))
const updateGoogleEvent = vi.hoisted(() => vi.fn(async () => null))
const createGoogleEvent = vi.hoisted(() => vi.fn(async (): Promise<CalendarEvent | null> => null))

vi.mock('../store/taskStore', () => ({ useTaskStore: { getState: () => store } }))
vi.mock('../i18n/config', () => ({ default: { t: (k: string) => k } }))
vi.mock('./useTimelineDrop', () => ({ GOOGLE_EVENT_DND_TYPE: 'x' }))
vi.mock('./googleCalendar', () => ({
  deleteGoogleEvent,
  applyTimingLocally: vi.fn((e: CalendarEvent) => e),
  createGoogleEvent,
  googleCalendarHex: () => null,
  moveGoogleEventToCalendar: moveCalls,
  googleEventTiming: (e: CalendarEvent) => ({ date: e.date, startTime: e.startTime, endTime: e.endTime }),
  updateGoogleEvent,
  localizeGoogleError: (raw: string) => raw,
  googleWriteFailure: (e: unknown) => (e instanceof Error && e.message === 'deleted' ? 'deleted' : 'failed'),
}))

const moveCalls = vi.hoisted(() => vi.fn(async (): Promise<CalendarEvent | null> => null))
const {
  duplicateGoogleEvent,
  moveGoogleEvent,
  setMyGoogleEventTime,
  removeGoogleEvent,
  renameGoogleEvent,
  undoGoogleDelete,
  withoutPendingDeletes,
} = await import('./googleEventEdit')
const { UNDO_WINDOW_MS } = await import('./undoWindow')

const event = (id: string): CalendarEvent =>
  ({
    id,
    summary: id,
    start: '',
    end: '',
    startTime: null,
    endTime: null,
    date: '2026-10-02',
    isAllDay: false,
    editable: true,
  }) as CalendarEvent

describe('Google の予定の削除（「元に戻す」の間は Google に送らない）', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    deleteGoogleEvent.mockClear()
    store.calendarEvents = [event('a'), event('b')]
    store.googleUndo = null
  })
  afterEach(() => vi.useRealTimers())

  it('画面からはすぐ消え、トーストが消えてから Google に送る', async () => {
    removeGoogleEvent(event('a'))
    expect(store.calendarEvents.map((e) => e.id)).toEqual(['b'])
    expect(store.googleUndo?.id).toBe('a')
    expect(deleteGoogleEvent).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(UNDO_WINDOW_MS)
    expect(deleteGoogleEvent).toHaveBeenCalledWith('a')
    expect(store.googleUndo).toBeNull()
  })

  it('始まった予定を消したら、やらなかった予定として残す。元に戻したら外す（#528）', async () => {
    vi.setSystemTime(new Date('2026-10-02T12:00:00Z'))
    store.addSkippedEvents.mockClear()
    store.dropRestoredSkipped.mockClear()
    removeGoogleEvent(event('b'))
    expect(store.addSkippedEvents).not.toHaveBeenCalled()
    const started = { ...event('a'), start: '2026-10-02T10:00:00Z', end: '2026-10-02T11:00:00Z' }
    removeGoogleEvent(started)
    expect(store.addSkippedEvents).toHaveBeenCalledWith([expect.objectContaining({ id: 'a', skippedAt: '2026-10-02T12:00:00.000Z' })])
    expect(undoGoogleDelete()).toBe(true)
    expect(store.dropRestoredSkipped).toHaveBeenCalledWith(new Set(['a']))
    // 始まる前の予定（b）の削除は送っておく（ほかのテストに残さない）
    await vi.advanceTimersByTimeAsync(UNDO_WINDOW_MS)
  })

  it('元に戻すと予定が戻り、Google には送らない', async () => {
    removeGoogleEvent(event('a'))
    expect(undoGoogleDelete()).toBe(true)
    expect(store.calendarEvents.map((e) => e.id).sort()).toEqual(['a', 'b'])
    await vi.advanceTimersByTimeAsync(UNDO_WINDOW_MS)
    expect(deleteGoogleEvent).not.toHaveBeenCalled()
  })

  it('送る前に取り直しても、消した予定を生き返らせない', async () => {
    removeGoogleEvent(event('a'))
    expect(withoutPendingDeletes([event('a'), event('b')]).map((e) => e.id)).toEqual(['b'])
    await vi.advanceTimersByTimeAsync(UNDO_WINDOW_MS)
  })

  it('Google への削除に失敗したら予定を戻して知らせる', async () => {
    deleteGoogleEvent.mockRejectedValueOnce(new Error('boom'))
    removeGoogleEvent(event('a'))
    await vi.advanceTimersByTimeAsync(UNDO_WINDOW_MS)
    expect(store.calendarEvents.map((e) => e.id).sort()).toEqual(['a', 'b'])
    expect(store.showMoveBanner).toHaveBeenCalled()
  })
})

describe('Google で消されていた予定を直した（#494）', () => {
  beforeEach(() => {
    store.calendarEvents = [event('a'), event('b')]
    store.showMoveBanner.mockClear()
    updateGoogleEvent.mockReset()
  })

  it('名前を変えようとしたら消されていた: 戻さずに一覧から外して知らせる', async () => {
    updateGoogleEvent.mockRejectedValueOnce(new Error('deleted'))
    await renameGoogleEvent(event('a'), 'new')
    expect(store.calendarEvents.map((e) => e.id)).toEqual(['b'])
    expect(store.showMoveBanner).toHaveBeenCalledWith('googleEdit.deletedInGoogle')
  })

  it('ほかの失敗は元に戻す', async () => {
    updateGoogleEvent.mockRejectedValueOnce(new Error('boom'))
    await renameGoogleEvent(event('a'), 'new')
    expect(store.calendarEvents.map((e) => e.id).sort()).toEqual(['a', 'b'])
    expect(store.calendarEvents.find((e) => e.id === 'a')?.summary).toBe('a')
  })
})

describe('Google の予定の時間を変える（#625）', () => {
  it('Google には送らず、自分の時間にする。終日の予定は動かさない', () => {
    updateGoogleEvent.mockClear()
    store.setMyEventTime.mockClear()
    const timed = { ...event('a'), start: '2026-10-02T13:00:00Z', end: '2026-10-02T15:00:00Z', startTime: '13:00', endTime: '15:00' }
    setMyGoogleEventTime(timed, { date: '2026-10-02', startTime: '13:30', endTime: '15:00' })
    expect(updateGoogleEvent).not.toHaveBeenCalled()
    expect(store.setMyEventTime).toHaveBeenCalledTimes(1)
    setMyGoogleEventTime({ ...event('b'), isAllDay: true }, { date: '2026-10-03', startTime: null, endTime: null })
    expect(store.setMyEventTime).toHaveBeenCalledTimes(1)
  })
})

describe('Google の予定のコピー', () => {
  it('同じ日・同じ時間に、題名・メモ・自分で付けた色を写して作り、返ってきた予定に置き換える', async () => {
    const src = { ...event('a'), startTime: '13:00', endTime: '16:00', description: 'メモ', colorId: '5', ownColor: true, color: '#F6BF26' }
    store.calendarEvents = [src]
    createGoogleEvent.mockResolvedValueOnce({ ...src, id: 'copy' })
    const done = duplicateGoogleEvent(src)
    // 返ってくるまでも元と同じ色で出す
    expect(store.calendarEvents).toHaveLength(2)
    expect(store.calendarEvents[1]).toMatchObject({ summary: 'a', color: '#F6BF26' })
    await done
    expect(createGoogleEvent).toHaveBeenCalledWith(
      'a',
      { date: '2026-10-02', startTime: '13:00', endTime: '16:00' },
      { description: 'メモ', colorId: '5' },
      'primary',
    )
    expect(store.calendarEvents.map((e) => e.id)).toEqual(['a', 'copy'])
  })

  it('カレンダーの色のままの予定は色を付けずに作る', async () => {
    createGoogleEvent.mockClear()
    await duplicateGoogleEvent({ ...event('b'), colorId: undefined, ownColor: false })
    expect(createGoogleEvent).toHaveBeenCalledWith('b', expect.anything(), { description: undefined, colorId: undefined }, 'primary')
  })
})

describe('ほかのカレンダー（#730）', () => {
  const club = 'club@group.calendar.google.com'

  it('コピーは同じカレンダーに作る（書き込めないカレンダーなら primary）', async () => {
    createGoogleEvent.mockClear()
    const src = { ...event('c'), id: `${club}/c`, calendarId: club }
    store.googleCalendars = [{ id: club, accessRole: 'writer', readable: true, primary: false } as never]
    await duplicateGoogleEvent(src)
    expect(createGoogleEvent).toHaveBeenLastCalledWith('c', expect.anything(), expect.anything(), club)
    store.googleCalendars = [{ id: club, accessRole: 'reader', readable: true, primary: false } as never]
    await duplicateGoogleEvent(src)
    expect(createGoogleEvent).toHaveBeenLastCalledWith('c', expect.anything(), expect.anything(), 'primary')
    store.googleCalendars = []
  })

  it('移すと先に画面で移し、返ってきた予定に置き換える。断られたら元に戻す', async () => {
    const src = { ...event('m'), id: `${club}/m`, calendarId: club }
    store.calendarEvents = [src]
    moveCalls.mockResolvedValueOnce({ ...src, id: 'm', calendarId: undefined })
    const done = moveGoogleEvent(src, 'primary')
    expect(store.calendarEvents.map((e) => e.id)).toEqual(['m'])
    await done
    expect(moveCalls).toHaveBeenCalledWith(`${club}/m`, 'primary')
    expect(store.calendarEvents.map((e) => [e.id, e.calendarId])).toEqual([['m', undefined]])

    store.calendarEvents = [src]
    moveCalls.mockRejectedValueOnce(new Error('nope'))
    await moveGoogleEvent(src, 'primary')
    expect(store.calendarEvents.map((e) => e.id)).toEqual([`${club}/m`])
  })
})
