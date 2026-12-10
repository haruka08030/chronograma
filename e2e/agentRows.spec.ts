import { expect, test } from './i18n'
import { savedState } from './savedData'

/**
 * Edge Function `agent`（#732）が書いた行が、アプリで正しく見えるか。
 * e2e は Supabase なしで動くので、サーバーと同じ関数（`supabase/functions/_shared/taskRow.ts` の `newTodoRow`）で行を作り、
 * 同期が取得した行を読むのと同じ関数（`src/lib/supabaseData.ts` の `rowToTask`）で端末に入れる。
 * 夢（段 dream・セクション）・夢の一歩（親）・やりたいが、それぞれ夢のボード・次の一歩・やりたいの棚に出ることを見る
 */
test('agent が書いた夢・一歩・やりたいが、いつかのリストに出る', async ({ page, t }) => {
  await page.goto('/')
  await expect(page.getByRole('navigation').first()).toBeVisible({ timeout: 30_000 })

  await page.evaluate(async () => {
    // dev サーバーの同じモジュール（アプリが使っているストアそのもの）を読む。型はここで要る分だけ
    type Row = Record<string, unknown> & { completed: boolean; completed_at: string | null }
    const load = (path: string) => import(/* @vite-ignore */ path)
    const { newTodoRow } = (await load('/supabase/functions/_shared/taskRow.ts')) as { newTodoRow: (input: object) => Row }
    const { rowToTask } = (await load('/src/lib/supabaseData.ts')) as { rowToTask: (row: Row) => unknown }
    const { useTaskStore } = (await load('/src/store/taskStore.ts')) as {
      useTaskStore: { setState: (fn: (s: { sections: unknown[]; tasks: unknown[] }) => object) => void }
    }
    const listId = 'default-someday'
    const now = new Date().toISOString()
    const base = { userId: 'u', listId, sectionId: null, description: '', dueDate: null, scheduledDate: null, now }
    const sectionId = 'agent-sec-study'
    const rows = [
      newTodoRow({ ...base, id: 'agent-dream', title: 'TOEIC 900', sectionId, parentId: null, order: -2, somedayTier: 'dream' }),
      newTodoRow({ ...base, id: 'agent-step-1', title: 'Vocabulary book', parentId: 'agent-dream', order: 0, somedayTier: null }),
      newTodoRow({ ...base, id: 'agent-step-2', title: 'Mock exam', parentId: 'agent-dream', order: 1, somedayTier: null }),
      newTodoRow({ ...base, id: 'agent-wish', title: 'Trip to Taipei', parentId: null, order: -1, somedayTier: null }),
    ]
    rows[1]!.completed = true
    rows[1]!.completed_at = now
    useTaskStore.setState((s) => ({
      sections: [...s.sections, { id: sectionId, listId, name: 'Study', order: 0 }],
      tasks: [...s.tasks, ...rows.map((r) => rowToTask(r))],
    }))
  })

  // 端末に保存し終えてから開き直す（同期で届いた行と同じく、保存した行から描く）
  await expect.poll(async () => ((await savedState(page))?.tasks ?? []).some((x) => x.id === 'agent-dream')).toBe(true)
  await page.goto('/?list=default-someday')
  // 夢が 1 件あるので切り替えが出て、開くと夢のボード（夢があれば夢）
  await expect(page.getByRole('button', { name: 'TOEIC 900' })).toBeVisible({ timeout: 30_000 })
  await expect(page.getByText(t('someday.nextStep', { title: 'Mock exam' }))).toBeVisible()
  await expect(page.getByRole('img', { name: t('someday.stepProgressAria', { progress: '1/2' }) })).toBeVisible()
  // 一歩は一覧の行に出さない
  await expect(page.getByRole('option', { name: 'Vocabulary book' })).toHaveCount(0)

  // 読み込み直しても残り、保存した行の形はアプリが作った行と同じ（段・親・セクション）
  const saved = ((await savedState(page))?.tasks ?? []) as Record<string, unknown>[]
  const dream = saved.find((x) => x.id === 'agent-dream')
  expect(dream).toMatchObject({ kind: 'todo', somedayTier: 'dream', sectionId: 'agent-sec-study', parentId: null })
  expect(saved.find((x) => x.id === 'agent-wish')).not.toHaveProperty('somedayTier')
  expect(saved.find((x) => x.id === 'agent-step-2')).toMatchObject({ parentId: 'agent-dream' })
})
