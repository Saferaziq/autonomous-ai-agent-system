\set ON_ERROR_STOP on
do $$ begin
  if not exists(select 1 from pg_roles where rolname='anon') then create role anon nologin; end if;
  if not exists(select 1 from pg_roles where rolname='authenticated') then create role authenticated nologin; end if;
  if not exists(select 1 from pg_roles where rolname='service_role') then create role service_role nologin bypassrls; end if;
end $$;
create schema auth;
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
grant usage on schema auth to authenticated;
grant execute on function auth.uid() to authenticated;
create table public.ujang_owner_identity(id uuid primary key,owner_id uuid not null,key_fingerprint text);
alter table public.ujang_owner_identity enable row level security;
create policy owner_access on public.ujang_owner_identity for all to authenticated using(owner_id=auth.uid()) with check(owner_id=auth.uid());
grant select,insert,update,delete,truncate on public.ujang_owner_identity to authenticated,service_role;
create table public.nxa_dev_goals(id int primary key);
create table public.nxa_test_notifications(id int);
create function public.trg_nxa_auto_chat_dev_goals_fn() returns trigger language plpgsql security definer set search_path=public,pg_catalog as $$begin insert into public.nxa_test_notifications values(new.id);return new;end$$;
create trigger goal_notify after insert on public.nxa_dev_goals for each row execute function public.trg_nxa_auto_chat_dev_goals_fn();
grant insert on public.nxa_dev_goals to authenticated;
insert into public.ujang_owner_identity values('00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000001','fixture');
\ir ../supabase/migrations/20261227114000_nxa_owner_identity_boundary.sql
set role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000001',false);
do $$begin
 if (select count(*) from public.ujang_owner_identity)<>1 then raise exception 'owner read lost'; end if;
 begin update public.ujang_owner_identity set key_fingerprint='changed'; raise exception 'write accepted'; exception when insufficient_privilege then null; end;
 begin delete from public.ujang_owner_identity; raise exception 'delete accepted'; exception when insufficient_privilege then null; end;
 begin insert into public.ujang_owner_identity values('00000000-0000-0000-0000-000000000002','00000000-0000-0000-0000-000000000001','fixture'); raise exception 'insert accepted'; exception when insufficient_privilege then null; end;
end$$;
insert into public.nxa_dev_goals values(1);
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000002',false);
do $$begin if exists(select 1 from public.ujang_owner_identity) then raise exception 'cross owner read accepted';end if;end$$;
reset role;
set role service_role;
do $$begin
 begin update public.ujang_owner_identity set key_fingerprint='changed';raise exception 'worker write accepted';exception when insufficient_privilege then null;end;
end$$;
reset role;
do $$begin if (select count(*) from public.nxa_test_notifications)<>1 then raise exception 'trigger stopped';end if;end$$;
select 'Owner identity boundary verified' as result;
