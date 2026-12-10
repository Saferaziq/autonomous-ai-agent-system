import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const sql = readFileSync(new URL("../database/rpc/ujang_recover_task_steps_transactional.sql", import.meta.url), "utf8").toLowerCase();

test("recovery RPC is SECURITY INVOKER and Owner-scoped", () => {
  assert.match(sql, /security invoker/);
  assert.match(sql, /auth\.uid\(\)/);
  assert.doesNotMatch(sql, /security definer/);
});

test("recovery locks stale in-progress steps and uses bounded retry policy", () => {
  assert.match(sql, /step_status = 'in_progress'/);
  assert.match(sql, /for update\s+skip locked/);
  assert.match(sql, /attempt_count/);
  assert.match(sql, /max_retries/);
  assert.match(sql, /step_status = v_next_status/);
});

test("recovery preserves checkpoint fields and audits each state transition", () => {
  assert.match(sql, /checkpoint_version/);
  assert.match(sql, /resume_position/);
  assert.match(sql, /insert into public\.ujang_audit_logs/);
  assert.match(sql, /task_step_requeued/);
  assert.match(sql, /task_step_retry_exhausted/);
});

test("recovery RPC is restricted to authenticated role", () => {
  assert.match(sql, /revoke all on function public\.ujang_recover_task_steps_transactional/);
  assert.match(sql, /from public, anon/);
  assert.match(sql, /grant execute on function public\.ujang_recover_task_steps_transactional/);
  assert.match(sql, /to authenticated/);
});
