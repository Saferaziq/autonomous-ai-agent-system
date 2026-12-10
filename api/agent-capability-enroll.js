import { applyStrictCors, verifyOwnerSession, checkRuntimeStops } from "./_security.js";
import { evaluatePolicy, classifyRisk, normalizeDivision } from "./policy-engine.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export default async function handler(req, res) {
  const cors = applyStrictCors(req, res, "POST, OPTIONS");
  if (!cors.ok) return res.status(403).json({ ok: false, status: "CORS_FORBIDDEN" });
  if (req.method === "OPTIONS") return res.status(200).end();
  if (req.method !== "POST") return res.status(405).json({ ok: false, status: "METHOD_NOT_ALLOWED" });

  const auth = await verifyOwnerSession(req);
  if (!auth.ok) return res.status(auth.status).json({ ok: false, status: auth.code, reason: auth.reason });
  const { user, bearer, sbUrl, sbAnon } = auth;
  if (process.env.UJANG_AGENT_CAPABILITY_ENROLL_ENABLED !== "true") {
    return res.status(503).json({ ok: false, status: "CAPABILITY_ENROLL_DISABLED" });
  }

  let body;
  try { body = typeof req.body === "string" ? JSON.parse(req.body || "{}") : req.body; }
  catch { return res.status(400).json({ ok: false, status: "BAD_REQUEST" }); }
  const agentId = String(body?.agent_id || "").trim();
  const capabilityCode = String(body?.capability_code || "").trim();
  const description = String(body?.description || "").trim().slice(0, 500);
  if (!UUID.test(agentId) || !capabilityCode) return res.status(400).json({ ok: false, status: "CAPABILITY_INPUT_INVALID" });

  const stops = await checkRuntimeStops({ sbUrl, sbAnon, bearer, ownerId: user.id });
  if (!stops.ok) return res.status(stops.status).json({ ok: false, status: stops.code, reason: stops.reason });

  try {
    const agentRes = await fetch(
      `${sbUrl}/rest/v1/ujang_agents?select=id,role,status&owner_id=eq.${encodeURIComponent(user.id)}&id=eq.${encodeURIComponent(agentId)}&limit=1`,
      { headers: { apikey: sbAnon, Authorization: `Bearer ${bearer}` } }
    );
    if (!agentRes.ok) return res.status(503).json({ ok: false, status: "AGENT_LOOKUP_FAILED" });
    const agents = await agentRes.json().catch(() => []);
    const agent = Array.isArray(agents) ? agents[0] : null;
    if (!agent) return res.status(404).json({ ok: false, status: "AGENT_NOT_FOUND" });
    if (["PAUSED","DISABLED"].includes(String(agent.status || "").toUpperCase())) {
      return res.status(403).json({ ok: false, status: "AGENT_STOPPED" });
    }

    const division = normalizeDivision(agent.role);
    if (!division || division === "MASTER") return res.status(403).json({ ok: false, status: "AGENT_ROLE_UNKNOWN" });
    const risk = classifyRisk(capabilityCode);
    const policy = evaluatePolicy({ action: capabilityCode, args: {}, division });
    if (!risk.known || !policy.allowed) {
      return res.status(403).json({ ok: false, status: "CAPABILITY_NOT_ALLOWED", reason: policy.reason || "Tool tidak terdaftar." });
    }

    const existingRes = await fetch(
      `${sbUrl}/rest/v1/ujang_agent_capabilities?select=id,verified&owner_id=eq.${encodeURIComponent(user.id)}&agent_id=eq.${encodeURIComponent(agentId)}&capability_code=eq.${encodeURIComponent(capabilityCode)}&limit=1`,
      { headers: { apikey: sbAnon, Authorization: `Bearer ${bearer}` } }
    );
    if (!existingRes.ok) return res.status(503).json({ ok: false, status: "CAPABILITY_LOOKUP_FAILED" });
    const existing = await existingRes.json().catch(() => []);
    if (Array.isArray(existing) && existing.length) {
      return res.status(409).json({ ok: false, status: existing[0].verified ? "CAPABILITY_ALREADY_VERIFIED" : "CAPABILITY_ALREADY_REGISTERED", capability_id: existing[0].id });
    }

    const insert = await fetch(`${sbUrl}/rest/v1/ujang_agent_capabilities`, {
      method: "POST",
      headers: { apikey: sbAnon, Authorization: `Bearer ${bearer}`, "Content-Type": "application/json", Prefer: "return=representation" },
      body: JSON.stringify({ owner_id: user.id, agent_id: agentId, capability_code: capabilityCode, description, verified: false })
    });
    const rows = await insert.json().catch(() => []);
    if (!insert.ok) return res.status(insert.status === 409 ? 409 : 503).json({ ok: false, status: "CAPABILITY_REGISTER_FAILED" });
    if (!Array.isArray(rows) || rows.length !== 1 || rows[0].verified !== false) {
      return res.status(502).json({ ok: false, status: "CAPABILITY_REGISTER_UNCONFIRMED" });
    }

    const audit = await fetch(`${sbUrl}/rest/v1/ujang_audit_logs`, {
      method: "POST",
      headers: { apikey: sbAnon, Authorization: `Bearer ${bearer}`, "Content-Type": "application/json", Prefer: "return=minimal" },
      body: JSON.stringify({
        owner_id: user.id, actor: "OWNER", event_type: "AGENT_CAPABILITY_REGISTERED",
        detail: `Agent ${agentId} capability ${capabilityCode} registered as UNVERIFIED`,
        status: "CREATED"
      })
    });
    if (!audit.ok) return res.status(207).json({ ok: true, status: "PARTIAL", capability_id: rows[0].id, verified: false, audit_recorded: false });
    return res.status(201).json({ ok: true, status: "REGISTERED_UNVERIFIED", capability_id: rows[0].id, agent_id: agentId, capability_code: capabilityCode, division });
  } catch {
    return res.status(503).json({ ok: false, status: "CAPABILITY_REGISTER_FAILED" });
  }
}
