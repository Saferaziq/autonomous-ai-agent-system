import test from "node:test";
import assert from "node:assert/strict";
import { cancelTask, deleteRecord } from "../api/agent-runtime-actions.js";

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

test("deleteRecord checks Owner-scoped task existence before deleting approvals", async () => {
  const calls = [];
  let auditCalls = 0;
  const result = await deleteRecord({
    ...base, table: "ujang_tasks", recordId: "foreign-task", ownerId,
    ownerRest: async args => {
      calls.push(args);
      return { ok: true, status: 200, data: [] };
    },
    writeAuditLog: async () => { auditCalls++; return { ok: true }; }
  });
  assert.equal(result.statusCode, 404);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].method, "GET");
  assert.match(calls[0].query, /owner_id=eq.owner-123/);
  assert.equal(auditCalls, 0);
});

test("deleteRecord removes dependent approvals then the Owner-scoped task and audits", async () => {
  const calls = [];
  const auditEvents = [];
  const result = await deleteRecord({
    ...base, table: "ujang_tasks", recordId: "task-2", ownerId,
    ownerRest: async args => {
      calls.push(args);
      if (args.method === "GET") return { ok: true, status: 200, data: [{ id: "task-2" }] };
      if (args.table === "ujang_approvals") return { ok: true, status: 204, data: null };
      return { ok: true, status: 200, data: [{ id: "task-2" }] };
    },
    writeAuditLog: async args => { auditEvents.push(args); return { ok: true }; }
  });
  assert.equal(result.statusCode, 200);
  assert.equal(result.body.status, "EXECUTED");
  assert.equal(calls[0].method, "GET");
  assert.equal(calls[1].table, "ujang_approvals");
  assert.equal(calls[2].table, "ujang_tasks");
  assert.match(calls[2].query, /owner_id=eq.owner-123/);
  assert.equal(auditEvents[0].eventType, "RUNTIME_DELETE");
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
