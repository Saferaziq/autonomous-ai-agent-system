import { applyStrictCors, verifyOwnerSession, checkRuntimeStops } from "./_security.js";
import { evaluatePolicy, normalizeDivision } from "./policy-engine.js";
import { validateEvidence } from "./evidence-verifier.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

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
  const capabilityId = String(body?.capability_id || "").trim();
  if (!UUID.test(capabilityId)) return res.status(400).json({ ok: false, status: "CAPABILITY_ID_INVALID" });
  if (String(body.qa_status || "").toUpperCase() !== "PASSED") return res.status(400).json({ ok: false, status: "QA_NOT_PASSED" });

  const evidenceUrl = String(body.evidence_url || "").trim();
  const qaNote = String(body.qa_note || "").trim().slice(0, 2000);
  const testSuite = String(body.test_suite || "AGENT_CAPABILITY_QA").trim().slice(0, 120);
  const testCases = Array.isArray(body.test_cases) ? body.test_cases : [];
  if (!qaNote || !testSuite || testCases.length < 1 || testCases.length > 100) {
    return res.status(400).json({ ok: false, status: "QA_INPUT_INVALID" });
  }

  const stops = await checkRuntimeStops({ sbUrl, sbAnon, bearer, ownerId: user.id });
  if (!stops.ok) return res.status(stops.status).json({ ok: false, status: stops.code, reason: stops.reason });

  try {
    const capRes = await fetch(
      `${sbUrl}/rest/v1/ujang_agent_capabilities?select=id,agent_id,capability_code,verified&owner_id=eq.${encodeURIComponent(user.id)}&id=eq.${encodeURIComponent(capabilityId)}&limit=1`,
      { headers: { apikey: sbAnon, Authorization: `Bearer ${bearer}` } }
    );
    if (!capRes.ok) return res.status(503).json({ ok: false, status: "CAPABILITY_LOOKUP_FAILED" });
    const capRows = await capRes.json().catch(() => []);
    const capability = Array.isArray(capRows) ? capRows[0] : null;
    if (!capability) return res.status(404).json({ ok: false, status: "CAPABILITY_NOT_FOUND" });
    if (capability.verified === true) return res.status(409).json({ ok: false, status: "CAPABILITY_ALREADY_VERIFIED" });

    const agentRes = await fetch(
      `${sbUrl}/rest/v1/ujang_agents?select=id,role,status&owner_id=eq.${encodeURIComponent(user.id)}&id=eq.${encodeURIComponent(capability.agent_id)}&limit=1`,
      { headers: { apikey: sbAnon, Authorization: `Bearer ${bearer}` } }
    );
    if (!agentRes.ok) return res.status(503).json({ ok: false, status: "AGENT_LOOKUP_FAILED" });
    const agentRows = await agentRes.json().catch(() => []);
    const agent = Array.isArray(agentRows) ? agentRows[0] : null;
    if (!agent) return res.status(404).json({ ok: false, status: "AGENT_NOT_FOUND" });
    if (["PAUSED","DISABLED"].includes(String(agent.status || "").toUpperCase())) {
      return res.status(403).json({ ok: false, status: "AGENT_STOPPED" });
    }
    const division = normalizeDivision(agent.role);
    if (!division || division === "MASTER") return res.status(403).json({ ok: false, status: "AGENT_ROLE_UNKNOWN" });
    const policy = evaluatePolicy({ action: capability.capability_code, args: {}, division });
    if (!policy.allowed) return res.status(403).json({ ok: false, status: "CAPABILITY_NOT_ALLOWED", reason: policy.reason });

    const verifiedAt = new Date().toISOString();
    const evidence = validateEvidence({
      evidenceUrl, executorId: capability.agent_id, verifierId: user.id,
      qaStatus: body.qa_status, verifiedAt
    });
    if (!evidence.valid) return res.status(400).json({ ok: false, status: "EVIDENCE_REJECTED", reasons: evidence.reasons });

    if (process.env.UJANG_AGENT_CAPABILITY_VERIFY_RPC_ENABLED !== "true") {
      return res.status(503).json({
        ok: false, status: "RPC_NOT_DEPLOYED",
        reason: "Verifikasi capability transaksional belum diaktifkan; Production DB belum diubah."
      });
    }

    const rpc = await fetch(`${sbUrl}/rest/v1/rpc/ujang_verify_agent_capability_transactional`, {
      method: "POST",
      headers: { apikey: sbAnon, Authorization: `Bearer ${bearer}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        p_capability_id: capabilityId, p_evidence_url: evidenceUrl,
        p_qa_note: qaNote, p_test_suite: testSuite, p_test_cases: testCases
      })
    });
    const result = await rpc.json().catch(() => null);
    if (!rpc.ok) return res.status(503).json({ ok: false, status: "CAPABILITY_QA_TRANSACTION_FAILED" });
    if (!result || result.status !== "VERIFIED" || result.capability_id !== capabilityId || !result.qa_run_id || !result.audit_log_id) {
      return res.status(502).json({ ok: false, status: "CAPABILITY_QA_UNCONFIRMED" });
    }
    return res.status(200).json({
      ok: true, status: "VERIFIED", capability_id: capabilityId,
      agent_id: result.agent_id, capability_code: result.capability_code,
      qa_run_id: result.qa_run_id, audit_log_id: result.audit_log_id
    });
  } catch {
    return res.status(503).json({ ok: false, status: "CAPABILITY_QA_TRANSACTION_FAILED" });
  }
}
