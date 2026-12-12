begin;
set local role authenticated;
set local request.jwt.claim.sub='fa2c2a90-46b7-4633-bd89-6571aa6f9e37';
do $$
declare ids uuid[]; j jsonb; a jsonb; b jsonb;
begin
 select array_agg(id order by id) into ids from public.ujang_agents where owner_id=auth.uid() and status='ACTIVE' and entity_type='AGENT';
 assert cardinality(ids)>=2;
 insert into public.ujang_workflow_definitions(owner_id,workflow_key,name,status,definition)
 values(auth.uid(),'qa-rollback','QA','DRAFT','{"nodes":[]}');
 insert into public.ujang_agents(owner_id,agent_code,name,role,status,entity_type)
 values(auth.uid(),'AG-CUS-QATEST','QA rollback','writer','STANDBY','AGENT');
 update public.ujang_agents set status='ACTIVE' where owner_id=auth.uid() and agent_code='AG-CUS-QATEST';
 assert found;
 assert not exists(select from public.ujang_flow_runs where status in ('QUEUED','RUNNING','RETRY'));
 j:=public.ujang_flow('enqueue',jsonb_build_object('agents',ids[1:2],'name','QA','text','input','minimum',5));
 a:=public.ujang_flow('claim');
 assert a->>'id'=j#>>'{}';
 assert public.ujang_flow('claim') is null;
 assert public.ujang_flow('finish',a||'{"text":"handoff"}')='"QUEUED"';
 b:=public.ujang_flow('claim');
 assert b->>'text'='handoff' and a->>'agent'<>b->>'agent';
 begin perform public.ujang_flow('finish',a); raise exception 'accepted stale lease';
 exception when others then if sqlerrm<>'STALE_LEASE' then raise; end if; end;
 assert public.ujang_flow('finish',b||'{"text":"final"}')='"COMPLETED"';
 j:=public.ujang_flow('enqueue',jsonb_build_object('agents',ids[1:1],'name','QA','text','input','minimum',6));
 assert public.ujang_flow('finish',public.ujang_flow('claim')||'{"text":"bad"}')='"FAILED"';
 j:=public.ujang_flow('enqueue',jsonb_build_object('agents',ids[1:1],'name','QA','text','input','minimum',6));
 assert public.ujang_flow('retry',public.ujang_flow('claim'))='"RETRY"';
 assert public.ujang_flow('claim') is null;
 assert public.ujang_flow('cancel',jsonb_build_object('id',j))='"CANCELLED"';
 j:=public.ujang_flow('enqueue',jsonb_build_object('agents',ids[1:1],'name','QA','text','input','minimum',1,'due',now()+interval '1 day'));
 assert public.ujang_flow('claim') is null;
 assert public.ujang_flow('cancel',jsonb_build_object('id',j))='"CANCELLED"';
 j:=public.ujang_flow('enqueue',jsonb_build_object('agents',ids[1:1],'name','QA','text','input','minimum',1));
 a:=public.ujang_flow('claim');
 assert a is not null;
end $$;
reset role;
update public.ujang_flow_runs set due=now()-interval '5 minutes' where name='QA' and status='RUNNING' and created_at=now() and owner_id=auth.uid();
set local role authenticated;
do $$
declare a jsonb;
begin
 a:=public.ujang_flow('claim');
 assert a is not null;
 assert (select attempts=2 from public.ujang_flow_runs where id=(a->>'id')::uuid);
 assert public.ujang_flow('finish',a||'{"text":"recovered"}')='"COMPLETED"';
 perform set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000001',true);
 assert not exists(select from public.ujang_workflow_definitions);
 assert not exists(select from public.ujang_flow_runs);
 begin perform public.ujang_flow('claim');raise exception 'non-owner allowed';
 exception when others then if sqlerrm<>'OWNER_REQUIRED' then raise; end if; end;
end $$;
set local request.jwt.claim.sub='fa2c2a90-46b7-4633-bd89-6571aa6f9e37';
select status,count(*) from public.ujang_flow_runs where name='QA' group by status;
rollback;
