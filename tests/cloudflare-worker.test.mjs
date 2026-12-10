import test from "node:test";
import assert from "node:assert/strict";
import worker from "../cloudflare/worker.mjs";

const json = (value, status = 200) => new Response(JSON.stringify(value), {
  status,
  headers: { "Content-Type": "application/json" }
});

test("worker reclaims an expired lease and stores AI output as UNVERIFIED", async () => {
  const originalFetch = globalThis.fetch;
  const calls = [];
  let taskPatchCount = 0;
  globalThis.fetch = async (input, init = {}) => {
    const url = new URL(input);
    const method = init.method || "GET";
    calls.push({ url, method, body: init.body ? JSON.parse(init.body) : null });
    if (url.hostname === "supabase.test") {
      const table = url.pathname.split("/").pop();
      if (table === "ujang_settings") return json([{ emergency_stopped: false, monthly_budget_usd: 20 }]);
      if (table === "ujang_connector_runtime_controls") return json([{ master_stop: false }]);
      if (table === "ujang_agents") return json([]);
      if (table === "ujang_worker_heartbeats") return new Response(null, { status: 201 });
      if (table === "ujang_tasks" && method === "GET") return json([{
        id: "task-test-001", title: "Test lease recovery",
        objective: "Verify stale task can be reclaimed", owner_id: "owner-test",
        status: "IN PROGRESS", locked_by: "OLD_WORKER",
        lease_expires_at: "2020-01-01T00:00:00.000Z"
      }]);
      if (table === "ujang_tasks" && method === "PATCH") {
        taskPatchCount += 1;
        if (taskPatchCount === 1) return json([{ id: "task-test-001" }]);
        return new Response(null, { status: 204 });
      }
    }
    if (url.hostname === "generativelanguage.googleapis.com") return json({
      candidates: [{ content: { parts: [{ text: "Draft hasil pengujian worker yang cukup panjang." }] } }]
    });
    throw new Error("Unexpected fetch: " + url.href);
  };
  try {
    const env = {
      CLOUDFLARE_CRON_ENABLED: "true", SUPABASE_URL: "https://supabase.test",
      SUPABASE_SERVICE_ROLE_KEY: "test-only", UJANG_OWNER_USER_ID: "owner-test",
      GEMINI_API_KEY: "test-only"
    };
    let scheduled;
    worker.scheduled({}, env, { waitUntil(promise) { scheduled = promise; } });
    await scheduled;
    const taskGet = calls.find(call => call.url.pathname.endsWith("/ujang_tasks") && call.method === "GET");
    const patches = calls.filter(call => call.url.pathname.endsWith("/ujang_tasks") && call.method === "PATCH");
    const claim = patches[0], save = patches[1];
    assert.ok(taskGet.url.searchParams.get("or")?.includes("lease_expires_at.lt."));
    assert.ok(claim.url.searchParams.get("or")?.includes("lease_expires_at.lt."));
    assert.equal(claim.body.locked_by, "CLOUDFLARE_AUTONOMOUS_EXECUTOR");
    assert.ok(Date.parse(claim.body.lease_expires_at) > Date.now());
    assert.equal(save.body.status, "UNVERIFIED");
    assert.equal(save.body.qa_status, "UNVERIFIED");
    assert.equal(save.body.evidence_url, null);
    assert.equal(save.body.completed_at, null);
    assert.equal(save.body.locked_by, null);
    assert.equal(save.body.lease_expires_at, null);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("worker cron remains disabled unless explicitly enabled", async () => {
  const originalFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async () => { calls += 1; throw new Error("fetch must not run"); };
  try {
    let scheduled;
    worker.scheduled({}, { CLOUDFLARE_CRON_ENABLED: "false" }, {
      waitUntil(promise) { scheduled = promise; }
    });
    await scheduled;
    assert.equal(calls, 0);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
