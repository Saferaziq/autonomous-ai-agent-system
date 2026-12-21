alter table public.nxa_make_connection_tests
  add column draft_key_hash text unique
    check (draft_key_hash ~ '^[a-f0-9]{64}$' and draft_key_hash <> key_hash);

create table public.nxa_make_content_jobs (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  product_id uuid not null,
  research_id uuid,
  channel text not null check (channel in ('instagram','facebook','tiktok','telegram','linkedin')),
  product_name text not null,
  segment text not null,
  evidence text not null check (evidence in ('RESEARCH_HYPOTHESIS','CATALOG_ONLY')),
  caption text not null check (length(caption) between 1 and 1800),
  status text not null default 'QUEUED' check (status in ('QUEUED','CLAIMED','PREPARED','CANCELLED')),
  created_at timestamptz not null default now(),
  lease_id uuid,
  lease_until timestamptz,
  completed_at timestamptz,
  unique (owner_id, product_id, channel, caption)
);

alter table public.nxa_make_content_jobs enable row level security;
revoke all on public.nxa_make_content_jobs from public, anon, authenticated, service_role;
grant select, update on public.nxa_make_content_jobs to service_role;
create index nxa_make_content_claim_idx
  on public.nxa_make_content_jobs(owner_id, status, created_at);

create function public.nxa_make_content_owner(p_action text, p_product text, p_channel text)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  actor uuid := auth.uid();
  profile public.ujang_marketing_profiles%rowtype;
  job public.nxa_make_content_jobs%rowtype;
  research public.ujang_market_research_runs%rowtype;
  audience text;
  evidence_type text := 'CATALOG_ONLY';
  angle integer;
  draft text;
  cta text;
begin
  if actor is null or not exists (
    select 1 from public.nxa_make_connection_tests
    where owner_id = actor and enabled and completed_at is not null
  ) then
    return jsonb_build_object('status','NEEDS_MAKE_CONNECTION');
  end if;

  if p_action = 'status' then
    select * into job from public.nxa_make_content_jobs where owner_id = actor
    order by created_at desc, id desc limit 1;
    return jsonb_build_object('status', coalesce(job.status,'EMPTY'), 'job_id',job.id,
      'product',job.product_name,'channel',job.channel,'completed_at',job.completed_at);
  end if;

  if p_action is distinct from 'enqueue' or p_channel is null
      or p_channel not in ('instagram','facebook','tiktok','telegram','linkedin')
      or p_product is null or length(trim(p_product)) not between 2 and 140 then
    return jsonb_build_object('status','INVALID_ARGUMENTS');
  end if;

  perform 1 from public.ujang_settings settings
  join public.ujang_connector_runtime_controls controls using (owner_id)
  where settings.owner_id = actor and settings.emergency_stopped is false
    and controls.master_stop is false for share of settings, controls;
  if not found then return jsonb_build_object('status','LOCKED'); end if;
  perform pg_advisory_xact_lock(hashtextextended('nxa_make_content:' || actor::text, 0));

  if lower(trim(p_product)) <> 'bergiliran' and (
    select count(*) from public.ujang_marketing_profiles candidate
    join public.ujang_projects project on project.id=candidate.product_id and project.owner_id=candidate.owner_id
    where candidate.owner_id=actor and candidate.enabled and project.is_product_offer and project.status='ACTIVE'
      and (candidate.product_id::text=lower(trim(p_product)) or lower(trim(candidate.public_name))=lower(trim(p_product)))
  ) <> 1 then
    return jsonb_build_object('status','NEEDS_PRODUCT');
  end if;

  select candidate.* into profile from public.ujang_marketing_profiles candidate
  join public.ujang_projects project on project.id=candidate.product_id and project.owner_id=candidate.owner_id
  left join lateral (
    select max(previous.created_at) as last_job from public.nxa_make_content_jobs previous
    where previous.owner_id=actor and previous.product_id=candidate.product_id and previous.channel=p_channel
  ) latest on true
  where candidate.owner_id=actor and candidate.enabled and project.is_product_offer and project.status='ACTIVE'
    and (lower(trim(p_product))='bergiliran' or candidate.product_id::text=lower(trim(p_product))
      or lower(trim(candidate.public_name))=lower(trim(p_product)))
  order by latest.last_job nulls first, candidate.product_id limit 1;
  if not found then return jsonb_build_object('status','NEEDS_PRODUCT'); end if;

  select * into job from public.nxa_make_content_jobs
    where owner_id=actor and channel=p_channel and product_id=profile.product_id
      and status in ('QUEUED','CLAIMED') order by created_at limit 1;
  if found then
    return jsonb_build_object('status','ALREADY_QUEUED','job_id',job.id,'product',job.product_name,'channel',job.channel);
  end if;
  if not exists (select 1 from public.nxa_make_connection_tests where owner_id=actor and draft_key_hash is not null) then
    return jsonb_build_object('status','NEEDS_MAKE_WORKER');
  end if;

  select * into research from public.ujang_market_research_runs
    where owner_id=actor and product_id=profile.product_id and report->>'status'='RESEARCH_SAVED'
      and jsonb_typeof(report->'segments')='array'
    order by created_at desc limit 1;
  if found then
    select segment->>'segment' into audience
    from jsonb_array_elements(research.report->'segments') as segment
    where segment->>'evidence_status'='HYPOTHESIS_WITH_SOURCES'
      and (segment->>'segment')=any(profile.segments)
    limit 1;
    if audience is not null then evidence_type := 'RESEARCH_HYPOTHESIS'; end if;
  end if;

  select count(*)::integer into angle from public.nxa_make_content_jobs
    where owner_id=actor and product_id=profile.product_id and channel=p_channel;
  audience := coalesce(audience, profile.segments[1 + angle % cardinality(profile.segments)]);
  cta := case when profile.public_cta ~* '^https://(nexaflowkasir\.it\.com|nexaflow-kas\.vercel\.app|wa\.me)(/|$)'
    then profile.public_cta else null end;
  draft := case angle % 3
    when 0 then 'Proses mana yang paling sering menyita waktu tim Anda?'
    when 1 then 'Kalau pekerjaan menumpuk, langkah mana yang paling sulit dipantau?'
    else 'Penasaran seperti apa alurnya sebelum memutuskan mencoba?'
  end || E'\n\n' || 'Untuk ' || audience || ', lihat demo ' || profile.public_name ||
    ' dan cocokkan alurnya dengan kebutuhan tim Anda.' || E'\n\n' ||
    case p_channel
      when 'instagram' then 'Tulis “mau demo” di komentar.'
      when 'tiktok' then 'Komentar “mau demo” untuk melihat contoh alurnya.'
      when 'telegram' then 'Gunakan kontak resmi untuk meminta demo.'
      else 'Hubungi NexaFlow Digital Solution untuk meminta demo.'
    end || coalesce(E'\n' || cta,'');

  insert into public.nxa_make_content_jobs
    (owner_id, product_id, research_id, channel, product_name, segment, evidence, caption)
    values (actor, profile.product_id, case when evidence_type='RESEARCH_HYPOTHESIS' then research.id end,
      p_channel, profile.public_name, audience, evidence_type, draft)
    on conflict (owner_id, product_id, channel, caption) do nothing returning * into job;
  if not found then
    return jsonb_build_object('status','DUPLICATE_CONTENT');
  end if;
  return jsonb_build_object('status','QUEUED','job_id',job.id,'product',job.product_name,'channel',job.channel);
end;
$$;
revoke all on function public.nxa_make_content_owner(text,text,text) from public, anon, authenticated;
grant execute on function public.nxa_make_content_owner(text,text,text) to authenticated;

create function public.nxa_make_content_worker(p_key_hash text, p_action text, p_job_id uuid, p_lease_id uuid)
returns jsonb
language plpgsql security invoker set search_path = ''
as $$
declare
  actor uuid;
  job public.nxa_make_content_jobs%rowtype;
begin
  select owner_id into actor from public.nxa_make_connection_tests
   where enabled and completed_at is not null and draft_key_hash=p_key_hash;
  if not found then return jsonb_build_object('status','UNAUTHORIZED'); end if;

  if p_action='claim_content' then
    perform 1 from public.ujang_settings settings
    join public.ujang_connector_runtime_controls controls using (owner_id)
    where settings.owner_id=actor and settings.emergency_stopped is false
      and controls.master_stop is false for share of settings, controls;
    if not found then return jsonb_build_object('status','LOCKED'); end if;

    select queued.* into job from public.nxa_make_content_jobs queued
    join public.ujang_marketing_profiles profile on profile.owner_id=queued.owner_id and profile.product_id=queued.product_id
    join public.ujang_projects project on project.owner_id=queued.owner_id and project.id=queued.product_id
    where queued.owner_id=actor and profile.enabled and project.is_product_offer and project.status='ACTIVE'
      and (queued.status='QUEUED' or (queued.status='CLAIMED' and queued.lease_until<now()))
    order by queued.created_at, queued.id limit 1 for update of queued skip locked;
    if not found then return jsonb_build_object('status','EMPTY'); end if;
    update public.nxa_make_content_jobs set status='CLAIMED',lease_id=gen_random_uuid(),lease_until=now()+interval '5 minutes'
      where id=job.id returning * into job;
    return jsonb_build_object('status','CLAIMED','job_id',job.id,'lease_id',job.lease_id,
      'product',job.product_name,'channel',job.channel,'segment',job.segment,'evidence',job.evidence,'caption',job.caption);
  end if;

  if p_action is distinct from 'complete_content' then return jsonb_build_object('status','NOT_CLAIMED'); end if;
  if p_job_id is null and p_lease_id is null then return jsonb_build_object('status','EMPTY'); end if;
  select * into job from public.nxa_make_content_jobs
    where id=p_job_id and owner_id=actor and lease_id=p_lease_id for update;
  if not found or (job.status<>'PREPARED' and (job.status<>'CLAIMED' or job.lease_until<=now())) then
    return jsonb_build_object('status','NOT_CLAIMED');
  end if;
  if job.status='CLAIMED' then
    update public.nxa_make_content_jobs set status='PREPARED',completed_at=now() where id=job.id;
    perform public.nxa_emit_auto_chat(actor,'make:content:'||job.id::text,'COMPLETED',
      'Draf konten selesai diproses Make · '||job.product_name||' · '||job.channel||
      E'\nID: '||job.id::text||E'\nTarget: '||job.segment||E'\n\n'||job.caption||
      E'\n\nStatus publikasi: menunggu peninjauan dan izin kanal.');
  end if;
  return jsonb_build_object('status','PREPARED','job_id',job.id);
end;
$$;
revoke all on function public.nxa_make_content_worker(text,text,uuid,uuid) from public, anon, authenticated;
grant execute on function public.nxa_make_content_worker(text,text,uuid,uuid) to service_role;
grant execute on function public.nxa_emit_auto_chat(uuid,text,text,text) to service_role;
