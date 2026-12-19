begin;

create table if not exists public.nxa_daily_marketing_config (
  singleton boolean primary key default true check (singleton),
  owner_id uuid not null references auth.users(id) on delete cascade,
  secret_hash bytea not null check (octet_length(secret_hash)=32),
  enabled boolean not null default true
);
alter table public.nxa_daily_marketing_config enable row level security;
revoke all on public.nxa_daily_marketing_config from public, anon, authenticated;

create table if not exists public.nxa_daily_marketing_runs (
  owner_id uuid not null references auth.users(id) on delete cascade,
  run_day date not null,
  claim_id uuid not null,
  status text not null check (status in ('RUNNING','NEEDS_PRODUCT','NEEDS_RESEARCH','RESEARCHED','INSUFFICIENT_EVIDENCE','FAILED')),
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  report jsonb,
  primary key (owner_id, run_day)
);
alter table public.nxa_daily_marketing_runs enable row level security;
revoke all on public.nxa_daily_marketing_runs from public, anon, authenticated;
grant select on public.nxa_daily_marketing_runs to authenticated;
create policy nxa_daily_marketing_read_owner on public.nxa_daily_marketing_runs for select to authenticated
  using (owner_id=(select auth.uid()));

create or replace function public.nxa_daily_marketing_tick(
  p_secret text, p_action text, p_claim_id uuid default null, p_report jsonb default null, p_message text default null
)
returns jsonb
language plpgsql
security definer
set search_path=pg_catalog
as $$
declare
  o uuid;
  d date := (clock_timestamp() at time zone 'Asia/Jakarta')::date;
  v_claim uuid;
  v_seed jsonb;
  v_outcomes jsonb;
  v_count integer;
  v_conversation uuid;
  v_status text;
begin
  if p_secret is null or p_secret !~ '^[0-9a-f]{64}$' then
    return jsonb_build_object('status','UNAUTHORIZED');
  end if;
  select owner_id into o from public.nxa_daily_marketing_config
  where singleton and enabled and secret_hash=extensions.digest(p_secret,'sha256');
  if o is null then return jsonb_build_object('status','UNAUTHORIZED'); end if;
  if not exists (select 1 from public.ujang_settings where owner_id=o and emergency_stopped is false)
    or not exists (select 1 from public.ujang_connector_runtime_controls where owner_id=o and master_stop is false) then
    return jsonb_build_object('status','STOP_OR_UNKNOWN');
  end if;

  if p_action='claim' then
    insert into public.nxa_daily_marketing_runs(owner_id,run_day,claim_id,status)
    values(o,d,gen_random_uuid(),'RUNNING')
    on conflict(owner_id,run_day) do update
       set claim_id=excluded.claim_id,started_at=clock_timestamp()
       where nxa_daily_marketing_runs.status='RUNNING'
         and nxa_daily_marketing_runs.started_at < clock_timestamp()-interval '3 minutes'
    returning claim_id into v_claim;
    if v_claim is null then return jsonb_build_object('status','ALREADY_CLAIMED','day',d); end if;

    select count(*) into v_count from public.ujang_projects p
    where p.owner_id=o and p.status='ACTIVE' and p.is_product_offer
      and concat_ws(' ',p.title,p.product_name) !~* '(^|[^a-z0-9])(kas(ir)?|pos|hrd|asnet|addr|adi[ ._-]+sanggoro|reimbursement|payslips?|employees)([^a-z0-9]|$)';

    select jsonb_build_object(
      'id',r.id,'region',r.region,
      'product',jsonb_build_object('name',coalesce(nullif(btrim(p.product_name),''),p.title),
        'pricing',p.pricing_summary,'selling_price_idr',p.selling_price_idr,'cta',p.cta_link,
        'margin_status',case when p.profit_check_passed then 'CATALOG_PROFIT_CHECK_PASSED' else 'UNVERIFIED' end),
      'segments',(select jsonb_agg(item->>'segment' order by position)
        from jsonb_array_elements(r.report->'segments') with ordinality as x(item,position))
    ) into v_seed
    from public.ujang_market_research_runs r join public.ujang_projects p on p.id=r.product_id and p.owner_id=r.owner_id
    where r.owner_id=o and p.status='ACTIVE' and p.is_product_offer
      and concat_ws(' ',p.title,p.product_name) !~* '(^|[^a-z0-9])(kas(ir)?|pos|hrd|asnet|addr|adi[ ._-]+sanggoro|reimbursement|payslips?|employees)([^a-z0-9]|$)'
      and jsonb_typeof(r.report->'segments')='array'
    order by r.created_at desc limit 1;

    if v_seed is not null then
      select jsonb_agg(jsonb_build_object('channel',channel,'qualified',qualified,'demos',demos,'sales',sales))
      into v_outcomes from public.ujang_campaign_outcomes where owner_id=o and research_id=(v_seed->>'id')::uuid;
    end if;
    return jsonb_build_object('status','CLAIMED','claim_id',v_claim,'day',d,'eligible_products',v_count,'seed',v_seed,'outcomes',coalesce(v_outcomes,'[]'::jsonb));
  end if;

  v_status := p_report->>'status';
  if p_action is distinct from 'finish' or p_claim_id is null or
    v_status is null or v_status not in ('NEEDS_PRODUCT','NEEDS_RESEARCH','RESEARCHED','INSUFFICIENT_EVIDENCE','FAILED')
    or p_message is null or char_length(p_message) not between 1 and 9000 or pg_column_size(p_report)>90000 then
    return jsonb_build_object('status','INVALID_REQUEST');
  end if;

  update public.nxa_daily_marketing_runs set status=v_status, report=p_report, finished_at=clock_timestamp()
  where owner_id=o and run_day=d and status='RUNNING' and claim_id=p_claim_id;
  if not found then return jsonb_build_object('status','STALE_CLAIM'); end if;

  select conversation_id into v_conversation from public.ujang_messages
    where owner_id=o and workflow_stage='AUTO_NOTIFY' order by created_at desc limit 1;
  if v_conversation is null then
    insert into public.ujang_conversations(owner_id,title)
    values(o,'Laporan Otomatis NXA') returning id into v_conversation;
  end if;
  insert into public.ujang_messages(owner_id,conversation_id,role,content,workflow_stage,stage_status,idempotency_key)
  values(o,v_conversation,'assistant',p_message,'AUTO_NOTIFY',
    case when v_status='FAILED' then 'FAILED' when v_status in ('NEEDS_PRODUCT','NEEDS_RESEARCH') then 'BLOCKED' else 'COMPLETED' end,
    'nxa_daily_marketing:'||d::text)
  on conflict(owner_id,idempotency_key) do nothing;
  return jsonb_build_object('status','REPORTED','day',d,'result',v_status);
end;
$$;

revoke all on function public.nxa_daily_marketing_tick(text,text,uuid,jsonb,text) from public, anon, authenticated;
grant execute on function public.nxa_daily_marketing_tick(text,text,uuid,jsonb,text) to anon;

commit;
