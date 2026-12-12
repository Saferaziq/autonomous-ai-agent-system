-- UJANG only. Writer runs with caller permissions and RLS.
create function public.ujang_owner_memory_write(
 p_operation text, p_category text default null, p_content text default null, p_id uuid default null
) returns uuid language plpgsql security invoker set search_path='' as $$
declare
  actor uuid := auth.uid();
  message text := btrim(p_content);
  category_name text := btrim(p_category);
  receipt uuid;
begin
  if actor is null then raise exception 'OWNER_REQUIRED'; end if;
  perform 1 from public.ujang_settings s join public.ujang_connector_runtime_controls r using(owner_id)
    where s.owner_id=actor and s.emergency_stopped is false and r.master_stop is false for share of s,r;
  if not found then raise exception 'STOP_OR_UNKNOWN'; end if;
  if p_operation in ('record','learn') then
    if message is null or length(message) not between 1 and 4000
      or category_name is null or length(category_name) not between 1 and 100
      or (category_name||' '||message) ~* '(bearer[[:space:]]+|[0-9]{7,12}:[a-zA-Z0-9_-]{30,}|(password|secret|api[_ -]?key|access[_ -]?token)[[:space:]]*[:=])'
      then raise exception 'INVALID_MEMORY'; end if;
    perform pg_advisory_xact_lock(hashtextextended('ujang_memory:'||actor::text||':'||lower(message),0));
    select id into receipt from public.ujang_memory
      where owner_id=actor and company_id is null and tenant_id is null and is_expired=false
        and category=category_name and lower(btrim(content))=lower(message)
      order by created_at desc limit 1;
    if receipt is null then
      insert into public.ujang_memory(owner_id,category,content,source)
        values(actor,category_name,message,case when p_operation='learn' then 'UJANG Auto-Learning' else 'Owner Direct' end)
        returning id into receipt;
    end if;
  elsif p_operation in ('expire','restore') then
    update public.ujang_memory set is_expired=(p_operation='expire')
      where id=p_id and owner_id=actor and company_id is null and tenant_id is null
      returning id into receipt;
  else raise exception 'UNKNOWN_OPERATION'; end if;
  if receipt is null then raise exception 'MEMORY_NOT_FOUND'; end if;
  return receipt;
end $$;
revoke all on function public.ujang_owner_memory_write(text,text,text,uuid) from public,anon;
grant execute on function public.ujang_owner_memory_write(text,text,text,uuid) to authenticated;