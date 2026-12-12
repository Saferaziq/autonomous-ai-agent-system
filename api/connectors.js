import crypto from 'node:crypto';
import { applyStrictCors, verifyOwnerSession, checkRuntimeStops } from './_security.js';

function getVaultCipherKey() {
  const raw = String(process.env.UJANG_VAULT_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  if (!raw) return null;
  return crypto.createHash('sha256').update(raw).digest();
}

export function encryptSecret(plainText) {
  const key = getVaultCipherKey();
  if (!key) throw new Error('UJANG_VAULT_KEY atau SUPABASE_SERVICE_ROLE_KEY belum diset di Vercel.');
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

export function decryptSecret(row) {
  const key = getVaultCipherKey();
  if (!key) return '';
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(row.iv_hex, 'hex'));
  decipher.setAuthTag(Buffer.from(row.auth_tag_hex, 'hex'));
  const dec = Buffer.concat([decipher.update(Buffer.from(row.encrypted_value, 'base64')), decipher.final()]);
  return dec.toString('utf8');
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

    if (action === 'social_test') {
      const provider = String(body.provider || '').trim().toUpperCase();
      const supported = new Set(['TELEGRAM', 'FACEBOOK', 'INSTAGRAM', 'WHATSAPP']);
      if (!supported.has(provider)) {
        return res.status(501).json({ ok: false, status: 'NOT_IMPLEMENTED', reason: 'Tes provider ini belum tersedia. Kredensial tersimpan tidak berarti koneksi aktif.' });
      }
      const secret = async (field) => {
        const key = `SOCIAL_${provider}_${field.toUpperCase()}`;
        const r = await fetch(`${sbUrl}/rest/v1/ujang_secrets_vault?select=encrypted_value,iv_hex,auth_tag_hex&owner_id=eq.${encodeURIComponent(user.id)}&secret_key=eq.${encodeURIComponent(key)}&limit=1`, { headers });
        const rows = await r.json().catch(() => []);
        if (!r.ok || !Array.isArray(rows) || rows.length !== 1) throw new Error(`Credential ${field} belum disimpan.`);
        return decryptSecret(rows[0]);
      };
      let externalId = '', accountName = '', endpoint = '';
      try {
        if (provider === 'TELEGRAM') {
          const token = await secret('bot_token');
          const response = await fetch(`https://api.telegram.org/bot${encodeURIComponent(token)}/getMe`);
          const data = await response.json().catch(() => ({}));
          if (!response.ok || data.ok !== true || !data.result?.id) throw new Error(data.description || `Telegram HTTP ${response.status}`);
          externalId = String(data.result.id);
          accountName = data.result.username ? '@' + data.result.username : data.result.first_name || 'Telegram Bot';
        } else {
          const version = String(process.env.META_GRAPH_API_VERSION || 'v21.0').replace(/[^v0-9.]/g, '');
          let accessToken, targetId, fields;
          if (provider === 'FACEBOOK') {
            accessToken = await secret('page_access_token');
            targetId = await secret('page_id');
            fields = 'id,name';
          } else if (provider === 'INSTAGRAM') {
            accessToken = await secret('page_access_token');
            targetId = await secret('business_account_id');
            fields = 'id,username';
          } else {
            accessToken = await secret('access_token');
            targetId = await secret('phone_number_id');
            fields = 'id,display_phone_number,verified_name';
          }
          const url = `https://graph.facebook.com/${version}/${encodeURIComponent(targetId)}?fields=${encodeURIComponent(fields)}`;
          const response = await fetch(url, { headers: { Authorization: `Bearer ${accessToken}` } });
          const data = await response.json().catch(() => ({}));
          if (!response.ok || !data.id) throw new Error(data.error?.message || `Meta Graph HTTP ${response.status}`);
          externalId = String(data.id);
          accountName = String(data.name || data.username || data.verified_name || data.display_phone_number || provider);
          endpoint = url;
        }
        const testedAt = new Date().toISOString();
        const account = await fetch(`${sbUrl}/rest/v1/ujang_social_accounts?on_conflict=owner_id,provider,external_account_id`, {
          method: 'POST',
          headers: { ...headers, Prefer: 'resolution=merge-duplicates,return=representation' },
          body: JSON.stringify({
            owner_id: user.id, provider, external_account_id: externalId, account_name: accountName,
            connection_status: 'CONNECTED', last_tested_at: testedAt, last_success_at: testedAt,
            metadata: endpoint ? { test_endpoint: endpoint } : {},
            updated_at: testedAt
          })
        });
        const rows = await account.json().catch(() => []);
        if (!account.ok) throw new Error(rows.message || 'Provider lulus tes tetapi gagal menyimpan status akun UJANG.');
        return res.status(200).json({ ok: true, status: 'CONNECTED', provider, account: { external_account_id: externalId, account_name: accountName }, tested_at: testedAt });
      } catch (error) {
        await fetch(`${sbUrl}/rest/v1/ujang_social_accounts?owner_id=eq.${encodeURIComponent(user.id)}&provider=eq.${encodeURIComponent(provider)}`, {
          method: 'PATCH',
          headers,
          body: JSON.stringify({ connection_status: 'ERROR', last_tested_at: new Date().toISOString(), updated_at: new Date().toISOString() })
        }).catch(() => {});
        return res.status(200).json({ ok: false, status: 'ERROR', provider, reason: String(error.message || 'Provider test failed').slice(0, 240) });
      }
    }

    if (action === 'social_webhook_setup') {
      const provider = String(body.provider || '').trim().toUpperCase();
      if (provider !== 'TELEGRAM') return res.status(501).json({ ok:false, status:'NOT_IMPLEMENTED', reason:'Setup webhook otomatis saat ini tersedia untuk Telegram.' });
      const readSecret = async (field) => {
        const key = 'SOCIAL_TELEGRAM_' + field.toUpperCase();
        const r = await fetch(`${sbUrl}/rest/v1/ujang_secrets_vault?select=encrypted_value,iv_hex,auth_tag_hex&owner_id=eq.${encodeURIComponent(user.id)}&secret_key=eq.${encodeURIComponent(key)}&limit=1`, { headers });
        const rows = await r.json().catch(() => []);
        if (!r.ok || !Array.isArray(rows) || rows.length !== 1) throw new Error('Credential ' + field + ' belum disimpan.');
        return decryptSecret(rows[0]);
      };
      try {
        const token = await readSecret('BOT_TOKEN');
        const secretToken = await readSecret('WEBHOOK_SECRET');
        if (!/^[A-Za-z0-9_-]{1,256}$/.test(secretToken)) throw new Error('Webhook Secret harus 1–256 karakter: huruf, angka, _ atau -.');
        const meResponse = await fetch(`https://api.telegram.org/bot${encodeURIComponent(token)}/getMe`);
        const me = await meResponse.json().catch(() => ({}));
        if (!meResponse.ok || me.ok !== true || !me.result?.id) throw new Error(me.description || 'Telegram getMe gagal.');
        const webhookUrl = 'https://autonomous-ai-agent-system.vercel.app/api/telegram-webhook';
        const setResponse = await fetch(`https://api.telegram.org/bot${encodeURIComponent(token)}/setWebhook`, {
          method: 'POST', headers: { 'Content-Type':'application/json' },
          body: JSON.stringify({ url:webhookUrl, secret_token:secretToken, allowed_updates:['message','edited_message','channel_post'], drop_pending_updates:false })
        });
        const setResult = await setResponse.json().catch(() => ({}));
        if (!setResponse.ok || setResult.ok !== true || setResult.result !== true) throw new Error(setResult.description || 'Telegram setWebhook gagal.');
        const testedAt = new Date().toISOString();
        const account = await fetch(`${sbUrl}/rest/v1/ujang_social_accounts?on_conflict=owner_id,provider,external_account_id`, {
          method:'POST', headers:{ ...headers, Prefer:'resolution=merge-duplicates,return=representation' },
          body:JSON.stringify({
            owner_id:user.id, provider:'TELEGRAM', external_account_id:String(me.result.id),
            account_name:me.result.username ? '@'+me.result.username : me.result.first_name || 'Telegram Bot',
            connection_status:'CONNECTED', webhook_status:'ACTIVE',
            last_tested_at:testedAt,last_success_at:testedAt,updated_at:testedAt
          })
        });
        const rows = await account.json().catch(() => []);
        if (!account.ok) throw new Error(rows.message || 'Webhook aktif tetapi status akun UJANG gagal disimpan.');
        return res.status(200).json({ ok:true, status:'WEBHOOK_ACTIVE', provider, webhook_url:webhookUrl, account_name:me.result.username ? '@'+me.result.username : me.result.first_name });
      } catch (error) {
        return res.status(200).json({ ok:false, status:'WEBHOOK_ERROR', provider, reason:String(error.message || 'Telegram webhook setup failed').slice(0,240) });
      }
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
