-- Applied to the existing UJANG Supabase project on 2026-12-11.
-- Owner-only RLS for four UJANG tables that previously had RLS enabled but no policies.
-- This migration intentionally does not touch HRD, Kasir, or other application tables.
begin;
create policy "ujang_owner_isolation_connector_credentials"
on public.ujang_connector_credentials
for all to authenticated
using ((select auth.uid()) = owner_id)
with check ((select auth.uid()) = owner_id);

create policy "ujang_owner_isolation_connector_oauth"
on public.ujang_connector_oauth
for all to authenticated
using ((select auth.uid()) = owner_id)
with check ((select auth.uid()) = owner_id);

create policy "ujang_owner_isolation_project_budgets"
on public.ujang_project_budgets
for all to authenticated
using ((select auth.uid()) = owner_id)
with check ((select auth.uid()) = owner_id);

create policy "ujang_owner_isolation_task_steps"
on public.ujang_task_steps
for all to authenticated
using ((select auth.uid()) = owner_id)
with check ((select auth.uid()) = owner_id);
commit;
