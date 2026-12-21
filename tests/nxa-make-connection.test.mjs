import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { handleMakeConnection } from '../supabase/functions/nxa-make-connection/handler.mjs';

const key = 'a'.repeat(64);
const jobId = '6590fc52-5898-44f1-889e-de85534c1285';

function request(body, headers = { 'x-nxa-make-key': key }) {
  return new Request('https://nxa.example/make', {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify(body)
  });
}

test('Missing access, malformed input and oversized input never reach the database', async () => {
  const forbidden = () => assert.fail('Unexpected database access');
  assert.equal((await handleMakeConnection(request({ action: 'claim' }, {}), forbidden)).status, 401);
  assert.equal((await handleMakeConnection(request({ action: 'publish' }), forbidden)).status, 400);
  assert.equal((await handleMakeConnection(request({ action: 'complete', job_id: null }), forbidden)).status, 400);
  assert.equal((await handleMakeConnection(request('a'.repeat(600)), forbidden)).status, 400);
});

test('The bridge forwards only the digest and test receipt, and returns the verified job ID', async () => {
  const response = await handleMakeConnection(request({ action: 'complete', job_id: jobId }), args => {
    assert.deepEqual(args, {
      p_key_hash: createHash('sha256').update(key).digest('hex'),
      p_action: 'complete',
      p_job_id: jobId
    });
    return { status: 'VERIFIED', job_id: jobId, owner_id: 'private' };
  });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { status: 'VERIFIED', mode: 'TEST_ONLY', job_id: jobId });
});

test('The bridge propagates STOP and suppresses database error details', async () => {
  const input = () => request({ action: 'claim' });
  assert.equal((await handleMakeConnection(input(), () => ({ status: 'LOCKED' }))).status, 423);
  assert.equal((await handleMakeConnection(input(), () => ({ status: 'UNAUTHORIZED' }))).status, 401);
  const response = await handleMakeConnection(input(), () => { throw new Error('private'); });
  assert.equal(response.status, 503);
  assert.deepEqual(await response.json(), { status: 'UNAVAILABLE', mode: 'TEST_ONLY' });
});

test('Content claims and acknowledgements use a separate draft RPC and never report publication', async () => {
  const leaseId = 'bddfa91c-46fd-4c45-8482-f2bce4956f54';
  const claim = await handleMakeConnection(request({ action: 'claim_content' }), (args, isContent) => {
    assert.equal(isContent, true);
    assert.deepEqual([args.p_action, args.p_job_id, args.p_lease_id], ['claim_content', null, null]);
    return { status: 'CLAIMED', job_id: jobId, lease_id: leaseId, product: 'Kasir',
      channel: 'instagram', segment: 'Kafe', evidence: 'CATALOG_ONLY', caption: 'Draf', published: true };
  });
  assert.deepEqual(await claim.json(), { status: 'CLAIMED', mode: 'DRAFT_REVIEW', job_id: jobId,
    lease_id: leaseId, product: 'Kasir', channel: 'instagram', segment: 'Kafe', evidence: 'CATALOG_ONLY', caption: 'Draf' });

  const idle = await handleMakeConnection(request({ action: 'complete_content', job_id: '', lease_id: '' }),
    (args, isContent) => {
      assert.equal(isContent, true);
      assert.deepEqual([args.p_action, args.p_job_id, args.p_lease_id], ['complete_content', null, null]);
      return { status: 'EMPTY' };
    });
  assert.deepEqual(await idle.json(), { status: 'EMPTY', mode: 'DRAFT_REVIEW' });
});
