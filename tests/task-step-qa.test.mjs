import test from "node:test";
import assert from "node:assert/strict";
import handler from "../api/task-step-qa.js";

const envKeys = ["SUPABASE_URL","SUPABASE_ANON_KEY","UJANG_OWNER_USER_ID","UJANG_OWNER_EMAIL","UJANG_TASK_STEP_QA_RPC_ENABLED"];
const originalEnv = Object.fromEntries(envKeys.map(key => [key, process.env[key]]));
const originalFetch = globalThis.fetch;
process.env.SUPABASE_URL = "https://supabase.test";
process.env.SUPABASE_ANON_KEY = "anon-test";
process.env.UJANG_OWNER_USER_ID = "owner-test";
process.env.UJANG_OWNER_EMAIL = "owner@example.test";

const stepId = "123e4567-e89b-42d3-a456-426614174003";
const agentId = "123e4567-e89b-42d3-a456-426614174004";

function makeResponse() {
  return {
    statusCode: 200, body: null, setHeader() {},
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; },
    end() { return this; }
  };
}

async function invoke(body, { rpcEnabled = false, stepStatus = "COMPLETED", evidenceUrl = "https://github.com/example/repo/actions/runs/1" } = {}) {
  process.env.UJANG_TASK_STEP_QA_RPC_ENABLED = rpcEnabled ? "true" : "false";
  const calls = [];
  globalThis.fetch = async (input, init = {}) => {
    const url = new URL(input);
    const method = init.method || "GET";
    const payload = init.body ? JSON.parse(init.body) : null;
    calls.push({ url, method, payload });
    if (url.pathname === "/auth/v1/user") return Response.json({ id: "owner-test", email: "owner@example.test" });
    if (url.pathname.endsWith("/ujang_settings")) return Response.json([{ emergency_stopped: false }]);
    if (url.pathname.endsWith("/ujang_connector_runtime_controls")) return Response.json([{ master_stop: false }]);
    if (url.pathname.endsWith("/ujang_task_steps") && method === "GET") return Response.json([{
      id: stepId, task_id: "task-parent", step_id: "research-1", execution_id: "plan-test",
      step_status: stepStatus, input_payload: { agent_id: agentId }
    }]);
    if (url.pathname.endsWith("/rpc/ujang_verify_task_step_transactional") && method === "POST") {
      return Response.json({
        status: "VERIFIED", task_step_id: stepId, qa_run_id: "qa-run-1",
        audit_log_id: "audit-1", verified_at: new Date().toISOString()
      });
    }
    throw new Error("Unexpected fetch: " + url.href);
  };
  const req = {
    method: "POST",
    headers: { authorization: "Bearer owner-token" },
    body: { ...body, evidence_url: body.evidence_url || evidenceUrl }
  };
  const res = makeResponse();
  await handler(req, res);
  return { res, calls };
}

const validBody = {
  task_step_id: stepId, qa_status: "PASSED", qa_note: "Hasil QA diperiksa dan cocok.",
  test_suite: "INDEPENDENT_QA",
  test_cases: [{ case: "Evidence review", result: "PASSED" }]
};

test("QA endpoint validates evidence and refuses activation before SQL RPC deployment", async () => {
  const { res, calls } = await invoke(validBody);
  assert.equal(res.statusCode, 503);
  assert.equal(res.body.status, "RPC_NOT_DEPLOYED");
  assert.equal(calls.some(call => call.url.pathname.includes("/rpc/")), false);
});

test("QA endpoint refuses to verify steps that are not completed", async () => {
  const { res } = await invoke(validBody, { rpcEnabled: true, stepStatus: "PLANNED" });
  assert.equal(res.statusCode, 409);
  assert.equal(res.body.status, "TASK_STEP_NOT_COMPLETED");
});

test("QA endpoint rejects placeholder evidence", async () => {
  const { res } = await invoke({ ...validBody, evidence_url: "worker://task/123" }, { rpcEnabled: true });
  assert.equal(res.statusCode, 400);
  assert.equal(res.body.status, "EVIDENCE_REJECTED");
});

test("QA endpoint reports VERIFIED only after transactional RPC returns matching evidence", async () => {
  const { res, calls } = await invoke(validBody, { rpcEnabled: true });
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.status, "VERIFIED");
  assert.equal(res.body.qa_run_id, "qa-run-1");
  const rpc = calls.find(call => call.url.pathname.endsWith("/rpc/ujang_verify_task_step_transactional"));
  assert.equal(rpc.payload.p_task_step_id, stepId);
  assert.equal(rpc.payload.p_evidence_url, "https://github.com/example/repo/actions/runs/1");
});

test.after(() => {
  globalThis.fetch = originalFetch;
  for (const key of envKeys) {
    if (originalEnv[key] === undefined) delete process.env[key];
    else process.env[key] = originalEnv[key];
  }
});
