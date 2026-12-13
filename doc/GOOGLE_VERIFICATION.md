# Google OAuth 審査: スコープと理由

要求するスコープは 2 つ（`src/lib/googleCalendar.ts` と `supabase/functions/google-calendar/index.ts` の `SCOPES`）。
呼ぶ API は、カレンダーの一覧（`/users/me/calendarList`）と、利用者が出すと選んだカレンダーの予定の取得・作成・更新・削除・カレンダーの間の移動（`/calendars/{calendarId}/events`）。
下の英文は OAuth 同意画面の「データアクセス」で各スコープの理由欄にそのまま貼る。

| スコープ | 呼ぶ API | 使う画面・操作 |
|----------|----------|----------------|
| `https://www.googleapis.com/auth/calendar.events` | `events.list` / `events.insert` / `events.patch` / `events.delete` / `events.move`（`calendars/{calendarId}`） | カレンダー・今日のタイムラインに予定を出す／空いた時間をクリックして Google のカレンダーを選んで予定を作る／予定の名前を変える・消す・コピーする／予定のカードでカレンダーを変える |
| `https://www.googleapis.com/auth/calendar.calendarlist.readonly` | `calendarList.list` / `calendarList.get` | 設定にカレンダーの一覧（マイカレンダー・他のカレンダー）を出し、出すかを選ぶ／色の指定が無い予定を、Google カレンダーと同じカレンダーの色で出す |

## calendar.events

**Why the app needs it**

Chronograma is a planner for students that puts the user's plans and what they actually did on one timeline. It shows the events of the calendars the user can see in Google Calendar — their own calendars and the calendars shared with them or that they subscribed to, such as a university timetable or a club calendar — on the Calendar and Today timelines next to their tasks and time records, so the user can compare what was planned with what happened. As in Google Calendar, the user chooses in Settings which calendars to show. The user can also create an event by clicking an empty time slot and choosing one of their calendars, rename, copy or delete an event, and move an event to another of their calendars. Each write changes only the event the user acted on, and only on a calendar where the user has permission to make changes.

**Where it is used**

Calendar view and Today view (showing events); the quick-create popover on an empty time slot (creating, with a calendar picker); the event popover and context menu (renaming, copying, deleting, changing the calendar).

**Why a narrower scope is not enough**

`calendar.events.owned` and `calendar.events.owned.readonly` only cover calendars the user owns, so the shared and subscribed calendars that students rely on (class timetables, club and lab calendars) could not be shown or edited. The read-only scopes (`calendar.events.readonly`, `calendar.readonly`) cannot create, change or delete events. `calendar.app.created` only covers secondary calendars made by the app, not the user's existing calendars. The app does not request `calendar` or `calendar.calendarlist`: it never creates, deletes or changes calendars themselves or their sharing settings.

## calendar.calendarlist.readonly

**Why the app needs it**

The app lists the user's calendars in Settings, grouped as in Google Calendar ("My calendars" and "Other calendars"), with each calendar's name and color, so the user can choose which calendars to show. It starts from the calendars the user has checked in Google Calendar. Events that have no color of their own are shown in the color of their calendar, so they look the same as in Google Calendar. The app does not change the calendar list.

**Where it is used**

Settings → Google Calendar (the list of calendars to show); Calendar view and Today view, when drawing Google Calendar events; the calendar picker when creating or moving an event.

**Why a narrower scope is not enough**

The list of calendars, their names, colors and whether they are checked in Google Calendar are stored only in the user's calendar list. The event scopes do not return them, and `calendarList.list` accepts no scope narrower than `calendar.calendarlist.readonly` (the others are `calendar.readonly`, `calendar.calendarlist`, `calendar` and `calendar.app.created`, which are broader or do not include the user's existing calendars).

## 前の版の接続

前の版は `calendar.readonly`・`calendar.events`、その後 `calendar.events.owned` を要求していた。保存したスコープに `calendar.events.owned`・`calendar.events`・`calendar` のどれかがあれば書き込める扱いのまま動く（`hasWriteScope`）。`calendar.events.owned` の接続は自分のカレンダーだけ読め、設定のカレンダーの一覧で共有された・登録したカレンダーは押せず「もう一度接続する」を出す（`hasFullAccess`）。つなぎ直すと上の 2 つのスコープになる。
