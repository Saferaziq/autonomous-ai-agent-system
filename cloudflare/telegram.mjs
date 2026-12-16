import { createHash, timingSafeEqual } from 'node:crypto';

const owner = 'fa2c2a90-46b7-4633-bd89-6571aa6f9e37';
const database = 'https://lhqinxxgwsrduzdcxpox.supabase.co';

export async function telegram(request, env, fetcher = fetch) {
  const allowedOrigin = 'https://autonomous-ai-agent-system.vercel.app';
  const cors = request.headers.get('Origin') === allowedOrigin
    ? {'Access-Control-Allow-Origin':allowedOrigin, Vary:'Origin'} : {};
  if(request.method === 'OPTIONS' && cors['Access-Control-Allow-Origin'])
    return new Response(null,{status:204,headers:{...cors,'Access-Control-Allow-Methods':'POST','Access-Control-Allow-Headers':'Authorization'}});
  const json = (status, code) => Response.json({ok: status < 300, status: code}, {status,headers:cors});
  if (request.method !== 'POST') return json(405, 'POST_REQUIRED');
  const key = env.SUPABASE_SERVICE_ROLE_KEY;
  if (!key ||
      env.SUPABASE_URL?.replace(/\/$/, '') !== database || env.UJANG_OWNER_USER_ID !== owner)
    return json(503, 'TELEGRAM_CONFIG_REQUIRED');

  let phase = 'DATABASE_CHECK';
  const upstream = (url, init = {}) => {
    const {redirect = 'error', signal = AbortSignal.timeout(10000), ...options} = init;
    return fetcher(url, {...options, redirect, signal});
  };
  // Supabase secret API keys are supplied in apikey.
  const restUrl = path => database + '/rest/v1/' + path;
  const requestTable = async (path, options) => {
    const original = new URL(restUrl(path));
    const initial = await upstream(original.href, {...options, redirect:'manual'});
    if (initial.status !== 307 && initial.status !== 308) return initial;

    const location = initial.headers.get('Location');
    const target = location ? new URL(location, original) : null;
    if (!target || target.origin !== original.origin ||
        target.pathname !== original.pathname + '/' ||
        target.search !== original.search || target.hash ||
        target.username || target.password) return initial;

    return upstream(target.href, {...options, redirect:'error'});
  };
  const headers = {apikey:key, 'Content-Type':'application/json'};
  const read = async path => {
    const response = await requestTable(path, {headers});
    if (!response.ok) throw Error('DATABASE_UNAVAILABLE');
    return response.json();
  };

  try {
    if (new URL(request.url).pathname !== '/api/telegram-webhook')
      return json(410, 'REGISTER_FROM_UJANG');
    const supplied = request.headers.get('X-Telegram-Bot-Api-Secret-Token') || '';
    if (!/^[a-f0-9]{64}$/.test(supplied)) return json(401,'INVALID_WEBHOOK_SECRET');

    phase = 'WEBHOOK_VERIFIER';
    const [config] = await read('ujang_telegram_webhook_config?select=bot_id,secret_sha256&owner_id=eq.'+owner);
    const expected = config?.secret_sha256;
    const actual = createHash('sha256').update(supplied).digest('hex');
    if (!/^[a-f0-9]{64}$/.test(expected || '') ||
        !timingSafeEqual(Buffer.from(expected), Buffer.from(actual)))
      return json(401,'INVALID_WEBHOOK_SECRET');

    phase = 'STOP_CHECK';
    const [settings, controls] = await Promise.all([
      read('ujang_settings?select=emergency_stopped&owner_id=eq.'+owner),
      read('ujang_connector_runtime_controls?select=master_stop&owner_id=eq.'+owner)
    ]);
    if (settings[0]?.emergency_stopped !== false || controls[0]?.master_stop !== false)
      return json(503, 'STOP_OR_UNKNOWN');

    phase = 'READ_WEBHOOK_BODY';
    const raw = await request.text();
    if (Buffer.byteLength(raw) > 65536) return json(413,'PAYLOAD_TOO_LARGE');
    let update;
    try { update = JSON.parse(raw); } catch { return json(400,'INVALID_JSON'); }
    if (!Number.isSafeInteger(update?.update_id) || update.update_id < 0) return json(400,'INVALID_UPDATE');
    if (typeof update.message?.text !== 'string') return json(200,'IGNORED');
    phase = 'DATABASE_INSERT';
    const params = new URLSearchParams({on_conflict:'owner_id,bot_id,update_id'});
    const { chat, text } = update.message;
    const privateChatId = chat?.type === 'private' && Number.isSafeInteger(chat.id) && chat.id > 0 ? chat.id : null;
    const result = await requestTable('ujang_telegram_events?' + params,{
      method:'POST', headers:{...headers,Prefer:'resolution=ignore-duplicates,return=representation'},
      body:JSON.stringify({owner_id:owner,bot_id:config.bot_id,update_id:update.update_id,text:text.slice(0,4096),private_chat_id:privateChatId})
    });
    if (!result.ok) return json(503,'TELEGRAM_DATABASE_INSERT_FAILED_' + result.status);
    const stored = (await result.json()).length > 0;
    if (stored && text === '/start' && privateChatId !== null) {
      // Telegram executes this Bot API method from the webhook response.
      return Response.json({
        method: 'sendMessage',
        chat_id: privateChatId,
        text: 'Halo, saya bot UJANG. Pesan Anda sudah masuk ke UJANG.'
      }, {headers:cors});
    }
    return json(200, stored ? 'STORED' : 'DUPLICATE');
  } catch (error) {
    const failedPhase = String(error?.telegramPhase || phase).replace(/[^A-Z0-9_]/g,'').slice(0,40);
    const providerStatus = Number(error?.providerStatus);
    const suffix = Number.isInteger(providerStatus) && providerStatus >= 100 && providerStatus <= 599
      ? '_'+providerStatus : '';
    return json(502,'TELEGRAM_'+failedPhase+'_FAILED'+suffix);
  }
}
