import { applyStrictCors, verifyOwnerSession, checkRuntimeStops } from './_security.js';
import { decryptSecret } from './connectors.js';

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

export default async function handler(req, res) {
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
    const systemPrompt = String(body.system || 'Anda UJANG Autonomous AI Agent.').trim();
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
    const taskId = String(body.taskId || '').trim();
    if (!taskId) return res.status(400).json({ ok: false, status: 'FAILED', reason: 'taskId wajib diisi' });
    const up = await sbAdminFetch(`ujang_tasks?id=eq.${encodeURIComponent(taskId)}&owner_id=eq.${encodeURIComponent(owner.user.id)}`, {
      method: 'PATCH',
      body: JSON.stringify({
        status: 'FAILED',
        verification_note: 'Dibatalkan oleh Owner',
        locked_by: null,
        lease_expires_at: null
      })
    });
    if (!up.ok) return res.status(up.status).json({ ok: false, status: 'FAILED', reason: 'Gagal membatalkan task' });
    await sbAdminFetch(`ujang_approvals?task_id=eq.${encodeURIComponent(taskId)}&owner_id=eq.${encodeURIComponent(owner.user.id)}&status=eq.WAITING%20APPROVAL`, {
      method: 'PATCH',
      body: JSON.stringify({ status: 'REJECTED' })
    }).catch(() => {});
    await writeAuditLog(owner.user.id, 'RUNTIME_TASK_CANCEL', `Task ${taskId} dibatalkan Owner`, 'VERIFIED');
    return res.status(200).json({ ok: true, status: 'VERIFIED', taskId });
  }

  if (action === 'delete_record') {
    const allowedTables = new Set(['ujang_tasks', 'ujang_workflows', 'ujang_approvals']);
    const table = String(body.table || '').trim();
    const recId = String(body.id || '').trim();
    if (!allowedTables.has(table)) {
      return res.status(403).json({ ok: false, status: 'FORBIDDEN', reason: 'Tabel tidak diizinkan untuk delete_record: ' + table });
    }
    if (!recId) return res.status(400).json({ ok: false, status: 'FAILED', reason: 'id wajib diisi' });
    if (table === 'ujang_tasks') {
      await sbAdminFetch(`ujang_approvals?task_id=eq.${encodeURIComponent(recId)}&owner_id=eq.${encodeURIComponent(owner.user.id)}`, { method: 'DELETE' }).catch(() => {});
    }
    const del = await sbAdminFetch(`${table}?id=eq.${encodeURIComponent(recId)}&owner_id=eq.${encodeURIComponent(owner.user.id)}`, { method: 'DELETE' });
    if (!del.ok) return res.status(del.status).json({ ok: false, status: 'FAILED', reason: 'Gagal menghapus record' });
    await writeAuditLog(owner.user.id, 'RUNTIME_DELETE', `Hapus ${table}:${recId}`, 'VERIFIED');
    return res.status(200).json({ ok: true, status: 'VERIFIED', table, id: recId });
  }

  return res.status(400).json({ ok: false, status: 'FAILED', reason: 'Action runtime tidak dikenal: ' + action });
}
