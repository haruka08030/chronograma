-- 053 の api_tokens: サーバー専用（ブラウザからは読めず書けない）、同時に使えるのは 1 人 10 本（取り消したものは数えない）、
-- 行は 100 行まで、形の制約、アカウントの削除で消える
begin;
create extension if not exists pgtap with schema extensions;
select plan(17);

select has_table('public', 'api_tokens', 'api_tokens がある');
select ok((select relrowsecurity from pg_class where oid = 'public.api_tokens'::regclass), 'api_tokens は RLS が有効');
select policies_are('public', 'api_tokens', array[]::name[], 'api_tokens にポリシーは無い（サーバー専用）');
select has_trigger('public', 'api_tokens', 'enforce_api_token_limit', 'api_tokens に同時の本数の上限');
select has_trigger('public', 'api_tokens', 'enforce_row_limit', 'api_tokens に行数の上限');

insert into auth.users (id, email) values
  ('00000000-0000-4000-8000-00000000732a', 'tokens-a@example.test'),
  ('00000000-0000-4000-8000-00000000732b', 'tokens-b@example.test');

-- サーバー（テストの持ち主 = service_role と同じく RLS を通らない）で 10 本入れる
insert into public.api_tokens (user_id, name, token_hash, prefix)
select '00000000-0000-4000-8000-00000000732a', 'Claude ' || g, md5('a' || g) || md5('b' || g), 'abcd' || lpad(g::text, 4, '0')
from generate_series(1, 10) g;

select throws_ok(
  $$insert into public.api_tokens (user_id, name, token_hash, prefix)
    values ('00000000-0000-4000-8000-00000000732a', '11 本目', md5('x') || md5('y'), 'abcd0011')$$,
  'P0001', 'api_token_limit_exceeded', '取り消していないトークンが 10 本あれば 11 本目は入らない');

update public.api_tokens set revoked_at = now() where name = 'Claude 1';
select lives_ok(
  $$insert into public.api_tokens (user_id, name, token_hash, prefix)
    values ('00000000-0000-4000-8000-00000000732a', '取り消した分', md5('x') || md5('y'), 'abcd0011')$$,
  '1 本取り消せば、もう 1 本入る');
select lives_ok(
  $$insert into public.api_tokens (user_id, name, token_hash, prefix)
    values ('00000000-0000-4000-8000-00000000732b', 'B の 1 本目', md5('p') || md5('q'), 'bbbb0001')$$,
  'ほかの人の本数は数えない');

select throws_ok(
  $$insert into public.api_tokens (user_id, name, token_hash, prefix)
    values ('00000000-0000-4000-8000-00000000732b', 'dup', md5('p') || md5('q'), 'bbbb0002')$$,
  '23505', null, '同じハッシュは 2 つ入らない');
select throws_ok(
  $$insert into public.api_tokens (user_id, name, token_hash, prefix)
    values ('00000000-0000-4000-8000-00000000732b', 'plain', 'chg_plain_token', 'bbbb0003')$$,
  '23514', null, 'ハッシュでない値（平文）は入らない');
select throws_ok(
  $$insert into public.api_tokens (user_id, name, token_hash, prefix)
    values ('00000000-0000-4000-8000-00000000732b', '', md5('r') || md5('s'), 'bbbb0004')$$,
  '23514', null, '名前は空にできない');

-- ブラウザ（A としてログイン）: 自分の行も読めず、書けない
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-00000000732a","role":"authenticated"}', true);
set local role authenticated;
select throws_ok($$select * from public.api_tokens$$, '42501', null, 'A は api_tokens を読めない');
select throws_ok(
  $$insert into public.api_tokens (user_id, name, token_hash, prefix)
    values ('00000000-0000-4000-8000-00000000732a', 'by A', md5('m') || md5('n'), 'aaaa0001')$$,
  '42501', null, 'A は api_tokens に入れられない');
select throws_ok($$update public.api_tokens set revoked_at = null$$, '42501', null, 'A は api_tokens を変えられない');
reset role;

select is(
  (select count(*) from public.api_tokens where user_id = '00000000-0000-4000-8000-00000000732a' and revoked_at is null),
  10::bigint, 'A の取り消していないトークンは 10 本のまま');

-- 行は取り消したものも含めて 100 行まで
update public.api_tokens set revoked_at = now() where user_id = '00000000-0000-4000-8000-00000000732b';
select throws_ok(
  $$insert into public.api_tokens (user_id, name, token_hash, prefix, revoked_at)
    select '00000000-0000-4000-8000-00000000732b', 'old ' || g, md5('o' || g) || md5('z' || g), 'cccc' || lpad(g::text, 4, '0'), now()
    from generate_series(1, 100) g$$,
  'P0001', 'row_limit_exceeded', '取り消したものも含めて 100 行を超えると入らない');

delete from auth.users where id = '00000000-0000-4000-8000-00000000732a';
select is(
  (select count(*) from public.api_tokens where user_id = '00000000-0000-4000-8000-00000000732a'),
  0::bigint, 'アカウントを消すとトークンも消える');

select * from finish();
rollback;
