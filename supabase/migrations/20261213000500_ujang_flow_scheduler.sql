create or replace function public.ujang_flow(p_op text,p_data jsonb default '{}')
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 actor uuid:=auth.uid(); r public.ujang_flow_runs; ids uuid[]; agent public.ujang_agents;
 msg text:=btrim(p_data->>'text'); t timestamptz:=clock_timestamp(); outcome text;
 rule jsonb:=p_data->'branch'; pos int; yes boolean;
begin
 -- PostgREST selects the verified database role. A scheduler cannot submit or cancel jobs.
 if current_setting('role')='service_role' then
  if p_op is null or p_op not in ('claim','finish','retry','check') then raise exception 'WORKER_SCOPE'; end if;
  actor:='fa2c2a90-46b7-4633-bd89-6571aa6f9e37'::uuid;
 end if;
 if actor is distinct from 'fa2c2a90-46b7-4633-bd89-6571aa6f9e37'::uuid then raise exception 'OWNER_REQUIRED'; end if;
 perform pg_advisory_xact_lock(hashtextextended('ujang_flow:'||actor,0));
 if p_op='cancel' then
  update public.ujang_flow_runs set status='CANCELLED',lease=null,
   events=events||jsonb_build_object('at',t,'status','CANCELLED')
   where id=(p_data->>'id')::uuid and owner_id=actor and status in ('QUEUED','RUNNING','RETRY');
  if not found then raise exception 'NOT_PENDING'; end if;
  return '"CANCELLED"';
 end if;
 perform 1 from public.ujang_settings s join public.ujang_connector_runtime_controls c using(owner_id)
 where s.owner_id=actor and not s.emergency_stopped and not c.master_stop for share of s,c;
 if not found then raise exception 'STOP_OR_UNKNOWN'; end if;
 if p_op='check' then
  return to_jsonb(exists(
    select from public.ujang_flow_runs f join public.ujang_agents a
      on a.owner_id=f.owner_id and a.id=f.agents[f.step]
    where f.id=(p_data->>'id')::uuid and f.owner_id=actor
      and f.lease=(p_data->>'lease')::uuid and f.status='RUNNING' and f.due>clock_timestamp()
      and a.status='ACTIVE' and a.entity_type='AGENT'
  ));
 end if;
 if p_op='enqueue' then
  ids:=array(select jsonb_array_elements_text(p_data->'agents')::uuid);
  if cardinality(ids) not between 1 and 8 or coalesce(length(msg),0) not between 1 and 6000
   or coalesce((p_data->>'minimum')::int,0) not between 1 and 6000
   or coalesce(length(p_data->>'name'),0) not between 1 and 120
   or (select count(*) from public.ujang_flow_runs where owner_id=actor and status in ('QUEUED','RUNNING','RETRY'))>=20
   then raise exception 'INVALID_OR_FULL'; end if;
  if exists(select from unnest(ids) i where not exists(select from public.ujang_agents a where
   a.id=i and a.owner_id=actor and a.status='ACTIVE' and a.entity_type='AGENT')) then raise exception 'INACTIVE_AGENT'; end if;
  if rule is not null and rule <> 'null'::jsonb then
   pos:=(rule->>'after')::int;
   if pos is null or pos<1 or pos+2>cardinality(ids) or
    coalesce(length(btrim(rule->>'contains')),0) not between 1 and 100 or
    jsonb_typeof(rule->'contains')<>'string' then raise exception 'INVALID_BRANCH'; end if;
  else rule:=null; end if;
  insert into public.ujang_flow_runs(owner_id,name,agents,payload,minimum,due,branch_rule)
   values(actor,p_data->>'name',ids,msg,(p_data->>'minimum')::int,coalesce((p_data->>'due')::timestamptz,t),rule)
   returning * into r;
  return to_jsonb(r.id);
 elsif p_op='claim' then
  if exists(select from public.ujang_flow_runs where owner_id=actor and status='RUNNING' and due>t) then return null; end if;
  select * into r from public.ujang_flow_runs where owner_id=actor and status in ('QUEUED','RETRY','RUNNING')
   and due<=t order by due,created_at limit 1 for update;
  if not found then return null; end if;
  select * into agent from public.ujang_agents where owner_id=actor and id=r.agents[r.step]
    and status='ACTIVE' and entity_type='AGENT' for share;
  if not found or r.attempts>=3 then
   update public.ujang_flow_runs set status='FAILED',lease=null,events=events||jsonb_build_object(
    'at',t,'step',step,'status',case when attempts>=3 then 'TIMEOUT' else 'INACTIVE_AGENT' end) where id=r.id;
   return null;
  end if;
  update public.ujang_flow_runs set status='RUNNING',started=t,due=t+interval '3 minutes',
   attempts=attempts+1,lease=gen_random_uuid(),events=events||jsonb_build_object('at',t,'step',step,
   'agent',agent.name,'status','RUNNING','attempt',attempts+1) where id=r.id returning * into r;
  return jsonb_build_object('id',r.id,'lease',r.lease,'role',agent.role,'text',r.payload,'agent',agent.id);
 elsif p_op in ('finish','retry') then
  select * into r from public.ujang_flow_runs where owner_id=actor and id=(p_data->>'id')::uuid
   and status='RUNNING' and lease=(p_data->>'lease')::uuid and due>t for update;
  if not found then raise exception 'STALE_LEASE'; end if;
  select * into agent from public.ujang_agents where owner_id=actor and id=r.agents[r.step] and status='ACTIVE' and entity_type='AGENT' for share;
  outcome:=case when not found then 'INACTIVE_AGENT' when p_op='retry' then 'PROVIDER_ERROR'
   when coalesce(length(msg),0) not between 1 and 6000 or (r.step=cardinality(r.agents) and length(msg)<r.minimum)
   then 'QA_FAILED' else 'TEXT_OK' end;
  if outcome='TEXT_OK' and r.step=(r.branch_rule->>'after')::int then
   yes:=strpos(lower(msg),lower(btrim(r.branch_rule->>'contains')))>0;
   pos:=r.step+case when yes then 2 else 1 end;
   update public.ujang_flow_runs set agents=agents[1:pos-1]||agents[pos+1:cardinality(agents)],
    branch_rule=null, events=events||jsonb_build_object('at',t,'step',step,'status',
     case when yes then 'IF_TRUE' else 'IF_FALSE' end,'skipped',agents[pos]) where id=r.id;
  end if;
  update public.ujang_flow_runs set lease=null,
   events=events||jsonb_build_object('at',t,'step',step,'agent',agent.name,'status',outcome,
    'ms',round(extract(epoch from t-started)*1000),'chars',length(msg),'provider',left(p_data->>'provider',24),
    'model',left(p_data->>'model',60),'result',case when outcome='TEXT_OK' then msg end),
   status=case when outcome='PROVIDER_ERROR' and attempts<3 then 'RETRY'
    when outcome<>'TEXT_OK' then 'FAILED' when step=cardinality(agents) then 'COMPLETED' else 'QUEUED' end,
   payload=case when outcome='TEXT_OK' then msg else payload end,
   step=case when outcome='TEXT_OK' then least(step+1,cardinality(agents)) else step end,
   due=case when p_op='retry' then t+interval '15 seconds'*attempts else t end,
   attempts=case when outcome='TEXT_OK' then 0 else attempts end where id=r.id returning * into r;
  return to_jsonb(r.status);
 end if;
 raise exception 'UNKNOWN_OPERATION';
end $$;
revoke all on function public.ujang_flow(text,jsonb) from public,anon;
grant execute on function public.ujang_flow(text,jsonb) to authenticated;
grant execute on function public.ujang_flow(text,jsonb) to service_role;
