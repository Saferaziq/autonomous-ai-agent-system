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
      status: 'ACTIVE',
      permissions_scope: permissionsScope,
      description: description || null,
      category,
      model_name: String(payload.model_name || 'gemini-2.5-flash').trim().slice(0, 80),
      spent_usd: 0,
      tokens_used: 0,
      error_count: 0
    }
  });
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
      status: 'ACTIVE',
      risk_level: riskLevel,
      description: description || null
    }
  });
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

function deterministicDevGoalId(ownerId, goal) {
  const bytes = createHash('sha256').update(JSON.stringify(['nxa-dev-goal-v1', ownerId, goal])).digest().subarray(0, 16);
  bytes[6] = (bytes[6] & 0x0f) | 0x80;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const h = bytes.toString('hex');
  return [h.slice(0,8),h.slice(8,12),h.slice(12,16),h.slice(16,20),h.slice(20)].join('-');
}

function duplicateDevGoal(id, existingStatus) {
  return { statusCode: 409, body: { ok: false, status: 'DUPLICATE_GOAL',
    existing_goal_id: id, existing_goal_status: existingStatus ?? null,
    reason: 'Goal yang sama sudah tercatat. Tidak diantrekan ulang.' } };
}

export async function queueDevGoal({ payload = {}, ownerId, ownerRest, writeAuditLog, sbUrl, sbAnon, bearer }) {
  const goal = String(payload.goal || '').trim().slice(0, 4000);
  const checks = Array.isArray(payload.checks) && payload.checks.length
    ? payload.checks.map(c => String(c || '').trim()).filter(Boolean).slice(0, 8)
    : ['node --test tests/*.test.mjs'];

  if (!goal) return { statusCode: 400, body: { ok: false, status: 'FAILED', reason: 'goal wajib diisi.' } };
  if (hasIsolatedDomainText(goal, ...checks)) {
    return { statusCode: 403, body: { ok: false, status: 'BLOCKED', reason: 'Domain terisolasi (Kas/HRD/ASNET/ADDR/Adi Sanggoro) dilarang.' } };
  }

  // Check legacy rows (which received randomly generated IDs). Never retry an old failure here.
  const legacyQuery = new URLSearchParams({
    select: 'id,goal,status', owner_id: 'eq.' + ownerId, order: 'created_at.desc,id.desc', limit: '100'
  });
  const previous = await ownerRest({
    sbUrl, sbAnon, bearer, table: 'nxa_dev_goals', method: 'GET', query: legacyQuery.toString()
  });
  if (!previous.ok || !Array.isArray(previous.data)) {
    return { statusCode: 503, body: { ok: false, status: 'GOAL_DUPLICATE_CHECK_UNAVAILABLE',
      reason: 'Tidak bisa memeriksa duplikat. Goal tidak diantrekan.' } };
  }
  const existing = previous.data.find(row => row?.goal === goal);
  if (existing) return duplicateDevGoal(existing.id, existing.status);

  // The database primary key collapses concurrent inserts for the same owner + exact goal.
  const goalId = deterministicDevGoalId(ownerId, goal);
  const inserted = await ownerRest({
    sbUrl, sbAnon, bearer, table: 'nxa_dev_goals', method: 'POST',
    query: 'on_conflict=id', prefer: 'resolution=ignore-duplicates,return=representation',
    body: { id: goalId, owner_id: ownerId, goal, checks, status: 'QUEUED' }
  });
  if (inserted.ok && Array.isArray(inserted.data) && inserted.data.length === 0) {
    return duplicateDevGoal(goalId);
  }
  if (!inserted.ok) return { statusCode: inserted.status, body: { ok: false, status: 'FAILED', reason: inserted.data?.message || 'Gagal memasukkan dev goal.' } };
  const queued = Array.isArray(inserted.data) ? inserted.data[0] : inserted.data;

  let audit = { ok: false };
  try {
    audit = await writeAuditLog({
      sbUrl, sbAnon, bearer, ownerId, eventType: 'RUNTIME_QUEUE_DEV_GOAL',
      detail: `Dev goal diantrekan: ${goal.slice(0, 120)}`, status: 'EXECUTED'
    });
  } catch (error) {
    audit = { ok: false, error: error.message };
  }
  return {
    statusCode: audit.ok ? 200 : 207,
    body: { ok: true, status: audit.ok ? 'VERIFIED' : 'PARTIAL', devGoal: queued, auditRecorded: audit.ok }
  };
}

