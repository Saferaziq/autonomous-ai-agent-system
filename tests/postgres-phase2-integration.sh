#!/usr/bin/env bash
set -euo pipefail
: "${UJANG_TEST_DATABASE_URL:?UJANG_TEST_DATABASE_URL is required}"

PSQL=(psql "$UJANG_TEST_DATABASE_URL" -X -v ON_ERROR_STOP=1 -At)
OWNER_ID="11111111-1111-4111-8111-111111111111"
OTHER_OWNER_ID="33333333-3333-4333-8333-333333333333"
AGENT_ID="22222222-2222-4222-8222-222222222222"
CAPABILITY_ID="44444444-4444-4444-8444-444444444444"
TASK_ID="55555555-5555-4555-8555-555555555555"
STEP_ID="66666666-6666-4666-8666-666666666666"

"${PSQL[@]}" <<SQL
SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', '$OWNER_ID', false);

INSERT INTO public.ujang_agent_capabilities(id, owner_id, agent_id, capability_code, description, verified)
VALUES ('$CAPABILITY_ID', '$OWNER_ID', '$AGENT_ID', 'web_search', 'CI capability smoke test', false);

SELECT public.ujang_verify_agent_capability_transactional(
  '$CAPABILITY_ID',
  'https://github.com/example/ujang/actions/runs/phase2-capability',
  'CI verified the read-only research capability.',
  'PHASE2_CAPABILITY_QA',
  '[{"case":"web_search","result":"PASSED"}]'::jsonb
);

DO \$\$
BEGIN
  IF NOT (SELECT verified FROM public.ujang_agent_capabilities WHERE id = '$CAPABILITY_ID') THEN
    RAISE EXCEPTION 'CAPABILITY_NOT_VERIFIED';
  END IF;
  IF (SELECT COUNT(*) FROM public.ujang_qa_runs WHERE target_module = 'AGENT_CAPABILITY:web_search') <> 1 THEN
    RAISE EXCEPTION 'CAPABILITY_QA_RUN_MISSING';
  END IF;
  IF (SELECT COUNT(*) FROM public.ujang_audit_logs WHERE event_type = 'AGENT_CAPABILITY_VERIFIED') <> 1 THEN
    RAISE EXCEPTION 'CAPABILITY_AUDIT_MISSING';
  END IF;
END
\$\$;

INSERT INTO public.ujang_task_steps(
  id, owner_id, task_id, step_no, step_id, execution_id, step_status,
  idempotency_key, input_payload, output_payload, checkpoint_version,
  resume_position, attempt_count, max_retries
) VALUES (
  '$STEP_ID', '$OWNER_ID', '$TASK_ID', 1, 'qa-step-1', 'plan-ci-1', 'COMPLETED',
  'ci-idempotency-qa-step-1', jsonb_build_object('agent_id', '$AGENT_ID'),
  '{}'::jsonb, 2, 4, 1, 3
);

SELECT public.ujang_verify_task_step_transactional(
  '$STEP_ID',
  'https://github.com/example/ujang/actions/runs/phase2-task-qa',
  'CI verified task step evidence.',
  'PHASE2_TASK_QA',
  '[{"case":"task-output","result":"PASSED"}]'::jsonb
);

DO \$\$
BEGIN
  IF (SELECT step_status FROM public.ujang_task_steps WHERE id = '$STEP_ID') <> 'VERIFIED' THEN
    RAISE EXCEPTION 'TASK_STEP_NOT_VERIFIED';
  END IF;
  IF (SELECT COUNT(*) FROM public.ujang_qa_runs WHERE target_module = 'TASK_STEP:qa-step-1') <> 1 THEN
    RAISE EXCEPTION 'TASK_STEP_QA_RUN_MISSING';
  END IF;
  IF (SELECT COUNT(*) FROM public.ujang_audit_logs WHERE event_type = 'TASK_STEP_VERIFIED') <> 1 THEN
    RAISE EXCEPTION 'TASK_STEP_AUDIT_MISSING';
  END IF;
END
\$\$;

INSERT INTO public.ujang_task_steps(
  owner_id, task_id, step_no, step_id, execution_id, step_status,
  idempotency_key, input_payload, output_payload, checkpoint_version,
  resume_position, attempt_count, max_retries, updated_at
) VALUES
('$OWNER_ID', '$TASK_ID', 2, 'stale-retry', 'plan-ci-2', 'IN_PROGRESS', 'ci-idempotency-stale-1', '{}'::jsonb, '{}'::jsonb, 3, 7, 1, 3, now() - interval '30 minutes'),
('$OWNER_ID', '$TASK_ID', 3, 'stale-exhausted', 'plan-ci-3', 'IN_PROGRESS', 'ci-idempotency-stale-2', '{}'::jsonb, '{}'::jsonb, 4, 9, 3, 3, now() - interval '30 minutes');

SELECT public.ujang_recover_task_steps_transactional(now() - interval '15 minutes', 10);

DO \$\$
BEGIN
  IF (SELECT step_status FROM public.ujang_task_steps WHERE step_id = 'stale-retry') <> 'PLANNED' THEN
    RAISE EXCEPTION 'STALE_STEP_NOT_REQUEUED';
  END IF;
  IF (SELECT step_status FROM public.ujang_task_steps WHERE step_id = 'stale-exhausted') <> 'FAILED' THEN
    RAISE EXCEPTION 'STALE_STEP_RETRY_NOT_EXHAUSTED';
  END IF;
  IF (SELECT COUNT(*) FROM public.ujang_audit_logs WHERE event_type IN ('TASK_STEP_REQUEUED','TASK_STEP_RETRY_EXHAUSTED')) <> 2 THEN
    RAISE EXCEPTION 'RECOVERY_AUDIT_MISSING';
  END IF;
END
\$\$;

-- A different authenticated Owner sees no rows from the first Owner.
SELECT set_config('request.jwt.claim.sub', '$OTHER_OWNER_ID', false);
DO \$\$
BEGIN
  IF EXISTS (SELECT 1 FROM public.ujang_task_steps) THEN
    RAISE EXCEPTION 'CROSS_OWNER_TASK_STEP_VISIBLE';
  END IF;
  IF EXISTS (SELECT 1 FROM public.ujang_agent_capabilities) THEN
    RAISE EXCEPTION 'CROSS_OWNER_CAPABILITY_VISIBLE';
  END IF;
END
\$\$;

-- Restore Owner and prove the unique capability index blocks duplicates.
SELECT set_config('request.jwt.claim.sub', '$OWNER_ID', false);
DO \$\$
BEGIN
  BEGIN
    INSERT INTO public.ujang_agent_capabilities(owner_id, agent_id, capability_code, description, verified)
    VALUES ('$OWNER_ID', '$AGENT_ID', 'web_search', 'duplicate must fail', false);
    RAISE EXCEPTION 'CAPABILITY_UNIQUE_INDEX_NOT_ENFORCED';
  EXCEPTION WHEN unique_violation THEN
    NULL;
  END;
END
\$\$;
SQL

if psql "$UJANG_TEST_DATABASE_URL" -X -v ON_ERROR_STOP=1 -c "SET ROLE anon; SELECT * FROM public.ujang_task_steps LIMIT 1;" >/dev/null 2>&1; then
  echo "FAIL: anon unexpectedly accessed ujang_task_steps"
  exit 1
fi

echo "PASS: Phase 2 RLS, capability verification, task-step QA, and checkpoint recovery integration"
