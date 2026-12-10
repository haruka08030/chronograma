import { beforeEach, describe, expect, it, vi } from 'vitest'
import { newTodoRow, type TodoRow } from '../_shared/taskRow.ts'
import { handleAgent, type AgentEnv, type AgentStore, type LabelRow, type ListRow, type SectionRow, type TokenRow } from './handler.ts'
import { generateToken } from './tokens.ts'

const USER = 'user-a'
const OTHER = 'user-b'
const JWT = 'eyJhbGciOiJIUzI1NiJ9.login.sig'

/**
 * 手元の表で動く `AgentStore`。書き込みは `sync_write_guard`（`004` / `017`）と同じに振る舞う:
 * 新しい行は base_updated_at が -infinity のときだけ入り、変更は読んだ版（base_updated_at）がサーバーの行と同じときだけ通る。
 * どちらも updated_at をサーバーの時刻（`serverNow`）にする
 */
function fakeStore() {
  let tick = 0
  const serverNow = () => new Date(Date.UTC(2026, 10, 28, 3, 5, tick++)).toISOString()
  const db = {
    tokens: [] as TokenRow[],
    lists: [] as (ListRow & { user_id: string })[],
    sections: [] as (SectionRow & { user_id: string })[],
    labels: new Map<string, LabelRow[]>(),
    tasks: [] as TodoRow[],
    rateAllowed: true,
    /** ログインの JWT の持ち主が最後にログインした時刻（テストの JWT は amr を読めないので、これで決まる） */
    lastSignInAt: '2026-11-28T02:58:00.000Z' as string | null,
    rateCalls: [] as string[],
    timeZone: 'Asia/Tokyo' as string | null,
    /** 次の更新の前に、アプリがその行を変えたことにする */
    appEditsBeforeNextUpdate: false,
  }
  const store: AgentStore = {
    userFromJwt: async (jwt) => (jwt === JWT ? { id: USER, lastSignInAt: db.lastSignInAt } : null),
    tokensByPrefix: async (prefix) => db.tokens.filter((t) => t.prefix === prefix),
    touchToken: async (id, at) => {
      const t = db.tokens.find((x) => x.id === id)
      if (t) t.last_used_at = at
    },
    activeTokens: async (userId) => db.tokens.filter((t) => t.user_id === userId && !t.revoked_at),
    insertToken: async (row) => {
      if (db.tokens.filter((t) => t.user_id === row.user_id && !t.revoked_at).length >= 10) return 'limit'
      const full: TokenRow = { ...row, id: `tok-${db.tokens.length + 1}`, created_at: serverNow(), last_used_at: null, revoked_at: null }
      db.tokens.push(full)
      return full
    },
    revokeToken: async (userId, id, at) => {
      const t = db.tokens.find((x) => x.id === id && x.user_id === userId && !x.revoked_at)
      if (!t) return false
      t.revoked_at = at
      return true
    },
    rateLimit: async (_userId, rule) => {
      db.rateCalls.push(rule.bucket)
      return db.rateAllowed
    },
    lists: async (userId) => db.lists.filter((l) => l.user_id === userId),
    sections: async (userId) => db.sections.filter((s) => s.user_id === userId),
    labels: async (userId) => db.labels.get(userId) ?? [],
    tasks: async (userId, q) =>
      db.tasks.filter(
        (t) =>
          t.user_id === userId &&
          !t.is_time_log &&
          !t.is_sleep &&
          !t.is_event &&
          !t.deleted_at &&
          (!q.listIds || q.listIds.includes(t.list_id)) &&
          (!q.dreamLinked || t.dream_id !== null) &&
          (q.includeCompleted || !t.completed) &&
          (q.includeArchived || !t.archived_at),
      ),
    task: async (userId, id) => db.tasks.find((t) => t.user_id === userId && t.id === id) ?? null,
    firstSibling: async (userId, listId, parentId, sectionId) => {
      const sib = db.tasks
        .filter(
          (t) =>
            t.user_id === userId && t.list_id === listId && t.parent_id === parentId && (parentId !== null || t.section_id === sectionId),
        )
        .sort((a, b) => a.sort_order - b.sort_order)[0]
      return sib ? { sort_order: sib.sort_order } : null
    },
    insertTask: async (row) => {
      if (row.base_updated_at !== '-infinity') return { error: 'app_outdated' }
      if (db.tasks.some((t) => t.user_id === row.user_id && t.id === row.id)) return 'stale'
      const saved: TodoRow & { base_updated_at?: string } = { ...row, updated_at: serverNow() }
      delete saved.base_updated_at
      db.tasks.push(saved)
      return { updatedAt: saved.updated_at }
    },
    updateTask: async (userId, id, cols) => {
      const i = db.tasks.findIndex((t) => t.user_id === userId && t.id === id)
      if (i < 0) return 'stale'
      if (db.appEditsBeforeNextUpdate) {
        db.appEditsBeforeNextUpdate = false
        db.tasks[i] = { ...db.tasks[i]!, title: 'edited in the app', updated_at: serverNow() }
      }
      if (cols.base_updated_at !== db.tasks[i]!.updated_at) return 'stale'
      const rest: Partial<TodoRow> & { base_updated_at?: string } = { ...cols }
      delete rest.base_updated_at
      db.tasks[i] = { ...db.tasks[i]!, ...rest, updated_at: serverNow() }
      return { updatedAt: db.tasks[i]!.updated_at }
    },
    timeZone: async () => db.timeZone,
  }
  return { db, store }
}

const NOW = '2026-11-28T03:00:00.000Z' // 東京は 11/28 12:00

let ids = 0
function setup() {
  const { db, store } = fakeStore()
  const env: AgentEnv = { store, now: () => NOW, newId: () => `new-${++ids}` }
  db.lists.push(
    { user_id: USER, id: '__inbox__', name: '未分類', kind: 'tasks', color: '#039BE5', sort_order: 0 },
    { user_id: USER, id: 'someday', name: 'やりたいこと', kind: 'someday', color: '#8E24AA', sort_order: 1 },
    { user_id: USER, id: 'shop', name: '買い物', kind: 'checklist', color: '#0B8043', sort_order: 2 },
    { user_id: OTHER, id: 'b-list', name: 'B のリスト', kind: 'someday', color: '#000000', sort_order: 0 },
  )
  db.sections.push(
    { user_id: USER, id: 'sec-abroad', list_id: 'someday', name: '海外', sort_order: 0 },
    { user_id: USER, id: 'sec-study', list_id: 'someday', name: '勉強', sort_order: 1 },
  )
  db.labels.set(USER, [
    { id: '11111111-1111-4111-8111-111111111111', name: 'ゼミ', color: '#7986CB' },
    { id: '22222222-2222-4222-8222-222222222222', name: '就活', color: '#E67C73' },
  ])
  return { db, env }
}

const row = (fields: Partial<TodoRow> & { id: string; list_id: string }): TodoRow => ({
  ...newTodoRow({
    userId: USER,
    id: fields.id,
    title: fields.title ?? fields.id,
    listId: fields.list_id,
    sectionId: null,
    parentId: null,
    order: 0,
    description: '',
    dueDate: null,
    scheduledDate: null,
    somedayTier: null,
    now: '2026-11-01T00:00:00.000Z',
  }),
  ...fields,
})

async function withToken(env: AgentEnv, db: ReturnType<typeof fakeStore>['db'], userId = USER, scope: 'read' | 'write' = 'write') {
  const { token, prefix, hash } = await generateToken()
  db.tokens.push({
    id: `tok-${prefix}`,
    user_id: userId,
    name: 'Claude',
    token_hash: hash,
    prefix,
    created_at: '2026-11-01T00:00:00.000Z',
    last_used_at: null,
    revoked_at: null,
    scope,
  })
  return token
}

async function call(env: AgentEnv, auth: string | null, body: Record<string, unknown> | null) {
  const res = await handleAgent(env, auth, body)
  // 応答の形は action ごとに違うので、テストでは項目を直に読む
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return { status: res.status, body: (await res.json()) as Record<string, any> }
}

beforeEach(() => {
  ids = 0
})

describe('認証', () => {
  it('Authorization が無い・知らないトークン・壊れた形は 401', async () => {
    const { env, db } = setup()
    await withToken(env, db)
    expect(await call(env, null, { action: 'lists' })).toMatchObject({ status: 401, body: { ok: false, code: 'agent_unauthorized' } })
    const { token: unknown } = await generateToken()
    expect(await call(env, `Bearer ${unknown}`, { action: 'lists' })).toMatchObject({ status: 401, body: { code: 'agent_unauthorized' } })
    expect(await call(env, 'Bearer chg_nope', { action: 'lists' })).toMatchObject({ status: 401 })
  })

  it('同じ prefix でも秘密が違えば 401（ハッシュで比べる）', async () => {
    const { env, db } = setup()
    const token = await withToken(env, db)
    const forged = token.slice(0, -1) + (token.endsWith('A') ? 'B' : 'A')
    expect(await call(env, `Bearer ${forged}`, { action: 'lists' })).toMatchObject({ status: 401, body: { code: 'agent_unauthorized' } })
  })

  it('取り消したトークンは 401（知らないトークンと同じ応答）', async () => {
    const { env, db } = setup()
    const token = await withToken(env, db)
    db.tokens[0]!.revoked_at = '2026-11-20T00:00:00.000Z'
    expect(await call(env, `Bearer ${token}`, { action: 'lists' })).toMatchObject({ status: 401, body: { code: 'agent_unauthorized' } })
  })

  it('データの action はログインの JWT では使えない（API トークンだけ）', async () => {
    const { env } = setup()
    expect(await call(env, `Bearer ${JWT}`, { action: 'lists' })).toMatchObject({ status: 401, body: { code: 'agent_unauthorized' } })
  })

  it('使ったら最終使用の時刻を入れ、1 時間以内なら書き直さない', async () => {
    const { env, db } = setup()
    const token = await withToken(env, db)
    await call(env, `Bearer ${token}`, { action: 'lists' })
    expect(db.tokens[0]!.last_used_at).toBe(NOW)
    db.tokens[0]!.last_used_at = '2026-11-28T02:30:00.000Z'
    await call(env, `Bearer ${token}`, { action: 'lists' })
    expect(db.tokens[0]!.last_used_at).toBe('2026-11-28T02:30:00.000Z')
  })

  it('上限を超えたら 429、数えるのは agent の枠', async () => {
    const { env, db } = setup()
    const token = await withToken(env, db)
    db.rateAllowed = false
    expect(await call(env, `Bearer ${token}`, { action: 'lists' })).toMatchObject({ status: 429, body: { code: 'agent_rate_limited' } })
    expect(db.rateCalls).toEqual(['agent'])
  })

  it('知らない action・JSON でない本文は 400', async () => {
    const { env, db } = setup()
    const token = await withToken(env, db)
    expect(await call(env, `Bearer ${token}`, { action: 'delete' })).toMatchObject({ status: 400, body: { code: 'agent_unknown_action' } })
    expect(await call(env, `Bearer ${token}`, null)).toMatchObject({ status: 400, body: { code: 'agent_bad_input' } })
  })

  it('DB の失敗は中身を返さず 500、ログにトークンを出さない', async () => {
    const { env, db } = setup()
    const token = await withToken(env, db)
    env.store.lists = async () => {
      throw new Error('lists: connection refused')
    }
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const res = await call(env, `Bearer ${token}`, { action: 'lists' })
    expect(res).toMatchObject({ status: 500, body: { ok: false, code: 'agent_internal', error: 'Internal error' } })
    expect(JSON.stringify(spy.mock.calls)).not.toContain(token)
    spy.mockRestore()
  })
})

describe('トークンの action（ログインの JWT）', () => {
  it('発行すると平文を 1 回だけ返し、表にはハッシュと prefix だけ置く。一覧に平文・ハッシュは出ない', async () => {
    const { env, db } = setup()
    const created = await call(env, `Bearer ${JWT}`, { action: 'token.create', name: ' Claude ' })
    expect(created.status).toBe(200)
    const token = created.body.token as string
    expect(token).toMatch(/^chg_/)
    expect(created.body.info).toMatchObject({ name: 'Claude', prefix: token.slice(4, 12), lastUsedAt: null, scope: 'read' })
    expect(JSON.stringify(db.tokens)).not.toContain(token)
    const listed = await call(env, `Bearer ${JWT}`, { action: 'token.list' })
    expect(listed.body.tokens).toHaveLength(1)
    expect(JSON.stringify(listed.body)).not.toContain(token)
    expect(JSON.stringify(listed.body)).not.toContain(db.tokens[0]!.token_hash)
    // 発行したトークンでデータを読める（決めなければ読むだけ）
    expect((await call(env, `Bearer ${token}`, { action: 'lists' })).status).toBe(200)
    expect((await call(env, `Bearer ${token}`, { action: 'add', title: 'x' })).status).toBe(403)
    expect(db.rateCalls).toEqual(['agent-tokens', 'agent-tokens', 'agent'])
  })

  it('「書き込みも許可する」で発行したトークンは書ける。scope の誤りは 400', async () => {
    const { env, db } = setup()
    const created = await call(env, `Bearer ${JWT}`, { action: 'token.create', name: 'Claude', scope: 'write' })
    expect(created.body.info.scope).toBe('write')
    expect((await call(env, `Bearer ${created.body.token}`, { action: 'add', title: 'ES を出す' })).status).toBe(200)
    expect(db.tasks).toHaveLength(1)
    expect(await call(env, `Bearer ${JWT}`, { action: 'token.create', name: 'x', scope: 'admin' })).toMatchObject({ status: 400 })
  })

  it('10 分より前にログインしたセッションからは発行できない（一覧・取り消しはできる）', async () => {
    const { env, db } = setup()
    db.lastSignInAt = '2026-11-28T02:40:00.000Z'
    expect(await call(env, `Bearer ${JWT}`, { action: 'token.create', name: 'Claude' })).toMatchObject({
      status: 403,
      body: { code: 'agent_reauth_required' },
    })
    expect(db.tokens).toHaveLength(0)
    expect((await call(env, `Bearer ${JWT}`, { action: 'token.list' })).status).toBe(200)
    db.lastSignInAt = null
    expect((await call(env, `Bearer ${JWT}`, { action: 'token.create', name: 'Claude' })).status).toBe(403)
  })

  it('API トークンではトークンを作れない', async () => {
    const { env, db } = setup()
    const token = await withToken(env, db)
    expect(await call(env, `Bearer ${token}`, { action: 'token.create', name: 'x' })).toMatchObject({
      status: 403,
      body: { code: 'agent_login_required' },
    })
  })

  it('ログインしていなければ 401、名前が空なら 400', async () => {
    const { env } = setup()
    expect(await call(env, 'Bearer bad.jwt', { action: 'token.list' })).toMatchObject({ status: 401 })
    expect(await call(env, `Bearer ${JWT}`, { action: 'token.create', name: '  ' })).toMatchObject({
      status: 400,
      body: { code: 'agent_bad_input' },
    })
  })

  it('取り消していないものが 10 本あれば 11 本目は 409', async () => {
    const { env } = setup()
    for (let i = 0; i < 10; i++) expect((await call(env, `Bearer ${JWT}`, { action: 'token.create', name: `t${i}` })).status).toBe(200)
    expect(await call(env, `Bearer ${JWT}`, { action: 'token.create', name: 't10' })).toMatchObject({
      status: 409,
      body: { code: 'agent_token_limit' },
    })
  })

  it('取り消すと一覧から消え、そのトークンは使えない。ほかの人のトークンは取り消せない', async () => {
    const { env, db } = setup()
    const created = await call(env, `Bearer ${JWT}`, { action: 'token.create', name: 'Claude' })
    const otherToken = await withToken(env, db, OTHER)
    const otherId = db.tokens.find((t) => t.user_id === OTHER)!.id
    expect(await call(env, `Bearer ${JWT}`, { action: 'token.revoke', id: otherId })).toMatchObject({ status: 404 })
    expect((await call(env, `Bearer ${otherToken}`, { action: 'lists' })).status).toBe(200)
    expect((await call(env, `Bearer ${JWT}`, { action: 'token.revoke', id: created.body.info.id })).status).toBe(200)
    expect((await call(env, `Bearer ${JWT}`, { action: 'token.list' })).body.tokens).toEqual([])
    expect((await call(env, `Bearer ${created.body.token}`, { action: 'lists' })).status).toBe(401)
  })
})

describe('読むだけのトークン', () => {
  it('読む action は使え、add / update / complete は 403 で何も書かない', async () => {
    const { env, db } = setup()
    const token = await withToken(env, db, USER, 'read')
    db.tasks.push(row({ id: 't', list_id: '__inbox__' }))
    for (const action of ['lists', 'someday', 'tasks']) expect((await call(env, `Bearer ${token}`, { action })).status).toBe(200)
    for (const body of [
      { action: 'add', title: 'x' },
      { action: 'update', id: 't', title: 'x' },
      { action: 'complete', id: 't' },
    ]) {
      expect(await call(env, `Bearer ${token}`, body)).toMatchObject({ status: 403, body: { code: 'agent_read_only' } })
    }
    expect(db.tasks).toHaveLength(1)
    expect(db.tasks[0]).toMatchObject({ title: 't', completed: false })
  })

  it('外から取り込んだ行（Canvas・Notion）には出どころを付ける', async () => {
    const { env, db } = setup()
    const token = await withToken(env, db, USER, 'read')
    db.tasks.push(
      row({ id: 'canvas-school.instructure.com-assignment-1', list_id: '__inbox__' }),
      row({ id: 'notion-0123456789abcdef0123456789abcdef-QQ', list_id: '__inbox__' }),
      row({ id: 'mine', list_id: '__inbox__' }),
    )
    const res = await call(env, `Bearer ${token}`, { action: 'tasks' })
    expect(Object.fromEntries(res.body.tasks.map((t: { id: string; source: string | null }) => [t.id.split('-')[0], t.source]))).toEqual({
      canvas: 'canvas',
      notion: 'notion',
      mine: null,
    })
  })
})

describe('lists', () => {
  it('自分のリストとセクションを並び順で。未分類は「To-Do」', async () => {
    const { env, db } = setup()
    const token = await withToken(env, db)
    const res = await call(env, `Bearer ${token}`, { action: 'lists' })
    expect(res.body.lists.map((l: { id: string }) => l.id)).toEqual(['__inbox__', 'someday', 'shop'])
    expect(res.body.lists[0]).toMatchObject({ name: 'To-Do', kind: 'tasks' })
    expect(res.body.lists[1].sections).toEqual([
      { id: 'sec-abroad', name: '海外' },
      { id: 'sec-study', name: '勉強' },
    ])
  })
})

describe('add', () => {
  it('リストを決めなければ To-Do（未分類）の先頭に、アプリと同じ形で入る', async () => {
    const { env, db } = setup()
    const token = await withToken(env, db)
    db.tasks.push(row({ id: 'old', list_id: '__inbox__', sort_order: 5 }))
    const res = await call(env, `Bearer ${token}`, { action: 'add', title: ' ES を出す ', dueDate: '2026-12-01' })
    expect(res.status).toBe(200)
    const saved = db.tasks.find((t) => t.id === res.body.task.id)!
    expect(saved).toMatchObject({ list_id: '__inbox__', title: 'ES を出す', sort_order: 4, due_date: '2026-12-01', someday_tier: null })
    // updated_at はサーバーの時刻（ほかの端末が差分で取る目印）
    expect(saved.updated_at).not.toBe(NOW)
    expect(res.body.task.updatedAt).toBe(saved.updated_at)
  })

  it('リストを名前で（大文字小文字・全角半角は同じ）。見つからなければ 404、2 つあれば候補つきで 409', async () => {
    const { env, db } = setup()
    const token = await withToken(env, db)
    const res = await call(env, `Bearer ${token}`, { action: 'add', title: 'オーロラを見る', list: 'やりたいこと', tier: 'dream' })
    expect(res.body.task).toMatchObject({ listId: 'someday', tier: 'dream' })
    expect(db.tasks.at(-1)!.someday_tier).toBe('dream')
    expect(await call(env, `Bearer ${token}`, { action: 'add', title: 'x', list: 'ないリスト' })).toMatchObject({
      status: 404,
      body: { code: 'agent_list_not_found' },
    })
    expect(await call(env, `Bearer ${token}`, { action: 'add', title: 'x', list: 'B のリスト' })).toMatchObject({ status: 404 })
    db.lists.push({ user_id: USER, id: 'someday-2', name: 'ヤリタイコト', kind: 'someday', color: '#000000', sort_order: 3 })
    db.lists.push({ user_id: USER, id: 'someday-3', name: 'ﾔﾘﾀｲｺﾄ', kind: 'someday', color: '#000000', sort_order: 4 })
    const amb = await call(env, `Bearer ${token}`, { action: 'add', title: 'x', list: 'ヤリタイコト' })
    expect(amb).toMatchObject({ status: 409, body: { code: 'agent_list_ambiguous' } })
    expect(amb.body.candidates.map((c: { id: string }) => c.id)).toEqual(['someday-2', 'someday-3'])
  })

  it('いつかにはやりたい（段なし）が既定。セクションに入れられ、ほかのリストのセクションは 404', async () => {
    const { env, db } = setup()
    const token = await withToken(env, db)
    const res = await call(env, `Bearer ${token}`, { action: 'add', title: '台湾に行く', listId: 'someday', sectionId: 'sec-abroad' })
    expect(res.body.task).toMatchObject({ tier: 'wish', sectionId: 'sec-abroad' })
    expect(db.tasks.at(-1)).toMatchObject({ someday_tier: null, section_id: 'sec-abroad' })
    expect(await call(env, `Bearer ${token}`, { action: 'add', title: 'x', listId: '__inbox__', sectionId: 'sec-abroad' })).toMatchObject({
      status: 404,
    })
  })

  it('夢の一歩（parentId）は夢と同じリストの子になり、段・セクションは持たない', async () => {
    const { env, db } = setup()
    const token = await withToken(env, db)
    db.tasks.push(row({ id: 'dream', list_id: 'someday', someday_tier: 'dream', section_id: 'sec-study' }))
    db.tasks.push(row({ id: 'step-1', list_id: 'someday', parent_id: 'dream', sort_order: 0 }))
    const res = await call(env, `Bearer ${token}`, { action: 'add', title: '単語帳を 1 冊', parentId: 'dream' })
    expect(db.tasks.at(-1)).toMatchObject({ list_id: 'someday', parent_id: 'dream', section_id: null, someday_tier: null, sort_order: -1 })
    expect(res.body.task).not.toHaveProperty('tier')
    expect(await call(env, `Bearer ${token}`, { action: 'add', title: 'x', parentId: 'step-1' })).toMatchObject({ status: 400 })
    expect(await call(env, `Bearer ${token}`, { action: 'add', title: 'x', parentId: 'dream', tier: 'dream' })).toMatchObject({
      status: 400,
    })
  })

  it('いつか・チェックリストに日付は付けられない。段はいつかだけ。題名・日付の誤りは 400', async () => {
    const { env, db } = setup()
    const token = await withToken(env, db)
    expect(await call(env, `Bearer ${token}`, { action: 'add', title: 'x', listId: 'someday', dueDate: '2026-12-01' })).toMatchObject({
      status: 400,
      body: { code: 'agent_dates_not_allowed' },
    })
    expect(await call(env, `Bearer ${token}`, { action: 'add', title: 'x', tier: 'dream' })).toMatchObject({ status: 400 })
    expect(await call(env, `Bearer ${token}`, { action: 'add', title: '  ' })).toMatchObject({ status: 400 })
    expect(await call(env, `Bearer ${token}`, { action: 'add', title: 'x', dueDate: '2026-02-30' })).toMatchObject({ status: 400 })
    expect(db.tasks).toHaveLength(0)
  })
})

describe('update', () => {
  it('段を移す・題名を変えると、読んだ版で書いて updated_at を進める', async () => {
    const { env, db } = setup()
    const token = await withToken(env, db)
    db.tasks.push(row({ id: 'w', list_id: 'someday', updated_at: '2026-11-01T00:00:00.000Z' }))
    const res = await call(env, `Bearer ${token}`, { action: 'update', id: 'w', tier: 'dream', title: '留学する' })
    expect(res.body).toMatchObject({ changed: true, task: { tier: 'dream', title: '留学する' } })
    expect(db.tasks[0]).toMatchObject({ someday_tier: 'dream', title: '留学する' })
    expect(db.tasks[0]!.updated_at > '2026-11-01T00:00:00.000Z').toBe(true)
    const back = await call(env, `Bearer ${token}`, { action: 'update', id: 'w', tier: 'wish' })
    expect(db.tasks[0]!.someday_tier).toBeNull()
    expect(back.body.task.tier).toBe('wish')
  })

  it('何も変わらなければ書かない', async () => {
    const { env, db } = setup()
    const token = await withToken(env, db)
    db.tasks.push(row({ id: 't', list_id: '__inbox__', title: '同じ' }))
    const before = db.tasks[0]!.updated_at
    expect((await call(env, `Bearer ${token}`, { action: 'update', id: 't', title: '同じ' })).body.changed).toBe(false)
    expect(db.tasks[0]!.updated_at).toBe(before)
  })

  it('締切を外すと締切の時刻も外し、実行日を明日へ回すと持ち越した日数を足す（アプリのタイムゾーンの今日で）', async () => {
    const { env, db } = setup()
    const token = await withToken(env, db)
    db.tasks.push(row({ id: 't', list_id: '__inbox__', due_date: '2026-11-30', due_time: '17:00', scheduled_date: '2026-11-28' }))
    await call(env, `Bearer ${token}`, { action: 'update', id: 't', dueDate: null, scheduledDate: '2026-11-29' })
    expect(db.tasks[0]).toMatchObject({ due_date: null, due_time: null, scheduled_date: '2026-11-29', carried_days: 1 })
    // その日が来てから回したので、元の日を控えに残す（ふりかえりの「計画どおり実行」の分母）
    expect(db.tasks[0]!.moved_plans).toEqual([{ date: '2026-11-28', startTime: null, endTime: null, to: '2026-11-29' }])
  })

  it('アプリが同時に変えた行は 409（上書きしない）', async () => {
    const { env, db } = setup()
    const token = await withToken(env, db)
    db.tasks.push(row({ id: 't', list_id: '__inbox__' }))
    db.appEditsBeforeNextUpdate = true
    expect(await call(env, `Bearer ${token}`, { action: 'update', id: 't', title: 'AI から' })).toMatchObject({
      status: 409,
      body: { code: 'agent_conflict' },
    })
    expect(db.tasks[0]!.title).toBe('edited in the app')
  })

  it('時間帯のある行の実行日・ほかのリストへの移動・予定・記録・ゴミ箱・ほかの人の行は変えない', async () => {
    const { env, db } = setup()
    const token = await withToken(env, db)
    db.tasks.push(row({ id: 'timed', list_id: '__inbox__', scheduled_date: '2026-11-28', start_time: '10:00', end_time: '11:00' }))
    db.tasks.push(row({ id: 'event', list_id: '__inbox__', is_event: true }))
    db.tasks.push(row({ id: 'log', list_id: '__inbox__', is_time_log: true }))
    db.tasks.push(row({ id: 'trash', list_id: '__inbox__', deleted_at: '2026-11-20T00:00:00.000Z' }))
    db.tasks.push({ ...row({ id: 'b-task', list_id: 'b-list' }), user_id: OTHER })
    expect(await call(env, `Bearer ${token}`, { action: 'update', id: 'timed', scheduledDate: '2026-11-29' })).toMatchObject({
      status: 409,
      body: { code: 'agent_timed_task' },
    })
    expect(await call(env, `Bearer ${token}`, { action: 'update', id: 'timed', listId: 'someday' })).toMatchObject({ status: 400 })
    expect(await call(env, `Bearer ${token}`, { action: 'update', id: 'event', title: 'x' })).toMatchObject({
      status: 409,
      body: { code: 'agent_not_todo' },
    })
    for (const id of ['log', 'trash', 'b-task', 'nope']) {
      expect(await call(env, `Bearer ${token}`, { action: 'update', id, title: 'x' })).toMatchObject({
        status: 404,
        body: { code: 'agent_not_found' },
      })
    }
  })
})

describe('complete', () => {
  it('いつかの行を完了にすると「かなえた」に入る。2 回目は何も変えない', async () => {
    const { env, db } = setup()
    const token = await withToken(env, db)
    db.tasks.push(row({ id: 'd', list_id: 'someday', someday_tier: 'dream' }))
    expect((await call(env, `Bearer ${token}`, { action: 'complete', id: 'd' })).body.changed).toBe(true)
    expect(db.tasks[0]).toMatchObject({ completed: true, completed_at: NOW })
    const someday = await call(env, `Bearer ${token}`, { action: 'someday' })
    expect(someday.body.lists[0].achieved.map((x: { id: string }) => x.id)).toEqual(['d'])
    expect((await call(env, `Bearer ${token}`, { action: 'complete', id: 'd' })).body.changed).toBe(false)
  })

  it('持ち越した日数は 0 に', async () => {
    const { env, db } = setup()
    const token = await withToken(env, db)
    db.tasks.push(row({ id: 't', list_id: '__inbox__', scheduled_date: '2026-11-25', carried_days: 3 }))
    await call(env, `Bearer ${token}`, { action: 'complete', id: 't' })
    expect(db.tasks[0]).toMatchObject({ completed: true, carried_days: 0 })
  })

  it('繰り返しの To-Do・チェックリストは断る', async () => {
    const { env, db } = setup()
    const token = await withToken(env, db)
    db.tasks.push(row({ id: 'rep', list_id: '__inbox__', due_date: '2026-11-28', recurrence: { type: 'weekly', interval: 1 } }))
    db.tasks.push(row({ id: 'milk', list_id: 'shop' }))
    expect(await call(env, `Bearer ${token}`, { action: 'complete', id: 'rep' })).toMatchObject({
      status: 409,
      body: { code: 'agent_recurring_unsupported' },
    })
    expect(await call(env, `Bearer ${token}`, { action: 'complete', id: 'milk' })).toMatchObject({
      status: 409,
      body: { code: 'agent_checklist_unsupported' },
    })
    expect(db.tasks.every((t) => !t.completed)).toBe(true)
  })
})

describe('someday', () => {
  it('夢とやりたいに分け、夢には次の一歩・進み具合・一歩、セクション名を付ける', async () => {
    const { env, db } = setup()
    const token = await withToken(env, db)
    db.tasks.push(
      row({ id: 'dream', list_id: 'someday', title: 'TOEIC 900', someday_tier: 'dream', section_id: 'sec-study', sort_order: 0 }),
      row({ id: 's1', list_id: 'someday', parent_id: 'dream', title: '単語帳', sort_order: 0, completed: true }),
      row({ id: 's2', list_id: 'someday', parent_id: 'dream', title: '模試', sort_order: 1 }),
      // 予定にして To-Do になった一歩（dreamId）。日付があるので先に数える
      row({ id: 'linked', list_id: '__inbox__', title: '公式問題集', dream_id: 'dream', scheduled_date: '2026-12-05' }),
      row({ id: 'wish', list_id: 'someday', title: '台湾に行く', section_id: 'sec-abroad', sort_order: 1 }),
      row({ id: 'archived', list_id: 'someday', archived_at: '2026-11-01T00:00:00.000Z' }),
    )
    const res = await call(env, `Bearer ${token}`, { action: 'someday' })
    const list = res.body.lists[0]
    expect(list.dreams).toHaveLength(1)
    expect(list.dreams[0]).toMatchObject({
      id: 'dream',
      tier: 'dream',
      sectionName: '勉強',
      nextStep: { id: 'linked', title: '公式問題集', date: '2026-12-05' },
      progress: { done: 1, total: 3 },
    })
    expect(list.dreams[0].steps.map((s: { id: string }) => s.id)).toEqual(['s1', 's2', 'linked'])
    expect(list.wishes.map((w: { id: string }) => w.id)).toEqual(['wish'])
    expect(list.wishes[0]).toMatchObject({ tier: 'wish', sectionName: '海外', progress: null })
  })
})

describe('tasks', () => {
  it('既定は To-Do の済んでいない行。ラベル（名前・色）と日付の範囲で絞り、日付の順', async () => {
    const { env, db } = setup()
    const token = await withToken(env, db)
    db.tasks.push(
      row({
        id: 'seminar',
        list_id: '__inbox__',
        label_id: '11111111-1111-4111-8111-111111111111',
        color: '#7986CB',
        due_date: '2026-12-03',
      }),
      // label_id の無い行（前の版のアプリ）は色で読む
      row({ id: 'seminar-old', list_id: '__inbox__', color: '#7986cb', scheduled_date: '2026-12-01' }),
      row({ id: 'job', list_id: '__inbox__', label_id: '22222222-2222-4222-8222-222222222222', due_date: '2026-12-02' }),
      row({ id: 'done', list_id: '__inbox__', completed: true, due_date: '2026-12-02' }),
      row({ id: 'later', list_id: '__inbox__', label_id: '11111111-1111-4111-8111-111111111111', due_date: '2027-01-10' }),
      row({ id: 'dream', list_id: 'someday', someday_tier: 'dream' }),
    )
    const all = await call(env, `Bearer ${token}`, { action: 'tasks' })
    expect(all.body.tasks.map((t: { id: string }) => t.id)).toEqual(['seminar-old', 'job', 'seminar', 'later'])
    const seminar = await call(env, `Bearer ${token}`, { action: 'tasks', label: 'ゼミ', from: '2026-12-01', to: '2026-12-31' })
    expect(seminar.body.tasks.map((t: { id: string }) => t.id)).toEqual(['seminar-old', 'seminar'])
    expect(seminar.body.tasks[0].label).toEqual({ id: '11111111-1111-4111-8111-111111111111', name: 'ゼミ', color: '#7986CB' })
    const withDone = await call(env, `Bearer ${token}`, { action: 'tasks', includeCompleted: true, limit: 2 })
    expect(withDone.body).toMatchObject({ truncated: true })
    expect(withDone.body.tasks).toHaveLength(2)
    expect(await call(env, `Bearer ${token}`, { action: 'tasks', label: 'ないラベル' })).toMatchObject({ status: 404 })
    expect(await call(env, `Bearer ${token}`, { action: 'tasks', from: '2026-12-31', to: '2026-12-01' })).toMatchObject({ status: 400 })
  })
})
