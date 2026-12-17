begin;
set local role authenticated;
set local request.jwt.claim.sub='fa2c2a90-46b7-4633-bd89-6571aa6f9e37';
do $$
declare ids uuid[]; j jsonb; a jsonb; reply text;
begin
 select array_agg(id order by id) into ids from public.ujang_agents where owner_id=auth.uid() and status='ACTIVE' and entity_type='AGENT';
 assert cardinality(ids)>=4;
 assert not exists(select from public.ujang_flow_runs where status in ('QUEUED','RUNNING','RETRY'));
 foreach reply in array array['YES','no'] loop
  j:=public.ujang_flow('enqueue',jsonb_build_object('agents',ids[1:4],'name','QA IF','text','draft','minimum',3,'branch',jsonb_build_object('after',1,'contains','yes')));
  a:=public.ujang_flow('claim');
  assert a->>'id'=j#>>'{}';
  assert public.ujang_flow('finish',a||jsonb_build_object('text',reply))='"QUEUED"';
  a:=public.ujang_flow('claim');
  assert (a->>'agent')::uuid=ids[case when reply='YES' then 2 else 3 end];
  assert a->>'text'=reply;
  assert public.ujang_flow('finish',a||'{"text":"merge"}')='"QUEUED"';
  a:=public.ujang_flow('claim');
  assert (a->>'agent')::uuid=ids[4];
  assert public.ujang_flow('finish',a||'{"text":"done"}')='"COMPLETED"';
 end loop;
end $$;
select events->1->>'status' branch,status,cardinality(agents) steps from public.ujang_flow_runs where created_at=now() and name='QA IF';
rollback;
