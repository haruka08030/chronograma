-- いつかの「行きやすい月」tasks.someday_months（#733）。
--
-- - 1〜12 の月の並び（重複なし・空にしない）。null は「いつでも」（12 か月ぜんぶもアプリが null にして送る）
-- - いつかのリスト（lists.kind = 'someday'）のルートの行だけ。ほかのリストへ移す・予定にして To-Do にするとアプリが外す
-- - 列を含まない古いアプリの upsert は列に触れないので、月は消えない
--
-- 何度流しても同じ形になる。

alter table public.tasks add column if not exists someday_months smallint[];

-- 重複なしの判定は関数にして check から呼ぶ（check にサブクエリは書けない）
create or replace function public.someday_months_valid(m smallint[])
returns boolean
language sql
immutable
set search_path = ''
as $$
  select m is null or (
    cardinality(m) between 1 and 12
    and array_position(m, null) is null
    and 1 <= all (m) and 12 >= all (m)
    and cardinality(m) = (select count(distinct v) from unnest(m) as v)
  )
$$;

alter table public.tasks drop constraint if exists tasks_someday_months_check;
alter table public.tasks add constraint tasks_someday_months_check
  check (public.someday_months_valid(someday_months));
