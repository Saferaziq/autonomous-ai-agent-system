import { createHash, createDecipheriv, createHmac, timingSafeEqual } from 'node:crypto';

const owner = 'fa2c2a90-46b7-4633-bd89-6571aa6f9e37';
const publicAuthKey = "sb_publishable_hqxBef6Zkxng685gxbZuDg_4FBcSo_r";
const database = 'https://lhqinxxgwsrduzdcxpox.supabase.co';
const webhook = 'https://autonomous-ai-agent-system.dinamis-id-shop.workers.dev/api/telegram-webhook';

export async function telegram(request, env, fetcher = (url, init) => globalThis.fetch(url, init)) {
  const allowedOrigin = 'https://autonomous-ai-agent-system.vercel.app';
  const cors = request.headers.get('Origin') === allowedOrigin
    ? {'Access-Control-Allow-Origin':allowedOrigin, Vary:'Origin'} : {};
  if(request.method === 'OPTIONS' && cors['Access-Control-Allow-Origin'])
    return new Response(null,{status:204,headers:{...cors,'Access-Control-Allow-Methods':'POST','Access-Control-Allow-Headers':'Authorization'}});
  const json = (status, code) => Response.json({ok: status < 300, status: code}, {status,headers:cors});
  if (request.method !== 'POST') return json(405, 'POST_REQUIRED');
  const key = env.SUPABASE_SERVICE_ROLE_KEY;
  const cipherKey = env.UJANG_VAULT_KEY?.trim();
  if (!key?.trim()) return json(503, 'SUPABASE_SERVICE_KEY_MISSING');
  if (!cipherKey || Buffer.byteLength(cipherKey) < 32) return json(503, 'VAULT_KEY_MISSING_OR_TOO_SHORT');
  if (env.SUPABASE_URL?.trim().replace(/\/$/, '') !== database) return json(503, 'SUPABASE_URL_MISMATCH');
  if (env.UJANG_OWNER_USER_ID?.trim() !== owner) return json(503, 'OWNER_ID_MISMATCH');

  const upstream = (url, init = {}) => fetcher(url, {
    ...init, redirect: 'error', signal: AbortSignal.timeout(10000)
  });
  const headers = {apikey:key, Authorization:'Bearer '+key, 'Content-Type':'application/json'};
  const read = async path => {
    const response = await upstream(database+'/rest/v1/'+path, {headers});
    if (!response.ok) throw Error('DATABASE_UNAVAILABLE');
    return response.json();
  };
  const register = new URL(request.url).pathname === '/api/telegram-register';
  let stage = 'OWNER_AUTH';
  try {
    if (register) {
      const authorization = request.headers.get('Authorization');
      if (!authorization?.startsWith('Bearer ')) return json(401, 'OWNER_REQUIRED');
      const auth = await upstream(database+'/auth/v1/user', {headers:{apikey:publicAuthKey, Authorization:authorization}});
      if (!auth.ok || (await auth.json()).id !== owner) return json(403, 'OWNER_REQUIRED');
    }
    stage = 'DATABASE_CONTROLS';
    const [settings, controls] = await Promise.all([
      read('ujang_settings?select=emergency_stopped&owner_id=eq.'+owner),
      read('ujang_connector_runtime_controls?select=master_stop&owner_id=eq.'+owner)
    ]);
    if (settings[0]?.emergency_stopped !== false || controls[0]?.master_stop !== false)
      return json(503, 'STOP_OR_UNKNOWN');
    stage = 'VAULT_READ';
    const [row] = await read('ujang_secrets_vault?select=encrypted_value,iv_hex,auth_tag_hex&owner_id=eq.'+owner+'&secret_key=eq.TELEGRAM_BOT_TOKEN');
    if (!row) return json(503, 'TELEGRAM_TOKEN_REQUIRED');
    let token;
    try {
      const decipher = createDecipheriv('aes-256-gcm',createHash('sha256').update(cipherKey).digest(),Buffer.from(row.iv_hex,'hex'));
      decipher.setAuthTag(Buffer.from(row.auth_tag_hex,'hex'));
      token = Buffer.concat([decipher.update(Buffer.from(row.encrypted_value,'base64')),decipher.final()]).toString();
    } catch {
      return json(503, 'VAULT_DECRYPT_FAILED');
    }
    if (!/^\d{5,16}:[A-Za-z0-9_-]{25,100}$/.test(token)) return json(503, 'INVALID_BOT_CONFIG');
    const secret = createHmac('sha256',cipherKey).update('ujang-telegram:'+token).digest('hex');
    if (register) {
      const call = async (method, body = {}) => {
        stage = 'TELEGRAM_' + method.toUpperCase() + '_TRANSPORT';
        const response = await upstream('https://api.telegram.org/bot'+token+'/'+method, {
          method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(body)
        });
        const result = await response.json();
        if (!response.ok || result.ok !== true) {
          const error = response.status === 401 || response.status === 404
            ? 'BOT_TOKEN_REJECTED' : 'TELEGRAM_' + method.toUpperCase() + '_FAILED';
          throw Error(error);
        }
        return result.result;
      };
      await call('getMe');
      const prior = await call('getWebhookInfo');
      if (prior.url && prior.url !== webhook) return json(409, 'OTHER_WEBHOOK_ACTIVE');
      await call('setWebhook', {url:webhook, secret_token:secret, allowed_updates:['message']});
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
    const result = await upstream(database+'/rest/v1/ujang_telegram_events?on_conflict=owner_id,bot_id,update_id',{
      method:'POST', headers:{...headers,Prefer:'resolution=ignore-duplicates,return=representation'},
      body:JSON.stringify({owner_id:owner,bot_id:bot,update_id:update.update_id,text:update.message.text.slice(0,4096)})
    });
    if (!result.ok) return json(503,'SAVE_FAILED');
    return json(200,(await result.json()).length ? 'STORED' : 'DUPLICATE');
  } catch (error) {
    const code = ['DATABASE_UNAVAILABLE','BOT_TOKEN_REJECTED','TELEGRAM_GETME_FAILED',
      'TELEGRAM_GETWEBHOOKINFO_FAILED','TELEGRAM_SETWEBHOOK_FAILED'].includes(error.message)
      ? error.message : stage + '_FAILED';
    return json(503,code);
  }
}
