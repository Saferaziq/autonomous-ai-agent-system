begin;
CREATE OR REPLACE FUNCTION public.nxa_daily_marketing_tick(p_secret text, p_action text, p_claim_id uuid DEFAULT NULL::uuid, p_report jsonb DEFAULT NULL::jsonb, p_message text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare
  o uuid;
  d date := (clock_timestamp() at time zone 'Asia/Jakarta')::date;
  v_claim uuid;
  v_seed jsonb;
  v_public_seeds jsonb;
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

  -- Only a current, owner-scoped cron claim may load this one encrypted vault item.
  -- No plaintext or other vault keys are available through this action.
  if p_action='analytics' then
    if p_claim_id is null or p_report is not null or p_message is not null or not exists (
      select 1 from public.nxa_daily_marketing_runs
      where owner_id=o and run_day=d and claim_id=p_claim_id and status='RUNNING'
        and started_at >= clock_timestamp()-interval '3 minutes'
    ) then return jsonb_build_object('status','STALE_CLAIM'); end if;
    return jsonb_build_object('status','ANALYTICS_READY','tiktok',(
      select jsonb_build_object('encrypted_value',encrypted_value,'iv_hex',iv_hex,'auth_tag_hex',auth_tag_hex)
      from public.ujang_secrets_vault
      where owner_id=o and secret_key='NXA_SOCIAL_TIKTOK'
    ));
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

    select jsonb_agg(jsonb_build_object(
      'id',coalesce(previous.id,gen_random_uuid()),
      'needs_seed',previous.id is null,
      'product_id',approved.product_id,'region',approved.region,'segments',to_jsonb(approved.segments),
      'product',jsonb_build_object('name',approved.public_name,'pricing',approved.public_pricing,
        'cta',approved.public_cta,'margin_status','UNVERIFIED','public_only',true),
      'outcomes',coalesce((
        select jsonb_agg(jsonb_build_object('channel',channel,'qualified',qualified,'demos',demos,'sales',sales))
        from public.ujang_campaign_outcomes where owner_id=o and research_id=previous.id
      ),'[]'::jsonb)
    ) order by approved.public_name) into v_public_seeds
    from (
      select a.* from public.ujang_marketing_profiles a
      join public.ujang_projects p on p.id=a.product_id and p.owner_id=a.owner_id
      where a.owner_id=o and a.enabled and p.status='ACTIVE' and p.is_product_offer
      order by a.public_name limit 2
    ) approved
    left join lateral (
      select r.id from public.ujang_market_research_runs r
      where r.owner_id=o and r.product_id=approved.product_id and r.region=approved.region
        and r.report->'product'->>'public_only'='true'
        and jsonb_typeof(r.report->'segments')='array'
        and (select array_agg(item->>'segment' order by item->>'segment')
             from jsonb_array_elements(r.report->'segments') item)
            = (select array_agg(segment order by segment) from unnest(approved.segments) segment)
      order by r.created_at desc limit 1
    ) previous on true;

    if v_public_seeds is not null then
      return jsonb_build_object('status','CLAIMED','claim_id',v_claim,'day',d,'public_seeds',v_public_seeds);
    end if;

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

  if v_status in ('RESEARCHED','INSUFFICIENT_EVIDENCE') and jsonb_typeof(p_report->'research_seeds')='array' then
    insert into public.ujang_market_research_runs(id,owner_id,product_id,request_id,region,report)
    select x.id,o,a.product_id,x.id,a.region,x.report
    from jsonb_to_recordset(p_report->'research_seeds') as x(id uuid,product_id uuid,report jsonb)
    join public.ujang_marketing_profiles a on a.owner_id=o and a.product_id=x.product_id and a.enabled
    join public.ujang_projects p on p.id=a.product_id and p.owner_id=o and p.status='ACTIVE' and p.is_product_offer
    where x.report->'product'->>'public_only'='true'
      and (select array_agg(item->>'segment' order by item->>'segment')
           from jsonb_array_elements(x.report->'segments') item)
          = (select array_agg(segment order by segment) from unnest(a.segments) segment)
    on conflict do nothing;
  end if;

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
$function$
;
revoke all on function public.nxa_daily_marketing_tick(text,text,uuid,jsonb,text) from public,anon,authenticated;
grant execute on function public.nxa_daily_marketing_tick(text,text,uuid,jsonb,text) to anon;
commit;
