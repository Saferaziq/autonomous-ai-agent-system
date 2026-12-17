import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const MIGRATION_PATH = 'supabase/migrations/20261217003500_nxa_auto_chat_notifications.sql';

test('auto-chat migration enforces security definer, idempotency, toggle, 7 NXA triggers, and zero Kas/HRD touch', () => {
  const sql = fs.readFileSync(MIGRATION_PATH, 'utf8');
  for (const required of [
    'auto_chat_enabled',
    'nxa_emit_auto_chat',
    'SECURITY DEFINER',
    'SET search_path = pg_catalog, public',
    'REVOKE ALL ON FUNCTION public.nxa_emit_auto_chat',
    'ON CONFLICT (owner_id, idempotency_key) DO NOTHING',
    "workflow_stage",
    "'AUTO_NOTIFY'",
    'trg_nxa_auto_chat_dev_goals',
    'trg_nxa_auto_chat_tasks',
    'trg_nxa_auto_chat_research_notes',
    'trg_nxa_auto_chat_approvals',
    'trg_nxa_auto_chat_qa_runs',
    'trg_nxa_auto_chat_security_events',
    'trg_nxa_auto_chat_flow_runs',
    'kas_entries|hrd_settings|payslips|leave_requests|technician_assets'
  ]) {
    assert.ok(sql.includes(required), `Expected migration SQL to contain ${required}`);
  }
  assert.doesNotMatch(
    sql,
    /CREATE\s+TRIGGER[\s\S]{0,120}\bON\s+(?:public\.)?(?:kas_|hrd_|employees|payslips|leave_requests|technician_assets)/i
  );
});

test('chat inline patcher syncs AUTO_NOTIFY live, mirrors public/, and patches cleanly', () => {
  const r2 = fs.readFileSync('nxa-chat-inline-r2.js', 'utf8');
  const pubR2 = fs.readFileSync('public/nxa-chat-inline-r2.js', 'utf8');
  assert.equal(r2, pubR2, 'nxa-chat-inline-r2.js must mirror public/nxa-chat-inline-r2.js');

  for (const tok of ['AUTO_NOTIFY', '__nxaSyncAutoChat', 'nxa:auto-chat', 'create_agent', 'create_skill', 'queue_dev_goal']) {
    assert.ok(r2.includes(tok), `Expected nxa-chat-inline-r2.js to contain ${tok}`);
  }

  const sb = { window: {} };
  sb.window = sb;
  vm.runInNewContext(r2, sb);
  assert.equal(typeof sb.window.__applyNxaChatPatches, 'function');

  if (fs.existsSync('/tmp/live-r4.js')) {
    const r4 = fs.readFileSync('/tmp/live-r4.js', 'utf8');
    const patched = sb.window.__applyNxaChatPatches(r4);
    assert.ok(patched.includes('__nxaSyncAutoChat'));
    assert.ok(patched.includes('nxaDirectDiagnostics'));
  }
});

test('dashboard assets expose auto-chat panel, chat badge, and mirror public/ without alert/confirm or touching isolated HTML', () => {
  const ops2 = fs.readFileSync('nxa-ops-2.js', 'utf8');
  const ops3 = fs.readFileSync('nxa-ops-3.js', 'utf8');
  const core3 = fs.readFileSync('nxa-core-3.js', 'utf8');
  const cssB = fs.readFileSync('nxa-dash-b.css', 'utf8');

  assert.ok(ops2.includes('auto_chat_enabled'), 'nxa-ops-2.js should read/toggle auto_chat_enabled');
  assert.ok(ops2.includes('AUTO_NOTIFY'), 'nxa-ops-2.js should query AUTO_NOTIFY messages');
  assert.ok(ops3.includes('autoChatCard'), 'nxa-ops-3.js should render autoChatCard in overview');
  assert.ok(core3.includes('autoChatCard'), 'nxa-core-3.js should render autoChatCard in alerts');
  assert.ok(core3.includes('chat-badge'), 'nxa-core-3.js should update chat-badge');
  assert.ok(core3.includes('nxa:auto-chat'), 'nxa-core-3.js should listen for nxa:auto-chat');
  assert.ok(cssB.includes('.chat-badge'), 'nxa-dash-b.css should style .chat-badge');

  for (const asset of [
    'nxa-autonomous.html', 'nxa-dash-a.css', 'nxa-dash-b.css', 'nxa-dash-boot.js',
    'nxa-ops-1.js', 'nxa-ops-2.js', 'nxa-ops-3.js',
    'nxa-core-1.js', 'nxa-core-2.js', 'nxa-core-3.js'
  ]) {
    const a = fs.readFileSync(asset, 'utf8');
    const b = fs.readFileSync('public/' + asset, 'utf8');
    assert.equal(a, b, `${asset} must match public/${asset}`);
    assert.doesNotMatch(a, /\b(?:window\.)?(?:alert|confirm|prompt)\s*\(/, `${asset} must not call blocking browser dialogs`);
  }

  for (const isolated of ['hrd.html', 'index.html']) {
    if (fs.existsSync(isolated)) {
      const content = fs.readFileSync(isolated, 'utf8');
      assert.doesNotMatch(content, /__nxaSyncAutoChat|AUTO_NOTIFY/);
    }
  }
});
