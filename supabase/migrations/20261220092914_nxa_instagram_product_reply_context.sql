begin;

create function public.nxa_claim_instagram_product_reply(p_key text, p_event jsonb, p_channel text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  owner_uuid constant uuid := 'fa2c2a90-46b7-4633-bd89-6571aa6f9e37';
  account constant text := '17841418442364963';
  peer text := p_event->>'peer';
  stamp text := p_event->>'timestamp';
  received_at timestamptz;
  claim jsonb;
  model jsonb;
  catalogue jsonb;
  recent_history jsonb := '[]'::jsonb;
begin
  if auth.uid() is not null or p_event->>'account_id' is distinct from account
     or coalesce(stamp,'') !~ '^[0-9]{13}$' or p_channel is null or p_channel not in ('comment','dm') then
    return jsonb_build_object('ok',false,'status','INVALID_EVENT');
  end if;
  received_at := to_timestamp(stamp::numeric / 1000);
  if received_at > clock_timestamp() or received_at <= clock_timestamp() - interval '24 hours' then
    return jsonb_build_object('ok',false,'status','EVENT_OUTSIDE_REPLY_WINDOW');
  end if;

  -- The existing claim authenticates the webhook key, checks STOP, and deduplicates the event.
  if p_channel = 'comment' then
    claim := public.ujang_claim_instagram_comment_reply(p_key,p_event);
  else
    claim := public.ujang_claim_instagram_auto_reply(p_key,p_event);
  end if;
  if claim->>'ok' is distinct from 'true' or claim->>'inserted' is distinct from '1' then
    return claim;
  end if;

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

  if p_channel = 'dm' and coalesce(peer,'') ~ '^[0-9]{1,32}$' and peer <> account then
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
    'ok',true,'inserted',1,'duplicates',0,'credential',claim->'credential',
    'model_credential',coalesce(model,claim->'model_credential'),'products',catalogue,'history',recent_history
  );
end;
$$;

revoke all on function public.nxa_claim_instagram_product_reply(text,jsonb,text) from public, anon, authenticated;
grant execute on function public.nxa_claim_instagram_product_reply(text,jsonb,text) to anon;

commit;
