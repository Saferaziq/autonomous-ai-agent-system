\set ON_ERROR_STOP on
create schema extensions;
create extension pgcrypto with schema extensions;
create table public.nxa_daily_marketing_config(singleton boolean,owner_id uuid,enabled boolean,secret_hash bytea);
create table public.ujang_settings(owner_id uuid,emergency_stopped boolean);
create table public.ujang_connector_runtime_controls(owner_id uuid,master_stop boolean);
create table public.nxa_daily_marketing_runs(owner_id uuid,run_day date,claim_id uuid,status text,started_at timestamptz);
create table public.ujang_secrets_vault(owner_id uuid,secret_key text,encrypted_value text,iv_hex text,auth_tag_hex text,unique(owner_id,secret_key));
insert into public.nxa_daily_marketing_config values (true,'00000000-0000-0000-0000-000000000001',true,extensions.digest(repeat('1',64),'sha256'));
insert into public.ujang_settings values ('00000000-0000-0000-0000-000000000001',false);
insert into public.ujang_connector_runtime_controls values ('00000000-0000-0000-0000-000000000001',false);
insert into public.nxa_daily_marketing_runs values
('00000000-0000-0000-0000-000000000001',(clock_timestamp() at time zone 'Asia/Jakarta')::date,'11111111-1111-1111-1111-111111111111','RUNNING',now()),
('00000000-0000-0000-0000-000000000002',(clock_timestamp() at time zone 'Asia/Jakarta')::date,'22222222-2222-2222-2222-222222222222','RUNNING',now()),
('00000000-0000-0000-0000-000000000001',(clock_timestamp() at time zone 'Asia/Jakarta')::date,'33333333-3333-3333-3333-333333333333','RUNNING',now()-interval '10 minutes'),
('00000000-0000-0000-0000-000000000001',(clock_timestamp() at time zone 'Asia/Jakarta')::date,'44444444-4444-4444-4444-444444444444','RESEARCHED',now());
insert into public.ujang_secrets_vault values
('00000000-0000-0000-0000-000000000001','NXA_SOCIAL_TIKTOK','fixture-owner-ciphertext','fixture-iv','fixture-tag'),
('00000000-0000-0000-0000-000000000001','NXA_SOCIAL_INSTAGRAM','fixture-unrelated-ciphertext','fixture-iv','fixture-tag'),
('00000000-0000-0000-0000-000000000002','NXA_SOCIAL_TIKTOK','fixture-other-owner-ciphertext','fixture-iv','fixture-tag');
\ir ../supabase/migrations/20261224073000_nxa_daily_marketing_analytics.sql
set role anon;
do $$
declare x jsonb;
begin
  if public.nxa_daily_marketing_tick(repeat('2',64),'analytics','11111111-1111-1111-1111-111111111111')->>'status'<>'UNAUTHORIZED' then raise exception 'wrong secret accepted'; end if;
  if public.nxa_daily_marketing_tick(repeat('1',64),'analytics',null)->>'status'<>'STALE_CLAIM' then raise exception 'missing claim accepted'; end if;
  if public.nxa_daily_marketing_tick(repeat('1',64),'analytics','22222222-2222-2222-2222-222222222222')->>'status'<>'STALE_CLAIM' then raise exception 'cross-owner claim accepted'; end if;
  if public.nxa_daily_marketing_tick(repeat('1',64),'analytics','33333333-3333-3333-3333-333333333333')->>'status'<>'STALE_CLAIM' then raise exception 'expired claim accepted'; end if;
  if public.nxa_daily_marketing_tick(repeat('1',64),'analytics','44444444-4444-4444-4444-444444444444')->>'status'<>'STALE_CLAIM' then raise exception 'completed claim accepted'; end if;
  x:=public.nxa_daily_marketing_tick(repeat('1',64),'analytics','11111111-1111-1111-1111-111111111111');
  if x is distinct from '{"status":"ANALYTICS_READY","tiktok":{"encrypted_value":"fixture-owner-ciphertext","iv_hex":"fixture-iv","auth_tag_hex":"fixture-tag"}}'::jsonb then raise exception 'wrong claim-scoped encrypted record'; end if;
  if has_table_privilege(current_user,'public.ujang_secrets_vault','select') then raise exception 'anonymous vault read granted'; end if;
end $$;
reset role;
update public.ujang_connector_runtime_controls set master_stop=true;
set role anon;
do $$ begin
  if public.nxa_daily_marketing_tick(repeat('1',64),'analytics','11111111-1111-1111-1111-111111111111')->>'status'<>'STOP_OR_UNKNOWN' then raise exception 'master stop ignored'; end if;
end $$;
reset role;
select 'daily analytics credential isolation verified' as result;
