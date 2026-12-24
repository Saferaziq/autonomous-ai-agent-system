\set ON_ERROR_STOP on
create schema auth;
create table auth.users(id uuid primary key);
create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
grant usage on schema auth to authenticated;
grant execute on function auth.uid() to authenticated;
create table public.ujang_clients(id uuid primary key default gen_random_uuid(),owner_id uuid not null,name text not null,company_name text,stage text,created_at timestamptz default now(),unique(id,owner_id));
create table public.ujang_projects(id uuid primary key,owner_id uuid,status text,is_product_offer boolean);
create table public.ujang_marketing_profiles(owner_id uuid,product_id uuid,enabled boolean,public_name text,region text);
create table public.ujang_settings(owner_id uuid,emergency_stopped boolean);
create table public.ujang_connector_runtime_controls(owner_id uuid,master_stop boolean);
alter table public.ujang_clients enable row level security;
create policy fixture_owner on public.ujang_clients for all to authenticated using(owner_id=auth.uid()) with check(owner_id=auth.uid());
grant select,insert on public.ujang_clients to authenticated;
grant select on public.ujang_marketing_profiles,public.ujang_projects,public.ujang_settings,public.ujang_connector_runtime_controls to authenticated;
insert into auth.users values('00000000-0000-0000-0000-000000000001'),('00000000-0000-0000-0000-000000000002');
insert into public.ujang_projects values
('00000000-0000-0000-0000-000000000011','00000000-0000-0000-0000-000000000001','ACTIVE',true),
('00000000-0000-0000-0000-000000000012','00000000-0000-0000-0000-000000000001','ACTIVE',true),
('00000000-0000-0000-0000-000000000013','00000000-0000-0000-0000-000000000002','ACTIVE',true);
insert into public.ujang_marketing_profiles values
('00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000011',true,'NexaFlow Kasir','Indonesia'),
('00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000012',true,'NexaFlow Karyawan & HRD','Indonesia'),
('00000000-0000-0000-0000-000000000002','00000000-0000-0000-0000-000000000013',true,'NexaFlow Kasir','Indonesia');
insert into public.ujang_settings values('00000000-0000-0000-0000-000000000001',false),('00000000-0000-0000-0000-000000000002',false);
insert into public.ujang_connector_runtime_controls values('00000000-0000-0000-0000-000000000001',false),('00000000-0000-0000-0000-000000000002',false);
\ir ../supabase/migrations/20261224080000_nxa_crm_candidate_evidence.sql
set role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000001',false);
do $$
declare a jsonb; b jsonb; r jsonb;
begin
 a:=jsonb_build_object('product_id','00000000-0000-0000-0000-000000000011','name','Fixture Cafe','locality','Bogor','segment','Kedai kopi dan kafe','source_url','https://fixture.example.org/','source_kind','BUSINESS_SITE','score',65,'checked_at',now());
 b:=a||jsonb_build_object('product_id','00000000-0000-0000-0000-000000000012');
 r:=public.nxa_save_crm_candidates(jsonb_build_array(a,b));if r is distinct from '{"status":"SAVED","saved":2,"existing":0}'::jsonb then raise exception 'write failed %',r;end if;
 r:=public.nxa_save_crm_candidates(jsonb_build_array(a,b));if r is distinct from '{"status":"SAVED","saved":0,"existing":2}'::jsonb then raise exception 'duplicate failed %',r;end if;
 if (select count(*) from public.ujang_clients where stage='PROSPECT')<>1 or (select count(*) from public.ujang_crm_prospect_evidence)<>2 then raise exception 'duplicate client or evidence'; end if;
 begin
   perform public.nxa_save_crm_candidates(jsonb_build_array(a||jsonb_build_object('product_id','00000000-0000-0000-0000-000000000013')));
   raise exception 'cross-owner accepted';
 exception when others then if sqlerrm='cross-owner accepted' then raise;end if;end;
end $$;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000002',false);
do $$ begin if exists(select 1 from public.ujang_crm_prospect_evidence) then raise exception 'cross-owner data exposed'; end if; end $$;
reset role;
update public.ujang_connector_runtime_controls set master_stop=true where owner_id='00000000-0000-0000-0000-000000000001';
set role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000001',false);
do $$ begin if public.nxa_save_crm_candidates('[]'::jsonb)->>'status'<>'STOP_OR_UNKNOWN' then raise exception 'STOP ignored'; end if; end $$;
reset role;
do $$ begin if has_function_privilege('anon','public.nxa_save_crm_candidates(jsonb)','execute') or has_table_privilege('anon','public.ujang_crm_prospect_evidence','select') then raise exception 'anonymous access'; end if;end $$;
select 'CRM prospect isolation and dedup verified' as result;
