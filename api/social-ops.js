import { applyStrictCors, verifyOwnerSession, checkRuntimeStops } from './_security.js';

const NODE_TYPES = new Set([
  'TRIGGER','SCHEDULE','WEBHOOK','CHAT','AGENT','SOCIAL_CHANNEL','HTTP',
  'DATABASE','IF','SWITCH','FILTER','MERGE','LOOP','WAIT','OWNER_APPROVAL',
  'QA','OUTPUT'
]);
const MAX_NODES = 80;
const MAX_EDGES = 160;
const MAX_DEFINITION_BYTES = 100 * 1024;

function send(res, status, payload) { return res.status(status).json(payload); }
function parseBody(req) {
  if (typeof req.body === 'string') return JSON.parse(req.body || '{}');
  return req.body || {};
}
function safeText(value, max = 240) {
  return String(value ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max);
}
function containsCredential(value, depth = 0) {
  if (depth > 8 || value == null) return false;
  if (Array.isArray(value)) return value.some(v => containsCredential(v, depth + 1));
  if (typeof value !== 'object') return false;
  for (const [key, child] of Object.entries(value)) {
    if (/(?:^|_)(?:api_?key|access_?token|refresh_?token|client_?secret|password|authorization|bearer|secret)(?:$|_)/i.test(key)) return true;
    if (containsCredential(child, depth + 1)) return true;
  }
  return false;
}
export function validateDefinition(definition) {
  if (!definition || typeof definition !== 'object' || Array.isArray(definition)) return 'Workflow definition harus berupa objek.';
  const nodes = definition.nodes;
  const edges = definition.edges;
  if (!Array.isArray(nodes) || !Array.isArray(edges)) return 'Workflow wajib memiliki nodes dan edges berbentuk array.';
  if (nodes.length < 1 || nodes.length > MAX_NODES || edges.length > MAX_EDGES) return 'Jumlah node/edge melewati batas.';
  if (Buffer.byteLength(JSON.stringify(definition), 'utf8') > MAX_DEFINITION_BYTES) return 'Workflow terlalu besar.';
  if (containsCredential(definition)) return 'Workflow hanya boleh menyimpan referensi kredensial, bukan nilai secret/token.';
  const ids = new Set();
  for (const node of nodes) {
    if (!node || typeof node !== 'object' || Array.isArray(node)) return 'Format node tidak valid.';
    const id = safeText(node.id, 80);
    const type = safeText(node.type, 40).toUpperCase();
    if (!id || ids.has(id) || !NODE_TYPES.has(type)) return 'ID node duplikat atau tipe node tidak didukung.';
    ids.add(id);
    if (node.config != null && (typeof node.config !== 'object' || Array.isArray(node.config))) return 'Konfigurasi node harus berupa objek.';
  }
  const adjacency = new Map([...ids].map(id => [id, []]));
  const edgeKeys = new Set();
  for (const edge of edges) {
    const from = safeText(edge?.from, 80);
    const to = safeText(edge?.to, 80);
    if (!ids.has(from) || !ids.has(to) || from === to) return 'Edge mengarah ke node yang tidak ada atau self-loop.';
    const key = from + '->' + to;
    if (edgeKeys.has(key)) return 'Edge duplikat tidak diperbolehkan.';
    edgeKeys.add(key);
    adjacency.get(from).push(to);
  }
  // Reject graph cycles in v1. A LOOP node must express bounded iteration in its config,
  // not by creating an unbounded back-edge in the graph.
  const visiting = new Set(), visited = new Set();
  function visit(id) {
    if (visiting.has(id)) return false;
    if (visited.has(id)) return true;
    visiting.add(id);
    for (const next of adjacency.get(id) || []) if (!visit(next)) return false;
    visiting.delete(id);
    visited.add(id);
    return true;
  }
  for (const id of ids) if (!visit(id)) return 'Workflow memiliki siklus edge; gunakan node LOOP dengan batas iterasi.';
  return null;
}
function restHeaders(sbAnon, bearer, extra = {}) {
  return { apikey: sbAnon, Authorization: 'Bearer ' + bearer, 'Content-Type': 'application/json', ...extra };
}
async function readRows(url, headers) {
  const response = await fetch(url, { headers });
  const data = await response.json().catch(() => []);
  if (!response.ok) throw new Error(data?.message || 'Gagal membaca data UJANG.');
  return Array.isArray(data) ? data : [];
}

export default async function handler(req, res) {
  const cors = applyStrictCors(req, res, 'GET, POST, OPTIONS');
  if (!cors.ok) return send(res, 403, { ok: false, status: 'CORS_FORBIDDEN' });
  if (req.method === 'OPTIONS') return res.status(200).end();
  if (!['GET','POST'].includes(req.method)) return send(res, 405, { ok: false, status: 'METHOD_NOT_ALLOWED' });

  const auth = await verifyOwnerSession(req);
  if (!auth.ok) return send(res, auth.status, { ok: false, status: auth.code, reason: auth.reason });
  const { user, bearer, sbUrl, sbAnon } = auth;
  let body = {};
  try { body = req.method === 'POST' ? parseBody(req) : (req.query || {}); }
  catch { return send(res, 400, { ok: false, status: 'BAD_REQUEST' }); }
  const action = safeText(body.action || 'accounts', 60);
  const ownerFilter = 'owner_id=eq.' + encodeURIComponent(user.id);
  const headers = restHeaders(sbAnon, bearer);

  try {
    if (req.method === 'GET') {
      const specs = {
        accounts: ['ujang_social_accounts','id,provider,external_account_id,account_name,connection_status,granted_scopes,capabilities,webhook_status,last_tested_at,last_success_at,token_expires_at,created_at,updated_at','updated_at.desc'],
        conversations: ['ujang_social_conversations','id,social_account_id,provider,external_conversation_id,contact_external_id,contact_name,subject,status,unread_count,assigned_agent_id,assigned_to,last_message_at,metadata,created_at,updated_at','last_message_at.desc.nullslast'],
        agent_events: ['ujang_agent_events','id,task_id,agent_id,workflow_run_id,node_run_id,correlation_id,event_key,event_type,actor_type,actor_id,summary,evidence_url,duration_ms,metadata,occurred_at','occurred_at.desc'],
        workflows: ['ujang_workflow_definitions','id,name,description,status,definition,current_version,created_at,updated_at','updated_at.desc'],
        workflow_runs: ['ujang_workflow_runs','id,workflow_id,workflow_version,task_id,correlation_id,trigger_type,status,input,output,error_summary,started_at,finished_at,created_at','created_at.desc']
      };
      if (action === 'messages') {
        const conversationId = safeText(body.conversation_id, 80);
        if (!conversationId) return send(res, 400, { ok: false, status: 'MISSING_CONVERSATION_ID' });
        const rows = await readRows(`${sbUrl}/rest/v1/ujang_social_messages?select=id,conversation_id,provider,external_message_id,idempotency_key,direction,actor_type,actor_id,content,media,delivery_status,provider_event_id,task_id,workflow_run_id,correlation_id,error_code,error_summary,provider_timestamp,created_at,updated_at&${ownerFilter}&conversation_id=eq.${encodeURIComponent(conversationId)}&order=created_at.asc&limit=500`, headers);
        return send(res, 200, { ok: true, status: 'VERIFIED', messages: rows });
      }
      if (action === 'workflow_node_runs') {
        const runId = safeText(body.workflow_run_id, 80);
        if (!runId) return send(res, 400, { ok: false, status: 'MISSING_WORKFLOW_RUN_ID' });
        const rows = await readRows(`${sbUrl}/rest/v1/ujang_workflow_node_runs?select=id,workflow_run_id,node_id,node_type,status,input_summary,output_summary,error_summary,attempt,started_at,finished_at,created_at&${ownerFilter}&workflow_run_id=eq.${encodeURIComponent(runId)}&order=created_at.asc&limit=500`, headers);
        return send(res, 200, { ok: true, status: 'VERIFIED', node_runs: rows });
      }
      const spec = specs[action];
      if (!spec) return send(res, 400, { ok: false, status: 'UNKNOWN_ACTION' });
      const [table, columns, order] = spec;
      const rows = await readRows(`${sbUrl}/rest/v1/${table}?select=${columns}&${ownerFilter}&order=${order}&limit=200`, headers);
      return send(res, 200, { ok: true, status: 'VERIFIED', [action]: rows });
    }

    const stop = await checkRuntimeStops({ sbUrl, sbAnon, bearer, ownerId: user.id });
    if (!stop.ok) return send(res, stop.status, { ok: false, status: stop.code, reason: stop.reason });
    if (action === 'save_workflow_draft') {
      const name = safeText(body.name, 120);
      const description = safeText(body.description, 500);
      const definition = body.definition;
      const validation = validateDefinition(definition);
      if (!name || validation) return send(res, 400, { ok: false, status: 'INVALID_WORKFLOW', reason: validation || 'Nama workflow wajib diisi.' });
      const workflowId = safeText(body.workflow_id, 80);
      let saved;
      if (workflowId) {
        const existing = await readRows(`${sbUrl}/rest/v1/ujang_workflow_definitions?select=id,current_version&id=eq.${encodeURIComponent(workflowId)}&${ownerFilter}&limit=1`, headers);
        if (existing.length !== 1) return send(res, 404, { ok: false, status: 'WORKFLOW_NOT_FOUND', reason: 'Workflow tidak ditemukan untuk Owner ini.' });
        const nextVersion = Number(existing[0].current_version || 1) + 1;
        const update = await fetch(`${sbUrl}/rest/v1/ujang_workflow_definitions?id=eq.${encodeURIComponent(workflowId)}&${ownerFilter}`, {
          method: 'PATCH',
          headers: restHeaders(sbAnon, bearer, { Prefer: 'return=representation' }),
          body: JSON.stringify({ name, description, definition, status: 'DRAFT', current_version: nextVersion, updated_at: new Date().toISOString(), updated_by: user.id })
        });
        const rows = await update.json().catch(() => []);
        if (!update.ok || !Array.isArray(rows) || rows.length !== 1) return send(res, 503, { ok: false, status: 'SAVE_FAILED', reason: rows?.message || 'Gagal memperbarui workflow draft.' });
        saved = rows[0];
      } else {
        const create = await fetch(`${sbUrl}/rest/v1/ujang_workflow_definitions`, {
          method: 'POST',
          headers: restHeaders(sbAnon, bearer, { Prefer: 'return=representation' }),
          body: JSON.stringify({ owner_id: user.id, name, description, definition, status: 'DRAFT', current_version: 1, created_by: user.id, updated_by: user.id })
        });
        const rows = await create.json().catch(() => []);
        if (!create.ok || !Array.isArray(rows) || rows.length !== 1) return send(res, 503, { ok: false, status: 'SAVE_FAILED', reason: rows?.message || 'Gagal membuat workflow draft.' });
        saved = rows[0];
      }
      const version = Number(saved.current_version || 1);
      const snapshot = await fetch(`${sbUrl}/rest/v1/ujang_workflow_versions`, {
        method: 'POST',
        headers: restHeaders(sbAnon, bearer, { Prefer: 'return=minimal' }),
        body: JSON.stringify({ owner_id: user.id, workflow_id: saved.id, version, definition, change_summary: safeText(body.change_summary || 'Draft saved from visual editor', 240), created_by: user.id })
      });
      if (!snapshot.ok) return send(res, 503, { ok: false, status: 'VERSION_SNAPSHOT_FAILED', workflow_id: saved.id, reason: 'Draft tersimpan tetapi snapshot versi gagal; jangan aktifkan workflow.' });
      return send(res, 200, { ok: true, status: 'DRAFT_SAVED', workflow: saved });
    }
    if (action === 'send_social_message' || action === 'activate_workflow' || action === 'run_workflow') {
      return send(res, 501, { ok: false, status: 'NOT_IMPLEMENTED', reason: 'Aksi ini sengaja dikunci sampai provider adapter, approval, executor, idempotency, dan QA end-to-end tersedia.' });
    }
    return send(res, 400, { ok: false, status: 'UNKNOWN_ACTION' });
  } catch (error) {
    return send(res, 503, { ok: false, status: 'FAILED', reason: safeText(error?.message || 'UJANG Social Ops error', 300) });
  }
}
