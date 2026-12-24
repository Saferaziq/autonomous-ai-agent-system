begin;
create table public.ujang_crm_prospect_evidence (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  client_id uuid not null,
  product_id uuid not null references public.ujang_projects(id) on delete cascade,
  candidate_key text not null check (char_length(candidate_key) between 2 and 100),
  source_url text not null check (char_length(source_url) between 12 and 260 and source_url ~ '^https://[A-Za-z0-9.-]+(/[^?#]*)?$'),
  source_kind text not null check (source_kind in ('BUSINESS_SITE','MUNICIPAL_DIRECTORY')),
  locality text not null check (lower(locality) in ('bogor','kota bogor','kabupaten bogor')),
  segment text not null check (char_length(segment) between 2 and 100),
  score integer not null check (score between 0 and 100),
  status text not null default 'CANDIDATE_NEEDS_VALIDATION' check(status='CANDIDATE_NEEDS_VALIDATION'),
  checked_at timestamptz not null,
  created_at timestamptz not null default now(),
  foreign key(client_id,owner_id) references public.ujang_clients(id,owner_id) on delete cascade,
  unique(owner_id,product_id,candidate_key)
);
alter table public.ujang_crm_prospect_evidence enable row level security;
revoke all on public.ujang_crm_prospect_evidence from public,anon,authenticated;
grant select,insert on public.ujang_crm_prospect_evidence to authenticated;
create policy nxa_crm_evidence_owner_select on public.ujang_crm_prospect_evidence for select to authenticated
  using (owner_id=(select auth.uid()));
create policy nxa_crm_evidence_owner_insert on public.ujang_crm_prospect_evidence for insert to authenticated
  with check (owner_id=(select auth.uid()) and exists(select 1 from public.ujang_projects p
     join public.ujang_marketing_profiles m on m.product_id=p.id and m.owner_id=p.owner_id
     where p.id=ujang_crm_prospect_evidence.product_id and p.owner_id=(select auth.uid()) and p.status='ACTIVE' and p.is_product_offer and m.enabled)
    and exists(select 1 from public.ujang_clients c where c.id=ujang_crm_prospect_evidence.client_id and c.owner_id=(select auth.uid())));
create or replace function public.nxa_save_crm_candidates(p_candidates jsonb)
returns jsonb language plpgsql security invoker set search_path=pg_catalog as $$
declare
 o uuid:=auth.uid();
 v record;
 k text;
 cid uuid;
 evidence_id uuid;
 saved integer:=0;
 existing integer:=0;
begin
 if o is null then return jsonb_build_object('status','OWNER_REQUIRED'); end if;
 if not exists(select 1 from public.ujang_settings where owner_id=o and emergency_stopped is false)
   or not exists(select 1 from public.ujang_connector_runtime_controls where owner_id=o and master_stop is false)
 then return jsonb_build_object('status','STOP_OR_UNKNOWN'); end if;
 if jsonb_typeof(p_candidates) is distinct from 'array' or jsonb_array_length(p_candidates) not between 1 and 20
   or pg_column_size(p_candidates)>30000 then return jsonb_build_object('status','INVALID_ARGUMENTS'); end if;
 perform pg_advisory_xact_lock(hashtextextended(o::text,0));
 for v in select * from jsonb_to_recordset(p_candidates) as x(product_id uuid,name text,locality text,segment text,source_url text,source_kind text,score integer,checked_at timestamptz)
 loop
   if not exists(select 1 from public.ujang_settings where owner_id=o and emergency_stopped is false)
     or not exists(select 1 from public.ujang_connector_runtime_controls where owner_id=o and master_stop is false)
   then raise exception 'STOP_OR_UNKNOWN'; end if;
   k:=trim(regexp_replace(lower(v.name),'[^[:alnum:]]+',' ','g'));
   if v.name is null or char_length(v.name) not between 2 and 90 or k is null or char_length(k)<2
     or v.name ~* '(asnet|addr|adi[ ._-]+sanggoro|sb_secret_|ghp_|eyj)'
     or v.checked_at is null or v.checked_at<clock_timestamp()-interval '1 day' or v.checked_at>clock_timestamp()+interval '1 minute'
     or not exists(select 1 from public.ujang_marketing_profiles m join public.ujang_projects p on p.id=m.product_id and p.owner_id=m.owner_id
       where m.owner_id=o and m.product_id=v.product_id and m.enabled and p.status='ACTIVE' and p.is_product_offer
         and m.public_name in ('NexaFlow Kasir','NexaFlow Karyawan & HRD')
         and lower(m.region) in ('indonesia','bogor','kota bogor','kabupaten bogor'))
   then raise exception 'INVALID_CANDIDATE'; end if;
   if exists(select 1 from public.ujang_crm_prospect_evidence where owner_id=o and product_id=v.product_id and candidate_key=k) then
     existing:=existing+1; continue;
   end if;
   select id into cid from public.ujang_clients where owner_id=o and trim(regexp_replace(lower(coalesce(nullif(company_name,''),name)),'[^[:alnum:]]+',' ','g'))=k order by created_at,id limit 1;
   if cid is null then
     insert into public.ujang_clients(owner_id,name,company_name,stage) values(o,trim(v.name),trim(v.name),'PROSPECT') returning id into cid;
   end if;
   insert into public.ujang_crm_prospect_evidence(owner_id,client_id,product_id,candidate_key,source_url,source_kind,locality,segment,score,checked_at)
   values(o,cid,v.product_id,k,v.source_url,v.source_kind,v.locality,v.segment,v.score,v.checked_at)
   on conflict(owner_id,product_id,candidate_key) do nothing returning id into evidence_id;
   if evidence_id is null then existing:=existing+1; else saved:=saved+1; end if;
 end loop;
 return jsonb_build_object('status','SAVED','saved',saved,'existing',existing);
end;$$;
revoke all on function public.nxa_save_crm_candidates(jsonb) from public,anon,authenticated;
grant execute on function public.nxa_save_crm_candidates(jsonb) to authenticated;
commit;
