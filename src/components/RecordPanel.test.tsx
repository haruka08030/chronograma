import { currentLabelText } from '../test/labelPicker'
import { fireEvent, render, screen } from '@testing-library/react'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import i18n from '../i18n/config'
import { useTaskStore } from '../store/taskStore'
import { setAppTimeZoneSetting } from '../lib/timeZone'
import { RecordPanel } from './RecordPanel'

/** 記録の名前の候補と、打っている間のラベルの推定（#415） */
const NOW = '2026-10-08T06:00:00.000Z' // 東京 15:00

beforeAll(async () => {
  await i18n.changeLanguage('ja')
})
afterAll(async () => {
  await i18n.changeLanguage('en')
  setAppTimeZoneSetting(null)
})
beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true })
  vi.setSystemTime(new Date(NOW))
  useTaskStore.setState({
    appTimeZone: 'Asia/Tokyo',
    tasks: [],
    activeTimer: null,
    timeLogTagPresets: ['課題', 'バイト'],
    logCategoryColors: { 課題: 'peacock', バイト: 'tomato' },
  })
  const add = useTaskStore.getState().addTimeLog
  add('STAT 勉強', '2026-10-05', '10:00', '11:30', ['課題'])
  add('STAT 勉強', '2026-10-06', '10:00', '11:30', ['課題'])
  add('カフェ', '2026-10-06', '17:00', '21:00', ['バイト'])
})
afterEach(() => vi.useRealTimers())

const openLater = () => {
  render(<RecordPanel dateKey="2026-10-08" viewingToday reviewing={false} />)
  fireEvent.click(screen.getByRole('button', { name: '後から記録' }))
  const input = screen.getByPlaceholderText(/何をした？/)
  fireEvent.focus(input)
  return input
}

describe('後から記録の開始（#720）', () => {
  it('直前の記録があれば、名前の候補を選んでも開始はその終わりのまま', () => {
    useTaskStore.getState().addTimeLog('昼ごはん', '2026-10-08', '12:00', '12:40', [])
    const input = openLater()
    fireEvent.change(input, { target: { value: 'st' } })
    fireEvent.click(screen.getByRole('option', { name: /STAT 勉強/ }))
    fireEvent.click(screen.getByRole('button', { name: '記録する' }))
    expect(useTaskStore.getState().tasks.at(-1)).toMatchObject({ title: 'STAT 勉強', startTime: '12:40', endTime: '15:00' })
  })

  it('今を丸めて切り下がっても、止めたばかりの記録の終わりから開く', () => {
    vi.setSystemTime(new Date('2026-10-08T06:02:00.000Z')) // 東京 15:02 → 丸めると 15:00
    useTaskStore.getState().addTimeLog('読書', '2026-10-08', '14:00', '15:01', [])
    openLater()
    fireEvent.click(screen.getByRole('button', { name: '記録する' }))
    expect(useTaskStore.getState().tasks.at(-1)).toMatchObject({ startTime: '15:01', endTime: '15:02' })
  })
})

describe('記録の名前の候補', () => {
  it('打つと過去の記録が出て、選ぶとラベルが入り、始まりはいつもの長さだけ前になる', () => {
    const input = openLater()
    fireEvent.change(input, { target: { value: 'st' } })
    fireEvent.click(screen.getByRole('option', { name: /STAT 勉強/ }))
    expect(input).toHaveValue('STAT 勉強')
    expect(currentLabelText(document.body, '色とラベル')).toContain('課題')
    fireEvent.click(screen.getByRole('button', { name: '記録する' }))
    expect(useTaskStore.getState().tasks.at(-1)).toMatchObject({
      title: 'STAT 勉強',
      category: '課題',
      startTime: '13:30',
      endTime: '15:00',
    })
  })

  it('空欄では最近よく記録するものを出す。打った名前から推定したラベルを先に選び、自分で選び直したら上書きしない', () => {
    const input = openLater()
    const options = screen.getAllByRole('option')
    expect(options).toHaveLength(2)
    expect(options[0]).toHaveTextContent('STAT 勉強')
    expect(options[1]).toHaveTextContent('カフェ')
    fireEvent.change(input, { target: { value: 'STAT HW' } })
    const picker = screen.getByRole('button', { name: '色とラベル' })
    expect(currentLabelText(document.body, '色とラベル')).toContain('課題')
    fireEvent.click(picker)
    fireEvent.click(screen.getByRole('radio', { name: /^バイト（/ }))
    fireEvent.change(input, { target: { value: 'STAT HW2' } })
    expect(currentLabelText(document.body, '色とラベル')).toContain('バイト')
  })

  it('よく使うラベルはチップを 1 回押せば選べ、もう一度押すと外れる（#750）', () => {
    const input = openLater()
    fireEvent.change(input, { target: { value: '散歩' } })
    const chip = screen.getByRole('button', { name: 'バイト', pressed: false })
    fireEvent.click(chip)
    expect(screen.getByRole('button', { name: 'バイト', pressed: true })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '色とラベル' })).toHaveTextContent('ほかのラベル')
    fireEvent.click(screen.getByRole('button', { name: '記録する' }))
    expect(useTaskStore.getState().tasks.at(-1)).toMatchObject({ title: '散歩', category: 'バイト' })
  })

  it('ラベルは色の一覧で選ぶ。候補は設定のラベルだけ（記録にだけ残る古いラベルは出さない）、名前の無い色は色だけ付く', () => {
    useTaskStore.getState().addTimeLog('昔', '2026-10-01', '10:00', '11:00', ['消したラベル'])
    const input = openLater()
    fireEvent.change(input, { target: { value: '散歩' } })
    fireEvent.click(screen.getByRole('button', { name: '色とラベル' }))
    expect(screen.getByRole('radio', { name: /^課題（/ })).toBeInTheDocument()
    expect(screen.queryByRole('radio', { name: /消したラベル/ })).toBeNull()
    fireEvent.click(screen.getByRole('radio', { name: 'セージ' }))
    expect(screen.getByRole('button', { name: '色とラベル' })).toHaveTextContent('セージ')
    fireEvent.click(screen.getByRole('button', { name: '記録する' }))
    expect(useTaskStore.getState().tasks.at(-1)).toMatchObject({ title: '散歩', category: null, color: '#33B679' })
  })

  it('Esc は候補だけ閉じ、何も選んでいない Enter はそのまま記録する', () => {
    const input = openLater()
    fireEvent.change(input, { target: { value: 'カ' } })
    expect(screen.getByRole('listbox')).toBeInTheDocument()
    fireEvent.keyDown(input, { key: 'Escape' })
    expect(screen.queryByRole('listbox')).toBeNull()
    expect(input).toBeInTheDocument()
    fireEvent.keyDown(input, { key: 'Enter' })
    expect(useTaskStore.getState().tasks.at(-1)).toMatchObject({ title: 'カ' })
  })

  it('後から記録で、重なる予定は候補に出さない（チェックで記録できる、#600）', () => {
    useTaskStore.setState((st) => ({
      tasks: [
        ...st.tasks,
        {
          ...st.tasks[0]!,
          id: 'ev',
          kind: 'event',
          title: 'ゼミ',
          completed: false,
          category: null,
          tags: [],
          dueDate: null,
          scheduledDate: '2026-10-08',
          startTime: '13:00',
          endTime: '14:30',
        },
      ],
    }))
    openLater()
    expect(screen.queryByRole('option', { name: /ゼミ/ })).toBeNull()
  })

  it('打った文字に合う今日の To-Do を選ぶと、その To-Do に紐づいた記録になる（#416）', () => {
    useTaskStore.getState().addTaskWithTime('STAT HW#3', '2026-10-08', '20:00', '21:00')
    const todo = useTaskStore.getState().tasks.at(-1)!
    const input = openLater()
    fireEvent.change(input, { target: { value: 'hw' } })
    fireEvent.click(screen.getByRole('option', { name: /STAT HW#3/ }))
    fireEvent.click(screen.getByRole('button', { name: '記録する' }))
    expect(useTaskStore.getState().tasks.at(-1)).toMatchObject({ title: 'STAT HW#3', kind: 'log', sourceTaskId: todo.id })
  })
})

describe('過ぎた日の後から記録（#748）', () => {
  it('過ぎた日も「後から記録」を出し、その日の記録の無い時間を候補に並べ、最後の抜けを初期値にする', () => {
    // 10/6 は 10:00–11:30 と 17:00–21:00 の記録がある日
    render(<RecordPanel dateKey="2026-10-06" viewingToday={false} reviewing={false} />)
    fireEvent.click(screen.getByRole('button', { name: '後から記録' }))
    const chips = screen.getAllByRole('button', { name: /^\d\d:\d\d–\d\d:\d\d$/ }).map((b) => b.textContent)
    expect(chips).toContain('11:30–17:00')
    // 初期値は最後の抜け（21:00 から日の終わりまで）
    expect(screen.getByRole('button', { name: '21:00–00:00' })).toHaveAttribute('aria-pressed', 'true')
    fireEvent.click(screen.getByRole('button', { name: '11:30–17:00' }))
    fireEvent.change(screen.getByPlaceholderText(/何をした？/), { target: { value: '図書館' } })
    fireEvent.click(screen.getByRole('button', { name: '記録する' }))
    expect(useTaskStore.getState().tasks.at(-1)).toMatchObject({
      title: '図書館',
      dueDate: '2026-10-06',
      startTime: '11:30',
      endTime: '17:00',
    })
  })

  it('先の日には出さない', () => {
    render(<RecordPanel dateKey="2026-10-09" viewingToday={false} reviewing={false} />)
    expect(screen.queryByRole('button', { name: '後から記録' })).toBeNull()
  })
})

describe('深夜に前の晩の記録を入れる（#787）', () => {
  it('今日の画面で 23:00–01:00 は「前日から」になり、前の日の 23:00 から今日の 01:00 までの記録になる', () => {
    vi.setSystemTime(new Date('2026-10-07T16:30:00.000Z')) // 東京 10/8 01:30
    openLater()
    const [startField, endField] = [
      screen.getByRole('combobox', { name: i18n.t('common.start') }),
      screen.getByRole('combobox', { name: i18n.t('common.end') }),
    ]
    fireEvent.change(startField, { target: { value: '23:00' } })
    fireEvent.blur(startField)
    fireEvent.change(endField, { target: { value: '01:00' } })
    fireEvent.blur(endField)
    expect(screen.getByText('前日から')).toBeInTheDocument()
    expect(screen.queryByText('今より先は記録できません')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '記録する' }))
    expect(useTaskStore.getState().tasks.at(-1)).toMatchObject({
      dueDate: '2026-10-07',
      startTime: '23:00',
      endDate: '2026-10-08',
      endTime: '01:00',
    })
  })
})
