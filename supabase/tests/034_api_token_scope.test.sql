-- 055 の api_tokens.scope: 'read' か 'write'、既定は 'read'
begin;
create extension if not exists pgtap with schema extensions;
select plan(4);

select col_not_null('public', 'api_tokens', 'scope', 'scope は空にできない');
select col_default_is('public', 'api_tokens', 'scope', 'read', '既定は読むだけ');

insert into auth.users (id, email) values ('00000000-0000-4000-8000-00000000736a', 'scope-a@example.test');
insert into public.api_tokens (user_id, name, token_hash, prefix)
values ('00000000-0000-4000-8000-00000000736a', 'read', md5('a') || md5('b'), 'abcd0001');
select is((select scope from public.api_tokens where name = 'read'), 'read', '決めずに入れたら読むだけ');
select throws_ok(
  $$insert into public.api_tokens (user_id, name, token_hash, prefix, scope)
    values ('00000000-0000-4000-8000-00000000736a', 'x', md5('c') || md5('d'), 'abcd0002', 'admin')$$,
  '23514', null, 'read / write のほかは入らない');

select * from finish();
rollback;
