import { createHash } from 'node:crypto';

export const TELEGRAM_SEND_ACTION = 'telegram_send_reply';

export function telegramReplyArgs(input) {
  const bot_id = String(input?.bot_id ?? '');
  const update_id = String(input?.update_id ?? '');
  const reply = typeof input?.reply === 'string' ? input.reply.trim() : '';
  if (!/^\d{5,16}$/.test(bot_id) || !/^\d{1,16}$/.test(update_id) || !reply ||
      reply.length > 4000) return null;
  return {bot_id, update_id, reply};
}

export function telegramReplyHash(args) {
  return createHash('sha256').update(JSON.stringify({action:TELEGRAM_SEND_ACTION,args})).digest('hex');
}

const database = 'https://lhqinxxgwsrduzdcxpox.supabase.co';

export async function sendTelegramReply({sbUrl, ownerId, headers, body, decrypt, checkStops, fetcher = fetch}) {
  const result = (http,status) => ({http,body:{ok:http === 200,status}});
  const botId = String(body.bot_id ?? '');
  const updateId = String(body.update_id ?? '');
  const content = typeof body.reply === 'string' ? body.reply.trim() : '';
  if (sbUrl.replace(/\/$/, '') !== database || !/^\d{5,16}$/.test(botId) ||
      !/^\d{1,16}$/.test(updateId) || !content || content.length > 4000 ||
      body.confirmed !== true) return result(400,'INVALID_REPLY');
  const request = (path, options = {}) => fetcher(path, {
    ...options, redirect:'error', signal:AbortSignal.timeout(8000)
  });
  const readOne = async (table, params) => {
    const url = database + '/rest/v1/' + table + '?' + new URLSearchParams({
      ...params, owner_id:'eq.' + ownerId, limit:'1'
    });
    const response = await request(url,{headers});
    if (!response.ok) throw new Error('READ_FAILED');
    const [row] = await response.json();
    return row;
  };
  const outbox = database + '/rest/v1/ujang_telegram_replies';
  try {
    const [incoming,secret] = await Promise.all([
      readOne('ujang_telegram_events',{select:'private_chat_id',bot_id:'eq.'+botId,update_id:'eq.'+updateId}),
      readOne('ujang_secrets_vault',{select:'encrypted_value,iv_hex,auth_tag_hex',secret_key:'eq.TELEGRAM_BOT_TOKEN'})
    ]);
    const chatId = Number(incoming?.private_chat_id);
    if (!Number.isSafeInteger(chatId) || chatId < 1) return result(404,'REPLY_TARGET_UNAVAILABLE');
    const token = secret ? decrypt(secret) : '';
    if (!/^\d{5,16}:[A-Za-z0-9_-]{25,100}$/.test(token) || token.split(':')[0] !== botId)
      return result(503,'BOT_TOKEN_UNAVAILABLE');
    const stop = await checkStops();
    if (!stop.ok) return result(stop.status,stop.code);
    const reserved = await request(outbox,{
      method:'POST',headers:{...headers,Prefer:'return=minimal'},
      body:JSON.stringify({owner_id:ownerId,bot_id:botId,inbound_update_id:updateId,body:content,status:'PENDING'})
    });
    if (reserved.status === 409) return result(409,'REPLY_ALREADY_RECORDED');
    if (!reserved.ok) return result(503,'REPLY_QUEUE_FAILED');

    let status = 'UNKNOWN', messageId = null;
    try {
      const response = await request('https://api.telegram.org/bot'+token+'/sendMessage',{
        method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({chat_id:chatId,text:content})
      });
      const telegram = await response.json();
      if (response.ok && telegram.ok === true &&
          Number.isSafeInteger(telegram.result?.message_id) && Number(telegram.result?.chat?.id) === chatId) {
        status = 'SENT';
        messageId = telegram.result.message_id;
      } else if (telegram.ok === false && response.status >= 400 && response.status < 500) {
        status = 'FAILED';
      }
    } catch {
      // A request that timed out may have delivered. Never resend it automatically.
    }
    const filter = new URLSearchParams({owner_id:'eq.'+ownerId,bot_id:'eq.'+botId,
      inbound_update_id:'eq.'+updateId,status:'eq.PENDING'});
    try {
      const logged = await request(outbox+'?'+filter,{
        method:'PATCH',headers:{...headers,Prefer:'return=representation'},
        body:JSON.stringify({status,telegram_message_id:messageId})
      });
      const rows = logged.ok ? await logged.json() : [];
      if (!Array.isArray(rows) || rows.length !== 1)
        return result(502,status === 'SENT' ? 'REPLY_SENT_AUDIT_UNCONFIRMED' : 'REPLY_AUDIT_UNCONFIRMED');
    } catch {
      return result(502,status === 'SENT' ? 'REPLY_SENT_AUDIT_UNCONFIRMED' : 'REPLY_AUDIT_UNCONFIRMED');
    }
    return status === 'SENT' ? result(200,'REPLY_SENT') : result(502,'REPLY_'+status);
  } catch {
    return result(503,'REPLY_UNAVAILABLE');
  }
}
