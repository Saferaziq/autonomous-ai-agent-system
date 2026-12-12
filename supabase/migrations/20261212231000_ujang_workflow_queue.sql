create table public.ujang_workflow_definitions(
 id uuid primary key default gen_random_uuid(), owner_id uuid not null,
 workflow_key text not null, name text not null, version integer not null default 1,
 status text not null check(status='DRAFT'), definition jsonb not null,
 updated_at timestamptz not null default now(), unique(owner_id,workflow_key)
);
alter table public.ujang_workflow_definitions enable row level security;
revoke all on public.ujang_workflow_definitions from public,anon,authenticated;
grant select,insert,update on public.ujang_workflow_definitions to authenticated;
create policy ujang_draft_owner on public.ujang_workflow_definitions to authenticated
 using(owner_id=auth.uid() and owner_id='fa2c2a90-46b7-4633-bd89-6571aa6f9e37')
 with check(owner_id=auth.uid() and owner_id='fa2c2a90-46b7-4633-bd89-6571aa6f9e37'
 and octet_length(definition::text)<=65536 and jsonb_typeof(definition->'nodes')='array');

create table public.ujang_flow_runs(
 id uuid primary key default gen_random_uuid(), owner_id uuid not null, name text not null,
 agents uuid[] not null, step int not null default 1, attempts int not null default 0,
 payload text not null, minimum int not null, status text not null default 'QUEUED',
 due timestamptz not null, lease uuid, started timestamptz,
 events jsonb not null default '[]', created_at timestamptz not null default now()
);
create index ujang_flow_due on public.ujang_flow_runs(owner_id,status,due);
alter table public.ujang_flow_runs enable row level security;
revoke all on public.ujang_flow_runs from public,anon,authenticated;
grant select on public.ujang_flow_runs to authenticated;
create policy ujang_runs_owner on public.ujang_flow_runs for select to authenticated
 using(owner_id=auth.uid() and owner_id='fa2c2a90-46b7-4633-bd89-6571aa6f9e37');

-- Only text handoffs. No external action or tool permission is delegated.
create function public.ujang_flow(p_op text,p_data jsonb default '{}')
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 actor uuid:=auth.uid(); r public.ujang_flow_runs; ids uuid[]; agent public.ujang_agents;
 msg text:=btrim(p_data->>'text'); t timestamptz:=clock_timestamp(); outcome text;
begin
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
 if p_op='enqueue' then
  ids:=array(select jsonb_array_elements_text(p_data->'agents')::uuid);
  if cardinality(ids) not between 1 and 8 or coalesce(length(msg),0) not between 1 and 6000
   or coalesce((p_data->>'minimum')::int,0) not between 1 and 6000
   or coalesce(length(p_data->>'name'),0) not between 1 and 120
   or (select count(*) from public.ujang_flow_runs where owner_id=actor and status in ('QUEUED','RUNNING','RETRY'))>=20
   then raise exception 'INVALID_OR_FULL'; end if;
  if exists(select from unnest(ids) i where not exists(select from public.ujang_agents a where
   a.id=i and a.owner_id=actor and a.status='ACTIVE' and a.entity_type='AGENT')) then raise exception 'INACTIVE_AGENT'; end if;
  insert into public.ujang_flow_runs(owner_id,name,agents,payload,minimum,due)
   values(actor,p_data->>'name',ids,msg,(p_data->>'minimum')::int,coalesce((p_data->>'due')::timestamptz,t))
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
  update public.ujang_flow_runs set lease=null,
   events=events||jsonb_build_object('at',t,'step',step,'agent',agent.name,'status',outcome,
    'ms',round(extract(epoch from t-started)*1000),'chars',length(msg)),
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
