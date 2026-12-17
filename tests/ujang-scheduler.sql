begin;
set local role authenticated;
set local request.jwt.claim.sub='fa2c2a90-46b7-4633-bd89-6571aa6f9e37';
do $$
declare ids uuid[]; j jsonb;
begin
 assert not exists(select from public.ujang_flow_runs where status in ('QUEUED','RUNNING','RETRY'));
 select array_agg(id order by id) into ids from public.ujang_agents where owner_id=auth.uid() and status='ACTIVE' and entity_type='AGENT';
 j:=public.ujang_flow('enqueue',jsonb_build_object('agents',ids[1:2],'name','Scheduler QA','text','test','minimum',1,'due',now()+interval '2 hours'));
 perform set_config('qa.flow',j#>>'{}',true);
end $$;
reset role;
set local request.jwt.claim.sub='';
set local role service_role;
do $$
declare dummy text;
begin
 assert public.ujang_flow('claim') is null;
 foreach dummy in array array['cancel','enqueue'] loop
  begin perform public.ujang_flow(dummy); raise exception 'unexpected grant';
  exception when others then if sqlerrm<>'WORKER_SCOPE' then raise; end if; end;
 end loop;
end $$;
reset role;
update public.ujang_flow_runs set due=now()-interval '1 second' where id=current_setting('qa.flow')::uuid;
set local role service_role;
do $$
declare j jsonb;
begin
 j:=public.ujang_flow('claim');
 assert j->>'id'=current_setting('qa.flow');
 assert public.ujang_flow('check',j)='true';
 assert public.ujang_flow('claim') is null;
 assert public.ujang_flow('finish',j||'{"text":"handoff"}')='"QUEUED"';
 assert public.ujang_flow('check',j)='false';
 j:=public.ujang_flow('claim');
 assert j->>'text'='handoff';
 assert public.ujang_flow('finish',j||'{"text":"done"}')='"COMPLETED"';
end $$;
reset role;
select status,step from public.ujang_flow_runs where id=current_setting('qa.flow')::uuid;
rollback;
