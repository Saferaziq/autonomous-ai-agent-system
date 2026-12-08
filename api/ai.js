import crypto from 'crypto';
import { send, authenticate, adminFetch, audit } from './_ujang-auth.js';

function decryptVaultSecret(encryptedPayload) {
  const masterKey = process.env.UJANG_VAULT_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY || '';
  if (!masterKey || !encryptedPayload) return null;
  try {
    const parts = String(encryptedPayload).split(':');
    if (parts.length !== 3) return null;
    const keyHash = crypto.createHash('sha256').update(masterKey).digest();
    const iv = Buffer.from(parts[0], 'hex');
    const authTag = Buffer.from(parts[1], 'hex');
    const decipher = crypto.createDecipheriv('aes-256-gcm', keyHash, iv);
    decipher.setAuthTag(authTag);
    let decrypted = decipher.update(parts[2], 'hex', 'utf8');
    decrypted += decipher.final('utf8');
    return decrypted;
  } catch {
    return null;
  }
}

async function resolveProviderKey(c, ownerId, envName, vaultKeyNames) {
  if (process.env[envName]) return process.env[envName];
  try {
    const inFilter = vaultKeyNames.map(k => `"${k}"`).join(',');
    const rows = await adminFetch(
      c,
      `ujang_secrets_vault?owner_id=eq.${encodeURIComponent(ownerId)}&secret_key=in.(${encodeURIComponent(inFilter)})&select=secret_key,encrypted_value`
    );
    if (Array.isArray(rows)) {
      for (const row of rows) {
        const plain = decryptVaultSecret(row.encrypted_value);
        if (plain) return plain;
      }
    }
  } catch (_) {}
  return null;
}

async function callSingleMentor(c, ownerId, mentorKey, prompt, systemInstruction) {
  const startMs = Date.now();
  const keyLower = String(mentorKey || 'gemini-2.5-pro').toLowerCase();

  if (keyLower.startsWith('gpt')) {
    const apiKey = await resolveProviderKey(c, ownerId, 'OPENAI_API_KEY', ['OPENAI_API_KEY', 'openai']);
    if (!apiKey) throw new Error('OPENAI_API_KEY belum terpasang di env maupun ujang_secrets_vault.');
    const r = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({
        model: mentorKey,
        messages: [
          { role: 'system', content: systemInstruction },
          { role: 'user', content: prompt }
        ]
      })
    });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(d.error?.message || `OpenAI HTTP ${r.status}`);
    return {
      provider: 'openai',
      model: mentorKey,
      mentor: `GPT (${mentorKey})`,
      text: d.choices?.[0]?.message?.content || '',
      promptTokens: d.usage?.prompt_tokens || 0,
      completionTokens: d.usage?.completion_tokens || 0,
      latencyMs: Date.now() - startMs
    };
  }

  if (keyLower.startsWith('claude')) {
    const apiKey = await resolveProviderKey(c, ownerId, 'ANTHROPIC_API_KEY', ['ANTHROPIC_API_KEY', 'claude', 'anthropic']);
    if (!apiKey) throw new Error('ANTHROPIC_API_KEY belum terpasang di env maupun ujang_secrets_vault.');
    const modelId = mentorKey === 'claude' ? 'claude-3-7-sonnet-latest' : mentorKey;
    const r = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': apiKey,
        'anthropic-version': '2023-06-01'
      },
      body: JSON.stringify({
        model: modelId,
        max_tokens: 2048,
        system: systemInstruction,
        messages: [{ role: 'user', content: prompt }]
      })
    });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(d.error?.message || `Anthropic HTTP ${r.status}`);
    return {
      provider: 'anthropic',
      model: modelId,
      mentor: `Claude (${modelId})`,
      text: d.content?.[0]?.text || '',
      promptTokens: d.usage?.input_tokens || 0,
      completionTokens: d.usage?.output_tokens || 0,
      latencyMs: Date.now() - startMs
    };
  }

  if (keyLower.startsWith('llama') || keyLower.startsWith('mixtral') || keyLower.startsWith('gemma')) {
    const apiKey = await resolveProviderKey(c, ownerId, 'GROQ_API_KEY', ['GROQ_API_KEY', 'groq']);
    if (!apiKey) throw new Error('GROQ_API_KEY belum terpasang di env maupun ujang_secrets_vault.');
    const r = await fetch('https://api.groq.com/openai/v1/chat/completions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({
        model: mentorKey,
        messages: [
          { role: 'system', content: systemInstruction },
          { role: 'user', content: prompt }
        ]
      })
    });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(d.error?.message || `Groq HTTP ${r.status}`);
    return {
      provider: 'groq',
      model: mentorKey,
      mentor: `Groq (${mentorKey})`,
      text: d.choices?.[0]?.message?.content || '',
      promptTokens: d.usage?.prompt_tokens || 0,
      completionTokens: d.usage?.completion_tokens || 0,
      latencyMs: Date.now() - startMs
    };
  }

  const apiKey = await resolveProviderKey(c, ownerId, 'GEMINI_API_KEY', ['GEMINI_API_KEY', 'gemini']);
  if (!apiKey) throw new Error('GEMINI_API_KEY belum terpasang di env maupun ujang_secrets_vault.');
  const modelId = keyLower.startsWith('gemini') ? mentorKey : 'gemini-2.5-pro';
  const r = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(modelId)}:generateContent?key=${encodeURIComponent(apiKey)}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: systemInstruction }] },
        contents: [{ role: 'user', parts: [{ text: prompt }] }]
      })
    }
  );
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.error?.message || `Gemini HTTP ${r.status}`);
  return {
    provider: 'google',
    model: modelId,
    mentor: `Gemini (${modelId})`,
    text: (d.candidates?.[0]?.content?.parts || []).map(p => p.text || '').join('\n'),
    promptTokens: d.usageMetadata?.promptTokenCount || 0,
    completionTokens: d.usageMetadata?.candidatesTokenCount || 0,
    latencyMs: Date.now() - startMs
  };
}

async function handleMultiMentor(req, res, c, user, body) {
  const {
    conversation_id = null,
    prompt,
    mode = 'SINGLE',
    mentors = ['gemini-2.5-pro'],
    attachments = [],
    idempotency_key = null
  } = body;

  if (!prompt || !String(prompt).trim()) {
    return send(res, 400, { ok: false, status: 'FAILED', reason: 'Prompt tidak boleh kosong.' });
  }

  try {
    const [ctrls, settings] = await Promise.all([
      adminFetch(c, `ujang_connector_runtime_controls?owner_id=eq.${encodeURIComponent(user.id)}&select=master_stop&limit=1`),
      adminFetch(c, `ujang_settings?owner_id=eq.${encodeURIComponent(user.id)}&select=emergency_stopped&limit=1`)
    ]);
    if (ctrls?.[0]?.master_stop || settings?.[0]?.emergency_stopped) {
      return send(res, 403, { ok: false, status: 'BLOCKED', reason: 'BLOCKED: MASTER STOP atau EMERGENCY STOP sedang aktif.' });
    }
  } catch (_) {}

  try {
    const attContext = Array.isArray(attachments) && attachments.length
      ? '\n\nKonteks Lampiran:\n' + attachments.map(a => `--- ${a.name} ---\n${String(a.content || '').slice(0, 6000)}`).join('\n')
      : '';
    const fullPrompt = `${String(prompt).slice(0, 24000)}${attContext}`;
    const sysPrompt = 'Anda adalah mentor arsitek UJANG. Jawab akurat, implementable, dan patuhi aturan anti-simulasi: jangan pernah mengklaim status VERIFIED atau FINAL tanpa bukti nyata.';
    const activeList = mode === 'SINGLE' ? [mentors[0] || 'gemini-2.5-pro'] : mentors.slice(0, 3);

    const results = [];
    for (let i = 0; i < activeList.length; i++) {
      const roleLabel =
        mode === 'SINGLE'
          ? 'Single Advisor'
          : mode === 'MULTI'
            ? (i === 0 ? 'Primary Proposal' : 'Cross-Review')
            : `Debater #${i + 1}`;

      const effectivePrompt =
        i > 0 && mode === 'MULTI'
          ? `Lakukan Cross-Review kritis atas proposal berikut dan tunjukkan celah keamanan/arsitekturnya:\n${results[0].text}\n\nPermintaan awal: ${fullPrompt}`
          : fullPrompt;

      const reply = await callSingleMentor(c, user.id, activeList[i], effectivePrompt, sysPrompt);
      results.push({
        mentor: reply.mentor,
        role: roleLabel,
        text: reply.text,
        tokens: reply.promptTokens + reply.completionTokens,
        latencyMs: reply.latencyMs
      });

      adminFetch(c, 'ujang_provider_usage', {
        method: 'POST',
        body: JSON.stringify({
          owner_id: user.id,
          conversation_id,
          provider: reply.provider,
          model_id: reply.model,
          prompt_tokens: reply.promptTokens,
          completion_tokens: reply.completionTokens,
          latency_ms: reply.latencyMs,
          status: 'COMPLETED'
        })
      }).catch(() => {});
    }

    let consensus = null;
    if (mode === 'DEBATE' && results.length > 1) {
      const synthPrompt = `Rangkum keputusan konsensus teknis yang objektif dan implementable dari argumen berikut:\n\n` +
        results.map(r => `[${r.mentor}]: ${r.text}`).join('\n\n');
      const synthReply = await callSingleMentor(c, user.id, 'gemini-2.5-pro', synthPrompt, sysPrompt);
      consensus = synthReply.text;
    }

    if (conversation_id) {
      adminFetch(c, 'ujang_messages', {
        method: 'POST',
        body: JSON.stringify({
          owner_id: user.id,
          conversation_id,
          role: 'assistant',
          chat_mode: mode,
          workflow_stage: 'PRD DRAFT',
          stage_status: 'COMPLETED',
          mentors_output: results,
          consensus_text: consensus,
          idempotency_key
        })
      }).catch(() => {});
    }

    await audit(c, user.id, 'MULTI_MENTOR_CHAT', mode, 'SUCCESS');
    return send(res, 200, {
      ok: true,
      status: 'COMPLETED',
      mentorsOutput: results,
      consensus
    });
  } catch (err) {
    await audit(c, user.id, 'MULTI_MENTOR_CHAT', mode, 'FAILED', String(err.message || '').slice(0, 200));
    return send(res, 502, {
      ok: false,
      status: 'FAILED',
      retryable: true,
      reason: err.message
    });
  }
}

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return send(res, 405, { ok: false, status: 'FAILED' });
  }

  const a = await authenticate(req);
  if (!a.ok) {
    return send(res, a.status, {
      ok: false,
      status: a.status === 403 ? 'BLOCKED' : 'UNAUTHORIZED',
      reason: a.reason
    });
  }

  const { config: c, user } = a;
  const body = req.body || {};

  if (body.prompt || body.action === 'multi_mentor') {
    return handleMultiMentor(req, res, c, user, body);
  }

  const messages = Array.isArray(body.messages) ? body.messages : [];
  if (!messages.length || messages.length > 30) {
    return send(res, 400, { ok: false, status: 'FAILED', reason: 'Provide 1-30 chat messages' });
  }
  const clean = messages.map(m => ({
    role: ['user', 'assistant', 'system'].includes(m.role) ? m.role : 'user',
    content: String(m.content || '').slice(0, 12000)
  }));
  if (clean.reduce((n, m) => n + m.content.length, 0) > 30000) {
    return send(res, 413, { ok: false, status: 'FAILED', reason: 'Context exceeds 30,000 characters' });
  }

  const provider = String(process.env.UJANG_AI_PROVIDER || 'groq').toLowerCase();
  const model = process.env.UJANG_AI_MODEL || '';
  let url, key, payload, headers = { 'Content-Type': 'application/json' };

  if (provider === 'gemini') {
    key = process.env.GEMINI_API_KEY;
    if (!key) return send(res, 503, { ok: false, status: 'NEEDS_CONFIGURATION', required: ['GEMINI_API_KEY'] });
    const chosen = model || 'gemini-2.5-flash';
    const prompt = clean.map(m => `${m.role.toUpperCase()}: ${m.content}`).join('\n\n');
    url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(chosen)}:generateContent?key=${encodeURIComponent(key)}`;
    payload = { contents: [{ parts: [{ text: prompt }] }], generationConfig: { temperature: 0.4, maxOutputTokens: 2048 } };
  } else {
    if (provider === 'groq') {
      key = process.env.GROQ_API_KEY;
      url = 'https://api.groq.com/openai/v1/chat/completions';
    } else if (provider === 'openrouter') {
      key = process.env.OPENROUTER_API_KEY;
      url = 'https://openrouter.ai/api/v1/chat/completions';
      headers['HTTP-Referer'] = process.env.APP_BASE_URL || 'https://vercel.app';
      headers['X-Title'] = 'UJANG Command Center';
    } else {
      return send(res, 400, { ok: false, status: 'BLOCKED', reason: 'Unsupported provider. Use gemini, groq, or openrouter.' });
    }
    if (!key) {
      return send(res, 503, {
        ok: false,
        status: 'NEEDS_CONFIGURATION',
        required: [provider === 'groq' ? 'GROQ_API_KEY' : 'OPENROUTER_API_KEY']
      });
    }
    payload = {
      model: model || (provider === 'groq' ? 'llama-3.3-70b-versatile' : 'openai/gpt-4o-mini'),
      messages: clean,
      temperature: 0.4,
      max_tokens: 2048
    };
    headers.Authorization = `Bearer ${key}`;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 30000);
  try {
    const r = await fetch(url, {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
      signal: controller.signal,
      redirect: 'error'
    });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) {
      await audit(c, user.id, 'AI_COMPLETION', provider, 'FAILED', `http=${r.status}`);
      return send(res, 502, { ok: false, status: 'FAILED', reason: 'AI provider returned an error', provider, httpStatus: r.status });
    }
    const text = provider === 'gemini'
      ? (d.candidates?.[0]?.content?.parts || []).map(p => p.text || '').join('\n')
      : d.choices?.[0]?.message?.content || '';
    if (!text) return send(res, 502, { ok: false, status: 'FAILED', reason: 'Provider response contained no text', provider });
    await audit(c, user.id, 'AI_COMPLETION', provider, 'SUCCESS');
    return send(res, 200, {
      ok: true,
      status: 'UNVERIFIED',
      provider,
      model: model || null,
      text,
      usage: d.usageMetadata || d.usage || null,
      note: 'AI output is a proposal, not authorization to execute external actions.'
    });
  } catch (_) {
    return send(res, 502, { ok: false, status: 'FAILED', reason: 'AI provider request failed or timed out' });
  } finally {
    clearTimeout(timer);
  }
}