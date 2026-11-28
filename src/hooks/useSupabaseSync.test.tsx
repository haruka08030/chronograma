import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useTaskStore } from '../store/taskStore'
import { PERSIST_STORAGE_KEY } from '../store/storeConstants'
import { blockPersisting, unblockPersistingForTests } from '../lib/persistStorage'
import { loadBaseline, saveBaseline } from '../lib/syncMerge'
import { fakeDb, inboxRow, taskRow } from '../test/fakeSupabaseDb'
import { clearLocalAccountState, isAccountGone } from '../lib/accountBoundary'
import { backupNow } from './useAutoBackup'
import i18n from '../i18n/config'
import { flushPendingSync, useSupabaseSync } from './useSupabaseSync'
import { reportSyncError } from '../lib/errorReport'
import { loadSettingSyncedAt } from '../lib/settingSync'
import { SYNC_PROTOCOL_VERSION } from '../lib/syncVersion'
import { resetVersionSeenForTests } from '../lib/versionSeen'
import { MERGE_CONFLICTS_KEY, resetMergeConflictReportForTests } from '../lib/mergeConflictReport'

/**
 * 同期のフックを、本物のストアと PostgREST・DB の偽物（`fakeSupabaseDb`、サーバーのトリガーと印を真似る）で回す。
 * ログインしている人と Supabase の接続だけ差し替える
 */
const env = vi.hoisted(() => ({
  client: null as unknown,
  user: null as { id: string } | null,
}))

vi.mock('../lib/supabase', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/supabase')>()),
  getSupabase: () => env.client,
}))
vi.mock('../contexts/AuthContext', () => ({
  useAuth: () => ({ user: env.user, loading: false }),
}))
// エラーの送信と自動バックアップ（IndexedDB）はここでは見ない
vi.mock('../lib/errorReport', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/errorReport')>()),
  reportSyncError: vi.fn(),
}))
vi.mock('./useAutoBackup', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./useAutoBackup')>()),
  backupNow: vi.fn(async () => true),
}))

// 通知の購読（Service Worker）は jsdom に無いので、外したか・購読し直したかだけ見る
const push = vi.hoisted(() => ({ detach: vi.fn(async () => {}), resync: vi.fn(async () => {}) }))
vi.mock('../lib/webPush', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/webPush')>()),
  detachWebPush: push.detach,
  resyncWebPush: push.resync,
}))

// ログインする前のデータをアカウントに入れるかの確認（既定は「入れる」）
const confirm = vi.hoisted(() => ({ ask: vi.fn<(o: { message: string; confirmLabel?: string }) => Promise<boolean>>(async () => true) }))
vi.mock('../lib/confirmDialog', () => ({ askConfirm: confirm.ask }))

let db: ReturnType<typeof fakeDb>

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-10-03T09:00:00.000Z'))
  db = fakeDb()
  env.client = db.client
  env.user = null
  push.detach.mockClear()
  push.resync.mockClear()
  confirm.ask.mockReset()
  confirm.ask.mockResolvedValue(true)
  vi.mocked(backupNow).mockClear()
})

afterEach(() => {
  vi.useRealTimers()
})

/** 同期が 1 回終わるまで（最後に同期した時刻が変わるまで）進める。待ち時間の予約（1.8 秒・60 秒）には届かない */
async function untilSynced(before = useTaskStore.getState().lastSyncedAt) {
  for (let i = 0; i < 200; i++) {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1)
    })
    const s = useTaskStore.getState()
    if (s.lastSyncedAt !== before && s.syncState === 'idle') return
  }
  throw new Error(`sync did not finish (state: ${useTaskStore.getState().syncState})`)
}

const storeTitles = () =>
  useTaskStore
    .getState()
    .tasks.map((t) => t.title)
    .sort()
const serverTitles = (userId: string) =>
  db.tables
    .tasks!.filter((r) => r.user_id === userId)
    .map((r) => String(r.title))
    .sort()

function signIn(userId: string) {
  env.user = { id: userId }
  db.auth.user = userId
  return renderHook(() => useSupabaseSync())
}

describe('useSupabaseSync', () => {
  it('この端末で初めての同期: 手元のタスクとアカウントのタスクを両方残し、手元の分を送る', async () => {
    db.tables.lists!.push({ ...inboxRow })
    db.tables.tasks!.push(taskRow('r1', { title: 'from account' }))
    // ログインする前にこの端末で作ったタスク（持ち主はまだいない）
    useTaskStore.getState().addTask('made offline')
    expect(useTaskStore.getState().dataOwner).toBeNull()

    signIn('u1')
    await untilSynced()

    // アカウントにもデータがあるので、送る前に確かめた
    expect(confirm.ask).toHaveBeenCalledTimes(1)
    expect(confirm.ask.mock.calls[0]![0].confirmLabel).toBe(i18n.t('sync.mergeLocalConfirm', { count: 1 }))
    expect(storeTitles()).toEqual(['from account', 'made offline'])
    expect(serverTitles('u1')).toEqual(['from account', 'made offline'])
    const s = useTaskStore.getState()
    expect(s.dataOwner).toBe('u1')
    // 前回同期の控えに両方が入る（次の同期で片方を「消された」と読まない）
    const baseline = loadBaseline('u1')!
    expect(Object.keys(baseline.tasks).sort()).toEqual(s.tasks.map((t) => t.id).sort())
    // 受信箱は重ねて作らない
    expect(s.lists.filter((l) => l.id === '__inbox__')).toHaveLength(1)
    expect(db.tables.lists!.filter((r) => r.user_id === 'u1' && r.id === '__inbox__')).toHaveLength(1)
  })

  describe('ログインする前のデータ（#341）', () => {
    it('入れないと答えたら、アカウントに送らず控えに残し、手元はアカウントの内容だけにする', async () => {
      db.tables.lists!.push({ ...inboxRow })
      db.tables.tasks!.push(taskRow('r1', { title: 'from account' }))
      useTaskStore.getState().addTask('someone else offline')
      useTaskStore.setState({ timeLogTagPresets: ['A社 面接'] })
      confirm.ask.mockResolvedValue(false)

      signIn('u1')
      await untilSynced()

      expect(confirm.ask).toHaveBeenCalledTimes(1)
      expect(storeTitles()).toEqual(['from account'])
      expect(serverTitles('u1')).toEqual(['from account'])
      // 持ち主のいない控え（ログアウトすると自動バックアップに出る）
      expect(backupNow).toHaveBeenCalledWith('beforeSignIn', null)
      expect(useTaskStore.getState().timeLogTagPresets).not.toContain('A社 面接')
      expect(useTaskStore.getState().dataOwner).toBe('u1')
      expect(Object.keys(loadBaseline('u1')!.tasks)).toEqual(['r1'])

      // 次の同期でも聞き直さず、送らない
      window.dispatchEvent(new Event('online'))
      await untilSynced()
      await act(async () => {
        await vi.advanceTimersByTimeAsync(5_000)
      })
      expect(confirm.ask).toHaveBeenCalledTimes(1)
      expect(serverTitles('u1')).toEqual(['from account'])
      expect((db.tables.user_settings ?? []).flatMap((r) => (r.log_labels as { name: string }[]).map((l) => l.name))).not.toContain(
        'A社 面接',
      )
    })

    it('入れないと答えても、控えを取れず取消を選んだら手元を消さず、アカウントにも送らない（#486）', async () => {
      db.tables.lists!.push({ ...inboxRow })
      db.tables.tasks!.push(taskRow('r1', { title: 'from account' }))
      useTaskStore.getState().addTask('someone else offline')
      vi.mocked(backupNow).mockResolvedValueOnce(false)
      // 入れるか → 入れない。控えを取れなかったので書き出して進むか → 取消
      confirm.ask.mockResolvedValue(false)

      signIn('u1')
      for (let i = 0; i < 50 && confirm.ask.mock.calls.length < 2; i++) {
        await act(async () => {
          await vi.advanceTimersByTimeAsync(10)
        })
      }

      expect(confirm.ask).toHaveBeenCalledTimes(2)
      expect(confirm.ask.mock.calls[1]![0].confirmLabel).toBe(i18n.t('accountBackup.exportAndContinue'))
      expect(storeTitles()).toEqual(['someone else offline'])
      expect(serverTitles('u1')).toEqual(['from account'])
      expect(useTaskStore.getState().dataOwner).toBeNull()
    })

    it('アカウントが空なら聞かずに送る', async () => {
      useTaskStore.getState().addTask('made offline')

      signIn('u1')
      await untilSynced()

      expect(confirm.ask).not.toHaveBeenCalled()
      expect(serverTitles('u1')).toEqual(['made offline'])
    })

    it('この人のデータ（前回同期の控えが無いだけ）なら聞かない', async () => {
      db.tables.lists!.push({ ...inboxRow })
      db.tables.tasks!.push(taskRow('r1', { title: 'from account' }))
      useTaskStore.getState().addTask('mine')
      useTaskStore.getState().setDataOwner('u1')

      signIn('u1')
      await untilSynced()

      expect(confirm.ask).not.toHaveBeenCalled()
      expect(serverTitles('u1')).toEqual(['from account', 'mine'])
    })
  })

  describe('別の端末でアカウントが消されたとき（#341）', () => {
    const beforeSignOutBackups = () => vi.mocked(backupNow).mock.calls.filter(([kind]) => kind !== 'daily')

    it('送った行が外部キーで断られたら、アカウントが無いと確かめて控えを取らずに消し、「送れません」を出さない', async () => {
      db.tables.lists!.push({ ...inboxRow })
      db.tables.tasks!.push(taskRow('a', { title: 'a' }))
      const hook = signIn('u1')
      await untilSynced()
      expect(storeTitles()).toEqual(['a'])

      db.deleteUser('u1')
      useTaskStore.getState().addTask('new here')
      for (let i = 0; i < 100 && db.auth.signOuts === 0; i++) {
        await act(async () => {
          await vi.advanceTimersByTimeAsync(100)
        })
      }

      expect(db.auth.signOuts).toBe(1)
      const s = useTaskStore.getState()
      expect(s.tasks).toEqual([])
      expect(s.syncRejected).toEqual([])
      expect(s.dataOwner).toBeNull()
      expect(loadBaseline('u1')).toBeNull()
      expect(beforeSignOutBackups()).toEqual([])

      // この後の SIGNED_OUT の片付けでも控えを取らない
      env.user = null
      hook.rerender()
      useTaskStore.getState().addTask('left over')
      await clearLocalAccountState('u1')
      expect(useTaskStore.getState().tasks).toEqual([])
      expect(beforeSignOutBackups()).toEqual([])
    })

    it('開き直したときにサーバーが空なら確かめ、アカウントが無ければ合わせずに消す（同期の直前の控えも取らない）', async () => {
      db.tables.lists!.push({ ...inboxRow })
      db.tables.tasks!.push(taskRow('a', { title: 'a' }))
      const first = signIn('u1')
      await untilSynced()
      first.unmount()

      db.deleteUser('u1')
      signIn('u1')
      for (let i = 0; i < 100 && db.auth.signOuts === 0; i++) {
        await act(async () => {
          await vi.advanceTimersByTimeAsync(10)
        })
      }

      expect(db.auth.signOuts).toBe(1)
      expect(useTaskStore.getState().tasks).toEqual([])
      expect(loadBaseline('u1')).toBeNull()
      expect(beforeSignOutBackups()).toEqual([])
    })

    it('アカウントがあれば、サーバーが空でも消さない', async () => {
      db.tables.lists!.push({ ...inboxRow })
      db.tables.tasks!.push(taskRow('a', { title: 'a' }))
      const first = signIn('u1')
      await untilSynced()
      first.unmount()

      // 他の端末が全部消した（アカウントは残っている）
      await db.client.from('tasks').delete().eq('user_id', 'u1').in('id', ['a'])
      await db.client.from('lists').delete().eq('user_id', 'u1').in('id', ['__inbox__'])
      signIn('u1')
      await untilSynced()

      expect(db.auth.signOuts).toBe(0)
      expect(useTaskStore.getState().dataOwner).toBe('u1')
    })

    it('isAccountGone は「ユーザーがいない」のときだけ true。答えが無ければ false', async () => {
      db.auth.user = 'u1'
      expect(await isAccountGone(db.client)).toBe(false)
      db.deleteUser('u1')
      expect(await isAccountGone(db.client)).toBe(true)
      const hanging = { auth: { getUser: () => new Promise(() => {}) } } as unknown as typeof db.client
      const answer = isAccountGone(hanging)
      await vi.advanceTimersByTimeAsync(3_000)
      expect(await answer).toBe(false)
    })
  })

  it('アカウントにデータがあれば、初めての同期ではじめの案内を終わらせる', async () => {
    db.tables.lists!.push({ ...inboxRow })
    db.tables.tasks!.push(taskRow('r1'))
    expect(useTaskStore.getState().onboardingDone).toBe(false)

    signIn('u1')
    await untilSynced()

    expect(useTaskStore.getState().onboardingDone).toBe(true)
  })

  it('アカウントが空なら、はじめの案内は出したまま', async () => {
    signIn('u1')
    await untilSynced()

    expect(useTaskStore.getState().dataOwner).toBe('u1')
    expect(useTaskStore.getState().onboardingDone).toBe(false)
  })

  it('前にこの端末で案内を終えていても、アカウントも手元も空なら初めての同期で案内を出し直す', async () => {
    useTaskStore.setState({ onboardingDone: true, onboardingCompleted: true, onboardingFinishedOn: '2026-01-01' })

    signIn('u1')
    await untilSynced()

    expect(useTaskStore.getState().onboardingDone).toBe(false)
    expect(useTaskStore.getState().onboardingFinishedOn).toBe(null)
  })

  it('手元にデータがあれば、アカウントが空でも案内は出し直さない', async () => {
    useTaskStore.setState({ onboardingDone: true })
    useTaskStore.getState().addTask('手元のタスク')

    signIn('u1')
    await untilSynced()

    expect(useTaskStore.getState().onboardingDone).toBe(true)
  })

  it('別の人に替わったら、前の人のデータを手元にも次の人のアカウントにも残さない', async () => {
    db.tables.lists!.push({ ...inboxRow }, { ...inboxRow, user_id: 'u2' })
    db.tables.tasks!.push(taskRow('a1', { title: 'u1 task' }), taskRow('b1', { user_id: 'u2', title: 'u2 task' }))

    env.user = { id: 'u1' }
    const hook = renderHook(() => useSupabaseSync())
    await untilSynced()
    useTaskStore.getState().addTask('u1 local')
    expect(storeTitles()).toEqual(['u1 local', 'u1 task'])

    // ログアウト（送る前に）→ 端末の後片付けを通らずに別の人でログイン
    env.user = null
    hook.rerender()
    expect(useTaskStore.getState().syncState).toBe('idle')
    env.user = { id: 'u2' }
    hook.rerender()
    await untilSynced()

    expect(storeTitles()).toEqual(['u2 task'])
    expect(useTaskStore.getState().dataOwner).toBe('u2')
    expect(serverTitles('u2')).toEqual(['u2 task'])
    // 前の人のアカウントもそのまま（ログアウトの後は送らない）
    expect(serverTitles('u1')).toEqual(['u1 task'])
    // 待ち時間が過ぎても、前の人のデータを送らない
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5_000)
    })
    expect(serverTitles('u2')).toEqual(['u2 task'])
    expect(serverTitles('u1')).toEqual(['u1 task'])
  })

  it('2 回目は差分だけを取り、他の端末で消された行を消えた印から外す', async () => {
    db.tables.lists!.push({ ...inboxRow })
    db.tables.tasks!.push(taskRow('a', { title: 'keep' }), taskRow('b', { title: 'gone elsewhere' }))
    signIn('u1')
    await untilSynced()
    expect(storeTitles()).toEqual(['gone elsewhere', 'keep'])
    expect(db.fullFetches()).toBe(1)

    // 他の端末が b を消す（サーバーに消えた印が残る）
    await db.client.from('tasks').delete().eq('user_id', 'u1').in('id', ['b'])
    expect(db.tables.sync_tombstones!.map((t) => t.row_id)).toEqual(['b'])

    // 回線が戻ったとき（ほかに見えている間の 60 秒ごと・画面に戻ったときも同じ同期）
    db.selects.length = 0
    window.dispatchEvent(new Event('online'))
    await untilSynced()

    expect(db.fullFetches()).toBe(0)
    expect(db.selects.some((x) => x.table === 'tasks' && x.since)).toBe(true)
    expect(storeTitles()).toEqual(['keep'])
    expect(Object.keys(loadBaseline('u1')!.tasks)).toEqual(['a'])
    // 消された行を送り直さない
    expect(serverTitles('u1')).toEqual(['keep'])
  })

  it('上限で消した印の表が読めなければ、差分のまま進めずに同期の失敗として出し、読めるようになったら消えた行を外す（#355）', async () => {
    db.tables.lists!.push({ ...inboxRow })
    db.tables.tasks!.push(taskRow('a', { title: 'keep' }), taskRow('b', { title: 'gone elsewhere' }))
    signIn('u1')
    await untilSynced()
    const { reportSyncError } = await import('../lib/errorReport')
    vi.mocked(reportSyncError).mockClear()

    await db.client.from('tasks').delete().eq('user_id', 'u1').in('id', ['b'])
    db.missing.add('sync_tombstone_purges')
    window.dispatchEvent(new Event('online'))
    for (let i = 0; i < 200 && useTaskStore.getState().syncState !== 'error'; i++) {
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1)
      })
    }

    expect(useTaskStore.getState().syncState).toBe('error')
    expect(reportSyncError).toHaveBeenCalledWith('pull', expect.stringContaining('sync_tombstone_purges'))
    expect(storeTitles()).toEqual(['gone elsewhere', 'keep'])

    db.missing.delete('sync_tombstone_purges')
    window.dispatchEvent(new Event('online'))
    await untilSynced()
    expect(storeTitles()).toEqual(['keep'])
  })

  it('編集は待ち時間の後に送る。取得の後に他の端末が変えて断られたら、次は全部を取り直して合わせる', async () => {
    db.tables.lists!.push({ ...inboxRow })
    db.tables.tasks!.push(taskRow('a', { title: 'a' }), taskRow('b', { title: 'b' }))
    signIn('u1')
    await untilSynced()

    useTaskStore.getState().updateTask('a', { title: 'a edited here' })
    // 待ち時間（1.8 秒）の前は送らない
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1_000)
    })
    expect(serverTitles('u1')).toEqual(['a', 'b'])

    // 取得した後・送る前に、他の端末が a を変える（この端末の送信は版が合わず断られる）
    let interfered = false
    db.hooks.beforeUpsert = (table) => {
      if (table !== 'tasks' || interfered) return
      interfered = true
      db.oldClientWrite('tasks', {
        ...db.tables.tasks!.find((r) => r.id === 'a')!,
        priority: 'high',
        updated_at: '2026-10-03T08:59:00.000000+00:00',
      })
    }
    db.selects.length = 0
    const before = useTaskStore.getState().lastSyncedAt
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1_000)
    })
    await untilSynced(before)

    expect(interfered).toBe(true)
    // 差分 → 断られた → 全部を取り直す
    const fetches = db.selects.filter((x) => x.table === 'lists').map((x) => (x.since ? 'delta' : 'full'))
    expect(fetches).toEqual(['delta', 'full'])
    // 両方の変更が残る（手元の題名・他の端末の優先度）
    const a = db.tables.tasks!.find((r) => r.id === 'a')!
    expect(a.title).toBe('a edited here')
    expect(a.priority).toBe('high')
    const s = useTaskStore.getState()
    expect(s.tasks.find((t) => t.id === 'a')).toMatchObject({ title: 'a edited here', priority: 'high' })
    expect(s.syncRejected).toEqual([])
  })

  it('2 台で同じ項目を変えて新しいほうに任せたら、表・項目の名前と回数だけを記録に送る（#357）', async () => {
    localStorage.removeItem(MERGE_CONFLICTS_KEY)
    resetMergeConflictReportForTests()
    db.tables.lists!.push({ ...inboxRow })
    db.tables.tasks!.push(taskRow('a', { title: 'a' }))
    signIn('u1')
    await untilSynced()
    vi.mocked(reportSyncError).mockClear()

    useTaskStore.getState().updateTask('a', { title: 'a edited here' })
    // 送る前に、もう一方の端末も同じタスクの題名を変える（サーバーの時計で後に書かれたあちらが新しいので、こちらの題名を捨てる）
    let interfered = false
    db.hooks.beforeUpsert = (table) => {
      if (table !== 'tasks' || interfered) return
      interfered = true
      db.oldClientWrite('tasks', {
        ...db.tables.tasks!.find((r) => r.id === 'a')!,
        title: 'a edited on phone',
        updated_at: '2026-10-03T08:59:00.000000+00:00',
      })
    }
    const before = useTaskStore.getState().lastSyncedAt
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2_000)
    })
    await untilSynced(before)

    expect(interfered).toBe(true)
    expect(useTaskStore.getState().tasks.find((t) => t.id === 'a')!.title).toBe('a edited on phone')
    const calls = vi.mocked(reportSyncError).mock.calls.filter((c) => c[0] === 'merge-conflicts')
    expect(calls).toHaveLength(1)
    expect(calls[0]![2]).toEqual({ conflicts: { 'tasks.title': 1 }, total: 1, since: expect.any(String) })
    // 題名などの中身は送らない
    expect(JSON.stringify(calls[0])).not.toMatch(/edited here|on phone/)
  })

  describe('アカウントの境目のラベル表と購読（#286）', () => {
    const serverLabels = (userId: string) =>
      (db.tables.user_settings ?? [])
        .filter((r) => r.user_id === userId)
        .flatMap((r) => (r.log_labels as { name: string }[]).map((l) => l.name))

    it('ログアウト → 別の人でログインしても、前の人のラベル表は手元に残らず次の人のアカウントにも送られない', async () => {
      db.tables.lists!.push({ ...inboxRow }, { ...inboxRow, user_id: 'u2' })
      const hook = signIn('u1')
      await untilSynced()
      useTaskStore.setState({ timeLogTagPresets: ['A社 面接'], logCategoryColors: { 'A社 面接': '#ef4444' } })
      await act(async () => {
        expect(await flushPendingSync()).toBe(true)
      })
      expect(serverLabels('u1')).toEqual(['A社 面接'])

      env.user = null
      hook.rerender()
      await clearLocalAccountState('u1')
      expect(useTaskStore.getState().timeLogTagPresets).not.toContain('A社 面接')
      expect(useTaskStore.getState().logLabelsUpdatedAt).toBeNull()
      expect(push.detach).toHaveBeenCalled()

      env.user = { id: 'u2' }
      hook.rerender()
      await untilSynced()
      await act(async () => {
        await vi.advanceTimersByTimeAsync(5_000)
      })
      expect(serverLabels('u2')).not.toContain('A社 面接')
      expect(useTaskStore.getState().timeLogTagPresets).not.toContain('A社 面接')
    })

    it('ログアウトせずにアカウントが替わったら、前の人のラベル表を空にし、購読を外して今の人で購読し直す', async () => {
      db.tables.lists!.push({ ...inboxRow }, { ...inboxRow, user_id: 'u2' })
      const hook = signIn('u1')
      await untilSynced()
      useTaskStore.setState({ timeLogTagPresets: ['A社 面接'], logCategoryColors: { 'A社 面接': '#ef4444' } })
      await act(async () => {
        await flushPendingSync()
        await vi.advanceTimersByTimeAsync(1_000)
      })
      const before = useTaskStore.getState().lastSyncedAt

      env.user = null
      hook.rerender()
      env.user = { id: 'u2' }
      hook.rerender()
      await untilSynced(before)
      await act(async () => {
        await vi.advanceTimersByTimeAsync(5_000)
      })

      expect(push.detach).toHaveBeenCalled()
      expect(push.resync).toHaveBeenCalled()
      expect(useTaskStore.getState().timeLogTagPresets).not.toContain('A社 面接')
      expect(serverLabels('u2')).not.toContain('A社 面接')
    })

    it('ラベル表を送れていなければ、ログアウトの前の「送れたか」は false', async () => {
      db.tables.lists!.push({ ...inboxRow })
      // ラベル表の行だけ取れない・送れない
      const failing: Record<string, unknown> = new Proxy(
        {},
        {
          get: (_t, key) =>
            key === 'then' ? (resolve: (v: unknown) => void) => resolve({ data: null, error: { message: 'boom' } }) : () => failing,
        },
      )
      const real = db.client as { from: (t: string) => unknown }
      env.client = { ...real, from: (t: string) => (t === 'user_settings' ? failing : real.from(t)) }
      signIn('u1')
      await untilSynced()
      useTaskStore.setState({ timeLogTagPresets: ['ゼミ'], logCategoryColors: { ゼミ: '#ef4444' } })
      let synced = true
      await act(async () => {
        synced = await flushPendingSync()
      })
      expect(synced).toBe(false)
    })
  })

  describe('前回同期の控えを保存できないとき（#255）', () => {
    it('保存に失敗したら前の控えを消す（古い控えのまま次の同期で合わせない）', () => {
      saveBaseline('u1', { lists: {}, tasks: {}, habits: {}, sections: {} } as never)
      expect(loadBaseline('u1')).not.toBeNull()
      const real = Storage.prototype.setItem
      Storage.prototype.setItem = function (key: string, value: string) {
        if (key.startsWith('chronograma-sync-baseline')) throw new DOMException('full', 'QuotaExceededError')
        return real.call(this, key, value)
      }
      try {
        expect(saveBaseline('u1', { lists: {}, tasks: {}, habits: {}, sections: {} } as never)).toBe(false)
      } finally {
        Storage.prototype.setItem = real
      }
      expect(loadBaseline('u1')).toBeNull()
    })

    it('本体を保存できていない間（容量不足）は、同期しても控えを書かずに消す', async () => {
      db.tables.lists!.push({ ...inboxRow })
      db.tables.tasks!.push(taskRow('r1', { title: 'from account' }))
      signIn('u1')
      await untilSynced()
      expect(loadBaseline('u1')).not.toBeNull()

      useTaskStore.setState({ storageFull: true })
      const before = useTaskStore.getState().lastSyncedAt
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1_000)
        await flushPendingSync()
      })
      expect(useTaskStore.getState().lastSyncedAt).not.toBe(before)
      expect(loadBaseline('u1')).toBeNull()
    })

    it('本体を保存できていない間（容量不足）は、設定も合わせない（設定の版だけ進めない）', async () => {
      db.tables.lists!.push({ ...inboxRow })
      signIn('u1')
      await untilSynced()

      useTaskStore.setState({ storageFull: true })
      const V2 = '2026-10-03T08:00:00.000000+00:00'
      db.tables.user_extra_time_zones = [{ user_id: 'u1', zones: [{ tz: 'Asia/Seoul', label: '' }], updated_at: V2 }]
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1_000)
        await flushPendingSync()
      })
      expect(useTaskStore.getState().extraTimeZones).toEqual([])
      expect(loadSettingSyncedAt('u1', 'zones')).not.toBe(V2)

      // また保存できるようになったら合わせる
      useTaskStore.setState({ storageFull: false })
      await act(async () => {
        await flushPendingSync()
      })
      expect(useTaskStore.getState().extraTimeZones.map((z) => z.tz)).toEqual(['Asia/Seoul'])
      expect(loadSettingSyncedAt('u1', 'zones')).toBe(V2)
    })
  })

  it('アプリの版が同期の下限より古ければ送らず、読み込み直しを促す状態にする（#259）', async () => {
    db.tables.lists!.push({ ...inboxRow })
    db.tables.app_config = [{ user_id: '', key: 'min_sync_version', value: 99 }]
    useTaskStore.getState().addTask('local only')
    signIn('u1')
    for (let i = 0; i < 50 && useTaskStore.getState().syncState !== 'outdated'; i++) {
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1)
      })
    }
    expect(useTaskStore.getState().syncState).toBe('outdated')
    expect(serverTitles('u1')).toEqual([])
  })

  describe('どの版が同期しているかの記録（#360）', () => {
    beforeEach(() => {
      resetVersionSeenForTests()
      vi.mocked(reportSyncError).mockClear()
    })
    const seen = () => db.tables.app_versions_seen ?? []

    it('同期の最初に 1 日 1 回だけ版を書く。同じ日の次の同期・開き直しでは書かず、次の日にまた書く', async () => {
      db.tables.lists!.push({ ...inboxRow })
      const view = signIn('u1')
      await untilSynced()
      expect(seen()).toHaveLength(1)
      expect(seen()[0]).toMatchObject({ user_id: 'u1', sync_protocol_version: SYNC_PROTOCOL_VERSION })
      expect(typeof seen()[0]!.app_version).toBe('string')
      const first = seen()[0]!.last_seen

      // 同じ日の次の同期（回線が戻ったとき）
      window.dispatchEvent(new Event('online'))
      await untilSynced()
      // 開き直し（このページの印は消えるが、端末に送れた日が残っている）
      view.unmount()
      resetVersionSeenForTests()
      const again = signIn('u1')
      await untilSynced()
      expect(seen()).toHaveLength(1)
      expect(seen()[0]!.last_seen).toBe(first)

      // 次の日
      vi.setSystemTime(new Date('2026-10-04T09:00:00.000Z'))
      window.dispatchEvent(new Event('online'))
      await untilSynced()
      expect(seen()).toHaveLength(1)
      expect(seen()[0]!.last_seen).not.toBe(first)
      again.unmount()
    })

    it('書けなくても（関数がまだ無い）同期は続け、同期の失敗として残す。同じ日には呼び直さない', async () => {
      db.tables.lists!.push({ ...inboxRow })
      db.missing.add('note_app_version')
      useTaskStore.getState().addTask('still sent')
      signIn('u1')
      await untilSynced()
      expect(useTaskStore.getState().syncState).toBe('idle')
      expect(serverTitles('u1')).toEqual(['still sent'])
      expect(seen()).toHaveLength(0)
      const calls = () => vi.mocked(reportSyncError).mock.calls.filter((c) => c[0] === 'version-seen')
      expect(calls()).toHaveLength(1)
      expect(String(calls()[0]![1])).toContain('note_app_version')

      window.dispatchEvent(new Event('online'))
      await untilSynced()
      expect(calls()).toHaveLength(1)
    })
  })

  describe('読めなかった行・大量の削除でクラウドの行を消さない（#484）', () => {
    const tenTasks = () => {
      db.tables.lists!.push({ ...inboxRow })
      for (let i = 0; i < 10; i++) db.tables.tasks!.push(taskRow(`t${i}`, { title: `task ${i}` }))
    }
    const all = Array.from({ length: 10 }, (_, i) => `task ${i}`).sort()

    it('保存データの行が読めなくても、次の同期でクラウドから消さず、この端末に戻す', async () => {
      tenTasks()
      signIn('u1')
      await untilSynced()
      expect(loadBaseline('u1')).not.toBeNull()

      // 保存データの 1 行が読めなくなった（題名が文字列でない）まま開き直した
      const saved = JSON.parse(localStorage.getItem(PERSIST_STORAGE_KEY)!) as { state: { tasks: { id: string; title: unknown }[] } }
      saved.state.tasks = saved.state.tasks.map((t) => (t.id === 't3' ? { ...t, title: 3 } : t))
      localStorage.setItem(PERSIST_STORAGE_KEY, JSON.stringify(saved))
      await act(async () => {
        await useTaskStore.persist.rehydrate()
      })
      expect(storeTitles()).not.toContain('task 3')

      window.dispatchEvent(new Event('online'))
      await untilSynced()

      expect(confirm.ask).not.toHaveBeenCalled()
      expect(serverTitles('u1')).toEqual(all)
      expect(storeTitles()).toEqual(all)
    })

    it('サーバーの行を大量に消す同期は、控えを取ってから確かめる。消さないと答えたら両方を残す', async () => {
      tenTasks()
      signIn('u1')
      await untilSynced()
      vi.mocked(backupNow).mockClear()

      confirm.ask.mockResolvedValue(false)
      const before = useTaskStore.getState().lastSyncedAt
      useTaskStore.setState({ tasks: useTaskStore.getState().tasks.filter((t) => Number(t.id.slice(1)) >= 7) })
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1_700)
      })
      await untilSynced(before)

      expect(confirm.ask).toHaveBeenCalledTimes(1)
      expect(confirm.ask.mock.calls[0]![0].confirmLabel).toBe(i18n.t('sync.massDeleteConfirm', { count: 7 }))
      // 控えには消える前のサーバーの行も入れる
      const backup = vi.mocked(backupNow).mock.calls.find(([kind]) => kind === 'beforeSync')
      expect(backup?.[2]?.tasks.map((t) => t.title).sort()).toEqual(all)
      expect(serverTitles('u1')).toEqual(all)
      expect(storeTitles()).toEqual(all)
    })

    it('消すと答えたらクラウドからも消す', async () => {
      tenTasks()
      signIn('u1')
      await untilSynced()

      const before = useTaskStore.getState().lastSyncedAt
      useTaskStore.setState({ tasks: useTaskStore.getState().tasks.filter((t) => Number(t.id.slice(1)) >= 7) })
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1_700)
      })
      await untilSynced(before)

      expect(confirm.ask).toHaveBeenCalledTimes(1)
      expect(serverTitles('u1')).toEqual(['task 7', 'task 8', 'task 9'])
    })

    it('少し消すだけなら聞かない', async () => {
      tenTasks()
      signIn('u1')
      await untilSynced()

      const before = useTaskStore.getState().lastSyncedAt
      useTaskStore.setState({ tasks: useTaskStore.getState().tasks.filter((t) => t.id !== 't0') })
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1_700)
      })
      await untilSynced(before)

      expect(confirm.ask).not.toHaveBeenCalled()
      expect(serverTitles('u1')).not.toContain('task 0')
    })
  })

  it('保存を止めている間（新しい版のデータ・読めなかったデータ、#485）は同期しない', async () => {
    db.tables.lists!.push({ ...inboxRow })
    db.tables.tasks!.push(taskRow('r1', { title: 'from account' }))
    blockPersisting('newer')
    try {
      signIn('u1')
      await act(async () => {
        await vi.advanceTimersByTimeAsync(3_000)
      })
      expect(db.selects).toHaveLength(0)
      expect(storeTitles()).toEqual([])
      expect(loadBaseline('u1')).toBeNull()
    } finally {
      unblockPersistingForTests()
    }
  })
})
