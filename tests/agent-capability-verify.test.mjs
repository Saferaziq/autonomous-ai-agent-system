import test from "node:test";
import assert from "node:assert/strict";
import handler from "../api/agent-capability-verify.js";

const envKeys = ["SUPABASE_URL","SUPABASE_ANON_KEY","UJANG_OWNER_USER_ID","UJANG_OWNER_EMAIL","UJANG_AGENT_CAPABILITY_VERIFY_RPC_ENABLED"];
const originalEnv = Object.fromEntries(envKeys.map(key => [key, process.env[key]]));
const originalFetch = globalThis.fetch;
process.env.SUPABASE_URL = "https://supabase.test";
process.env.SUPABASE_ANON_KEY = "anon-test";
process.env.UJANG_OWNER_USER_ID = "owner-test";
process.env.UJANG_OWNER_EMAIL = "owner@example.test";

const agentId = "123e4567-e89b-42d3-a456-426614174004";
const capabilityId = "123e4567-e89b-42d3-a456-426614174005";
function makeResponse() {
  return { statusCode: 200, body: null, setHeader() {}, status(code) { this.statusCode=code; return this; }, json(body) { this.body=body; return this; }, end() { return this; } };
}

async function invoke(body, { rpcEnabled = false, verified = false, evidenceUrl = "https://github.com/example/repo/actions/runs/2" } = {}) {
  process.env.UJANG_AGENT_CAPABILITY_VERIFY_RPC_ENABLED = rpcEnabled ? "true" : "false";
  const calls = [];
  globalThis.fetch = async (input, init = {}) => {
    const url = new URL(input); const method = init.method || "GET";
    const payload = init.body ? JSON.parse(init.body) : null; calls.push({ url, method, payload });
    if (url.pathname === "/auth/v1/user") return Response.json({ id: "owner-test", email: "owner@example.test" });
    if (url.pathname.endsWith("/ujang_settings")) return Response.json([{ emergency_stopped: false }]);
    if (url.pathname.endsWith("/ujang_connector_runtime_controls")) return Response.json([{ master_stop: false }]);
    if (url.pathname.endsWith("/ujang_agent_capabilities")) return Response.json([{ id: capabilityId, agent_id: agentId, capability_code: "web_search", verified }]);
    if (url.pathname.endsWith("/ujang_agents")) return Response.json([{ id: agentId, role: "Riset web, GitHub & verifikasi sumber", status: "STANDBY" }]);
    if (url.pathname.endsWith("/rpc/ujang_verify_agent_capability_transactional")) {
      return Response.json({ status: "VERIFIED", capability_id: capabilityId, agent_id: agentId, capability_code: "web_search", qa_run_id: "qa-cap-1", audit_log_id: "audit-cap-1" });
    }
    throw new Error("Unexpected fetch: " + url.href);
  };
  const req = { method: "POST", headers: { authorization: "Bearer owner-token" }, body: { ...body, evidence_url: body.evidence_url || evidenceUrl } };
  const res = makeResponse(); await handler(req, res); return { res, calls };
}

const validBody = {
  capability_id: capabilityId, qa_status: "PASSED", qa_note: "Capability smoke test passed.",
  test_suite: "CAPABILITY_QA", test_cases: [{ case: "web_search", result: "PASSED" }]
};

test("capability verification remains disabled until transactional RPC is deployed", async () => {
  const { res, calls } = await invoke(validBody);
  assert.equal(res.statusCode, 503);
  assert.equal(res.body.status, "RPC_NOT_DEPLOYED");
  assert.equal(calls.some(call => call.url.pathname.includes("/rpc/")), false);
});

test("capability verification rejects placeholder evidence", async () => {
  const { res } = await invoke({ ...validBody, evidence_url: "worker://task/123" }, { rpcEnabled: true });
  assert.equal(res.statusCode, 400);
  assert.equal(res.body.status, "EVIDENCE_REJECTED");
});

test("capability verification rejects already verified rows", async () => {
  const { res } = await invoke(validBody, { verified: true });
  assert.equal(res.statusCode, 409);
  assert.equal(res.body.status, "CAPABILITY_ALREADY_VERIFIED");
});

test("capability verification returns VERIFIED only after transactional RPC evidence", async () => {
  const { res, calls } = await invoke(validBody, { rpcEnabled: true });
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.status, "VERIFIED");
  assert.equal(res.body.qa_run_id, "qa-cap-1");
  const rpc = calls.find(call => call.url.pathname.endsWith("/rpc/ujang_verify_agent_capability_transactional"));
  assert.equal(rpc.payload.p_capability_id, capabilityId);
});

test.after(() => {
  globalThis.fetch = originalFetch;
  for (const key of envKeys) {
    if (originalEnv[key] === undefined) delete process.env[key];
    else process.env[key] = originalEnv[key];
  }
});
