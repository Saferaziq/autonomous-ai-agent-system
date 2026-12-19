const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const TRANSIENT_HTTP = new Set([502, 503, 504]);
const BLOCKED = {
  OWNER_REQUIRED: [403, 'Sesi Owner tidak mempunyai akses ke skill ini.'],
  LOCKDOWN: [403, 'Pengecekan dihentikan oleh kontrol STOP.'],
  STOP_STATE_UNKNOWN: [503, 'Status kontrol STOP belum bisa diverifikasi.'],
  AGENT_STOPPED: [403, 'AutoFix-Agent tidak aktif.'],
  SKILL_NOT_ACTIVE: [409, 'Skill belum aktif atau belum terhubung ke AutoFix-Agent.']
};

export async function runBackendHealth(requestId, auth, {
  fetchRpc = globalThis.fetch,
  pause = ms => new Promise(resolve => setTimeout(resolve, ms))
} = {}) {
  if (typeof requestId !== 'string' || !UUID_V4.test(requestId)) {
    return { http: 400, data: { ok: false, status: 'BAD_REQUEST', reason: 'ID permintaan tidak valid.' } };
  }

  // Every transport attempt uses the same ID so a lost response cannot cause a second run.
  for (let attempt = 1; attempt <= 3; attempt++) {
    let response;
    try {
      response = await fetchRpc(new URL('/rest/v1/rpc/nxa_backend_health_check', auth.sbUrl), {
        method: 'POST',
        redirect: 'error',
        signal: AbortSignal.timeout(2500),
        headers: {
          apikey: auth.sbAnon,
          Authorization: 'Bearer ' + auth.bearer,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ p_execution_id: requestId })
      });
    } catch {
      // A lost response can be retried against the persisted receipt.
    }

    if (response?.ok) {
      let receipt;
      try { receipt = await response.json(); } catch {}
      if (receipt && Object.hasOwn(BLOCKED, receipt.status)) {
        const [http, reason] = BLOCKED[receipt.status];
        return { http, data: { ok: false, status: receipt.status, reason } };
      }
      if (receipt?.execution_id === requestId.toLowerCase() &&
          receipt.agent === 'AutoFix-Agent' && receipt.skill === 'backend_health_check' &&
          ['HEALTHY', 'DEGRADED'].includes(receipt.status)) {
        return { http: 200, data: { ...receipt, ok: true, attempts: attempt } };
      }
      // The server responded, but the database receipt could not be verified.
      return { http: 502, data: { ok: false, status: 'INVALID_RECEIPT', reason: 'Bukti eksekusi backend tidak valid.' } };
    }

    if (response && !TRANSIENT_HTTP.has(response.status)) {
      const reason = response.status === 429 ? 'Batas permintaan tercapai. Coba lagi setelah jeda.'
        : 'Server data menolak atau belum mendukung pengecekan.';
      return { http: response.status === 429 ? 429 : 502, data: { ok: false, status: 'CHECK_UNAVAILABLE', reason } };
    }
    if (attempt < 3) await pause(250 * attempt);
  }
  return { http: 503, data: { ok: false, status: 'CHECK_UNAVAILABLE',
    reason: 'Server data belum merespons setelah 3 percobaan. Eksekusi belum terverifikasi.' } };
}
