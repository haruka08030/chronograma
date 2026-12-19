import { fireEvent, render } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useTaskStore } from '../../store/taskStore'
import { makeTask } from '../../store/taskHelpers'
import { INBOX_LIST_ID } from '../../store/storeConstants'
import { appTodayKey } from '../../lib/timeZone'
import { toDateKey, fromDateKey } from '../../lib/dateKey'
import { addDays } from 'date-fns'
import i18n from '../../i18n/config'
import { QuickCreatePopover } from './QuickCreatePopover'

const anchor = { top: 100, left: 100, right: 200, bottom: 140 }
// 今日は各テストの中で読む（ファイルを読んだときに決めると、0 時をまたいで走ったときに明日がずれる）
const today = () => appTodayKey()
const tomorrow = () => toDateKey(addDays(fromDateKey(today()), 1))

function open(estimateMinutes: number) {
  useTaskStore.setState({
    tasks: [{ ...makeTask({ title: 'レポート', listId: INBOX_LIST_ID, dueDate: tomorrow(), estimateMinutes }, 0), id: 'r' }],
  })
  const onClose = vi.fn()
  const view = render(
    <QuickCreatePopover
      anchor={anchor}
      dateKey={today()}
      startTime="10:40"
      endTime="11:40"
      onTimesChange={() => {}}
      onClose={onClose}
      onCreated={() => {}}
    />,
  )
  return { view, onClose }
}

describe('QuickCreatePopover: 枠に入る To-Do を置く', () => {
  beforeEach(() => localStorage.clear())

  it('60 分の枠に、見積もり 45 分・締切 明日の To-Do を置く 1 行が出て、押すと 45 分の予定になる', () => {
    const { view, onClose } = open(45)
    const row = view.getByRole('button', { name: /レポート.*45m.*due tomorrow/i })
    fireEvent.click(row)
    expect(useTaskStore.getState().tasks.find((x) => x.id === 'r')).toMatchObject({
      scheduledDate: today(),
      startTime: '10:40',
      endTime: '11:25',
    })
    expect(onClose).toHaveBeenCalled()
  })

  it('見積もりが枠より長ければ何も出さない', () => {
    const { view } = open(90)
    expect(view.queryByRole('button', { name: /レポート/ })).toBeNull()
  })

  it('タイトルを書き始めたら消える', () => {
    const { view } = open(45)
    fireEvent.change(view.getByPlaceholderText(i18n.t('quickCreate.titlePlaceholder')), { target: { value: '新しい' } })
    expect(view.queryByRole('button', { name: /レポート/ })).toBeNull()
  })
})

describe('QuickCreatePopover: 記録の列の「＋ 記録なし」', () => {
  beforeEach(() => localStorage.clear())

  const openLog = () => {
    const log = (id: string, title: string, category: string | null) => ({
      ...makeTask({ title, listId: INBOX_LIST_ID, dueDate: today(), startTime: '08:00', endTime: '09:00' }, 0),
      id,
      kind: 'log' as const,
      completed: true,
      category,
      tags: category ? [category] : [],
    })
    useTaskStore.setState({ tasks: [log('l1', '授業', '授業'), log('l2', '授業', '授業'), log('l3', 'メール返信', null)] })
    const onClose = vi.fn()
    const view = render(
      <QuickCreatePopover
        anchor={anchor}
        dateKey={today()}
        startTime="07:00"
        endTime="10:00"
        asLog
        onTimesChange={() => {}}
        onClose={onClose}
        onCreated={() => {}}
      />,
    )
    return { view, onClose }
  }

  it('書く前は、よく記録するもののチップを出し、押すとその時間をその名前とラベルで記録する', () => {
    const { view, onClose } = openLog()
    fireEvent.click(view.getByRole('button', { name: /07:00.*10:00.*授業/ }))
    expect(useTaskStore.getState().tasks.find((x) => x.startTime === '07:00')).toMatchObject({
      title: '授業',
      endTime: '10:00',
      tags: ['授業'],
    })
    expect(onClose).toHaveBeenCalled()
  })

  it('名前を書き始めたらチップは消える', () => {
    const { view } = openLog()
    fireEvent.change(view.getByPlaceholderText(i18n.t('quickCreate.logPlaceholder')), { target: { value: 'ジ' } })
    expect(document.querySelector('[data-recent-log-chips]')).toBeNull()
  })
})

describe('QuickCreatePopover: 予定の作成先を名前から選ぶ（#626）', () => {
  beforeEach(() => {
    localStorage.clear()
    // 前回は予定を Google に作った
    localStorage.setItem('chronograma-quick-create-v1', JSON.stringify({ kind: 'event', eventToGoogle: true }))
    useTaskStore.setState({
      googleConnected: true,
      googleCanWrite: true,
      addons: { ...useTaskStore.getState().addons, googleSkip: ['面接対策'] },
      calendarEvents: [
        { id: 'g1', summary: 'ゼミ', start: '', end: '', date: '2026-10-01', startTime: '10:00', endTime: '11:00', isAllDay: false },
      ],
      tasks: [
        {
          ...makeTask({ title: '移動', listId: INBOX_LIST_ID, scheduledDate: '2026-10-01', startTime: '09:00', endTime: '09:30' }, 0),
          id: 'm',
          kind: 'event',
        },
      ],
    })
  })

  const openCard = () =>
    render(
      <QuickCreatePopover
        anchor={anchor}
        dateKey={today()}
        startTime="10:00"
        endTime="11:00"
        onTimesChange={() => {}}
        onClose={() => {}}
        onCreated={() => {}}
      />,
    )
  const google = () => i18n.t('googleEdit.destGoogle')
  const selectedText = (view: ReturnType<typeof openCard>) => {
    const select = view.container.querySelector('select')!
    return select.options[select.selectedIndex].textContent
  }

  it('アプリの予定の名前ならリスト、Google の予定の名前なら Google、分からなければ前回のまま', () => {
    const view = openCard()
    const input = view.getByPlaceholderText(i18n.t('quickCreate.titlePlaceholder'))
    expect(selectedText(view)).toBe(google())
    fireEvent.change(input, { target: { value: ' 移動' } })
    expect(selectedText(view)).not.toBe(google())
    fireEvent.change(input, { target: { value: 'ゼミ' } })
    expect(selectedText(view)).toBe(google())
    fireEvent.change(input, { target: { value: '面接対策' } })
    expect(selectedText(view)).not.toBe(google())
    fireEvent.change(input, { target: { value: '買い物' } })
    expect(selectedText(view)).toBe(google())
  })

  it('自分で選び直したら、その名前の間は名前から変えない', () => {
    const view = openCard()
    const input = view.getByPlaceholderText(i18n.t('quickCreate.titlePlaceholder'))
    fireEvent.change(input, { target: { value: '移動' } })
    const select = view.container.querySelector('select')!
    fireEvent.change(select, { target: { value: '__google__:primary' } })
    expect(selectedText(view)).toBe(google())
  })

  it('アプリの予定の名前で保存すると Google ではなくアプリの予定になる', () => {
    const view = openCard()
    fireEvent.change(view.getByPlaceholderText(i18n.t('quickCreate.titlePlaceholder')), { target: { value: '移動' } })
    fireEvent.click(view.getByRole('button', { name: i18n.t('common.save') }))
    expect(useTaskStore.getState().tasks.filter((x) => x.title === '移動' && x.kind === 'event')).toHaveLength(2)
  })
})

describe('QuickCreatePopover: 習慣の名前の候補（#667）', () => {
  beforeEach(() => localStorage.clear())

  it('題名に名前の合う習慣を出し、押すと予定は作らずその日の習慣の枠をこの時間に置く', () => {
    const weekday = ((fromDateKey(today()).getDay() + 6) % 7) + 1
    // 今日を決めた曜日に入れない習慣（今日は「この日もやる」日になる）
    const other = (weekday % 7) + 1
    useTaskStore.setState({
      tasks: [],
      habits: [
        {
          id: 'gym',
          title: 'Gym',
          color: '#33B679',
          timeMode: 'range',
          startTime: '18:00',
          endTime: '19:00',
          frequency: { type: 'weekly', weekdays: [other as 1] },
          createdAt: '2026-01-01T00:00:00.000Z',
          updatedAt: '2026-01-01T00:00:00.000Z',
          completedDates: [],
          archivedAt: null,
        },
      ],
    })
    const onClose = vi.fn()
    const view = render(
      <QuickCreatePopover
        anchor={anchor}
        dateKey={today()}
        startTime="07:00"
        endTime="08:00"
        onTimesChange={() => {}}
        onClose={onClose}
        onCreated={() => {}}
      />,
    )
    fireEvent.change(view.getByPlaceholderText(i18n.t('quickCreate.titlePlaceholder')), { target: { value: 'gym' } })
    fireEvent.click(view.getByRole('button', { name: /Put habit.*Gym/ }))
    expect(useTaskStore.getState().habits[0]!.timeOverrides?.[today()]).toEqual({ startTime: '07:00', endTime: '08:00', extra: true })
    expect(useTaskStore.getState().tasks).toHaveLength(0)
    expect(onClose).toHaveBeenCalled()
  })
})

describe('QuickCreatePopover: 予定・To-Do の名前の候補と色（#704）', () => {
  beforeEach(() => {
    localStorage.clear()
    localStorage.setItem('chronograma-quick-create-v1', JSON.stringify({ kind: 'event', eventToGoogle: false }))
    useTaskStore.setState({
      googleConnected: false,
      calendarEvents: [],
      tasks: [
        {
          ...makeTask(
            { title: 'バイト 渋谷', listId: INBOX_LIST_ID, scheduledDate: '2026-10-01', startTime: '17:00', endTime: '21:00' },
            0,
          ),
          id: 'b',
          kind: 'event',
          color: '#F4511E',
        },
      ],
    })
  })

  const openCard = () =>
    render(
      <QuickCreatePopover
        anchor={anchor}
        dateKey={today()}
        startTime="17:00"
        endTime="21:00"
        onTimesChange={() => {}}
        onClose={() => {}}
        onCreated={() => {}}
      />,
    )

  it('打つと前の予定の名前を候補に出し、選んで保存すると同じ色の予定になる', () => {
    const view = openCard()
    const input = view.getByPlaceholderText(i18n.t('quickCreate.titlePlaceholder'))
    fireEvent.focus(input)
    fireEvent.change(input, { target: { value: 'バイト' } })
    fireEvent.click(view.getByRole('option', { name: /バイト 渋谷/ }))
    expect((input as HTMLInputElement).value).toBe('バイト 渋谷')
    fireEvent.click(view.getByRole('button', { name: i18n.t('common.save') }))
    const created = useTaskStore.getState().tasks.filter((x) => x.title === 'バイト 渋谷' && x.id !== 'b')
    expect(created).toHaveLength(1)
    expect(created[0]).toMatchObject({ kind: 'event', color: '#F4511E', scheduledDate: today(), startTime: '17:00' })
  })

  it('同じ名前の予定が無ければ色を付けない', () => {
    const view = openCard()
    fireEvent.change(view.getByPlaceholderText(i18n.t('quickCreate.titlePlaceholder')), { target: { value: '面接' } })
    fireEvent.click(view.getByRole('button', { name: i18n.t('common.save') }))
    expect(useTaskStore.getState().tasks.find((x) => x.title === '面接')?.color ?? null).toBeNull()
  })
})

describe('QuickCreatePopover: よく入れる予定（#743）', () => {
  beforeEach(() => {
    localStorage.clear()
    localStorage.setItem('chronograma-quick-create-v1', JSON.stringify({ kind: 'event', eventToGoogle: false }))
    useTaskStore.setState({
      googleConnected: false,
      calendarEvents: [],
      tasks: [],
      eventTemplates: [
        { id: 'e', title: '早番', startTime: '09:00', endTime: '15:00', color: '#F4511E' },
        { id: 'l', title: '遅番', startTime: '17:00', endTime: '00:00', color: null },
      ],
    })
  })

  const openCard = () => {
    const onTimesChange = vi.fn()
    const view = render(
      <QuickCreatePopover
        anchor={anchor}
        dateKey={today()}
        startTime="10:00"
        endTime="11:00"
        onTimesChange={onTimesChange}
        onClose={() => {}}
        onCreated={() => {}}
      />,
    )
    return { view, onTimesChange }
  }

  it('書く前はチップで出し、押すと名前・時刻・ラベルが入る（日の終わりまでは 23:59）', () => {
    const { view, onTimesChange } = openCard()
    fireEvent.click(view.getByRole('button', { name: /早番/ }))
    expect((view.getByPlaceholderText(i18n.t('quickCreate.titlePlaceholder')) as HTMLInputElement).value).toBe('早番')
    expect(onTimesChange).toHaveBeenLastCalledWith('09:00', '15:00')
    fireEvent.click(view.getByRole('button', { name: i18n.t('common.save') }))
    expect(useTaskStore.getState().tasks.find((x) => x.title === '早番')).toMatchObject({ kind: 'event', color: '#F4511E' })
  })

  it('打つと名前の候補の先頭に出て、選ぶと時刻が入る', () => {
    const { view, onTimesChange } = openCard()
    const input = view.getByPlaceholderText(i18n.t('quickCreate.titlePlaceholder'))
    fireEvent.focus(input)
    fireEvent.change(input, { target: { value: '遅' } })
    fireEvent.click(view.getByRole('option', { name: /遅番/ }))
    expect(onTimesChange).toHaveBeenLastCalledWith('17:00', '00:00')
  })

  it('To-Do のときは出さない', () => {
    localStorage.setItem('chronograma-quick-create-v1', JSON.stringify({ kind: 'todo', eventToGoogle: false }))
    const { view } = openCard()
    expect(view.queryByRole('button', { name: /早番/ })).toBeNull()
  })
})

describe('QuickCreatePopover: 日付を変える（#797）', () => {
  beforeEach(() => localStorage.clear())

  it('日時を押して広げると日付がボタンになり、カレンダーで選んだ日を知らせ、カードは閉じない', () => {
    useTaskStore.setState({ tasks: [] })
    const onDateChange = vi.fn()
    const onClose = vi.fn()
    const view = render(
      <QuickCreatePopover
        anchor={anchor}
        dateKey={today()}
        startTime="10:00"
        endTime="11:00"
        onTimesChange={() => {}}
        onDateChange={onDateChange}
        onClose={onClose}
        onCreated={() => {}}
      />,
    )
    fireEvent.click(view.getByRole('button', { name: /10:00/ }))
    fireEvent.click(view.getByRole('button', { name: /Change date/ }))
    fireEvent.click(view.getByRole('button', { name: 'Tomorrow' }))
    expect(onDateChange).toHaveBeenCalledWith(tomorrow())
    expect(onClose).not.toHaveBeenCalled()
  })
})

describe('QuickCreatePopover: 時間を決めない・繰り返し・何日もの予定（#801・#802）', () => {
  beforeEach(() => localStorage.clear())

  function openWide() {
    useTaskStore.setState({ tasks: [] })
    const view = render(
      <QuickCreatePopover
        anchor={anchor}
        dateKey={today()}
        startTime="10:00"
        endTime="11:00"
        onTimesChange={() => {}}
        onDateChange={() => {}}
        onClose={() => {}}
        onCreated={() => {}}
      />,
    )
    fireEvent.click(view.getByRole('button', { name: /10:00/ }))
    return view
  }

  it('「時間を決めない」にすると時刻の欄を隠し、時刻の無い To-Do として作る。繰り返しも付く', () => {
    const view = openWide()
    fireEvent.change(view.getByPlaceholderText(i18n.t('quickCreate.titlePlaceholder')), { target: { value: '洗濯' } })
    fireEvent.click(view.getByRole('checkbox', { name: 'No set time' }))
    expect(view.queryByRole('combobox', { name: 'Start' })).toBeNull()
    fireEvent.change(view.getByRole('combobox', { name: 'Repeat' }), { target: { value: 'weekly' } })
    fireEvent.click(view.getByRole('button', { name: i18n.t('common.save') }))
    const made = useTaskStore.getState().tasks.find((x) => x.title === '洗濯')
    expect(made).toMatchObject({ scheduledDate: today(), startTime: null, endTime: null })
    expect(made?.recurrence?.type).toBe('weekly')
  })

  it('外すと前の時刻に戻る', () => {
    const view = openWide()
    const box = view.getByRole('checkbox', { name: 'No set time' })
    fireEvent.click(box)
    fireEvent.click(box)
    expect(view.getByRole('combobox', { name: 'Start' })).toHaveValue('10:00')
  })

  it('時間を決めない予定に終わりの日を付けると何日もの予定になる', () => {
    const view = openWide()
    fireEvent.change(view.getByPlaceholderText(i18n.t('quickCreate.titlePlaceholder')), { target: { value: '文化祭' } })
    fireEvent.click(view.getByRole('checkbox', { name: 'No set time' }))
    fireEvent.click(view.getByRole('button', { name: /Add end date/ }))
    fireEvent.click(view.getByRole('button', { name: 'Tomorrow' }))
    fireEvent.click(view.getByRole('button', { name: i18n.t('common.save') }))
    expect(useTaskStore.getState().tasks.find((x) => x.title === '文化祭')).toMatchObject({ scheduledDate: today(), endDate: tomorrow() })
  })
})
