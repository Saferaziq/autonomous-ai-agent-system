import crypto from 'node:crypto';
import { decryptSecret } from './connectors.js';

function timingSafeEqualText(a, b) {
  const left = Buffer.from(String(a || ''));
  const right = Buffer.from(String(b || ''));
  return left.length === right.length && left.length > 0 && crypto.timingSafeEqual(left, right);
}

export function verifyMetaSignature(raw, signature, appSecret) {
  if (!Buffer.isBuffer(raw) || !raw.length || !appSecret) return false;
  const expected='sha256='+crypto.createHmac('sha256',String(appSecret)).update(raw).digest('hex');
  return timingSafeEqualText(signature,expected);
}

function rawBody(req) {
  if (Buffer.isBuffer(req.rawBody)) return req.rawBody;
  if (typeof req.rawBody === 'string') return Buffer.from(req.rawBody, 'utf8');
  if (Buffer.isBuffer(req.body)) return req.body;
  if (typeof req.body === 'string') return Buffer.from(req.body, 'utf8');
  return null;
}

async function vaultSecret(secretKey, sbUrl, serviceKey, ownerId) {
  const url = `${sbUrl}/rest/v1/ujang_secrets_vault?select=encrypted_value,iv_hex,auth_tag_hex&owner_id=eq.${encodeURIComponent(ownerId)}&secret_key=eq.${encodeURIComponent(secretKey)}&limit=1`;
  const response = await fetch(url, { headers:{ apikey:serviceKey, Authorization:`Bearer ${serviceKey}` } });
  const rows = await response.json().catch(()=>[]);
  if (!response.ok || !Array.isArray(rows) || !rows[0]) return '';
  return decryptSecret(rows[0]);
}

async function restWrite(sbUrl, serviceKey, table, query, body, method='POST', prefer='resolution=merge-duplicates,return=representation') {
  const response = await fetch(`${sbUrl}/rest/v1/${table}${query}`, {
    method,
    headers:{ apikey:serviceKey, Authorization:`Bearer ${serviceKey}`, 'Content-Type':'application/json', Prefer:prefer },
    body: body === null ? undefined : JSON.stringify(body)
  });
  const data = await response.json().catch(()=>[]);
  if (!response.ok) throw new Error(`UJANG_SOCIAL_STORE_${response.status}`);
  return data;
}

function messageText(message) {
  if (message?.text?.body) return String(message.text.body).slice(0, 4000);
  if (message?.button?.text) return String(message.button.text).slice(0, 1000);
  if (message?.interactive?.button_reply?.title) return String(message.interactive.button_reply.title).slice(0, 1000);
  if (message?.interactive?.list_reply?.title) return String(message.interactive.list_reply.title).slice(0, 1000);
  return `[${String(message?.type || 'non-text').toUpperCase()} MESSAGE]`;
}

export default async function handler(req, res) {
  if (req.method !== 'GET' && req.method !== 'POST') return res.status(405).json({ok:false,status:'METHOD_NOT_ALLOWED'});
  const sbUrl = String(process.env.SUPABASE_URL || '').trim();
  const serviceKey = String(process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  const ownerId = String(process.env.UJANG_OWNER_USER_ID || '').trim();
  if (!sbUrl || !serviceKey || !ownerId) return res.status(503).json({ok:false,status:'MISSING_SERVER_CONFIG'});

  const verifyToken = await vaultSecret('WA_VERIFY_TOKEN', sbUrl, serviceKey, ownerId)
    || String(process.env.WA_VERIFY_TOKEN || '').trim();
  const appSecret = await vaultSecret('META_APP_SECRET', sbUrl, serviceKey, ownerId)
    || String(process.env.META_APP_SECRET || '').trim();

  if (req.method === 'GET') {
    const mode=req.query?.['hub.mode'], token=req.query?.['hub.verify_token'], challenge=req.query?.['hub.challenge'];
    if (verifyToken && mode==='subscribe' && timingSafeEqualText(token,verifyToken)) return res.status(200).send(String(challenge || ''));
    return res.status(403).json({ok:false,status:'WEBHOOK_VERIFY_FAILED'});
  }

  if (!appSecret) return res.status(503).json({ok:false,status:'MISSING_WEBHOOK_SECRET'});
  const raw=rawBody(req);
  if (!raw || raw.length > 1024*1024) return res.status(400).json({ok:false,status:'RAW_BODY_REQUIRED'});
  const signature=String(req.headers?.['x-hub-signature-256'] || '');
  if (!verifyMetaSignature(raw,signature,appSecret)) return res.status(401).json({ok:false,status:'INVALID_SIGNATURE'});

  let payload;
  try { payload=JSON.parse(raw.toString('utf8')); }
  catch { return res.status(400).json({ok:false,status:'INVALID_JSON'}); }
  if (payload.object !== 'whatsapp_business_account' || !Array.isArray(payload.entry)) {
    return res.status(200).json({ok:true,status:'IGNORED_UNSUPPORTED_OBJECT'});
  }

  let stored=0, duplicates=0, statuses=0;
  try {
    for (const entry of payload.entry) for (const change of (entry.changes || [])) {
      const value=change.value || {};
      const phoneId=String(value.metadata?.phone_number_id || '').slice(0,128);
      if (!phoneId) continue;
      const accountRows=await restWrite(sbUrl,serviceKey,'ujang_social_accounts','?on_conflict=owner_id,provider,external_account_id',{
        owner_id:ownerId,provider:'WHATSAPP',external_account_id:phoneId,
        display_name:String(value.metadata?.display_phone_number || 'WhatsApp Business').slice(0,100),
        status:'DEGRADED',capabilities:{inbound_webhook:true,outbound_send:false},
        metadata:{webhook_verified:true,display_phone_number:String(value.metadata?.display_phone_number || '')}
      });
      const account=Array.isArray(accountRows)?accountRows[0]:accountRows;
      if (!account?.id) throw new Error('UJANG_SOCIAL_ACCOUNT_UPSERT_FAILED');

      for (const msg of (value.messages || [])) {
        const contactId=String(msg.from || '').slice(0,128);
        const externalMessageId=String(msg.id || '').slice(0,256);
        if (!contactId || !externalMessageId) continue;
        const contact=value.contacts?.find(c=>String(c.wa_id||'')===contactId);
        const conversationRows=await restWrite(sbUrl,serviceKey,'ujang_social_conversations','?on_conflict=owner_id,provider,social_account_id,external_conversation_id',{
          owner_id:ownerId,social_account_id:account.id,provider:'WHATSAPP',
          external_conversation_id:contactId,contact_external_id:contactId,
          contact_name:String(contact?.profile?.name || contactId).slice(0,120),
          last_message_at:new Date(Number(msg.timestamp||0)*1000).toISOString(),
          last_message_preview:messageText(msg).slice(0,240),unread_count:1
        });
        const conversation=Array.isArray(conversationRows)?conversationRows[0]:conversationRows;
        if (!conversation?.id) throw new Error('UJANG_SOCIAL_CONVERSATION_UPSERT_FAILED');
        const messageRows=await restWrite(sbUrl,serviceKey,'ujang_social_messages','?on_conflict=owner_id,provider,external_message_id',{
          owner_id:ownerId,conversation_id:conversation.id,provider:'WHATSAPP',
          external_message_id:externalMessageId,direction:'INBOUND',actor_type:'CONTACT',
          actor_id:contactId,message_type:String(msg.type||'text').toUpperCase(),
          body:messageText(msg),delivery_status:'RECEIVED',
          sent_at:new Date(Number(msg.timestamp||0)*1000).toISOString(),
          metadata:{provider:'meta',phone_number_id:phoneId}
        });
        const saved=Array.isArray(messageRows)?messageRows[0]:messageRows;
        if (!saved?.id) duplicates++;
        else {
          stored++;
          await restWrite(sbUrl,serviceKey,'ujang_social_events','?on_conflict=owner_id,provider,external_event_id',{
            owner_id:ownerId,provider:'WHATSAPP',social_account_id:account.id,
            external_event_id:'message:'+externalMessageId,event_type:'WHATSAPP_MESSAGE',
            processing_status:'PROCESSED',conversation_id:conversation.id,message_id:saved.id,
            sanitized_payload:{message_type:String(msg.type||'text'),contact_id:contactId}
          });
        }
      }

      for (const status of (value.statuses || [])) {
        const externalMessageId=String(status.id || '').slice(0,256);
        const state=String(status.status || '').toLowerCase();
        const mapped=({sent:'SENT',delivered:'DELIVERED',read:'READ',failed:'FAILED'})[state] || 'UNKNOWN';
        if (!externalMessageId) continue;
        const updatedRows=await restWrite(sbUrl,serviceKey,'ujang_social_messages',`?owner_id=eq.${encodeURIComponent(ownerId)}&provider=eq.WHATSAPP&external_message_id=eq.${encodeURIComponent(externalMessageId)}`,{
          delivery_status:mapped,
          delivered_at:['delivered','read'].includes(state)?new Date(Number(status.timestamp||0)*1000).toISOString():undefined,
          read_at:state==='read'?new Date(Number(status.timestamp||0)*1000).toISOString():undefined,
          failure_code:state==='failed'?String(status.errors?.[0]?.code || 'PROVIDER_FAILED'):null
        },'PATCH','return=representation');
        const updatedMessage=Array.isArray(updatedRows)?updatedRows[0]:updatedRows;
        const eventStamp=String(status.timestamp || Date.now());
        await restWrite(sbUrl,serviceKey,'ujang_social_events','?on_conflict=owner_id,provider,external_event_id',{
          owner_id:ownerId,provider:'WHATSAPP',social_account_id:account.id,
          external_event_id:`status:${externalMessageId}:${state}:${eventStamp}`,
          event_type:'WHATSAPP_DELIVERY_STATUS',processing_status:'PROCESSED',
          message_id:updatedMessage?.id || null,
          sanitized_payload:{message_id:externalMessageId,delivery_status:mapped}
        });
        statuses++;
      }
    }
    return res.status(200).json({ok:true,status:'WEBHOOK_PROCESSED',stored,duplicates,statuses,autoReplySent:false});
  } catch (error) {
    return res.status(503).json({ok:false,status:'PERSISTENCE_FAILED',reason:'Webhook valid tetapi penyimpanan UJANG gagal. Provider dapat mengirim ulang event.'});
  }
}
