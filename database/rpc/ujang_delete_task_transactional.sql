-- Branch-only SQL artifact. NOT APPLIED to Supabase Production.
-- Transactional task deletion for the single-Owner UJANG runtime.
-- SECURITY INVOKER keeps the caller's table privileges and RLS policies in force.

create or replace function public.ujang_delete_task_transactional(p_task_id uuid)
returns jsonb
language plpgsql
security invoker
set search_path = pg_catalog, public
as $function$
declare
  v_owner_id uuid := auth.uid();
  v_owner_email text := lower(coalesce(auth.jwt() ->> 'email', ''));
  -- Must match DEFAULT_OWNER_UUID / DEFAULT_OWNER_EMAIL in api/_security.js.
  v_expected_owner_id constant uuid := 'fa2c2a90-46b7-4633-bd89-6571aa6f9e37';
  v_expected_owner_email constant text := 'dinamis.id.shop@gmail.com';
  v_status text;
  v_locked_by text;
  v_lease_expires_at timestamptz;
  v_approvals_deleted integer := 0;
  v_tasks_deleted integer := 0;
begin
  if v_owner_id is null then
    raise exception 'AUTHENTICATION_REQUIRED' using errcode = '42501';
  end if;

  -- Database-side Owner allowlist: API checks alone are not sufficient because
  -- this RPC is reachable through the authenticated PostgREST surface.
  if v_owner_id <> v_expected_owner_id or v_owner_email <> v_expected_owner_email then
    raise exception 'OWNER_AUTHORITY_REQUIRED' using errcode = '42501';
  end if;

  if p_task_id is null then
    raise exception 'TASK_ID_REQUIRED' using errcode = '22023';
  end if;

  select t.status, t.locked_by, t.lease_expires_at
    into v_status, v_locked_by, v_lease_expires_at
  from public.ujang_tasks as t
  where t.id = p_task_id
    and t.owner_id = v_owner_id
  for update;

  if not found then
    return jsonb_build_object('status', 'NOT_FOUND');
  end if;

  -- Never delete a task that still has child tasks. The FK is RESTRICT.
  if exists (
    select 1
    from public.ujang_tasks as child
    where child.parent_task_id = p_task_id
      and child.owner_id = v_owner_id
  ) then
    return jsonb_build_object('status', 'BLOCKED_CHILD_TASKS');
  end if;

  -- Fail closed if a worker still owns a live or indeterminate lease.
  if v_locked_by is not null
     and (v_lease_expires_at is null or v_lease_expires_at > statement_timestamp()) then
    return jsonb_build_object('status', 'BLOCKED_ACTIVE_LEASE');
  end if;

  delete from public.ujang_approvals as a
  where a.task_id = p_task_id
    and a.owner_id = v_owner_id;
  get diagnostics v_approvals_deleted = row_count;

  delete from public.ujang_tasks as t
  where t.id = p_task_id
    and t.owner_id = v_owner_id;
  get diagnostics v_tasks_deleted = row_count;

  if v_tasks_deleted <> 1 then
    raise exception 'TASK_DELETE_ROW_COUNT_MISMATCH' using errcode = '40001';
  end if;

  -- Audit is part of the same transaction: if this insert fails, deletion rolls back.
  insert into public.ujang_audit_logs (owner_id, actor, event_type, detail, status)
  values (
    v_owner_id,
    'OWNER',
    'TASK_DELETE_TRANSACTIONAL',
    'Task ' || p_task_id::text || ' deleted; approvals=' || v_approvals_deleted::text,
    'EXECUTED'
  );

  return jsonb_build_object(
    'status', 'DELETED',
    'task_id', p_task_id,
    'approvals_deleted', v_approvals_deleted,
    'audit_recorded', true
  );
end;
$function$;

-- This is an authenticated Owner operation. Never expose it to anon/PUBLIC.
revoke all on function public.ujang_delete_task_transactional(uuid) from public;
revoke all on function public.ujang_delete_task_transactional(uuid) from anon;
revoke all on function public.ujang_delete_task_transactional(uuid) from authenticated;
grant execute on function public.ujang_delete_task_transactional(uuid) to authenticated;
