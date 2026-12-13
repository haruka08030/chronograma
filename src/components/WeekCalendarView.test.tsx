import { act, cleanup, createEvent, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { useTaskStore } from '../store/taskStore'
import { fromDateKey } from '../lib/dateKey'
import { HOUR_HEIGHT } from '../lib/timeGrid'
import { appTimeZone, instantFromWall } from '../lib/timeZone'
import { makeTask } from '../store/taskHelpers'
import { INBOX_LIST_ID } from '../store/storeConstants'
import type { CalendarEvent } from '../types/calendarEvent'
import { WeekCalendarView } from './WeekCalendarView'
import { focusQuickAdd, hasQuickAddTarget } from '../lib/quickAddFocus'
import { useOverlays } from '../lib/overlays'

beforeAll(() => {
  // jsdom には無いもの（タイムラインの大きさ・スクロール）
  Element.prototype.scrollIntoView = () => {}
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver
})

/** 10/6 22:00〜10/7 2:00 の Google の予定 */
function nightEvent(): CalendarEvent {
  const tz = appTimeZone()
  return {
    id: 'night',
    summary: 'Night shift',
    start: new Date(instantFromWall('2026-10-06', '22:00', tz)).toISOString(),
    end: new Date(instantFromWall('2026-10-07', '02:00', tz)).toISOString(),
    startTime: '22:00',
    endTime: '02:00',
    date: '2026-10-06',
    isAllDay: false,
  }
}

function blockIn(container: HTMLElement, dateKey: string) {
  return container.querySelector<HTMLElement>(`[data-datekey="${dateKey}"] [data-block-id="event-night"]`)
}

describe('WeekCalendarView: 日をまたぐ Google の予定', () => {
  it('3 日表示では 10/6 に 22:00–24:00、10/7 に 0:00–2:00 のブロック', () => {
    useTaskStore.getState().setCalendarEvents([nightEvent()])
    const { container } = render(<WeekCalendarView anchor={fromDateKey('2026-10-06')} selectedDateKey="2026-10-06" threeDay />)
    const first = blockIn(container, '2026-10-06')!
    expect(first.style.top).toBe(`${22 * HOUR_HEIGHT}px`)
    expect(first.style.height).toBe(`${2 * HOUR_HEIGHT}px`)
    const next = blockIn(container, '2026-10-07')!
    expect(next.style.top).toBe('0px')
    expect(next.style.height).toBe(`${2 * HOUR_HEIGHT}px`)
    // 表示する時刻は予定全体
    expect(next.textContent).toContain('22:00–02:00')
    expect(blockIn(container, '2026-10-08')).toBeNull()
  })

  it('今日の計画（1 日表示）の翌日にも 0:00–2:00 で出る', () => {
    useTaskStore.getState().setCalendarEvents([nightEvent()])
    const { container } = render(<WeekCalendarView anchor={fromDateKey('2026-10-07')} selectedDateKey="2026-10-07" singleDay />)
    const block = blockIn(container, '2026-10-07')!
    expect(block.style.top).toBe('0px')
    expect(block.style.height).toBe(`${2 * HOUR_HEIGHT}px`)
  })
})

describe('WeekCalendarView: 重なった予定の横幅', () => {
  const originalMatchMedia = window.matchMedia
  afterEach(() => {
    window.matchMedia = originalMatchMedia
    vi.useRealTimers()
  })

  /** PC 幅（7 日の列を並べる） */
  function desktop() {
    window.matchMedia = ((query: string) => ({
      matches: query.includes('min-width: 768px'),
      media: query,
      addEventListener() {},
      removeEventListener() {},
    })) as unknown as typeof window.matchMedia
  }

  /** 10/7 のバイト 18:00–21:00 と ES を書く 20:00–21:00（記録は無し） */
  function seedOverlap() {
    const at = (title: string, startTime: string, endTime: string, order: number) =>
      makeTask({ title, listId: INBOX_LIST_ID, scheduledDate: '2026-10-07', startTime, endTime }, order)
    useTaskStore.setState({
      tasks: [
        { ...at('バイト', '18:00', '21:00', 0), id: 'shift' },
        { ...at('ES を書く', '20:00', '21:00', 1), id: 'es' },
      ],
    })
  }

  function planBlock(container: HTMLElement, id: string) {
    return container.querySelector<HTMLElement>(`[data-datekey="2026-10-07"] [data-block-id="${id}"]`)!
  }

  it('PC の週表示も過ぎた時間の記録の無い時間帯の予定は左半分に収める（全幅に広げない）', () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(instantFromWall('2026-10-08', '12:00', appTimeZone()))
    desktop()
    seedOverlap()
    const { container } = render(<WeekCalendarView anchor={fromDateKey('2026-10-07')} selectedDateKey="2026-10-07" />)
    expect(container.querySelectorAll('[data-datekey]').length).toBe(7)
    expect(planBlock(container, 'shift').style.width).toBe('calc(50% - 4px)')
    expect(planBlock(container, 'es').style.left).toBe('calc(0% + 16px)')
    expect(planBlock(container, 'es').style.width).toBe('calc(50% - 18px)')
  })

  it('カレンダーの未来（今より先）は記録を置けないので予定が全幅', () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(instantFromWall('2026-10-07', '16:00', appTimeZone()))
    desktop()
    seedOverlap()
    const { container } = render(<WeekCalendarView anchor={fromDateKey('2026-10-07')} selectedDateKey="2026-10-07" />)
    expect(planBlock(container, 'shift').style.width).toBe('calc(100% - 4px)')
    expect(planBlock(container, 'es').style.width).toBe('calc(100% - 18px)')
  })

  it('記録した予定は記録と 1 つのタイルにし、予定と記録の 2 列にまたがる。完了していない To-Do は左右に並べる（#724）', () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    // 予定の日のうちに完了する（ほかの日に終えると終日の行に移る）
    vi.setSystemTime(instantFromWall('2026-10-07', '17:00', appTimeZone()))
    desktop()
    useTaskStore.setState({
      tasks: [
        {
          ...makeTask({ title: 'ゼミ', listId: INBOX_LIST_ID, scheduledDate: '2026-10-07', startTime: '15:00', endTime: '16:30' }, 0),
          id: 'seminar',
        },
      ],
    })
    // 0:00–14:00 は記録で埋めておく（記録なしの点線の枠が横に並ばないように）
    useTaskStore.getState().addTimeLog('ねる', '2026-10-07', '00:00', '14:00', [])
    // 時刻がずれていても、かぶっていれば 1 つ
    useTaskStore.getState().addTimeLog('ゼミ', '2026-10-07', '14:00', '16:00', [], undefined, null, '#E67C73')
    const log = useTaskStore.getState().tasks.find((x) => x.title === 'ゼミ' && x.id !== 'seminar')!
    for (const singleDay of [false, true]) {
      const view = () =>
        render(<WeekCalendarView anchor={fromDateKey('2026-10-07')} selectedDateKey="2026-10-07" singleDay={singleDay} />).container
      if (useTaskStore.getState().tasks.find((x) => x.id === 'seminar')!.completed) useTaskStore.getState().toggleTask('seminar')
      const open = view()
      expect(planBlock(open, 'seminar').style.width).toBe('calc(50% - 4px)')
      expect(planBlock(open, log.id).style.left).toBe('calc(50% + 2px)')
      cleanup()
      useTaskStore.getState().toggleTask('seminar')
      const done = view()
      expect(done.querySelector(`[data-datekey="2026-10-07"] [data-block-id="seminar"]`)).toBeNull()
      expect(planBlock(done, log.id).style.width).toBe('calc(100% - 4px)')
      expect(planBlock(done, log.id).style.getPropertyValue('--c')).toBe('#E67C73')
      // どちらの表示でも同じ。予定の時刻が違えば添える。読み上げにも
      expect(planBlock(done, log.id)).toHaveTextContent('planned 15:00–16:30')
      expect(planBlock(done, log.id).getAttribute('aria-label')).toMatch(/^Log, ゼミ, 14:00–16:00, planned 15:00–16:30$/)
      cleanup()
    }
  })

  it('まとめたタイルから予定へ進める: カードの「予定を開く」・右クリックは予定のメニュー・記録が覆っていない予定の時間は点線の枠（#727）', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(instantFromWall('2026-10-07', '17:00', appTimeZone()))
    desktop()
    useOverlays.setState({ menu: null })
    useTaskStore.setState({
      tasks: [
        {
          ...makeTask(
            { title: 'ゼミ', listId: INBOX_LIST_ID, scheduledDate: '2026-10-07', startTime: '15:00', endTime: '16:30', kind: 'event' },
            0,
          ),
          id: 'seminar',
        },
      ],
    })
    useTaskStore.getState().addTimeLog('ねる', '2026-10-07', '00:00', '14:00', [])
    useTaskStore.getState().addTimeLog('ゼミ', '2026-10-07', '14:00', '16:00', [])
    const log = useTaskStore.getState().tasks.find((x) => x.title === 'ゼミ' && x.id !== 'seminar')!
    const { container } = render(<WeekCalendarView anchor={fromDateKey('2026-10-07')} selectedDateKey="2026-10-07" singleDay />)
    const tile = planBlock(container, log.id)
    // 記録が覆っていない 16:00–16:30 は予定の列に点線の枠。タイルは 2 列にまたがったまま
    const rests = container.querySelectorAll<HTMLElement>('[data-merged-plan-rest]')
    expect(rests).toHaveLength(1)
    expect(rests[0]!).toHaveAccessibleName('Plan, ゼミ, 15:00–16:30 (time the record didn’t cover)')
    expect(rests[0]!.style.top).toBe(`${16 * HOUR_HEIGHT + 1}px`)
    expect(tile.style.width).toBe('calc(100% - 4px)')
    // 点線の枠を押すと予定のカード
    fireEvent.click(rests[0]!)
    const planCard = await screen.findByRole('dialog', { name: 'ゼミ' })
    expect(within(planCard).queryByText('Log')).toBeNull()
    fireEvent.keyDown(planCard, { key: 'Escape' })
    // タイルのカードは記録のカード。「予定を開く」で同じ位置に予定のカード
    fireEvent.keyDown(tile, { key: 'Enter' })
    const logCard = await screen.findByRole('dialog', { name: 'ゼミ' })
    expect(within(logCard).getByText('Log')).toBeInTheDocument()
    fireEvent.click(within(logCard).getByRole('button', { name: 'Open plan 15:00–16:30' }))
    await waitFor(() => expect(within(screen.getByRole('dialog', { name: 'ゼミ' })).queryByText('Log')).toBeNull())
    // 記録してある予定には「記録にする」を出さない
    expect(within(screen.getByRole('dialog', { name: 'ゼミ' })).queryByRole('button', { name: 'Log it' })).toBeNull()
    // 右クリックは予定のメニュー
    fireEvent.contextMenu(tile, { clientX: 100, clientY: 100 })
    expect(useOverlays.getState().menu).toEqual(expect.objectContaining({ kind: 'event', taskId: 'seminar' }))
  })

  it('タイムラインの To-Do の ✓ は完了にして予定どおりの記録も作り、もう一度押すと両方外す。始まる前は完了だけ（#723）', () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(instantFromWall('2026-10-07', '17:00', appTimeZone()))
    desktop()
    const todo = (id: string, startTime: string, endTime: string) => ({
      ...makeTask({ title: id, listId: INBOX_LIST_ID, scheduledDate: '2026-10-07', startTime, endTime }, 0),
      id,
    })
    useTaskStore.setState({ tasks: [todo('ゼミ', '15:00', '16:30'), todo('夜', '18:00', '19:00')] })
    render(<WeekCalendarView anchor={fromDateKey('2026-10-07')} selectedDateKey="2026-10-07" singleDay />)
    fireEvent.click(screen.getByRole('button', { name: /Done as planned/ }))
    const logs = () => useTaskStore.getState().tasks.filter((x) => x.kind === 'log' && !x.deletedAt)
    expect(logs()).toEqual([expect.objectContaining({ title: 'ゼミ', startTime: '15:00', endTime: '16:30', sourceTaskId: 'ゼミ' })])
    expect(useTaskStore.getState().tasks.find((x) => x.id === 'ゼミ')!.completed).toBe(true)
    // 始まる前の To-Do は完了だけ（先の記録は作らない）
    fireEvent.click(screen.getByRole('button', { name: 'Mark complete' }))
    expect(useTaskStore.getState().tasks.find((x) => x.id === '夜')!.completed).toBe(true)
    expect(logs()).toHaveLength(1)
    // 外すと記録も外れる。元に戻すは 1 回で両方
    act(() => useTaskStore.getState().toggleTask('夜'))
    // 記録した To-Do は記録と 1 つのタイルになり、✓ はそのタイルに付く（#724）
    fireEvent.click(screen.getByRole('button', { name: 'Mark incomplete' }))
    expect(useTaskStore.getState().tasks.find((x) => x.id === 'ゼミ')!.completed).toBe(false)
    expect(logs()).toHaveLength(0)
    act(() => void useTaskStore.getState().undoLastOperation())
    expect(useTaskStore.getState().tasks.find((x) => x.id === 'ゼミ')!.completed).toBe(true)
    expect(logs()).toHaveLength(1)
  })

  it('今日の計画（1 日表示）は 予定 / 記録 の 2 列のまま', () => {
    seedOverlap()
    const { container } = render(<WeekCalendarView anchor={fromDateKey('2026-10-07')} selectedDateKey="2026-10-07" singleDay />)
    expect(planBlock(container, 'shift').style.width).toBe('calc(25% - 4px)')
    expect(planBlock(container, 'es').style.left).toBe('calc(25% + 2px)')
    // 文字は上端に寄せる（長いバイトに後の予定が重なっても題名が隠れない）
    expect(planBlock(container, 'shift').className).toContain('flex-col justify-start')
  })

  it('狭いカードは「タイトル、開始」を 1 行に並べ（入らなければ時刻ごと次の行へ）、時刻は折り返さない', () => {
    seedOverlap()
    const { container } = render(<WeekCalendarView anchor={fromDateKey('2026-10-07')} selectedDateKey="2026-10-07" singleDay />)
    const body = planBlock(container, 'es').firstElementChild as HTMLElement
    expect(body.className).toContain('@max-[5rem]:flex-wrap')
    const [title, time] = Array.from(body.children) as HTMLElement[]
    // 狭いときだけ区切り（テストは英語なので「, 」）を出し、終了時刻は隠す
    expect(title!.textContent).toBe('ES を書く, ')
    expect(title!.lastElementChild!.className).toContain('hidden @max-[5rem]:inline')
    expect(time!.className).toContain('truncate')
    expect(time!.textContent).toBe('20:00–21:00')
    expect(time!.lastElementChild!.className).toContain('@max-[5rem]:hidden')
  })
})

describe('WeekCalendarView: キーでブロックを動かす（Alt+↑↓ / Alt+Shift+↑↓）', () => {
  function seedPlan() {
    useTaskStore.setState({
      tasks: [
        {
          ...makeTask({ title: '読書', listId: INBOX_LIST_ID, scheduledDate: '2026-10-07', startTime: '10:00', endTime: '11:00' }, 0),
          id: 'p',
        },
      ],
    })
  }
  const plan = () => useTaskStore.getState().tasks.find((x) => x.id === 'p')!
  function renderFocused() {
    seedPlan()
    const view = render(<WeekCalendarView anchor={fromDateKey('2026-10-07')} selectedDateKey="2026-10-07" singleDay />)
    const block = view.container.querySelector<HTMLElement>('[data-block-id="p"]')!
    block.focus()
    return { ...view, block }
  }

  it('フォーカスしたブロックが Alt+↓ で 15 分後、Alt+↑ で 15 分前へ。Option の Mac でも矢印の key で合う', () => {
    const { block } = renderFocused()
    fireEvent.keyDown(block, { key: 'ArrowDown', code: 'ArrowDown', altKey: true })
    expect(plan()).toMatchObject({ startTime: '10:15', endTime: '11:15' })
    fireEvent.keyDown(block, { key: 'ArrowUp', code: 'ArrowUp', altKey: true })
    fireEvent.keyDown(block, { key: 'ArrowUp', code: 'ArrowUp', altKey: true })
    expect(plan()).toMatchObject({ startTime: '09:45', endTime: '10:45' })
  })

  it('Alt+Shift+↓ で終わりだけ 15 分伸びる。動かしたあとも同じブロックにフォーカスがあり、新しい時刻を読み上げる', async () => {
    const { block } = renderFocused()
    fireEvent.keyDown(block, { key: 'ArrowDown', altKey: true, shiftKey: true })
    expect(plan()).toMatchObject({ startTime: '10:00', endTime: '11:15' })
    await waitFor(() => expect(document.querySelector('[data-testid="live-announcer"]')?.textContent).toBe('“読書” 10:00–11:15'))
    await waitFor(() => expect((document.activeElement as HTMLElement).dataset.blockId).toBe('p'))
  })

  it('修飾キーの無い矢印・入力中・日本語の変換中は動かさない', () => {
    const { block, container } = renderFocused()
    fireEvent.keyDown(block, { key: 'ArrowDown' })
    fireEvent.keyDown(block, { key: 'ArrowDown', altKey: true, isComposing: true })
    fireEvent.keyDown(block, { key: 'ArrowDown', altKey: true, keyCode: 229 })
    const input = document.createElement('input')
    container.appendChild(input)
    input.focus()
    fireEvent.keyDown(input, { key: 'ArrowDown', altKey: true })
    expect(plan()).toMatchObject({ startTime: '10:00', endTime: '11:00' })
  })

  it('ブロックにフォーカスが無ければ何もしない', () => {
    seedPlan()
    render(<WeekCalendarView anchor={fromDateKey('2026-10-07')} selectedDateKey="2026-10-07" singleDay />)
    fireEvent.keyDown(document.body, { key: 'ArrowDown', altKey: true })
    expect(plan()).toMatchObject({ startTime: '10:00', endTime: '11:00' })
  })
})

describe('WeekCalendarView: 見出しの空き時間', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it('今日から先の日に空きを出し、置いた To-Do が空きを超える日は置いた時間も足して知らせる', () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(2026, 9, 7, 8, 0, 0))
    useTaskStore.setState({
      dailyCapacityMinutes: 8 * 60,
      tasks: [
        // 10/8: 授業 9〜16 時（7 時間）→ 空き 1 時間に、見積もり 4 時間のレポート
        {
          ...makeTask(
            { title: '授業', listId: INBOX_LIST_ID, kind: 'event', scheduledDate: '2026-10-08', startTime: '09:00', endTime: '16:00' },
            0,
          ),
          id: 'class',
        },
        { ...makeTask({ title: 'レポート', listId: INBOX_LIST_ID, scheduledDate: '2026-10-08' }, 1), id: 'report', estimateMinutes: 240 },
      ],
    })
    const { container } = render(<WeekCalendarView anchor={fromDateKey('2026-10-06')} selectedDateKey="2026-10-07" threeDay />)
    const lines = [...container.querySelectorAll<HTMLElement>('[data-day-free]')]
    // 10/6 は過ぎた日なので出さない
    expect(lines).toHaveLength(2)
    expect(lines[0]).toHaveAttribute('data-day-free', 'ok')
    expect(lines[0]).toHaveTextContent('Free 8h')
    expect(lines[1]).toHaveAttribute('data-day-free', 'over')
    expect(lines[1]).toHaveTextContent('Free 1h / 4h')
    // 色だけでなく、読み上げでも分かる
    expect(lines[1]).toHaveTextContent('To-Dos on this day (4h) are more than the free time (1h)')
  })
})

describe('WeekCalendarView: 記録の無い時間（点線の枠）', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  /** 今は 10/7 16:00。10/6 23:30〜10/7 7:00 に寝て、9:00–10:00 と 11:00–11:20 に記録 */
  function seedDay() {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(instantFromWall('2026-10-07', '16:00', appTimeZone()))
    const s = useTaskStore.getState()
    s.logSleep('2026-10-07', '23:30', '07:00')
    s.addTimeLog('Reading', '2026-10-07', '09:00', '10:00', [])
    s.addTimeLog('Mail', '2026-10-07', '11:00', '11:20', [])
  }

  const gapsIn = (container: HTMLElement, dateKey: string) =>
    Array.from(container.querySelectorAll<HTMLElement>(`[data-datekey="${dateKey}"] [data-unrecorded-gap]`))

  it('今日は起きてから今までの 30 分以上の抜けを、記録の列に点線の枠で出す（今より先には出さない）', () => {
    seedDay()
    const { container } = render(<WeekCalendarView anchor={fromDateKey('2026-10-07')} selectedDateKey="2026-10-07" singleDay />)
    const gaps = gapsIn(container, '2026-10-07')
    // 7:00–9:00、10:00–11:00、11:20–16:00（今まで）
    expect(gaps.map((g) => g.getAttribute('aria-label'))).toEqual([
      'Not logged 07:00–09:00 (click to log this time)',
      'Not logged 10:00–11:00 (click to log this time)',
      'Not logged 11:20–16:00 (click to log this time)',
    ])
    expect(gaps[0]!.style.top).toBe(`${7 * HOUR_HEIGHT + 1}px`)
    expect(gaps[0]!.style.height).toBe(`${2 * HOUR_HEIGHT - 2}px`)
    // 記録の列（右半分）。点線の枠で、塗らない
    expect(gaps[0]!.style.left).toBe('calc(50% + 2px)')
    expect(gaps[0]!.className).toContain('border-dashed')
    expect(gaps[0]!.className).not.toContain('gc-plan')
    expect(gaps[1]!.textContent).toBe('+ 1h not logged')
  })

  it('押すと、その時間のままの後から記録のカードが開き、保存すると記録になる', async () => {
    seedDay()
    const { container } = render(<WeekCalendarView anchor={fromDateKey('2026-10-07')} selectedDateKey="2026-10-07" singleDay />)
    const gap = gapsIn(container, '2026-10-07')[1]!
    fireEvent.pointerDown(gap)
    fireEvent.click(gap)
    const input = await screen.findByPlaceholderText('What did you do?')
    fireEvent.change(input, { target: { value: 'Commute' } })
    fireEvent.keyDown(input, { key: 'Enter' })
    const created = useTaskStore.getState().tasks.find((t) => t.title === 'Commute')
    expect(created).toMatchObject({ kind: 'log', dueDate: '2026-10-07', startTime: '10:00', endTime: '11:00' })
    // 埋めた所の枠は消える
    await waitFor(() => expect(gapsIn(container, '2026-10-07')).toHaveLength(2))
  })

  it('先の日と、記録の列の無い 3 日表示には出さない', () => {
    seedDay()
    const s = useTaskStore.getState()
    s.addTimeLog('Future', '2026-10-08', '09:00', '10:00', [])
    s.addTimeLog('Future2', '2026-10-08', '14:00', '15:00', [])
    const three = render(<WeekCalendarView anchor={fromDateKey('2026-10-07')} selectedDateKey="2026-10-07" threeDay />)
    expect(three.container.querySelectorAll('[data-unrecorded-gap]')).toHaveLength(0)
    three.unmount()
    const next = render(<WeekCalendarView anchor={fromDateKey('2026-10-08')} selectedDateKey="2026-10-08" singleDay />)
    expect(gapsIn(next.container, '2026-10-08')).toHaveLength(0)
  })
})

describe('WeekCalendarView: C で作成カード', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it('選んでいる日の次の正時で作成カードが開き、そのまま入れるとその時間の予定になる', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(instantFromWall('2026-10-07', '16:20', appTimeZone()))
    useTaskStore.setState({ tasks: [], defaultBlockMinutes: 60 })
    render(<WeekCalendarView anchor={fromDateKey('2026-10-07')} selectedDateKey="2026-10-08" threeDay />)
    act(() => {
      expect(focusQuickAdd()).toBe(true)
    })
    const input = await screen.findByPlaceholderText('Add title')
    fireEvent.change(input, { target: { value: 'Seminar' } })
    fireEvent.keyDown(input, { key: 'Enter' })
    expect(useTaskStore.getState().tasks.find((t) => t.title === 'Seminar')).toMatchObject({
      scheduledDate: '2026-10-08',
      startTime: '17:00',
      endTime: '18:00',
    })
  })

  it('今日の計画（1 日表示）では登録しない（今日の追加欄へ）', () => {
    render(<WeekCalendarView anchor={fromDateKey('2026-10-07')} selectedDateKey="2026-10-07" singleDay />)
    expect(hasQuickAddTarget()).toBe(false)
  })
})

/** 習慣の段の丸（格子の枠は除く） */
/** 習慣の段の左の「習慣 ▾」（その週の今日、無ければ最初の日の一覧を開く） */
function openHabitList() {
  fireEvent.click(screen.getByRole('button', { name: 'Habits' }))
}

function rowDots(container: HTMLElement): HTMLElement[] {
  return [...container.querySelectorAll<HTMLElement>('[data-block-id^="habit-slot::"]')].filter((el) => !el.closest('[data-datekey]'))
}

describe('WeekCalendarView: 習慣の枠', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  /** 今は 10/7 16:00。毎日 7:00–7:30 の Run（10/7 は始まっている） */
  function seedHabit() {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(instantFromWall('2026-10-07', '16:00', appTimeZone()))
    useTaskStore.setState({ habits: [], tasks: [] })
    const id = useTaskStore.getState().addHabit({
      title: 'Run',
      color: '#0B8043',
      timeMode: 'range',
      startTime: '07:00',
      endTime: '07:30',
      frequency: { type: 'daily' },
      weekdayTimes: undefined,
      goalMinutes: undefined,
    })
    const view = render(<WeekCalendarView anchor={fromDateKey('2026-10-07')} selectedDateKey="2026-10-07" threeDay />)
    const block = () => view.container.querySelector<HTMLElement>(`[data-datekey="2026-10-07"] [data-block-id^="habit-slot::"]`)!
    return { id, block }
  }

  it('押すと小さなカードが開き、✓ で予定どおり達成になる', async () => {
    const { id, block } = seedHabit()
    fireEvent.keyDown(block(), { key: 'Enter' })
    const card = await screen.findByRole('dialog', { name: 'Run' })
    fireEvent.click(within(card).getByRole('button', { name: 'Done as planned (log it)' }))
    expect(useTaskStore.getState().tasks.some((t) => t.habitId === id && t.startTime === '07:00')).toBe(true)
    // 済んだ枠も押すとカード（取り消しが出る）
    fireEvent.click(block())
    const again = await screen.findByRole('dialog', { name: 'Run' })
    expect(within(again).getByRole('button', { name: 'Mark as not done' })).toBeInTheDocument()
  })

  it('右クリックで習慣のメニュー', () => {
    const { block } = seedHabit()
    fireEvent.contextMenu(block(), { clientX: 100, clientY: 100 })
    expect(screen.getByRole('menu')).toBeInTheDocument()
  })

  it('時刻ひとつの習慣は格子に置かず、習慣の段に時刻つきで出す', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(instantFromWall('2026-10-07', '16:00', appTimeZone()))
    useTaskStore.setState({ habits: [], tasks: [] })
    const id = useTaskStore.getState().addHabit({
      title: 'Stretch',
      color: '#0B8043',
      timeMode: 'fixed',
      startTime: '07:00',
      endTime: null,
      frequency: { type: 'daily' },
      weekdayTimes: undefined,
      goalMinutes: undefined,
    })
    const view = render(<WeekCalendarView anchor={fromDateKey('2026-10-07')} selectedDateKey="2026-10-07" threeDay />)
    expect(view.container.querySelector('[data-datekey] [data-block-id^="habit-slot::"]')).toBeNull()
    expect(screen.getByText('Habits')).toBeInTheDocument()
    // 段は丸だけ。時刻と題名は名前（ヒント）で
    expect(rowDots(view.container).map((el) => el.getAttribute('aria-label'))).toEqual(['07:00 Stretch', '07:00 Stretch', '07:00 Stretch'])
    // 丸はほかの画面と同じく押すと ✓（10/7 の 7:00 は始まっている）。「元に戻す」のトーストで戻せる
    const chip = view.container.querySelector<HTMLElement>(`[data-block-id="habit-slot::${id}::2026-10-07"]`)!
    fireEvent.click(chip)
    expect(useTaskStore.getState().habits[0]!.completedDates).toContain('2026-10-07')
    expect(chip).toHaveAttribute('aria-pressed', 'true')
    const banner = useTaskStore.getState().undoBanner!
    expect(banner.text).toEqual({ key: 'undo.habitRecorded', params: { name: 'Stretch', label: '' } })
    act(() => {
      useTaskStore.getState().undoOperation(banner.undoId!)
    })
    expect(useTaskStore.getState().habits[0]!.completedDates).not.toContain('2026-10-07')
    // 名前・カードへは左の「習慣 ▾」から（今日の一覧）。一覧の ✓ でも達成
    openHabitList()
    const list = await screen.findByRole('dialog', { name: 'Habits on 10/7' })
    const row = list.querySelector<HTMLElement>(`[data-block-id="habit-slot::${id}::2026-10-07"]`)!
    fireEvent.click(within(row).getByRole('button', { name: 'Done as planned (log it)' }))
    expect(useTaskStore.getState().habits[0]!.completedDates).toContain('2026-10-07')
    // 一覧の行を押すとカード
    fireEvent.click(within(row).getByText('Stretch'))
    expect(await screen.findByRole('dialog', { name: 'Stretch' })).toBeInTheDocument()
  })

  it('今日でもまだ始まっていない時刻の習慣は、段・一覧とも「先」の丸（✓ を出さない）', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(instantFromWall('2026-10-07', '16:00', appTimeZone()))
    useTaskStore.setState({ habits: [], tasks: [] })
    const add = (title: string, startTime: string) =>
      useTaskStore.getState().addHabit({
        title,
        color: '#0B8043',
        timeMode: 'fixed',
        startTime,
        endTime: null,
        frequency: { type: 'daily' },
        weekdayTimes: undefined,
        goalMinutes: undefined,
      })
    const early = add('Stretch', '07:00')
    const late = add('Read', '22:00')
    const view = render(<WeekCalendarView anchor={fromDateKey('2026-10-07')} selectedDateKey="2026-10-07" threeDay />)
    const state = (root: ParentNode, id: string) =>
      root.querySelector(`[data-block-id="habit-slot::${id}::2026-10-07"] [data-dot-state]`)!.getAttribute('data-dot-state')
    expect(state(view.container, early)).toBe('today')
    expect(state(view.container, late)).toBe('future')
    // 先の丸は押しても何もしない（一覧も開かない）
    const lateDot = view.container.querySelector<HTMLElement>(`[data-block-id="habit-slot::${late}::2026-10-07"]`)!
    expect(lateDot).toHaveAttribute('aria-disabled', 'true')
    fireEvent.click(lateDot)
    expect(useTaskStore.getState().habits.find((h) => h.id === late)!.completedDates).toEqual([])
    expect(screen.queryByRole('dialog')).toBeNull()
    openHabitList()
    const list = await screen.findByRole('dialog', { name: 'Habits on 10/7' })
    expect(state(list, early)).toBe('today')
    expect(state(list, late)).toBe('future')
    expect(within(list).getAllByRole('button', { name: 'Done as planned (log it)' })).toHaveLength(1)
  })

  it('一覧の行は右クリックで習慣のメニュー、10/8（先の日）は ✓ を出さない', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(instantFromWall('2026-10-07', '16:00', appTimeZone()))
    useTaskStore.setState({ habits: [], tasks: [] })
    const id = useTaskStore.getState().addHabit({
      title: 'Stretch',
      color: '#0B8043',
      timeMode: 'fixed',
      startTime: '07:00',
      endTime: null,
      frequency: { type: 'daily' },
      weekdayTimes: undefined,
      goalMinutes: undefined,
    })
    const view = render(<WeekCalendarView anchor={fromDateKey('2026-10-07')} selectedDateKey="2026-10-07" threeDay />)
    // 10/8 の丸は先の日なので押しても何もしない。一覧は「習慣 ▾」から開いて › で次の日へ
    fireEvent.click(view.container.querySelector<HTMLElement>(`[data-block-id="habit-slot::${id}::2026-10-08"]`)!)
    expect(useTaskStore.getState().habits[0]!.completedDates).toEqual([])
    openHabitList()
    expect(screen.getByRole('button', { name: 'Previous day' })).toBeDisabled()
    fireEvent.click(screen.getByRole('button', { name: 'Next day' }))
    const list = await screen.findByRole('dialog', { name: 'Habits on 10/8' })
    expect(within(list).queryByRole('button', { name: 'Done as planned (log it)' })).toBeNull()
    fireEvent.contextMenu(within(list).getByText('Stretch'), { clientX: 100, clientY: 100 })
    expect(screen.getByRole('menu')).toBeInTheDocument()
  })

  it('習慣の段のチップをその日の格子に落とすと、その日だけ枠になる（ほかの日には置かない）', () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(instantFromWall('2026-10-07', '16:00', appTimeZone()))
    useTaskStore.setState({ habits: [], tasks: [] })
    const id = useTaskStore.getState().addHabit({
      title: 'Stretch',
      color: '#0B8043',
      timeMode: 'fixed',
      startTime: '07:00',
      endTime: null,
      frequency: { type: 'daily' },
      weekdayTimes: undefined,
      goalMinutes: undefined,
    })
    const view = render(<WeekCalendarView anchor={fromDateKey('2026-10-07')} selectedDateKey="2026-10-07" threeDay />)
    const slotId = `habit-slot::${id}::2026-10-08`
    const transfer = {
      types: ['application/x-task-id'],
      getData: (t: string) => (t === 'application/x-task-id' ? slotId : ''),
      dropEffect: 'none',
      effectAllowed: 'copyMove',
    }
    const column = (day: string) => view.container.querySelector<HTMLElement>(`[data-datekey="${day}"]`)!
    // jsdom の DragEvent は clientY を持たないので足す
    const drop = (el: HTMLElement) => {
      const ev = createEvent.drop(el, { dataTransfer: transfer })
      Object.defineProperty(ev, 'clientY', { value: 0 })
      fireEvent(el, ev)
    }
    drop(column('2026-10-09'))
    expect(useTaskStore.getState().habits[0]!.timeOverrides).toBeUndefined()
    drop(column('2026-10-08'))
    expect(useTaskStore.getState().habits[0]!.timeOverrides?.['2026-10-08']).toEqual({ startTime: '00:00', endTime: '01:00' })
    expect(column('2026-10-08').querySelector(`[data-block-id="${slotId}"]`)).not.toBeNull()
    expect(rowDots(view.container)).toHaveLength(2)
  })

  it('今日の画面で習慣を予定の列に落とすとその日だけの枠、記録の列ならその時間の記録（今より先は不可）', () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(instantFromWall('2026-10-07', '16:00', appTimeZone()))
    useTaskStore.setState({ habits: [], tasks: [] })
    const id = useTaskStore.getState().addHabit({
      title: 'Wash puff',
      color: '#0B8043',
      timeMode: 'none',
      startTime: null,
      endTime: null,
      frequency: { type: 'daily' },
      weekdayTimes: undefined,
      goalMinutes: undefined,
    })
    const view = render(<WeekCalendarView anchor={fromDateKey('2026-10-07')} selectedDateKey="2026-10-07" singleDay />)
    const slotId = `habit-slot::${id}::2026-10-07`
    const transfer = {
      types: ['application/x-task-id'],
      getData: (t: string) => (t === 'application/x-task-id' ? slotId : ''),
      dropEffect: 'none',
      effectAllowed: 'copyMove',
    }
    const column = view.container.querySelector<HTMLElement>('[data-datekey="2026-10-07"]')!
    // jsdom の列は幅 0（左端が 0）なので、clientX が負なら予定の列、0 以上なら記録の列
    const drop = (clientX: number, clientY: number) => {
      const ev = createEvent.drop(column, { dataTransfer: transfer })
      Object.defineProperty(ev, 'clientX', { value: clientX })
      Object.defineProperty(ev, 'clientY', { value: clientY })
      fireEvent(column, ev)
    }
    // 列に高さを持たせる（jsdom は高さ 0）
    const hour = HOUR_HEIGHT
    column.getBoundingClientRect = () => ({
      top: 0,
      left: 0,
      right: 0,
      bottom: hour * 24,
      width: 0,
      height: hour * 24,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    })
    drop(-1, 0)
    expect(useTaskStore.getState().habits[0]!.timeOverrides?.['2026-10-07']).toEqual({ startTime: '00:00', endTime: '01:00' })
    expect(column.querySelector(`[data-block-id="${slotId}"]`)).not.toBeNull()
    // 今（16:00）より先の記録は作らない
    drop(0, hour * 20)
    expect(useTaskStore.getState().tasks.filter((t) => t.kind === 'log')).toHaveLength(0)
    // 終わりは今で切る
    drop(0, hour * 15.5)
    const logs = useTaskStore.getState().tasks.filter((t) => t.kind === 'log')
    expect(logs).toHaveLength(1)
    expect(logs[0]).toMatchObject({ habitId: id, dueDate: '2026-10-07', startTime: '15:30', endTime: '16:00' })
    expect(useTaskStore.getState().habits[0]!.completedDates).toEqual(['2026-10-07'])
  })

  it('格子に置いた時刻ひとつの習慣は、メニューの「習慣の段に戻す」でチップに戻る', () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(instantFromWall('2026-10-07', '16:00', appTimeZone()))
    useTaskStore.setState({ habits: [], tasks: [] })
    const id = useTaskStore.getState().addHabit({
      title: 'Stretch',
      color: '#0B8043',
      timeMode: 'fixed',
      startTime: '07:00',
      endTime: null,
      frequency: { type: 'daily' },
      weekdayTimes: undefined,
      goalMinutes: undefined,
    })
    useTaskStore.getState().setHabitDayTime(id, '2026-10-08', '09:00', '10:00')
    const view = render(<WeekCalendarView anchor={fromDateKey('2026-10-07')} selectedDateKey="2026-10-07" threeDay />)
    const slotId = `habit-slot::${id}::2026-10-08`
    const tile = view.container.querySelector<HTMLElement>(`[data-datekey="2026-10-08"] [data-block-id="${slotId}"]`)!
    fireEvent.contextMenu(tile, { clientX: 100, clientY: 100 })
    fireEvent.click(screen.getByRole('menuitem', { name: /Move back to Habits row/ }))
    expect(useTaskStore.getState().habits[0]!.timeOverrides).toBeUndefined()
    expect(view.container.querySelector(`[data-datekey="2026-10-08"] [data-block-id="${slotId}"]`)).toBeNull()
    expect(rowDots(view.container)).toHaveLength(3)
    // 置いていない日のチップのメニューには出さない
    const chip = view.container.querySelector<HTMLElement>(`[data-block-id="habit-slot::${id}::2026-10-09"]`)!
    fireEvent.contextMenu(chip, { clientX: 100, clientY: 100 })
    expect(screen.queryByRole('menuitem', { name: /Move back to Habits row/ })).toBeNull()
  })

  it('チップのカードの「時間に置く」で、習慣の時刻から既定の長さの枠になる（指でも置ける）', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(instantFromWall('2026-10-07', '16:00', appTimeZone()))
    useTaskStore.setState({ habits: [], tasks: [] })
    const id = useTaskStore.getState().addHabit({
      title: 'Stretch',
      color: '#0B8043',
      timeMode: 'fixed',
      startTime: '07:00',
      endTime: null,
      frequency: { type: 'daily' },
      weekdayTimes: undefined,
      goalMinutes: undefined,
    })
    const view = render(<WeekCalendarView anchor={fromDateKey('2026-10-07')} selectedDateKey="2026-10-07" threeDay />)
    const slotId = `habit-slot::${id}::2026-10-08`
    openHabitList()
    fireEvent.click(screen.getByRole('button', { name: 'Next day' }))
    fireEvent.click(within(await screen.findByRole('dialog', { name: 'Habits on 10/8' })).getByText('Stretch'))
    const card = await screen.findByRole('dialog', { name: 'Stretch' })
    fireEvent.click(within(card).getByRole('button', { name: 'Place on timeline' }))
    expect(useTaskStore.getState().habits[0]!.timeOverrides?.['2026-10-08']).toEqual({ startTime: '07:00', endTime: '08:00' })
    expect(view.container.querySelector(`[data-datekey="2026-10-08"] [data-block-id="${slotId}"]`)).not.toBeNull()
  })

  it('全部の日を格子に置くと、スマホは空の段を出さず、PC は落とし先として残す', () => {
    useTaskStore.setState({ habits: [], tasks: [] })
    const id = useTaskStore.getState().addHabit({
      title: 'Stretch',
      color: '#0B8043',
      timeMode: 'fixed',
      startTime: '07:00',
      endTime: null,
      frequency: { type: 'daily' },
      weekdayTimes: undefined,
      goalMinutes: undefined,
    })
    for (const day of ['2026-10-07', '2026-10-08', '2026-10-09']) useTaskStore.getState().setHabitDayTime(id, day, '09:00', '10:00')
    const mobile = render(<WeekCalendarView anchor={fromDateKey('2026-10-07')} selectedDateKey="2026-10-07" threeDay />)
    expect(screen.queryByText('Habits')).toBeNull()
    mobile.unmount()
    const original = window.matchMedia
    window.matchMedia = ((query: string) => ({
      matches: query.includes('min-width: 768px'),
      media: query,
      addEventListener() {},
      removeEventListener() {},
    })) as unknown as typeof window.matchMedia
    try {
      render(<WeekCalendarView anchor={fromDateKey('2026-10-07')} selectedDateKey="2026-10-07" threeDay />)
      expect(screen.getByText('Habits')).toBeInTheDocument()
    } finally {
      window.matchMedia = original
    }
  })

  it('開始時刻と「1 回の目標」がある習慣は、習慣の段でなく最初から格子の枠（開始〜開始＋目標）', () => {
    useTaskStore.setState({ habits: [], tasks: [] })
    const id = useTaskStore.getState().addHabit({
      title: 'Reading',
      color: '#0B8043',
      timeMode: 'fixed',
      startTime: '21:00',
      endTime: null,
      frequency: { type: 'daily' },
      weekdayTimes: undefined,
      goalMinutes: 30,
    })
    // 前から続けている習慣（作った日より前の日は枠を出さないので、作った日の印を外す）
    useTaskStore.setState((s) => ({ habits: s.habits.map((h) => ({ ...h, pastRules: undefined })) }))
    const view = render(<WeekCalendarView anchor={fromDateKey('2026-10-07')} selectedDateKey="2026-10-07" threeDay />)
    expect(screen.queryByText('Habits')).toBeNull()
    const tile = view.container.querySelector<HTMLElement>(`[data-datekey="2026-10-08"] [data-block-id="habit-slot::${id}::2026-10-08"]`)
    expect(tile).not.toBeNull()
    expect(tile!.textContent).toContain('21:00')
    expect(tile!.style.height).toBe(`${0.5 * HOUR_HEIGHT}px`)
  })

  it('時間を決めていない習慣も、習慣の段に出す（丸も一覧も習慣の並び。今日の丸は ✓、一覧からカード）', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(instantFromWall('2026-10-07', '16:00', appTimeZone()))
    useTaskStore.setState({ habits: [], tasks: [] })
    const add = (title: string, startTime: string | null) =>
      useTaskStore.getState().addHabit({
        title,
        color: '#0B8043',
        timeMode: startTime ? 'fixed' : 'none',
        startTime,
        endTime: null,
        frequency: { type: 'daily' },
        weekdayTimes: undefined,
        goalMinutes: undefined,
      })
    const puff = add('Wash puff', null)
    add('Stretch', '22:00')
    const view = render(<WeekCalendarView anchor={fromDateKey('2026-10-07')} selectedDateKey="2026-10-07" threeDay />)
    const cell = view.container.querySelector<HTMLElement>(`[data-block-id="habit-slot::${puff}::2026-10-07"]`)!.parentElement!
    // 丸は日によって入れ替わらないよう習慣の並び
    expect([...cell.children].map((c) => c.getAttribute('aria-label'))).toEqual(['Wash puff', '22:00 Stretch'])
    const chip = view.container.querySelector<HTMLElement>(`[data-block-id="habit-slot::${puff}::2026-10-07"]`)!
    expect(chip.getAttribute('draggable')).toBe('true')
    // 今日の丸を押すと達成（時間なしは記録を作らないので「達成にしました」のトースト）。もう一度で取り消し
    fireEvent.click(chip)
    expect(useTaskStore.getState().habits.find((h) => h.id === puff)!.completedDates).toContain('2026-10-07')
    expect(useTaskStore.getState().undoBanner!.text).toEqual({ key: 'undo.habitChecked', params: { name: 'Wash puff' } })
    fireEvent.click(chip)
    expect(useTaskStore.getState().habits.find((h) => h.id === puff)!.completedDates).not.toContain('2026-10-07')
    expect(useTaskStore.getState().undoBanner!.text).toEqual({ key: 'undo.habitUnchecked', params: { name: 'Wash puff' } })
    // 先の日の丸は押しても何もしない
    fireEvent.click(view.container.querySelector<HTMLElement>(`[data-block-id="habit-slot::${puff}::2026-10-08"]`)!)
    expect(useTaskStore.getState().habits.find((h) => h.id === puff)!.completedDates).toEqual([])
    openHabitList()
    fireEvent.click(screen.getByRole('button', { name: 'Next day' }))
    const list = await screen.findByRole('dialog', { name: 'Habits on 10/8' })
    // 一覧も段の丸と同じ並び
    expect([...list.querySelectorAll('[data-block-id]')].map((r) => r.textContent)).toEqual(['Wash puff', '22:00Stretch'])
    fireEvent.click(within(list).getByText('Wash puff'))
    expect(await screen.findByRole('dialog', { name: 'Wash puff' })).toBeInTheDocument()
  })

  it('スマホの 1 日表示は次の 1 件だけ題名つきで丸の ✓ を 1 タップ、残りの丸も押すと ✓（一覧は「習慣 ▾」）', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(instantFromWall('2026-10-07', '16:00', appTimeZone()))
    useTaskStore.setState({ habits: [], tasks: [] })
    const add = (title: string, startTime: string | null) =>
      useTaskStore.getState().addHabit({
        title,
        color: '#0B8043',
        timeMode: startTime ? 'fixed' : 'none',
        startTime,
        endTime: null,
        frequency: { type: 'daily' },
        weekdayTimes: undefined,
        goalMinutes: undefined,
      })
    const puff = add('Wash puff', null)
    add('Stretch', '22:00')
    const water = add('Water', null)
    const view = render(<WeekCalendarView anchor={fromDateKey('2026-10-07')} selectedDateKey="2026-10-07" />)
    expect(rowDots(view.container)).toHaveLength(3)
    // 次の 1 件（始まっている Wash puff）だけ題名つき、ほかは丸だけ
    expect(screen.getByText('Wash puff')).toBeInTheDocument()
    expect(screen.queryByText('Stretch')).toBeNull()
    // 残りの丸も押すと ✓（まだ始まっていない Stretch は何もしない）
    const dot = (name: string) => rowDots(view.container).find((el) => el.getAttribute('aria-label') === name)!
    fireEvent.click(dot('22:00 Stretch'))
    expect(screen.queryByRole('dialog')).toBeNull()
    fireEvent.click(dot('Water'))
    expect(useTaskStore.getState().habits.find((h) => h.id === water)!.completedDates).toContain('2026-10-07')
    // 一覧は左の「習慣 ▾」から（1 日なので ‹ › は出さない）
    openHabitList()
    const list = await screen.findByRole('dialog', { name: 'Habits on 10/7' })
    expect(within(list).queryByRole('button', { name: 'Next day' })).toBeNull()
    expect(within(list).queryByRole('button', { name: 'Done as planned (log it)' })).toBeNull()
    fireEvent.keyDown(document, { key: 'Escape' })
    const chip = view.container.querySelector<HTMLElement>(`[data-block-id="habit-slot::${puff}::2026-10-07"]`)!
    fireEvent.click(within(chip).getByRole('button', { name: 'Mark done' }))
    expect(useTaskStore.getState().habits.find((h) => h.id === puff)!.completedDates).toContain('2026-10-07')
  })

  it('スマホの 1 日表示は、全部済んだ日を「✓ N」1 つにまとめ、押すと一覧（✓ しても閉じない）', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(instantFromWall('2026-10-07', '16:00', appTimeZone()))
    useTaskStore.setState({ habits: [], tasks: [] })
    const add = (title: string) =>
      useTaskStore.getState().addHabit({
        title,
        color: '#0B8043',
        timeMode: 'none',
        startTime: null,
        endTime: null,
        frequency: { type: 'daily' },
        weekdayTimes: undefined,
        goalMinutes: undefined,
      })
    const ids = [add('Wash puff'), add('Water')]
    for (const id of ids) useTaskStore.getState().toggleHabitDate(id, '2026-10-07')
    const view = render(<WeekCalendarView anchor={fromDateKey('2026-10-07')} selectedDateKey="2026-10-07" />)
    expect(rowDots(view.container)).toHaveLength(0)
    fireEvent.click(screen.getByRole('button', { name: 'All 2 habits done' }))
    const list = await screen.findByRole('dialog', { name: 'Habits on 10/7' })
    fireEvent.click(within(list).getAllByRole('button', { name: 'Mark as not done' })[0]!)
    expect(useTaskStore.getState().habits.find((h) => h.id === ids[0])!.completedDates).not.toContain('2026-10-07')
    expect(screen.getByRole('dialog', { name: 'Habits on 10/7' })).toBeInTheDocument()
  })

  it('今日の計画（1 日表示）には習慣の段を出さない', () => {
    useTaskStore.setState({ habits: [], tasks: [] })
    useTaskStore.getState().addHabit({
      title: 'Stretch',
      color: '#0B8043',
      timeMode: 'fixed',
      startTime: '22:00',
      endTime: null,
      frequency: { type: 'daily' },
      weekdayTimes: undefined,
      goalMinutes: undefined,
    })
    render(<WeekCalendarView anchor={fromDateKey('2026-10-07')} selectedDateKey="2026-10-07" singleDay />)
    expect(screen.queryByText('Habits')).toBeNull()
  })
})

describe('WeekCalendarView: 終日の行をたたんでも締切は出す', () => {
  it('置いた To-Do が多い日も、締切の旗は「他 N 件」に入れずに出す', () => {
    const at = (title: string, order: number, extra: object = {}) => ({
      ...makeTask({ title, listId: INBOX_LIST_ID, scheduledDate: '2026-10-07', ...extra }, order),
      id: title,
    })
    useTaskStore.setState({
      tasks: [at('A', 0), at('B', 1), at('C', 2), at('D', 3), at('Report', 4, { scheduledDate: '2026-10-06', dueDate: '2026-10-07' })],
    })
    render(<WeekCalendarView anchor={fromDateKey('2026-10-06')} selectedDateKey="2026-10-06" threeDay />)
    // 10/6 の置いた日のチップと、10/7 の締切の旗
    expect(screen.getAllByText('Report')).toHaveLength(2)
    expect(screen.getByText('+2 more')).toBeInTheDocument()
    expect(screen.queryByText('C')).toBeNull()
  })
})
