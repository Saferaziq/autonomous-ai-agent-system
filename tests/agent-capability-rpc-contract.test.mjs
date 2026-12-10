import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const sql = readFileSync(new URL("../database/rpc/ujang_verify_agent_capability_transactional.sql", import.meta.url), "utf8").toLowerCase();

test("agent capability verification RPC is SECURITY INVOKER and Owner-scoped", () => {
  assert.match(sql, /security invoker/);
  assert.match(sql, /auth\.uid\(\)/);
  assert.doesNotMatch(sql, /security definer/);
});

test("capability verification checks role allowlists and independent evidence", () => {
  assert.match(sql, /capability_outside_division_allowlist/);
  assert.match(sql, /independent_verifier_required/);
  assert.ok(sql.includes("p_evidence_url !~ '^https://"));
  assert.match(sql, /jsonb_array_elements\(p_test_cases\)/);
});

test("capability verification, QA record, and audit are transactional", () => {
  const update = sql.indexOf("update public.ujang_agent_capabilities");
  const qa = sql.indexOf("insert into public.ujang_qa_runs");
  const audit = sql.indexOf("insert into public.ujang_audit_logs");
  assert.ok(update >= 0 && update < qa);
  assert.ok(qa < audit);
});

test("capability RPC is restricted to authenticated role", () => {
  assert.match(sql, /revoke all on function public\.ujang_verify_agent_capability_transactional/);
  assert.match(sql, /from public, anon/);
  assert.match(sql, /grant execute on function public\.ujang_verify_agent_capability_transactional/);
  assert.match(sql, /to authenticated/);
});
