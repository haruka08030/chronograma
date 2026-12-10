-- 054: いつかの行きやすい月 tasks.someday_months
begin;
create extension if not exists pgtap with schema extensions;
select plan(8);

select has_column('public', 'tasks', 'someday_months', 'tasks に someday_months がある');

insert into auth.users (id, email) values ('00000000-0000-4000-8000-00000000003b', 'months-a@example.test');
insert into public.lists (user_id, id, name, updated_at)
values ('00000000-0000-4000-8000-00000000003b', '__inbox__', '未分類', '2020-01-01T00:00:00Z');

select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-00000000003b","role":"authenticated"}', true);
set local role authenticated;

insert into public.lists (user_id, id, name, kind, base_updated_at)
values ('00000000-0000-4000-8000-00000000003b', 'wish', 'やりたいこと', 'someday', '-infinity');
insert into public.tasks (user_id, id, list_id, title, someday_months, base_updated_at)
values ('00000000-0000-4000-8000-00000000003b', 'w1', 'wish', 'Las Vegas F1 を見に行く', '{11}', '-infinity');
select is((select someday_months from public.tasks where id = 'w1'), '{11}'::smallint[], '月を書ける');

-- 列を含まない書き込み（前の版のアプリ）は月に触れない
select set_config('test.v1', (select updated_at::text from public.tasks where id = 'w1'), true);
insert into public.tasks (user_id, id, list_id, title, base_updated_at)
values ('00000000-0000-4000-8000-00000000003b', 'w1', 'wish', 'Las Vegas F1', current_setting('test.v1')::timestamptz)
on conflict (user_id, id) do update set title = excluded.title, base_updated_at = excluded.base_updated_at;
select is((select someday_months from public.tasks where id = 'w1'), '{11}'::smallint[], '前の版の書き込みでも月は残る');

select throws_ok(
  $$update public.tasks set someday_months = '{0}', base_updated_at = updated_at where id = 'w1'$$,
  '23514', null, '0 月は入れられない');
select throws_ok(
  $$update public.tasks set someday_months = '{11,11}', base_updated_at = updated_at where id = 'w1'$$,
  '23514', null, '同じ月を 2 回は入れられない');
select throws_ok(
  $$update public.tasks set someday_months = '{}', base_updated_at = updated_at where id = 'w1'$$,
  '23514', null, '空の並びは入れられない（いつでもは null）');

update public.tasks set someday_months = '{12,1,2}', base_updated_at = updated_at where id = 'w1';
select is((select someday_months from public.tasks where id = 'w1'), '{12,1,2}'::smallint[], '年をまたぐ月も書ける');
update public.tasks set someday_months = null, base_updated_at = updated_at where id = 'w1';
select is((select someday_months from public.tasks where id = 'w1'), null, 'いつでもに戻せる');
reset role;

select * from finish();
rollback;
