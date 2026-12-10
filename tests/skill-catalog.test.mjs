import test from "node:test";
import assert from "node:assert/strict";
import handler, { analyzeSkillCatalog } from "../api/skill-catalog.js";

const envKeys = ["SUPABASE_URL","SUPABASE_ANON_KEY","UJANG_OWNER_USER_ID","UJANG_OWNER_EMAIL"];
const originalEnv = Object.fromEntries(envKeys.map(key => [key, process.env[key]]));
const originalFetch = globalThis.fetch;
process.env.SUPABASE_URL = "https://supabase.test";
process.env.SUPABASE_ANON_KEY = "anon-test";
process.env.UJANG_OWNER_USER_ID = "owner-test";
process.env.UJANG_OWNER_EMAIL = "owner@example.test";

const base = {
  skill_code: "SK-V2-001", name: "Research", category: "RESEARCH", version: "2.0",
  status: "ACTIVE", risk_level: "LOW", quality_score: 90, provenance: "Owner-authored",
  dependencies: [], permission_scope: "read-only", test_cases: [{ name: "smoke" }],
  evidence: "https://github.com/example/repo/actions/runs/1"
};

test("skill catalog excludes duplicates and evidence-less rows from activation eligibility", () => {
  const report = analyzeSkillCatalog([
    { ...base },
    { ...base, name: "Duplicate row" },
    { ...base, skill_code: "SK-V2-002", evidence: "" }
  ]);
  assert.equal(report.total_rows, 3);
  assert.equal(report.distinct_skill_codes, 2);
  assert.equal(report.duplicate_code_count, 1);
  assert.equal(report.duplicate_row_count, 1);
  assert.equal(report.missing_evidence, 1);
  assert.equal(report.activation_eligible, 0);
  assert.equal(report.unverified, 3);
});

test("skill catalog counts distinct V2 codes separately from duplicate rows", () => {
  const rows = [
    ...Array.from({ length: 2 }, () => ({ ...base, skill_code: "SK-V2-001" })),
    { ...base, skill_code: "SK-V2-019" },
    { ...base, skill_code: "SK-V2-020" },
    { ...base, skill_code: "SK-LEGACY-001" }
  ];
  const report = analyzeSkillCatalog(rows);
  assert.equal(report.v2_rows, 4);
  assert.equal(report.v2_distinct_codes, 3);
  assert.equal(report.v2_001_019_distinct_codes, 2);
});

test("skill catalog API is Owner-authenticated and read-only", async () => {
  const calls = [];
  globalThis.fetch = async (input, init = {}) => {
    const url = new URL(input); const method = init.method || "GET";
    calls.push({ url, method });
    if (url.pathname === "/auth/v1/user") return Response.json({ id: "owner-test", email: "owner@example.test" });
    if (url.pathname.endsWith("/ujang_skills")) return Response.json([{ ...base }]);
    throw new Error("Unexpected fetch: " + url.href);
  };
  const res = {
    statusCode: 200, body: null, setHeader() {},
    status(code) { this.statusCode=code; return this; },
    json(body) { this.body=body; return this; },
    end() { return this; }
  };
  await handler({ method: "GET", headers: { authorization: "Bearer owner-token" } }, res);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.status, "READ_ONLY_INVENTORY");
  assert.equal(res.body.skills.activation_eligible, 1);
  assert.ok(calls.every(call => call.method === "GET"));
});

test.after(() => {
  globalThis.fetch = originalFetch;
  for (const key of envKeys) {
    if (originalEnv[key] === undefined) delete process.env[key];
    else process.env[key] = originalEnv[key];
  }
});
