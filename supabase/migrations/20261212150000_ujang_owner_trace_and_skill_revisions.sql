create table public.ujang_agent_execution_events (
 id uuid primary key default gen_random_uuid(), owner_id uuid not null references auth.users(id) on delete cascade,
 task_id uuid, agent_id uuid, workflow_run_id uuid, node_run_id uuid,
 correlation_id text not null check(length(correlation_id) between 1 and 128),
 event_type text not null check(length(event_type) between 1 and 64),
 status text not null check(length(status) between 1 and 40),
 summary text check(length(summary)<=500), evidence_url text,
 safe_metadata jsonb not null default '{}' check(jsonb_typeof(safe_metadata)='object' and octet_length(safe_metadata::text)<=4096),
 occurred_at timestamptz not null default now()
);
create index ujang_trace_owner_time on public.ujang_agent_execution_events(owner_id,occurred_at desc);
alter table public.ujang_agent_execution_events enable row level security;
revoke all on public.ujang_agent_execution_events from public,anon,authenticated;
grant select,insert(owner_id,agent_id,correlation_id,event_type,status,summary,safe_metadata) on public.ujang_agent_execution_events to authenticated;
create policy trace_owner_read on public.ujang_agent_execution_events for select to authenticated using (owner_id=auth.uid());
create policy trace_owner_append on public.ujang_agent_execution_events for insert to authenticated with check
(owner_id=auth.uid() and (agent_id is null or exists(select 1 from public.ujang_agents a where a.id=ujang_agent_execution_events.agent_id and a.owner_id=auth.uid())));
create table public.ujang_skill_versions (
 revision bigint generated always as identity primary key,
 owner_id uuid not null references auth.users(id) on delete cascade,
 skill_id uuid not null, snapshot jsonb not null, recorded_at timestamptz not null default clock_timestamp()
);
create index ujang_skill_history on public.ujang_skill_versions(owner_id,skill_id,revision desc);
alter table public.ujang_skill_versions enable row level security;
revoke all on public.ujang_skill_versions from public,anon,authenticated;
grant select on public.ujang_skill_versions to authenticated;
create policy versions_owner_read on public.ujang_skill_versions for select to authenticated using (owner_id=auth.uid());
create function public.ujang_snapshot_skill() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if tg_op='UPDATE' and old is not distinct from new then return new; end if;
 insert into public.ujang_skill_versions(owner_id,skill_id,snapshot) values(new.owner_id,new.id,to_jsonb(new));
 return new;
end $$;
revoke all on function public.ujang_snapshot_skill() from public, anon, authenticated;
create trigger ujang_skill_change after insert or update on public.ujang_skills for each row execute function public.ujang_snapshot_skill();
insert into public.ujang_skill_versions(owner_id,skill_id,snapshot) select owner_id,id,to_jsonb(s) from public.ujang_skills s;
create function public.ujang_restore_skill_draft(p_skill uuid,p_revision bigint,p_head bigint) returns uuid language plpgsql security invoker set search_path='' as $$
declare v public.ujang_skills;
begin
 perform 1 from public.ujang_skills where id=p_skill and owner_id=auth.uid() for update;
 if not found or p_head is distinct from (select max(revision) from public.ujang_skill_versions where skill_id=p_skill and owner_id=auth.uid()) then raise exception 'STALE_REVISION'; end if;
 if not exists(select 1 from public.ujang_settings s join public.ujang_connector_runtime_controls c using(owner_id) where s.owner_id=auth.uid() and s.emergency_stopped=false and c.master_stop=false) then raise exception 'STOP_OR_UNKNOWN'; end if;
 select r.* into strict v from public.ujang_skill_versions h cross join lateral jsonb_populate_record(null::public.ujang_skills,h.snapshot) r where h.owner_id=auth.uid() and h.skill_id=p_skill and h.revision=p_revision and p_revision<p_head;
 update public.ujang_skills set name=v.name,category=v.category,description=v.description,dependencies=v.dependencies,permission_scope=v.permission_scope,test_cases=v.test_cases,agent_mapping=v.agent_mapping,provenance=v.provenance,risk_level=v.risk_level,rollback_version=v.version,status='DRAFT',quality_score=0,evidence='Restored revision '||p_revision||'; retest required' where id=p_skill and owner_id=auth.uid();
 if not found then raise exception 'RESTORE_FAILED'; end if;
 return p_skill;
end $$;
revoke all on function public.ujang_restore_skill_draft(uuid,bigint,bigint) from public,anon;
grant execute on function public.ujang_restore_skill_draft(uuid,bigint,bigint) to authenticated;