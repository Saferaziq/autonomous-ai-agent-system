import { applyStrictCors, verifyOwnerSession, checkRuntimeStops } from "./_security.js";

export default async function handler(req, res) {
  const cors = applyStrictCors(req, res, "POST, OPTIONS");
  if (!cors.ok) return res.status(403).json({ ok: false, status: "CORS_FORBIDDEN" });
  if (req.method === "OPTIONS") return res.status(200).end();
  if (req.method !== "POST") return res.status(405).json({ ok: false, status: "METHOD_NOT_ALLOWED" });

  const auth = await verifyOwnerSession(req);
  if (!auth.ok) return res.status(auth.status).json({ ok: false, status: auth.code, reason: auth.reason });
  const { user, bearer, sbUrl, sbAnon } = auth;
  if (process.env.UJANG_TASK_STEP_RECOVERY_RPC_ENABLED !== "true") {
    return res.status(503).json({ ok: false, status: "RECOVERY_RPC_NOT_DEPLOYED" });
  }

  let body;
  try { body = typeof req.body === "string" ? JSON.parse(req.body || "{}") : (req.body || {}); }
  catch { return res.status(400).json({ ok: false, status: "BAD_REQUEST" }); }
  const staleBefore = new Date(body.stale_before || Date.now() - 15 * 60 * 1000);
  const limit = body.limit === undefined ? 25 : Number(body.limit);
  if (!Number.isFinite(staleBefore.getTime()) || staleBefore.getTime() > Date.now() - 60_000) {
    return res.status(400).json({ ok: false, status: "STALE_CUTOFF_INVALID" });
  }
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
    return res.status(400).json({ ok: false, status: "RECOVERY_LIMIT_INVALID" });
  }

  const stops = await checkRuntimeStops({ sbUrl, sbAnon, bearer, ownerId: user.id });
  if (!stops.ok) return res.status(stops.status).json({ ok: false, status: stops.code, reason: stops.reason });

  try {
    const rpc = await fetch(`${sbUrl}/rest/v1/rpc/ujang_recover_task_steps_transactional`, {
      method: "POST",
      headers: { apikey: sbAnon, Authorization: `Bearer ${bearer}`, "Content-Type": "application/json" },
      body: JSON.stringify({ p_stale_before: staleBefore.toISOString(), p_limit: limit })
    });
    const result = await rpc.json().catch(() => null);
    if (!rpc.ok) return res.status(503).json({ ok: false, status: "RECOVERY_TRANSACTION_FAILED" });
    if (!result || result.status !== "RECOVERED" || !Array.isArray(result.steps)) {
      return res.status(502).json({ ok: false, status: "RECOVERY_RESULT_UNCONFIRMED" });
    }
    return res.status(200).json({ ok: true, ...result, execution_started: false });
  } catch {
    return res.status(503).json({ ok: false, status: "RECOVERY_TRANSACTION_FAILED" });
  }
}
