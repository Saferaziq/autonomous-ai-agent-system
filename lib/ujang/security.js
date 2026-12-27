import crypto from 'node:crypto';

export const DEFAULT_OWNER_UUID = 'fa2c2a90-46b7-4633-bd89-6571aa6f9e37';
export const DEFAULT_OWNER_EMAIL = 'dinamis.id.shop@gmail.com';

const DEFAULT_ALLOWED_ORIGINS = [
  'https://autonomous-ai-agent-system.vercel.app',
  'http://localhost:3000',
  'http://127.0.0.1:3000'
];

export const FORBIDDEN_HRD_KAS_REGEX =
  /\b(kas_entries|kas_settings|hrd_settings|employees|payslips|leave_requests|technician_assets)\b/i;

export function getAllowedOrigins() {
  const extra = String(process.env.UJANG_ALLOWED_ORIGINS || '')
    .split(',')
    .map(s => s.trim())
    .filter(Boolean);
  // Trust only this deployment's own Vercel-generated hostname for the UJANG preview.
  const host = process.env.VERCEL_URL || '';
  if (process.env.VERCEL_ENV === 'preview' &&
      process.env.VERCEL_GIT_COMMIT_REF === 'feat/ujang-approved-dashboard-integration' &&
      /^autonomous-ai-agent-system-[a-z0-9-]+\.vercel\.app$/.test(host)) {
    extra.push('https://' + host);
  }
  return new Set([...DEFAULT_ALLOWED_ORIGINS, ...extra].filter(origin => {
    try {
      const u = new URL(origin);
      return u.origin === origin && !/(?:^|[.-])(?:kas|kasir|hrd|asnet|addr)(?:[.-]|$)/i.test(u.hostname);
    } catch { return false; }
  }));
}

export function applyStrictCors(req, res, methods = 'POST, OPTIONS') {
  const origin = String(req.headers?.origin || '').trim();
  const allowed = getAllowedOrigins();
  res.setHeader('Vary', 'Origin');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  res.setHeader('Access-Control-Allow-Methods', methods);
  if (origin) {
    if (!allowed.has(origin)) return { ok: false, origin };
    res.setHeader('Access-Control-Allow-Origin', origin);
  }
  return { ok: true, origin };
}

export function getSupabaseEnv() {
  const sbUrl = String(process.env.SUPABASE_URL || '').trim();
  const sbAnon = String(process.env.SUPABASE_ANON_KEY || '').trim();
  if (!sbUrl || !sbAnon) {
    return {
      ok: false,
      status: 503,
      code: 'CONFIG_MISSING',
      reason: 'SUPABASE_URL dan SUPABASE_ANON_KEY wajib diset di Vercel Environment Variables.'
    };
  }
  const allowedUrl = 'https://lhqinxxgwsrduzdcxpox.supabase.co';
  if (sbUrl !== allowedUrl && sbUrl !== allowedUrl + '/') {
    return { ok: false, status: 503, code: 'CONFIG_TARGET_NOT_ALLOWED', reason: 'Target Supabase di luar proyek NXA yang diizinkan.' };
  }
  return { ok: true, sbUrl: allowedUrl, sbAnon };
}

export async function verifyOwnerSession(req, { signal } = {}) {
  const env = getSupabaseEnv();
  if (!env.ok) return env;

  const authHeader = String(req.headers?.authorization || '');
  const bearer = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  if (!bearer) {
    return { ok: false, status: 401, code: 'UNAUTHORIZED', reason: 'Token sesi Owner wajib disertakan.' };
  }

  const ownerUuid = String(process.env.UJANG_OWNER_USER_ID || DEFAULT_OWNER_UUID).trim();
  const ownerEmail = String(process.env.UJANG_OWNER_EMAIL || DEFAULT_OWNER_EMAIL).trim().toLowerCase();

  try {
    const uRes = await fetch(`${env.sbUrl}/auth/v1/user`, {
      signal, headers: { apikey: env.sbAnon, Authorization: `Bearer ${bearer}` }
    });
    if (!uRes.ok) {
      return { ok: false, status: 401, code: 'UNAUTHORIZED', reason: 'Sesi Owner tidak valid.' };
    }
    const user = await uRes.json();
    if (!user?.id || user.id !== ownerUuid) {
      return { ok: false, status: 403, code: 'FORBIDDEN', reason: 'Bukan akun Owner sah (UUID tidak cocok).' };
    }
    if (ownerEmail && String(user.email || '').toLowerCase() !== ownerEmail) {
      return { ok: false, status: 403, code: 'FORBIDDEN', reason: 'Bukan akun Owner sah (email tidak cocok).' };
    }
    return { ok: true, user, bearer, sbUrl: env.sbUrl, sbAnon: env.sbAnon };
  } catch {
    return { ok: false, status: 503, code: 'STOP_STATE_UNKNOWN', reason: 'Auth server tidak terjangkau (fail-closed).' };
  }
}

export async function checkRuntimeStops({ sbUrl, sbAnon, bearer, ownerId, agentId = '', signal }) {
  try {
    // 1. Check ujang_settings.emergency_stopped
    const stRes = await fetch(
      `${sbUrl}/rest/v1/ujang_settings?select=owner_id,emergency_stopped,ai_provider,ai_model,monthly_budget_usd&owner_id=eq.${encodeURIComponent(ownerId)}&limit=1`,
      { signal, headers: { apikey: sbAnon, Authorization: `Bearer ${bearer}` } }
    );
    if (!stRes.ok) {
      return { ok: false, status: 503, code: 'STOP_STATE_UNKNOWN', reason: 'Gagal membaca status Emergency STOP (fail-closed).' };
    }
    const stRows = await stRes.json();
    const row = Array.isArray(stRows) ? stRows[0] : null;
    if (!row || typeof row.emergency_stopped !== 'boolean') {
      return { ok: false, status: 503, code: 'STOP_STATE_UNKNOWN', reason: 'Baris Emergency STOP tidak ditemukan atau tidak valid (fail-closed).' };
    }
    if (row.emergency_stopped === true) {
      return { ok: false, status: 403, code: 'LOCKDOWN', reason: 'Emergency STOP AKTIF. Seluruh eksekusi diblokir.' };
    }

    // 2. Check ujang_connector_runtime_controls.master_stop (actual live table)
    const rcRes = await fetch(
      `${sbUrl}/rest/v1/ujang_connector_runtime_controls?select=owner_id,master_stop,stop_reason&owner_id=eq.${encodeURIComponent(ownerId)}&limit=1`,
      { signal, headers: { apikey: sbAnon, Authorization: `Bearer ${bearer}` } }
    );
    if (!rcRes.ok) {
      return { ok: false, status: 503, code: 'STOP_STATE_UNKNOWN', reason: 'Gagal membaca status Master STOP (fail-closed).' };
    }
    const rcRows = await rcRes.json();
    const rcRow = Array.isArray(rcRows) ? rcRows[0] : null;
    if (!rcRow || typeof rcRow.master_stop !== 'boolean') {
      return { ok: false, status: 503, code: 'STOP_STATE_UNKNOWN', reason: 'Baris Master STOP tidak ditemukan atau tidak valid (fail-closed).' };
    }
    if (rcRow.master_stop === true) {
      return { ok: false, status: 403, code: 'LOCKDOWN', reason: rcRow.stop_reason || 'Master STOP AKTIF. Seluruh eksekusi diblokir.' };
    }

    // 3. Check Agent STOP (PAUSED/DISABLED)
    if (agentId) {
      const agRes = await fetch(
        `${sbUrl}/rest/v1/ujang_agents?select=id,status,name&id=eq.${encodeURIComponent(agentId)}&owner_id=eq.${encodeURIComponent(ownerId)}&limit=1`,
        { signal, headers: { apikey: sbAnon, Authorization: `Bearer ${bearer}` } }
      );
      if (!agRes.ok) {
        return { ok: false, status: 503, code: 'STOP_STATE_UNKNOWN', reason: 'Gagal membaca status Agent STOP (fail-closed).' };
      }
      const agRows = await agRes.json();
      const ag = Array.isArray(agRows) ? agRows[0] : null;
      if (!ag || ag.id !== agentId || String(ag.status || '').toUpperCase() !== 'ACTIVE') {
        return { ok: false, status: 403, code: 'AGENT_STOPPED', reason: `Agent ${ag?.name || agentId} sedang dihentikan (${ag?.status || "UNKNOWN"}).` };
      }
    }

    return {
      ok: true,
      settings: row || { emergency_stopped: false },
      runtimeControls: rcRow || { master_stop: false }
    };
  } catch {
    return { ok: false, status: 503, code: 'STOP_STATE_UNKNOWN', reason: 'Database tidak dapat dijangkau; fail-closed aktif.' };
  }
}

export function safeHashEqual(a, b) {
  const s1 = String(a || '').trim().toLowerCase();
  const s2 = String(b || '').trim().toLowerCase();
  if (!/^[a-f0-9]{64}$/.test(s1) || !/^[a-f0-9]{64}$/.test(s2)) return false;
  return crypto.timingSafeEqual(Buffer.from(s1, 'utf8'), Buffer.from(s2, 'utf8'));
}
