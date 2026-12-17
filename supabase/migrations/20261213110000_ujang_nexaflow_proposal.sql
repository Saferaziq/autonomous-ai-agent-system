-- A fixed, one-time proposal draft. Caller cannot supply targets, tools or content.
alter table public.ujang_flow_runs add column automation_key text;
create unique index ujang_flow_automation_once on public.ujang_flow_runs(owner_id,automation_key)
 where automation_key is not null;

create function public.ujang_seed_nexaflow_proposal() returns boolean
language plpgsql security definer set search_path='' as $$
declare
 owner_key constant uuid := 'fa2c2a90-46b7-4633-bd89-6571aa6f9e37';
 sales_agent uuid;
 skill_version text;
begin
 if current_setting('role') <> 'service_role' then raise exception 'WORKER_REQUIRED'; end if;
 perform pg_advisory_xact_lock(hashtextextended('ujang_flow:'||owner_key,0));
 perform 1 from public.ujang_settings s join public.ujang_connector_runtime_controls c using(owner_id)
 where s.owner_id=owner_key and not s.emergency_stopped and not c.master_stop for share of s,c;
 if not found then raise exception 'STOP_OR_UNKNOWN'; end if;
 if exists(select from public.ujang_flow_runs where owner_id=owner_key and
   (automation_key='nexaflow-proposal-v1' or status in ('RUNNING','RETRY')))
   or (select count(*) from public.ujang_flow_runs where owner_id=owner_key and status='QUEUED')>=20
 then return false; end if;

 select id into sales_agent from public.ujang_agents where owner_id=owner_key
 and agent_code='AG-SPC-006' and permissions_scope='SPECIALIZED' and entity_type='AGENT'
 and status='ACTIVE' order by id limit 1 for share;
 select version into skill_version from public.ujang_skills where owner_id=owner_key
 and skill_code='SK-SAL-006' and status='ACTIVE' and risk_level='LOW'
 and permission_scope='LOCAL_TEXT_ONLY' order by id limit 1 for share;
 if sales_agent is null or skill_version is null then return false; end if;

 insert into public.ujang_flow_runs(owner_id,automation_key,name,agents,payload,minimum,due,events)
 values(owner_key,'nexaflow-proposal-v1','NexaFlow · Draf proposal penjualan',array[sales_agent],
 'Susun templat proposal NexaFlow Digital Solution untuk mengubah permintaan calon pelanggan menjadi pesanan berbayar. Sertakan kebutuhan, hasil kerja, kriteria penerimaan, dan langkah konfirmasi. Gunakan placeholder untuk harga dan data pelanggan. Hanya draf internal.',
 80,clock_timestamp(),jsonb_build_array(jsonb_build_object('at',clock_timestamp(),'status','QUEUED',
 'source','scheduler','skill','SK-SAL-006','version',skill_version)))
 on conflict do nothing;
 return found;
end $$;
revoke all on function public.ujang_seed_nexaflow_proposal() from public,anon,authenticated;
grant execute on function public.ujang_seed_nexaflow_proposal() to service_role;

-- Preserve the queue implementation and enforce current registry permissions for
-- automatic runs through both the dashboard worker and the scheduled worker.
alter function public.ujang_flow(text,jsonb) rename to ujang_flow_queue_v1;
revoke all on function public.ujang_flow_queue_v1(text,jsonb) from public,anon,authenticated,service_role;
create function public.ujang_flow(p_op text,p_data jsonb default '{}')
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 result jsonb;
 job jsonb;
 run public.ujang_flow_runs;
begin
 if p_op='claim' then
  result:=public.ujang_flow_queue_v1(p_op,p_data);
  if result is null then return null; end if;
  job:=result;
 elsif p_op in ('check','finish','retry') then
  result:=public.ujang_flow_queue_v1('check',p_data);
  if result<>'true'::jsonb then
   if p_op='check' then return result; end if;
   return public.ujang_flow_queue_v1(p_op,p_data);
  end if;
  job:=p_data;
 else
  return public.ujang_flow_queue_v1(p_op,p_data);
 end if;

 select * into run from public.ujang_flow_runs where id=(job->>'id')::uuid
 and lease=(job->>'lease')::uuid and automation_key='nexaflow-proposal-v1';
 if found then
  perform 1 from public.ujang_agents a join public.ujang_skills s using(owner_id)
  where a.owner_id=run.owner_id and a.id=run.agents[1] and a.agent_code='AG-SPC-006'
   and a.permissions_scope='SPECIALIZED' and a.entity_type='AGENT' and a.status='ACTIVE'
   and s.skill_code='SK-SAL-006' and s.status='ACTIVE' and s.risk_level='LOW'
   and s.permission_scope='LOCAL_TEXT_ONLY' and s.version=run.events->0->>'version' for share of a,s;
  if not found then
   update public.ujang_flow_runs set status='FAILED',lease=null,
    events=events||jsonb_build_object('at',clock_timestamp(),'status','SCOPE_REVOKED') where id=run.id;
   if p_op='check' then return 'false'; end if;
   if p_op='claim' then return null; end if;
   return '"FAILED"';
  end if;
 end if;
 if p_op in ('claim','check') then return result; end if;
 return public.ujang_flow_queue_v1(p_op,p_data);
end $$;
revoke all on function public.ujang_flow(text,jsonb) from public,anon;
grant execute on function public.ujang_flow(text,jsonb) to authenticated,service_role;
