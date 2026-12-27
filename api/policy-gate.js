import crypto from 'node:crypto';
import {
  applyStrictCors,
  verifyOwnerSession,
  checkRuntimeStops,
  safeHashEqual,
  FORBIDDEN_HRD_KAS_REGEX
} from '../lib/ujang/security.js';

const HIGH_RISK_TOOLS = new Set([
  'gmail_draft', 'webhook_call', 'run_js_sandbox', 'click_text', 'input_text',
  'open_app', 'create_repo', 'upsert_file', 'create_task', 'update_task', 'drive_create',
  'github_action', 'manage_skill', 'crm_action', 'handoff_task', 'save_memory', 'request_approval'
]);

const CRITICAL_TOOLS = new Set([
  'run_migration', 'delete_email', 'transfer_ownership', 'modify_owner_identity'
]);

// Permanently retired Android/native device-control surface. Deny for every role,
// including MASTER, before division allowlists or risk classification.
const FORBIDDEN_DEVICE_TOOLS = new Set([
  'device_diagnostic', 'read_screen', 'read_notifications', 'take_screenshot',
  'open_app', 'click_text', 'input_text', 'android_device_control',
  'device_control', 'accessibility_action', 'notification_listener', 'screen_capture'
]);

const ANTI_TAKEOVER_PATTERNS = [
  /ujang_owner_identity/i,
  /transfer.*owner/i,
  /change.*owner_id/i,
  /grant.*owner/i,
  /escalat.*privilege/i,
  FORBIDDEN_HRD_KAS_REGEX
];

const DIVISION_ALLOWED_TOOLS = {
  SALES_CRM: new Set([
    'web_search', 'instagram_market_research', 'browse_url', 'crm_action', 'gmail_list', 'gmail_read',
    'gmail_draft', 'drive_search', 'drive_create', 'drive_read',
    'supabase_query', 'handoff_task', 'update_task', 'save_memory', 'operations_registry', 'marketing_brief', 'isp_outreach_draft', 'lead_pipeline_summary', 'ga4_traffic_summary', 'tiktok_ads_summary', 'crm_prospect_evidence', 'market_intelligence_scan', 'lead_qualification', 'ujang_task_summary',
    'product_catalog_summary', 'upsert_product', 'sync_products'
  ]),
  DEVELOPER: new Set([
    'github_action', 'supabase_query', 'supabase_admin', 'manage_skill',
    'create_agent', 'create_skill', 'queue_dev_goal', 'upsert_product', 'sync_products', 'product_catalog_summary',
    'web_search', 'browse_url', 'drive_search', 'drive_create', 'drive_read',
    'run_js_sandbox', 'handoff_task', 'update_task', 'save_memory'
  ]),
  FINANCE: new Set([
    'crm_action', 'drive_search', 'drive_create', 'drive_read',
    'gmail_list', 'gmail_read', 'supabase_query', 'handoff_task', 'update_task', 'save_memory', 'product_catalog_summary', 'monthly_finance_report'
  ]),
  SECURITY_QA: new Set([
    'supabase_query', 'create_agent', 'create_skill', 'queue_dev_goal', 'product_catalog_summary',
    'web_search', 'browse_url', 'handoff_task', 'update_task', 'save_memory'
  ]),
  RESEARCH_CORE: new Set([
    'web_search', 'instagram_market_research', 'browse_url', 'drive_search', 'drive_create', 'drive_read',
    'save_memory', 'supabase_query', 'handoff_task', 'update_task', 'operations_registry', 'ga4_traffic_summary', 'tiktok_ads_summary', 'crm_prospect_evidence', 'market_intelligence_scan', 'lead_qualification',
    'product_catalog_summary', 'upsert_product', 'sync_products'
  ])
};

function normalizeDivision(rawDivision) {
  const d = String(rawDivision || '').trim().toUpperCase();
  if (!d || d === 'UJANG MASTER' || d === 'UJANG_MASTER' || d === 'OWNER' || d === 'ALL') return 'MASTER';
  if (d.includes('SALES') || d.includes('MARKETING') || d.includes('CRM')) return 'SALES_CRM';
  if (d.includes('DEV') || d.includes('TECH') || d.includes('INFRA')) return 'DEVELOPER';
  if (d.includes('FIN') || d.includes('KEUANGAN')) return 'FINANCE';
  if (d.includes('SEC') || d.includes('QA') || d.includes('AUDIT')) return 'SECURITY_QA';
  if (d.includes('RES') || d.includes('RISET')) return 'RESEARCH_CORE';
  return d;
}

export function computePayloadHash(action, args = {}) {
  const canonical = JSON.stringify({ action: String(action || ''), args: args || {} });
  return crypto.createHash('sha256').update(canonical).digest('hex');
}

const reads = new Set(['connector_status','telegram_inbox_status','supabase_query','web_search','instagram_market_research','gmail_list','gmail_read','drive_search','drive_read','browse_url','operations_registry','marketing_brief','isp_outreach_draft','lead_pipeline_summary','ujang_task_summary','ujang_flow_status','ga4_traffic_summary', 'tiktok_ads_summary', 'crm_prospect_evidence', 'market_intelligence_scan','lead_qualification','monthly_finance_report','product_catalog_summary']);
const AUTONOMOUS_NXA_TOOLS = new Set(['create_agent', 'create_skill', 'queue_dev_goal', 'upsert_product', 'sync_products']);
export function classifyRisk(action, args = {}) {
  const a = String(action || '').trim();
  if (a==='market_intelligence_scan' && args.save!==false) return { risk:'HIGH', requireApproval:true };
  if (CRITICAL_TOOLS.has(a)) return { risk: 'CRITICAL', requireApproval: true };
  if (HIGH_RISK_TOOLS.has(a)) return { risk: 'HIGH', requireApproval: true };
  if (AUTONOMOUS_NXA_TOOLS.has(a)) return { risk: 'MEDIUM', requireApproval: false };
  if (reads.has(a) || (a === 'supabase_admin' && ['status','list_tables'].includes(args.action) && Object.keys(args).length===1)) return { risk: 'LOW', requireApproval: false };
  return { risk: 'UNKNOWN', requireApproval: true };
}

export default async function handler(req, res) {
  const cors = applyStrictCors(req, res, 'POST, OPTIONS');
  if (!cors.ok) {
    return res.status(403).json({ ok: false, allowed: false, status: 'CORS_FORBIDDEN', reason: 'Origin tidak diizinkan.' });
  }
  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'POST') return res.status(405).json({ ok: false, status: 'METHOD_NOT_ALLOWED' });

  const auth = await verifyOwnerSession(req);
  if (!auth.ok) {
    return res.status(auth.status).json({ ok: false, allowed: false, status: auth.code, reason: auth.reason });
  }
  const { user, bearer, sbUrl, sbAnon } = auth;

  let body = {};
  try {
    body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});
  } catch {
    return res.status(400).json({ ok: false, status: 'BAD_REQUEST', reason: 'JSON tidak valid.' });
  }

  if (!body || typeof body !== 'object' || Array.isArray(body) ||
      (body.args !== undefined && (!body.args || typeof body.args !== 'object' || Array.isArray(body.args)))) {
    return res.status(400).json({ok:false,allowed:false,status:'BAD_REQUEST'});
  }
  const action = String(body.action || '').trim();
  const args = body.args || {};
  const agentId = String(body.agent_id || '').trim();
  const division = normalizeDivision(body.division || body.agent_role || '');
  const executionId = String(body.execution_id || ('EX-' + Date.now().toString(36).toUpperCase()));
  const approvalId = String(body.approval_id || '').trim();
  const payloadStr = JSON.stringify({ action, args });
  if (['telegram_prepare_reply','telegram_send_reply'].includes(action))
    return res.status(410).json({ok:false,allowed:false,status:'TELEGRAM_BOT_RETIRED'});
  const payloadHash = computePayloadHash(action, args);
  if (['transfer_ownership','modify_owner_identity'].includes(action.toLowerCase())) {
    return res.status(403).json({ok:false,allowed:false,status:'OWNER_IDENTITY_IMMUTABLE',execution_id:executionId});
  }
  if (action === 'lead_qualification' && (Object.keys(args).some(k=>k!=='product') || !['all','NexaFlow Kasir','NexaFlow Karyawan & HRD'].includes(args.product??'all'))) {
    return res.status(400).json({ok:false,allowed:false,status:'INVALID_ARGUMENTS',execution_id:executionId});
  }

  if (FORBIDDEN_DEVICE_TOOLS.has(action.toLowerCase())) {
    await fetch(`${sbUrl}/rest/v1/ujang_security_events`, {
      method: 'POST',
      headers: { apikey: sbAnon, Authorization: `Bearer ${bearer}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        owner_id: user.id,
        actor: 'POLICY_GATE',
        event_code: 'RETIRED_DEVICE_CONTROL_BLOCKED',
        severity: 'SECURITY_POLICY',
        detail: `[${executionId}] Tool Android/device-control retired: ${action}`
      })
    }).catch(() => {});
    return res.status(403).json({
      ok: false,
      allowed: false,
      status: 'TOOL_REMOVED_FROM_SCOPE',
      execution_id: executionId,
      reason: 'Android/native device-control capability has been permanently removed from UJANG.'
    });
  }

  // 1. Anti-Takeover & APK 1 (HRD/Kas) Isolation Enforcement
  for (const pat of ANTI_TAKEOVER_PATTERNS) {
    if (pat.test(payloadStr)) {
      await fetch(`${sbUrl}/rest/v1/ujang_security_events`, {
        method: 'POST',
        headers: { apikey: sbAnon, Authorization: `Bearer ${bearer}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          owner_id: user.id,
          actor: 'POLICY_GATE',
          event_code: 'ANTI_TAKEOVER_BLOCKED',
          severity: 'SECURITY_INCIDENT',
          detail: `[${executionId}] Percobaan akses/modifikasi terlarang pada action=${action}`
        })
      }).catch(() => {});
      return res.status(403).json({
        ok: false,
        allowed: false,
        status: 'SECURITY_INCIDENT',
        execution_id: executionId,
        reason: 'DIBLOKIR ANTI-TAKEOVER / ISOLASI: Perubahan kepemilikan, eskalasi hak Owner, atau akses tabel Kas/HRD dilarang.'
      });
    }
  }

  // 2. Division Role-Based Access Control (Tahap 5 Agent Integration)
  if (division !== 'MASTER' && !Object.hasOwn(DIVISION_ALLOWED_TOOLS,division)) {
    return res.status(403).json({ok:false,allowed:false,status:'UNKNOWN_DIVISION'});
  }
  if(action==='instagram_market_research'){
    const mode=args.mode||'own',value=args.query;
    const valid=Object.keys(args).every(k=>['mode','query'].includes(k))&&['own','activity','hashtag','business'].includes(mode)&&
      (['own','activity'].includes(mode)?(value===undefined||value===''):
      typeof value==='string'&&(mode==='business'?/^@?[A-Za-z0-9_][A-Za-z0-9_.]{0,29}$/.test(value):/^#?[\p{L}\p{N}_]{1,60}$/u.test(value)));
    if(!valid)return res.status(400).json({ok:false,allowed:false,status:'INVALID_RESEARCH_INPUT',execution_id:executionId});
  }
  if (action === 'telegram_inbox_status' && Object.keys(args).length !== 0) {
    return res.status(400).json({ok:false,allowed:false,status:'INVALID_TELEGRAM_STATUS_ARGUMENTS'});
  }
  if (action === 'supabase_query' && !['ujang_agents','ujang_tasks','ujang_skills','ujang_projects'].includes(args.table)) {
    return res.status(403).json({ok:false,allowed:false,status:'TABLE_NOT_ALLOWED'});
  }
  if (division !== 'MASTER' && DIVISION_ALLOWED_TOOLS[division]) {
    if (!DIVISION_ALLOWED_TOOLS[division].has(action)) {
      await fetch(`${sbUrl}/rest/v1/ujang_audit_logs`, {
        method: 'POST',
        headers: { apikey: sbAnon, Authorization: `Bearer ${bearer}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          owner_id: user.id,
          actor: division,
          event_type: 'DIVISION_POLICY_BLOCKED',
          detail: `[${executionId}] Divisi ${division} ditolak menjalankan tool ${action}`,
          status: 'BLOCKED'
        })
      }).catch(() => {});
      return res.status(403).json({
        ok: false,
        allowed: false,
        status: 'DIVISION_FORBIDDEN',
        division,
        execution_id: executionId,
        reason: `Divisi ${division} tidak memiliki kewenangan untuk menjalankan tool "${action}".`
      });
    }
  }

  // 3. Master STOP + Emergency STOP + Agent STOP Fail-Closed Check
  const stopCheck = await checkRuntimeStops({ sbUrl, sbAnon, bearer, ownerId: user.id, agentId });
  if (!stopCheck.ok) {
    return res.status(stopCheck.status).json({
      ok: false,
      allowed: false,
      status: stopCheck.code,
      execution_id: executionId,
      reason: stopCheck.reason
    });
  }

  // Only verify an interactive Owner session and STOP state. This is not
  // a write grant, delegated capability or substitute for a bound approval.
  if (action === 'owner_core_preflight') {
    const permitted = {
      memory:['record','learn','restore','expire'],
      workflow:['enqueue','claim','finish','retry','factory','draft'],
      skill:['discover','test','approve','activate','reject','run','history','rollback']
    };
    const {resource,operation}=args;
    if (agentId || body.division || body.agent_role || approvalId ||
        typeof resource!=='string' || !Object.hasOwn(permitted,resource) ||
        !permitted[resource].includes(operation) || Object.keys(args).length!==2 ||
        !/^EX-[A-Z0-9-]{3,80}$/.test(String(body.execution_id||''))) {
      return res.status(403).json({ok:false,allowed:false,status:'INVALID_PREFLIGHT'});
    }
    return res.status(200).json({ok:true,allowed:true,resource,operation,
      requireApproval:false,execution_id:executionId,scope:'SESSION_AND_STOP_ONLY'});
  }

  // 4. Risk Evaluation & Bound Single-Use Approval Verification (aligned to live ujang_approvals)
  const { risk, requireApproval } = classifyRisk(action,args);
  if (risk === 'UNKNOWN') return res.status(403).json({ok:false,allowed:false,status:'UNSUPPORTED_ACTION',execution_id:executionId});
  if (!requireApproval) {
    return res.status(200).json({ ok: true, allowed: true, risk, division, requireApproval: false, execution_id: executionId, payload_hash: payloadHash });
  }

  if (!approvalId) {
    return res.status(403).json({
      ok: false,
      allowed: false,
      status: 'WAITING_APPROVAL',
      risk,
      division,
      requireApproval: true,
      execution_id: executionId,
      payload_hash: payloadHash,
      reason: `Aksi risiko ${risk} (${action}) wajib memiliki approval Owner yang terikat pada payload_hash penuh.`
    });
  }

  try {
    const aRes = await fetch(
      `${sbUrl}/rest/v1/ujang_approvals?id=eq.${encodeURIComponent(approvalId)}&owner_id=eq.${encodeURIComponent(user.id)}&limit=1`,
      { headers: { apikey: sbAnon, Authorization: `Bearer ${bearer}` } }
    );
    if (!aRes.ok) {
      return res.status(503).json({ ok: false, allowed: false, status: 'FAILED', reason: 'Gagal memverifikasi approval di database.' });
    }
    const rows = await aRes.json();
    const rec = Array.isArray(rows) ? rows[0] : null;
    if (!rec || rec.status !== 'APPROVED') {
      return res.status(403).json({ ok: false, allowed: false, status: 'FORBIDDEN', reason: 'Approval tidak ditemukan atau belum disetujui Owner.' });
    }
    if (rec.owner_id !== user.id) {
      return res.status(403).json({ ok: false, allowed: false, status: 'FORBIDDEN', reason: 'Owner approval tidak cocok.' });
    }
    if (String(rec.action_type || '').toUpperCase() === 'CONSUMED') {
      return res.status(403).json({ ok: false, allowed: false, status: 'APPROVAL_REPLAY', reason: 'Approval sudah pernah digunakan (single-use anti-replay).' });
    }

    const nowMs = Date.now();
    const expMs = rec.expires_at ? new Date(rec.expires_at).getTime() : (new Date(rec.created_at).getTime() + 15 * 60 * 1000);
    if (!expMs || Number.isNaN(expMs) || nowMs > expMs) {
      return res.status(403).json({ ok: false, allowed: false, status: 'APPROVAL_EXPIRED', reason: 'Approval sudah kedaluwarsa.' });
    }

    if (!safeHashEqual(rec.payload_hash, payloadHash)) {
      return res.status(403).json({
        ok: false,
        allowed: false,
        status: 'PAYLOAD_MISMATCH',
        reason: 'Approval ditolak: full SHA-256 payload_hash tidak cocok dengan aksi yang diminta.'
      });
    }

    // Atomic single-use consume on live ujang_approvals (using action_type='CONSUMED')
    const consumeRes = await fetch(
      `${sbUrl}/rest/v1/ujang_approvals?id=eq.${encodeURIComponent(approvalId)}&owner_id=eq.${encodeURIComponent(user.id)}&status=eq.APPROVED&action_type=neq.CONSUMED`,
      {
        method: 'PATCH',
        headers: {
          apikey: sbAnon,
          Authorization: `Bearer ${bearer}`,
          'Content-Type': 'application/json',
          Prefer: 'return=representation'
        },
        body: JSON.stringify({
          action_type: 'CONSUMED'
        })
      }
    );
    if (!consumeRes.ok) {
      return res.status(503).json({ ok: false, allowed: false, status: 'FAILED', reason: 'Gagal mengunci konsumsi approval (fail-closed).' });
    }
    const consumedRows = await consumeRes.json().catch(() => []);
    if (!Array.isArray(consumedRows) || consumedRows.length !== 1) {
      return res.status(403).json({ ok: false, allowed: false, status: 'APPROVAL_REPLAY', reason: 'Approval sudah dikonsumsi oleh permintaan lain.' });
    }

    return res.status(200).json({
      ok: true,
      allowed: true,
      risk,
      division,
      execution_id: executionId,
      payload_hash: payloadHash,
      approval_id: approvalId,
      consumed: true
    });
  } catch {
    return res.status(503).json({ ok: false, allowed: false, status: 'FAILED', reason: 'Error saat memverifikasi approval.' });
  }
}
