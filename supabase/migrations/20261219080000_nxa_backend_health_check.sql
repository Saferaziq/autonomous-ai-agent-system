begin;

create table if not exists public.nxa_backend_health_runs (
  owner_id uuid not null references auth.users(id) on delete cascade,
  execution_id uuid not null,
  result jsonb not null,
  created_at timestamptz not null default now(),
  primary key (owner_id, execution_id)
);
alter table public.nxa_backend_health_runs enable row level security;
revoke all on public.nxa_backend_health_runs from public, anon, authenticated;

insert into public.ujang_skills
  (owner_id, skill_code, name, category, version, status, risk_level, description,
   provenance, dependencies, permission_scope, test_cases, agent_mapping)
select a.owner_id, 'backend_health_check', 'Pengecekan Backend NXA', 'OPERATIONS',
       '1.0.0', 'DRAFT', 'LOW', 'Membaca status database dan heartbeat github-cron-worker.',
       'NXA source: lib/ujang/backend-health.js', '["github-cron-worker"]'::jsonb,
       'read:worker_heartbeat', '["transient_retry","retry_exhausted","same_id_replay","stop_controls"]'::jsonb,
       jsonb_build_array(a.agent_code)
from public.ujang_agents a
where a.owner_id = 'fa2c2a90-46b7-4633-bd89-6571aa6f9e37'
  and a.agent_code = 'AG-NXA_AUTOFIX_AGENT_SLPV' and a.entity_type = 'AGENT'
  and not exists (select 1 from public.ujang_skills s where s.owner_id = a.owner_id and s.skill_code = 'backend_health_check');

create or replace function public.nxa_backend_health_check(p_execution_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog
as $$
declare
  v_owner uuid := auth.uid();
  v_agent_code constant text := 'AG-NXA_AUTOFIX_AGENT_SLPV';
  v_emergency_stop boolean;
  v_master_stop boolean;
  v_heartbeat timestamptz;
  v_heartbeat_status text;
  v_now timestamptz;
  v_result jsonb;
begin
  if v_owner is distinct from 'fa2c2a90-46b7-4633-bd89-6571aa6f9e37'::uuid then
    return jsonb_build_object('status', 'OWNER_REQUIRED');
  end if;
  if p_execution_id is null then
    raise invalid_parameter_value using message = 'Execution ID is required';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('nxa_backend_health:' || v_owner::text || ':' || p_execution_id::text, 0));

  select s.emergency_stopped into v_emergency_stop
  from public.ujang_settings s where s.owner_id = v_owner;
  select c.master_stop into v_master_stop
  from public.ujang_connector_runtime_controls c where c.owner_id = v_owner;
  if v_emergency_stop is true or v_master_stop is true then
    return jsonb_build_object('status', 'LOCKDOWN');
  end if;
  if v_emergency_stop is null or v_master_stop is null then
    return jsonb_build_object('status', 'STOP_STATE_UNKNOWN');
  end if;
  if not exists (
    select 1 from public.ujang_agents a where a.owner_id = v_owner
      and a.agent_code = v_agent_code and a.entity_type = 'AGENT' and a.status = 'ACTIVE'
  ) then
    return jsonb_build_object('status', 'AGENT_STOPPED');
  end if;
  if not exists (
    select 1 from public.ujang_skills s where s.owner_id = v_owner and s.skill_code = 'backend_health_check'
      and s.version = '1.0.0' and s.status = 'ACTIVE' and s.agent_mapping @> jsonb_build_array(v_agent_code)
  ) then
    return jsonb_build_object('status', 'SKILL_NOT_ACTIVE');
  end if;

  select h.result into v_result from public.nxa_backend_health_runs h
  where h.owner_id = v_owner and h.execution_id = p_execution_id;
  if found then return v_result; end if;

  select max(h.last_heartbeat) into v_heartbeat from public.ujang_worker_heartbeats h
  where h.owner_id = v_owner and h.worker_name = 'github-cron-worker';
  v_now := clock_timestamp();
  v_heartbeat_status := case
    when v_heartbeat is null then 'MISSING'
    when v_heartbeat > v_now + interval '2 minutes' then 'INVALID_TIME'
    when v_heartbeat < v_now - interval '90 minutes' then 'STALE'
    else 'FRESH'
  end;
  v_result := jsonb_build_object(
    'execution_id', p_execution_id, 'agent', 'AutoFix-Agent', 'skill', 'backend_health_check',
    'status', case when v_heartbeat_status = 'FRESH' then 'HEALTHY' else 'DEGRADED' end,
    'checked_at', v_now, 'heartbeat_status', v_heartbeat_status, 'heartbeat_at', v_heartbeat
  );

  insert into public.nxa_backend_health_runs (owner_id, execution_id, result)
  values (v_owner, p_execution_id, v_result);
  insert into public.ujang_audit_logs (owner_id, actor, event_type, detail, status)
  values (v_owner, 'AGENT_RUNTIME', 'NXA_BACKEND_HEALTH_CHECK',
          'AutoFix-Agent | backend_health_check | ' || p_execution_id || ' | ' || v_heartbeat_status,
          'EXECUTED');
  return v_result;
end;
$$;

revoke all on function public.nxa_backend_health_check(uuid) from public, anon, authenticated;
grant execute on function public.nxa_backend_health_check(uuid) to authenticated;

commit;
