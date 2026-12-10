import test from "node:test";
import assert from "node:assert/strict";
import handler from "../api/task-plan.js";

const envKeys = ["SUPABASE_URL","SUPABASE_ANON_KEY","UJANG_OWNER_USER_ID","UJANG_OWNER_EMAIL","UJANG_TASK_PLAN_ENABLED"];
const originalEnv = Object.fromEntries(envKeys.map(key => [key, process.env[key]]));
const originalFetch = globalThis.fetch;
process.env.SUPABASE_URL = "https://supabase.test";
process.env.SUPABASE_ANON_KEY = "anon-test";
process.env.UJANG_OWNER_USER_ID = "owner-test";
process.env.UJANG_OWNER_EMAIL = "owner@example.test";
process.env.UJANG_TASK_PLAN_ENABLED = "true";

const taskId = "123e4567-e89b-42d3-a456-426614174001";
const agentId = "123e4567-e89b-42d3-a456-426614174002";

function response() {
  return {
    statusCode: 200, body: null,
    setHeader() {},
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; },
    end() { return this; }
  };
}

async function invoke(body, options = {}) {
  process.env.UJANG_TASK_PLAN_ENABLED = options.enabled === false ? "false" : "true";
  const calls = [];
  globalThis.fetch = async (input, init = {}) => {
    const url = new URL(input);
    const method = init.method || "GET";
    const payload = init.body ? JSON.parse(init.body) : null;
    calls.push({ url, method, payload });
    if (url.pathname === "/auth/v1/user") return Response.json({ id: "owner-test", email: "owner@example.test" });
    if (url.pathname.endsWith("/ujang_agent_capabilities")) return Response.json(options.capabilities === false ? [] : [{ id: "capability-1" }]);
    if (url.pathname.endsWith("/ujang_policy_rules")) return Response.json(options.rules || []);
    if (url.pathname.endsWith("/ujang_settings")) return Response.json([{ emergency_stopped: Boolean(options.emergencyStopped) }]);
    if (url.pathname.endsWith("/ujang_connector_runtime_controls")) return Response.json([{ master_stop: false }]);
    if (url.pathname.endsWith("/ujang_tasks") && method === "GET") return Response.json([{ id: taskId, title: "Existing task", status: "IN PROGRESS" }]);
    if (url.pathname.endsWith("/ujang_agents") && method === "GET") return Response.json(options.agent ? [options.agent] : []);
    if (url.pathname.endsWith("/ujang_agent_capabilities") && method === "GET") return Response.json(options.capabilities === false ? [] : [{ id: "capability-1" }]);
    if (url.pathname.endsWith("/ujang_policy_rules") && method === "GET") return Response.json(options.rules || []);
    if (url.pathname.endsWith("/ujang_task_steps") && method === "POST") {
      if (options.duplicate) return new Response(JSON.stringify({ message: "duplicate key" }), { status: 409, headers: { "Content-Type": "application/json" } });
      return new Response(JSON.stringify(payload.map((row, index) => ({ id: "step-row-" + index, step_id: row.step_id }))), { status: 201, headers: { "Content-Type": "application/json" } });
    }
    if (url.pathname.endsWith("/ujang_audit_logs") && method === "POST") return new Response(null, { status: 201 });
    throw new Error("Unexpected fetch: " + url.href);
  };
  const req = { method: "POST", headers: { authorization: "Bearer owner-token" }, body };
  const res = response();
  await handler(req, res);
  return { res, calls };
}

test("task plan persists Owner-scoped low-risk steps with idempotency and audit", async () => {
  const { res, calls } = await invoke({
    task_id: taskId,
    steps: [{ id: "research-1", action: "web_search", args: { query: "UJANG" }, division: "RESEARCH_CORE", agent_id: agentId }]
  }, { agent: { id: agentId, role: "Riset web, GitHub & verifikasi sumber", status: "STANDBY" } });
  assert.equal(res.statusCode, 201);
  assert.equal(res.body.status, "CREATED");
  assert.equal(res.body.steps_created, 1);
  assert.equal(res.body.execution_started, false);
  const insert = calls.find(call => call.url.pathname.endsWith("/ujang_task_steps"));
  assert.equal(insert.payload[0].step_status, "PLANNED");
  assert.equal(insert.payload[0].owner_id, "owner-test");
  assert.equal(insert.payload[0].task_id, taskId);
  assert.match(insert.payload[0].idempotency_key, /^[a-f0-9]{64}$/);
});

test("task plan rejects high-risk actions until approval is handled separately", async () => {
  const { res, calls } = await invoke({
    task_id: taskId,
    steps: [{ id: "draft-1", action: "gmail_draft", args: { subject: "Quote" }, division: "SALES_CRM", agent_id: agentId }]
  }, { agent: { id: agentId, role: "Memimpin prospek, pipeline & negosiasi", status: "STANDBY" } });
  assert.equal(res.statusCode, 403);
  assert.equal(res.body.status, "APPROVAL_REQUIRED");
  assert.equal(calls.some(call => call.url.pathname.endsWith("/ujang_task_steps") && call.method === "POST"), false);
});

test("task plan fails closed when Emergency STOP is active", async () => {
  const { res, calls } = await invoke({
    task_id: taskId, steps: [{ id: "read-1", action: "web_search", args: {} }]
  }, { emergencyStopped: true });
  assert.equal(res.statusCode, 403);
  assert.equal(res.body.status, "LOCKDOWN");
  assert.equal(calls.some(call => call.url.pathname.endsWith("/ujang_task_steps")), false);
});

test("task plan reports idempotency conflicts without claiming creation", async () => {
  const { res } = await invoke({
    task_id: taskId, steps: [{ id: "read-1", action: "web_search", args: {} }]
  }, { duplicate: true });
  assert.equal(res.statusCode, 409);
  assert.equal(res.body.status, "DUPLICATE_PLAN");
});

test.after(() => {
  globalThis.fetch = originalFetch;
  for (const key of envKeys) {
    if (originalEnv[key] === undefined) delete process.env[key];
    else process.env[key] = originalEnv[key];
  }
});

test("task plan honors active wildcard policy rules and does not persist unapproved steps", async () => {
  const { res, calls } = await invoke({
    task_id: taskId, steps: [{ id: "read-1", action: "web_search", args: {} }]
  }, {
    rules: [{
      rule_code: "STRICT_NO_FABRICATION_LOCK", target_tool: "*", risk_level: "CRITICAL",
      require_approval: true, allowed_roles: ["OWNER"], active: true
    }]
  });
  assert.equal(res.statusCode, 403);
  assert.equal(res.body.status, "APPROVAL_REQUIRED");
  assert.equal(calls.some(call => call.url.pathname.endsWith("/ujang_task_steps") && call.method === "POST"), false);
});

test("task planning remains disabled until Owner RLS policies are deployed", async () => {
  const { res, calls } = await invoke({
    task_id: taskId, steps: [{ id: "read-1", action: "web_search", args: {} }]
  }, { enabled: false });
  assert.equal(res.statusCode, 503);
  assert.equal(res.body.status, "TASK_PLAN_NOT_ENABLED");
  assert.equal(calls.some(call => call.url.pathname.endsWith("/ujang_task_steps")), false);
});

test("task plan rejects agents without a verified action capability", async () => {
  const { res, calls } = await invoke({
    task_id: taskId,
    steps: [{ id: "research-1", action: "web_search", args: { query: "UJANG" }, division: "RESEARCH_CORE", agent_id: agentId }]
  }, {
    agent: { id: agentId, role: "Riset web, GitHub & verifikasi sumber", status: "STANDBY" },
    capabilities: false
  });
  assert.equal(res.statusCode, 403, JSON.stringify(res.body));
  assert.equal(res.body.status, "AGENT_CAPABILITY_UNVERIFIED");
  assert.equal(calls.some(call => call.url.pathname.endsWith("/ujang_task_steps") && call.method === "POST"), false);
});
