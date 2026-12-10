import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const sql = readFileSync(new URL("../database/rpc/ujang_delete_task_transactional.sql", import.meta.url), "utf8");
const normalized = sql.toLowerCase();

test("task delete RPC is SECURITY INVOKER and derives ownership from auth.uid()", () => {
  assert.match(normalized, /security invoker/);
  assert.match(normalized, /auth\.uid\(\)/);
  assert.match(normalized, /auth\.jwt\(\)\s*->>\s*'email'/);
  assert.match(normalized, /v_expected_owner_id constant uuid/);
  assert.match(normalized, /v_expected_owner_email constant text/);
  assert.match(normalized, /owner_authority_required/);
  assert.match(normalized, /where t\.id = p_task_id\s+and t\.owner_id = v_owner_id/);
  assert.doesNotMatch(normalized, /security definer/);
});

test("task delete RPC blocks child tasks and live or unknown worker leases", () => {
  assert.match(normalized, /child\.parent_task_id = p_task_id/);
  assert.match(normalized, /blocked_child_tasks/);
  assert.match(normalized, /blocked_active_lease/);
  assert.match(normalized, /v_lease_expires_at is null or v_lease_expires_at > statement_timestamp\(\)/);
});

test("task delete RPC deletes approvals before task and writes audit in the same function transaction", () => {
  const approvalsDelete = normalized.indexOf("delete from public.ujang_approvals");
  const taskDelete = normalized.indexOf("delete from public.ujang_tasks");
  const auditInsert = normalized.indexOf("insert into public.ujang_audit_logs");
  assert.ok(approvalsDelete >= 0 && approvalsDelete < taskDelete);
  assert.ok(taskDelete < auditInsert);
  assert.match(normalized, /get diagnostics v_approvals_deleted = row_count/);
  assert.match(normalized, /get diagnostics v_tasks_deleted = row_count/);
  assert.match(normalized, /audit_recorded', true/);
});

test("task delete RPC is executable only by authenticated role, not anon or PUBLIC", () => {
  assert.match(normalized, /revoke all on function public\.ujang_delete_task_transactional\(uuid\) from public/);
  assert.match(normalized, /revoke all on function public\.ujang_delete_task_transactional\(uuid\) from anon/);
  assert.match(normalized, /grant execute on function public\.ujang_delete_task_transactional\(uuid\) to authenticated/);
});
