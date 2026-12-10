import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { TASK_DEFAULTS } from '../lib/taskDefaults'

// ストアを node で読み込むための最小限の localStorage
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
const { migrateTaskState } = await import('./migrate')
const st = () => useTaskStore.getState()
const get = (id: string) => st().tasks.find((t) => t.id === id)!

const now = '2026-01-01T00:00:00.000Z'
const row = (id: string, over: Record<string, unknown> = {}) => ({
  ...TASK_DEFAULTS,
  id,
  title: id,
  description: '',
  completed: false,
  completedAt: null,
  createdAt: now,
  updatedAt: now,
  order: 0,
  listId: 'wish',
  sectionId: null,
  parentId: null,
  dueDate: null,
  startTime: null,
  endTime: null,
  priority: 'none' as const,
  tags: [],
  recurrence: null,
  ...over,
})

beforeEach(() => {
  st().resetLocalData()
  useTaskStore.setState({
    lists: [
      ...st().lists,
      { id: 'wish', name: 'やりたいこと', color: '#000000', order: 9, kind: 'someday' },
      { id: 'shop', name: '買い物', color: '#000000', order: 10, kind: 'checklist' },
    ],
    tasks: [row('f1', { somedayMonths: [11], somedayTier: 'dream' }), row('napa', { somedayMonths: [9, 10] }), row('picnic')],
  })
})

describe('いつかの行きやすい月（#733）', () => {
  it('月を選ぶ・外すは取り消しで戻り、ぜんぶ外すと項目ごと無くなる', () => {
    st().setSomedayMonths('picnic', [5, 4])
    expect(get('picnic').somedayMonths).toEqual([4, 5])
    st().setSomedayMonths('picnic', null)
    expect('somedayMonths' in get('picnic')).toBe(false)
    st().undoLastOperation()
    expect(get('picnic').somedayMonths).toEqual([4, 5])
  })

  it('同じ月を選び直しても書き換えない（同期で送らない）', () => {
    const before = get('napa')
    st().setSomedayMonths('napa', [10, 9])
    expect(get('napa')).toBe(before)
  })

  it('ほかのリストへ移すと段と一緒に外れる（メニュー・ドラッグ・詳細のリスト）', () => {
    st().moveTaskToList('f1', 'shop')
    expect('somedayMonths' in get('f1')).toBe(false)
    expect('somedayTier' in get('f1')).toBe(false)
    st().moveTasksToList(['napa'], 'shop')
    expect('somedayMonths' in get('napa')).toBe(false)
  })

  it('詳細でリストを変えても外れる', () => {
    st().updateTask('napa', { listId: 'shop' })
    expect('somedayMonths' in get('napa')).toBe(false)
  })

  it('予定にして To-Do になると外れる', () => {
    st().promoteToPlanned('napa', '2026-10-10')
    expect(get('napa').scheduledDate).toBe('2026-10-10')
    expect('somedayMonths' in get('napa')).toBe(false)
  })

  it('前の版のデータは形だけそろえる（版 44）', () => {
    const out = migrateTaskState(
      {
        tasks: [row('a', { somedayMonths: [11, 11, 0] }), row('b', { somedayMonths: [] }), row('c')],
        lists: [],
      },
      43,
    ) as unknown as { tasks: Record<string, unknown>[] }
    expect(out.tasks[0]!.somedayMonths).toEqual([11])
    expect('somedayMonths' in out.tasks[1]!).toBe(false)
    expect('somedayMonths' in out.tasks[2]!).toBe(false)
  })
})
