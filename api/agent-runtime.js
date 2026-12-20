import { dailyMarketingRoute } from '../lib/ujang/daily-marketing.js';
import { runBackendHealth } from '../lib/ujang/backend-health.js';
import autonomousFeed from '../lib/ujang/nxa-autonomous-feed.js';
import serviceStatusRoute from '../lib/ujang/service-status-route.js';
import terminalRoute from '../lib/ujang/dev-terminal-route.js';
import devDownloadRoute from '../lib/ujang/dev-download-route.js';
import { applyStrictCors, verifyOwnerSession, checkRuntimeStops } from '../lib/ujang/security.js';
import { decryptSecret } from './connectors.js';
import operations from '../lib/ujang/operations.js';
import kasirDemoRoute from '../lib/ujang/kasir-demo-pilot.js';
import { cancelTask, deleteRecord, createAgent, createSkill, queueDevGoal, upsertProduct, syncProducts } from '../lib/ujang/agent-runtime-actions.js';

async function resolveProviderKey({ sbUrl, sbAnon, bearer, ownerId, provider }) {
  const p = String(provider || 'gemini').toLowerCase();
  const envMap = {
    gemini: process.env.GEMINI_API_KEY,
    groq: process.env.GROQ_API_KEY,
    openai: process.env.OPENAI_API_KEY,
    deepseek: process.env.DEEPSEEK_API_KEY
  };
  const secretName = `${p.toUpperCase()}_API_KEY`;
  try {
    const r = await fetch(
      `${sbUrl}/rest/v1/ujang_secrets_vault?select=*&owner_id=eq.${encodeURIComponent(ownerId)}&secret_key=eq.${encodeURIComponent(secretName)}&limit=1`,
      { headers: { apikey: sbAnon, Authorization: `Bearer ${bearer}` } }
    );
    if (r.ok) {
      const rows = await r.json();
      if (Array.isArray(rows) && rows[0]) {
        const dec = decryptSecret(rows[0]);
        if (dec) return dec;
      }
    }
  } catch {}
  return String(envMap[p] || '').trim();
}



const OWNER_WRITE_TABLES = new Set([
  'ujang_tasks', 'ujang_workflows', 'ujang_approvals', 'ujang_audit_logs',
  'ujang_agents', 'ujang_skills', 'nxa_dev_goals', 'ujang_projects'
]);

async function ownerRest({ sbUrl, sbAnon, bearer, table, query = '', method = 'GET', body, prefer }) {
  if (!OWNER_WRITE_TABLES.has(table)) {
    return { ok: false, status: 403, data: { message: 'Tabel tidak diizinkan.' } };
  }
  const suffix = query ? `?${query}` : '';
  try {
    const response = await fetch(`${sbUrl}/rest/v1/${table}${suffix}`, {
      method,
      headers: {
        apikey: sbAnon,
        Authorization: `Bearer ${bearer}`,
        'Content-Type': 'application/json',
        ...(prefer ? { Prefer: prefer } : {})
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) })
    });
    const raw = await response.text();
    let data = null;
    try { data = raw ? JSON.parse(raw) : null; } catch { data = raw; }
    return { ok: response.ok, status: response.status, data };
  } catch (error) {
    return { ok: false, status: 503, data: { message: error.message || 'Database request gagal.' } };
  }
}

async function ownerRpc({ sbUrl, sbAnon, bearer, functionName, body }) {
  const allowed = new Set(['ujang_delete_task_transactional']);
  if (!allowed.has(functionName)) {
    return { ok: false, status: 403, data: { message: 'RPC tidak diizinkan.' } };
  }
  try {
    const response = await fetch(`${sbUrl}/rest/v1/rpc/${functionName}`, {
      method: 'POST',
      headers: {
        apikey: sbAnon,
        Authorization: `Bearer ${bearer}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(body || {})
    });
    const raw = await response.text();
    let data = null;
    try { data = raw ? JSON.parse(raw) : null; } catch { data = raw; }
    return { ok: response.ok, status: response.status, data };
  } catch (error) {
    return { ok: false, status: 503, data: { message: error.message || 'RPC request gagal.' } };
  }
}

async function writeAuditLog({ sbUrl, sbAnon, bearer, ownerId, eventType, detail, status }) {
  return ownerRest({
    sbUrl, sbAnon, bearer, table: 'ujang_audit_logs', method: 'POST', prefer: 'return=minimal',
    body: { owner_id: ownerId, actor: 'AGENT_RUNTIME', event_type: eventType, detail: String(detail || '').slice(0, 1000), status }
  });
}

export default async function handler(req, res) {
  if (req.query?.workspace === 'daily-marketing') return dailyMarketingRoute(req, res);
  if (req.query?.workspace === 'kasir-demo-pilot') return kasirDemoRoute(req, res);
  if (req.query?.ujang_route === 'nxa-autonomous-feed' || String(req.url || '').split('?')[0] === '/api/nxa-autonomous-feed') {
    return autonomousFeed(req, res);
  }
  if (req.query?.workspace === 'download') return devDownloadRoute(req, res);
  if (req.query?.workspace === 'terminal') return terminalRoute(req, res);
  if (req.query?.workspace === 'service-status') return serviceStatusRoute(req, res);
  // Share one Vercel function; the operations handler enforces its own Owner and STOP checks.
  if (req.query?.ujang_route === 'operations' || String(req.url || '').split('?')[0] === '/api/operations') {
    return operations(req, res);
  }
  const cors = applyStrictCors(req, res, 'GET, POST, OPTIONS');
  if (!cors.ok) return res.status(403).json({ ok: false, status: 'CORS_FORBIDDEN' });
  if (req.method === 'OPTIONS') return res.status(200).end();

  const auth = await verifyOwnerSession(req);
  if (!auth.ok) return res.status(auth.status).json({ ok: false, status: auth.code, reason: auth.reason });
  const { user, bearer, sbUrl, sbAnon } = auth;

  let body = {};
  try {
    body = req.method === 'POST' ? (typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {})) : (req.query || {});
  } catch {
    return res.status(400).json({ ok: false, status: 'BAD_REQUEST' });
  }

  const action = String(body.action || 'health_summary').trim();
  const headers = { apikey: sbAnon, Authorization: `Bearer ${bearer}`, 'Content-Type': 'application/json' };

  if (action === 'backend_health_check') {
    res.setHeader('Cache-Control', 'no-store');
    if (req.method !== 'POST') {
      res.setHeader('Allow', 'POST');
      return res.status(405).json({ ok: false, status: 'METHOD_NOT_ALLOWED' });
    }
    // The RPC checks the Owner, linked agent/skill, and STOP again on every attempt.
    const result = await runBackendHealth(body.request_id, auth);
    return res.status(result.http).json(result.data);
  }

  // Owner Runtime Controls on live ujang_connector_runtime_controls (master_stop) & ujang_settings (emergency_stopped)
  if (action === 'toggle_master_stop') {
    const r = await fetch(`${sbUrl}/rest/v1/ujang_connector_runtime_controls?on_conflict=owner_id`, {
      method: 'POST',
      headers: { ...headers, Prefer: 'resolution=merge-duplicates,return=representation' },
      body: JSON.stringify({
        owner_id: user.id,
        master_stop: Boolean(body.enabled),
        stop_reason: String(body.reason || (body.enabled ? 'Dihentikan oleh Owner' : 'Dibuka oleh Owner')),
        changed_at: new Date().toISOString(),
        changed_by: user.id
      })
    });
    const d = await r.json().catch(() => []);
    if (!r.ok) return res.status(503).json({ ok: false, status: 'FAILED', reason: d.message || 'Gagal update Master STOP' });
    return res.status(200).json({ ok: true, status: 'VERIFIED', runtimeControls: Array.isArray(d) ? d[0] : d });
  }

  // Enforce Master STOP + Emergency STOP + Agent STOP fail-closed
  const stop = await checkRuntimeStops({ sbUrl, sbAnon, bearer, ownerId: user.id, agentId: body.agent_id || '' });
  if (!stop.ok) return res.status(stop.status).json({ ok: false, status: stop.code, reason: stop.reason });

  if (action === 'health_summary') {
    return res.status(200).json({
      ok: true,
      status: 'VERIFIED',
      settings: stop.settings,
      runtimeControls: stop.runtimeControls,
      envProviders: {
        gemini: Boolean(process.env.GEMINI_API_KEY),
        groq: Boolean(process.env.GROQ_API_KEY),
        openai: Boolean(process.env.OPENAI_API_KEY),
        deepseek: Boolean(process.env.DEEPSEEK_API_KEY)
      }
    });
  }

  if (action === 'ai_chat') {
    const provider = String(body.provider || 'gemini').toLowerCase();
    const model = String(body.model || (provider === 'gemini' ? 'gemini-2.5-flash' : 'llama-3.3-70b-versatile'));
    const prompt = String(body.prompt || '').trim();
    const systemPrompt = String(body.system || 'Anda NXA, asisten operasional NexaFlow Digital Solution. Nama produknya NXA Autonomous OS.').trim();
    if (!prompt) return res.status(400).json({ ok: false, status: 'FAILED', reason: 'Prompt kosong.' });

    const apiKey = await resolveProviderKey({ sbUrl, sbAnon, bearer, ownerId: user.id, provider });
    if (!apiKey) return res.status(503).json({ ok: false, status: 'MISSING_CONFIG', reason: `API key ${provider} belum ada di Vault atau Vercel Env.` });

    try {
      if (provider === 'gemini') {
        const gr = await fetch(
          `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              systemInstruction: { parts: [{ text: systemPrompt }] },
              contents: [{ role: 'user', parts: [{ text: prompt }] }]
            })
          }
        );
        const gd = await gr.json().catch(() => ({}));
        if (!gr.ok) return res.status(gr.status).json({ ok: false, status: 'FAILED', reason: gd.error?.message || `Gemini HTTP ${gr.status}` });
        const text = gd?.candidates?.[0]?.content?.parts?.[0]?.text || '';
        return res.status(200).json({ ok: true, status: 'VERIFIED', provider, model, text });
      }

      const urlMap = {
        groq: 'https://api.groq.com/openai/v1/chat/completions',
        openai: 'https://api.openai.com/v1/chat/completions',
        deepseek: 'https://api.deepseek.com/v1/chat/completions'
      };
      const endpoint = urlMap[provider];
      if (!endpoint) return res.status(400).json({ ok: false, status: 'FAILED', reason: 'Provider tidak didukung: ' + provider });
      const or = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
        body: JSON.stringify({
          model,
          messages: [{ role: 'system', content: systemPrompt }, { role: 'user', content: prompt }]
        })
      });
      const od = await or.json().catch(() => ({}));
      if (!or.ok) return res.status(or.status).json({ ok: false, status: 'FAILED', reason: od.error?.message || `HTTP ${or.status}` });
      return res.status(200).json({ ok: true, status: 'VERIFIED', provider, model, text: od?.choices?.[0]?.message?.content || '' });
    } catch (e) {
      return res.status(500).json({ ok: false, status: 'FAILED', reason: e.message || 'AI proxy error' });
    }
  }

  if (action === 'cancel_task') {
    const result = await cancelTask({
      taskId: body.taskId, ownerId: user.id, ownerRest, writeAuditLog,
      sbUrl, sbAnon, bearer
    });
    return res.status(result.statusCode).json(result.body);
  }

  if (action === 'delete_record') {
    if (req.method !== 'POST') {
      res.setHeader('Allow', 'POST');
      return res.status(405).json({ ok: false, status: 'METHOD_NOT_ALLOWED' });
    }
    const result = await deleteRecord({
      table: body.table, recordId: body.id, ownerId: user.id,
      ownerRest, ownerRpc,
      taskDeleteRpcEnabled: process.env.UJANG_TASK_DELETE_RPC_ENABLED === 'true',
      writeAuditLog, sbUrl, sbAnon, bearer
    });
    return res.status(result.statusCode).json(result.body);
  }

  if (action === 'create_agent') {
    const result = await createAgent({
      payload: body.agent || body, ownerId: user.id,
      ownerRest, writeAuditLog, sbUrl, sbAnon, bearer
    });
    return res.status(result.statusCode).json(result.body);
  }

  if (action === 'create_skill') {
    const result = await createSkill({
      payload: body.skill || body, ownerId: user.id,
      ownerRest, writeAuditLog, sbUrl, sbAnon, bearer
    });
    return res.status(result.statusCode).json(result.body);
  }

  if (action === 'queue_dev_goal') {
    res.setHeader('Cache-Control', 'no-store');
    if (req.method !== 'POST') return res.status(405).json({ ok: false, status: 'METHOD_NOT_ALLOWED' });
    const result = await queueDevGoal({
      payload: body, ownerId: user.id,
      ownerRest, writeAuditLog, sbUrl, sbAnon, bearer
    });
    return res.status(result.statusCode).json(result.body);
  }

  if (action === 'upsert_product') {
    const result = await upsertProduct({
      payload: body.product || body, ownerId: user.id,
      ownerRest, ownerRpc, writeAuditLog, sbUrl, sbAnon, bearer
    });
    return res.status(result.statusCode).json(result.body);
  }

  if (action === 'sync_products') {
    const result = await syncProducts({ ownerRpc, sbUrl, sbAnon, bearer });
    return res.status(result.statusCode).json(result.body);
  }

  return res.status(400).json({ ok: false, status: 'FAILED', reason: 'Action runtime tidak dikenal: ' + action });
}
