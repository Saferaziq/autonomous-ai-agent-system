import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { upsertProduct, syncProducts } from '../lib/ujang/agent-runtime-actions.js';
import { classifyRisk } from '../api/policy-gate.js';

const read = p => fs.readFileSync(new URL('../' + p, import.meta.url), 'utf8');
const ownerId = '11111111-2222-4333-8444-555555555555';
const base = { sbUrl: 'https://lhqinxxgwsrduzdcxpox.supabase.co', sbAnon: 'anon', bearer: 'tok' };

test('Gmail & Drive OAuth callback stays on live NXA dashboard with legacy dashboards deleted', () => {
  for (const deleted of ['ujang.html', 'public/ujang.html', 'nxa-chat-inline-r1.js', 'public/nxa-chat-inline-r1.js', 'nxa-chat-inline-r3.js', 'public/nxa-chat-inline-r3.js']) {
    assert.equal(fs.existsSync(new URL('../' + deleted, import.meta.url)), false, `Legacy file ${deleted} must not exist`);
  }
  const ignore = read('.vercelignore');
  for (const isolatedHtml of ['hrd.html', 'public/hrd.html', 'index.html', 'public/index.html']) {
    assert.match(ignore, new RegExp(`^${isolatedHtml.replace('.', '\\.')}$`, 'm'));
  }
  const vercelCfg = JSON.parse(read('vercel.json'));
  const ujangRewrite = vercelCfg.rewrites.find(r => r.source === '/ujang.html');
  assert.ok(ujangRewrite, 'Expected /ujang.html rewrite in vercel.json');
  assert.equal(ujangRewrite.destination, '/nxa-autonomous.html');

  const r2 = read('nxa-chat-inline-r2.js');
  assert.equal(r2, read('public/nxa-chat-inline-r2.js'));
  const ctx = { window: {} };
  vm.runInNewContext(r2, ctx);
  const patchedR4 = ctx.window.__applyNxaChatPatches(read('nxa-chat-inline-r4.js'));
  assert.match(patchedR4, /_waitSb\(ms=6000\)/);
  assert.match(patchedR4, /WORKSPACE_OAUTH_VERIFIED/);
  assert.match(patchedR4, /slug:"google-drive"/);
  assert.match(patchedR4, /slug:"gmail"/);
  assert.match(patchedR4, /product_catalog_summary/);
  assert.match(patchedR4, /upsert_product/);
  assert.match(patchedR4, /sync_products/);
  assert.equal(read('nxa-chat-inline-r4.js'), read('public/nxa-chat-inline-r4.js'));
  assert.equal(patchedR4.includes('belum dapat menyelesaikan'), false, 'Generic chat failure message must not be used');
  assert.match(patchedR4, /Gagal memproses permintaan: " \+ \(rawErrReason \|\|/);
  assert.match(patchedR4, /Tool "\+safeTool\+" gagal/);
  assert.match(patchedR4, /selectPrimaryModelBtn/);
  assert.match(patchedR4, /selectBackupModelBtn/);
  assert.match(patchedR4, /backup_model: state\.aiConfig\.backupModel/);

  const core2 = read('nxa-core-2.js');
  assert.equal(core2, read('public/nxa-core-2.js'));
  assert.match(core2, /initProviderToken|provider_token/);
  assert.match(core2, /replaceState/);
  for (const k of ['GEMINI_API_KEY', 'GROQ_API_KEY', 'DEEPSEEK_API_KEY', 'OPENAI_API_KEY', 'ANTHROPIC_API_KEY', 'OPENROUTER_API_KEY', 'vault_list']) {
    assert.ok(core2.includes(k), `Expected ${k} in nxa-core-2.js Vault modal`);
  }

  const apiAi = read('api/ai.js');
  for (const m of ['gemini-2.5-flash', 'llama-3.3-70b-versatile', 'deepseek-chat', 'gpt-4o-mini', 'claude-3-5-haiku-latest', 'deepseek/deepseek-chat-v3-0324:free', 'backup_model']) {
    assert.ok(apiAi.includes(m), `Expected ${m} in api/ai.js`);
  }
});

test('upsertProduct & syncProducts save structured product offering, sync to agents/skills, and block isolated domains', async () => {
  const calls = [];
  const rpcs = [];
  const audits = [];
  const res = await upsertProduct({
    ...base,
    ownerId,
    payload: {
      product_name: 'NXA Autonomous Sales Suite',
      product_tagline: 'Otomasi prospek & penawaran B2B berbasis AI',
      description: 'Platform agen otonom terintegrasi untuk riset prospek, penawaran, dan follow-up.',
      product_flow: '1) Riset prospek -> 2) Kualifikasi kebutuhan -> 3) Draf outreach -> 4) Laporan otomatis di Chat',
      product_advantages: 'Integrasi end-to-end, hemat waktu tim sales 70%, guard keamanan ketat.',
      target_audience: 'ISP, agensi digital, klinik, dan B2B Indonesia',
      pricing_summary: 'Starter Rp 1.500.000/bln · Pro Rp 3.500.000/bln',
      selling_price_idr: 1500000,
      cta_link: 'https://autonomous-ai-agent-system.vercel.app'
    },
    ownerRest: async args => { calls.push(args); return { ok: true, status: 201, data: [{ id: 'prod-1', ...args.body }] }; },
    ownerRpc: async args => { rpcs.push(args); return { ok: true, status: 200, data: { ok: true, synced_products: 1, synced_agents: 23, synced_skills: 303 } }; },
    writeAuditLog: async args => { audits.push(args); return { ok: true }; }
  });

  assert.equal(res.statusCode, 200);
  assert.equal(res.body.status, 'VERIFIED');
  assert.equal(calls[0].table, 'ujang_projects');
  assert.equal(calls[0].body.is_product_offer, true);
  assert.equal(calls[0].body.product_name, 'NXA Autonomous Sales Suite');
  assert.match(calls[0].body.product_flow, /Riset prospek/);
  assert.match(calls[0].body.product_advantages, /hemat waktu/);
  assert.equal(rpcs[0].fn, 'sync_nxa_products_to_agents');
  assert.equal(res.body.sync.synced_agents, 23);
  assert.equal(audits[0].eventType, 'RUNTIME_UPSERT_PRODUCT');

  const syncRes = await syncProducts({
    ...base,
    ownerRpc: async args => ({ ok: true, status: 200, data: { ok: true, synced_products: 2, synced_agents: 23, synced_skills: 303 } })
  });
  assert.equal(syncRes.statusCode, 200);
  assert.equal(syncRes.body.synced_products, 2);

  for (const allowedProduct of [
    {
      product_name: 'NexaFlow Kasir',
      product_tagline: 'Sistem Kasir Modern, QR Self-Order, Kitchen Display, dan Dashboard Owner',
      description: 'Sistem Point of Sale (POS) berbasis cloud untuk operasional kafe dan restoran.'
    },
    {
      product_name: 'NexaFlow Karyawan & HRD',
      product_tagline: 'Sistem Manajemen SDM, Operasional Karyawan, dan Kas Internal Terpadu',
      description: 'Karyawan mengajukan kas/reimbursement dan absensi via mobile.'
    }
  ]) {
    const okRes = await upsertProduct({
      ...base,
      ownerId,
      payload: allowedProduct,
      ownerRest: async args => { calls.push(args); return { ok: true, status: 201, data: [{ id: 'prod-ok', ...args.body }] }; },
      ownerRpc: async args => { rpcs.push(args); return { ok: true, status: 200, data: { ok: true, synced_products: 2, synced_agents: 31, synced_skills: 313 } }; },
      writeAuditLog: async args => { audits.push(args); return { ok: true }; }
    });
    assert.equal(okRes.statusCode, 200);
    assert.equal(okRes.body.status, 'VERIFIED');
  }

  let blockedDbCalls = 0;
  for (const forbidden of ['ASNET Fiber', 'ADDR Internal', 'PT Adi Sanggoro', 'kas_entries dump', 'hrd_settings backup', 'payslips export', 'employees data']) {
    const blocked = await upsertProduct({
      ...base,
      ownerId,
      payload: { product_name: forbidden },
      ownerRest: async () => { blockedDbCalls++; return { ok: true, data: [] }; },
      writeAuditLog: async () => ({ ok: true })
    });
    assert.equal(blocked.statusCode, 403);
    assert.equal(blocked.body.status, 'BLOCKED');
  }
  assert.equal(blockedDbCalls, 0);

  assert.equal(classifyRisk('product_catalog_summary').requireApproval, false);
  assert.equal(classifyRisk('upsert_product').requireApproval, false);
  assert.equal(classifyRisk('sync_products').requireApproval, false);
});

test('Migration, AI prompt context, operations registry, and dashboard tabs expose synced product catalog', () => {
  const sql = read('supabase/migrations/20261217021000_nxa_products_sync_and_goal_detail.sql');
  assert.match(sql, /ADD COLUMN IF NOT EXISTS is_product_offer/);
  assert.match(sql, /ADD COLUMN IF NOT EXISTS product_flow/);
  assert.match(sql, /ADD COLUMN IF NOT EXISTS product_advantages/);
  assert.match(sql, /CREATE OR REPLACE FUNCTION public\.sync_nxa_products_to_agents\(\)/);
  assert.match(sql, /SECURITY INVOKER/);

  const fixSql = read('supabase/migrations/20261218143000_fix_sync_nxa_products_guard.sql');
  assert.match(fixSql, /CREATE OR REPLACE FUNCTION public\.sync_nxa_products_to_agents\(\)/);
  assert.match(fixSql, /SECURITY INVOKER/);
  assert.match(fixSql, /asnet\|addr\|kas_entries\|hrd_settings/);
  assert.equal(/kas\(ir\)\?/.test(fixSql), false);

  assert.match(read('api/ai.js'), /fetchProductContext/);
  assert.match(read('lib/ujang/operations.js'), /case 'product_catalog_summary':/);
  assert.match(read('nxa-ops-1.js'), /sync_nxa_products_to_agents/);
  assert.match(read('nxa-core-3.js'), /Katalog Produk Penawaran & Pemasaran Serentak/);
});
