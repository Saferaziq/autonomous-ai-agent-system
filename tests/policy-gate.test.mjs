import test from "node:test";
import assert from "node:assert/strict";
import handler, { computePayloadHash } from "../api/policy-gate.js";

const envKeys = ["SUPABASE_URL","SUPABASE_ANON_KEY","UJANG_OWNER_USER_ID","UJANG_OWNER_EMAIL"];
const originalEnv = Object.fromEntries(envKeys.map(key => [key, process.env[key]]));
process.env.SUPABASE_URL = "https://supabase.test";
process.env.SUPABASE_ANON_KEY = "anon-test";
process.env.UJANG_OWNER_USER_ID = "owner-test";
process.env.UJANG_OWNER_EMAIL = "owner@example.test";

function makeResponse() {
  return {
    statusCode: 200, headers: {}, body: null,
    setHeader(name, value) { this.headers[name] = value; return this; },
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; },
    end() { return this; }
  };
}

function mockFetch({ agent, emergencyStopped = false, masterStop = false, rules = [], capabilities = true } = {}) {
  const calls = [];
  globalThis.fetch = async (input, init = {}) => {
    const url = new URL(input);
    const method = init.method || "GET";
    calls.push({ url, method, body: init.body ? JSON.parse(init.body) : null });
    if (url.pathname === "/auth/v1/user") {
      return Response.json({ id: "owner-test", email: "owner@example.test" });
    }
    if (url.pathname.endsWith("/ujang_agents")) {
      if (url.searchParams.has("id")) return Response.json(agent ? [agent] : []);
      return Response.json(agent ? [agent] : []);
    }
    if (url.pathname.endsWith("/ujang_agent_capabilities")) return Response.json(capabilities ? [{ id: "capability-1" }] : []);
    if (url.pathname.endsWith("/ujang_policy_rules")) return Response.json(rules);
    if (url.pathname.endsWith("/ujang_settings")) return Response.json([{ emergency_stopped: emergencyStopped }]);
    if (url.pathname.endsWith("/ujang_connector_runtime_controls")) return Response.json([{ master_stop: masterStop }]);
    if (url.pathname.endsWith("/ujang_audit_logs") || url.pathname.endsWith("/ujang_security_events")) {
      return Response.json([], { status: 201 });
    }
    if (url.pathname.endsWith("/ujang_approvals")) return Response.json([]);
    throw new Error("Unexpected fetch: " + url.href);
  };
  return calls;
}

async function invoke(body, fetchOptions = {}) {
  const calls = mockFetch(fetchOptions);
  const req = { method: "POST", headers: { authorization: "Bearer owner-token" }, body };
  const res = makeResponse();
  await handler(req, res);
  return { res, calls };
}

test("agent role is resolved from the Owner-scoped database record", async () => {
  const { res } = await invoke({
    action: "web_search", args: { query: "test" }, agent_id: "agent-research",
    division: "RESEARCH_CORE"
  }, { agent: { id: "agent-research", role: "Riset web, GitHub & verifikasi sumber", status: "STANDBY" } });
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.allowed, true);
  assert.equal(res.body.division, "RESEARCH_CORE");
});

test("client cannot spoof an agent division", async () => {
  const { res } = await invoke({
    action: "web_search", args: {}, agent_id: "agent-research", division: "DEVELOPER"
  }, { agent: { id: "agent-research", role: "Riset web, GitHub & verifikasi sumber", status: "STANDBY" } });
  assert.equal(res.statusCode, 403);
  assert.equal(res.body.status, "AGENT_DIVISION_MISMATCH");
});

test("unknown or missing agent identity fails closed", async () => {
  const { res } = await invoke({
    action: "web_search", args: {}, agent_id: "missing-agent", division: "RESEARCH_CORE"
  });
  assert.equal(res.statusCode, 403);
  assert.equal(res.body.status, "AGENT_NOT_FOUND");
});

test("Emergency STOP blocks a registered agent tool call", async () => {
  const { res } = await invoke({
    action: "web_search", args: {}, agent_id: "agent-research", division: "RESEARCH_CORE"
  }, {
    agent: { id: "agent-research", role: "Riset web, GitHub & verifikasi sumber", status: "STANDBY" },
    emergencyStopped: true
  });
  assert.equal(res.statusCode, 403);
  assert.equal(res.body.status, "LOCKDOWN");
});

test("unknown tools are denied by the server policy gate", async () => {
  const { res } = await invoke({ action: "invented_tool", args: {}, division: "MASTER" });
  assert.equal(res.statusCode, 403);
  assert.equal(res.body.status, "TOOL_NOT_REGISTERED");
});

test("high-risk action returns a payload-bound Owner approval request", async () => {
  const { res } = await invoke({
    action: "gmail_draft", args: { to: "client@example.test", subject: "Quote" },
    agent_id: "agent-sales", division: "SALES_CRM"
  }, { agent: { id: "agent-sales", role: "Memimpin prospek, pipeline & negosiasi", status: "STANDBY" } });
  assert.equal(res.statusCode, 403);
  assert.equal(res.body.status, "WAITING_APPROVAL");
  assert.equal(res.body.risk, "HIGH");
  assert.match(res.body.payload_hash, /^[a-f0-9]{64}$/);
});

test.after(() => {
  for (const key of envKeys) {
    if (originalEnv[key] === undefined) delete process.env[key];
    else process.env[key] = originalEnv[key];
  }
});

test("approval payload hash is stable when approval and agent routing metadata are added", () => {
  const base = { to: "client@example.test", subject: "Quote" };
  const retry = { ...base, approval_id: "approval-1", agent_id: "agent-1", division: "SALES_CRM" };
  assert.equal(computePayloadHash("gmail_draft", base), computePayloadHash("gmail_draft", retry));
});

test("active Owner policy rules can elevate read-only tools to approval-required", async () => {
  const { res } = await invoke({ action: "web_search", args: {}, division: "MASTER" }, {
    rules: [{
      rule_code: "STRICT_NO_FABRICATION_LOCK", target_tool: "*", risk_level: "CRITICAL",
      require_approval: true, allowed_roles: ["OWNER"], active: true
    }]
  });
  assert.equal(res.statusCode, 403);
  assert.equal(res.body.status, "WAITING_APPROVAL");
  assert.equal(res.body.risk, "CRITICAL");
});

test("active Owner policy rules can deny requesters outside allowed_roles", async () => {
  const { res } = await invoke({ action: "web_search", args: {}, division: "MASTER" }, {
    rules: [{
      rule_code: "RESTRICTED_QA_ONLY", target_tool: "*", risk_level: "HIGH",
      require_approval: false, allowed_roles: ["QA_WORKER"], active: true
    }]
  });
  assert.equal(res.statusCode, 403);
  assert.equal(res.body.status, "POLICY_ROLE_FORBIDDEN");
});

test("agent cannot execute a tool without an explicitly verified capability", async () => {
  const { res } = await invoke({
    action: "web_search", args: {}, agent_id: "agent-research", division: "RESEARCH_CORE"
  }, {
    agent: { id: "agent-research", role: "Riset web, GitHub & verifikasi sumber", status: "STANDBY" },
    capabilities: false
  });
  assert.equal(res.statusCode, 403);
  assert.equal(res.body.status, "AGENT_CAPABILITY_UNVERIFIED");
});
