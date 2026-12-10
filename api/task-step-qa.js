import { applyStrictCors, verifyOwnerSession, checkRuntimeStops } from "./_security.js";
import { validateEvidence } from "./evidence-verifier.js";

export default async function handler(req, res) {
  const cors = applyStrictCors(req, res, "POST, OPTIONS");
  if (!cors.ok) return res.status(403).json({ ok: false, status: "CORS_FORBIDDEN" });
  if (req.method === "OPTIONS") return res.status(200).end();
  if (req.method !== "POST") return res.status(405).json({ ok: false, status: "METHOD_NOT_ALLOWED" });

  const auth = await verifyOwnerSession(req);
  if (!auth.ok) return res.status(auth.status).json({ ok: false, status: auth.code, reason: auth.reason });
  const { user, bearer, sbUrl, sbAnon } = auth;

  let body;
  try { body = typeof req.body === "string" ? JSON.parse(req.body || "{}") : req.body; }
  catch { return res.status(400).json({ ok: false, status: "BAD_REQUEST" }); }
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return res.status(400).json({ ok: false, status: "BAD_REQUEST" });
  }

  const stepId = String(body.task_step_id || "").trim();
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(stepId)) {
    return res.status(400).json({ ok: false, status: "TASK_STEP_ID_INVALID" });
  }
  if (String(body.qa_status || "").toUpperCase() !== "PASSED") {
    return res.status(400).json({ ok: false, status: "QA_NOT_PASSED" });
  }
  const evidenceUrl = String(body.evidence_url || "").trim();
  const qaNote = String(body.qa_note || "").trim().slice(0, 2000);
  const testSuite = String(body.test_suite || "OWNER_INDEPENDENT_QA").trim().slice(0, 120);
  const testCases = Array.isArray(body.test_cases) ? body.test_cases : [];
  if (!qaNote || !testSuite || testCases.length < 1 || testCases.length > 100) {
    return res.status(400).json({ ok: false, status: "QA_INPUT_INVALID" });
  }

  const stops = await checkRuntimeStops({ sbUrl, sbAnon, bearer, ownerId: user.id });
  if (!stops.ok) return res.status(stops.status).json({ ok: false, status: stops.code, reason: stops.reason });

  try {
    const stepRes = await fetch(
      `${sbUrl}/rest/v1/ujang_task_steps?select=id,task_id,step_id,execution_id,step_status,input_payload&owner_id=eq.${encodeURIComponent(user.id)}&id=eq.${encodeURIComponent(stepId)}&limit=1`,
      { headers: { apikey: sbAnon, Authorization: `Bearer ${bearer}` } }
    );
    if (!stepRes.ok) return res.status(503).json({ ok: false, status: "TASK_STEP_LOOKUP_FAILED" });
    const rows = await stepRes.json().catch(() => null);
    const step = Array.isArray(rows) ? rows[0] : null;
    if (!step) return res.status(404).json({ ok: false, status: "TASK_STEP_NOT_FOUND" });
    if (step.step_status !== "COMPLETED") {
      return res.status(409).json({ ok: false, status: "TASK_STEP_NOT_COMPLETED", step_status: step.step_status });
    }

    const input = step.input_payload && typeof step.input_payload === "object" ? step.input_payload : {};
    const executorId = String(input.agent_id || "UJANG_MASTER_EXECUTOR");
    const verifiedAt = new Date().toISOString();
    const evidence = validateEvidence({
      evidenceUrl, executorId, verifierId: user.id, qaStatus: body.qa_status, verifiedAt
    });
    if (!evidence.valid) {
      return res.status(400).json({ ok: false, status: "EVIDENCE_REJECTED", reasons: evidence.reasons });
    }

    if (process.env.UJANG_TASK_STEP_QA_RPC_ENABLED !== "true") {
      return res.status(503).json({
        ok: false, status: "RPC_NOT_DEPLOYED",
        reason: "Verifikasi transaksional belum diaktifkan. SQL RPC tersedia di branch; Production DB belum diubah."
      });
    }

    const rpc = await fetch(`${sbUrl}/rest/v1/rpc/ujang_verify_task_step_transactional`, {
      method: "POST",
      headers: {
        apikey: sbAnon, Authorization: `Bearer ${bearer}`,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        p_task_step_id: stepId,
        p_evidence_url: evidenceUrl,
        p_qa_note: qaNote,
        p_test_suite: testSuite,
        p_test_cases: testCases
      })
    });
    const result = await rpc.json().catch(() => null);
    if (!rpc.ok) return res.status(503).json({ ok: false, status: "QA_TRANSACTION_FAILED", reason: result?.message || "Transaksi QA ditolak database." });
    if (!result || result.status !== "VERIFIED" || result.task_step_id !== stepId || !result.qa_run_id || !result.audit_log_id) {
      return res.status(502).json({ ok: false, status: "QA_RESULT_UNCONFIRMED" });
    }
    return res.status(200).json({
      ok: true, status: "VERIFIED", task_step_id: stepId,
      qa_run_id: result.qa_run_id, audit_log_id: result.audit_log_id,
      verified_by: user.id, verified_at: result.verified_at
    });
  } catch {
    return res.status(503).json({ ok: false, status: "QA_TRANSACTION_FAILED", reason: "Gagal memverifikasi task step." });
  }
}
