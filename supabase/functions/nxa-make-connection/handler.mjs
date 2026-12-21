const HEX_KEY = /^[a-f0-9]{64}$/;
const UUID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const STATUS = new Map([
  ['READY', 200],
  ['CLAIMED', 200],
  ['VERIFIED', 200],
  ['UNAUTHORIZED', 401],
  ['NOT_CLAIMED', 409],
  ['LOCKED', 423]
]);

function reply(status, code, extra = {}) {
  return Response.json({ status, mode: 'TEST_ONLY', ...extra }, {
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
  const { action, job_id } = args;
  const expectedFields = action === 'complete' ? 2 : 1;
  if (!['ping', 'claim', 'complete'].includes(action) ||
      Object.keys(args).length !== expectedFields ||
      (action === 'complete' && (typeof job_id !== 'string' || !UUID.test(job_id)))) {
    return reply('INVALID_REQUEST', 400);
  }

  try {
    const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(key));
    const digest = Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, '0')).join('');
    const result = await callDatabase({ p_key_hash: digest, p_action: action, p_job_id: job_id ?? null });
    const code = STATUS.get(result?.status);
    if (!code) return reply('UNAVAILABLE', 503);
    const extra = code === 200 && UUID.test(result.job_id ?? '') ? { job_id: result.job_id } : {};
    return reply(result.status, code, extra);
  } catch {
    return reply('UNAVAILABLE', 503);
  }
}
