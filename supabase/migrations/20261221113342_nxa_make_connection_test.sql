create table public.nxa_make_connection_tests (
  owner_id uuid primary key references auth.users(id) on delete cascade,
  key_hash text not null unique check (key_hash ~ '^[a-f0-9]{64}$'),
  job_id uuid not null default gen_random_uuid(),
  enabled boolean not null default false,
  claimed_at timestamptz,
  completed_at timestamptz,
  check (completed_at is null or claimed_at is not null)
);

alter table public.nxa_make_connection_tests enable row level security;
revoke all on public.nxa_make_connection_tests from public, anon, authenticated, service_role;
grant select, update on public.nxa_make_connection_tests to service_role;

create function public.nxa_make_connection_test(p_key_hash text, p_action text, p_job_id uuid)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  link public.nxa_make_connection_tests%rowtype;
begin
  select * into link
  from public.nxa_make_connection_tests
  where key_hash = p_key_hash and enabled
  for update;

  if not found then
    return jsonb_build_object('status', 'UNAUTHORIZED');
  end if;

  if p_action = 'ping' then
    return jsonb_build_object('status', case when link.completed_at is null then 'READY' else 'VERIFIED' end);
  end if;

  if p_action = 'claim' then
    if not exists (
      select 1
      from public.ujang_connector_runtime_controls controls
      join public.ujang_settings settings using (owner_id)
      where controls.owner_id = link.owner_id
        and controls.master_stop is false
        and settings.emergency_stopped is false
    ) then
      return jsonb_build_object('status', 'LOCKED');
    end if;

    if link.completed_at is not null then
      return jsonb_build_object('status', 'VERIFIED', 'job_id', link.job_id);
    end if;
    update public.nxa_make_connection_tests set claimed_at = now()
    where owner_id = link.owner_id and claimed_at is null;
    return jsonb_build_object('status', 'CLAIMED', 'job_id', link.job_id);
  end if;

  if p_action = 'complete' and link.claimed_at is not null and link.job_id = p_job_id then
    update public.nxa_make_connection_tests set completed_at = now()
    where owner_id = link.owner_id and completed_at is null;
    return jsonb_build_object('status', 'VERIFIED', 'job_id', link.job_id);
  end if;

  return jsonb_build_object('status', 'NOT_CLAIMED');
end;
$$;

revoke all on function public.nxa_make_connection_test(text, text, uuid) from public, anon, authenticated;
grant execute on function public.nxa_make_connection_test(text, text, uuid) to service_role;
