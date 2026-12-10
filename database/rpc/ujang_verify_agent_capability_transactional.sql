-- Branch-only artifact. Do not apply to Production without separate Owner approval.
CREATE OR REPLACE FUNCTION public.ujang_verify_agent_capability_transactional(
  p_capability_id uuid,
  p_evidence_url text,
  p_qa_note text,
  p_test_suite text DEFAULT 'AGENT_CAPABILITY_QA',
  p_test_cases jsonb DEFAULT '[{"case":"Capability smoke test","result":"PASSED"}]'::jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_cap public.ujang_agent_capabilities%ROWTYPE;
  v_agent public.ujang_agents%ROWTYPE;
  v_division text;
  v_qa_run_id uuid;
  v_audit_id uuid;
  v_execution_id text;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'AUTH_REQUIRED' USING ERRCODE = '42501';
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

  SELECT * INTO v_cap
  FROM public.ujang_agent_capabilities
  WHERE id = p_capability_id AND owner_id = auth.uid()
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'CAPABILITY_NOT_FOUND' USING ERRCODE = 'P0002';
  END IF;
  IF v_cap.verified IS TRUE THEN
    RAISE EXCEPTION 'CAPABILITY_ALREADY_VERIFIED' USING ERRCODE = '55000';
  END IF;

  SELECT * INTO v_agent
  FROM public.ujang_agents
  WHERE id = v_cap.agent_id AND owner_id = auth.uid()
  FOR SHARE;
  IF NOT FOUND OR upper(coalesce(v_agent.status, '')) IN ('PAUSED','DISABLED') THEN
    RAISE EXCEPTION 'AGENT_NOT_AVAILABLE' USING ERRCODE = '42501';
  END IF;

  v_division := CASE
    WHEN upper(v_agent.role) ~ '(SALES|MARKETING|CRM|BRAND|KONTEN|SEO|CAMPAIGN|ONBOARDING|RETENSI|PROSPEK|PIPELINE|NEGOSIASI|STRATEGI)' THEN 'SALES_CRM'
    WHEN upper(v_agent.role) ~ '(DEV|TECH|INFRA|ARSITEKTUR|CODING|DEBUGGING|BUILD|VPS|CLOUD|DEPLOYMENT|BACKUP|TASK MANAGER|DELEGATOR|TIMELINE|MILESTONE)' THEN 'DEVELOPER'
    WHEN upper(v_agent.role) ~ '(FIN|KEUANGAN|BIAYA|PAJAK|MARGIN|CASH FLOW|KALKULASI)' THEN 'FINANCE'
    WHEN upper(v_agent.role) ~ '(SEC|QA|AUDIT|ACCESSIBILITY|DEVICE DIAGNOSTIC|INCIDENT RESPONSE|TESTING)' THEN 'SECURITY_QA'
    WHEN upper(v_agent.role) ~ '(RES|RISET|DUE DILIGENCE|VERIFIKASI SUMBER|AI PROVIDER)' THEN 'RESEARCH_CORE'
    ELSE NULL
  END;

  IF v_division IS NULL THEN
    RAISE EXCEPTION 'AGENT_ROLE_UNKNOWN' USING ERRCODE = '42501';
  END IF;
  IF v_cap.agent_id::text = auth.uid()::text THEN
    RAISE EXCEPTION 'INDEPENDENT_VERIFIER_REQUIRED' USING ERRCODE = '42501';
  END IF;

  IF NOT (
    (v_division = 'SALES_CRM' AND v_cap.capability_code = ANY(ARRAY['crm_action','gmail_draft','drive_create','gmail_list','gmail_read','drive_search','drive_read','web_search','browse_url','save_memory','handoff_task','update_task','create_task','request_approval']))
    OR (v_division = 'DEVELOPER' AND v_cap.capability_code = ANY(ARRAY['github_action','supabase_query','supabase_admin','manage_skill','create_repo','upsert_file','webhook_call','run_js_sandbox','handoff_task','update_task','save_memory','create_task','request_approval']))
    OR (v_division = 'FINANCE' AND v_cap.capability_code = ANY(ARRAY['crm_action','drive_search','drive_create','drive_read','gmail_list','gmail_read','supabase_query','handoff_task','update_task','save_memory','create_task','request_approval']))
    OR (v_division = 'SECURITY_QA' AND v_cap.capability_code = ANY(ARRAY['supabase_query','device_diagnostic','read_screen','read_notifications','take_screenshot','list_installed_apps','open_app','click_text','input_text','scroll_screen','press_back','web_search','browse_url','handoff_task','update_task','save_memory','create_task','request_approval']))
    OR (v_division = 'RESEARCH_CORE' AND v_cap.capability_code = ANY(ARRAY['web_search','browse_url','gmail_list','gmail_read','drive_search','drive_read','save_memory','supabase_query','handoff_task','update_task','create_task','request_approval']))
  ) THEN
    RAISE EXCEPTION 'CAPABILITY_OUTSIDE_DIVISION_ALLOWLIST' USING ERRCODE = '42501';
  END IF;

  v_execution_id := 'CAPABILITY:' || v_cap.id::text;
  UPDATE public.ujang_agent_capabilities
  SET verified = true
  WHERE id = v_cap.id AND owner_id = auth.uid() AND coalesce(verified, false) = false;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'CAPABILITY_VERIFY_RACE_LOST' USING ERRCODE = '40001';
  END IF;

  INSERT INTO public.ujang_qa_runs (
    owner_id, target_module, test_suite, passed_count, failed_count, evidence,
    status, execution_id, test_cases, artifact_url, tested_by
  ) VALUES (
    auth.uid(), 'AGENT_CAPABILITY:' || v_cap.capability_code, p_test_suite,
    jsonb_array_length(p_test_cases), 0, p_qa_note,
    'PASSED', v_execution_id, p_test_cases, p_evidence_url, auth.uid()::text
  ) RETURNING id INTO v_qa_run_id;

  INSERT INTO public.ujang_audit_logs (
    owner_id, actor, event_type, detail, status
  ) VALUES (
    auth.uid(), 'OWNER_QA', 'AGENT_CAPABILITY_VERIFIED',
    'Agent ' || v_cap.agent_id || ' capability ' || v_cap.capability_code || ' verified with QA run ' || v_qa_run_id,
    'VERIFIED'
  ) RETURNING id INTO v_audit_id;

  RETURN jsonb_build_object(
    'status', 'VERIFIED',
    'capability_id', v_cap.id,
    'agent_id', v_cap.agent_id,
    'capability_code', v_cap.capability_code,
    'qa_run_id', v_qa_run_id,
    'audit_log_id', v_audit_id
  );
END;
$$;

REVOKE ALL ON FUNCTION public.ujang_verify_agent_capability_transactional(uuid, text, text, text, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.ujang_verify_agent_capability_transactional(uuid, text, text, text, jsonb) TO authenticated;
