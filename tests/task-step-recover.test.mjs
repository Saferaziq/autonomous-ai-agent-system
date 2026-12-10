import test from "node:test";
import assert from "node:assert/strict";
import handler from "../api/task-step-recover.js";

const envKeys = ["SUPABASE_URL","SUPABASE_ANON_KEY","UJANG_OWNER_USER_ID","UJANG_OWNER_EMAIL","UJANG_TASK_STEP_RECOVERY_RPC_ENABLED"];
const originalEnv = Object.fromEntries(envKeys.map(key => [key, process.env[key]]));
const originalFetch = globalThis.fetch;
process.env.SUPABASE_URL = "https://supabase.test";
process.env.SUPABASE_ANON_KEY = "anon-test";
process.env.UJANG_OWNER_USER_ID = "owner-test";
process.env.UJANG_OWNER_EMAIL = "owner@example.test";

function makeResponse() {
  return { statusCode: 200, body: null, setHeader() {}, status(code) { this.statusCode=code; return this; }, json(body) { this.body=body; return this; }, end() { return this; } };
}

async function invoke(body = {}, { enabled = false, masterStop = false } = {}) {
  process.env.UJANG_TASK_STEP_RECOVERY_RPC_ENABLED = enabled ? "true" : "false";
  const calls = [];
  globalThis.fetch = async (input, init = {}) => {
    const url = new URL(input); const method = init.method || "GET";
    const payload = init.body ? JSON.parse(init.body) : null; calls.push({ url, method, payload });
    if (url.pathname === "/auth/v1/user") return Response.json({ id: "owner-test", email: "owner@example.test" });
    if (url.pathname.endsWith("/ujang_settings")) return Response.json([{ emergency_stopped: false }]);
    if (url.pathname.endsWith("/ujang_connector_runtime_controls")) return Response.json([{ master_stop: masterStop }]);
    if (url.pathname.endsWith("/rpc/ujang_recover_task_steps_transactional")) {
      return Response.json({ status: "RECOVERED", requeued_count: 1, failed_count: 1, steps: [{ step_id: "step-1", status: "PLANNED" }] });
    }
    throw new Error("Unexpected fetch: " + url.href);
  };
  const req = { method: "POST", headers: { authorization: "Bearer owner-token" }, body };
  const res = makeResponse(); await handler(req, res); return { res, calls };
}

test("recovery stays disabled until transactional RPC is deployed", async () => {
  const { res, calls } = await invoke();
  assert.equal(res.statusCode, 503);
  assert.equal(res.body.status, "RECOVERY_RPC_NOT_DEPLOYED");
  assert.equal(calls.some(call => call.url.pathname.includes("/rpc/")), false);
});

test("recovery rejects stale cutoffs less than one minute old", async () => {
  const { res, calls } = await invoke({ stale_before: new Date().toISOString() }, { enabled: true });
  assert.equal(res.statusCode, 400);
  assert.equal(res.body.status, "STALE_CUTOFF_INVALID");
  assert.equal(calls.some(call => call.url.pathname.includes("/rpc/")), false);
});

test("recovery returns database-confirmed requeue and retry exhaustion counts", async () => {
  const staleBefore = new Date(Date.now() - 15 * 60 * 1000).toISOString();
  const { res, calls } = await invoke({ stale_before: staleBefore, limit: 10 }, { enabled: true });
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.status, "RECOVERED");
  assert.equal(res.body.requeued_count, 1);
  assert.equal(res.body.failed_count, 1);
  assert.equal(res.body.execution_started, false);
  const rpc = calls.find(call => call.url.pathname.endsWith("/rpc/ujang_recover_task_steps_transactional"));
  assert.equal(rpc.payload.p_limit, 10);
});

test("Master STOP blocks recovery writes", async () => {
  const { res, calls } = await invoke({}, { enabled: true, masterStop: true });
  assert.equal(res.statusCode, 403);
  assert.equal(res.body.status, "MASTER_STOP");
  assert.equal(calls.some(call => call.url.pathname.includes("/rpc/")), false);
});

test.after(() => {
  globalThis.fetch = originalFetch;
  for (const key of envKeys) {
    if (originalEnv[key] === undefined) delete process.env[key];
    else process.env[key] = originalEnv[key];
  }
});
