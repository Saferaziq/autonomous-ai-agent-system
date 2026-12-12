import crypto from 'node:crypto';
import { decryptSecret } from './connectors.js';

const ALLOWED_PROJECT_REF = 'lhqinxxgwsrduzdcxpox';

function json(res, status, payload) { return res.status(status).json(payload); }
function validTarget() {
  const ref = String(process.env.SUPABASE_PROJECT_REF || '').trim();
  const raw = String(process.env.SUPABASE_URL || '').trim();
  try {
    const url = new URL(raw);
    return ref === ALLOWED_PROJECT_REF && url.protocol === 'https:' &&
      url.hostname === ALLOWED_PROJECT_REF + '.supabase.co' && !url.port &&
      (url.pathname === '/' || url.pathname === '');
  } catch { return false; }
}
export const config = { api: { bodyParser: false } };

async function rawPayload(req) {
  if (Buffer.isBuffer(req.rawBody)) return req.rawBody;
  if (typeof req.rawBody === 'string') return Buffer.from(req.rawBody);
  if (Buffer.isBuffer(req.body)) return req.body;
  if (typeof req.body === 'string') return Buffer.from(req.body);
  try {
    const chunks = [];
    for await (const chunk of req) chunks.push(Buffer.from(chunk));
    return chunks.length ? Buffer.concat(chunks) : null;
  } catch { return null; }
}
function verifySignature(req, appSecret, raw) {
  const header = String(req.headers?.['x-hub-signature-256'] || '');
  if (!raw || !/^sha256=[a-f0-9]{64}$/i.test(header)) return false;
  const expected = 'sha256=' + crypto.createHmac('sha256', appSecret).update(raw).digest('hex');
  const a = Buffer.from(header.toLowerCase());
  const b = Buffer.from(expected.toLowerCase());
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
async function vaultSecret(sbUrl, serviceKey, ownerId, secretKey) {
  const url = `${sbUrl}/rest/v1/ujang_secrets_vault?select=encrypted_value,iv_hex,auth_tag_hex&owner_id=eq.${encodeURIComponent(ownerId)}&secret_key=eq.${encodeURIComponent(secretKey)}&limit=1`;
  const response = await fetch(url, { headers: { apikey:serviceKey, Authorization:'Bearer '+serviceKey } });
  const rows = await response.json().catch(() => []);
  if (!response.ok || !Array.isArray(rows) || rows.length !== 1) return '';
  return decryptSecret(rows[0]);
}
function sbHeaders(serviceKey, extra = {}) {
  return { apikey: serviceKey, Authorization: 'Bearer ' + serviceKey, 'Content-Type': 'application/json', ...extra };
}
async function rest(url, serviceKey, options = {}) {
  const response = await fetch(url, { ...options, headers: sbHeaders(serviceKey, options.headers || {}) });
  const data = await response.json().catch(() => []);
  if (!response.ok) throw new Error(data?.message || 'UJANG database request failed');
  return data;
}
async function findOrCreateAccount(sbUrl, serviceKey, ownerId, phoneId) {
  const query = `${sbUrl}/rest/v1/ujang_social_accounts?select=id,connection_status&owner_id=eq.${encodeURIComponent(ownerId)}&provider=eq.WHATSAPP&external_account_id=eq.${encodeURIComponent(phoneId)}&limit=1`;
  const rows = await rest(query, serviceKey);
  if (rows.length) return rows[0];
  const created = await rest(`${sbUrl}/rest/v1/ujang_social_accounts`, serviceKey, {
    method: 'POST', headers: { Prefer: 'return=representation' },
    body: JSON.stringify({
      owner_id: ownerId, provider: 'WHATSAPP', external_account_id: phoneId,
      account_name: 'WhatsApp Business ' + phoneId,
      connection_status: 'NEEDS_AUTH', webhook_status: 'VERIFIED',
      metadata: { source: 'verified_meta_webhook' }
    })
  });
  if (!Array.isArray(created) || !created[0]?.id) throw new Error('Failed to create WhatsApp account record');
  return created[0];
}
async function saveInboundMessage({ sbUrl, serviceKey, ownerId, accountId, phoneId, message, contactName }) {
  const sender = String(message.from || '').slice(0, 40);
  const externalMessageId = String(message.id || '').slice(0, 180);
  if (!sender || !externalMessageId) return 'IGNORED_INVALID_MESSAGE';
  const idempotencyKey = 'meta:whatsapp:' + phoneId + ':' + externalMessageId;
  const duplicate = await rest(`${sbUrl}/rest/v1/ujang_social_messages?select=id&owner_id=eq.${encodeURIComponent(ownerId)}&idempotency_key=eq.${encodeURIComponent(idempotencyKey)}&limit=1`, serviceKey);
  if (duplicate.length) return 'DUPLICATE';
  const conversationQuery = `${sbUrl}/rest/v1/ujang_social_conversations?select=id,unread_count&owner_id=eq.${encodeURIComponent(ownerId)}&provider=eq.WHATSAPP&social_account_id=eq.${encodeURIComponent(accountId)}&external_conversation_id=eq.${encodeURIComponent(sender)}&limit=1`;
  const existing = await rest(conversationQuery, serviceKey);
  const now = new Date().toISOString();
  let conversation;
  if (existing.length) {
    const updated = await rest(`${sbUrl}/rest/v1/ujang_social_conversations?id=eq.${encodeURIComponent(existing[0].id)}&owner_id=eq.${encodeURIComponent(ownerId)}`, serviceKey, {
      method: 'PATCH', headers: { Prefer: 'return=representation' },
      body: JSON.stringify({
        contact_name: contactName || sender, last_message_at: now,
        unread_count: Number(existing[0].unread_count || 0) + 1, updated_at: now
      })
    });
    conversation = updated[0] || existing[0];
  } else {
    const created = await rest(`${sbUrl}/rest/v1/ujang_social_conversations`, serviceKey, {
      method: 'POST', headers: { Prefer: 'return=representation' },
      body: JSON.stringify({
        owner_id: ownerId, social_account_id: accountId, provider: 'WHATSAPP',
        external_conversation_id: sender, contact_external_id: sender,
        contact_name: contactName || sender, status: 'OPEN', unread_count: 1,
        last_message_at: now
      })
    });
    conversation = created[0];
  }
  if (!conversation?.id) throw new Error('Failed to resolve WhatsApp conversation');
  const text = String(message.text?.body || '').slice(0, 12000);
  const mediaType = ['image','video','audio','document','sticker'].find(k => message[k]);
  const media = mediaType ? [{ type: mediaType, provider_media_id: String(message[mediaType]?.id || ''), mime_type: String(message[mediaType]?.mime_type || '') }] : [];
  await rest(`${sbUrl}/rest/v1/ujang_social_messages?on_conflict=owner_id,idempotency_key`, serviceKey, {
    method: 'POST',
    headers: { Prefer: 'resolution=ignore-duplicates,return=minimal' },
    body: JSON.stringify({
      owner_id: ownerId, conversation_id: conversation.id, social_account_id: accountId,
      provider: 'WHATSAPP', external_message_id: externalMessageId,
      idempotency_key: idempotencyKey,
      direction: 'INBOUND', actor_type: 'CONTACT', actor_id: sender,
      content: text || (mediaType ? '[' + mediaType.toUpperCase() + ']' : '[Non-text message]'),
      media, delivery_status: 'RECEIVED', provider_event_id: externalMessageId,
      provider_timestamp: Number.isFinite(Number(message.timestamp)) && Number(message.timestamp) > 0 ? new Date(Number(message.timestamp) * 1000).toISOString() : now,
      correlation_id: 'meta-wa:' + externalMessageId
    })
  });
  return 'SAVED';
}
async function updateDeliveryStatus({ sbUrl, serviceKey, ownerId, accountId, status }) {
  const id = String(status.id || '').slice(0, 180);
  const map = { sent:'SENT', delivered:'DELIVERED', read:'READ', failed:'FAILED' };
  const delivery = map[String(status.status || '').toLowerCase()];
  if (!id || !delivery) return;
  await rest(`${sbUrl}/rest/v1/ujang_social_messages?owner_id=eq.${encodeURIComponent(ownerId)}&social_account_id=eq.${encodeURIComponent(accountId)}&provider=eq.WHATSAPP&external_message_id=eq.${encodeURIComponent(id)}`, serviceKey, {
    method: 'PATCH', headers: { Prefer: 'return=minimal' },
    body: JSON.stringify({ delivery_status: delivery, updated_at: new Date().toISOString(), error_code: status.errors?.[0]?.code ? String(status.errors[0].code) : null, error_summary: status.errors?.[0]?.title ? String(status.errors[0].title).slice(0,240) : null })
  });
}

export default async function handler(req, res) {
  if (req.method === 'GET') {
    if (!validTarget()) return json(res, 503, { ok:false, status:'DATABASE_TARGET_NOT_ALLOWED' });
    const serviceKey = String(process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
    const ownerId = String(process.env.UJANG_OWNER_USER_ID || '').trim();
    const sbUrl = String(process.env.SUPABASE_URL || '').trim();
    if (!serviceKey || !ownerId) return json(res, 503, { ok:false, status:'MISSING_CONFIG' });
    const verifyToken = String(process.env.WA_VERIFY_TOKEN || await vaultSecret(sbUrl,serviceKey,ownerId,'SOCIAL_WHATSAPP_VERIFY_TOKEN')).trim();
    const mode = req.query?.['hub.mode'];
    const token = req.query?.['hub.verify_token'];
    const challenge = req.query?.['hub.challenge'];
    if (!verifyToken) return json(res, 503, { ok:false, status:'MISSING_CONFIG', reason:'Webhook Verify Token belum disimpan di Vault.' });
    if (mode === 'subscribe' && token === verifyToken) return res.status(200).send(String(challenge || ''));
    return json(res, 403, { ok:false, status:'FORBIDDEN' });
  }
  if (req.method !== 'POST') return json(res, 405, { ok:false, status:'METHOD_NOT_ALLOWED' });

  if (!validTarget()) return json(res, 503, { ok:false, status:'DATABASE_TARGET_NOT_ALLOWED' });
  const serviceKey = String(process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  const sbUrl = String(process.env.SUPABASE_URL || '').trim();
  const ownerId = String(process.env.UJANG_OWNER_USER_ID || '').trim();
  if (!serviceKey || !ownerId) return json(res, 503, { ok:false, status:'MISSING_CONFIG' });
  const appSecret = String(process.env.META_APP_SECRET || await vaultSecret(sbUrl,serviceKey,ownerId,'SOCIAL_WHATSAPP_APP_SECRET')).trim();
  const raw = await rawPayload(req);
  if (!appSecret || !raw || !verifySignature(req, appSecret, raw)) {
    return json(res, 401, { ok:false, status:'INVALID_WEBHOOK_SIGNATURE' });
  }

  let body = {};
  try { body = JSON.parse(raw.toString('utf8')); }
  catch { return json(res, 400, { ok:false, status:'BAD_REQUEST' }); }

  let saved = 0, statuses = 0, ignored = 0;
  try {
    for (const entry of (Array.isArray(body.entry) ? body.entry : [])) {
      for (const change of (Array.isArray(entry.changes) ? entry.changes : [])) {
        const value = change.value || {};
        const phoneId = String(value.metadata?.phone_number_id || '').slice(0,80);
        if (!phoneId) { ignored++; continue; }
        const account = await findOrCreateAccount(sbUrl, serviceKey, ownerId, phoneId);
        const contacts = new Map((value.contacts || []).map(c => [String(c.wa_id || ''), String(c.profile?.name || '')]));
        for (const message of (value.messages || [])) {
          const result = await saveInboundMessage({
            sbUrl, serviceKey, ownerId, accountId: account.id, phoneId,
            message, contactName: contacts.get(String(message.from || '')) || String(message.from || '')
          });
          if (result === 'SAVED') saved++; else ignored++;
        }
        for (const status of (value.statuses || [])) {
          await updateDeliveryStatus({ sbUrl, serviceKey, ownerId, accountId: account.id, status });
          statuses++;
        }
      }
    }
    return json(res, 200, { ok:true, status:'PROCESSED', inbound_saved:saved, delivery_updates:statuses, ignored });
  } catch (error) {
    return json(res, 503, { ok:false, status:'PROCESSING_FAILED', reason:String(error.message || 'Webhook processing failed').slice(0,240) });
  }
}
