-- Branch-only artifact. Do not apply to Production without separate Owner approval.
CREATE OR REPLACE FUNCTION public.ujang_verify_task_step_transactional(
  p_task_step_id uuid,
  p_evidence_url text,
  p_qa_note text,
  p_test_suite text DEFAULT 'OWNER_INDEPENDENT_QA',
  p_test_cases jsonb DEFAULT '[{"case":"Owner evidence review","result":"PASSED"}]'::jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_step public.ujang_task_steps%ROWTYPE;
  v_executor text;
  v_qa_run_id uuid;
  v_audit_id uuid;
  v_verified_at timestamptz := now();
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'AUTH_REQUIRED' USING ERRCODE = '42501';
  END IF;
  IF p_task_step_id IS NULL THEN
    RAISE EXCEPTION 'TASK_STEP_ID_REQUIRED' USING ERRCODE = '22023';
  END IF;
  IF p_evidence_url IS NULL OR p_evidence_url !~ '^https://[^[:space:]]+$'
     OR lower(p_evidence_url) ~ '^(worker://|mock:|placeholder|simulated:|data:|javascript:|file:)' THEN
    RAISE EXCEPTION 'EVIDENCE_URL_INVALID' USING ERRCODE = '22023';
  END IF;
  IF nullif(btrim(p_qa_note), '') IS NULL OR nullif(btrim(p_test_suite), '') IS NULL THEN
    RAISE EXCEPTION 'QA_NOTE_AND_SUITE_REQUIRED' USING ERRCODE = '22023';
  END IF;
  IF jsonb_typeof(p_test_cases) <> 'array'
     OR jsonb_array_length(p_test_cases) < 1
     OR jsonb_array_length(p_test_cases) > 100 THEN
    RAISE EXCEPTION 'QA_TEST_CASES_INVALID' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (
    SELECT 1 FROM jsonb_array_elements(p_test_cases) AS test_case(value)
    WHERE upper(coalesce(value->>'result', '')) <> 'PASSED'
  ) THEN
    RAISE EXCEPTION 'QA_TEST_CASE_FAILED' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_step
  FROM public.ujang_task_steps
  WHERE id = p_task_step_id AND owner_id = auth.uid()
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'TASK_STEP_NOT_FOUND' USING ERRCODE = 'P0002';
  END IF;
  IF v_step.step_status <> 'COMPLETED' THEN
    RAISE EXCEPTION 'TASK_STEP_NOT_COMPLETED' USING ERRCODE = '55000';
  END IF;

  v_executor := coalesce(nullif(v_step.input_payload->>'agent_id', ''), 'UJANG_MASTER_EXECUTOR');
  IF v_executor = auth.uid()::text THEN
    RAISE EXCEPTION 'INDEPENDENT_VERIFIER_REQUIRED' USING ERRCODE = '42501';
  END IF;

  INSERT INTO public.ujang_qa_runs (
    owner_id, target_module, test_suite, passed_count, failed_count, evidence,
    status, execution_id, test_cases, artifact_url, tested_by
  ) VALUES (
    auth.uid(), 'TASK_STEP:' || v_step.step_id, p_test_suite,
    jsonb_array_length(p_test_cases), 0, p_qa_note,
    'PASSED', v_step.execution_id, p_test_cases, p_evidence_url, auth.uid()::text
  ) RETURNING id INTO v_qa_run_id;

  UPDATE public.ujang_task_steps
  SET step_status = 'VERIFIED',
      verified_by = auth.uid()::text,
      verified_at = v_verified_at,
      output_payload = coalesce(output_payload, '{}'::jsonb) ||
        jsonb_build_object('qa_run_id', v_qa_run_id, 'evidence_url', p_evidence_url, 'qa_status', 'PASSED'),
      updated_at = v_verified_at
  WHERE id = p_task_step_id AND owner_id = auth.uid() AND step_status = 'COMPLETED'
  RETURNING id INTO v_step.id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'TASK_STEP_VERIFY_RACE_LOST' USING ERRCODE = '40001';
  END IF;

  INSERT INTO public.ujang_audit_logs (
    owner_id, actor, event_type, detail, status
  ) VALUES (
    auth.uid(), 'OWNER_QA', 'TASK_STEP_VERIFIED',
    'Task step ' || v_step.step_id || ' verified with QA run ' || v_qa_run_id,
    'VERIFIED'
  ) RETURNING id INTO v_audit_id;

  RETURN jsonb_build_object(
    'status', 'VERIFIED',
    'task_step_id', p_task_step_id,
    'qa_run_id', v_qa_run_id,
    'audit_log_id', v_audit_id,
    'verified_at', v_verified_at
  );
END;
$$;

REVOKE ALL ON FUNCTION public.ujang_verify_task_step_transactional(uuid, text, text, text, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.ujang_verify_task_step_transactional(uuid, text, text, text, jsonb) TO authenticated;
