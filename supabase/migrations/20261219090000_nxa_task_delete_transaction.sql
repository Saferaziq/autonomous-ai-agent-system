begin;

create or replace function public.ujang_delete_task_transactional(p_task_id uuid)
returns jsonb
language plpgsql
security invoker
set search_path = pg_catalog
as $$
declare
  v_owner uuid := auth.uid();
  v_task public.ujang_tasks%rowtype;
  v_deleted_approvals integer;
begin
  if v_owner is distinct from 'fa2c2a90-46b7-4633-bd89-6571aa6f9e37'::uuid then
    return jsonb_build_object('status', 'OWNER_REQUIRED');
  end if;
  if not exists (select 1 from public.ujang_settings where owner_id=v_owner and emergency_stopped is false)
    or not exists (select 1 from public.ujang_connector_runtime_controls where owner_id=v_owner and master_stop is false) then
    return jsonb_build_object('status', 'STOP_OR_UNKNOWN');
  end if;

  select t.* into v_task from public.ujang_tasks t
  where t.owner_id=v_owner and t.id=p_task_id
  for update;
  if not found then return jsonb_build_object('status', 'NOT_FOUND'); end if;
  if v_task.lease_expires_at > clock_timestamp()
    or (v_task.locked_by is not null and v_task.lease_expires_at is null) then
    return jsonb_build_object('status', 'BLOCKED_ACTIVE_LEASE');
  end if;
  if exists (select 1 from public.ujang_tasks where owner_id=v_owner and parent_task_id=p_task_id) then
    return jsonb_build_object('status', 'BLOCKED_CHILD_TASKS');
  end if;
  if exists (select 1 from public.nxa_repo_commits where owner_id=v_owner and task_id=p_task_id)
    or exists (select 1 from public.nxa_managed_repos where owner_id=v_owner and task_id=p_task_id)
    or exists (select 1 from public.nxa_research_notes where owner_id=v_owner and task_id=p_task_id) then
    return jsonb_build_object('status', 'BLOCKED_REFERENCED_TASK');
  end if;

  delete from public.ujang_approvals where owner_id=v_owner and task_id=p_task_id;
  get diagnostics v_deleted_approvals = row_count;

  delete from public.ujang_tasks where owner_id=v_owner and id=p_task_id;
  if not found then raise exception 'TASK_DELETE_UNCONFIRMED'; end if;

  insert into public.ujang_audit_logs(owner_id, actor, event_type, detail, status)
  values(v_owner, 'AGENT_RUNTIME', 'RUNTIME_DELETE', 'Hapus ujang_tasks:' || p_task_id, 'EXECUTED');

  return jsonb_build_object('status','DELETED','task_id',p_task_id,
    'approvals_deleted',v_deleted_approvals,'audit_recorded',true);
end;
$$;

revoke all on function public.ujang_delete_task_transactional(uuid) from public, anon, authenticated;
grant execute on function public.ujang_delete_task_transactional(uuid) to authenticated;

commit;
