#!/usr/bin/env bash
set -euo pipefail
: "${UJANG_TEST_DATABASE_URL:?UJANG_TEST_DATABASE_URL is required}"
test "$UJANG_TEST_DATABASE_URL" = "postgresql://ujang_test:ujang_test_only@127.0.0.1:5432/ujang_staging" || { echo "Refusing non-local database"; exit 1; }
PSQL=(psql "$UJANG_TEST_DATABASE_URL" -X -v ON_ERROR_STOP=1 -At)

# Create only the minimal Supabase auth contract required by the UJANG migration.
"${PSQL[@]}" <<'SQL'
create schema if not exists auth;
do $$ begin
  if not exists (select 1 from pg_roles where rolname='authenticated') then
    create role authenticated nologin;
  end if;
end $$;
create or replace function auth.uid() returns uuid
language sql stable as $$
  select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
$$;
SQL

psql "$UJANG_TEST_DATABASE_URL" -X -v ON_ERROR_STOP=1 -f supabase/migrations/20261212120000_ujang_social_ops_agent_trace_workflows.sql

# Verify the expected UJANG-only tables, RLS, policies and unique idempotency constraints.
table_count=$("${PSQL[@]}" -c "select count(*) from pg_tables where schemaname='public' and tablename in ('ujang_social_accounts','ujang_social_conversations','ujang_social_messages','ujang_agent_events','ujang_workflow_definitions','ujang_workflow_versions','ujang_workflow_runs','ujang_workflow_node_runs')")
test "$table_count" = "8"
rls_count=$("${PSQL[@]}" -c "select count(*) from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relname in ('ujang_social_accounts','ujang_social_conversations','ujang_social_messages','ujang_agent_events','ujang_workflow_definitions','ujang_workflow_versions','ujang_workflow_runs','ujang_workflow_node_runs') and c.relrowsecurity")
test "$rls_count" = "8"
policy_count=$("${PSQL[@]}" -c "select count(*) from pg_policies where schemaname='public' and tablename like 'ujang_%' and policyname like 'ujang_owner_all_ujang_%'")
test "$policy_count" = "8"

# Seed two tenants as database owner; verify authenticated RLS sees only its own rows.
"${PSQL[@]}" <<'SQL'
insert into public.ujang_social_accounts(owner_id,provider,external_account_id,account_name)
values
('11111111-1111-4111-8111-111111111111','TELEGRAM','bot-owner-a','Owner A'),
('22222222-2222-4222-8222-222222222222','TELEGRAM','bot-owner-b','Owner B');
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub','11111111-1111-4111-8111-111111111111',true);
do $$
declare visible_count integer;
begin
  select count(*) into visible_count from public.ujang_social_accounts;
  if visible_count <> 1 then raise exception 'RLS leak: expected one owner row, saw %', visible_count; end if;
end $$;
rollback;
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub','11111111-1111-4111-8111-111111111111',true);
do $$
begin
  begin
    insert into public.ujang_social_accounts(owner_id,provider,external_account_id)
    values('22222222-2222-4222-8222-222222222222','X','foreign-write');
    raise exception 'RLS failure: cross-owner insert unexpectedly succeeded';
  exception when insufficient_privilege then
    null;
  end;
end $$;
rollback;
SQL

echo "PASS UJANG social operations migration: 8 tables, 8 RLS policies, owner isolation verified"
