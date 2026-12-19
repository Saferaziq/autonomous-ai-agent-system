do $$
begin
  if not exists (select 1 from pg_roles where rolname='anon') then create role anon; end if;
  if not exists (select 1 from pg_roles where rolname='authenticated') then create role authenticated; end if;
  if not exists (select 1 from pg_roles where rolname='service_role') then create role service_role bypassrls; end if;
end $$;
create schema auth;
create table auth.users(id uuid primary key);
create function auth.uid() returns uuid language sql stable as $$
  select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
$$;
grant usage on schema auth to authenticated;

insert into auth.users values
  ('fa2c2a90-46b7-4633-bd89-6571aa6f9e37'),
  ('11111111-1111-4111-8111-111111111111');

create table public.ujang_skills (
  id uuid primary key default gen_random_uuid(), owner_id uuid not null references auth.users(id),
  skill_code text, name text, category text, version text, status text, risk_level text,
  quality_score numeric, description text, product_context jsonb, created_at timestamptz default now(),
  provenance text, dependencies jsonb, permission_scope text, agent_mapping jsonb, test_cases jsonb
);
alter table public.ujang_skills enable row level security;
grant select, insert, update on public.ujang_skills to authenticated;
create policy fixture_skills_owner on public.ujang_skills for all to authenticated
  using (owner_id = auth.uid()) with check (owner_id = auth.uid());

create table public.nxa_backend_health_runs (
  owner_id uuid not null, execution_id uuid not null, created_at timestamptz default now(), result jsonb
);
insert into public.ujang_skills(id, owner_id, skill_code, name, version, status, agent_mapping, test_cases) values
  ('00000000-0000-4000-8000-000000000001','fa2c2a90-46b7-4633-bd89-6571aa6f9e37','backend_health_check','Health','1.0.0','ACTIVE','["AG-NXA_AUTOFIX_AGENT_SLPV"]','["health"]'),
  ('00000000-0000-4000-8000-000000000002','fa2c2a90-46b7-4633-bd89-6571aa6f9e37','APPQA-27A162CD031E4088','Local','1.0.0','TESTING','["UJANG AI CORE"]','["test"]'),
  ('00000000-0000-4000-8000-000000000003','fa2c2a90-46b7-4633-bd89-6571aa6f9e37','LEGACY','Legacy','1.0.0','ACTIVE','[]','[]'),
  ('00000000-0000-4000-8000-000000000004','11111111-1111-4111-8111-111111111111','FOREIGN','Foreign','1.0.0','TESTING','["AG-FOREIGN"]','["test"]');
insert into public.nxa_backend_health_runs(owner_id,execution_id,result) values
  ('fa2c2a90-46b7-4633-bd89-6571aa6f9e37','00000000-0000-4000-8000-000000000009','{"agent":"AutoFix-Agent","skill":"backend_health_check","status":"HEALTHY"}');

\ir ../supabase/migrations/20261219155000_nxa_skill_readiness.sql

begin;
set local role authenticated;
select set_config('request.jwt.claim.sub','fa2c2a90-46b7-4633-bd89-6571aa6f9e37',true);
do $$
declare error_text text;
begin
  if (select count(*) from public.nxa_skill_readiness) <> 3 or exists (
    select 1 from public.nxa_skill_readiness where skill_code='FOREIGN'
  ) then raise exception 'SKILL_READINESS_OWNER_ISOLATION_FAILED'; end if;
  if (select qa_status from public.nxa_skill_readiness where skill_code='backend_health_check') is distinct from 'PRODUCTION_VERIFIED'
    or (select qa_status from public.nxa_skill_readiness where skill_code='APPQA-27A162CD031E4088') is distinct from 'ISOLATED_PASSED'
    or (select qa_status from public.nxa_skill_readiness where skill_code='LEGACY') is distinct from 'UNVERIFIED'
  then raise exception 'SKILL_READINESS_CLASSIFICATION_FAILED'; end if;
  if has_table_privilege(current_user,'public.nxa_skill_qa_evidence','INSERT')
    or has_table_privilege(current_user,'public.nxa_skill_qa_evidence','UPDATE')
    or has_table_privilege('anon','public.nxa_skill_readiness','SELECT')
  then raise exception 'SKILL_READINESS_GRANTS_FAILED'; end if;
  begin
    update public.ujang_skills set status='ACTIVE' where skill_code='APPQA-27A162CD031E4088';
    raise exception 'ISOLATED_PROOF_ACTIVATED_SKILL';
  exception when check_violation then
    get stacked diagnostics error_text=message_text;
    if error_text<>'NXA_SKILL_ACTIVATION_REQUIRES_PRODUCTION_QA' then raise; end if;
  end;
  begin
    update public.ujang_skills set version='2.0.0' where skill_code='backend_health_check';
    raise exception 'OLD_VERSION_PROOF_ACTIVATED_NEW_VERSION';
  exception when check_violation then
    get stacked diagnostics error_text=message_text;
    if error_text<>'NXA_SKILL_ACTIVATION_REQUIRES_PRODUCTION_QA' then raise; end if;
  end;
  begin
    update public.ujang_skills set permission_scope='WRITE' where skill_code='backend_health_check';
    raise exception 'OLD_PROOF_ACTIVATED_CHANGED_PERMISSIONS';
  exception when check_violation then
    get stacked diagnostics error_text=message_text;
    if error_text<>'NXA_SKILL_ACTIVATION_REQUIRES_PRODUCTION_QA' then raise; end if;
  end;
  update public.ujang_skills set product_context='{"label":"fixture"}' where skill_code='LEGACY';
  update public.ujang_skills set status='TESTING' where skill_code='backend_health_check';
  update public.ujang_skills set status='ACTIVE' where skill_code='backend_health_check';
  if (select status from public.nxa_skill_readiness where skill_code='backend_health_check') is distinct from 'ACTIVE'
  then raise exception 'VALID_PROOF_DID_NOT_ACTIVATE_SKILL'; end if;
end $$;
rollback;
