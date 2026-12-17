import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const html = readFileSync(new URL('../ujang.html', import.meta.url), 'utf8');
const api = readFileSync(new URL('../api/social-inbox.js', import.meta.url), 'utf8');

test('social integration UI exposes platform-specific credential schemas', () => {
  for (const provider of ['META','FACEBOOK','INSTAGRAM','WHATSAPP','TIKTOK','LINKEDIN','YOUTUBE','TELEGRAM','X','THREADS','DISCORD','GMAIL','GOOGLE_BUSINESS_PROFILE','PINTEREST']) {
    assert.match(html, new RegExp(`id:'${provider}'`));
  }
  assert.match(html, /data-social-key/);
  assert.match(html, /CREDENTIALS ONLY/);
  assert.match(html, /Status tetap NEEDS_AUTH/);
});

test('Social Inbox UI loads real owner-scoped conversation and message history', () => {
  assert.match(html, /fetch\('\/api\/social-inbox\?' \+ query\.toString\(\)/);
  assert.match(html, /callSocialInbox\('conversations'\)/);
  assert.match(html, /callSocialInbox\('messages'/);
  assert.match(html, /Belum ada percakapan yang diterima/);
  assert.match(api, /verifyOwnerSession\(req\)/);
});

test('Agent Trace UI displays persisted operational events and honest empty state', () => {
  assert.match(html, /async function renderAgentTracePage\(main\)/);
  assert.match(html, /Belum ada event eksekusi agent yang tersimpan/);
  assert.match(html, /row\.correlation_id/);
  assert.match(html, /row\.evidence_url/);
});

test('Workflow Studio supports draft persistence and local-only validation', () => {
  assert.match(html, /function renderWorkflowStudioPage\(main\)/);
  assert.match(html, /data-wf-add/);
  assert.match(html, /ujang_workflow_definitions/);
  assert.match(html, /LOCAL TEST ONLY/);
  assert.match(html, /Social Action wajib memiliki node Owner Approval/);
  assert.match(html, /Belum aktif dan belum menjalankan node/);
});

test('Workflow Studio has no built-in demo that can enqueue sample data', () => {
  assert.doesNotMatch(html, /wfExample|QA delegasi NexaFlow/);
  assert.match(html, /Canvas kosong\. Tambahkan Trigger/);
  assert.match(html, /id="wfRun"/);
});

test('chat runtime persists truthful task and tool execution events without tool arguments', () => {
  assert.match(html, /async function writeAgentExecutionEvent\(/);
  assert.match(html, /eventType:'TASK_RECEIVED'/);
  assert.match(html, /eventType:'TOOL_STARTED'/);
  assert.match(html, /eventType:'TOOL_FINISHED'/);
  assert.match(html, /eventType:'TASK_COMPLETED'/);
  assert.match(html, /safe_metadata: \{ tool:/);
  assert.doesNotMatch(html, /safe_metadata:\s*\{[^}]*args:\s*call\.args/);
});

test('Workflow Studio palette supports click and drag-drop node creation', () => {
  assert.match(html, /draggable="true" class="w-full/);
  assert.match(html, /ondragstart=event=>event\.dataTransfer\?\.setData/);
  assert.match(html, /wfCanvas\.ondrop=event=>/);
  assert.match(html, /if\(palette\.some\(item=>item\[0\]===type\)\)addNode\(type\)/);
});

test('Workflow Studio can reload the latest Owner-scoped saved draft', () => {
  assert.match(html, /id="wfStudioLoad"/);
  assert.match(html, /from\('ujang_workflow_definitions'\)\.select\('id,workflow_key,name,version,definition'\)/);
  assert.match(html, /\.eq\('owner_id',state\.user\.id\)\.order\('updated_at'/);
  assert.match(html, /state\.workflowStudioRecordId=row\.id/);
});
