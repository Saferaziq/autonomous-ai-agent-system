import test from "node:test";
import assert from "node:assert/strict";
import handler from "../api/agent-capability-enroll.js";

const envKeys = ["SUPABASE_URL","SUPABASE_ANON_KEY","UJANG_OWNER_USER_ID","UJANG_OWNER_EMAIL","UJANG_AGENT_CAPABILITY_ENROLL_ENABLED"];
const originalEnv = Object.fromEntries(envKeys.map(key => [key, process.env[key]]));
const originalFetch = globalThis.fetch;
process.env.SUPABASE_URL = "https://supabase.test";
process.env.SUPABASE_ANON_KEY = "anon-test";
process.env.UJANG_OWNER_USER_ID = "owner-test";
process.env.UJANG_OWNER_EMAIL = "owner@example.test";

const agentId = "123e4567-e89b-42d3-a456-426614174004";
function makeResponse() {
  return { statusCode: 200, body: null, setHeader() {}, status(code) { this.statusCode=code; return this; }, json(body) { this.body=body; return this; }, end() { return this; } };
}

async function invoke(body, { enabled = false, existing = [], agentRole = "Riset web, GitHub & verifikasi sumber" } = {}) {
  process.env.UJANG_AGENT_CAPABILITY_ENROLL_ENABLED = enabled ? "true" : "false";
  const calls = [];
  globalThis.fetch = async (input, init = {}) => {
    const url = new URL(input); const method = init.method || "GET";
    const payload = init.body ? JSON.parse(init.body) : null; calls.push({ url, method, payload });
    if (url.pathname === "/auth/v1/user") return Response.json({ id: "owner-test", email: "owner@example.test" });
    if (url.pathname.endsWith("/ujang_settings")) return Response.json([{ emergency_stopped: false }]);
    if (url.pathname.endsWith("/ujang_connector_runtime_controls")) return Response.json([{ master_stop: false }]);
    if (url.pathname.endsWith("/ujang_agents")) return Response.json([{ id: agentId, role: agentRole, status: "STANDBY" }]);
    if (url.pathname.endsWith("/ujang_agent_capabilities") && method === "GET") return Response.json(existing);
    if (url.pathname.endsWith("/ujang_agent_capabilities") && method === "POST") {
      return Response.json([{ id: "capability-row-1", verified: false, capability_code: payload.capability_code }]);
    }
    if (url.pathname.endsWith("/ujang_audit_logs") && method === "POST") return new Response(null, { status: 201 });
    throw new Error("Unexpected fetch: " + url.href);
  };
  const req = { method: "POST", headers: { authorization: "Bearer owner-token" }, body };
  const res = makeResponse(); await handler(req, res); return { res, calls };
}

test("capability enrollment is disabled until explicitly enabled", async () => {
  const { res, calls } = await invoke({ agent_id: agentId, capability_code: "web_search" });
  assert.equal(res.statusCode, 503);
  assert.equal(res.body.status, "CAPABILITY_ENROLL_DISABLED");
  assert.equal(calls.some(call => call.url.pathname.endsWith("/ujang_agent_capabilities")), false);
});

test("Owner can register only an unverified capability for an allowed division tool", async () => {
  const { res, calls } = await invoke({
    agent_id: agentId, capability_code: "web_search", description: "Verified web research tool"
  }, { enabled: true });
  assert.equal(res.statusCode, 201);
  assert.equal(res.body.status, "REGISTERED_UNVERIFIED");
  const insert = calls.find(call => call.url.pathname.endsWith("/ujang_agent_capabilities") && call.method === "POST");
  assert.equal(insert.payload.verified, false);
});

test("capability enrollment rejects tools outside the agent division", async () => {
  const { res } = await invoke({
    agent_id: agentId, capability_code: "gmail_draft"
  }, { enabled: true });
  assert.equal(res.statusCode, 403);
  assert.equal(res.body.status, "CAPABILITY_NOT_ALLOWED");
});

test("capability enrollment rejects duplicate rows", async () => {
  const { res } = await invoke({
    agent_id: agentId, capability_code: "web_search"
  }, { enabled: true, existing: [{ id: "existing-cap", verified: false }] });
  assert.equal(res.statusCode, 409);
  assert.equal(res.body.status, "CAPABILITY_ALREADY_REGISTERED");
});

test.after(() => {
  globalThis.fetch = originalFetch;
  for (const key of envKeys) {
    if (originalEnv[key] === undefined) delete process.env[key];
    else process.env[key] = originalEnv[key];
  }
});
