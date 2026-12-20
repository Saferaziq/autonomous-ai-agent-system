begin;

create table public.ujang_kasir_demo_pilot (
  owner_id uuid not null references auth.users(id) on delete cascade,
  visit_id uuid not null,
  channel text not null check (channel in ('direct','website','instagram','tiktok','telegram','email')),
  rate_key text not null check (rate_key ~ '^[0-9a-f]{64}$'),
  clicked_at timestamptz not null default now(),
  contact_email text,
  business text,
  requested_at timestamptz,
  stage text not null default 'CLICK' check (stage in ('CLICK','REQUESTED','QUALIFIED','DEMO','SOLD')),
  primary key (owner_id, visit_id),
  unique (owner_id, contact_email),
  check ((stage = 'CLICK' and contact_email is null and business is null and requested_at is null)
    or (stage <> 'CLICK' and contact_email is not null and business is not null and requested_at is not null))
);
create index ujang_kasir_demo_rate_idx on public.ujang_kasir_demo_pilot(owner_id, rate_key, clicked_at);
create index ujang_kasir_demo_requested_idx on public.ujang_kasir_demo_pilot(owner_id, requested_at desc)
  where requested_at is not null;

alter table public.ujang_kasir_demo_pilot enable row level security;
revoke all on public.ujang_kasir_demo_pilot from public, anon, authenticated;
grant select (owner_id,visit_id,channel,clicked_at,contact_email,business,requested_at,stage)
  on public.ujang_kasir_demo_pilot to authenticated;
grant update (stage) on public.ujang_kasir_demo_pilot to authenticated;
create policy kasir_demo_owner_read on public.ujang_kasir_demo_pilot for select to authenticated
  using (owner_id = (select auth.uid()));
create policy kasir_demo_owner_update on public.ujang_kasir_demo_pilot for update to authenticated
  using (owner_id = (select auth.uid()) and stage <> 'CLICK')
  with check (owner_id = (select auth.uid()) and stage in ('QUALIFIED','DEMO','SOLD'));

create view public.ujang_kasir_demo_metrics with (security_invoker = true) as
select owner_id, channel, count(*)::int as clicks,
  count(*) filter (where stage <> 'CLICK')::int as requests,
  count(*) filter (where stage in ('QUALIFIED','DEMO','SOLD'))::int as qualified,
  count(*) filter (where stage in ('DEMO','SOLD'))::int as demos,
  count(*) filter (where stage = 'SOLD')::int as sales
from public.ujang_kasir_demo_pilot group by owner_id, channel;
revoke all on public.ujang_kasir_demo_metrics from public, anon, authenticated;
grant select on public.ujang_kasir_demo_metrics to authenticated;

create function public.nxa_kasir_demo_capture(
  p_secret text, p_visit uuid, p_channel text, p_rate_key text,
  p_email text, p_business text
) returns text
language plpgsql security definer set search_path=pg_catalog as $$
declare
  v_owner uuid;
begin
  if p_secret is null or p_secret !~ '^[0-9a-f]{64}$' then return 'UNAUTHORIZED'; end if;
  select c.owner_id into v_owner from public.nxa_daily_marketing_config c
  where c.singleton and c.enabled and c.secret_hash = extensions.digest(p_secret, 'sha256')
    and exists (
      select 1 from public.ujang_marketing_profiles a join public.ujang_projects p
        on p.id=a.product_id and p.owner_id=a.owner_id
      where a.owner_id=c.owner_id and a.enabled and a.public_name='NexaFlow Kasir'
        and p.status='ACTIVE' and p.is_product_offer
    );
  if v_owner is null then return 'UNAUTHORIZED'; end if;
  if not exists (select 1 from public.ujang_settings where owner_id=v_owner and emergency_stopped is false)
    or not exists (select 1 from public.ujang_connector_runtime_controls where owner_id=v_owner and master_stop is false)
  then return 'PAUSED'; end if;

  if p_visit is null or p_channel is null or p_channel not in ('direct','website','instagram','tiktok','telegram','email')
    or p_rate_key is null or p_rate_key !~ '^[0-9a-f]{64}$'
    or (p_email is null) is distinct from (p_business is null)
    or (p_email is not null and (
      length(p_email) not between 5 and 254 or p_email <> lower(trim(p_email))
      or p_email !~ '^[^[:space:]@<>]+@[^[:space:]@<>]+[.][^[:space:]@<>]+$'
      or length(trim(p_business)) not between 2 and 100 or p_business ~ '[[:cntrl:]]'
    ))
  then return 'INVALID'; end if;

  perform pg_advisory_xact_lock(hashtextextended('nxa-kasir-demo:' || v_owner::text || p_rate_key, 0));
  if not exists (select 1 from public.ujang_kasir_demo_pilot where owner_id=v_owner and visit_id=p_visit) then
    if (select count(*) from public.ujang_kasir_demo_pilot
      where owner_id=v_owner and rate_key=p_rate_key and clicked_at>now()-interval '10 minutes') >= 20
      then return 'RATE_LIMITED';
    end if;
    insert into public.ujang_kasir_demo_pilot(owner_id,visit_id,channel,rate_key)
      values(v_owner,p_visit,p_channel,p_rate_key) on conflict (owner_id,visit_id) do nothing;
  end if;

  if p_email is not null then
    begin
      update public.ujang_kasir_demo_pilot
      set contact_email=p_email,business=trim(p_business),requested_at=now(),stage='REQUESTED'
      where owner_id=v_owner and visit_id=p_visit and stage='CLICK';
      if found then
        perform public.nxa_emit_auto_chat(v_owner,'kasir_demo:'||p_visit::text,'VERIFIED',
          'Permintaan demo NexaFlow Kasir masuk · sumber: '||p_channel||'. Lihat Peluang & Riset untuk detail dan tindak lanjut.');
      end if;
    exception when unique_violation then
      -- Repeat contact submissions are acknowledged without reporting existing leads.
      null;
    end;
  end if;
  return 'ACCEPTED';
end;
$$;
revoke all on function public.nxa_kasir_demo_capture(text,uuid,text,text,text,text) from public, anon, authenticated;
grant execute on function public.nxa_kasir_demo_capture(text,uuid,text,text,text,text) to anon;

commit;
