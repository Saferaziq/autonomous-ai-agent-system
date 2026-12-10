import crypto from "node:crypto";
import { applyStrictCors, verifyOwnerSession, checkRuntimeStops } from "./_security.js";
import { createExecutionPlan } from "./task-orchestrator.js";
import { normalizeDivision, applyOwnerPolicyRules } from "./policy-engine.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

async function readRows(url, sbAnon, bearer) {
  const response = await fetch(url, { headers: { apikey: sbAnon, Authorization: `Bearer ${bearer}` } });
  if (!response.ok) return { ok: false, status: response.status, rows: [] };
  const rows = await response.json().catch(() => null);
  return { ok: Array.isArray(rows), status: response.status, rows: Array.isArray(rows) ? rows : [] };
}

export default async function handler(req, res) {
  const cors = applyStrictCors(req, res, "POST, OPTIONS");
  if (!cors.ok) return res.status(403).json({ ok: false, status: "CORS_FORBIDDEN" });
  if (req.method === "OPTIONS") return res.status(200).end();
  if (req.method !== "POST") return res.status(405).json({ ok: false, status: "METHOD_NOT_ALLOWED" });

  const auth = await verifyOwnerSession(req);
  if (!auth.ok) return res.status(auth.status).json({ ok: false, status: auth.code, reason: auth.reason });
  const { user, bearer, sbUrl, sbAnon } = auth;

  if (process.env.UJANG_TASK_PLAN_ENABLED !== "true") {
    return res.status(503).json({
      ok: false, status: "TASK_PLAN_NOT_ENABLED",
      reason: "Task planning belum diaktifkan. Owner RLS policies belum diterapkan pada ujang_task_steps."
    });
  }

  let body;
  try { body = typeof req.body === "string" ? JSON.parse(req.body || "{}") : req.body; }
  catch { return res.status(400).json({ ok: false, status: "BAD_REQUEST", reason: "JSON tidak valid." }); }
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return res.status(400).json({ ok: false, status: "BAD_REQUEST", reason: "Body harus berupa object JSON." });
  }
  const taskId = String(body.task_id || "").trim();
  if (!UUID.test(taskId)) return res.status(400).json({ ok: false, status: "TASK_ID_INVALID" });
  if (!Array.isArray(body.steps) || body.steps.length < 1 || body.steps.length > 30) {
    return res.status(400).json({ ok: false, status: "STEPS_INVALID", reason: "Rencana harus berisi 1 sampai 30 langkah." });
  }

  const stops = await checkRuntimeStops({ sbUrl, sbAnon, bearer, ownerId: user.id });
  if (!stops.ok) return res.status(stops.status).json({ ok: false, status: stops.code, reason: stops.reason });

  const parentResult = await readRows(
    `${sbUrl}/rest/v1/ujang_tasks?select=id,status,title&owner_id=eq.${encodeURIComponent(user.id)}&id=eq.${encodeURIComponent(taskId)}&limit=1`,
    sbAnon, bearer
  );
  if (!parentResult.ok) return res.status(503).json({ ok: false, status: "TASK_LOOKUP_FAILED" });
  if (parentResult.rows.length !== 1) return res.status(404).json({ ok: false, status: "TASK_NOT_FOUND" });

  const normalizedInputs = [];
  const agentIds = new Set();
  for (const step of body.steps) {
    if (!step || typeof step !== "object" || Array.isArray(step)) {
      return res.status(400).json({ ok: false, status: "STEP_INVALID" });
    }
    const requestedDivision = normalizeDivision(step.division || body.division || "MASTER");
    if (!requestedDivision) return res.status(403).json({ ok: false, status: "DIVISION_UNKNOWN" });
    const agentId = String(step.agent_id || step.agentId || "").trim();
    if (agentId && !UUID.test(agentId)) return res.status(400).json({ ok: false, status: "AGENT_ID_INVALID" });
    if (requestedDivision !== "MASTER" && !agentId) {
      return res.status(403).json({ ok: false, status: "AGENT_ID_REQUIRED", reason: "Setiap langkah agen wajib menyertakan agent_id." });
    }
    if (agentId) agentIds.add(agentId);
    normalizedInputs.push({ ...step, division: requestedDivision, agentId: agentId || null });
  }

  const agentsById = new Map();
  if (agentIds.size) {
    const agentResult = await readRows(
      `${sbUrl}/rest/v1/ujang_agents?select=id,role,status&owner_id=eq.${encodeURIComponent(user.id)}&id=in.(${[...agentIds].map(encodeURIComponent).join(",")})`,
      sbAnon, bearer
    );
    if (!agentResult.ok) return res.status(503).json({ ok: false, status: "AGENT_LOOKUP_FAILED" });
    for (const agent of agentResult.rows) agentsById.set(agent.id, agent);
  }

  const steps = [];
  for (const step of normalizedInputs) {
    let division = step.division;
    if (step.agentId) {
      const agent = agentsById.get(step.agentId);
      if (!agent) return res.status(403).json({ ok: false, status: "AGENT_NOT_FOUND", step_id: step.id });
      if (["PAUSED","DISABLED"].includes(String(agent.status || "").toUpperCase())) {
        return res.status(403).json({ ok: false, status: "AGENT_STOPPED", step_id: step.id });
      }
      const actualDivision = normalizeDivision(agent.role);
      if (!actualDivision || actualDivision === "MASTER") {
        return res.status(403).json({ ok: false, status: "AGENT_ROLE_UNKNOWN", step_id: step.id });
      }
      if (division !== "MASTER" && division !== actualDivision) {
        return res.status(403).json({ ok: false, status: "AGENT_DIVISION_MISMATCH", step_id: step.id });
      }
      division = actualDivision;
    }
    if (step.agentId) {
      const capabilityResult = await readRows(
        `${sbUrl}/rest/v1/ujang_agent_capabilities?select=id&owner_id=eq.${encodeURIComponent(user.id)}&agent_id=eq.${encodeURIComponent(step.agentId)}&capability_code=eq.${encodeURIComponent(step.action)}&verified=eq.true&limit=1`,
        sbAnon, bearer
      );
      if (!capabilityResult.ok) return res.status(503).json({ ok: false, status: "AGENT_CAPABILITY_STATE_UNKNOWN", step_id: step.id });
      if (capabilityResult.rows.length !== 1) {
        return res.status(403).json({ ok: false, status: "AGENT_CAPABILITY_UNVERIFIED", step_id: step.id, action: step.action });
      }
    }
    steps.push({ ...step, division });
  }

  let plan;
  try {
    plan = createExecutionPlan({
      taskId, ownerId: user.id, title: body.title || parentResult.rows[0].title || "Task plan",
      objective: body.objective || "", division: body.division || "MASTER", steps
    });
  } catch (error) {
    return res.status(400).json({ ok: false, status: "PLAN_INVALID", reason: error.message });
  }

  const rulesResult = await readRows(
    `${sbUrl}/rest/v1/ujang_policy_rules?select=rule_code,target_tool,risk_level,require_approval,allowed_roles,active&owner_id=eq.${encodeURIComponent(user.id)}&active=eq.true`,
    sbAnon, bearer
  );
  if (!rulesResult.ok) return res.status(503).json({ ok: false, status: "POLICY_STATE_UNKNOWN" });
  plan.steps = plan.steps.map(step => ({
    ...step,
    policy: applyOwnerPolicyRules(step.policy, rulesResult.rows, "OWNER", step.action)
  }));

  const denied = plan.steps.filter(step => !step.policy.allowed);
  if (denied.length) {
    return res.status(403).json({
      ok: false, status: "POLICY_DENIED",
      blocked_steps: denied.map(step => ({ step_id: step.id, status: step.policy.status, reason: step.policy.reason }))
    });
  }
  const approvalRequired = plan.steps.filter(step => step.policy.requireApproval);
  if (approvalRequired.length) {
    return res.status(403).json({
      ok: false, status: "APPROVAL_REQUIRED",
      steps: approvalRequired.map(step => ({ step_id: step.id, action: step.action, risk: step.policy.risk }))
    });
  }

  const executionId = `plan_${crypto.randomUUID()}`;
  const rows = plan.steps.map((step, index) => ({
    owner_id: user.id,
    task_id: taskId,
    step_no: index + 1,
    step_id: step.id,
    execution_id: executionId,
    step_status: "PLANNED",
    idempotency_key: step.idempotencyKey,
    input_payload: {
      action: step.action, args: step.args, dependsOn: step.dependsOn,
      division: step.division, agent_id: step.agentId, risk: step.policy.risk
    },
    output_payload: {},
    checkpoint_version: 1,
    resume_position: 1,
    attempt_count: 0,
    max_retries: 3
  }));

  try {
    const insert = await fetch(`${sbUrl}/rest/v1/ujang_task_steps`, {
      method: "POST",
      headers: {
        apikey: sbAnon, Authorization: `Bearer ${bearer}`,
        "Content-Type": "application/json", Prefer: "return=representation"
      },
      body: JSON.stringify(rows)
    });
    const inserted = await insert.json().catch(() => []);
    if (!insert.ok) {
      return res.status(insert.status === 409 ? 409 : 503).json({
        ok: false, status: insert.status === 409 ? "DUPLICATE_PLAN" : "PLAN_PERSIST_FAILED",
        reason: inserted?.message || "Gagal menyimpan langkah rencana."
      });
    }
    if (!Array.isArray(inserted) || inserted.length !== rows.length) {
      return res.status(502).json({ ok: false, status: "PLAN_PERSIST_UNCONFIRMED", expected: rows.length, returned: Array.isArray(inserted) ? inserted.length : 0 });
    }

    const audit = await fetch(`${sbUrl}/rest/v1/ujang_audit_logs`, {
      method: "POST",
      headers: { apikey: sbAnon, Authorization: `Bearer ${bearer}`, "Content-Type": "application/json", Prefer: "return=minimal" },
      body: JSON.stringify({
        owner_id: user.id, actor: "TASK_ORCHESTRATOR", event_type: "TASK_PLAN_CREATED",
        detail: `Task ${taskId}: ${inserted.length} langkah direncanakan; execution_id=${executionId}`,
        status: "CREATED"
      })
    });
    if (!audit.ok) {
      return res.status(207).json({
        ok: true, status: "PARTIAL", execution_id: executionId, task_id: taskId,
        steps_created: inserted.length, audit_recorded: false,
        reason: "Plan tersimpan, tetapi audit log tidak berhasil ditulis."
      });
    }
    return res.status(201).json({
      ok: true, status: "CREATED", execution_id: executionId, task_id: taskId,
      steps_created: inserted.length, step_ids: inserted.map(row => row.step_id),
      audit_recorded: true, execution_started: false
    });
  } catch (error) {
    console.error("TASK_PLAN_PERSIST_FAILED", error?.message || "unknown error");
    return res.status(503).json({ ok: false, status: "PLAN_PERSIST_FAILED", reason: "Database tidak dapat dijangkau." });
  }
}
