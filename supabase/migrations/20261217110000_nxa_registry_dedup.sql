begin;
create or replace function public.nxa_reject_duplicate_registry_entry()
returns trigger language plpgsql security definer set search_path = pg_catalog
as $$
declare
  code_column text := case TG_TABLE_NAME when 'ujang_agents' then 'agent_code' else 'skill_code' end;
  entry_type text := coalesce(to_jsonb(new)->>'entity_type', '');
  entry_name text := lower(btrim(regexp_replace(new.name, '[[:space:]]+', ' ', 'g')));
  entry_code text := lower(btrim(to_jsonb(new)->>code_column));
  duplicate_found boolean;
begin
  if TG_OP = 'UPDATE' then
    if new.owner_id is not distinct from old.owner_id
      and entry_type = coalesce(to_jsonb(old)->>'entity_type', '')
      and entry_name is not distinct from lower(btrim(regexp_replace(old.name, '[[:space:]]+', ' ', 'g')))
      and entry_code is not distinct from lower(btrim(to_jsonb(old)->>code_column)) then
      return new;
    end if;
  end if;

  perform pg_advisory_xact_lock(hashtextextended(TG_TABLE_NAME || ':' || new.owner_id::text, 0));
  execute format(
    'select exists (select 1 from public.%I r where r.owner_id = $1 and r.id is distinct from $2
      and (lower(btrim(r.%I)) = $3 or
        (coalesce(to_jsonb(r)->>''entity_type'', '''') = $4
          and lower(btrim(regexp_replace(r.name, ''[[:space:]]+'', '' '', ''g''))) = $5)))',
    TG_TABLE_NAME, code_column
  ) into duplicate_found using new.owner_id, new.id, entry_code, entry_type, entry_name;

  if duplicate_found then
    raise unique_violation using message = 'NXA_REGISTRY_DUPLICATE';
  end if;
  return new;
end;
$$;
revoke all on function public.nxa_reject_duplicate_registry_entry() from public, anon, authenticated;
drop trigger if exists nxa_registry_deduplicate on public.ujang_agents;
create trigger nxa_registry_deduplicate before insert or update of owner_id, name, agent_code, entity_type
on public.ujang_agents for each row execute function public.nxa_reject_duplicate_registry_entry();
drop trigger if exists nxa_registry_deduplicate on public.ujang_skills;
create trigger nxa_registry_deduplicate before insert or update of owner_id, name, skill_code
on public.ujang_skills for each row execute function public.nxa_reject_duplicate_registry_entry();
commit;
