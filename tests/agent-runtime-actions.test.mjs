import test from "node:test";
import assert from "node:assert/strict";
import { cancelTask, deleteRecord, createAgent, createSkill, queueDevGoal } from "../lib/ujang/agent-runtime-actions.js";
import { classifyRisk } from "../api/policy-gate.js";

const ownerId = "owner-123";
const base = { sbUrl: "https://supabase.test", sbAnon: "anon-test", bearer: "owner-jwt" };

test("cancelTask updates only the Owner-scoped task, rejects waiting approvals, and audits", async () => {
  const calls = [];
  const ownerRest = async args => {
    calls.push(args);
    if (args.table === "ujang_tasks") return { ok: true, status: 200, data: [{ id: "task-1" }] };
    if (args.table === "ujang_approvals") return { ok: true, status: 204, data: null };
    throw new Error("unexpected table");
  };
  const auditEvents = [];
  const writeAuditLog = async args => { auditEvents.push(args); return { ok: true }; };

  const result = await cancelTask({ ...base, taskId: "task-1", ownerId, ownerRest, writeAuditLog });

  assert.equal(result.statusCode, 200);
  assert.equal(result.body.status, "EXECUTED");
  assert.equal(result.body.approvalsUpdated, true);
  assert.equal(result.body.auditRecorded, true);
  assert.match(calls[0].query, /owner_id=eq.owner-123/);
  assert.deepEqual(calls[0].body, {
    status: "FAILED", verification_note: "Dibatalkan oleh Owner",
    locked_by: null, lease_expires_at: null
  });
  assert.match(calls[1].query, /status=eq.WAITING%20APPROVAL/);
  assert.equal(calls[1].body.status, "REJECTED");
  assert.equal(auditEvents[0].eventType, "RUNTIME_TASK_CANCEL");
});

test("cancelTask never claims execution when no Owner-scoped row is returned", async () => {
  let auditCalls = 0;
  const result = await cancelTask({
    ...base, taskId: "foreign-task", ownerId,
    ownerRest: async () => ({ ok: true, status: 200, data: [] }),
    writeAuditLog: async () => { auditCalls++; return { ok: true }; }
  });
  assert.equal(result.statusCode, 404);
  assert.equal(result.body.status, "NOT_FOUND");
  assert.equal(auditCalls, 0);
});

test("deleteRecord blocks non-allowlisted tables before any database call", async () => {
  let calls = 0;
  const result = await deleteRecord({
    ...base, table: "ujang_hrd_employees", recordId: "x", ownerId,
    ownerRest: async () => { calls++; return { ok: true, data: [] }; },
    writeAuditLog: async () => ({ ok: true })
  });
  assert.equal(result.statusCode, 403);
  assert.equal(calls, 0);
});

test("deleteRecord keeps task deletion disabled until the deployed RPC is explicitly enabled", async () => {
  let calls = 0;
  const result = await deleteRecord({
    ...base, table: "ujang_tasks", recordId: "task-2", ownerId,
    ownerRest: async () => { calls++; return { ok: true, status: 200, data: [{ id: "task-2" }] }; },
    ownerRpc: async () => { calls++; return { ok: true, data: { status: "DELETED" } }; },
    writeAuditLog: async () => ({ ok: true })
  });
  assert.equal(result.statusCode, 409);
  assert.equal(result.body.status, "TRANSACTION_REQUIRED");
  assert.equal(calls, 0);
});

test("deleteRecord calls the exact transactional RPC and requires matching task plus audit confirmation", async () => {
  const rpcCalls = [];
  let auditCalls = 0;
  const result = await deleteRecord({
    ...base, table: "ujang_tasks", recordId: "task-3", ownerId,
    taskDeleteRpcEnabled: true,
    ownerRpc: async args => {
      rpcCalls.push(args);
      return { ok: true, status: 200, data: {
        status: "DELETED", task_id: "task-3", approvals_deleted: 2, audit_recorded: true
      } };
    },
    ownerRest: async () => { throw new Error("REST delete must not be used for task deletion"); },
    writeAuditLog: async () => { auditCalls++; return { ok: true }; }
  });
  assert.equal(result.statusCode, 200);
  assert.equal(result.body.status, "EXECUTED");
  assert.equal(result.body.approvalsDeleted, 2);
  assert.equal(result.body.auditRecorded, true);
  assert.deepEqual(rpcCalls, [{
    ...base, functionName: "ujang_delete_task_transactional", body: { p_task_id: "task-3" }
  }]);
  assert.equal(auditCalls, 0);
});

test("deleteRecord reports child-task and active-lease blockers without claiming deletion", async () => {
  for (const status of ["BLOCKED_CHILD_TASKS", "BLOCKED_ACTIVE_LEASE"]) {
    const result = await deleteRecord({
      ...base, table: "ujang_tasks", recordId: "task-4", ownerId,
      taskDeleteRpcEnabled: true,
      ownerRpc: async () => ({ ok: true, data: { status } }),
      ownerRest: async () => ({ ok: true, data: [] }),
      writeAuditLog: async () => ({ ok: true })
    });
    assert.equal(result.statusCode, 409);
    assert.equal(result.body.status, "BLOCKED");
  }
});

test("deleteRecord never reports task deletion when the RPC or audit confirmation fails", async () => {
  const rpcFailure = await deleteRecord({
    ...base, table: "ujang_tasks", recordId: "task-5", ownerId,
    taskDeleteRpcEnabled: true,
    ownerRpc: async () => ({ ok: false, status: 404, data: { message: "function missing" } }),
    ownerRest: async () => ({ ok: true, data: [] }),
    writeAuditLog: async () => ({ ok: true })
  });
  assert.equal(rpcFailure.statusCode, 503);
  assert.equal(rpcFailure.body.status, "FAILED");

  const incomplete = await deleteRecord({
    ...base, table: "ujang_tasks", recordId: "task-5", ownerId,
    taskDeleteRpcEnabled: true,
    ownerRpc: async () => ({ ok: true, data: {
      status: "DELETED", task_id: "task-5", approvals_deleted: 0, audit_recorded: false
    } }),
    ownerRest: async () => ({ ok: true, data: [] }),
    writeAuditLog: async () => ({ ok: true })
  });
  assert.equal(incomplete.statusCode, 502);
  assert.equal(incomplete.body.status, "UNCONFIRMED");
});

test("deleteRecord never claims deletion when database returns no deleted row", async () => {
  let auditCalls = 0;
  const result = await deleteRecord({
    ...base, table: "ujang_workflows", recordId: "missing", ownerId,
    ownerRest: async () => ({ ok: true, status: 200, data: [] }),
    writeAuditLog: async () => { auditCalls++; return { ok: true }; }
  });
  assert.equal(result.statusCode, 404);
  assert.equal(result.body.status, "NOT_FOUND");
  assert.equal(auditCalls, 0);
});


test("deleteRecord reports PARTIAL when the audit write fails after deletion", async () => {
  const result = await deleteRecord({
    ...base, table: "ujang_workflows", recordId: "workflow-1", ownerId,
    ownerRest: async () => ({ ok: true, status: 200, data: [{ id: "workflow-1" }] }),
    writeAuditLog: async () => ({ ok: false, error: "audit unavailable" })
  });
  assert.equal(result.statusCode, 207);
  assert.equal(result.body.status, "PARTIAL");
  assert.equal(result.body.auditRecorded, false);
});

test("createAgent inserts Owner-scoped agent into ujang_agents and audits", async () => {
  const calls = [];
  const audits = [];
  const result = await createAgent({
    ...base, ownerId,
    payload: { name: "NXA Security Shield", role: "SECURITY_QA", description: "Bug recovery and DDoS watchdog" },
    ownerRest: async args => { calls.push(args); return { ok: true, status: 201, data: [{ id: "agt-1", ...args.body }] }; },
    writeAuditLog: async args => { audits.push(args); return { ok: true }; }
  });
  assert.equal(result.statusCode, 200);
  assert.equal(result.body.status, "VERIFIED");
  assert.equal(calls[0].table, "ujang_agents");
  assert.equal(calls[0].body.owner_id, ownerId);
  assert.equal(calls[0].body.status, "STANDBY");
  assert.equal(audits[0].eventType, "RUNTIME_CREATE_AGENT");
  assert.equal(classifyRisk("create_agent").requireApproval, false);
  assert.equal(classifyRisk("transfer_ownership").requireApproval, true);
});

test("createAgent, createSkill, and queueDevGoal block isolated domains before any DB call", async () => {
  let calls = 0;
  const ownerRest = async () => { calls++; return { ok: true, data: [] }; };
  const writeAuditLog = async () => ({ ok: true });
  for (const bad of ["Kasir Sync", "HRD Payroll", "ASNET Monitor", "ADDR Scanner", "PT Adi Sanggoro"]) {
    const a = await createAgent({ ...base, ownerId, payload: { name: bad }, ownerRest, writeAuditLog });
    const s = await createSkill({ ...base, ownerId, payload: { name: bad }, ownerRest, writeAuditLog });
    const g = await queueDevGoal({ ...base, ownerId, payload: { goal: bad }, ownerRest, writeAuditLog });
    assert.equal(a.statusCode, 403);
    assert.equal(s.statusCode, 403);
    assert.equal(g.statusCode, 403);
  }
  assert.equal(calls, 0);
});

test("createSkill and queueDevGoal write Owner-scoped records and audit", async () => {
  const tables = [];
  const ownerRest = async args => { tables.push(args.table); return { ok: true, status: 201, data: [{ id: "rec-1", ...args.body }] }; };
  const writeAuditLog = async () => ({ ok: true });

  const s = await createSkill({ ...base, ownerId, payload: { name: "DDoS Rate Limit Audit", category: "SECURITY_QA" }, ownerRest, writeAuditLog });
  const g = await queueDevGoal({ ...base, ownerId, payload: { goal: "Add automated regression check for security headers" }, ownerRest, writeAuditLog });

  assert.equal(s.statusCode, 200);
  assert.equal(s.body.status, "VERIFIED");
  assert.equal(g.statusCode, 201);
  assert.equal(g.body.status, "QUEUED");
  assert.equal(g.body.goal_id, g.body.devGoal.id);
  assert.equal(g.body.auditRecorded, true);
  assert.deepEqual(tables, ["ujang_skills", "nxa_dev_goals"]);
});


test("concurrent dev goal submissions reuse the owner's persisted ID", async () => {
  const rows = new Map();
  let audits = 0;
  const ownerRest = async ({ method, query, body }) => {
    if (method === "POST") {
      assert.equal(query, "on_conflict=id");
      if (rows.has(body.id)) return { ok: true, status: 201, data: [] };
      rows.set(body.id, body);
      return { ok: true, status: 201, data: [body] };
    }
    const filters = new URLSearchParams(query);
    assert.equal(filters.get("owner_id"), "eq." + ownerId);
    const row = rows.get(filters.get("id").slice(3));
    return { ok: true, status: 200, data: row ? [row] : [] };
  };
  const args = { ...base, ownerId, payload: { goal: "Validate NXA runtime", checks: ["python-test"] },
    ownerRest, writeAuditLog: async () => { audits++; return { ok: true }; } };
  const [first, second] = await Promise.all([queueDevGoal(args), queueDevGoal(args)]);
  assert.equal(first.body.goal_id, second.body.goal_id);
  assert.deepEqual([first.statusCode, second.statusCode].sort(), [200, 201]);
  assert.equal(rows.size, 1);
  assert.equal(audits, 1);
  const unknown = await queueDevGoal({ ...args, ownerRest: async () => ({ ok: true, status: 201, data: [{ status: "QUEUED" }] }) });
  assert.equal(unknown.body.status, "QUEUE_RECEIPT_UNVERIFIED");
  assert.equal(unknown.body.ok, false);
});
