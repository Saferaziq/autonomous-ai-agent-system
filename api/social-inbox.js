import { applyStrictCors, verifyOwnerSession } from '../lib/ujang/security.js';

const ACTIONS = Object.freeze({
  telegram_messages: {
    table: 'ujang_telegram_events',
    select: 'bot_id,update_id,text,private_chat_id,created_at',
    order: 'created_at.desc'
  },
  telegram_replies: {
    table: 'ujang_telegram_replies',
    select: 'bot_id,inbound_update_id,body,status,created_at,telegram_message_id',
    order: 'created_at.desc'
  },
  accounts: {
    table: 'ujang_social_accounts',
    select: 'id,provider,external_account_id,display_name,status,granted_scopes,capabilities,token_expires_at,last_tested_at,last_webhook_at,metadata,created_at,updated_at',
    order: 'updated_at.desc'
  },
  conversations: {
    table: 'ujang_social_conversations',
    select: 'id,social_account_id,provider,external_conversation_id,contact_external_id,contact_name,status,unread_count,last_message_at,last_message_preview,assigned_agent_id,metadata,created_at,updated_at',
    order: 'last_message_at.desc.nullslast'
  },
  messages: {
    table: 'ujang_social_messages',
    select: 'id,conversation_id,provider,external_message_id,direction,actor_type,actor_id,message_type,body,media,delivery_status,sent_at,delivered_at,read_at,failure_code,metadata,created_at',
    order: 'created_at.asc'
  },
  events: {
    table: 'ujang_social_events',
    select: 'id,provider,social_account_id,external_event_id,event_type,processing_status,conversation_id,message_id,correlation_id,error_code,received_at,processed_at',
    order: 'received_at.desc'
  },
  agent_trace: {
    table: 'ujang_agent_execution_events',
    select: 'id,task_id,agent_id,workflow_run_id,node_run_id,correlation_id,event_type,status,summary,evidence_url,safe_metadata,occurred_at',
    order: 'occurred_at.asc'
  },
  workflow_runs: {
    table: 'ujang_workflow_runs',
    select: 'id,workflow_id,workflow_version,task_id,correlation_id,trigger_type,status,started_at,finished_at,error_code,summary,created_at',
    order: 'created_at.desc'
  },
  node_runs: {
    table: 'ujang_workflow_node_runs',
    select: 'id,workflow_run_id,node_id,node_type,execution_order,status,input_summary,output_summary,evidence_url,error_code,started_at,finished_at,created_at',
    order: 'execution_order.asc'
  }
});

function safeLimit(value) {
  const n = Number.parseInt(String(value || '50'), 10);
  return Number.isFinite(n) ? Math.max(1, Math.min(100, n)) : 50;
}

function addFilter(params, key, value) {
  const v = String(value || '').trim();
  if (v && /^[a-zA-Z0-9_-]{1,128}$/.test(v)) params.set(key, `eq.${v}`);
}

export default async function handler(req, res) {
  const cors = applyStrictCors(req, res, 'GET, POST, OPTIONS');
  if (!cors.ok) return res.status(403).json({ ok: false, status: 'CORS_FORBIDDEN' });
  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method === 'POST' && req.query?.action === 'telegram_account') {
    const {telegramAccountApi}=await import('../lib/ujang/telegram-account-api.js');
    return telegramAccountApi(req,res);
  }
  if (req.method !== 'GET') return res.status(405).json({ ok: false, status: 'METHOD_NOT_ALLOWED' });

  const auth = await verifyOwnerSession(req);
  if (!auth.ok) return res.status(auth.status).json({ ok: false, status: auth.code, reason: auth.reason });
  const { user, bearer, sbUrl, sbAnon } = auth;
  const action = String(req.query?.action || 'conversations');
  if (action === 'whatsapp_webhook_status') {
    res.setHeader('Cache-Control', 'no-store');
    // Readiness only. A successful provider delivery must still be observed in the inbox.
    const configured = Boolean(process.env.SUPABASE_URL?.trim() &&
      process.env.SUPABASE_SERVICE_ROLE_KEY?.trim() && process.env.UJANG_OWNER_USER_ID?.trim());
    return res.status(200).json({ ok: true, status: configured ? 'UNVERIFIED' : 'NOT_CONFIGURED' });
  }
  if (action === 'telegram_inbox_status') {
    const headers = {apikey:sbAnon, Authorization:'Bearer ' + bearer};
    const latest = async (table, select) => {
      const params = new URLSearchParams({select,owner_id:'eq.' + user.id,order:'created_at.desc',limit:'1'});
      const response = await fetch(`${sbUrl}/rest/v1/${table}?${params}`, {
        headers, redirect:'error', signal:AbortSignal.timeout(8000)
      });
      if (!response.ok) throw new Error('STATUS_READ_FAILED');
      const rows = await response.json();
      if (!Array.isArray(rows)) throw new Error('STATUS_READ_FAILED');
      return rows[0] ?? null;
    };
    try {
      const [incoming,reply] = await Promise.all([
        latest('ujang_telegram_events','created_at'),
        latest('ujang_telegram_replies','created_at,status')
      ]);
      return res.status(200).json({ok:true,status:'READ_ONLY',scope:'UJANG_TELEGRAM_ACTIVITY',
        latest_inbound_at:incoming?.created_at ?? null,
        latest_dashboard_reply_at:reply?.created_at ?? null,
        latest_dashboard_reply_status:reply?.status ?? null
      });
    } catch {
      return res.status(503).json({ok:false,status:'TELEGRAM_STATUS_READ_FAILED'});
    }
  }
  if (!Object.hasOwn(ACTIONS, action)) return res.status(400).json({ ok: false, status: 'UNKNOWN_ACTION' });
  const spec = ACTIONS[action];

  const params = new URLSearchParams({
    select: spec.select,
    owner_id: `eq.${user.id}`,
    order: spec.order,
    limit: String(safeLimit(req.query?.limit))
  });
  if (action === 'messages') addFilter(params, 'conversation_id', req.query?.conversation_id);
  if (action === 'node_runs') addFilter(params, 'workflow_run_id', req.query?.workflow_run_id);
  if (action === 'agent_trace') addFilter(params, 'correlation_id', req.query?.correlation_id);
  if (action === 'conversations') addFilter(params, 'social_account_id', req.query?.social_account_id);
  if (['events','conversations','messages'].includes(action) && req.query?.provider !== undefined) {
    if (!/^[A-Z0-9_]{1,64}$/i.test(String(req.query.provider)) || typeof req.query.provider !== 'string')
      return res.status(400).json({ok:false,status:'INVALID_PROVIDER'});
    params.set('provider','eq.'+req.query.provider.toUpperCase());
  }

  try {
    const response = await fetch(`${sbUrl}/rest/v1/${spec.table}?${params.toString()}`, {
      method: 'GET',
      headers: { apikey: sbAnon, Authorization: `Bearer ${bearer}` },
      redirect: 'error',
      signal: AbortSignal.timeout(8000)
    });
    const rows = await response.json().catch(() => null);
    if (!response.ok) {
      return res.status(response.status === 401 || response.status === 403 ? response.status : 503)
        .json({ ok: false, status: 'READ_FAILED', reason: rows?.message || 'Data UJANG belum tersedia. Periksa migration dan izin akses.' });
    }
    if (!Array.isArray(rows)) return res.status(503).json({ok:false,status:'INVALID_INBOX_RESPONSE'});
    return res.status(200).json({ ok: true, status: 'READ_ONLY', action, count: rows.length, rows });
  } catch {
    return res.status(503).json({ ok: false, status: 'UNAVAILABLE', reason: 'Layanan Social Inbox UJANG tidak dapat dijangkau.' });
  }
}
