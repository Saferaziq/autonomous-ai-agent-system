import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const sql = readFileSync(new URL("../database/rpc/ujang_verify_task_step_transactional.sql", import.meta.url), "utf8");
const normalized = sql.toLowerCase();

test("task-step QA RPC is SECURITY INVOKER and derives Owner identity from auth.uid()", () => {
  assert.match(normalized, /security invoker/);
  assert.match(normalized, /auth\.uid\(\)/);
  assert.doesNotMatch(normalized, /security definer/);
});

test("task-step QA RPC requires completed work, HTTPS evidence, and independent verification", () => {
  assert.match(normalized, /v_step\.step_status <> 'completed'/);
  assert.match(normalized, /p_evidence_url !~ '\^https:\/\//);
  assert.match(normalized, /independent_verifier_required/);
  assert.match(normalized, /jsonb_array_elements\(p_test_cases\)/);
});

test("QA run, task-step VERIFIED transition, and audit log are in one transaction", () => {
  const qaInsert = normalized.indexOf("insert into public.ujang_qa_runs");
  const stepUpdate = normalized.indexOf("update public.ujang_task_steps");
  const auditInsert = normalized.indexOf("insert into public.ujang_audit_logs");
  assert.ok(qaInsert >= 0 && qaInsert < stepUpdate);
  assert.ok(stepUpdate < auditInsert);
  assert.match(normalized, /step_status = 'verified'/);
  assert.match(normalized, /return jsonb_build_object/);
});

test("QA RPC is executable only by authenticated role", () => {
  assert.match(normalized, /revoke all on function public\.ujang_verify_task_step_transactional/);
  assert.match(normalized, /from public, anon/);
  assert.match(normalized, /grant execute on function public\.ujang_verify_task_step_transactional/);
  assert.match(normalized, /to authenticated/);
});
