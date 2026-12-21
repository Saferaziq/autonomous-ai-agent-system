const HEX_KEY = /^[a-f0-9]{64}$/;
const UUID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const STATUS = new Map([
  ['READY', 200],
  ['CLAIMED', 200],
  ['VERIFIED', 200],
  ['EMPTY', 200],
  ['PREPARED', 200],
  ['UNAUTHORIZED', 401],
  ['NOT_CLAIMED', 409],
  ['LOCKED', 423]
]);

function reply(status, code, extra = {}, mode = 'TEST_ONLY') {
  return Response.json({ status, mode, ...extra }, {
    status: code,
    headers: { 'Cache-Control': 'no-store' }
  });
}

async function boundedJson(request) {
  if (!request.body) throw new Error('Missing body');
  const reader = request.body.getReader();
  const data = new Uint8Array(512);
  let length = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      if (length + value.length > data.length) {
        await reader.cancel();
        throw new Error('Request exceeds test payload limit');
      }
      data.set(value, length);
      length += value.length;
    }
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(data.subarray(0, length)));
  } finally {
    reader.releaseLock();
  }
}

export async function handleMakeConnection(request, callDatabase) {
  if (request.method !== 'POST') return reply('METHOD_NOT_ALLOWED', 405);
  const key = request.headers.get('x-nxa-make-key') || '';
  if (!HEX_KEY.test(key)) return reply('UNAUTHORIZED', 401);
  if (request.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json') {
    return reply('UNSUPPORTED_MEDIA_TYPE', 415);
  }

  let args;
  try {
    args = await boundedJson(request);
  } catch {
    return reply('INVALID_REQUEST', 400);
  }
  if (!args || typeof args !== 'object' || Array.isArray(args)) return reply('INVALID_REQUEST', 400);
  const { action, job_id, lease_id } = args;
  const isContent = action === 'claim_content' || action === 'complete_content';
  const noContent = action === 'complete_content' && job_id === '' && lease_id === '';
  const expectedFields = action === 'complete_content' ? 3 : action === 'complete' ? 2 : 1;
  if ((!isContent && !['ping', 'claim', 'complete'].includes(action)) ||
      Object.keys(args).length !== expectedFields ||
      (!noContent && expectedFields >= 2 && (typeof job_id !== 'string' || !UUID.test(job_id))) ||
      (!noContent && expectedFields === 3 && (typeof lease_id !== 'string' || !UUID.test(lease_id)))) {
    return reply('INVALID_REQUEST', 400);
  }

  try {
    const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(key));
    const digest = Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, '0')).join('');
    const result = await callDatabase({
      p_key_hash: digest, p_action: action, p_job_id: job_id || null,
      ...(isContent ? { p_lease_id: lease_id || null } : {})
    }, isContent);
    const code = STATUS.get(result?.status);
    if (!code) return reply('UNAVAILABLE', 503);
    const extra = code === 200 && UUID.test(result.job_id ?? '') ? { job_id: result.job_id } : {};
    if (isContent && result.status === 'CLAIMED') {
      if (!extra.job_id || !UUID.test(result.lease_id ?? '')) return reply('UNAVAILABLE', 503);
      for (const field of ['lease_id', 'product', 'channel', 'segment', 'evidence', 'caption']) {
        extra[field] = result[field];
      }
    }
    return reply(result.status, code, extra, isContent ? 'DRAFT_REVIEW' : 'TEST_ONLY');
  } catch {
    return reply('UNAVAILABLE', 503);
  }
}
