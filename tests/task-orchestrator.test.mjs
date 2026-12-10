import test from "node:test";
import assert from "node:assert/strict";
import { createExecutionPlan, getRunnableSteps, transitionStep } from "../api/task-orchestrator.js";

const base = {
  taskId: "task-1", ownerId: "owner-1", title: "Test plan", division: "MASTER",
  steps: [
    { id: "read", action: "web_search", args: {} },
    { id: "review", action: "browse_url", args: {}, dependsOn: ["read"] },
    { id: "draft", action: "gmail_draft", args: {}, dependsOn: ["read"] }
  ]
};

test("planner creates stable idempotency keys and marks approval-gated actions", () => {
  const a = createExecutionPlan(base);
  const b = createExecutionPlan(base);
  assert.equal(a.steps[0].idempotencyKey, b.steps[0].idempotencyKey);
  assert.equal(a.steps[2].policy.requireApproval, true);
  assert.equal(a.status, "PLANNED");
});

test("planner rejects duplicate IDs, missing dependencies, and cycles", () => {
  assert.throws(() => createExecutionPlan({ ...base, steps: [{ id: "x", action: "web_search" }, { id: "x", action: "web_search" }] }), /DUPLICATE/);
  assert.throws(() => createExecutionPlan({ ...base, steps: [{ id: "x", action: "web_search", dependsOn: ["missing"] }] }), /DEPENDENCY_INVALID/);
  assert.throws(() => createExecutionPlan({ ...base, steps: [{ id: "x", action: "web_search", dependsOn: ["y"] }, { id: "y", action: "web_search", dependsOn: ["x"] }] }), /DEPENDENCY_CYCLE/);
});

test("only low-risk steps with verified dependencies become runnable", () => {
  const plan = createExecutionPlan(base);
  assert.deepEqual(getRunnableSteps(plan).map(step => step.id), ["read"]);
  assert.deepEqual(getRunnableSteps(plan, { read: "VERIFIED" }).map(step => step.id), ["review"]);
});

test("step transitions follow the guarded lifecycle", () => {
  const plan = createExecutionPlan(base);
  const running = transitionStep(plan, "read", "IN_PROGRESS");
  const draft = transitionStep(running, "read", "COMPLETED");
  const verified = transitionStep(draft, "read", "VERIFIED", {
    evidenceUrl: "https://github.com/example/repo/actions/runs/123",
    executorId: "agent-1", verifierId: "qa-agent-2", qaStatus: "PASSED",
    verifiedAt: new Date().toISOString()
  });
  assert.equal(verified.steps[0].status, "VERIFIED");
  assert.throws(() => transitionStep(plan, "read", "VERIFIED"), /INVALID_STEP_TRANSITION/);
  assert.throws(() => transitionStep(draft, "read", "VERIFIED"), /VERIFICATION_REJECTED/);
});
