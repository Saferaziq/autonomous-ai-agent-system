import { applyStrictCors, verifyOwnerSession, checkRuntimeStops, safeHashEqual } from '../lib/ujang/security.js';
import crypto from 'node:crypto';
import { normalizeProviderError } from '../lib/ujang/provider-error.js';

const ALLOWED_READ_TABLES = new Set([
  'ujang_settings', 'ujang_tasks', 'ujang_memory', 'ujang_agents', 'ujang_skills',
  'ujang_approvals', 'ujang_audit_logs', 'ujang_owner_identity', 'ujang_policy_rules',
  'ujang_integrations', 'ujang_security_events', 'ujang_companies', 'ujang_company_members',
  'ujang_agent_tenants', 'ujang_clients', 'ujang_projects', 'ujang_invoices', 'ujang_expenses',
  'ujang_backup_jobs', 'ujang_organizations', 'ujang_departments', 'ujang_qa_runs',
  'ujang_workflows', 'ujang_subscriptions', 'ujang_usage_billing', 'ujang_worker_heartbeats',
  'ujang_agent_capabilities', 'ujang_agent_assignments', 'ujang_agent_performance'
]);

// UJANG shares a Supabase project with separately isolated applications.
// Restrict this endpoint to the verified project, then restrict every SQL relation to UJANG tables.
const ALLOWED_UJANG_SUPABASE_PROJECT_REFS = new Set(["lhqinxxgwsrduzdcxpox"]);
export function isAllowedUjangSupabaseProject(projectRef) {
  return ALLOWED_UJANG_SUPABASE_PROJECT_REFS.has(String(projectRef || "").trim());
}
export function isMatchingUjangSupabaseUrl(supabaseUrl, projectRef) {
  const ref = String(projectRef || "").trim().toLowerCase();
  if (!ref || !supabaseUrl) return false;
  try {
    const url = new URL(String(supabaseUrl));
    return url.protocol === "https:" &&
      url.hostname.toLowerCase() === `${ref}.supabase.co` &&
      !url.username && !url.password && !url.port &&
      (url.pathname === "/" || url.pathname === "");
  } catch {
    return false;
  }
}

const FORBIDDEN_IDENTIFIERS = [
  'kas_entries', 'kas_settings', 'employees', 'hrd_settings', 'payslips',
  'leave_requests', 'technician_assets', 'auth.users', 'pg_shadow', 'pg_roles'
];

// Reviewed migration allowlist (raw client SQL is strictly forbidden)
const APPROVED_MIGRATION_ALLOWLIST = new Set([
  'ujang_v4_0_final_consolidated.sql'
]);

export function validateReadOnlySelect(sql) {
  const trimmed = String(sql || '').trim();
  if (!trimmed) return { ok: false, reason: 'SQL query kosong.' };
  // Reject comments and stacked/multi-statements
  if (/(--|\/\*|\*\/)/.test(trimmed)) {
    return { ok: false, reason: 'DIBLOKIR KEAMANAN: Komentar SQL (-- atau /*) tidak diizinkan.' };
  }
  const withoutTrailingSemi = trimmed.replace(/;+$/, '');
  if (withoutTrailingSemi.includes(';')) {
    return { ok: false, reason: 'DIBLOKIR KEAMANAN: Multiple SQL statements ditolak.' };
  }
  const low = withoutTrailingSemi.toLowerCase();
  if (!/^select\s+/.test(low)) {
    return { ok: false, reason: 'DIBLOKIR KEAMANAN: Endpoint read-only hanya mengizinkan SELECT.' };
  }
  if (/\b(insert|update|delete|drop|alter|create|truncate|grant|revoke|copy|execute|call|do\b|set\s+role)\b/.test(low)) {
    return { ok: false, reason: 'DIBLOKIR KEAMANAN: Keyword modifikasi terdeteksi pada query read-only.' };
  }
  for (const f of FORBIDDEN_IDENTIFIERS) {
    if (low.includes(f)) {
      return { ok: false, reason: `DIBLOKIR KEAMANAN: Akses ke objek terlarang (${f}) ditolak.` };
    }
  }
  // Narrow SELECT grammar: reject comma joins before checking every FROM/JOIN relation.
  const fromIndex = low.search(/\bfrom\b/);
  if (fromIndex < 0) {
    return { ok: false, reason: 'DIBLOKIR KEAMANAN: Query SELECT wajib merujuk tabel ujang_* yang valid.' };
  }
  const fromClause = low.slice(fromIndex + 4).split(/\b(?:where|group\s+by|order\s+by|having|limit|offset|fetch|for)\b/)[0];
  if (fromClause.includes(',')) {
    return { ok: false, reason: 'DIBLOKIR KEAMANAN: Comma-separated relations pada FROM ditolak.' };
  }
  const tblMatches = [...low.matchAll(/\b(?:from|join)\s+(?:public\.)?([a-z0-9_]+)/g)].map(m => m[1]);
  if (tblMatches.length === 0) {
    return { ok: false, reason: 'DIBLOKIR KEAMANAN: Query SELECT wajib merujuk tabel ujang_* yang valid.' };
  }
  for (const t of tblMatches) {
    if (!ALLOWED_READ_TABLES.has(t)) {
      return { ok: false, reason: `DIBLOKIR KEAMANAN: Tabel "${t}" tidak ada dalam allowlist ujang_*.` };
    }
  }
  return { ok: true, sql: withoutTrailingSemi };
}

export default async function handler(req, res) {
  const cors = applyStrictCors(req, res, 'GET, POST, OPTIONS');
  if (!cors.ok) return res.status(403).json({ ok: false, status: 'CORS_FORBIDDEN', reason: 'Origin tidak diizinkan.' });
  if (req.method === 'OPTIONS') return res.status(200).end();

  const sbPat = (process.env.SUPABASE_ACCESS_TOKEN || '').trim();
  const projectRef = String(process.env.SUPABASE_PROJECT_REF || '').trim();
  if (!projectRef) return res.status(503).json({ ok: false, status: 'CONFIG_MISSING', reason: 'SUPABASE_PROJECT_REF belum diset di environment.' });
  if (!isAllowedUjangSupabaseProject(projectRef)) {
    return res.status(503).json({
      ok: false,
      status: 'CONFIG_TARGET_NOT_ALLOWED',
      reason: 'Project ini bukan target Supabase UJANG yang telah diverifikasi. Tidak ada query database yang dijalankan.'
    });
  }
  const configuredSupabaseUrl = String(process.env.SUPABASE_URL || '').trim();
  if (!isMatchingUjangSupabaseUrl(configuredSupabaseUrl, projectRef)) {
    return res.status(503).json({
      ok: false,
      status: 'CONFIG_TARGET_MISMATCH',
      reason: 'SUPABASE_URL tidak cocok dengan Project Reference UJANG. Tidak ada query database yang dijalankan.'
    });
  }
  if (!sbPat) {
    return res.status(503).json({
      ok: false,
      status: 'MISSING_CONFIG',
      reason: 'SUPABASE_ACCESS_TOKEN belum diisi di Vercel Environment Variables.'
    });
  }

  const auth = await verifyOwnerSession(req);
  if (!auth.ok) return res.status(auth.status).json({ ok: false, status: auth.code, reason: auth.reason });
  const { user, bearer, sbUrl, sbAnon } = auth;

  // Fail-closed Master STOP + Emergency STOP verification
  const stopCheck = await checkRuntimeStops({ sbUrl, sbAnon, bearer, ownerId: user.id });
  if (!stopCheck.ok) return res.status(stopCheck.status).json({ ok: false, status: stopCheck.code, reason: stopCheck.reason });

  let body = {};
  try {
    body = req.method === 'POST' ? (typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {})) : (req.query || {});
  } catch {
    return res.status(400).json({ ok: false, status: 'BAD_REQUEST', reason: 'Payload JSON tidak valid.' });
  }
  const action = String(body.action || 'status').trim();

  // Audit helper (best effort using Owner JWT)
  const writeAudit = async (eventType, detail, status) => {
    await fetch(`${sbUrl}/rest/v1/ujang_audit_logs`, {
      method: 'POST',
      headers: { apikey: sbAnon, Authorization: `Bearer ${bearer}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ owner_id: user.id, actor: 'API_SUPABASE_ADMIN', event_type: eventType, detail, status })
    }).catch(() => {});
  };

  // Phase 1A: Disable raw run_migration by default; never trust body.approved === true
  if (action === 'run_migration') {
    await writeAudit('SQL_MIGRATION_DENIED', `Percobaan run_migration ditolak (migration_id=${body.migration_id || 'raw_sql'})`, 'BLOCKED');
    if (process.env.ALLOW_APPROVED_MIGRATIONS !== 'true') {
      return res.status(403).json({
        ok: false,
        status: 'MIGRATION_DISABLED',
        reason: 'Eksekusi run_migration via API dinonaktifkan demi keamanan Phase 1. Jalankan file SQL terverifikasi langsung di Supabase SQL Editor.'
      });
    }
    const migId = String(body.migration_id || '').trim();
    if (!APPROVED_MIGRATION_ALLOWLIST.has(migId)) {
      return res.status(403).json({
        ok: false,
        status: 'FORBIDDEN',
        reason: 'Raw SQL ditolak. Hanya file migration pada allowlist yang boleh diajukan.'
      });
    }
    const approvalId = String(body.approval_id || '').trim();
    if (!approvalId) {
      return res.status(403).json({
        ok: false,
        status: 'WAITING_APPROVAL',
        reason: 'body.approved tidak diterima. Wajib menyertakan approval_id terverifikasi di ujang_approvals.'
      });
    }
    // Verify approval record server-side
    const appRes = await fetch(`${sbUrl}/rest/v1/ujang_approvals?id=eq.${encodeURIComponent(approvalId)}&owner_id=eq.${encodeURIComponent(user.id)}&status=eq.APPROVED&limit=1`, {
      headers: { apikey: sbAnon, Authorization: `Bearer ${bearer}` }
    });
    const appRows = appRes.ok ? await appRes.json() : [];
    const expectedHash = crypto.createHash('sha256').update(`run_migration:${migId}`).digest('hex').slice(0, 16);
    if (!Array.isArray(appRows) || !appRows[0] || appRows[0].used === true || !safeHashEqual(appRows[0].payload_hash, expectedHash)) {
      return res.status(403).json({
        ok: false,
        status: 'FORBIDDEN',
        reason: 'Approval tidak ditemukan, belum APPROVED, atau hash payload tidak cocok.'
      });
    }
    return res.status(501).json({
      ok: false,
      status: 'MANUAL_EXECUTION_REQUIRED',
      reason: 'Approval terverifikasi. Eksekusi DDL produksi tetap wajib melalui Supabase SQL Editor.'
    });
  }

  const runSql = async (query) => {
    const r = await fetch(`https://api.supabase.com/v1/projects/${encodeURIComponent(projectRef)}/database/query`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${sbPat}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ query })
    });
    const text = await r.text();
    let data = null;
    try { data = JSON.parse(text); } catch { data = text; }
    if (!r.ok) {
      const msg = (data && data.message) ? data.message : (typeof data === 'string' ? data : `HTTP ${r.status}`);
      const err = new Error(msg);
      err.httpStatus = r.status >= 400 ? r.status : 502;
      err.providerDiagnostic = normalizeProviderError('Supabase Management API', r.status, data);
      throw err;
    }
    return data;
  };

  try {
    if (action === 'status' || action === 'list_tables') {
      const rows = await runSql("SELECT table_name FROM information_schema.tables WHERE table_schema='public' AND table_name LIKE 'ujang_%' ORDER BY table_name;");
      await writeAudit('SQL_ADMIN_READ', `action=${action} count=${Array.isArray(rows) ? rows.length : 0}`, 'VERIFIED');
      return res.status(200).json({ ok: true, status: 'VERIFIED', count: Array.isArray(rows) ? rows.length : 0, tables: rows });
    }

    if (action === 'run_select') {
      const check = validateReadOnlySelect(body.sql);
      if (!check.ok) {
        await writeAudit('SQL_SELECT_BLOCKED', check.reason, 'BLOCKED');
        return res.status(403).json({ ok: false, status: 'BLOCKED', reason: check.reason });
      }
      const rows = await runSql(check.sql);
      await writeAudit('SQL_ADMIN_SELECT', `SELECT ok (${Array.isArray(rows) ? rows.length : 0} rows)`, 'VERIFIED');
      return res.status(200).json({ ok: true, status: 'VERIFIED', rows });
    }

    return res.status(400).json({ ok: false, status: 'BAD_REQUEST', reason: 'Action tidak dikenal: ' + action });
  } catch (err) {
    const code = err.httpStatus && err.httpStatus >= 400 ? err.httpStatus : 502;
    await writeAudit('SQL_ADMIN_ERROR', err.message || 'Management API error', 'FAILED');
    return res.status(code).json({
      ok: false,
      status: code === 401 || code === 403 ? 'BLOCKED_BY_PERMISSION' : 'FAILED',
      reason: err.message || 'Supabase Management API error',
      ...(err.providerDiagnostic ? { provider_diagnostic: err.providerDiagnostic } : {})
    });
  }
}
