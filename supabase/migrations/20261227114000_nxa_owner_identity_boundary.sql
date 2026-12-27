-- Protect reserved owner identity from the ordinary authenticated session and worker.
-- The existing UUID/email server-side authentication remains unchanged.
-- Identity provisioning or recovery requires a separate authorized administrative process.
begin;
revoke insert, update, delete, truncate, references, trigger
  on public.ujang_owner_identity from public, anon, authenticated, service_role;
-- Trigger-only function does not need to be remotely callable by visitors.
revoke execute on function public.trg_nxa_auto_chat_dev_goals_fn() from public, anon, authenticated;
-- Refuse to commit a partial privilege change.
do $$
declare r text; p text;
begin
  foreach r in array array['anon','authenticated','service_role'] loop
    foreach p in array array['INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER'] loop
      if has_table_privilege(r,'public.ujang_owner_identity',p) then
        raise exception 'Owner identity write privilege still present: % %',r,p;
      end if;
    end loop;
  end loop;
  if not has_table_privilege('authenticated','public.ujang_owner_identity','SELECT') then
    raise exception 'Owner read access unexpectedly missing';
  end if;
  if has_function_privilege('anon','public.trg_nxa_auto_chat_dev_goals_fn()','EXECUTE') or
     has_function_privilege('authenticated','public.trg_nxa_auto_chat_dev_goals_fn()','EXECUTE') then
    raise exception 'Trigger function remains remotely executable';
  end if;
end $$;
commit;
