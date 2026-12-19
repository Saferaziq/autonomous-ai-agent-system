import crypto from 'node:crypto';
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

export const UJANG_GATEWAY_SECRET = 'AI_GATEWAY_API_KEY';

export function decryptGatewaySecret(row) {
  // This new key has no legacy rows; never fall back to a service-role key.
  try { return decryptSecretWithKey(row, getVaultCipherKey()); }
  catch { return ''; }
}

function validGatewayKey(s) {
  // Opaque credential, never validate by exposing it or by assuming a vendor prefix.
  return typeof s === 'string' && /^[!-~]{12,512}$/.test(s);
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
    if (action === 'gateway_key_status' || action === 'gateway_key_save') {
      res.setHeader('Cache-Control', 'no-store');
      if (req.method !== 'POST') return res.status(405).json({ok:false,status:'METHOD_NOT_ALLOWED'});
      const table = `${sbUrl}/rest/v1/ujang_secrets_vault`;
      const filter = `owner_id=eq.${encodeURIComponent(user.id)}&secret_key=eq.${UJANG_GATEWAY_SECRET}`;
      if (action === 'gateway_key_status') {
        const r = await fetch(`${table}?select=id&${filter}&limit=1`, {headers});
        const rows = await r.json().catch(() => null);
        if (!r.ok || !Array.isArray(rows)) return res.status(503).json({ok:false,status:'GATEWAY_VAULT_UNAVAILABLE'});
        return res.status(200).json({ok:true,status:'GATEWAY_KEY_STATUS',configured:rows.length === 1});
      }
      // The credential identifier and scope are chosen by the server, not by the request.
      const key = typeof body.value === 'string' ? body.value.trim() : '';
      if (!validGatewayKey(key)) return res.status(400).json({ok:false,status:'GATEWAY_KEY_INVALID'});
      let sealed;
      try { sealed = encryptSecret(key); }
      catch { return res.status(503).json({ok:false,status:'GATEWAY_VAULT_NOT_CONFIGURED'}); }
      const r = await fetch(`${table}?on_conflict=owner_id,secret_key`, {
        method:'POST', headers:{...headers, Prefer:'resolution=merge-duplicates,return=minimal'},
        body:JSON.stringify({
          owner_id:user.id, secret_key:UJANG_GATEWAY_SECRET, category:'AI_PROVIDER',
          label:'DeepSeek via Vercel AI Gateway', ...sealed, masked_hint:'••••••',
          updated_at:new Date().toISOString()
        })
      });
      if (!r.ok) return res.status(503).json({ok:false,status:'GATEWAY_VAULT_WRITE_FAILED'});
      return res.status(200).json({ok:true,status:'GATEWAY_KEY_SAVED'});
    }


    // Verify the saved TikTok Marketing API token with a real, read-only Ad Insight report.
    // No campaign writes, OAuth app secrets, or organic messaging permissions are involved.
    if (action === 'tiktok_connection_test') {
      res.setHeader('Cache-Control', 'no-store');
      if (req.method !== 'POST') return res.status(405).json({ ok: false, status: 'METHOD_NOT_ALLOWED' });
      const advertiserId = body.advertiser_id;
      if (typeof advertiserId !== 'string' || !/^[1-9][0-9]{0,24}$/.test(advertiserId)) {
        return res.status(400).json({ ok: false, status: 'TIKTOK_ADVERTISER_ID_INVALID' });
      }
      const vault = await fetch(
        `${sbUrl}/rest/v1/ujang_secrets_vault?select=encrypted_value,iv_hex,auth_tag_hex&owner_id=eq.${encodeURIComponent(user.id)}&secret_key=eq.NXA_SOCIAL_TIKTOK&limit=2`,
        { headers, redirect: 'error', signal: AbortSignal.timeout(5000) }
      ).catch(() => null);
      const rows = vault?.ok ? await vault.json().catch(() => null) : null;
      if (!Array.isArray(rows) || rows.length > 1) return res.status(503).json({ ok: false, status: 'TIKTOK_VAULT_UNAVAILABLE' });
      if (!rows.length) return res.status(200).json({ ok: false, status: 'TIKTOK_TOKEN_MISSING' });
      let token;
      try { token = decryptSecretWithKey(rows[0], getVaultCipherKey()); }
      catch { return res.status(503).json({ ok: false, status: 'TIKTOK_VAULT_UNAVAILABLE' }); }
      if (typeof token !== 'string' || !/^[!-~]{8,4096}$/.test(token)) {
        return res.status(200).json({ ok: false, status: 'TIKTOK_TOKEN_INVALID' });
      }

      const date = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
      const query = new URLSearchParams({
        advertiser_id: advertiserId, service_type: 'AUCTION', report_type: 'BASIC',
        data_level: 'AUCTION_AD', dimensions: JSON.stringify(['ad_id_v2']),
        metrics: JSON.stringify(['spend']), start_date: date, end_date: date,
        page: '1', page_size: '10'
      });
      const response = await fetch('https://business-api.tiktok.com/open_api/v1.3/report/integrated/get/?' + query, {
        method: 'GET', headers: { 'Access-Token': token, Accept: 'application/json' },
        redirect: 'error', signal: AbortSignal.timeout(8000)
      }).catch(() => null);
      if (!response) return res.status(200).json({ ok: false, status: 'TIKTOK_UNREACHABLE' });
      const report = await response.json().catch(() => null);
      if (!response.ok || report?.code !== 0 || !Array.isArray(report?.data?.list)) {
        return res.status(200).json({
          ok: false, status: 'TIKTOK_NOT_VERIFIED', http_status: response.status,
          ...(Number.isSafeInteger(report?.code) ? { tiktok_code: report.code } : {})
        });
      }
      // An empty list means the account-level reporting request succeeded with no rows.
      // Never send report data, the token, or upstream error messages to the browser.
      return res.status(200).json({
        ok: true, status: 'VERIFIED', scope: 'TIKTOK_AD_INSIGHT_REPORT_ONLY',
        advertiser_id: advertiserId, checked_at: new Date().toISOString()
      });
    }

    if (action === 'social_credentials_save') {
      res.setHeader('Cache-Control', 'no-store');
      if (req.method !== 'POST') return res.status(405).json({ ok: false, status: 'METHOD_NOT_ALLOWED' });

      const platforms = {
        telegram: 'Telegram',
        instagram: 'Instagram',
        facebook: 'Facebook',
        linkedin: 'LinkedIn',
        tiktok: 'TikTok',
        whatsapp_business: 'WhatsApp Business',
        discord: 'Discord',
        google_business_profile: 'Google Business Profile'
      };
      const { platform, credentials } = body;
      if (typeof platform !== 'string' || !Object.hasOwn(platforms, platform)) {
        return res.status(400).json({ ok: false, status: 'SOCIAL_PLATFORM_INVALID' });
      }

      let value;
      if (platform === 'telegram') {
        const { api_id, api_hash } = credentials || {};
        if (typeof api_id !== 'string' || !/^[1-9][0-9]{0,9}$/.test(api_id) || Number(api_id) > 2147483647 ||
            typeof api_hash !== 'string' || !/^[a-f0-9]{32}$/i.test(api_hash)) {
          return res.status(400).json({ ok: false, status: 'SOCIAL_CREDENTIALS_INVALID' });
        }
        value = JSON.stringify({ api_id: Number(api_id), api_hash });
      } else {
        const token = credentials?.token;
        if (typeof token !== 'string' || !/^[!-~]{8,4096}$/.test(token)) {
          return res.status(400).json({ ok: false, status: 'SOCIAL_CREDENTIALS_INVALID' });
        }
        value = token;
      }

      let sealed;
      try { sealed = encryptSecret(value); }
      catch { return res.status(503).json({ ok: false, status: 'SOCIAL_VAULT_NOT_CONFIGURED' }); }
      const saved = await fetch(`${sbUrl}/rest/v1/ujang_secrets_vault?on_conflict=owner_id,secret_key`, {
        method: 'POST',
        headers: { ...headers, Prefer: 'resolution=merge-duplicates,return=minimal' },
        body: JSON.stringify({
          owner_id: user.id,
          secret_key: 'NXA_SOCIAL_' + platform.toUpperCase(),
          category: 'SOCIAL',
          label: platforms[platform],
          ...sealed,
          masked_hint: '••••••',
          updated_at: new Date().toISOString()
        })
      });
      if (!saved.ok) return res.status(503).json({ ok: false, status: 'SOCIAL_VAULT_WRITE_FAILED' });
      return res.status(200).json({ ok: true, status: 'SOCIAL_CREDENTIALS_SAVED' });
    }

    if (action === 'vault_list') {
      const r = await fetch(
        `${sbUrl}/rest/v1/ujang_secrets_vault?select=id,secret_key,category,label,masked_hint,updated_at&owner_id=eq.${encodeURIComponent(user.id)}&order=updated_at.desc`,
        { headers }
      );
      const rows = await r.json().catch(() => []);
      if (!r.ok || !Array.isArray(rows)) return res.status(503).json({ok:false,status:'FAILED',reason:'Vault tidak dapat dibaca.'});
      return res.status(200).json({ok:true,status:'VERIFIED',secrets:rows.filter(row=>!['TELEGRAM_USER_ACCOUNT',UJANG_GATEWAY_SECRET].includes(row.secret_key))});
    }

    if (action === 'vault_save') {
      const secretKey = String(body.secret_key || '').trim().toUpperCase().replace(/[^A-Z0-9_]/g, '_');
      const plain = String(body.value || '').trim();
      if (secretKey.startsWith('NXA_SOCIAL_')) return res.status(403).json({ ok: false, status: 'USE_SOCIAL_CREDENTIALS_PANEL' });
      if (secretKey === UJANG_GATEWAY_SECRET) return res.status(403).json({ok:false,status:'USE_GATEWAY_KEY_PANEL'});
      if (['TELEGRAM_USER_ACCOUNT','TELEGRAM_BOT_TOKEN','TELEGRAM_CHANNEL_ID','TELEGRAM_WEBHOOK_SECRET'].includes(secretKey))
        return res.status(403).json({ok:false,status:'USE_TELEGRAM_ACCOUNT_PANEL'});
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
      const slug = String(body.slug || body.connector_code || '').trim().toLowerCase();
      // A registered URL is configuration, not proof of account authorization.
      // Do not probe arbitrary targets or mark a record active from a generic ping.
      if (slug !== 'github') {
        return res.status(200).json({ok:false,status:'NOT_VERIFIED',message:'Belum ada uji akun resmi untuk konektor ini. Gunakan panel provider yang sesuai.'});
      }
      const credential=String(process.env.GITHUB_TOKEN || '').trim();
      if(!credential)return res.status(200).json({ok:false,status:'NEEDS_CONFIG',message:'GitHub belum dikonfigurasi.'});
      const response=await fetch('https://api.github.com/user',{
        headers:{Authorization:'Bearer '+credential,'User-Agent':'Ujang-Connector'},
        redirect:'error',signal:AbortSignal.timeout(10000)
      }).catch(()=>null);
      const account=response?.ok?await response.json().catch(()=>null):null;
      if(!account||typeof account.login!=='string'||!account.login.trim()){
        return res.status(200).json({ok:false,status:'NOT_VERIFIED',http_status:response?.status??null,message:'Akun GitHub belum terverifikasi.'});
      }
      return res.status(200).json({ok:true,status:'VERIFIED',http_status:response.status,scope:'GITHUB_ACCOUNT_ONLY',message:'Akun GitHub terverifikasi.'});
    }

    return res.status(400).json({ ok: false, status: 'FAILED', reason: 'Action tidak dikenal: ' + action });
  } catch (e) {
    if (action === 'tiktok_connection_test')
      return res.status(503).json({ ok: false, status: 'TIKTOK_TEST_UNAVAILABLE' });
    if (action === 'gateway_key_status' || action === 'gateway_key_save')
      return res.status(503).json({ok:false,status:'GATEWAY_VAULT_UNAVAILABLE'});
    return res.status(500).json({ ok: false, status: 'FAILED', reason: e.message || 'Connector error' });
  }
}
