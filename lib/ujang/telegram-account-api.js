import { verifyOwnerSession, checkRuntimeStops } from './security.js';
import { decryptSecret, encryptSecret } from '../../api/connectors.js';
import { accountVaultKey, handleTelegramAccount } from './telegram-account.js';

const operations = new Set(['begin','complete','status','cancel','disconnect','group_status','retire_bot']);
const project = 'https://lhqinxxgwsrduzdcxpox.supabase.co';
const legacyWebhook = 'https://autonomous-ai-agent-system.dinamis-id-shop.workers.dev/api/telegram-webhook';

export async function telegramAccountApi(req,res) {
  const reply = (http,status) => res.status(http).json({ok:http<400,status});
  res.setHeader('Cache-Control','no-store');
  let body;
  try { body = typeof req.body === 'string' ? JSON.parse(req.body) : req.body; }
  catch { return reply(400,'BAD_REQUEST'); }
  const action = body?.account_action;
  if (!operations.has(action)) return reply(400,'INVALID_TELEGRAM_ACCOUNT_ACTION');
  const auth = await verifyOwnerSession(req);
  if (!auth.ok) return reply(auth.status,auth.code);
  const {sbUrl,sbAnon,bearer,user} = auth;
  if (sbUrl.replace(/\/$/,'') !== project) return reply(503,'TELEGRAM_PROJECT_MISMATCH');
  if (!['disconnect','cancel','retire_bot'].includes(action)) {
    const stop = await checkRuntimeStops({sbUrl,sbAnon,bearer,ownerId:user.id});
    if (!stop.ok) return reply(stop.status,stop.code);
  }
  const headers = {apikey:sbAnon,Authorization:'Bearer '+bearer,'Content-Type':'application/json'};
  const request = (url,init={}) => fetch(url,{...init,redirect:'error',signal:AbortSignal.timeout(8000)});
  const table = project+'/rest/v1/ujang_secrets_vault';
  const urlFor = (key, select) => table+'?'+new URLSearchParams({
    owner_id:'eq.'+user.id,secret_key:'eq.'+key,...(select?{select}: {})
  });
  const read = async (key) => {
    const r = await request(urlFor(key,'encrypted_value,iv_hex,auth_tag_hex'),{headers});
    if (!r.ok) throw new Error('VAULT_READ_FAILED');
    const [row] = await r.json();
    if (!row) return null;
    const value = decryptSecret(row);
    if (!value) throw new Error('VAULT_DECRYPT_FAILED');
    return value;
  };
  try {
    if (action === 'retire_bot') {
      const tok = await read('TELEGRAM_BOT_TOKEN');
      if (!tok) return reply(200,'BOT_TOKEN_NOT_STORED');
      if (!/^\d{5,16}:[A-Za-z0-9_-]{25,100}$/.test(tok)) return reply(409,'BOT_TOKEN_INVALID');
      const telegram = async (method,data={}) => {
        const r = await request('https://api.telegram.org/bot'+tok+'/'+method,{
          method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)
        });
        const response = await r.json();
        if (!r.ok || !response.ok) throw new Error('BOT_PROVIDER_ERROR');
        return response.result;
      };
      const state = await telegram('getWebhookInfo');
      if (!state.url) return reply(200,'BOT_WEBHOOK_DISABLED');
      if (state.url !== legacyWebhook) return reply(409,'OTHER_WEBHOOK_ACTIVE');
      await telegram('deleteWebhook',{drop_pending_updates:false});
      const verified = await telegram('getWebhookInfo');
      return !verified.url ? reply(200,'BOT_WEBHOOK_DISABLED') : reply(502,'BOT_RETIRE_NOT_VERIFIED');
    }
    // Do not ask Telegram for a code that we cannot bind to an encrypted session.
    if(action==='begin' && Buffer.byteLength(String(process.env.UJANG_VAULT_KEY||'').trim(),'utf8')<32)
      return reply(503,'TELEGRAM_VAULT_NOT_READY');
    const outcome = await handleTelegramAccount({action,body,
      load:async()=>{const value=await read(accountVaultKey);return value ? JSON.parse(value) : null;},
      save:async value=>{
        const r=await request(table+'?on_conflict=owner_id,secret_key',{
          method:'POST',headers:{...headers,Prefer:'resolution=merge-duplicates,return=minimal'},
          body:JSON.stringify({owner_id:user.id,secret_key:accountVaultKey,category:'SOCIAL_MEDIA',
            label:'Telegram account session',...encryptSecret(JSON.stringify(value)),masked_hint:'ENCRYPTED',
            updated_at:new Date().toISOString()})
        });
        if (!r.ok) throw new Error('ACCOUNT_SESSION_SAVE_FAILED');
      },
      remove:async()=>{
        const r=await request(urlFor(accountVaultKey),{method:'DELETE',headers});
        if (!r.ok) throw new Error('ACCOUNT_SESSION_DELETE_FAILED');
      }
    });
    if(!outcome.body.ok)console.warn('NXA_TELEGRAM_ACCOUNT',action,outcome.http,outcome.body.status);
    if (!(action === 'status' && body?.report_only === true) && outcome.body.ok && ['CONNECTED', 'GROUP_MEMBERSHIP_VERIFIED', 'DISCONNECTED'].includes(outcome.body.status)) {
      const nowIso = new Date().toISOString();
      const socialUrl = project + '/rest/v1/ujang_social_accounts';
      const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY || '';
      const writeHeaders = serviceKey
        ? { apikey: serviceKey, Authorization: 'Bearer ' + serviceKey, 'Content-Type': 'application/json' }
        : headers;
      try {
        let syncRes;
        if (outcome.body.status === 'DISCONNECTED') {
          syncRes = await request(socialUrl + '?owner_id=eq.' + encodeURIComponent(user.id) + '&provider=eq.TELEGRAM', {
            method: 'PATCH',
            headers: { ...writeHeaders, Prefer: 'return=minimal' },
            body: JSON.stringify({ status: 'DISABLED', last_tested_at: nowIso, updated_at: nowIso })
          });
        } else {
          const extId = String(outcome.body.account_id || 'telegram-user').slice(0, 128);
          const disp = outcome.body.username ? '@' + String(outcome.body.username).slice(0, 96) : 'Telegram User';
          syncRes = await request(socialUrl + '?on_conflict=owner_id,provider,external_account_id', {
            method: 'POST',
            headers: { ...writeHeaders, Prefer: 'resolution=merge-duplicates,return=minimal' },
            body: JSON.stringify({
              owner_id: user.id,
              provider: 'TELEGRAM',
              external_account_id: extId,
              display_name: disp,
              status: 'CONNECTED',
              last_tested_at: nowIso,
              updated_at: nowIso,
              capabilities: { inbound_read: true, group_check: true },
              metadata: { username: outcome.body.username || null, verified_via: 'telegram_account_api' }
            })
          });
        }
        if (syncRes && !syncRes.ok) {
          console.warn('NXA_TELEGRAM_SOCIAL_SYNC_FAILED', syncRes.status);
        }
      } catch (syncErr) {
        console.warn('NXA_TELEGRAM_SOCIAL_SYNC_ERR', syncErr?.message || 'unknown');
      }
    }
    return res.status(outcome.http).json(outcome.body);
  } catch(error) {
    const readFailed=['VAULT_READ_FAILED','VAULT_DECRYPT_FAILED'].includes(error?.message);
    const code=action==='retire_bot'?'BOT_RETIRE_NOT_VERIFIED':readFailed?'TELEGRAM_VAULT_READ_FAILED':'TELEGRAM_ACCOUNT_SERVICE_UNAVAILABLE';
    console.warn('NXA_TELEGRAM_ACCOUNT',action,503,code);
    return reply(503,code);
  }
}
