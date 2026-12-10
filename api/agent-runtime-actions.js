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

  const approvals = await ownerRest({
    sbUrl, sbAnon, bearer, table: 'ujang_approvals',
    query: `task_id=eq.${encodeURIComponent(id)}&owner_id=eq.${encodeURIComponent(ownerId)}&status=eq.WAITING%20APPROVAL`,
    method: 'PATCH', prefer: 'return=minimal', body: { status: 'REJECTED' }
  });
  const audit = await writeAuditLog({
    sbUrl, sbAnon, bearer, ownerId, eventType: 'RUNTIME_TASK_CANCEL',
    detail: `Task ${id} dibatalkan Owner`, status: 'EXECUTED'
  });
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

export async function deleteRecord({ table, recordId, ownerId, ownerRest, writeAuditLog, sbUrl, sbAnon, bearer }) {
  const target = String(table || '').trim();
  const id = String(recordId || '').trim();
  if (!ALLOWED_DELETE_TABLES.has(target)) {
    return { statusCode: 403, body: { ok: false, status: 'FORBIDDEN', reason: 'Tabel tidak diizinkan untuk delete_record: ' + target } };
  }
  if (!id) return { statusCode: 400, body: { ok: false, status: 'FAILED', reason: 'id wajib diisi' } };

  const ownerFilter = `id=eq.${encodeURIComponent(id)}&owner_id=eq.${encodeURIComponent(ownerId)}`;
  if (target === 'ujang_tasks') {
    // A REST sequence cannot atomically delete approvals and their parent task.
    // Fail closed until a reviewed transactional RPC exists; never risk partial deletion.
    return {
      statusCode: 409,
      body: {
        ok: false, status: 'TRANSACTION_REQUIRED',
        reason: 'Penghapusan task dinonaktifkan sampai tersedia RPC transaksional yang telah diuji dan disetujui.'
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

  const audit = await writeAuditLog({
    sbUrl, sbAnon, bearer, ownerId, eventType: 'RUNTIME_DELETE',
    detail: `Hapus ${target}:${id}`, status: 'EXECUTED'
  });
  return {
    statusCode: 200,
    body: { ok: true, status: 'EXECUTED', table: target, id, auditRecorded: audit.ok }
  };
}
