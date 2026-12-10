-- Branch-only artifact. Do not apply to Production without separate Owner approval.
-- ujang_task_steps currently has RLS enabled but no policies. Restrict access to authenticated Owner rows.
ALTER TABLE public.ujang_task_steps ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.ujang_task_steps FROM anon;
REVOKE ALL ON TABLE public.ujang_task_steps FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE ON TABLE public.ujang_task_steps TO authenticated;

DROP POLICY IF EXISTS ujang_task_steps_owner_select ON public.ujang_task_steps;
CREATE POLICY ujang_task_steps_owner_select
  ON public.ujang_task_steps
  FOR SELECT
  TO authenticated
  USING ((SELECT auth.uid()) = owner_id);

DROP POLICY IF EXISTS ujang_task_steps_owner_insert ON public.ujang_task_steps;
CREATE POLICY ujang_task_steps_owner_insert
  ON public.ujang_task_steps
  FOR INSERT
  TO authenticated
  WITH CHECK ((SELECT auth.uid()) = owner_id);

DROP POLICY IF EXISTS ujang_task_steps_owner_update ON public.ujang_task_steps;
CREATE POLICY ujang_task_steps_owner_update
  ON public.ujang_task_steps
  FOR UPDATE
  TO authenticated
  USING ((SELECT auth.uid()) = owner_id)
  WITH CHECK ((SELECT auth.uid()) = owner_id);
