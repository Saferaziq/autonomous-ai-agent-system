do $$
begin
  if not exists(select 1 from pg_roles where rolname='anon') then create role anon; end if;
  if not exists(select 1 from pg_roles where rolname='authenticated') then create role authenticated; end if;
end $$;
create schema auth;
create function auth.uid() returns uuid language sql stable as $$
  select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid
$$;
grant usage on schema auth to anon, authenticated;

create table public.ujang_secrets_vault(owner_id uuid,secret_key text,encrypted_value text,iv_hex text,auth_tag_hex text);
create table public.ujang_projects(id int,owner_id uuid,is_product_offer boolean,status text);
create table public.ujang_marketing_profiles(product_id int,owner_id uuid,enabled boolean,public_name text,public_pricing text,public_cta text);
create table public.ujang_social_accounts(id int,owner_id uuid,provider text,external_account_id text);
create table public.ujang_social_conversations(id int,owner_id uuid,social_account_id int,provider text,contact_external_id text,external_conversation_id text);
create table public.ujang_social_messages(id int,owner_id uuid,conversation_id int,provider text,message_type text,direction text,sent_at timestamptz,body text,metadata jsonb default '{}');

create function public.ujang_claim_instagram_auto_reply(p_key text,p_event jsonb) returns jsonb language sql as $$
  select case
    when p_key is distinct from 'fixture-key' then '{"ok":false,"status":"FORBIDDEN"}'::jsonb
    when p_event->>'mid'='stopped' then '{"ok":false,"status":"STOPPED"}'::jsonb
    when p_event->>'mid'='duplicate' then '{"ok":true,"inserted":0,"duplicates":1}'::jsonb
    else '{"ok":true,"inserted":1,"credential":{"encrypted_value":"fixture-ig"},"products":[{"name":"Unapproved"}]}'::jsonb end
$$;
create function public.ujang_claim_instagram_comment_reply(p_key text,p_event jsonb) returns jsonb language sql as $$
  select public.ujang_claim_instagram_auto_reply(p_key,p_event)
$$;

do $$
declare
  own constant uuid := 'fa2c2a90-46b7-4633-bd89-6571aa6f9e37';
  foreign_owner constant uuid := '11111111-1111-4111-8111-111111111111';
begin
  insert into public.ujang_secrets_vault values(own,'GEMINI_API_KEY','fixture-model','fixture-iv','fixture-tag');
  insert into public.ujang_projects values
    (1,own,true,'ACTIVE'),(2,own,true,'ACTIVE'),(3,own,true,'ARCHIVED'),(4,foreign_owner,true,'ACTIVE');
  insert into public.ujang_marketing_profiles values
    (1,own,true,'NexaFlow Kasir','Rp500.000 per bulan','https://example.com/kasir'),
    (2,own,false,'Disabled',null,null),(3,own,true,'Archived',null,null),(4,foreign_owner,true,'Foreign',null,null);
  insert into public.ujang_social_accounts values
    (1,own,'INSTAGRAM','17841418442364963'),(2,own,'INSTAGRAM','999999');
  insert into public.ujang_social_conversations values
    (1,own,1,'INSTAGRAM','10001','ig-peer:10001'),
    (2,own,1,'INSTAGRAM','10002','ig-peer:10002'),
    (3,own,2,'INSTAGRAM','10001','ig-peer:10001');
  insert into public.ujang_social_messages values
    (1,own,1,'INSTAGRAM','TEXT','INBOUND',now()-interval '10 minutes','NexaFlow Kasir',default),
    (2,own,2,'INSTAGRAM','TEXT','INBOUND',now()-interval '10 minutes','Another contact',default),
    (3,own,3,'INSTAGRAM','TEXT','INBOUND',now()-interval '10 minutes','Another account',default),
    (4,own,1,'INSTAGRAM','TEXT','INBOUND',now()-interval '48 hours','Old text',default),
    (5,own,1,'INSTAGRAM','TEXT','INBOUND',now()-interval '9 minutes','Removed text','{"removed_on_meta":true}'),
    (6,own,1,'INSTAGRAM','TEXT','INBOUND',now()+interval '1 hour','Text after current event',default);
end $$;

\ir ../supabase/migrations/20261220092914_nxa_instagram_product_reply_context.sql

begin;
set local role anon;
do $$
declare
  event jsonb := jsonb_build_object('account_id','17841418442364963','peer','10001','mid','new',
    'timestamp',floor(extract(epoch from now()-interval '1 minute')*1000)::bigint::text);
  result jsonb;
begin
  result:=public.nxa_claim_instagram_product_reply('wrong',event,'dm');
  if result->>'status' is distinct from 'FORBIDDEN' or result ? 'history' or result ? 'products' then
    raise exception 'Unauthorized context disclosure';
  end if;
  result:=public.nxa_claim_instagram_product_reply('fixture-key',jsonb_set(event,'{mid}','"duplicate"'),'dm');
  if result->>'duplicates' is distinct from '1' or result ? 'products' then raise exception 'Duplicate claim should stop'; end if;
  result:=public.nxa_claim_instagram_product_reply('fixture-key',jsonb_set(event,'{mid}','"stopped"'),'dm');
  if result->>'status' is distinct from 'STOPPED' or result ? 'products' then raise exception 'STOP should close context'; end if;
  result:=public.nxa_claim_instagram_product_reply('fixture-key',event,'dm');
  if jsonb_array_length(result->'products') is distinct from 1 or result#>>'{products,0,name}' is distinct from 'NexaFlow Kasir'
    or result->'history' is distinct from '["NexaFlow Kasir"]'::jsonb
    or result#>>'{model_credential,encrypted_value}' is distinct from 'fixture-model'
  then raise exception 'Wrong approved product, model, or conversation scope'; end if;
  result:=public.nxa_claim_instagram_product_reply('fixture-key',event,'comment');
  if result->'history' is distinct from '[]'::jsonb then raise exception 'Public replies cannot read DM history'; end if;
  if has_function_privilege('authenticated','public.nxa_claim_instagram_product_reply(text,jsonb,text)','EXECUTE') then
    raise exception 'Invalid grants';
  end if;
end $$;
rollback;
