create or replace function ujang_ig_internal.claim_product_reply(
  p_key text,
  p_event jsonb,
  p_channel text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  owner_uuid constant uuid := 'fa2c2a90-46b7-4633-bd89-6571aa6f9e37';
  account constant text := '17841418442364963';
  source_id text;
  delivery_id text;
  stamp text := p_event->>'timestamp';
  received_at timestamptz;
  receipt jsonb;
  delivery public.ujang_social_events%rowtype;
  account_id uuid;
  attempts integer := 0;
  credential jsonb;
  model jsonb;
  catalogue jsonb;
  recent_history jsonb := '[]'::jsonb;
  peer text := p_event->>'peer';
begin
  if auth.uid() is not null
     or p_event->>'account_id' is distinct from account
     or coalesce(stamp,'') !~ '^[0-9]{13}$'
     or p_channel not in ('comment','dm') then
    return jsonb_build_object('ok',false,'status','INVALID_EVENT');
  end if;

  received_at := to_timestamp(stamp::numeric / 1000);
  if received_at > clock_timestamp() or received_at <= clock_timestamp() - interval '24 hours' then
    return jsonb_build_object('ok',false,'status','EVENT_OUTSIDE_REPLY_WINDOW');
  end if;

  if p_channel = 'comment' then
    source_id := p_event->'payload'->>'comment_id';
    if p_event->>'kind' is distinct from 'comments' or coalesce(source_id,'') !~ '^[0-9]{1,32}$' then
      return jsonb_build_object('ok',false,'status','INVALID_EVENT');
    end if;
    receipt := ujang_ig_internal.ingest_activity(p_key,jsonb_build_array(p_event));
  else
    source_id := p_event->>'mid';
    if p_event->>'direction' is distinct from 'INBOUND'
       or p_event->>'attachment' is distinct from 'false'
       or coalesce(source_id,'') !~ '^[A-Za-z0-9_:.=+/-]{1,512}$' then
      return jsonb_build_object('ok',false,'status','INVALID_EVENT');
    end if;
    receipt := ujang_ig_internal.ingest(p_key,jsonb_build_array(p_event));
  end if;

  if receipt->>'ok' is distinct from 'true' then
    return receipt;
  end if;

  select id into account_id
  from public.ujang_social_accounts
  where owner_id=owner_uuid and provider='INSTAGRAM' and external_account_id=account
  limit 1;
  if account_id is null then
    return jsonb_build_object('ok',false,'status','ACCOUNT_NOT_READY');
  end if;

  delivery_id := 'ig-reply:' || encode(extensions.digest(p_channel||':'||source_id,'sha256'),'hex');
  select * into delivery
  from public.ujang_social_events
  where owner_id=owner_uuid and provider='INSTAGRAM' and external_event_id=delivery_id
  for update;

  if found then
    if coalesce(delivery.sanitized_payload->>'attempt_count','') ~ '^[0-9]+$' then
      attempts := (delivery.sanitized_payload->>'attempt_count')::integer;
    end if;
    if delivery.processing_status in ('REPLY_SENT','REPLY_FAILED_PERMANENT','REPLY_SKIPPED') then
      return jsonb_build_object('ok',true,'inserted',0,'duplicates',1,'status',delivery.processing_status);
    end if;
    if attempts >= 3 then
      update public.ujang_social_events
      set processing_status='REPLY_FAILED_PERMANENT',error_code='RETRY_LIMIT_REACHED',processed_at=now()
      where id=delivery.id;
      return jsonb_build_object('ok',true,'inserted',0,'duplicates',1,'status','RETRY_LIMIT_REACHED');
    end if;
    if delivery.processing_status='REPLY_PENDING' and delivery.processed_at > now()-interval '30 seconds' then
      return jsonb_build_object('ok',false,'status','RETRY_LATER');
    end if;
    if delivery.processing_status='REPLY_FAILED_RETRYABLE'
       and coalesce(delivery.sanitized_payload->>'next_retry_at','') ~ '^20[0-9]{2}-'
       and (delivery.sanitized_payload->>'next_retry_at')::timestamptz > now() then
      return jsonb_build_object('ok',false,'status','RETRY_LATER');
    end if;
    attempts := attempts + 1;
    update public.ujang_social_events
    set processing_status='REPLY_PENDING',error_code=null,processed_at=now(),
        sanitized_payload=delivery.sanitized_payload
          || jsonb_build_object('attempt_count',attempts,'last_attempt_at',now())
          - 'next_retry_at'
    where id=delivery.id;
  else
    attempts := 1;
    insert into public.ujang_social_events(
      owner_id,provider,social_account_id,external_event_id,event_type,processing_status,
      sanitized_payload,processed_at
    ) values (
      owner_uuid,'INSTAGRAM',account_id,delivery_id,
      case when p_channel='comment' then 'INSTAGRAM_AUTO_COMMENT_REPLY' else 'INSTAGRAM_AUTO_DM_REPLY' end,
      'REPLY_PENDING',
      jsonb_build_object('channel',p_channel,'source_id',source_id,'attempt_count',attempts,'last_attempt_at',now()),
      now()
    ) on conflict(owner_id,provider,external_event_id) do nothing
    returning * into delivery;
    if not found then
      return jsonb_build_object('ok',false,'status','RETRY_LATER');
    end if;
  end if;

  select jsonb_build_object('encrypted_value',v.encrypted_value,'iv_hex',v.iv_hex,'auth_tag_hex',v.auth_tag_hex)
  into credential
  from public.ujang_secrets_vault v
  where v.owner_id=owner_uuid and v.secret_key='NXA_SOCIAL_INSTAGRAM'
  limit 1;

  select jsonb_build_object('encrypted_value',v.encrypted_value,'iv_hex',v.iv_hex,'auth_tag_hex',v.auth_tag_hex)
  into model
  from public.ujang_secrets_vault v
  where v.owner_id=owner_uuid and v.secret_key='GEMINI_API_KEY'
  limit 1;

  select coalesce(jsonb_agg(p order by p.name),'[]'::jsonb)
  into catalogue
  from (
    select left(m.public_name,140) as name,left(m.public_pricing,260) as price,left(m.public_cta,400) as cta
    from public.ujang_marketing_profiles m
    join public.ujang_projects j on j.owner_id=m.owner_id and j.id=m.product_id
    where m.owner_id=owner_uuid and m.enabled and j.is_product_offer and j.status='ACTIVE'
    order by m.public_name,m.product_id
    limit 30
  ) p;

  if p_channel='dm' and coalesce(peer,'') ~ '^[0-9]{1,32}$' and peer<>account then
    select coalesce(jsonb_agg(h.body order by h.sent_at desc,h.id desc),'[]'::jsonb)
    into recent_history
    from (
      select left(m.body,360) as body,m.sent_at,m.id
      from public.ujang_social_messages m
      join public.ujang_social_conversations c on c.id=m.conversation_id and c.owner_id=m.owner_id
      join public.ujang_social_accounts a on a.id=c.social_account_id and a.owner_id=c.owner_id
      where m.owner_id=owner_uuid and m.provider='INSTAGRAM' and m.message_type='TEXT'
        and c.provider='INSTAGRAM' and c.contact_external_id=peer and c.external_conversation_id='ig-peer:'||peer
        and a.provider='INSTAGRAM' and a.external_account_id=account
        and m.sent_at<received_at and m.sent_at>=received_at-interval '24 hours'
        and m.direction in ('INBOUND','OUTBOUND') and coalesce(m.metadata->>'removed_on_meta','false')<>'true'
        and nullif(btrim(m.body),'') is not null
      order by m.sent_at desc,m.id desc
      limit 6
    ) h;
  end if;

  return jsonb_build_object(
    'ok',true,'inserted',1,'duplicates',0,'status','REPLY_PENDING',
    'delivery_event_id',delivery_id,'credential',credential,'model_credential',model,
    'products',catalogue,'history',recent_history
  );
end;
$$;

create or replace function ujang_ig_internal.record_reply_result(
  p_key text,
  p_channel text,
  p_source_id text,
  p_status text,
  p_message_id text,
  p_error_code text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  owner_uuid constant uuid := 'fa2c2a90-46b7-4633-bd89-6571aa6f9e37';
  expected_hash constant text := '7583311d6712731da954ff78da2900ef068bdec8a098892bb859e3b5d48b83c0';
  delivery_id text;
  mapped_status text;
  changed integer;
begin
  if auth.uid() is not null or p_key is null or length(p_key)<>64
     or encode(extensions.digest(p_key,'sha256'),'hex')<>expected_hash
     or p_channel not in ('comment','dm')
     or coalesce(p_source_id,'') !~ '^[A-Za-z0-9_:.=+/-]{1,512}$'
     or p_status not in ('SENT','FAILED_RETRYABLE','FAILED_PERMANENT','SKIPPED')
     or (p_message_id is not null and p_message_id !~ '^[A-Za-z0-9_:.=+/-]{1,512}$')
     or (p_error_code is not null and p_error_code !~ '^[A-Z0-9_]{1,80}$') then
    return jsonb_build_object('ok',false,'status','INVALID_RESULT');
  end if;

  mapped_status := case p_status
    when 'SENT' then 'REPLY_SENT'
    when 'FAILED_RETRYABLE' then 'REPLY_FAILED_RETRYABLE'
    when 'FAILED_PERMANENT' then 'REPLY_FAILED_PERMANENT'
    else 'REPLY_SKIPPED'
  end;
  delivery_id := 'ig-reply:' || encode(extensions.digest(p_channel||':'||p_source_id,'sha256'),'hex');

  update public.ujang_social_events
  set processing_status=mapped_status,
      error_code=case when p_status='SENT' then null else p_error_code end,
      processed_at=now(),
      sanitized_payload=sanitized_payload || jsonb_strip_nulls(jsonb_build_object(
        'provider_message_id',p_message_id,
        'last_result_at',now(),
        'next_retry_at',case when p_status='FAILED_RETRYABLE' then now()+interval '30 seconds' end
      ))
  where owner_id=owner_uuid and provider='INSTAGRAM' and external_event_id=delivery_id
    and processing_status='REPLY_PENDING';
  get diagnostics changed = row_count;
  if changed<>1 then
    return jsonb_build_object('ok',false,'status','RESULT_NOT_CLAIMED');
  end if;
  return jsonb_build_object('ok',true,'status',mapped_status,'delivery_event_id',delivery_id);
end;
$$;

revoke all on function ujang_ig_internal.claim_product_reply(text,jsonb,text) from public;
revoke all on function ujang_ig_internal.record_reply_result(text,text,text,text,text,text) from public;
grant usage on schema ujang_ig_internal to anon;
grant execute on function ujang_ig_internal.claim_product_reply(text,jsonb,text) to anon;
grant execute on function ujang_ig_internal.record_reply_result(text,text,text,text,text,text) to anon;

create or replace function public.nxa_claim_instagram_product_reply(
  p_key text,
  p_event jsonb,
  p_channel text
)
returns jsonb
language sql
security invoker
set search_path = ''
as $$
  select ujang_ig_internal.claim_product_reply(p_key,p_event,p_channel);
$$;

create or replace function public.nxa_record_instagram_reply_result(
  p_key text,
  p_channel text,
  p_source_id text,
  p_status text,
  p_message_id text,
  p_error_code text
)
returns jsonb
language sql
security invoker
set search_path = ''
as $$
  select ujang_ig_internal.record_reply_result(
    p_key,p_channel,p_source_id,p_status,p_message_id,p_error_code
  );
$$;

revoke all on function public.nxa_claim_instagram_product_reply(text,jsonb,text) from public,authenticated;
revoke all on function public.nxa_record_instagram_reply_result(text,text,text,text,text,text) from public,authenticated;
grant execute on function public.nxa_claim_instagram_product_reply(text,jsonb,text) to anon;
grant execute on function public.nxa_record_instagram_reply_result(text,text,text,text,text,text) to anon;

revoke execute on function public.ujang_claim_instagram_auto_reply(text,jsonb) from anon,authenticated;
revoke execute on function public.ujang_claim_instagram_comment_reply(text,jsonb) from anon,authenticated;


