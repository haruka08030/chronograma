-- 個人用アクセストークンの権限（#736）。AI が読む To-Do には本人以外が書いた文（Canvas の課題の説明・共有の Notion の行）も入り、
-- そこに紛れた指示で AI が書き換えないよう、書き込みは発行のときに選んだトークンだけにする。
-- - scope: 'read'（読むだけ。lists / someday / tasks）か 'write'（追加・変更・完了も）。既定は 'read'
-- - 053 で作った行（scope の無かった行）は 'write' にする（発行したときは書き込みもできるトークンだった）
-- 何度流しても同じ形になる。

alter table public.api_tokens add column if not exists scope text;
update public.api_tokens set scope = 'write' where scope is null;
alter table public.api_tokens alter column scope set default 'read';
alter table public.api_tokens alter column scope set not null;
alter table public.api_tokens drop constraint if exists api_tokens_scope_check;
alter table public.api_tokens add constraint api_tokens_scope_check check (scope in ('read', 'write'));
