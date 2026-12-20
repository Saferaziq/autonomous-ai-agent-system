\set ON_ERROR_STOP on
create schema auth;
create schema extensions;
create extension pgcrypto with schema extensions;
create table auth.users (id uuid primary key);
create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
grant usage on schema auth to authenticated;
grant execute on function auth.uid() to authenticated;
create table public.nxa_daily_marketing_config (singleton boolean, owner_id uuid, enabled boolean, secret_hash bytea);
create table public.ujang_projects (id uuid, owner_id uuid, status text, is_product_offer boolean);
create table public.ujang_marketing_profiles (owner_id uuid, product_id uuid, enabled boolean, public_name text);
create table public.ujang_settings (owner_id uuid, emergency_stopped boolean);
create table public.ujang_connector_runtime_controls (owner_id uuid, master_stop boolean);
create table public.test_auto_chat (owner_id uuid, key text, content text);
create function public.nxa_emit_auto_chat(uuid,text,text,text) returns void language sql as
  $$insert into public.test_auto_chat values($1,$2,$4)$$;

insert into auth.users values ('00000000-0000-0000-0000-000000000001'),('00000000-0000-0000-0000-000000000002');
insert into public.nxa_daily_marketing_config values (true,'00000000-0000-0000-0000-000000000001',true,extensions.digest(repeat('1',64),'sha256'));
insert into public.ujang_projects values ('00000000-0000-0000-0000-000000000003','00000000-0000-0000-0000-000000000001','ACTIVE',true);
insert into public.ujang_marketing_profiles values ('00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000003',true,'NexaFlow Kasir');
insert into public.ujang_settings values ('00000000-0000-0000-0000-000000000001',false);
insert into public.ujang_connector_runtime_controls values ('00000000-0000-0000-0000-000000000001',false);

\ir ../supabase/migrations/20261221090000_nxa_kasir_demo_pilot.sql
set role anon;
do $$
begin
  if public.nxa_kasir_demo_capture(repeat('2',64),'11111111-1111-4111-8111-111111111111','instagram',repeat('a',64),null,null)<>'UNAUTHORIZED'
    then raise exception 'invalid secret accepted'; end if;
  if public.nxa_kasir_demo_capture(repeat('1',64),'11111111-1111-4111-8111-111111111111','instagram',repeat('a',64),null,null)<>'ACCEPTED'
    then raise exception 'click not accepted'; end if;
  if public.nxa_kasir_demo_capture(repeat('1',64),'11111111-1111-4111-8111-111111111111','website',repeat('a',64),'demo@example.invalid','Fixture')<>'ACCEPTED'
    then raise exception 'lead not accepted'; end if;
  if public.nxa_kasir_demo_capture(repeat('1',64),'22222222-2222-4222-8222-222222222222','website',repeat('a',64),'demo@example.invalid','Duplicate')<>'ACCEPTED'
    then raise exception 'duplicate leaked'; end if;
  if has_table_privilege(current_user,'public.ujang_kasir_demo_metrics','select')
    or has_column_privilege(current_user,'public.ujang_kasir_demo_pilot','contact_email','select')
    then raise exception 'anonymous can read pilot data'; end if;
end $$;
reset role;
do $$
begin
  if (select count(*) from public.test_auto_chat)<>1
    or exists(select 1 from public.test_auto_chat where content like '%demo@example.invalid%')
    then raise exception 'notification not idempotent or exposed email'; end if;
end $$;
set role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000002',false);
do $$ begin
  if exists(select owner_id from public.ujang_kasir_demo_metrics) then raise exception 'cross-owner metrics access'; end if;
  if exists(select contact_email from public.ujang_kasir_demo_pilot) then raise exception 'cross-owner leads access'; end if;
end $$;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000001',false);
update public.ujang_kasir_demo_pilot set stage='QUALIFIED' where stage='REQUESTED';
update public.ujang_kasir_demo_pilot set stage='DEMO' where stage='QUALIFIED';
do $$ begin
  if not exists(select 1 from public.ujang_kasir_demo_metrics where channel='instagram' and clicks=1 and requests=1 and qualified=1 and demos=1 and sales=0)
    or not exists(select 1 from public.ujang_kasir_demo_metrics where channel='website' and clicks=1 and requests=0)
    then raise exception 'incorrect attribution or funnel counts'; end if;
end $$;
reset role;
update public.ujang_connector_runtime_controls set master_stop=true;
set role anon;
do $$ begin
  if public.nxa_kasir_demo_capture(repeat('1',64),'33333333-3333-4333-8333-333333333333','direct',repeat('a',64),null,null)<>'PAUSED'
    then raise exception 'STOP ignored'; end if;
end $$;
