import { verifyOwnerSession, checkRuntimeStops, FORBIDDEN_HRD_KAS_REGEX } from './security.js';

function send(res, status, payload) {
  return res.status(status).json(payload);
}

async function authenticate(req, { signal } = {}) {
  const session = await verifyOwnerSession(req, { signal });
  if (!session.ok) return { ok: false, status: session.status, reason: session.reason };
  const stops = await checkRuntimeStops({
    sbUrl: session.sbUrl, sbAnon: session.sbAnon, bearer: session.bearer, ownerId: session.user.id, signal
  });
  if (!stops.ok) return { ok: false, status: stops.status, reason: stops.reason };
  return {
    ok: true, status: 200, user: session.user,
    config: { sbUrl: session.sbUrl, sbAnon: session.sbAnon, bearer: session.bearer, signal }
  };
}

async function adminFetch(config, resource, options = {}) {
  const path = String(resource || '').trim();
  const table = path.split('?')[0].replace(/^\/+/, '');
  if (!table.startsWith('ujang_') || FORBIDDEN_HRD_KAS_REGEX.test(table)) {
    throw new Error('Akses ditolak: endpoint hanya untuk tabel UJANG.');
  }
  const base = String(config?.sbUrl || '').replace(/\/+$/, '');
  if (!base || !config?.sbAnon || !config?.bearer) throw new Error('Konfigurasi sesi UJANG tidak lengkap.');
  const url = new URL(path, base + '/rest/v1/');
  if (url.origin !== new URL(base).origin || !url.pathname.startsWith('/rest/v1/ujang_')) {
    throw new Error('Target database tidak diizinkan.');
  }
  const headers = {
    apikey: config.sbAnon, Authorization: 'Bearer ' + config.bearer, 'Content-Type': 'application/json'
  };
  if (options.prefer) headers.Prefer = options.prefer;
  const response = await fetch(url.toString(), {
    method: String(options.method || 'GET').toUpperCase(), headers, signal: options.signal ?? config.signal,
    ...(options.body === undefined ? {} : {
      body: typeof options.body === 'string' ? options.body : JSON.stringify(options.body)
    })
  });
  const raw = await response.text();
  let data = null;
  try { data = raw ? JSON.parse(raw) : null; } catch { data = raw; }
  if (!response.ok) {
    const message = data && typeof data === 'object' ? (data.message || data.error || data.hint) : data;
    throw new Error(String(message || ('Supabase HTTP ' + response.status)).slice(0, 300));
  }
  return data;
}

async function audit(config, ownerId, eventType, detail, status, extraDetail = '') {
  try {
    await adminFetch(config, 'ujang_audit_logs', {
      method: 'POST', prefer: 'return=minimal',
      body: {
        owner_id: ownerId, actor: 'UJANG_AI',
        event_type: String(eventType || 'AI_EVENT').slice(0, 100),
        detail: [detail, extraDetail].filter(Boolean).map(x => String(x)).join(' | ').slice(0, 1000),
        status: String(status || 'UNKNOWN').slice(0, 40)
      }
    });
    return { ok: true };
  } catch { return { ok: false }; }
}

export { send, authenticate, adminFetch, audit };
