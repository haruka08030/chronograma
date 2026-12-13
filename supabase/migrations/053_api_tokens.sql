-- 個人用アクセストークン（#732）。Edge Function `agent` を AI などの外のプログラムから呼ぶための鍵で、ブラウザのログイン（JWT）とは別。
-- - 平文は保存しない。発行の応答で 1 回だけ返し、表には SHA-256 のハッシュ（16 進 64 文字）と、画面で見分ける先頭 8 文字（prefix）だけを置く
--   トークンの形は `chg_<prefix 8 文字>_<秘密>`（秘密は 32 バイトの乱数）。prefix で引いてハッシュを定数時間で比べる（`agent/tokens.ts`）
-- - サーバー専用（google_oauth と同じ）。RLS を有効にしてポリシーを作らない。発行・一覧・取り消しは `agent` がログインの JWT を確かめて
--   service_role で行う（ハッシュの列を誰にも読ませない・書かせない。乱数とハッシュはサーバーで作る）
-- - 取り消しは revoked_at を入れる（行は残し、一覧に「取り消し済み」は出さない）。アカウントの削除で消える（on delete cascade）
-- - 1 人が同時に使えるのは 10 本まで（取り消したものは数えない、トリガー `enforce_api_token_limit`。超えたら 'api_token_limit_exceeded'）。
--   取り消した行も含めた行数は 006 の `enforce_row_limit` で 100 行まで
-- 何度流しても同じ形になる。

create table if not exists public.api_tokens (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null references auth.users (id) on delete cascade,
  name         text not null,
  token_hash   text not null,
  prefix       text not null,
  created_at   timestamptz not null default now(),
  last_used_at timestamptz,
  revoked_at   timestamptz,
  constraint api_tokens_size_check check (
    length(name) between 1 and 100
    and token_hash ~ '^[0-9a-f]{64}$'
    and prefix ~ '^[A-Za-z0-9]{8}$'
  )
);

create unique index if not exists api_tokens_token_hash_key on public.api_tokens (token_hash);
create index if not exists api_tokens_prefix_idx on public.api_tokens (prefix);
create index if not exists api_tokens_user_idx on public.api_tokens (user_id, created_at);

alter table public.api_tokens enable row level security;  -- ポリシーなし（サーバー専用）
revoke all on public.api_tokens from anon, authenticated;

-- 同時に使えるトークンの数。足す行ごとに、その人の取り消していない行を数える
create or replace function public.enforce_api_token_limit()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  n bigint;
begin
  select count(*) into n from (
    select 1 from public.api_tokens where user_id = new.user_id and revoked_at is null limit 11
  ) s;
  if n >= 10 then
    raise exception 'api_token_limit_exceeded'
      using errcode = 'P0001',
            detail = 'api_tokens: at most 10 active tokens per user',
            hint = 'Revoke a token you no longer use.';
  end if;
  return new;
end;
$$;

revoke all on function public.enforce_api_token_limit() from public, anon, authenticated;

drop trigger if exists enforce_api_token_limit on public.api_tokens;
create trigger enforce_api_token_limit before insert on public.api_tokens
  for each row execute function public.enforce_api_token_limit();

drop trigger if exists enforce_row_limit on public.api_tokens;
create trigger enforce_row_limit after insert on public.api_tokens
  referencing new table as new_rows for each statement execute function public.enforce_row_limit('100');
