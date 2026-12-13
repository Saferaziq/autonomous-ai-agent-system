import crypto from 'node:crypto';
import { TELEGRAM_SEND_ACTION, telegramReplyArgs, telegramReplyHash } from '../lib/ujang/telegram-reply.js';
import { registerTelegram } from '../lib/ujang/telegram-registration.js';
import { applyStrictCors, verifyOwnerSession, checkRuntimeStops } from '../lib/ujang/security.js';

function getVaultCipherKey() {
  const raw = String(process.env.UJANG_VAULT_KEY || '').trim();
  if (!raw) return null;
  if (Buffer.byteLength(raw, 'utf8') < 32) throw new Error('UJANG_VAULT_KEY harus memiliki minimal 32 byte entropy material.');
  return crypto.createHash('sha256').update(raw, 'utf8').digest();
}

function getLegacyVaultCipherKey() {
  // Backward-compatible decryption only for records encrypted before the dedicated
  // vault key was introduced. Never use the service-role credential for new writes.
  const raw = String(process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  return raw ? crypto.createHash('sha256').update(raw, 'utf8').digest() : null;
}

export function encryptSecret(plainText) {
  const key = getVaultCipherKey();
  if (!key) throw new Error('UJANG_VAULT_KEY khusus belum diset di Vercel. Service-role key tidak boleh dipakai sebagai kunci vault.');
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const enc = Buffer.concat([cipher.update(String(plainText), 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  const s = String(plainText);
  const masked = s.length > 6 ? `${s.slice(0, 3)}••••${s.slice(-4)}` : '••••••';
  return {
    encrypted_value: enc.toString('base64'),
    iv_hex: iv.toString('hex'),
    auth_tag_hex: tag.toString('hex'),
    masked_hint: masked
  };
}

function decryptSecretWithKey(row, key) {
  if (!key) return '';
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(row.iv_hex, 'hex'));
  decipher.setAuthTag(Buffer.from(row.auth_tag_hex, 'hex'));
  const dec = Buffer.concat([decipher.update(Buffer.from(row.encrypted_value, 'base64')), decipher.final()]);
  return dec.toString('utf8');
}

export function decryptSecret(row) {
  const dedicated = getVaultCipherKey();
  try {
    if (dedicated) return decryptSecretWithKey(row, dedicated);
  } catch {
    // Fall through only to legacy ciphertext compatibility.
  }
  const legacy = getLegacyVaultCipherKey();
  try {
    if (legacy) return decryptSecretWithKey(row, legacy);
  } catch {
    // Never return ciphertext or raw crypto diagnostics to the caller.
  }
  return '';
}

function isSafeExternalUrl(urlStr) {
  try {
    const u = new URL(urlStr);
    if (u.protocol !== 'https:') return false;
    const h = u.hostname.toLowerCase();
    if (h === 'localhost' || h === '127.0.0.1' || h.startsWith('10.') || h.startsWith('192.168.') || h.startsWith('169.254.')) return false;
    return true;
  } catch {
    return false;
  }
}

export default async function handler(req, res) {
  const cors = applyStrictCors(req, res, 'GET, POST, OPTIONS');
  if (!cors.ok) return res.status(403).json({ ok: false, status: 'CORS_FORBIDDEN' });
  if (req.method === 'OPTIONS') return res.status(200).end();

  const auth = await verifyOwnerSession(req);
  if (!auth.ok) return res.status(auth.status).json({ ok: false, status: auth.code, reason: auth.reason });
  const { user, bearer, sbUrl, sbAnon } = auth;

  const stop = await checkRuntimeStops({ sbUrl, sbAnon, bearer, ownerId: user.id });
  if (!stop.ok) return res.status(stop.status).json({ ok: false, status: stop.code, reason: stop.reason });

  let body = {};
  try {
    body = req.method === 'POST' ? (typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {})) : (req.query || {});
  } catch {
    return res.status(400).json({ ok: false, status: 'BAD_REQUEST' });
  }

  const action = String(body.action || 'list').trim();
  const headers = { apikey: sbAnon, Authorization: `Bearer ${bearer}`, 'Content-Type': 'application/json' };

  try {
    if (action === 'telegram_prepare_reply') {
      if (req.method !== 'POST') return res.status(405).json({ok:false,status:'POST_REQUIRED'});
      const args = telegramReplyArgs(body);
      if (!args) return res.status(400).json({ok:false,status:'INVALID_REPLY'});
      const params = new URLSearchParams({select:'private_chat_id',owner_id:'eq.'+user.id,
        bot_id:'eq.'+args.bot_id,update_id:'eq.'+args.update_id,limit:'1'});
      const target = await fetch(`${sbUrl}/rest/v1/ujang_telegram_events?${params}`, {headers,redirect:'error'});
      if (!target.ok) return res.status(503).json({ok:false,status:'REPLY_TARGET_READ_FAILED'});
      const [incoming] = await target.json();
      if (!incoming?.private_chat_id) return res.status(404).json({ok:false,status:'REPLY_TARGET_UNAVAILABLE'});
      const saved = await fetch(`${sbUrl}/rest/v1/ujang_approvals?select=id`, {
        method:'POST', headers:{...headers,Prefer:'return=representation'}, redirect:'error',
        body:JSON.stringify({owner_id:user.id,requester:'UJANG TELEGRAM',action_summary:JSON.stringify(args),
          action_type:TELEGRAM_SEND_ACTION,payload_hash:telegramReplyHash(args),risk_level:'HIGH',
          status:'WAITING APPROVAL',expires_at:new Date(Date.now()+15*60*1000).toISOString()})
      });
      const rows = await saved.json().catch(()=>[]);
      if (!saved.ok || !Array.isArray(rows) || !rows[0]?.id)
        return res.status(503).json({ok:false,status:'APPROVAL_SAVE_FAILED'});
      return res.status(200).json({ok:true,status:'WAITING_APPROVAL',approval_id:rows[0].id});
    }

    if (action === 'telegram_pair_vps') {
      if (req.method !== 'POST') return res.status(405).json({ok:false, status:'POST_REQUIRED'});
      const pair = /^(\d{5,16})\.([a-f0-9]{64})$/.exec(String(body.pairing_code || '').trim());
      if (!pair) return res.status(400).json({ok:false, status:'INVALID_PAIRING_CODE'});
      const response = await fetch(`${sbUrl}/rest/v1/ujang_telegram_webhook_config?on_conflict=owner_id`, {
        method:'POST',
        headers:{...headers, Prefer:'resolution=merge-duplicates,return=minimal'},
        redirect:'error',
        body:JSON.stringify({owner_id:user.id, bot_id:pair[1],
          secret_sha256:crypto.createHash('sha256').update(pair[2]).digest('hex')})
      });
      if (!response.ok) return res.status(502).json({ok:false, status:'PAIRING_WRITE_FAILED'});
      return res.status(200).json({ok:true, status:'VPS_PAIRED'});
    }

    if (action === 'telegram_register') {
      if (req.method !== 'POST') return res.status(405).json({ok:false, status:'POST_REQUIRED'});
      const result = await registerTelegram({
        sbUrl, ownerId:user.id, ownerHeaders:headers,
        vaultKey:getVaultCipherKey(), decrypt:row => decryptSecretWithKey(row, getVaultCipherKey())
      });
      return res.status(result.http).json(result.body);
    }

    if (action === 'vault_list') {
      const r = await fetch(
        `${sbUrl}/rest/v1/ujang_secrets_vault?select=id,secret_key,category,label,masked_hint,updated_at&owner_id=eq.${encodeURIComponent(user.id)}&order=updated_at.desc`,
        { headers }
      );
      const rows = await r.json().catch(() => []);
      if (!r.ok) return res.status(503).json({ ok: false, status: 'FAILED', reason: rows.message || 'Tabel ujang_secrets_vault belum siap.' });
      return res.status(200).json({ ok: true, status: 'VERIFIED', secrets: rows });
    }

    if (action === 'vault_save') {
      const secretKey = String(body.secret_key || '').trim().toUpperCase().replace(/[^A-Z0-9_]/g, '_');
      const plain = String(body.value || '').trim();
      if (!secretKey || !plain) return res.status(400).json({ ok: false, status: 'FAILED', reason: 'secret_key dan value wajib diisi.' });
      const enc = encryptSecret(plain);
      const r = await fetch(`${sbUrl}/rest/v1/ujang_secrets_vault?on_conflict=owner_id,secret_key`, {
        method: 'POST',
        headers: { ...headers, Prefer: 'resolution=merge-duplicates,return=representation' },
        body: JSON.stringify({
          owner_id: user.id,
          secret_key: secretKey,
          category: String(body.category || 'AI_PROVIDER'),
          label: String(body.label || secretKey),
          ...enc,
          updated_at: new Date().toISOString()
        })
      });
      const d = await r.json().catch(() => []);
      if (!r.ok) return res.status(503).json({ ok: false, status: 'FAILED', reason: d.message || 'Gagal menyimpan secret terenkripsi.' });
      return res.status(200).json({ ok: true, status: 'VERIFIED', secret_key: secretKey, masked_hint: enc.masked_hint });
    }

    // Aligned with live ujang_connectors: id, owner_id, slug, name, description, base_url, auth_type, status, rate_limit_per_minute
    if (action === 'list') {
      const r = await fetch(
        `${sbUrl}/rest/v1/ujang_connectors?select=id,slug,name,description,base_url,auth_type,status,rate_limit_per_minute,updated_at&owner_id=eq.${encodeURIComponent(user.id)}&order=created_at.asc`,
        { headers }
      );
      const rows = await r.json().catch(() => []);
      if (!r.ok) return res.status(503).json({ ok: false, status: 'FAILED', reason: rows.message || 'Gagal membaca ujang_connectors' });
      return res.status(200).json({ ok: true, status: 'VERIFIED', connectors: rows });
    }

    if (action === 'register_custom') {
      const name = String(body.name || '').trim();
      const slug = String(body.slug || body.connector_code || name).toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-|-$/g, '');
      const baseUrl = String(body.base_url || body.endpoint_url || '').trim();
      const authType = ['NONE', 'API_KEY', 'BEARER', 'BASIC', 'OAUTH2'].includes(String(body.auth_type || 'API_KEY').toUpperCase())
        ? String(body.auth_type || 'API_KEY').toUpperCase()
        : 'API_KEY';
      if (!name || !slug || !baseUrl) return res.status(400).json({ ok: false, status: 'FAILED', reason: 'name, slug, dan base_url wajib diisi.' });
      if (!isSafeExternalUrl(baseUrl)) return res.status(400).json({ ok: false, status: 'FAILED', reason: 'base_url wajib HTTPS publik (anti-SSRF).' });
      const r = await fetch(`${sbUrl}/rest/v1/ujang_connectors`, {
        method: 'POST',
        headers: { ...headers, Prefer: 'return=representation' },
        body: JSON.stringify({
          owner_id: user.id,
          slug,
          name,
          description: String(body.description || body.permission_scope || ''),
          base_url: baseUrl,
          auth_type: authType,
          status: 'DRAFT',
          updated_at: new Date().toISOString()
        })
      });
      const d = await r.json().catch(() => []);
      if (!r.ok) return res.status(503).json({ ok: false, status: 'FAILED', reason: d.message || 'Gagal mendaftarkan konektor.' });
      return res.status(200).json({ ok: true, status: 'VERIFIED', connector: Array.isArray(d) ? d[0] : d });
    }

    if (action === 'test_connection') {
      const connectorId = String(body.connector_id || '').trim();
      const slug = String(body.slug || body.connector_code || '').trim().toLowerCase();
      const baseUrl = String(body.base_url || body.endpoint_url || '').trim();
      let ok = false;
      let msg = 'Endpoint/kredensial belum terkonfigurasi';
      if (slug === 'github') {
        const ghTok = String(process.env.GITHUB_TOKEN || '').trim();
        if (ghTok) {
          const gr = await fetch('https://api.github.com/user', { headers: { Authorization: `Bearer ${ghTok}`, 'User-Agent': 'Ujang/6.4' } });
          ok = gr.ok;
          msg = gr.ok ? 'GitHub API 200 OK' : `HTTP ${gr.status}`;
        }
      } else if (baseUrl && isSafeExternalUrl(baseUrl)) {
        const cr = await fetch(baseUrl, { method: 'HEAD' }).catch(() => null);
        ok = Boolean(cr && cr.status < 500);
        msg = cr ? `HTTP ${cr.status}` : 'Unreachable';
      }
      if (connectorId) {
        await fetch(`${sbUrl}/rest/v1/ujang_connectors?id=eq.${encodeURIComponent(connectorId)}&owner_id=eq.${encodeURIComponent(user.id)}`, {
          method: 'PATCH',
          headers,
          body: JSON.stringify({ status: ok ? 'ACTIVE' : 'ERROR', updated_at: new Date().toISOString() })
        }).catch(() => {});
        await fetch(`${sbUrl}/rest/v1/ujang_connector_tests`, {
          method: 'POST',
          headers,
          body: JSON.stringify({
            connector_id: connectorId,
            owner_id: user.id,
            test_type: 'HEALTH_PING',
            status: ok ? 'PASSED' : 'FAILED',
            sanitized_result: { message: msg }
          })
        }).catch(() => {});
      }
      return res.status(200).json({ ok, status: ok ? 'ACTIVE' : 'ERROR', message: msg });
    }

    return res.status(400).json({ ok: false, status: 'FAILED', reason: 'Action tidak dikenal: ' + action });
  } catch (e) {
    return res.status(500).json({ ok: false, status: 'FAILED', reason: e.message || 'Connector error' });
  }
}
