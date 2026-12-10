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
  return {
    statusCode: 200,
    body: { ok: true, status: 'EXECUTED', taskId: id, approvalsUpdated: approvals.ok, auditRecorded: audit.ok }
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
    // Confirm the owner-scoped parent exists before touching dependent approvals.
    const existing = await ownerRest({
      sbUrl, sbAnon, bearer, table: target,
      query: `select=id&${ownerFilter}`, method: 'GET'
    });
    if (!existing.ok) return { statusCode: existing.status, body: { ok: false, status: 'FAILED', reason: existing.data?.message || 'Gagal memeriksa task' } };
    if (!Array.isArray(existing.data) || existing.data.length !== 1) {
      return { statusCode: 404, body: { ok: false, status: 'NOT_FOUND', reason: 'Record tidak ditemukan untuk akun Owner ini.' } };
    }
    const approvalDelete = await ownerRest({
      sbUrl, sbAnon, bearer, table: 'ujang_approvals',
      query: `task_id=eq.${encodeURIComponent(id)}&owner_id=eq.${encodeURIComponent(ownerId)}`,
      method: 'DELETE', prefer: 'return=minimal'
    });
    if (!approvalDelete.ok) {
      return { statusCode: approvalDelete.status, body: { ok: false, status: 'FAILED', reason: 'Gagal menghapus approval terkait task.' } };
    }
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
