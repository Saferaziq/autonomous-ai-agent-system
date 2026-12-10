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
        return json([{ id: "task-test-001" }]);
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
    assert.ok(taskGet.url.searchParams.get("and")?.includes("lease_expires_at.lt."));
    assert.ok(claim.url.searchParams.get("and")?.includes("lease_expires_at.lt."));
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


test("worker does not generate output when atomic claim loses a concurrent race", async () => {
  const originalFetch = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (input, init = {}) => {
    const url = new URL(input);
    const method = init.method || "GET";
    calls.push({ url, method });
    if (url.hostname === "supabase.test") {
      const table = url.pathname.split("/").pop();
      if (table === "ujang_settings") return json([{ emergency_stopped: false, monthly_budget_usd: 20 }]);
      if (table === "ujang_connector_runtime_controls") return json([{ master_stop: false }]);
      if (table === "ujang_agents") return json([]);
      if (table === "ujang_worker_heartbeats") return new Response(null, { status: 201 });
      if (table === "ujang_tasks" && method === "GET") return json([{
        id: "task-race-001", title: "Concurrent claim", objective: "No duplicate execution",
        owner_id: "owner-test", status: "IN PROGRESS", locked_by: null,
        lease_expires_at: null
      }]);
      if (table === "ujang_tasks" && method === "PATCH") return json([]);
    }
    throw new Error("AI provider must not be called after losing claim");
  };
  try {
    let scheduled;
    worker.scheduled({}, {
      CLOUDFLARE_CRON_ENABLED: "true", SUPABASE_URL: "https://supabase.test",
      SUPABASE_SERVICE_ROLE_KEY: "test-only", UJANG_OWNER_USER_ID: "owner-test"
    }, { waitUntil(promise) { scheduled = promise; } });
    await scheduled;
    const taskPatches = calls.filter(call => call.url.pathname.endsWith("/ujang_tasks") && call.method === "PATCH");
    assert.equal(taskPatches.length, 1);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("worker discards a completed draft when its execution lease is no longer current", async () => {
  const originalFetch = globalThis.fetch;
  const calls = [];
  let patchCount = 0;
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
        id: "task-stale-001", title: "Stale result", objective: "Newer execution owns task",
        owner_id: "owner-test", status: "IN PROGRESS", locked_by: "OLD_WORKER",
        lease_expires_at: "2020-01-01T00:00:00.000Z"
      }]);
      if (table === "ujang_tasks" && method === "PATCH") {
        patchCount++;
        return patchCount === 1 ? json([{ id: "task-stale-001" }]) : json([]);
      }
    }
    if (url.hostname === "generativelanguage.googleapis.com") return json({
      candidates: [{ content: { parts: [{ text: "Draft yang tidak boleh menimpa eksekusi baru." }] } }]
    });
    throw new Error("Unexpected fetch: " + url.href);
  };
  try {
    let scheduled;
    worker.scheduled({}, {
      CLOUDFLARE_CRON_ENABLED: "true", SUPABASE_URL: "https://supabase.test",
      SUPABASE_SERVICE_ROLE_KEY: "test-only", UJANG_OWNER_USER_ID: "owner-test",
      GEMINI_API_KEY: "test-only"
    }, { waitUntil(promise) { scheduled = promise; } });
    await scheduled;
    const taskPatches = calls.filter(call => call.url.pathname.endsWith("/ujang_tasks") && call.method === "PATCH");
    assert.equal(taskPatches.length, 2);
    assert.match(taskPatches[1].url.searchParams.get("execution_id"), /^eq\.cf_/);
    assert.equal(taskPatches[1].url.searchParams.get("locked_by"), "eq.CLOUDFLARE_AUTONOMOUS_EXECUTOR");
  } finally {
    globalThis.fetch = originalFetch;
  }
});


test("worker schedules a bounded retry after provider failure", async () => {
  const originalFetch = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (input, init = {}) => {
    const url = new URL(input);
    const method = init.method || "GET";
    const body = init.body ? JSON.parse(init.body) : null;
    calls.push({ url, method, body });
    if (url.hostname === "supabase.test") {
      const table = url.pathname.split("/").pop();
      if (table === "ujang_settings") return json([{ emergency_stopped: false, monthly_budget_usd: 20 }]);
      if (table === "ujang_connector_runtime_controls") return json([{ master_stop: false }]);
      if (table === "ujang_agents") return json([]);
      if (table === "ujang_worker_heartbeats") return new Response(null, { status: 201 });
      if (table === "ujang_tasks" && method === "GET") return json([{
        id: "task-retry-001", title: "Retry transient failure", objective: "Bounded retry",
        owner_id: "owner-test", status: "IN PROGRESS", retry_count: 0,
        locked_by: null, lease_expires_at: null
      }]);
      if (table === "ujang_tasks" && method === "PATCH") return json([{ id: "task-retry-001" }]);
    }
    throw new Error("Simulated provider unavailable");
  };
  try {
    let scheduled;
    worker.scheduled({}, {
      CLOUDFLARE_CRON_ENABLED: "true", SUPABASE_URL: "https://supabase.test",
      SUPABASE_SERVICE_ROLE_KEY: "test-only", UJANG_OWNER_USER_ID: "owner-test",
      GEMINI_API_KEY: "bad-test-key"
    }, { waitUntil(promise) { scheduled = promise; } });
    await scheduled;
    const patch = calls.find(call => call.url.pathname.endsWith("/ujang_tasks") && call.method === "PATCH" && call.body?.retry_count === 1);
    assert.ok(patch);
    assert.equal(patch.body.status, "IN PROGRESS");
    assert.equal(patch.body.locked_by, null);
    assert.equal(patch.body.lease_expires_at, null);
    assert.match(patch.body.verification_note, /attempt 1\/3/);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("worker marks task FAILED after the bounded retry budget is exhausted", async () => {
  const originalFetch = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (input, init = {}) => {
    const url = new URL(input);
    const method = init.method || "GET";
    const body = init.body ? JSON.parse(init.body) : null;
    calls.push({ url, method, body });
    if (url.hostname === "supabase.test") {
      const table = url.pathname.split("/").pop();
      if (table === "ujang_settings") return json([{ emergency_stopped: false, monthly_budget_usd: 20 }]);
      if (table === "ujang_connector_runtime_controls") return json([{ master_stop: false }]);
      if (table === "ujang_agents") return json([]);
      if (table === "ujang_worker_heartbeats") return new Response(null, { status: 201 });
      if (table === "ujang_tasks" && method === "GET") return json([{
        id: "task-retry-exhausted", title: "Retry exhausted", objective: "Stop after three attempts",
        owner_id: "owner-test", status: "IN PROGRESS", retry_count: 2,
        locked_by: null, lease_expires_at: null
      }]);
      if (table === "ujang_tasks" && method === "PATCH") return json([{ id: "task-retry-exhausted" }]);
    }
    throw new Error("Simulated provider unavailable");
  };
  try {
    let scheduled;
    worker.scheduled({}, {
      CLOUDFLARE_CRON_ENABLED: "true", SUPABASE_URL: "https://supabase.test",
      SUPABASE_SERVICE_ROLE_KEY: "test-only", UJANG_OWNER_USER_ID: "owner-test",
      GEMINI_API_KEY: "bad-test-key"
    }, { waitUntil(promise) { scheduled = promise; } });
    await scheduled;
    const patch = calls.find(call => call.url.pathname.endsWith("/ujang_tasks") && call.method === "PATCH" && call.body?.retry_count === 3);
    assert.ok(patch);
    assert.equal(patch.body.status, "FAILED");
    assert.equal(patch.body.locked_by, null);
    assert.match(patch.body.verification_note, /Batas percobaan tercapai/);
  } finally {
    globalThis.fetch = originalFetch;
  }
});


test("worker skips tasks whose retry budget is already exhausted", async () => {
  const originalFetch = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (input, init = {}) => {
    const url = new URL(input);
    const method = init.method || "GET";
    calls.push({ url, method });
    if (url.hostname === "supabase.test") {
      const table = url.pathname.split("/").pop();
      if (table === "ujang_settings") return json([{ emergency_stopped: false, monthly_budget_usd: 20 }]);
      if (table === "ujang_connector_runtime_controls") return json([{ master_stop: false }]);
      if (table === "ujang_agents") return json([]);
      if (table === "ujang_worker_heartbeats") return new Response(null, { status: 201 });
      if (table === "ujang_tasks" && method === "GET") return json([]);
    }
    throw new Error("No claim or AI call should occur after retry exhaustion");
  };
  try {
    let scheduled;
    worker.scheduled({}, {
      CLOUDFLARE_CRON_ENABLED: "true", SUPABASE_URL: "https://supabase.test",
      SUPABASE_SERVICE_ROLE_KEY: "test-only", UJANG_OWNER_USER_ID: "owner-test"
    }, { waitUntil(promise) { scheduled = promise; } });
    await scheduled;
    assert.equal(calls.filter(call => call.url.pathname.endsWith("/ujang_tasks") && call.method === "PATCH").length, 0);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("worker does not claim a task while dependencies are not independently VERIFIED", async () => {
  const originalFetch = globalThis.fetch;
  const dependencyId = "123e4567-e89b-42d3-a456-426614174000";
  const calls = [];
  globalThis.fetch = async (input, init = {}) => {
    const url = new URL(input);
    const method = init.method || "GET";
    const body = init.body ? JSON.parse(init.body) : null;
    calls.push({ url, method, body });
    if (url.hostname === "supabase.test") {
      const table = url.pathname.split("/").pop();
      if (table === "ujang_settings") return json([{ emergency_stopped: false, monthly_budget_usd: 20 }]);
      if (table === "ujang_connector_runtime_controls") return json([{ master_stop: false }]);
      if (table === "ujang_agents") return json([]);
      if (table === "ujang_worker_heartbeats") return new Response(null, { status: 201 });
      if (table === "ujang_tasks" && method === "GET" && url.searchParams.has("status")) return json([{
        id: "task-dependent-001", title: "Dependent task", objective: "Wait for verified dependency",
        owner_id: "owner-test", status: "IN PROGRESS", locked_by: null,
        lease_expires_at: null, dependencies: [dependencyId]
      }]);
      if (table === "ujang_tasks" && method === "GET" && url.searchParams.has("id")) return json([{
        id: dependencyId, status: "COMPLETED", qa_status: "UNVERIFIED"
      }]);
      if (table === "ujang_tasks" && method === "PATCH") throw new Error("Blocked dependency must not be claimed");
    }
    throw new Error("Unexpected fetch: " + url.href);
  };
  try {
    let scheduled;
    worker.scheduled({}, {
      CLOUDFLARE_CRON_ENABLED: "true", SUPABASE_URL: "https://supabase.test",
      SUPABASE_SERVICE_ROLE_KEY: "test-only", UJANG_OWNER_USER_ID: "owner-test"
    }, { waitUntil(promise) { scheduled = promise; } });
    await scheduled;
    assert.equal(calls.filter(call => call.url.pathname.endsWith("/ujang_tasks") && call.method === "PATCH").length, 0);
    const heartbeat = calls.find(call => call.url.pathname.endsWith("/ujang_worker_heartbeats"));
    assert.equal(heartbeat.body.status, "BLOCKED_DEPENDENCY");
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("worker proceeds only after every dependency is VERIFIED with passed QA", async () => {
  const originalFetch = globalThis.fetch;
  const dependencyId = "123e4567-e89b-42d3-a456-426614174000";
  const calls = [];
  globalThis.fetch = async (input, init = {}) => {
    const url = new URL(input);
    const method = init.method || "GET";
    const body = init.body ? JSON.parse(init.body) : null;
    calls.push({ url, method, body });
    if (url.hostname === "supabase.test") {
      const table = url.pathname.split("/").pop();
      if (table === "ujang_settings") return json([{ emergency_stopped: false, monthly_budget_usd: 20 }]);
      if (table === "ujang_connector_runtime_controls") return json([{ master_stop: false }]);
      if (table === "ujang_agents") return json([]);
      if (table === "ujang_worker_heartbeats") return new Response(null, { status: 201 });
      if (table === "ujang_tasks" && method === "GET" && url.searchParams.has("status")) return json([{
        id: "task-dependent-002", title: "Dependent task", objective: "Run after verified dependency",
        owner_id: "owner-test", status: "IN PROGRESS", locked_by: null,
        lease_expires_at: null, dependencies: [dependencyId]
      }]);
      if (table === "ujang_tasks" && method === "GET" && url.searchParams.has("id")) return json([{
        id: dependencyId, status: "VERIFIED", qa_status: "PASSED"
      }]);
      if (table === "ujang_tasks" && method === "PATCH") return json([{ id: "task-dependent-002" }]);
    }
    if (url.hostname === "generativelanguage.googleapis.com") return json({
      candidates: [{ content: { parts: [{ text: "Draft hasil tugas dependen yang cukup panjang." }] } }]
    });
    throw new Error("Unexpected fetch: " + url.href);
  };
  try {
    let scheduled;
    worker.scheduled({}, {
      CLOUDFLARE_CRON_ENABLED: "true", SUPABASE_URL: "https://supabase.test",
      SUPABASE_SERVICE_ROLE_KEY: "test-only", UJANG_OWNER_USER_ID: "owner-test",
      GEMINI_API_KEY: "test-only"
    }, { waitUntil(promise) { scheduled = promise; } });
    await scheduled;
    const patches = calls.filter(call => call.url.pathname.endsWith("/ujang_tasks") && call.method === "PATCH");
    assert.equal(patches.length, 2);
    assert.equal(patches[0].body.locked_by, "CLOUDFLARE_AUTONOMOUS_EXECUTOR");
    assert.equal(patches[1].body.status, "UNVERIFIED");
  } finally {
    globalThis.fetch = originalFetch;
  }
});
