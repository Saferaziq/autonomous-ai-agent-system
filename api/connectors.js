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

const TIKTOK_REDIRECT = 'https://autonomous-ai-agent-system.vercel.app/api/tiktok/callback';
const TIKTOK_CONFIG_KEY = 'NXA_SOCIAL_TIKTOK_OAUTH';
const TIKTOK_TOKEN_KEY = 'NXA_SOCIAL_TIKTOK';
const isTikTokId = v => typeof v === 'string' && /^[1-9][0-9]{0,24}$/.test(v);
const isTikTokSecret = v => typeof v === 'string' && /^[!-~]{8,4096}$/.test(v);
const isTikTokState = v => typeof v === 'string' && /^[a-f0-9]{64}$/.test(v);
const isTikTokCode = v => typeof v === 'string' && /^[A-Za-z0-9_-]{8,512}$/.test(v);
const TIKTOK_ATTEMPT_MS = 10 * 60 * 1000;

// The browser callback is public but inert: it does not exchange codes, read the
// Vault, or authorize anyone. It only resumes the same-tab Owner flow.
function tiktokCallback(res) {
  const nonce = crypto.randomBytes(24).toString('base64');
  res.setHeader('Cache-Control', 'no-store, max-age=0');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Security-Policy', "default-src 'none'; script-src 'nonce-" + nonce + "'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'");
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  return res.status(200).send(`<!doctype html><html lang="id"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="referrer" content="no-referrer"><title>NXA TikTok</title><body><p id="result">Menyelesaikan koneksi TikTok ke NXA…</p><script nonce="${nonce}">
  (()=>{const back='/nxa-autonomous.html#integrations',key='nxa-tiktok-oauth-pending',result='nxa-tiktok-oauth-return';
  try{const q=new URLSearchParams(location.search),state=q.get('state'),code=q.get('auth_code'),alt=q.get('code');
    history.replaceState(null,'',location.pathname);
    const pending=JSON.parse(sessionStorage.getItem(key)||'null');
    if(!pending||pending.state!==state||pending.expires<Date.now()||!(/^[a-f0-9]{64}$/).test(state||'')){
      // Do not replace another valid in-flight authorization on an unsolicited callback.
      document.getElementById('result').textContent='Sesi otorisasi tidak cocok atau kedaluwarsa. Kembali ke NXA dan mulai ulang.';return;
    }
    sessionStorage.removeItem(key);
    const validCode=(/^[A-Za-z0-9_-]{8,512}$/).test(code||'')&&(!alt||alt===code)&&!q.has('error');
    sessionStorage.setItem(result,JSON.stringify(validCode?{state,code,expires:pending.expires}:{failed:true,expires:pending.expires}));
    location.replace(back);
  }catch{document.getElementById('result').textContent='Tidak dapat menyelesaikan sesi. Kembali ke NXA dan mulai ulang.';}
  })();</script><p><a href="/nxa-autonomous.html#integrations">Kembali ke NXA</a></p></body></html>`);
}

function tiktokSessionBinding(bearer) {
  let value = bearer;
  // The bearer has already been authenticated by verifyOwnerSession. Use the
  // verified session identifier to tolerate a normal access-token refresh.
  try {
    const payload = JSON.parse(Buffer.from(bearer.split('.')[1], 'base64url').toString('utf8'));
    if (typeof payload.session_id === 'string' && /^[a-f0-9-]{36}$/i.test(payload.session_id)) value = payload.session_id;
  } catch {}
  return crypto.createHash('sha256').update('nxa-tiktok-session:' + value).digest('hex');
}

function sealTikTokVault(plain, ownerId, secretKey, label) {
  return {
    owner_id: ownerId, secret_key: secretKey, category: 'SOCIAL', label,
    ...encryptSecret(plain), masked_hint:'••••••', updated_at:new Date().toISOString()
  };
}

async function runTikTokOAuth({action, body, auth, headers, res}) {
  const { user, bearer, sbUrl } = auth;
  const table = `${sbUrl}/rest/v1/ujang_secrets_vault`;
  const filter = `owner_id=eq.${encodeURIComponent(user.id)}&secret_key=eq.${TIKTOK_CONFIG_KEY}`;
  const fail = (status, http=400, extra={}) => res.status(http).json({ok:false,status,...extra});
  const req = (url,options={}) => fetch(url,{headers,redirect:'error',signal:AbortSignal.timeout(5000),...options});
  const save = (plain, key, label) => req(`${table}?on_conflict=owner_id,secret_key`,{
    method:'POST',headers:{...headers,Prefer:'resolution=merge-duplicates,return=minimal'},
    body:JSON.stringify(sealTikTokVault(plain,user.id,key,label))
  });
  const load = async () => {
    const r = await req(`${table}?select=encrypted_value,iv_hex,auth_tag_hex,updated_at&${filter}&limit=2`);
    const rows = r.ok ? await r.json().catch(()=>null) : null;
    if (!Array.isArray(rows)||rows.length>1) throw Error('vault');
    if (!rows.length) return null;
    const record = JSON.parse(decryptSecretWithKey(rows[0],getVaultCipherKey()));
    if (!isTikTokId(record.app_id)||!isTikTokSecret(record.secret)) throw Error('vault');
    return { record, at:rows[0].updated_at };
  };
  const session = tiktokSessionBinding(bearer);
  if (action === 'tiktok_oauth_start') {
    const {app_id, app_secret} = body;
    let app;
    if (app_id || app_secret) {
      if (!isTikTokId(app_id)||!isTikTokSecret(app_secret)) return fail('TIKTOK_APP_CONFIG_INVALID');
      app = {app_id,secret:app_secret};
    } else {
      app = (await load())?.record;
      if (!app) return fail('TIKTOK_APP_CONFIG_MISSING');
    }
    const state = crypto.randomBytes(32).toString('hex');
    const expires = Date.now()+TIKTOK_ATTEMPT_MS;
    const result = await save(JSON.stringify({app_id:app.app_id,secret:app.secret,state,expires,session}),TIKTOK_CONFIG_KEY,'TikTok OAuth App');
    if (!result.ok) return fail('TIKTOK_VAULT_WRITE_FAILED',503);
    const url = new URL('https://business-api.tiktok.com/portal/auth');
    url.searchParams.set('app_id',app.app_id);
    url.searchParams.set('state',state);
    url.searchParams.set('redirect_uri',TIKTOK_REDIRECT);
    return res.status(200).json({ok:true,status:'TIKTOK_AUTH_STARTED',url:url.href,state,expires});
  }
  if (action !== 'tiktok_oauth_exchange') return fail('BAD_REQUEST');
  if (!isTikTokState(body.state)||!isTikTokCode(body.code)) return fail('TIKTOK_AUTH_INVALID');
  const saved=await load();
  if (!saved||saved.record.state!==body.state||saved.record.session!==session||
      !Number.isFinite(saved.record.expires)||saved.record.expires<Date.now()) return fail('TIKTOK_AUTH_INVALID');
  const {record,at}=saved;
  if (typeof at!=='string'||!Number.isFinite(Date.parse(at))) return fail('TIKTOK_VAULT_UNAVAILABLE',503);
  // Consume the state atomically before contacting TikTok; the state cannot be
  // replayed even if the exchange fails. Retain only the encrypted app config.
  const config=sealTikTokVault(JSON.stringify({app_id:record.app_id,secret:record.secret}),user.id,TIKTOK_CONFIG_KEY,'TikTok OAuth App');
  config.updated_at=new Date(Math.max(Date.now(),Date.parse(at)+1)).toISOString();
  const claimed=await req(`${table}?${filter}&updated_at=eq.${encodeURIComponent(at)}&select=id`,{
    method:'PATCH',headers:{...headers,Prefer:'return=representation'},body:JSON.stringify(config)
  });
  const changed=claimed.ok?await claimed.json().catch(()=>null):null;
  if (!Array.isArray(changed)) return fail('TIKTOK_VAULT_UNAVAILABLE',503);
  if (changed.length!==1) return fail('TIKTOK_AUTH_INVALID');
  const response=await fetch('https://business-api.tiktok.com/open_api/v2.0/oauth2/access_token/',{
    method:'POST',redirect:'error',signal:AbortSignal.timeout(10000),
    headers:{'Content-Type':'application/json',Accept:'application/json'},
    body:JSON.stringify({app_id:record.app_id,secret:record.secret,auth_code:body.code,is_long_term:true,return_advertiser_ids:true})
  }).catch(()=>null);
  if (!response) return fail('TIKTOK_UNREACHABLE',502);
  const payload=await response.json().catch(()=>null);
  if (!response.ok||payload?.code!==0||!isTikTokSecret(payload?.data?.access_token)||
      !Array.isArray(payload?.data?.advertiser_ids)||
      !payload.data.advertiser_ids.every(isTikTokId)) {
    return fail('TIKTOK_AUTH_EXCHANGE_FAILED',400,Number.isSafeInteger(payload?.code)?{tiktok_code:payload.code}:{});
  }
  const ids=[...new Set(payload.data.advertiser_ids)];
  // No existing token is overwritten on a denied/malformed exchange or no ad accounts.
  if (!ids.length) return fail('TIKTOK_NO_AD_ACCOUNTS',400);
  // Recheck STOP after the network call, before producing an account change.
  const stop=await checkRuntimeStops({sbUrl,sbAnon:auth.sbAnon,bearer,ownerId:user.id});
  if(!stop.ok) return fail(stop.code,stop.status);
  const stored=await save(payload.data.access_token,TIKTOK_TOKEN_KEY,'TikTok');
  if (!stored.ok) return fail('TIKTOK_VAULT_WRITE_FAILED',503);
  return res.status(200).json({ok:true,status:'TIKTOK_OAUTH_TOKEN_SAVED',advertiser_ids:ids});
}

export default async function handler(req, res) {
  if (req.method === 'GET' && req.query?.tiktok_oauth_callback === '1') return tiktokCallback(res);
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


    if (action === 'tiktok_oauth_start' || action === 'tiktok_oauth_exchange') {
      res.setHeader('Cache-Control', 'no-store');
      if (req.method !== 'POST') return res.status(405).json({ok:false,status:'METHOD_NOT_ALLOWED'});
      return await runTikTokOAuth({action,body,auth,headers,res});
    }

    // Verify the saved TikTok Marketing API token with a real, read-only Consolidated Report.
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
        let status = 'TIKTOK_NOT_VERIFIED';
        if (report?.code === 40001) {
          // A report denial can come from the account grant or the reporting permission.
          const accountQuery = new URLSearchParams({
            advertiser_ids: JSON.stringify([advertiserId]),
            fields: JSON.stringify(['advertiser_id'])
          });
          const accountResponse = await fetch('https://business-api.tiktok.com/open_api/v1.3/advertiser/info/?' + accountQuery, {
            method: 'GET', headers: { 'Access-Token': token, Accept: 'application/json' },
            redirect: 'error', signal: AbortSignal.timeout(3500)
          }).catch(() => null);
          const account = await accountResponse?.json().catch(() => null);
          const accounts = account?.data?.list;
          if (accountResponse?.ok && account?.code === 0 && Array.isArray(accounts)) {
            status = accounts.some(item => item?.advertiser_id === advertiserId)
              ? 'TIKTOK_REPORT_PERMISSION_DENIED' : 'TIKTOK_ADVERTISER_ACCESS_UNCONFIRMED';
          } else if (account?.code === 40001) {
            status = 'TIKTOK_ADVERTISER_ACCESS_UNCONFIRMED';
          } else if (account?.code === 40105) {
            status = 'TIKTOK_TOKEN_INVALID';
          }
        }
        return res.status(200).json({
          ok: false, status, http_status: response.status,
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
      return res.status(200).json({ok:true,status:'VERIFIED',secrets:rows.filter(row=>!['TELEGRAM_USER_ACCOUNT',UJANG_GATEWAY_SECRET,TIKTOK_CONFIG_KEY].includes(row.secret_key))});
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
    if (action.startsWith('tiktok_oauth_'))
      return res.status(503).json({ok:false,status:'TIKTOK_VAULT_UNAVAILABLE'});
    if (action === 'tiktok_connection_test')
      return res.status(503).json({ ok: false, status: 'TIKTOK_TEST_UNAVAILABLE' });
    if (action === 'gateway_key_status' || action === 'gateway_key_save')
      return res.status(503).json({ok:false,status:'GATEWAY_VAULT_UNAVAILABLE'});
    return res.status(500).json({ ok: false, status: 'FAILED', reason: e.message || 'Connector error' });
  }
}
