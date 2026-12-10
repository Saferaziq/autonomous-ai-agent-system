-- Branch-only artifact. Do not apply to Production without separate Owner approval.
CREATE OR REPLACE FUNCTION public.ujang_recover_task_steps_transactional(
  p_stale_before timestamptz,
  p_limit integer DEFAULT 25
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_step record;
  v_next_status text;
  v_requeued integer := 0;
  v_failed integer := 0;
  v_results jsonb := '[]'::jsonb;
  v_audit_id uuid;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'AUTH_REQUIRED' USING ERRCODE = '42501';
  END IF;
  IF p_stale_before IS NULL OR p_stale_before > now() - interval '1 minute' THEN
    RAISE EXCEPTION 'STALE_CUTOFF_TOO_RECENT' USING ERRCODE = '22023';
  END IF;
  IF p_limit IS NULL OR p_limit < 1 OR p_limit > 100 THEN
    RAISE EXCEPTION 'RECOVERY_LIMIT_INVALID' USING ERRCODE = '22023';
  END IF;

  FOR v_step IN
    SELECT id, task_id, step_id, execution_id, attempt_count, max_retries,
           checkpoint_version, resume_position
    FROM public.ujang_task_steps
    WHERE owner_id = auth.uid()
      AND step_status = 'IN_PROGRESS'
      AND updated_at < p_stale_before
    ORDER BY updated_at ASC
    LIMIT p_limit
    FOR UPDATE SKIP LOCKED
  LOOP
    IF coalesce(v_step.attempt_count, 0) < coalesce(v_step.max_retries, 3) THEN
      v_next_status := 'PLANNED';
      v_requeued := v_requeued + 1;
    ELSE
      v_next_status := 'FAILED';
      v_failed := v_failed + 1;
    END IF;

    UPDATE public.ujang_task_steps
    SET step_status = v_next_status, updated_at = now()
    WHERE id = v_step.id AND owner_id = auth.uid() AND step_status = 'IN_PROGRESS';

    IF NOT FOUND THEN
      RAISE EXCEPTION 'RECOVERY_RACE_LOST' USING ERRCODE = '40001';
    END IF;

    INSERT INTO public.ujang_audit_logs (
      owner_id, actor, event_type, detail, status
    ) VALUES (
      auth.uid(), 'TASK_RECOVERY',
      CASE WHEN v_next_status = 'PLANNED' THEN 'TASK_STEP_REQUEUED' ELSE 'TASK_STEP_RETRY_EXHAUSTED' END,
      'Step ' || v_step.step_id || ' recovered as ' || v_next_status ||
        '; checkpoint_version=' || coalesce(v_step.checkpoint_version, 1) ||
        '; resume_position=' || coalesce(v_step.resume_position, 1),
      v_next_status
    ) RETURNING id INTO v_audit_id;

    v_results := v_results || jsonb_build_array(jsonb_build_object(
      'task_step_id', v_step.id,
      'step_id', v_step.step_id,
      'status', v_next_status,
      'audit_log_id', v_audit_id
    ));
  END LOOP;

  RETURN jsonb_build_object(
    'status', 'RECOVERED',
    'requeued_count', v_requeued,
    'failed_count', v_failed,
    'steps', v_results
  );
END;
$$;

REVOKE ALL ON FUNCTION public.ujang_recover_task_steps_transactional(timestamptz, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.ujang_recover_task_steps_transactional(timestamptz, integer) TO authenticated;
