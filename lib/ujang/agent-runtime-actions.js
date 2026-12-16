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
