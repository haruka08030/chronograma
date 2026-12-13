import { describe, expect, it } from 'vitest'
import { makeTask } from '../store/taskHelpers'
import { INBOX_ID } from '../store/storeConstants'
import type { Task } from '../types/task'
import { emptyTerm } from './schoolTerms'
import { courseStudyTime, studyCandidates, titleIsCourse } from './courseStudy'

const term = emptyTerm('t1', { termStart: '2026-10-01', termEnd: '2027-01-31' })

const log = (id: string, title: string, date: string, start: string, end: string, extra: Partial<Task> = {}): Task => ({
  ...makeTask({ title, listId: INBOX_ID, dueDate: date, startTime: start, endTime: end, kind: 'log' }, 0),
  id,
  ...extra,
})
const assignment: Task = { ...makeTask({ title: '第 5 回 レポート', listId: INBOX_ID, tags: ['STAT-101'] }, 0), id: 'a1' }
const lecture: Task = {
  ...makeTask({ title: '統計学', listId: INBOX_ID, scheduledDate: '2026-10-06', startTime: '09:00', endTime: '10:30', kind: 'event' }, 0),
  id: 'e1',
}

describe('授業ごとの勉強時間（#672・#765）', () => {
  const canvas: Task = { ...assignment, id: 'canvas-school.instructure.com-assignment-5' }
  it('授業の科目のタグが付いた記録を、元で授業・課題・自習に分けて、学期の間だけ数える', () => {
    const tasks = [
      canvas,
      lecture,
      log('l1', 'レポートを書く', '2026-10-07', '20:00', '21:30', { sourceTaskId: canvas.id, countTags: ['STAT-101'] }),
      log('l2', '講義', '2026-10-06', '09:00', '10:30', { sourceTaskId: 'e1', countTags: ['stat-101'] }),
      log('l3', '過去問', '2026-10-08', '18:00', '18:45', { countTags: ['STAT-101', '中国語'] }),
      // タグの無い記録は題名が合っても数えない・学期の前は数えない・削除は入れない
      log('x1', '統計学', '2026-10-08', '19:00', '20:00'),
      log('x2', '統計学', '2026-09-20', '10:00', '11:00', { countTags: ['STAT-101'] }),
      log('x4', '統計学', '2026-10-09', '12:00', '13:00', { countTags: ['STAT-101'], deletedAt: '2026-10-10T00:00:00Z' }),
    ]
    const s = courseStudyTime(tasks, term, 'STAT-101', '2026-10-14')
    expect(s.byKind).toEqual({ assignment: 90, class: 90, self: 45 })
    expect(s.total).toBe(225)
    expect(s.ids).toEqual(['l3', 'l1', 'l2'])
    // 9/28 の週から今週（10/12 の週）まで
    expect(s.weeks).toEqual([
      { start: '2026-09-28', minutes: 0 },
      { start: '2026-10-05', minutes: 225 },
      { start: '2026-10-12', minutes: 0 },
    ])
  })

  it('付ける候補は、題名が授業名で始まり、科目のタグが付いていない学期の間の記録', () => {
    const tasks = [
      log('c1', '統計学 復習', '2026-10-08', '18:00', '18:45'),
      log('c2', '統計学演習', '2026-10-08', '19:00', '20:00'),
      log('c3', '統計学', '2026-10-09', '19:00', '20:00', { countTags: ['STAT-101'] }),
    ]
    expect(studyCandidates(tasks, term, { title: '統計学', tag: 'STAT-101' }, '2026-10-14')).toEqual(['c1'])
  })

  it('授業名と同じか、授業名＋空白で始まる題名だけ（全角半角・大文字小文字は同じに数える）', () => {
    expect(titleIsCourse('統計学', '統計学')).toBe(true)
    expect(titleIsCourse('統計学　予習', '統計学')).toBe(true)
    expect(titleIsCourse('ＥＣＯＮ review', 'econ')).toBe(true)
    expect(titleIsCourse('統計学演習', '統計学')).toBe(false)
    expect(titleIsCourse('数理統計学', '統計学')).toBe(false)
  })
})
