/**
 * Edge Function `agent` が書く行（`supabase/functions/_shared/taskRow.ts`）が、アプリが書いて同期した行と同じ形かを確かめる（#732）。
 * 新しい行はアプリの `makeTask` → `taskToRow`、変更はアプリの `applyTaskPatch` → `taskToRow` と比べる。
 * 違ってよいのは時刻（created_at / updated_at はサーバーが付ける）と、列を書いたタイムゾーン（サーバーは null。端末が読むときに付ける）だけ
 */
import { describe, expect, it } from 'vitest'
import { newTodoRow, todoPatchColumns, type NewTodoInput, type TodoPatch, type TodoRow } from '../../supabase/functions/_shared/taskRow.ts'
import { applyTaskPatch, makeTask } from '../store/taskHelpers'
import { rowToTask, taskToRow, type TaskRow } from './supabaseData'
import { withSomedayTier } from './somedayTier'
import { appTimeZone, instantFromWall } from './timeZone'

const USER = 'user-a'

/** アプリのタイムゾーンの壁時計（`yyyy-MM-ddTHH:mm`）を ISO に（test:tz で TZ・アプリのタイムゾーンを替えても同じ日・時刻になる） */
function toUtcIso(wall: string): string {
  const [date, time] = wall.split('T') as [string, string]
  return new Date(instantFromWall(date, time, appTimeZone())).toISOString()
}
const NOW = '2026-11-28T03:00:00.000Z'

/** 比べない列（時刻とタイムゾーンの印） */
function comparable(row: TaskRow | TodoRow): Record<string, unknown> {
  const rest: Record<string, unknown> = { ...row }
  for (const k of ['created_at', 'updated_at', 'time_zone_anchor']) delete rest[k]
  return rest
}

function appRow(input: NewTodoInput): TaskRow {
  const task = makeTask(
    { title: input.title, listId: input.listId, sectionId: input.sectionId, dueDate: input.dueDate, scheduledDate: input.scheduledDate },
    input.order,
    input.now,
  )
  const withParent = { ...task, id: input.id, description: input.description, parentId: input.parentId }
  return taskToRow(USER, withSomedayTier(withParent, input.somedayTier))
}

const base: NewTodoInput = {
  userId: USER,
  id: 'row-1',
  title: 'ES を出す',
  listId: '__inbox__',
  sectionId: null,
  parentId: null,
  order: -1,
  description: '',
  dueDate: '2026-12-01',
  scheduledDate: '2026-11-30',
  somedayTier: null,
  now: NOW,
}

describe('newTodoRow はアプリの makeTask → taskToRow と同じ行', () => {
  const cases: [string, NewTodoInput][] = [
    ['To-Do（締切・実行日）', base],
    [
      'いつかの夢（セクションつき）',
      { ...base, listId: 'someday', sectionId: 'sec', somedayTier: 'dream', dueDate: null, scheduledDate: null },
    ],
    ['いつかのやりたい', { ...base, listId: 'someday', dueDate: null, scheduledDate: null, description: 'メモ' }],
    ['夢の一歩（親つき）', { ...base, listId: 'someday', parentId: 'dream', dueDate: null, scheduledDate: null }],
  ]
  it.each(cases)('%s', (_name, input) => {
    expect(comparable(newTodoRow(input))).toEqual(comparable(appRow(input)))
  })

  it('アプリが読むと、段・セクション・親がそのまま見える', () => {
    const task = rowToTask(
      newTodoRow({ ...base, listId: 'someday', sectionId: 'sec', somedayTier: 'dream', dueDate: null, scheduledDate: null }),
    )
    expect(task).toMatchObject({ kind: 'todo', listId: 'someday', sectionId: 'sec', somedayTier: 'dream', parentId: null })
    expect('labelId' in task).toBe(false)
    expect('somedayTier' in rowToTask(newTodoRow({ ...base, listId: 'someday', dueDate: null, scheduledDate: null }))).toBe(false)
  })
})

describe('todoPatchColumns はアプリの applyTaskPatch と同じ列を変える', () => {
  const rowOf = (fields: Partial<TodoRow>): TodoRow => ({ ...newTodoRow(base), ...fields })
  // アプリのタイムゾーンの今日。アプリ側の時計（`now`）と同じ日のお昼をサーバー側にも渡す
  const TODAY = '2026-11-28'
  const cases: [string, Partial<TodoRow>, TodoPatch][] = [
    ['題名・メモ', {}, { title: '新しい題名', description: 'メモ' }],
    ['締切を外すと締切の時刻も外す', { due_time: '17:00' }, { dueDate: null }],
    ['実行日を外すと時間帯も外す', { start_time: '10:00', end_time: '11:00' }, { scheduledDate: null }],
    ['今日の行を明日へ回すと持ち越し +1', { scheduled_date: TODAY }, { scheduledDate: '2026-11-29' }],
    ['完了すると持ち越しは 0', { scheduled_date: '2026-11-25', carried_days: 2 }, { completed: true }],
    ['段を夢へ', { list_id: 'someday', due_date: null, scheduled_date: null }, { somedayTier: 'dream' }],
    ['段をやりたいへ', { list_id: 'someday', due_date: null, scheduled_date: null, someday_tier: 'dream' }, { somedayTier: null }],
    ['セクションを変える', { list_id: 'someday', due_date: null, scheduled_date: null }, { sectionId: 'sec-2' }],
  ]
  it.each(cases)('%s', (_name, fields, patch) => {
    const before = rowOf(fields)
    const now = toUtcIso(`${TODAY}T12:00`)
    const cols = todoPatchColumns(before, patch, now, `${TODAY} 12:00`)
    const server = { ...before, ...cols }
    const task = rowToTask(before)
    const appPatch = {
      ...(patch.title !== undefined ? { title: patch.title } : {}),
      ...(patch.description !== undefined ? { description: patch.description } : {}),
      ...(patch.sectionId !== undefined ? { sectionId: patch.sectionId } : {}),
      ...(patch.dueDate !== undefined ? { dueDate: patch.dueDate } : {}),
      ...(patch.scheduledDate !== undefined ? { scheduledDate: patch.scheduledDate } : {}),
      ...(patch.completed ? { completed: true } : {}),
    }
    let applied = applyTaskPatch(task, appPatch, now)
    if (patch.somedayTier !== undefined) applied = withSomedayTier(applied, patch.somedayTier)
    expect(comparable(server)).toEqual(comparable(taskToRow(USER, applied)))
  })
})
