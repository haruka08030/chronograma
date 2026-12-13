-- 動いているタイマーの習慣（#747）。習慣の ▶ で始めた記録を、題名ではなく習慣の id で習慣と組にする。
-- - user_active_timer.habit_id: 習慣の ▶ で始めたときの習慣の id。null = 習慣からではない
-- - 列を知らない前の版のアプリは habit_id を送らない。前の版で別のタイマーを始めた・止めたときに前の習慣が
--   残らないよう、始めた時刻が変わって habit_id がそのまま（送られていない）なら、トリガーで null にする（028 の ends_at と同じ）
-- 既にある行の値は変えない。何度流しても同じ形になる。

alter table public.user_active_timer add column if not exists habit_id text;

create or replace function public.user_active_timer_clear_habit_id()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.started_at is null then
    new.habit_id := null;
  elsif tg_op = 'UPDATE' and new.started_at is distinct from old.started_at and new.habit_id is not distinct from old.habit_id then
    new.habit_id := null;
  end if;
  return new;
end;
$$;

drop trigger if exists user_active_timer_clear_habit_id on public.user_active_timer;
create trigger user_active_timer_clear_habit_id before insert or update on public.user_active_timer
  for each row execute function public.user_active_timer_clear_habit_id();
