import test from "node:test";
import assert from "node:assert/strict";
import { classifyRisk, evaluatePolicy, normalizeDivision } from "../api/policy-engine.js";

test("read-only registered tools are LOW risk without approval", () => {
  assert.deepEqual(classifyRisk("web_search"), { risk: "LOW", requireApproval: false, known: true });
  assert.equal(evaluatePolicy({ action: "supabase_query", args: {}, division: "RESEARCH_CORE" }).allowed, true);
});

test("unknown tools fail closed instead of inheriting LOW risk", () => {
  const result = evaluatePolicy({ action: "made_up_tool", args: {}, division: "MASTER" });
  assert.equal(result.allowed, false);
  assert.equal(result.status, "TOOL_NOT_REGISTERED");
  assert.equal(result.risk, "CRITICAL");
});

test("unknown divisions fail closed", () => {
  assert.equal(normalizeDivision("SOME_NEW_TEAM"), null);
  const result = evaluatePolicy({ action: "web_search", args: {}, division: "SOME_NEW_TEAM" });
  assert.equal(result.allowed, false);
  assert.equal(result.status, "DIVISION_UNKNOWN");
});

test("division cannot execute tools outside its allowlist", () => {
  const result = evaluatePolicy({ action: "supabase_admin", args: {}, division: "FINANCE" });
  assert.equal(result.allowed, false);
  assert.equal(result.status, "DIVISION_FORBIDDEN");
});

test("high and critical risk actions require Owner approval", () => {
  assert.equal(classifyRisk("gmail_draft").requireApproval, true);
  assert.equal(classifyRisk("run_migration").risk, "CRITICAL");
  assert.equal(evaluatePolicy({ action: "gmail_draft", args: {}, division: "SALES_CRM" }).requireApproval, true);
});

test("protected HRD/KAS and Owner takeover payloads are blocked", () => {
  for (const args of [{ table: "employees" }, { operation: "change owner_id" }, { command: "transfer owner" }]) {
    const result = evaluatePolicy({ action: "supabase_query", args, division: "MASTER" });
    assert.equal(result.allowed, false);
    assert.equal(result.status, "SECURITY_INCIDENT");
  }
});

test("malformed action and args are rejected", () => {
  assert.equal(evaluatePolicy({ action: "", args: {}, division: "MASTER" }).status, "ACTION_INVALID");
  assert.equal(evaluatePolicy({ action: "web_search", args: [], division: "MASTER" }).status, "ARGS_INVALID");
});

test("live Indonesian agent role labels map to the five governed divisions", () => {
  assert.equal(normalizeDivision("Memimpin prospek, pipeline & negosiasi"), "SALES_CRM");
  assert.equal(normalizeDivision("Memimpin biaya, margin >50%, pajak & cash flow"), "FINANCE");
  assert.equal(normalizeDivision("Arsitektur, coding, debugging & build"), "DEVELOPER");
  assert.equal(normalizeDivision("Testing, audit izin & keamanan sistem"), "SECURITY_QA");
  assert.equal(normalizeDivision("Riset web, GitHub & verifikasi sumber"), "RESEARCH_CORE");
});
