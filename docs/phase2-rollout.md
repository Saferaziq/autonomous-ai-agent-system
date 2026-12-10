# UJANG Phase 2 rollout and activation gates

This document describes the safe activation order for the Phase 2 code in this branch. None of the SQL artifacts below have been applied to Production.

## Current observed Production state (read-only inspection)

- 22 `ujang_agents` rows exist; all are `STANDBY`.
- `ujang_agent_capabilities` contains 0 verified rows.
- `ujang_skills` contains 307 `ACTIVE` rows, 284 distinct skill codes, and 23 duplicate rows across 12 duplicate codes.
- 267 skills have no evidence; all 307 have empty `test_cases` arrays. Evidence-based skill activation eligibility is therefore 0.
- 15 distinct `SK-V2-*` codes exist (38 rows); 12 distinct codes are in the `SK-V2-001..019` range.
- MOD-01..MOD-34 appear in the dashboard source, but no persistent `ujang_*` module registry table exists.
- 3 active Owner policy rules exist. A wildcard CRITICAL rule requires approval, so the Policy Gate currently requires Owner approval for all registered tool actions.
- `ujang_task_steps` has RLS enabled but zero policies. It also has grants to `anon`; the branch policy artifact revokes those grants and adds Owner-only authenticated policies.

## Branch-only SQL artifacts

Apply only after explicit Owner approval, in this order:

1. `database/policies/ujang_task_steps_owner_rls.sql`
   - Revoke anonymous/public table privileges.
   - Grant authenticated SELECT/INSERT/UPDATE.
   - Add Owner-scoped RLS policies.
2. `database/indexes/ujang_agent_capabilities_unique.sql`
   - Enforce one capability row per Owner + agent + capability code.
3. `database/rpc/ujang_verify_task_step_transactional.sql`
   - Atomically writes QA run, step VERIFIED state, and audit record.
4. `database/rpc/ujang_verify_agent_capability_transactional.sql`
   - Atomically verifies a capability only after independent evidence and passed QA.
5. `database/rpc/ujang_recover_task_steps_transactional.sql`
   - Requeues stale IN_PROGRESS steps or marks exhausted retries FAILED while preserving checkpoints and auditing.

All functions use `SECURITY INVOKER`, derive Owner identity from `auth.uid()`, and grant execution only to `authenticated`.

The workflow applies these artifacts only to an ephemeral PostgreSQL 15 CI fixture and runs transactional tests for RLS isolation, capability verification, task-step QA, retry recovery, and audit writes. This does not touch Production.

## Feature flags

Keep all flags OFF until the matching SQL is reviewed and deployed:

- `UJANG_TASK_PLAN_ENABLED`
- `UJANG_TASK_STEP_QA_RPC_ENABLED`
- `UJANG_AGENT_CAPABILITY_ENROLL_ENABLED`
- `UJANG_AGENT_CAPABILITY_VERIFY_RPC_ENABLED`
- `UJANG_TASK_STEP_RECOVERY_RPC_ENABLED`

Do not enable task planning until the Owner RLS policy exists. Do not enable QA, capability verification, or recovery until their RPCs exist.

## Operational activation sequence

1. Review and separately approve the UJANG-only SQL artifacts.
2. Decide whether the wildcard CRITICAL policy should remain (requiring Owner approval for every tool) or be narrowed with explicit, least-privilege rules. Do not silently disable it.
3. Enroll each agent capability as `verified=false`.
4. Run a real tool smoke test and attach a real HTTPS evidence URL plus passed test cases.
5. Verify the capability transactionally; only then may the Policy Gate allow that agent/tool pair.
6. Reconcile the 307 skills: remove duplicate codes, add non-empty test cases, attach real evidence, and only then consider activation.
7. Persist and test task plans, dependency gating, QA, and recovery with feature flags enabled.
8. Run end-to-end tests with STOP, approval, duplicate claims, retries, and recovery.
9. Keep Cloudflare Cron disabled until runtime evidence is independently reviewed.

## Non-goals / safety boundaries

- No KAS/HRD table or row changes.
- No Production DDL/DML is performed by this branch.
- No automatic module, skill, or agent activation from dashboard counts.
- No Cron/worker activation and no production deployment from this branch.
