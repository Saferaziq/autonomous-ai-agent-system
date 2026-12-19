import { createHash } from 'node:crypto';

const ALLOWED_DELETE_TABLES = new Set(['ujang_tasks', 'ujang_workflows', 'ujang_approvals']);

export async function cancelTask({ taskId, ownerId, ownerRest, writeAuditLog, sbUrl, sbAnon, bearer }) {
  const id = String(taskId || '').trim();
  if (!id) return { statusCode: 400, body: { ok: false, status: 'FAILED', reason: 'taskId wajib diisi' } };

  const ownerFilter = `id=eq.${encodeURIComponent(id)}&owner_id=eq.${encodeURIComponent(ownerId)}`;
  const update = await ownerRest({
    sbUrl, sbAnon, bearer, table: 'ujang_tasks', query: ownerFilter,
    method: 'PATCH', prefer: 'return=representation',
    body: { status: 'FAILED', verification_note: 'Dibatalkan oleh Owner', locked_by: null, lease_expires_at: null }
  });
  if (!update.ok) return { statusCode: update.status, body: { ok: false, status: 'FAILED', reason: update.data?.message || 'Gagal membatalkan task' } };
  if (!Array.isArray(update.data) || update.data.length !== 1) {
    return { statusCode: 404, body: { ok: false, status: 'NOT_FOUND', reason: 'Task tidak ditemukan untuk akun Owner ini.' } };
  }

  let approvals = { ok: false };
  try {
    approvals = await ownerRest({
      sbUrl, sbAnon, bearer, table: 'ujang_approvals',
      query: `task_id=eq.${encodeURIComponent(id)}&owner_id=eq.${encodeURIComponent(ownerId)}&status=eq.WAITING%20APPROVAL`,
      method: 'PATCH', prefer: 'return=minimal', body: { status: 'REJECTED' }
    });
  } catch (error) {
    approvals = { ok: false, error: error.message };
  }
  let audit = { ok: false };
  try {
    audit = await writeAuditLog({
      sbUrl, sbAnon, bearer, ownerId, eventType: 'RUNTIME_TASK_CANCEL',
      detail: `Task ${id} dibatalkan Owner`, status: 'EXECUTED'
    });
  } catch (error) {
    audit = { ok: false, error: error.message };
  }
  const fullyRecorded = approvals.ok && audit.ok;
  return {
    statusCode: fullyRecorded ? 200 : 207,
    body: {
      ok: true,
      status: fullyRecorded ? 'EXECUTED' : 'PARTIAL',
      taskId: id,
      approvalsUpdated: approvals.ok,
      auditRecorded: audit.ok,
      reason: fullyRecorded ? undefined : 'Task dibatalkan, tetapi pembaruan approval atau audit belum terkonfirmasi.'
    }
  };
}

export async function deleteRecord({ table, recordId, ownerId, ownerRest, ownerRpc, taskDeleteRpcEnabled = false, writeAuditLog, sbUrl, sbAnon, bearer }) {
  const target = String(table || '').trim();
  const id = String(recordId || '').trim();
  if (!ALLOWED_DELETE_TABLES.has(target)) {
    return { statusCode: 403, body: { ok: false, status: 'FORBIDDEN', reason: 'Tabel tidak diizinkan untuk delete_record: ' + target } };
  }
  if (!id) return { statusCode: 400, body: { ok: false, status: 'FAILED', reason: 'id wajib diisi' } };

  const ownerFilter = `id=eq.${encodeURIComponent(id)}&owner_id=eq.${encodeURIComponent(ownerId)}`;
  if (target === 'ujang_tasks') {
    // Keep this disabled until the reviewed SQL artifact is deliberately deployed
    // and the runtime environment flag is explicitly enabled.
    if (taskDeleteRpcEnabled !== true || typeof ownerRpc !== 'function') {
      return {
        statusCode: 409,
        body: {
          ok: false, status: 'TRANSACTION_REQUIRED',
          reason: 'RPC penghapusan task belum diaktifkan setelah deployment dan persetujuan Owner.'
        }
      };
    }

    let rpc;
    try {
      rpc = await ownerRpc({
        sbUrl, sbAnon, bearer,
        functionName: 'ujang_delete_task_transactional',
        body: { p_task_id: id }
      });
    } catch (error) {
      return { statusCode: 503, body: { ok: false, status: 'FAILED', reason: error.message || 'RPC task delete gagal.' } };
    }
    if (!rpc?.ok) {
      return {
        statusCode: 503,
        body: { ok: false, status: 'FAILED', reason: rpc?.data?.message || 'RPC belum tersedia atau ditolak database.' }
      };
    }

    const outcome = rpc.data || {};
    if (outcome.status === 'NOT_FOUND') {
      return { statusCode: 404, body: { ok: false, status: 'NOT_FOUND', reason: 'Task tidak ditemukan untuk akun Owner ini.' } };
    }
    if (outcome.status === 'OWNER_REQUIRED' || outcome.status === 'STOP_OR_UNKNOWN') {
      return { statusCode: 403, body: { ok: false, status: 'BLOCKED', reason: 'Sesi Owner atau status STOP tidak mengizinkan penghapusan.' } };
    }
    if (outcome.status === 'BLOCKED_REFERENCED_TASK') {
      return { statusCode: 409, body: { ok: false, status: 'BLOCKED', reason: 'Task masih terhubung ke bukti riset, repo, atau commit.' } };
    }
    if (outcome.status === 'BLOCKED_CHILD_TASKS') {
      return { statusCode: 409, body: { ok: false, status: 'BLOCKED', reason: 'Task masih memiliki task anak; selesaikan atau pindahkan relasinya terlebih dahulu.' } };
    }
    if (outcome.status === 'BLOCKED_ACTIVE_LEASE') {
      return { statusCode: 409, body: { ok: false, status: 'BLOCKED', reason: 'Task masih dikunci worker atau masa lease belum berakhir.' } };
    }
    if (outcome.status !== 'DELETED' || String(outcome.task_id || '').toLowerCase() !== id.toLowerCase() || outcome.audit_recorded !== true) {
      return { statusCode: 502, body: { ok: false, status: 'UNCONFIRMED', reason: 'RPC tidak mengembalikan bukti penghapusan dan audit yang lengkap.' } };
    }

    return {
      statusCode: 200,
      body: {
        ok: true, status: 'EXECUTED', table: target, id,
        approvalsDeleted: Number(outcome.approvals_deleted || 0),
        auditRecorded: true,
        transaction: 'ujang_delete_task_transactional'
      }
    };
  }

  const deleted = await ownerRest({
    sbUrl, sbAnon, bearer, table: target, query: ownerFilter,
    method: 'DELETE', prefer: 'return=representation'
  });
  if (!deleted.ok) return { statusCode: deleted.status, body: { ok: false, status: 'FAILED', reason: deleted.data?.message || 'Gagal menghapus record' } };
  if (!Array.isArray(deleted.data) || deleted.data.length !== 1) {
    return { statusCode: 404, body: { ok: false, status: 'NOT_FOUND', reason: 'Record tidak ditemukan untuk akun Owner ini.' } };
  }

  let audit = { ok: false };
  try {
    audit = await writeAuditLog({
      sbUrl, sbAnon, bearer, ownerId, eventType: 'RUNTIME_DELETE',
      detail: `Hapus ${target}:${id}`, status: 'EXECUTED'
    });
  } catch (error) {
    audit = { ok: false, error: error.message };
  }
  return {
    statusCode: audit.ok ? 200 : 207,
    body: {
      ok: true, status: audit.ok ? 'EXECUTED' : 'PARTIAL',
      table: target, id, auditRecorded: audit.ok,
      reason: audit.ok ? undefined : 'Record terhapus, tetapi pencatatan audit belum terkonfirmasi.'
    }
  };
}

const ISOLATED_DOMAIN_GUARD = /(?:^|[^a-z0-9])(?:kas(?:ir)?|pos|hrd|asnet|addr|reimbursement|payslips?|employees|leave[\s._-]+requests|technician[\s._-]+assets|(?:pt[\s._-]+)?adi[\s._-]+sanggoro)(?=$|[^a-z0-9])/i;
const PRODUCT_OFFER_BLOCKED_GUARD = /(?:^|[^a-z0-9])(?:asnet|addr|kas_entries|hrd_settings|payslips?|employees|leave[\s._-]+requests|technician[\s._-]+assets|(?:pt[\s._-]+)?adi[\s._-]+sanggoro)(?=$|[^a-z0-9])/i;

function makeSafeCode(prefix, rawName) {
  const slug = String(rawName || '')
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 32);
  const rand = Math.random().toString(36).slice(2, 6).toUpperCase();
  return `${prefix}_${slug || 'AUTO'}_${rand}`;
}

function hasIsolatedDomainText(...values) {
  return values.some(v => ISOLATED_DOMAIN_GUARD.test(String(v || '')));
}

function hasBlockedProductOfferText(...values) {
  return values.some(v => PRODUCT_OFFER_BLOCKED_GUARD.test(String(v || '')));
}

export async function createAgent({ payload = {}, ownerId, ownerRest, writeAuditLog, sbUrl, sbAnon, bearer }) {
  const name = String(payload.name || '').trim().slice(0, 120);
  const role = String(payload.role || 'SECURITY_QA').trim().slice(0, 80);
  const description = String(payload.description || '').trim().slice(0, 500);
  const category = String(payload.category || 'AUTONOMOUS').trim().slice(0, 60);
  const permissionsScope = String(payload.permissions_scope || 'OWNER_SCOPED').trim().slice(0, 80);
  const agentCode = String(payload.agent_code || makeSafeCode('AGT', name)).trim().slice(0, 64);

  if (!name) return { statusCode: 400, body: { ok: false, status: 'FAILED', reason: 'name agen wajib diisi.' } };
  if (hasIsolatedDomainText(name, role, description, category, permissionsScope, agentCode)) {
    return { statusCode: 403, body: { ok: false, status: 'BLOCKED', reason: 'Domain terisolasi (Kas/HRD/ASNET/ADDR/Adi Sanggoro) dilarang.' } };
  }

  const inserted = await ownerRest({
    sbUrl, sbAnon, bearer, table: 'ujang_agents', method: 'POST', prefer: 'return=representation',
    body: {
      owner_id: ownerId,
      agent_code: agentCode,
      name,
      role,
      status: 'STANDBY',
      permissions_scope: permissionsScope,
      description: description || null,
      category,
      model_name: String(payload.model_name || 'gemini-2.5-flash').trim().slice(0, 80),
      spent_usd: 0,
      tokens_used: 0,
      error_count: 0
    }
  });
  if (inserted.data?.code === '23505') return { statusCode: 409, body: { ok: false, status: 'FAILED', error_code: 'REGISTRY_DUPLICATE', reason: 'Nama atau kode agen sudah terdaftar.' } };
  if (!inserted.ok) return { statusCode: inserted.status, body: { ok: false, status: 'FAILED', reason: inserted.data?.message || 'Gagal membuat agen.' } };
  const agent = Array.isArray(inserted.data) ? inserted.data[0] : inserted.data;

  let audit = { ok: false };
  try {
    audit = await writeAuditLog({
      sbUrl, sbAnon, bearer, ownerId, eventType: 'RUNTIME_CREATE_AGENT',
      detail: `Agen dibuat: ${agentCode} (${name} / ${role})`, status: 'EXECUTED'
    });
  } catch (error) {
    audit = { ok: false, error: error.message };
  }
  return {
    statusCode: audit.ok ? 200 : 207,
    body: { ok: true, status: audit.ok ? 'VERIFIED' : 'PARTIAL', agent, auditRecorded: audit.ok }
  };
}

export async function createSkill({ payload = {}, ownerId, ownerRest, writeAuditLog, sbUrl, sbAnon, bearer }) {
  const name = String(payload.name || '').trim().slice(0, 120);
  const category = String(payload.category || 'SECURITY_QA').trim().slice(0, 60);
  const description = String(payload.description || '').trim().slice(0, 500);
  const skillCode = String(payload.skill_code || makeSafeCode('SKL', name)).trim().slice(0, 64);
  const riskLevel = ['LOW', 'MEDIUM', 'HIGH'].includes(String(payload.risk_level || '').toUpperCase())
    ? String(payload.risk_level).toUpperCase() : 'LOW';

  if (!name) return { statusCode: 400, body: { ok: false, status: 'FAILED', reason: 'name skill wajib diisi.' } };
  if (hasIsolatedDomainText(name, category, description, skillCode)) {
    return { statusCode: 403, body: { ok: false, status: 'BLOCKED', reason: 'Domain terisolasi (Kas/HRD/ASNET/ADDR/Adi Sanggoro) dilarang.' } };
  }

  const inserted = await ownerRest({
    sbUrl, sbAnon, bearer, table: 'ujang_skills', method: 'POST', prefer: 'return=representation',
    body: {
      owner_id: ownerId,
      skill_code: skillCode,
      name,
      category,
      version: String(payload.version || '1.0.0').trim().slice(0, 32),
      status: 'DRAFT',
      risk_level: riskLevel,
      description: description || null
    }
  });
  if (inserted.data?.code === '23505') return { statusCode: 409, body: { ok: false, status: 'FAILED', error_code: 'REGISTRY_DUPLICATE', reason: 'Nama atau kode skill sudah terdaftar.' } };
  if (!inserted.ok) return { statusCode: inserted.status, body: { ok: false, status: 'FAILED', reason: inserted.data?.message || 'Gagal membuat skill.' } };
  const skill = Array.isArray(inserted.data) ? inserted.data[0] : inserted.data;

  let audit = { ok: false };
  try {
    audit = await writeAuditLog({
      sbUrl, sbAnon, bearer, ownerId, eventType: 'RUNTIME_CREATE_SKILL',
      detail: `Skill dibuat: ${skillCode} (${name} / ${category})`, status: 'EXECUTED'
    });
  } catch (error) {
    audit = { ok: false, error: error.message };
  }
  return {
    statusCode: audit.ok ? 200 : 207,
    body: { ok: true, status: audit.ok ? 'VERIFIED' : 'PARTIAL', skill, auditRecorded: audit.ok }
  };
}

const DEV_GOAL_CHECKS = new Set(['python-test', 'node --test tests/*.test.mjs']);
const DEV_GOAL_STATUSES = new Set(['QUEUED', 'RUNNING', 'READY_REVIEW', 'MERGED', 'COMPLETED', 'FAILED']);
const DEV_GOAL_UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

function devGoalId(ownerId, goal, checks, retryOf) {
  const hex = createHash('sha256')
    .update(JSON.stringify(['nxa-dev-goal-v1', ownerId, goal, checks, retryOf]))
    .digest('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-8${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

export async function queueDevGoal({ payload = {}, ownerId, ownerRest, writeAuditLog, sbUrl, sbAnon, bearer }) {
  const fail = (statusCode, status, reason) => ({ statusCode, body: { ok: false, status, reason } });
  const context = { sbUrl, sbAnon, bearer, table: 'nxa_dev_goals' };
  const getRow = async (id) => {
    const query = new URLSearchParams({
      select: 'id,owner_id,goal,checks,status,created_at',
      id: 'eq.' + id,
      owner_id: 'eq.' + ownerId,
      limit: '1'
    });
    const response = await ownerRest({ ...context, query: query.toString() });
    return response.ok && Array.isArray(response.data) && response.data.length === 1 ? response.data[0] : null;
  };

  const retryOf = payload.retry_of ?? '';
  let goal = typeof payload.goal === 'string' ? payload.goal.trim() : '';
  let requestedChecks = payload.checks ?? ['python-test'];
  if (retryOf !== '') {
    if (typeof retryOf !== 'string' || !DEV_GOAL_UUID.test(retryOf)) {
      return fail(400, 'INVALID_RETRY', 'ID goal asal tidak valid.');
    }
    const original = await getRow(retryOf);
    if (!original || original.id !== retryOf || original.owner_id !== ownerId || original.status !== 'FAILED') {
      return fail(409, 'RETRY_UNAVAILABLE', 'Goal asal yang gagal belum terverifikasi.');
    }
    goal = typeof original.goal === 'string' ? original.goal.trim() : '';
    requestedChecks = original.checks;
  }
  if (!goal || goal.length > 4000) {
    return fail(400, 'INVALID_GOAL', 'Goal wajib diisi dengan maksimal 4.000 karakter.');
  }
  if (hasIsolatedDomainText(goal)) {
    return fail(403, 'BLOCKED', 'Domain terisolasi (Kas/HRD/ASNET/ADDR/Adi Sanggoro) dilarang.');
  }
  if (!Array.isArray(requestedChecks) || !requestedChecks.length ||
      requestedChecks.some(check => typeof check !== 'string' || !DEV_GOAL_CHECKS.has(check))) {
    return fail(400, 'UNSUPPORTED_CHECK', 'Pilih profil pengujian yang tersedia.');
  }
  const checks = [...new Set(requestedChecks)].sort();
  const id = devGoalId(ownerId, goal, checks, retryOf);
  const inserted = await ownerRest({
    ...context,
    query: 'on_conflict=id',
    method: 'POST',
    prefer: 'resolution=ignore-duplicates,return=representation',
    body: { id, owner_id: ownerId, goal, checks, status: 'QUEUED' }
  });
  if (!inserted.ok && inserted.status !== 409 && inserted.status < 500) {
    return fail(inserted.status, 'QUEUE_REJECTED', 'Database menolak penyimpanan goal.');
  }

  const matches = row => row?.id === id && row.owner_id === ownerId && row.goal === goal &&
    JSON.stringify(row.checks) === JSON.stringify(checks) && DEV_GOAL_STATUSES.has(row.status);
  const returned = inserted.ok && Array.isArray(inserted.data) && inserted.data.length === 1
    ? inserted.data[0] : null;
  const created = matches(returned) && returned.status === 'QUEUED';
  const row = created ? returned : await getRow(id);
  if (!matches(row)) {
    return fail(503, 'QUEUE_RECEIPT_UNVERIFIED', 'Tanda terima goal belum terkonfirmasi.');
  }

  let auditRecorded = null;
  if (created) {
    try {
      const audit = await writeAuditLog({
        sbUrl, sbAnon, bearer, ownerId,
        eventType: retryOf ? 'RUNTIME_REQUEUE_DEV_GOAL' : 'RUNTIME_QUEUE_DEV_GOAL',
        detail: 'Goal ' + id + (retryOf ? ' mengulang ' + retryOf : ' masuk antrean'),
        status: 'EXECUTED'
      });
      auditRecorded = audit?.ok === true;
    } catch { auditRecorded = false; }
  }
  const { owner_id, ...devGoal } = row;
  return {
    statusCode: created ? 201 : 200,
    body: { ok: true, status: row.status, goal_id: id, devGoal, reused: !created, auditRecorded }
  };
}

export async function upsertProduct({ payload = {}, ownerId, ownerRest, ownerRpc, writeAuditLog, sbUrl, sbAnon, bearer }) {
  const productName = String(payload.product_name || payload.name || payload.title || '').trim().slice(0, 140);
  const productTagline = String(payload.product_tagline || payload.tagline || '').trim().slice(0, 220);
  const description = String(payload.description || '').trim().slice(0, 2000);
  const productFlow = String(payload.product_flow || payload.flow || '').trim().slice(0, 2500);
  const productAdvantages = String(payload.product_advantages || payload.advantages || '').trim().slice(0, 2000);
  const targetAudience = String(payload.target_audience || payload.audience || '').trim().slice(0, 500);
  const pricingSummary = String(payload.pricing_summary || payload.pricing || '').trim().slice(0, 500);
  const ctaLink = String(payload.cta_link || payload.link || '').trim().slice(0, 400);
  const sellingPriceIdr = Number(payload.selling_price_idr || 0) || 0;
  const status = String(payload.status || 'ACTIVE').trim().toUpperCase().slice(0, 40) || 'ACTIVE';
  const id = String(payload.id || '').trim();

  if (!productName) return { statusCode: 400, body: { ok: false, status: 'FAILED', reason: 'product_name wajib diisi.' } };
  if (hasBlockedProductOfferText(productName, productTagline, description, productFlow, productAdvantages, targetAudience, pricingSummary, ctaLink)) {
    return { statusCode: 403, body: { ok: false, status: 'BLOCKED', reason: 'Entitas terisolasi (ASNET/ADDR/Adi Sanggoro) atau tabel internal Kas/HRD dilarang.' } };
  }

  const rowBody = {
    owner_id: ownerId,
    title: productName,
    is_product_offer: true,
    product_name: productName,
    product_tagline: productTagline || null,
    description: description || null,
    product_flow: productFlow || null,
    product_advantages: productAdvantages || null,
    target_audience: targetAudience || null,
    pricing_summary: pricingSummary || null,
    cta_link: ctaLink || null,
    selling_price_idr: sellingPriceIdr,
    status
  };

  const saved = id
    ? await ownerRest({
        sbUrl, sbAnon, bearer, table: 'ujang_projects',
        query: `id=eq.${encodeURIComponent(id)}&owner_id=eq.${encodeURIComponent(ownerId)}`,
        method: 'PATCH', prefer: 'return=representation', body: rowBody
      })
    : await ownerRest({
        sbUrl, sbAnon, bearer, table: 'ujang_projects',
        method: 'POST', prefer: 'return=representation', body: rowBody
      });

  if (!saved.ok) return { statusCode: saved.status, body: { ok: false, status: 'FAILED', reason: saved.data?.message || 'Gagal menyimpan produk.' } };
  const product = Array.isArray(saved.data) ? saved.data[0] : saved.data;

  let syncResult = null;
  if (typeof ownerRpc === 'function') {
    const rpc = await ownerRpc({ sbUrl, sbAnon, bearer, fn: 'sync_nxa_products_to_agents', body: {} });
    if (rpc.ok) syncResult = rpc.data;
  }

  let audit = { ok: false };
  try {
    audit = await writeAuditLog({
      sbUrl, sbAnon, bearer, ownerId, eventType: 'RUNTIME_UPSERT_PRODUCT',
      detail: `Produk disimpan & disinkronkan: ${productName}`, status: 'EXECUTED'
    });
  } catch (error) {
    audit = { ok: false, error: error.message };
  }

  return {
    statusCode: audit.ok ? 200 : 207,
    body: { ok: true, status: audit.ok ? 'VERIFIED' : 'PARTIAL', product, sync: syncResult, auditRecorded: audit.ok }
  };
}

export async function syncProducts({ ownerRpc, sbUrl, sbAnon, bearer }) {
  if (typeof ownerRpc !== 'function') {
    return { statusCode: 500, body: { ok: false, status: 'FAILED', reason: 'RPC tidak tersedia.' } };
  }
  const rpc = await ownerRpc({ sbUrl, sbAnon, bearer, fn: 'sync_nxa_products_to_agents', body: {} });
  if (!rpc.ok) {
    return { statusCode: rpc.status || 502, body: { ok: false, status: 'FAILED', reason: rpc.data?.message || 'Sinkronisasi produk gagal.' } };
  }
  return { statusCode: 200, body: { ok: true, status: 'VERIFIED', ...(rpc.data || {}) } };
}


