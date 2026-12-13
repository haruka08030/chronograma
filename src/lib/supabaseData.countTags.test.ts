import { describe, expect, it } from 'vitest'
import { rowToTask, taskToRow } from './supabaseData'
import { makeTask } from '../store/taskHelpers'
import { INBOX_ID } from '../store/storeConstants'

describe('記録の数えるタグの列（#763、058）', () => {
  it('記録の行だけ count_tags に書き、読むと countTags になる。無ければ null で項目を持たない', () => {
    const log = {
      ...makeTask(
        { title: '単語帳', listId: INBOX_ID, dueDate: '2026-10-08', startTime: '09:00', endTime: '09:30', kind: 'log', completed: true },
        0,
      ),
      countTags: ['中国語'],
    }
    const row = taskToRow('u', log)
    expect(row.count_tags).toEqual(['中国語'])
    expect(rowToTask(row).countTags).toEqual(['中国語'])
    const plain = taskToRow('u', { ...log, countTags: undefined })
    expect(plain.count_tags).toBeNull()
    expect(rowToTask(plain)).not.toHaveProperty('countTags')
    const todo = taskToRow('u', { ...makeTask({ title: 'x', listId: INBOX_ID }, 0), countTags: ['中国語'] })
    expect(todo.count_tags).toBeNull()
  })
})
