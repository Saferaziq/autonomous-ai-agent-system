import { createHmac, timingSafeEqual } from 'node:crypto';

const owner = 'fa2c2a90-46b7-4633-bd89-6571aa6f9e37';
const database = 'https://lhqinxxgwsrduzdcxpox.supabase.co';
const webhook = 'https://autonomous-ai-agent-system.dinamis-id-shop.workers.dev/api/telegram-webhook';

export async function telegram(request, env, fetcher = fetch) {
  const allowedOrigin = 'https://autonomous-ai-agent-system.vercel.app';
  const cors = request.headers.get('Origin') === allowedOrigin
    ? {'Access-Control-Allow-Origin':allowedOrigin, Vary:'Origin'} : {};
  if(request.method === 'OPTIONS' && cors['Access-Control-Allow-Origin'])
    return new Response(null,{status:204,headers:{...cors,'Access-Control-Allow-Methods':'POST','Access-Control-Allow-Headers':'Authorization'}});
  const json = (status, code) => Response.json({ok: status < 300, status: code}, {status,headers:cors});
  if (request.method !== 'POST') return json(405, 'POST_REQUIRED');
  const key = env.SUPABASE_SERVICE_ROLE_KEY;
  const cipherKey = env.UJANG_VAULT_KEY?.trim();
  if (!key || !cipherKey || Buffer.byteLength(cipherKey) < 32 ||
      env.SUPABASE_URL?.replace(/\/$/, '') !== database || env.UJANG_OWNER_USER_ID !== owner)
    return json(503, 'TELEGRAM_CONFIG_REQUIRED');

  let phase = 'DATABASE_CHECK';
  const upstream = (url, init = {}) => {
    const {redirect = 'error', signal = AbortSignal.timeout(10000), ...options} = init;
    return fetcher(url, {...options, redirect, signal});
  };
  // Supabase sb_secret_ API keys are not JWTs: send them only as apikey. Owner RLS checks use the Owner JWT separately.
  const restUrl = path => database + '/rest/v1/' + path;
  const readTable = async (path, headers) => {
    const original = new URL(restUrl(path));
    const initial = await upstream(original.href, {headers, redirect:'manual'});
    if (initial.status !== 307 && initial.status !== 308) return initial;

    const location = initial.headers.get('Location');
    const target = location ? new URL(location, original) : null;
    if (!target || target.origin !== original.origin ||
        target.pathname !== original.pathname + '/' ||
        target.search !== original.search || target.hash ||
        target.username || target.password) return initial;

    return upstream(target.href, {headers, redirect:'error'});
  };
  const headers = {apikey:key, 'Content-Type':'application/json'};
  let ownerAuthorization;
  const read = async path => {
    const readHeaders = ownerAuthorization ? {...headers, Authorization:ownerAuthorization} : headers;
    const response = await readTable(path, readHeaders);
    if (!response.ok) {
      const error = Error('DATABASE_UNAVAILABLE');
      error.providerStatus = response.status;
      throw error;
    }
    return response.json();
  };
  const register = new URL(request.url).pathname === '/api/telegram-register';
  try {
    if (register) {
      phase = 'OWNER_AUTH';
      const authorization = request.headers.get('Authorization');
      if (!authorization?.startsWith('Bearer ')) return json(401, 'OWNER_REQUIRED');
      phase = 'OWNER_AUTH_RLS_QUERY';
      const identityUrl = database+'/rest/v1/ujang_settings?select=owner_id&owner_id=eq.'+owner;
      const identityHeaders = {apikey:key, Authorization:authorization};
      let identity = await upstream(identityUrl, {headers:identityHeaders, redirect:'manual'});
      if (identity.status >= 300 && identity.status < 400) {
        const location = identity.headers.get('Location');
        const target = location ? new URL(location, database) : null;
        const expectedSearch = new URL(identityUrl).search;
        if (!target || target.origin !== new URL(database).origin ||
            !['/rest/v1/ujang_settings','/rest/v1/ujang_settings/'].includes(target.pathname) ||
            target.search !== expectedSearch || target.hash) {
          phase = 'OWNER_AUTH_REDIRECT_BLOCKED';
          throw Error('OWNER_AUTH_REDIRECT_BLOCKED');
        }
        identity = await upstream(target.href, {headers:identityHeaders, redirect:'manual'});
        if (identity.status >= 300 && identity.status < 400) {
          phase = 'OWNER_AUTH_REDIRECT_BLOCKED';
          throw Error('OWNER_AUTH_REDIRECT_BLOCKED');
        }
      }
      if (!identity.ok) {
        if (identity.status >= 500) {
          phase = 'OWNER_AUTH_RLS_UNAVAILABLE';
          throw Error('OWNER_AUTH_RLS_UNAVAILABLE');
        }
        return json(403, 'OWNER_REQUIRED');
      }
      phase = 'OWNER_AUTH_RLS_RESPONSE';
      let owners;
      try { owners = await identity.json(); }
      catch { phase = 'OWNER_AUTH_RLS_INVALID_RESPONSE'; throw Error('OWNER_AUTH_RLS_INVALID_RESPONSE'); }
      if (!Array.isArray(owners) || !owners.some(row => row?.owner_id === owner))
        return json(403, 'OWNER_REQUIRED');
      ownerAuthorization = authorization;
    }
    phase = 'STOP_CHECK';
    const [settings, controls] = await Promise.all([
      read('ujang_settings?select=emergency_stopped&owner_id=eq.'+owner),
      read('ujang_connector_runtime_controls?select=master_stop&owner_id=eq.'+owner)
    ]);
    if (settings[0]?.emergency_stopped !== false || controls[0]?.master_stop !== false)
      return json(503, 'STOP_OR_UNKNOWN');
    phase = 'VAULT_READ';
    const [row] = await read('ujang_secrets_vault?select=encrypted_value,iv_hex,auth_tag_hex&owner_id=eq.'+owner+'&secret_key=eq.TELEGRAM_BOT_TOKEN');
    if (!row) return json(503, 'TELEGRAM_TOKEN_REQUIRED');
    phase = 'VAULT_DECRYPT';
    const keyBytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(cipherKey));
    const vaultKey = await crypto.subtle.importKey('raw', keyBytes, 'AES-GCM', false, ['decrypt']);
    const ciphertext = Buffer.concat([
      Buffer.from(row.encrypted_value, 'base64'),
      Buffer.from(row.auth_tag_hex, 'hex')
    ]);
    const plaintext = await crypto.subtle.decrypt(
      {name:'AES-GCM', iv:Buffer.from(row.iv_hex,'hex'), tagLength:128},
      vaultKey,
      ciphertext
    );
    const token = new TextDecoder().decode(plaintext);
    if (!/^\d{5,16}:[A-Za-z0-9_-]{25,100}$/.test(token)) return json(503, 'INVALID_BOT_CONFIG');
    const secret = createHmac('sha256',cipherKey).update('ujang-telegram:'+token).digest('hex');
    if (register) {
      const call = async (method, body = {}) => {
        let response;
        try {
          response = await upstream('https://api.telegram.org/bot'+token+'/'+method, {
            method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(body)
          });
        } catch {
          const error = Error('TELEGRAM_API_UNREACHABLE');
          error.telegramPhase = method.toUpperCase();
          throw error;
        }
        const result = await response.json().catch(() => ({}));
        if (!response.ok || result.ok !== true) {
          const error = Error('TELEGRAM_API_REJECTED');
          error.telegramPhase = method.toUpperCase();
          error.providerStatus = response.status;
          throw error;
        }
        return result.result;
      };
      phase = 'TELEGRAM_GETME';
      await call('getMe');
      phase = 'TELEGRAM_GETWEBHOOKINFO';
      const prior = await call('getWebhookInfo');
      if (prior.url && prior.url !== webhook) return json(409, 'OTHER_WEBHOOK_ACTIVE');
      phase = 'TELEGRAM_SETWEBHOOK';
      await call('setWebhook', {url:webhook, secret_token:secret, allowed_updates:['message']});
      phase = 'TELEGRAM_VERIFYWEBHOOK';
      return (await call('getWebhookInfo')).url === webhook ? json(200,'WEBHOOK_REGISTERED') : json(502,'VERIFICATION_FAILED');
    }
    const supplied = request.headers.get('X-Telegram-Bot-Api-Secret-Token') || '';
    if (!/^[a-f0-9]{64}$/.test(supplied) || !timingSafeEqual(Buffer.from(supplied),Buffer.from(secret)))
      return json(401,'INVALID_WEBHOOK_SECRET');
    const raw = await request.text();
    if (Buffer.byteLength(raw) > 65536) return json(413,'PAYLOAD_TOO_LARGE');
    let update;
    try { update = JSON.parse(raw); } catch { return json(400,'INVALID_JSON'); }
    if (!Number.isSafeInteger(update?.update_id) || update.update_id < 0) return json(400,'INVALID_UPDATE');
    if (typeof update.message?.text !== 'string') return json(200,'IGNORED');
    const bot = token.split(':')[0];
    const result = await upstream(restUrl('ujang_telegram_events?on_conflict=owner_id,bot_id,update_id'),{
      method:'POST', headers:{...headers,Prefer:'resolution=ignore-duplicates,return=representation'},
      body:JSON.stringify({owner_id:owner,bot_id:bot,update_id:update.update_id,text:update.message.text.slice(0,4096)})
    });
    if (!result.ok) return json(503,'SAVE_FAILED');
    return json(200,(await result.json()).length ? 'STORED' : 'DUPLICATE');
  } catch (error) {
    const failedPhase = String(error?.telegramPhase || phase).replace(/[^A-Z0-9_]/g,'').slice(0,40);
    const providerStatus = Number(error?.providerStatus);
    const suffix = Number.isInteger(providerStatus) && providerStatus >= 100 && providerStatus <= 599
      ? '_'+providerStatus : '';
    return json(502,'TELEGRAM_'+failedPhase+'_FAILED'+suffix);
  }
}
