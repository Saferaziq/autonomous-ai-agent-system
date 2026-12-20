import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import { createFeedHandler } from '../lib/ujang/nxa-autonomous-feed.js';

const db = 'https://lhqinxxgwsrduzdcxpox.supabase.co';
const owner = 'fixture-owner';
const timestamp = '2026-12-20T01:12:00.000Z';
const page = { title: 'Riset restoran', url: 'https://example.com/official', evidence_kind: 'PAGE_READ' };
const marketRow = {
  owner_id: owner, region: 'Indonesia', created_at: timestamp, status: 'RESEARCH_SAVED',
  product: { name: 'NexaFlow Kasir', public_only: true, internal_cost: 'private-cost' },
  segments: [
    {
      segment: 'Restoran independen', evidence_status: 'HYPOTHESIS_WITH_SOURCES', page,
      sources: [
        { ...page, evidence_kind: 'SEARCH_SNIPPET' },
        { title: 'Berita restoran', evidence_kind: 'SEARCH_SNIPPET', url: 'https://news.example.com/restoran?utm_source=feed' },
        { title: 'Unsafe scheme', evidence_kind: 'SEARCH_SNIPPET', url: 'javascript:void(0)' },
        { title: 'Private link', evidence_kind: 'SEARCH_SNIPPET', url: 'https://example.com/private?access_token=fixture' },
        { title: 'Internal app', evidence_kind: 'SEARCH_SNIPPET', url: 'https://nexaflow-kas.vercel.app/' }
      ]
    },
    { segment: 'Kedai kopi dan kafe', evidence_status: 'INSUFFICIENT_EVIDENCE', sources: [] }
  ]
};

async function feed(verified = true) {
  const requests = [];
  const handler = createFeedHandler({
    verify: async () => verified
      ? { ok: true, user: { id: owner }, bearer: 'owner-session', sbUrl: db, sbAnon: 'fixture-key' }
      : { ok: false, status: 401, code: 'UNAUTHORIZED' },
    fetcher: async (value, options) => {
      const url = new URL(value);
      const table = url.pathname.split('/').pop();
      requests.push(table);
      assert.equal(url.origin, db);
      assert.equal(url.searchParams.get('owner_id'), 'eq.' + owner);
      assert.equal(options.headers.Authorization, 'Bearer owner-session');
      let rows = [];
      if (table === 'ujang_market_research_runs') {
        assert.match(url.searchParams.get('select'), /segments:report->segments/);
        rows = [marketRow, { ...marketRow, owner_id: 'different-owner' }];
      }
      if (table === 'nxa_daily_marketing_runs') {
        assert.equal(url.searchParams.get('limit'), '1');
        rows = [{ owner_id: owner, status: 'INSUFFICIENT_EVIDENCE', finished_at: timestamp }];
      }
      return Response.json(rows);
    }
  });
  const res = {
    setHeader() {},
    status(code) { this.code = code; return this; },
    json(body) { this.body = body; return this; }
  };
  await handler({ method: 'GET', headers: {}, query: { limit: '15' } }, res);
  return { ...res, requests };
}

test('Owner feed exposes stored market sources and daily status alongside technical notes', async () => {
  const { body, code } = await feed();
  assert.equal(code, 200);
  assert.deepEqual(body.data.research.items, []);
  assert.deepEqual(body.data.dailyMarketResearch.items, [{ status: 'INSUFFICIENT_EVIDENCE', at: timestamp }]);
  const [report] = body.data.marketResearch.items;
  assert.equal(body.data.marketResearch.items.length, 1);
  assert.equal(report.product, 'NexaFlow Kasir');
  assert.equal(report.region, 'Indonesia');
  assert.equal(report.at, timestamp);
  assert.equal(report.segments[1].status, 'INSUFFICIENT_EVIDENCE');
  assert.deepEqual(report.segments[0].sources, [
    { title: page.title, url: page.url, kind: 'PAGE_READ' },
    { title: 'Berita restoran', url: 'https://news.example.com/restoran', kind: 'SEARCH_SNIPPET' }
  ]);
  assert.doesNotMatch(JSON.stringify(body), /private-cost|access_token|different-owner/);
  const denied = await feed(false);
  assert.equal(denied.code, 401);
  assert.deepEqual(denied.requests, []);
});

test('Peluang & Riset shows market reports, their evidence labels and source links', async () => {
  const { body: { data } } = await feed();
  const script = readFileSync(new URL('../public/nxa-core-3.js', import.meta.url), 'utf8');
  assert.match(script, /case"opportunities":e\.append\(Oe\(\),renderMarketResearch\(\)\)/);
  const start = script.indexOf('const dailyResearchLabels');
  const end = script.indexOf('function ne(', start);
  assert.ok(start >= 0 && end > start);
  const node = (tag, text = '', href = '') => ({
    tag, text, href, children: [],
    append(...children) { this.children.push(...children); }
  });
  const panel = runInNewContext(script.slice(start, end) + '\nrenderMarketResearch();', {
    o: { data }, y: value => value,
    Pe: key => data[key]?.items || [], Se: key => data[key]?.status === 'OK',
    w: title => node('section', title), m: text => node('p', text), f: node,
    D: (title, desc) => node('article', title + ' · ' + desc),
    le: { safeUrl: value => new URL(value), link: (title, url) => node('a', title, url) }
  });
  const text = JSON.stringify(panel);
  for (const value of ['Riset otomatis terakhir', 'NexaFlow Kasir', 'Restoran independen', 'Hipotesis bersumber',
    'Bukti belum cukup', 'Halaman dibaca', 'Cuplikan pencarian', 'https://example.com/official']) {
    assert.ok(text.includes(value), value);
  }
  assert.ok(!text.includes('Belum ada laporan riset pasar tersimpan.'));
});
