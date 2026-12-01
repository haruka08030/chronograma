# google-calendar Edge Function

Stores Google OAuth refresh tokens and fetches Calendar events server-side.

## Deploy

```bash
supabase login
supabase link --project-ref YOUR_PROJECT_REF
# google_oauth table: supabase/migrations/001_chronograma_schema.sql
supabase secrets set \
  GOOGLE_CLIENT_ID=your_web_oauth_client_id \
  GOOGLE_CLIENT_SECRET=your_web_oauth_client_secret
supabase functions deploy google-calendar
```

Use the **same** Google OAuth Client ID/Secret as Supabase Auth → Google provider.

## Actions (POST JSON + Authorization: Bearer &lt;user jwt&gt;)

| action | body |
|--------|------|
| `status` | `{}` → `{ "connected": true/false, "canWrite": true/false, "fullAccess": true/false }`（canWrite・fullAccess はつながっているときだけ。fullAccess は共有された・登録したカレンダーも読める許可か） |
| `calendars` | `{ "visibility"? }` → `{ calendars: [{ id, name, color, colorId, accessRole, primary, shown, googleShown, readable }], fullAccess }`。消した・一覧から外したカレンダーは返さない。primary の `id` は `primary`。`shown` はアプリで変えたチェック（`visibility`: カレンダー ID → 出すか）→ Google のチェック（primary はいつも出す） |
| `events` | `{ "timeMin": ISO, "timeMax": ISO, "visibility"? }` → `{ events, deletedPushed: [{ id, updated }], skipped: [{ …event, skippedAt }], calendars, failedCalendars, fullAccess, … }`。`visibility` を送ると出すカレンダー（読めるもの、最大 30）の予定を並べて読み、primary 以外の予定に `calendarId` を付ける（空き時間だけのカレンダーの予定は題名なしで `busy`）。読めなかったカレンダーは `failedCalendars`。送らない前の版のクライアントには primary だけ。以下は primary だけ: 消された予定も取り、アプリから作った予定（ID が `chronograma` で始まる）の分を `deletedPushed` で返す。ほかの予定で、開始を過ぎてから 7 日以内に消されたものを `skipped`（やらなかった予定）で返す。繰り返しの回は親を読んで題名・長さを補い、繰り返しをまるごと消したときは返さない |
| `disconnect` | `{}` |
| `create` | `{ "calendarId"?, "fields": { summary, description?, colorId?, start, end } }` |
| `update` | `{ "calendarId"?, "eventId", "fields" }`（変えるものだけ）。消されていた予定は `google_deleted` |
| `delete` | `{ "calendarId"?, "eventId" }`（消えている予定も成功） |
| `move` | `{ "calendarId"?, "eventId", "destination" }`。予定を別のカレンダーへ移す（`events.move`。ID はそのまま） |
| `upsert` | `{ "eventId", "fields", "revive"? }`。ID を決めて、あれば直し、無ければその ID で作る。アプリの予定を Google に送るのに使う。消された予定は `revive: true`（省略も同じ）のときだけ戻し、`revive: false` なら `google_deleted` |

`calendarId` は無ければ primary（`upsert` はいつも primary）。

失敗は `{ "ok": false, "error", "code" }`。`code`: `google_not_connected`（連携が無い）・`google_auth_expired`（取り消された・期限切れ）・`google_scope_missing`（許可が足りない）・`google_read_only`（その予定を変える権限が無い）・`google_deleted`（Google で消された予定）・`google_rate_limited`（送りすぎ）・`google_failed`（それ以外）。
