import crypto from "node:crypto";
import { evaluatePolicy } from "./policy-engine.js";
import { validateEvidence } from "./evidence-verifier.js";

const TERMINAL = new Set(["VERIFIED","REJECTED","FAILED","CANCELLED"]);

function stableHash(value) {
  return crypto.createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

export function createExecutionPlan({ taskId, ownerId, title, objective = "", division = "MASTER", steps = [] } = {}) {
  if (!taskId || !ownerId || !title || !Array.isArray(steps) || steps.length === 0) {
    throw new Error("PLAN_INPUT_INVALID");
  }
  const ids = new Set();
  for (const step of steps) {
    if (!step || typeof step.id !== "string" || !step.id.trim() || ids.has(step.id)) {
      throw new Error("STEP_ID_INVALID_OR_DUPLICATE");
    }
    ids.add(step.id);
  }
  for (const step of steps) {
    const dependencies = step.dependsOn || [];
    if (!Array.isArray(dependencies) || dependencies.some(id => !ids.has(id) || id === step.id)) {
      throw new Error("DEPENDENCY_INVALID");
    }
  }

  const byId = new Map(steps.map(step => [step.id, step]));
  const visiting = new Set();
  const visited = new Set();
  function visit(id) {
    if (visiting.has(id)) throw new Error("DEPENDENCY_CYCLE");
    if (visited.has(id)) return;
    visiting.add(id);
    for (const dep of byId.get(id).dependsOn || []) visit(dep);
    visiting.delete(id);
    visited.add(id);
  }
  for (const id of ids) visit(id);

  const normalized = steps.map(step => {
    if (typeof step.action !== "string" || !step.action.trim()) throw new Error("STEP_ACTION_REQUIRED");
    const args = step.args === undefined ? {} : step.args;
    const policy = evaluatePolicy({ action: step.action, args, division: step.division || division });
    return {
      id: step.id,
      title: String(step.title || step.id).slice(0, 160),
      action: step.action,
      args,
      dependsOn: [...(step.dependsOn || [])],
      division: step.division || division,
      agentId: step.agentId || null,
      policy,
      status: "PLANNED",
      idempotencyKey: stableHash({ taskId, stepId: step.id, action: step.action, args })
    };
  });

  return {
    taskId: String(taskId),
    ownerId: String(ownerId),
    title: String(title).slice(0, 240),
    objective: String(objective).slice(0, 4000),
    status: "PLANNED",
    createdAt: new Date().toISOString(),
    steps: normalized
  };
}

export function getRunnableSteps(plan, stepStates = {}) {
  if (!plan || !Array.isArray(plan.steps)) throw new Error("PLAN_INVALID");
  return plan.steps.filter(step => {
    if (step.status !== "PLANNED" || step.policy?.allowed !== true || step.policy?.requireApproval === true) return false;
    const state = stepStates[step.id] || step.status;
    if (TERMINAL.has(state) || state !== "PLANNED") return false;
    return step.dependsOn.every(id => (stepStates[id] || plan.steps.find(item => item.id === id)?.status) === "VERIFIED");
  }).map(step => ({ ...step, status: "READY" }));
}

export function transitionStep(plan, stepId, nextStatus, verification = null) {
  const allowed = {
    PLANNED: new Set(["IN_PROGRESS","BLOCKED"]),
    IN_PROGRESS: new Set(["COMPLETED","FAILED","BLOCKED"]),
    COMPLETED: new Set(["VERIFIED","FAILED"]),
    VERIFIED: new Set(), FAILED: new Set(), BLOCKED: new Set(["PLANNED"])
  };
  const step = plan?.steps?.find(item => item.id === stepId);
  if (!step || !allowed[step.status]?.has(nextStatus)) throw new Error("INVALID_STEP_TRANSITION");
  if (nextStatus === "VERIFIED") {
    const evidence = validateEvidence(verification || {});
    if (!evidence.valid) throw new Error("VERIFICATION_REJECTED:" + evidence.reasons.join(","));
  }
  return {
    ...plan,
    steps: plan.steps.map(item => item.id === stepId ? { ...item, status: nextStatus } : item)
  };
}
