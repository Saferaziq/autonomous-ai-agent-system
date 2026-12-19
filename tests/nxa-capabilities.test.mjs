import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import { runBackendHealth } from '../lib/ujang/backend-health.js';
import { analyze, marketArgs } from '../lib/ujang/instagram-market.js';
import { draftIspOutreach, readLeadPipeline } from '../lib/ujang/operations.js';

const auth = { sbUrl: 'https://fixture.invalid', sbAnon: 'fixture', bearer: 'fixture', user: { id: 'fixture-owner' } };
const executionId = '7d3f9402-da02-49f4-8353-feb4beac0299';
const pause = async () => {};

test('AutoFix-Agent retries a transport failure using the same execution ID', async () => {
  const attempts = [];
  const result = await runBackendHealth(executionId, auth, { pause, fetchRpc: async (url, request) => {
    assert.equal(url.pathname, '/rest/v1/rpc/nxa_backend_health_check');
    attempts.push(JSON.parse(request.body).p_execution_id);
    if (attempts.length === 1) throw Error('Fixture timeout');
    return Response.json({ execution_id: executionId, agent: 'AutoFix-Agent', skill: 'backend_health_check', status: 'HEALTHY' });
  } });
  assert.deepEqual(attempts, [executionId, executionId]);
  assert.equal(result.http, 200);
  assert.equal(result.data.attempts, 2);
});

test('AutoFix-Agent caps unavailable RPC attempts and rejects mismatched receipts', async () => {
  let attempts = 0;
  const unavailable = await runBackendHealth(executionId, auth, { pause, fetchRpc: async () => {
    attempts++;
    return new Response(null, { status: 503 });
  } });
  assert.equal(unavailable.http, 503);
  assert.equal(attempts, 3);
  const wrongReceipt = await runBackendHealth(executionId, auth, { pause, fetchRpc: async () =>
    Response.json({ execution_id: 'missing', agent: 'AutoFix-Agent', skill: 'backend_health_check', status: 'HEALTHY' }) });
  assert.equal(wrongReceipt.data.status, 'INVALID_RECEIPT');
});

test('AutoFix-Agent rejects STOP and inactive skill without retry', async () => {
  for (const [status, http] of [['LOCKDOWN', 403], ['SKILL_NOT_ACTIVE', 409]]) {
    let attempts = 0;
    const result = await runBackendHealth(executionId, auth, { pause, fetchRpc: async () => {
      attempts++;
      return Response.json({ status });
    } });
    assert.equal(result.http, http);
    assert.equal(result.data.status, status);
    assert.equal(attempts, 1);
  }
});

test('QA Filter Tugas runs the four scenarios registered in the Chat skill', async t => {
  const source = readFileSync(new URL('../public/nxa-chat-inline-r4.js', import.meta.url), 'utf8');
  const sections = [
    ['function escapeHtml(s)', 'async function '],
    ['function redactConversationSecrets', 'async function executeAgentTool'],
    ['const APPROVED_DATA_VIEWS', 'function compactResearchReceipts'],
    ['function approvedDataCell', 'const approvedUuid'],
    ['function appSkillSuite', 'const APP_SKILL_SCOPE']
  ];
  const code = sections.map(([first, next]) => {
    const start = source.indexOf(first);
    const end = source.indexOf(next, start + first.length);
    assert.ok(start >= 0 && end > start, first);
    return source.slice(start, end);
  });
  const suite = vm.runInNewContext([...code, 'appSkillSuite("tasks")'].join('\n'));
  assert.equal(suite.length, 4);
  for (const [name, expected, run] of suite) {
    await t.test(name, () => assert.equal(run(), expected));
  }
});

test('Brief ISP requires source evidence and produces a draft without contacting anyone', async () => {
  const evidence = { kind: 'official_page', url: 'https://example.com/help', label: 'Ada layanan dukungan.', question: 'Apakah ada pencatatan tiket?' };
  const [http, draft] = await draftIspOutreach({ company: 'PT Contoh' }, { find: async () => ({
    ok: true, candidates: [{ company: 'PT Contoh', brand: 'Contoh', evidence }]
  }) });
  assert.equal(http, 200);
  assert.equal(draft.status, 'DRAFT_ONLY');
  assert.equal(draft.source.url, evidence.url);
  assert.equal(draft.contacted, 0);
  assert.equal(draft.crm_written, false);
  const [, missing] = await draftIspOutreach({}, { find: async () => ({ ok: true, candidates: [] }) });
  assert.equal(missing.status, 'INSUFFICIENT_EVIDENCE');
  assert.equal(missing.contacted, 0);
});

test('Brief ISP reads scoped pipeline counts and rejects inconsistent totals', async () => {
  const requests = [];
  const pipeline = await readLeadPipeline(auth, async (url, options) => {
    requests.push([new URL(url), options]);
    return new Response(null, { status: 416, headers: { 'content-range': '*/0' } });
  });
  assert.equal(pipeline.status, 'VERIFIED');
  assert.equal(pipeline.scope, 'OWNER_STAGE_COUNTS_ONLY');
  assert.equal(pipeline.counts.total, 0);
  assert.ok(requests.length > 1);
  assert.ok(requests.every(([url, options]) =>
    url.searchParams.get('owner_id') === 'eq.fixture-owner' && options.method === 'HEAD'));
  const inconsistent = await readLeadPipeline(auth, async url => new Response(null, {
    headers: { 'content-range': new URL(url).searchParams.has('stage') ? '0-0/1' : '*/0' }
  }));
  assert.equal(inconsistent.status, 'PIPELINE_COUNT_UNVERIFIED');
});

test('Instagram Market Intelligence validates read-only inputs and computes metrics from visible counts', () => {
  assert.deepEqual(marketArgs({ mode: 'business', query: ' @Contoh.Bisnis ' }), { mode: 'business', query: 'contoh.bisnis' });
  assert.deepEqual(marketArgs({ mode: 'hashtag', query: '#UsahaKecil' }), { mode: 'hashtag', query: 'usahakecil' });
  assert.equal(marketArgs({ mode: 'business', query: 'https://example.com/' }), null);
  assert.equal(marketArgs({ mode: 'publish', query: 'contoh' }), null);
  const metrics = analyze([
    { likes: 6, comments: 2, caption: '#Bisnis #bisnis', type: 'IMAGE', date: '2026-12-17T00:00:00Z', source: 'https://www.instagram.com/p/one/' },
    { likes: 12, comments: 0, caption: '#Bisnis', type: 'VIDEO', date: '2026-12-17T01:00:00Z', source: 'https://www.instagram.com/p/two/' },
    { likes: null, comments: 1, caption: '#Ritel', type: 'IMAGE', date: null, source: null }
  ], 200);
  assert.equal(metrics.sample_size, 3);
  assert.equal(metrics.posts_with_visible_counts, 2);
  assert.equal(metrics.median_interactions, 10);
  assert.equal(metrics.median_interactions_per_100_followers, 5);
  assert.deepEqual(metrics.frequent_hashtags[0], { tag: '#bisnis', count: 2 });
  assert.equal(metrics.strongest_posts[0].likes, 12);
  assert.equal(analyze([]).median_interactions, null);
});
