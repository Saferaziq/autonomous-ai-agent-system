begin;

create table public.nxa_skill_qa_evidence (
  owner_id uuid not null references auth.users(id) on delete cascade,
  skill_id uuid not null references public.ujang_skills(id) on delete cascade,
  skill_version text not null,
  execution_config jsonb not null,
  scope text not null check (scope in ('ISOLATED','PRODUCTION')),
  run_ref text not null check (char_length(run_ref) between 1 and 200),
  passed_count integer not null check (passed_count > 0),
  checked_at timestamptz not null default now(),
  primary key (owner_id, skill_id, skill_version, scope, run_ref)
);
alter table public.nxa_skill_qa_evidence enable row level security;
revoke all on public.nxa_skill_qa_evidence from public, anon, authenticated;
grant select on public.nxa_skill_qa_evidence to authenticated;
grant select, insert on public.nxa_skill_qa_evidence to service_role;
create policy nxa_skill_qa_owner_read on public.nxa_skill_qa_evidence
  for select to authenticated using (owner_id = (select auth.uid()));

create function public.nxa_skill_execution_config(skill public.ujang_skills)
returns jsonb language sql immutable set search_path = pg_catalog
as $$
  select jsonb_build_object(
    'code', skill.skill_code, 'version', skill.version,
    'provenance', skill.provenance, 'risk', skill.risk_level,
    'dependencies', skill.dependencies, 'permissions', skill.permission_scope,
    'agents', skill.agent_mapping, 'tests', skill.test_cases
  )
$$;
revoke all on function public.nxa_skill_execution_config(public.ujang_skills) from public, anon;
grant execute on function public.nxa_skill_execution_config(public.ujang_skills) to authenticated, service_role;

-- These are the two locally exercised capabilities whose case list was missing.
update public.ujang_skills s
set agent_mapping = case when s.skill_code = 'SK-SAL-006'
      then '["AG-SPC-006"]'::jsonb else s.agent_mapping end,
    test_cases = case when s.skill_code = 'SK-SAL-006'
      then '["bounded_proposal","replay_deduplication","provider_failures","quality_rejection"]'::jsonb
      else '["draft_with_source","missing_source","owner_pipeline_counts","inconsistent_counts"]'::jsonb end
where s.owner_id = 'fa2c2a90-46b7-4633-bd89-6571aa6f9e37'
  and s.version = '1.0.0'
  and s.skill_code in ('SK-SAL-006', 'TOOL-FC29A231BF2F6B1D')
  and coalesce(s.test_cases, '[]'::jsonb) = '[]'::jsonb
  and (s.skill_code <> 'SK-SAL-006' or coalesce(s.agent_mapping, '[]'::jsonb) = '[]'::jsonb);

insert into public.nxa_skill_qa_evidence(owner_id, skill_id, skill_version, execution_config, scope, run_ref, passed_count, checked_at)
select s.owner_id, s.id, s.version, public.nxa_skill_execution_config(s), 'PRODUCTION',
       'backend_health_check:' || h.execution_id::text, 1, h.created_at
from public.ujang_skills s
join lateral (
  select r.execution_id, r.created_at
  from public.nxa_backend_health_runs r
  where r.owner_id = s.owner_id and r.result->>'skill' = s.skill_code
    and r.result->>'agent' = 'AutoFix-Agent'
    and r.result->>'status' in ('HEALTHY', 'DEGRADED')
  order by r.created_at desc limit 1
) h on true
where s.owner_id = 'fa2c2a90-46b7-4633-bd89-6571aa6f9e37'
  and s.skill_code = 'backend_health_check' and s.version = '1.0.0' and s.status = 'ACTIVE'
  and s.agent_mapping = '["AG-NXA_AUTOFIX_AGENT_SLPV"]'::jsonb;

insert into public.nxa_skill_qa_evidence(owner_id, skill_id, skill_version, execution_config, scope, run_ref, passed_count)
select s.owner_id, s.id, s.version, public.nxa_skill_execution_config(s), 'ISOLATED', evidence.run_ref, evidence.cases
from public.ujang_skills s
join (values
  ('APPQA-27A162CD031E4088', 'github-actions:50464935049:task-filter', 4),
  ('TOOL-FC29A231BF2F6B1D', 'github-actions:50464935049:brief-isp', 4),
  ('SK-NXA-IG-MARKET-001', 'github-actions:50464935049:instagram-analytics', 2),
  ('SK-SAL-006', 'workspace:3c87ef1:proposal-worker', 6)
) evidence(skill_code, run_ref, cases) using (skill_code)
where s.owner_id = 'fa2c2a90-46b7-4633-bd89-6571aa6f9e37' and s.version = '1.0.0'
  and case when jsonb_typeof(s.agent_mapping) = 'array' then jsonb_array_length(s.agent_mapping) > 0 else false end
  and case when jsonb_typeof(s.test_cases) = 'array' then jsonb_array_length(s.test_cases) > 0 else false end;

create view public.nxa_skill_readiness with (security_invoker = true) as
select s.id, s.owner_id, s.skill_code, s.name, s.category, s.version, s.status,
       s.risk_level, s.quality_score, s.description, s.product_context, s.created_at,
       case when qa.scope = 'PRODUCTION' then 'PRODUCTION_VERIFIED'
            when qa.scope = 'ISOLATED' then 'ISOLATED_PASSED'
            else 'UNVERIFIED' end as qa_status,
       qa.checked_at as qa_checked_at, qa.run_ref as qa_run_ref
from public.ujang_skills s
left join lateral (
  select e.scope, e.checked_at, e.run_ref
  from public.nxa_skill_qa_evidence e
  where e.owner_id = s.owner_id and e.skill_id = s.id and e.skill_version = s.version
    and e.execution_config = public.nxa_skill_execution_config(s)
  order by (e.scope = 'PRODUCTION') desc, e.checked_at desc, e.run_ref
  limit 1
) qa on true;
revoke all on public.nxa_skill_readiness from public, anon, authenticated;
grant select on public.nxa_skill_readiness to authenticated;

create function public.nxa_require_skill_activation_evidence()
returns trigger language plpgsql security definer set search_path = pg_catalog
as $$
begin
  if new.status is distinct from 'ACTIVE' then return new; end if;
  -- Registry metadata updates do not re-activate an existing version.
  if tg_op = 'UPDATE' then
    if old.status = 'ACTIVE' and old.owner_id = new.owner_id and
       public.nxa_skill_execution_config(old) = public.nxa_skill_execution_config(new) then
      return new;
    end if;
  end if;
  if not (case when jsonb_typeof(new.agent_mapping) = 'array' then jsonb_array_length(new.agent_mapping) > 0 else false end)
    or not (case when jsonb_typeof(new.test_cases) = 'array' then jsonb_array_length(new.test_cases) > 0 else false end)
    or not exists (
    select 1 from public.nxa_skill_qa_evidence e
    where e.owner_id = new.owner_id and e.skill_id = new.id and e.skill_version = new.version
      and e.scope = 'PRODUCTION' and e.execution_config = public.nxa_skill_execution_config(new)
  ) then
    raise check_violation using message = 'NXA_SKILL_ACTIVATION_REQUIRES_PRODUCTION_QA';
  end if;
  return new;
end;
$$;
revoke all on function public.nxa_require_skill_activation_evidence() from public, anon, authenticated;
create trigger nxa_skill_activation_evidence before insert or update on public.ujang_skills
for each row execute function public.nxa_require_skill_activation_evidence();

commit;
