import crypto from 'node:crypto';
import {
  applyStrictCors,
  verifyOwnerSession,
  checkRuntimeStops,
  safeHashEqual
} from './_security.js';
import { evaluatePolicy, normalizeDivision } from './policy-engine.js';

export function computePayloadHash(action, args = {}) {
  const payloadArgs = args && typeof args === 'object' && !Array.isArray(args) ? { ...args } : (args || {});
  // Approval and agent-routing metadata must not change the approved business payload.
  if (payloadArgs && typeof payloadArgs === 'object' && !Array.isArray(payloadArgs)) {
    delete payloadArgs.approval_id;
    delete payloadArgs.agent_id;
    delete payloadArgs.division;
    delete payloadArgs.agent_role;
  }
  const canonical = JSON.stringify({ action: String(action || ''), args: payloadArgs });
  return crypto.createHash('sha256').update(canonical).digest('hex');
}

export function classifyRisk(action) {
  const decision = evaluatePolicy({ action, args: {}, division: 'MASTER' });
  return {
    risk: decision.risk || 'CRITICAL',
    requireApproval: decision.requireApproval !== false,
    known: decision.status !== 'TOOL_NOT_REGISTERED'
  };
}

export default async function handler(req, res) {
  const cors = applyStrictCors(req, res, 'POST, OPTIONS');
  if (!cors.ok) {
    return res.status(403).json({ ok: false, allowed: false, status: 'CORS_FORBIDDEN', reason: 'Origin tidak diizinkan.' });
  }
  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'POST') return res.status(405).json({ ok: false, status: 'METHOD_NOT_ALLOWED' });

  const auth = await verifyOwnerSession(req);
  if (!auth.ok) {
    return res.status(auth.status).json({ ok: false, allowed: false, status: auth.code, reason: auth.reason });
  }
  const { user, bearer, sbUrl, sbAnon } = auth;

  let body = {};
  try {
    body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});
  } catch {
    return res.status(400).json({ ok: false, status: 'BAD_REQUEST', reason: 'JSON tidak valid.' });
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return res.status(400).json({ ok: false, allowed: false, status: 'BAD_REQUEST', reason: 'Body harus berupa object JSON.' });
  }

  const action = String(body.action || '').trim();
  const args = body.args === undefined ? {} : body.args;
  const agentId = String(body.agent_id || '').trim();
  let division = body.division || body.agent_role || 'MASTER';
  const executionId = String(body.execution_id || ('EX-' + Date.now().toString(36).toUpperCase()));
  const approvalId = String(body.approval_id || '').trim();
  const payloadHash = computePayloadHash(action, args);

  // Agent identity and division are resolved from the Owner-scoped database row, never trusted from the browser.
  if (agentId) {
    try {
      const agentRes = await fetch(
        `${sbUrl}/rest/v1/ujang_agents?select=id,role,status&owner_id=eq.${encodeURIComponent(user.id)}&id=eq.${encodeURIComponent(agentId)}&limit=1`,
        { headers: { apikey: sbAnon, Authorization: `Bearer ${bearer}` } }
      );
      if (!agentRes.ok) {
        return res.status(503).json({ ok: false, allowed: false, status: 'STOP_STATE_UNKNOWN', execution_id: executionId, reason: 'Identitas agen tidak dapat diverifikasi.' });
      }
      const agentRows = await agentRes.json();
      const agent = Array.isArray(agentRows) ? agentRows[0] : null;
      if (!agent) {
        return res.status(403).json({ ok: false, allowed: false, status: 'AGENT_NOT_FOUND', execution_id: executionId, reason: 'Agen tidak ditemukan pada akun Owner.' });
      }
      if (['PAUSED', 'DISABLED'].includes(String(agent.status || '').toUpperCase())) {
        return res.status(403).json({ ok: false, allowed: false, status: 'AGENT_STOPPED', execution_id: executionId, reason: 'Agen sedang dihentikan.' });
      }
      const actualDivision = normalizeDivision(agent.role);
      if (!actualDivision || actualDivision === 'MASTER') {
        return res.status(403).json({ ok: false, allowed: false, status: 'AGENT_ROLE_UNKNOWN', execution_id: executionId, reason: 'Role agen tidak terpetakan ke divisi yang diizinkan.' });
      }
      const requestedDivision = normalizeDivision(division);
      if (division && requestedDivision && requestedDivision !== 'MASTER' && requestedDivision !== actualDivision) {
        return res.status(403).json({ ok: false, allowed: false, status: 'AGENT_DIVISION_MISMATCH', execution_id: executionId, reason: 'Divisi dari klien tidak cocok dengan role agen di database.' });
      }
      division = actualDivision;
    } catch {
      return res.status(503).json({ ok: false, allowed: false, status: 'STOP_STATE_UNKNOWN', execution_id: executionId, reason: 'Gagal memverifikasi identitas agen (fail-closed).' });
    }
  } else if (normalizeDivision(division) !== 'MASTER') {
    return res.status(403).json({ ok: false, allowed: false, status: 'AGENT_ID_REQUIRED', execution_id: executionId, reason: 'Eksekusi atas nama divisi agen wajib menyertakan agent_id terverifikasi.' });
  }

  const policy = evaluatePolicy({ action, args, division });
  if (!policy.allowed) {
    if (policy.status === 'SECURITY_INCIDENT') {
      await fetch(`${sbUrl}/rest/v1/ujang_security_events`, {
        method: 'POST',
        headers: { apikey: sbAnon, Authorization: `Bearer ${bearer}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          owner_id: user.id, actor: 'POLICY_GATE', event_code: 'POLICY_SECURITY_BLOCKED',
          severity: 'SECURITY_INCIDENT',
          detail: `[${executionId}] Policy memblokir action=${action}`
        })
      }).catch(() => {});
    } else {
      await fetch(`${sbUrl}/rest/v1/ujang_audit_logs`, {
        method: 'POST',
        headers: { apikey: sbAnon, Authorization: `Bearer ${bearer}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          owner_id: user.id, actor: policy.division || String(division),
          event_type: 'POLICY_GATE_BLOCKED',
          detail: `[${executionId}] ${policy.status}: action=${action}`,
          status: 'BLOCKED'
        })
      }).catch(() => {});
    }
    return res.status(403).json({
      ok: false, allowed: false, status: policy.status, risk: policy.risk || 'CRITICAL',
      division: policy.division || null, execution_id: executionId, reason: policy.reason
    });
  }

  // Apply the Owner's active database policy rules as an additional restrictive layer.
  const rulesRes = await fetch(
    `${sbUrl}/rest/v1/ujang_policy_rules?select=rule_code,target_tool,risk_level,require_approval,allowed_roles,active&owner_id=eq.${encodeURIComponent(user.id)}&active=eq.true`,
    { headers: { apikey: sbAnon, Authorization: `Bearer ${bearer}` } }
  );
  if (!rulesRes.ok) {
    return res.status(503).json({ ok: false, allowed: false, status: 'POLICY_STATE_UNKNOWN', execution_id: executionId, reason: 'Aturan kebijakan Owner tidak dapat dibaca (fail-closed).' });
  }
  const policyRules = await rulesRes.json().catch(() => null);
  if (!Array.isArray(policyRules)) {
    return res.status(503).json({ ok: false, allowed: false, status: 'POLICY_STATE_UNKNOWN', execution_id: executionId, reason: 'Format aturan kebijakan Owner tidak valid (fail-closed).' });
  }
  const matchingRules = policyRules.filter(rule => rule && rule.active === true && (rule.target_tool === '*' || rule.target_tool === action));
  for (const rule of matchingRules) {
    const roles = Array.isArray(rule.allowed_roles) ? rule.allowed_roles.map(value => String(value).toUpperCase()) : [];
    if (roles.length && !roles.some(role => ['OWNER','MASTER'].includes(role))) {
      return res.status(403).json({
        ok: false, allowed: false, status: 'POLICY_ROLE_FORBIDDEN', execution_id: executionId,
        reason: `Aturan ${rule.rule_code || 'OWNER_POLICY'} tidak mengizinkan requester Owner.`
      });
    }
  }
  const riskRank = { LOW: 0, MEDIUM: 1, HIGH: 2, CRITICAL: 3 };
  for (const rule of matchingRules) {
    const ruleRisk = String(rule.risk_level || 'CRITICAL').toUpperCase();
    if (riskRank[ruleRisk] === undefined) {
      return res.status(503).json({ ok: false, allowed: false, status: 'POLICY_STATE_INVALID', execution_id: executionId, reason: 'Risk level pada aturan Owner tidak valid.' });
    }
    if (riskRank[ruleRisk] > riskRank[policy.risk || 'CRITICAL']) policy.risk = ruleRisk;
    if (rule.require_approval === true) policy.requireApproval = true;
  }

  // Every execution is gated by current Emergency STOP, Master STOP and Agent STOP state.
  const stopCheck = await checkRuntimeStops({ sbUrl, sbAnon, bearer, ownerId: user.id, agentId });
  if (!stopCheck.ok) {
    return res.status(stopCheck.status).json({
      ok: false, allowed: false, status: stopCheck.code, execution_id: executionId, reason: stopCheck.reason
    });
  }

  if (!policy.requireApproval) {
    return res.status(200).json({
      ok: true, allowed: true, status: 'POLICY_ALLOWED', risk: policy.risk,
      division: policy.division, requireApproval: false, execution_id: executionId, payload_hash: payloadHash
    });
  }

  if (!approvalId) {
    return res.status(403).json({
      ok: false, allowed: false, status: 'WAITING_APPROVAL', risk: policy.risk,
      division: policy.division, requireApproval: true, execution_id: executionId,
      payload_hash: payloadHash,
      reason: `Aksi risiko ${policy.risk} (${action}) wajib memiliki approval Owner yang terikat pada payload_hash penuh.`
    });
  }

  try {
    const aRes = await fetch(
      `${sbUrl}/rest/v1/ujang_approvals?id=eq.${encodeURIComponent(approvalId)}&owner_id=eq.${encodeURIComponent(user.id)}&limit=1`,
      { headers: { apikey: sbAnon, Authorization: `Bearer ${bearer}` } }
    );
    if (!aRes.ok) {
      return res.status(503).json({ ok: false, allowed: false, status: 'FAILED', reason: 'Gagal memverifikasi approval di database.' });
    }
    const rows = await aRes.json();
    const rec = Array.isArray(rows) ? rows[0] : null;
    if (!rec || rec.status !== 'APPROVED' || rec.owner_id !== user.id) {
      return res.status(403).json({ ok: false, allowed: false, status: 'FORBIDDEN', reason: 'Approval tidak ditemukan, belum disetujui, atau bukan milik Owner.' });
    }
    if (String(rec.action_type || '').toUpperCase() === 'CONSUMED') {
      return res.status(403).json({ ok: false, allowed: false, status: 'APPROVAL_REPLAY', reason: 'Approval sudah pernah digunakan (single-use anti-replay).' });
    }

    const createdMs = new Date(rec.created_at).getTime();
    const expMs = rec.expires_at ? new Date(rec.expires_at).getTime() : createdMs + 15 * 60 * 1000;
    if (!Number.isFinite(expMs) || !Number.isFinite(createdMs) || Date.now() > expMs) {
      return res.status(403).json({ ok: false, allowed: false, status: 'APPROVAL_EXPIRED', reason: 'Approval sudah kedaluwarsa atau timestamp tidak valid.' });
    }
    if (!safeHashEqual(rec.payload_hash, payloadHash)) {
      return res.status(403).json({
        ok: false, allowed: false, status: 'PAYLOAD_MISMATCH',
        reason: 'Approval ditolak: full SHA-256 payload_hash tidak cocok dengan aksi yang diminta.'
      });
    }

    // Conditional PATCH is the single-use compare-and-set; exactly one returned row is required.
    const consumeRes = await fetch(
      `${sbUrl}/rest/v1/ujang_approvals?id=eq.${encodeURIComponent(approvalId)}&owner_id=eq.${encodeURIComponent(user.id)}&status=eq.APPROVED&action_type=neq.CONSUMED`,
      {
        method: 'PATCH',
        headers: {
          apikey: sbAnon, Authorization: `Bearer ${bearer}`, 'Content-Type': 'application/json',
          Prefer: 'return=representation'
        },
        body: JSON.stringify({ action_type: 'CONSUMED' })
      }
    );
    if (!consumeRes.ok) {
      return res.status(503).json({ ok: false, allowed: false, status: 'FAILED', reason: 'Gagal mengunci konsumsi approval (fail-closed).' });
    }
    const consumedRows = await consumeRes.json().catch(() => []);
    if (!Array.isArray(consumedRows) || consumedRows.length !== 1) {
      return res.status(403).json({ ok: false, allowed: false, status: 'APPROVAL_REPLAY', reason: 'Approval sudah dikonsumsi oleh permintaan lain.' });
    }
    return res.status(200).json({
      ok: true, allowed: true, status: 'POLICY_ALLOWED', risk: policy.risk, division: policy.division,
      execution_id: executionId, payload_hash: payloadHash, approval_id: approvalId, consumed: true
    });
  } catch {
    return res.status(503).json({ ok: false, allowed: false, status: 'FAILED', reason: 'Error saat memverifikasi approval.' });
  }
}
