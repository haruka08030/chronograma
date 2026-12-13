import { describe, expect, it } from 'vitest'
import { makeTask } from '../store/taskHelpers'
import { INBOX_ID } from '../store/storeConstants'
import type { Task } from '../types/task'
import { countedOf, normalizeCountedTags, withCountTags, type CountedTag } from './countTags'
import { countedTotals, unsplitLogs } from './countTagTotals'

const counted: CountedTag[] = [
  { tag: '中国語', label: '勉強', since: '2026-10-05' },
  { tag: '統計学', label: '勉強', since: '2026-10-01' },
]
const log = (id: string, day: string, start: string, end: string, over: Partial<Task> = {}): Task => ({
  ...makeTask({ title: id, listId: INBOX_ID, dueDate: day, startTime: start, endTime: end }, 0),
  id,
  kind: 'log',
  completed: true,
  category: '勉強',
  ...over,
})

describe('時間を数えるタグ（#763）', () => {
  it('印の並びをそろえる（同じタグは 1 つ、日付の無いものは落とす）', () => {
    expect(
      normalizeCountedTags([{ tag: ' 中国語 ', label: '勉強', since: '2026-10-05' }, { tag: '中国語', since: '2026-10-06' }, { tag: 'x' }]),
    ).toEqual([{ tag: '中国語', label: '勉強', since: '2026-10-05' }])
  })

  it('To-Do のタグのうち数えるものだけ、数えるタグの書き方で', () => {
    expect(countedOf(['ＨＳＫ', '中国語', 'レポート'], counted)).toEqual(['中国語'])
  })

  it('To-Do から始めた記録に、その To-Do の数えるタグを付ける。付いていればそのまま', () => {
    const todo = { ...makeTask({ title: '単語', listId: INBOX_ID, tags: ['中国語', '毎日'] }, 0), id: 't' }
    const fresh = log('l', '2026-10-06', '09:00', '09:30', { sourceTaskId: 't' })
    expect(withCountTags(fresh, { tasks: [todo], habits: [], counted }).countTags).toEqual(['中国語'])
    const mine = { ...fresh, countTags: ['統計学'] }
    expect(withCountTags(mine, { tasks: [todo], habits: [], counted }).countTags).toEqual(['統計学'])
  })

  it('タグごとの時間は数え始めた日から。1 つの記録が 2 つのタグに入る', () => {
    const tasks = [
      log('before', '2026-10-04', '09:00', '10:00', { countTags: ['中国語'] }),
      log('both', '2026-10-13', '09:00', '10:00', { countTags: ['中国語', '統計学'] }),
    ]
    const rows = countedTotals(tasks, counted, '2026-10-14')
    expect(rows.find((r) => r.tag === '中国語')).toMatchObject({ week: 60, month: 60, all: 60 })
    expect(rows.find((r) => r.tag === '統計学')).toMatchObject({ all: 60 })
  })

  it('ラベルの「分けていない」記録: そのラベルの数えるタグが何も無いもの（数え始めより前は入れない）', () => {
    const tasks = [
      log('a', '2026-10-13', '09:00', '10:00'),
      log('b', '2026-10-13', '11:00', '11:30', { countTags: ['統計学'] }),
      log('old', '2026-09-20', '09:00', '10:00'),
      log('other', '2026-10-13', '12:00', '13:00', { category: 'バイト' }),
    ]
    expect(unsplitLogs(tasks, counted, '勉強', (x) => x.category ?? '', '2026-10-14')).toEqual({ ids: ['a'], minutes: 60 })
  })
})
