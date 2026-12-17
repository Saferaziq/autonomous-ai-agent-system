import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const rootHtml = readFileSync(new URL('../ujang.html', import.meta.url), 'utf8');
const publicHtml = readFileSync(new URL('../public/ujang.html', import.meta.url), 'utf8');

function extractToolParser(html) {
  const start = html.indexOf('    function parseAgentToolResponse(raw) {');
  const end = html.indexOf('    function getUjangTtsVoices()', start);
  assert.notEqual(start, -1, 'tool parser exists');
  assert.notEqual(end, -1, 'tool parser has a closing boundary');
  const source = html.slice(start, end).trim();
  return vm.runInNewContext(`${source}; parseAgentToolResponse`);
}

test('root and public dashboard copies are identical', () => {
  assert.equal(rootHtml, publicHtml);
});

test('inline JavaScript blocks compile without syntax errors', () => {
  const scripts = [...rootHtml.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)];
  let checked = 0;
  for (const [, attrs, source] of scripts) {
    if (/\bsrc\s*=/.test(attrs)) continue;
    if (/type\s*=\s*["'](?:application\/(?:json|ld\+json)|importmap)["']/i.test(attrs)) continue;
    if (!source.trim()) continue;
    assert.doesNotThrow(() => new vm.Script(source), `inline script #${checked + 1}`);
    checked++;
  }
  assert.ok(checked > 0, 'at least one inline script was checked');
});

test('dashboard has no duplicate HTML ids', () => {
  const ids = [...rootHtml.matchAll(/\bid=["']([^"']+)["']/g)].map(match => match[1]);
  const duplicates = ids.filter((id, index) => ids.indexOf(id) !== index);
  assert.deepEqual([...new Set(duplicates)], []);
});

test('tool parser accepts plain text and structured JSON tool calls', () => {
  const parse = extractToolParser(rootHtml);
  assert.deepEqual(JSON.parse(JSON.stringify(parse('Halo Owner, saya siap membantu.'))), {
    kind: 'text', text: 'Halo Owner, saya siap membantu.'
  });
  const valid = parse('{"tool":"supabase_query","args":{"table":"ujang_tasks","filters":{"status":"PENDING"}}}');
  assert.equal(valid.kind, 'tool');
  assert.equal(valid.call.tool, 'supabase_query');
  assert.equal(valid.call.args.filters.status, 'PENDING');
});

test('tool parser blocks malformed payloads and invalid argument shapes', () => {
  const parse = extractToolParser(rootHtml);
  assert.equal(parse('{"tool":"supabase_query","args":').kind, 'invalid_tool');
  assert.equal(parse('{"tool":"bad tool","args":{}}').kind, 'invalid_tool');
  assert.equal(parse('{"tool":"supabase_query","args":[]}').kind, 'invalid_tool');
});

test('tool execution error path does not return the raw model payload', () => {
  const failure = rootHtml.match(/if \(!toolRes\.ok\) \{\s*const message = ('[^']+');\s*await observe\([\s\S]*?throw Error\('TOOL_FAILED'\);/);
  assert.ok(failure);
  assert.match(failure[1], /belum dapat menyelesaikan/);
  const start = rootHtml.indexOf('    function safeAssistantChatText');
  const end = rootHtml.indexOf('    function getUjangTtsVoices', start);
  const render = vm.runInNewContext(rootHtml.slice(start,end)+';safeAssistantChatText', {
    parseAgentToolResponse: extractToolParser(rootHtml), redactConversationSecrets: text => text
  });
  assert.equal(render('Halo Owner.'), 'Halo Owner.');
  for (const payload of ['{"error":"private"}','[{"error":"private"}]','{"tool":"read","args":{}}'])
    assert.doesNotMatch(render(payload), /private|[{}]/);
  assert.doesNotMatch(rootHtml, /catch \{\s*speakUjang\(raw\);\s*return raw;/);
});

test('readability hardening covers both themes and form focus states', () => {
  assert.match(rootHtml, /ujang-readable-theme-hardening/);
  assert.match(rootHtml, /body\[data-nf-theme="light"\]/);
  assert.match(rootHtml, /:focus-visible/);
  assert.match(rootHtml, /::placeholder/);
});


test('tool parser accepts raw JSON and fenced JSON', () => {
  const parse = extractToolParser(rootHtml);
  const raw = '{"tool":"supabase_query","args":{"table":"ujang_skills","limit":10}}';
  assert.equal(parse(raw).kind, 'tool');
  assert.equal(parse('```json\n' + raw + '\n```').kind, 'tool');
});

test('tool parser fails closed for incomplete, malformed, and trailing payloads', () => {
  const parse = extractToolParser(rootHtml);
  assert.equal(parse('{"tool":"supabase_query","args":').kind, 'invalid_tool');
  assert.equal(parse('```json\n{"tool":"supabase_query","args":{}}').kind, 'invalid_tool');
  assert.equal(parse('{"tool":"supabase_query","args":[]}').kind, 'invalid_tool');
  assert.equal(parse('{"tool":"supabase_query","args":{}} extra').kind, 'invalid_tool');
});

test('assistant persistence and bubble rendering sanitize tool-shaped output', () => {
  assert.match(rootHtml, /const safeText = redactConversationSecrets\(role === 'assistant' \? safeAssistantChatText\(text\)/);
  assert.match(rootHtml, /const displayText = safeAssistantChatText\(m\.text\)/);
  assert.match(rootHtml, /function safeAssistantChatText\(value\)/);
});


test('conversation persistence uses owner-scoped outbox and idempotent server upsert', () => {
  assert.match(rootHtml, /function chatOutboxStorageKey\(\)/);
  assert.match(rootHtml, /ujang_chat_outbox_\$\{state\.user\.id\}/);
  assert.match(rootHtml, /idempotency_key: item\.id/);
  assert.match(rootHtml, /onConflict: 'owner_id,idempotency_key', ignoreDuplicates: true/);
  assert.match(rootHtml, /for \(let attempt = 1; attempt <= 3; attempt\+\+\)/);
});

test('conversation history restores server messages and sanitizes assistant output', () => {
  assert.match(rootHtml, /async function loadLatestUjangConversation\(\)/);
  assert.match(rootHtml, /safeAssistantChatText\(m\.content\)/);
  assert.match(rootHtml, /await loadLatestUjangConversation\(\)/);
  assert.match(rootHtml, /await flushChatOutbox\(\)/);
});

test('chat history loads from an owner-scoped cache after authentication', () => {
  assert.match(rootHtml, /function chatHistoryStorageKey\(\)/);
  assert.match(rootHtml, /safeStorageGet\(chatHistoryStorageKey\(\), '\[\]'\)/);
  assert.match(rootHtml, /state\.chatHistory = Array\.isArray\(parsed\) \? parsed\.filter\(/);
  assert.doesNotMatch(rootHtml, /safeStorageGet\('ujang_chat_history'\)/);
});


test('chat history cache is scoped to the authenticated owner', () => {
  assert.match(rootHtml, /function chatHistoryStorageKey\(\)/);
  assert.match(rootHtml, /ujang_chat_history_\$\{state\.user\.id\}/);
  assert.doesNotMatch(rootHtml, /safeStorageGet\('ujang_chat_history'\)/);
});

test('chat persistence retries thrown network errors and flushes when online', () => {
  assert.match(rootHtml, /catch \(networkError\)/);
  assert.match(rootHtml, /window\.addEventListener\('online', \(\) => \{ void flushChatOutbox\(\); \}\)/);
  assert.match(rootHtml, /attempt \* 700/);
});


test('chat UI exposes a live progress road without revealing internal reasoning', () => {
  assert.match(rootHtml, /function renderThinkingRoadHtml\(\)/);
  assert.match(rootHtml, /UJANG sedang bekerja/);
  assert.match(rootHtml, /Instruksi diterima/);
  assert.match(rootHtml, /Memproses permintaan/);
  assert.match(rootHtml, /Menjalankan proses/);
  assert.match(rootHtml, /Menyiapkan jawaban/);
  assert.match(rootHtml, /aria-live="polite"/);
  assert.match(rootHtml, /setThinkingRoad\('tool','UJANG · '\+agHint\+' · Memeriksa izin '\+safeTool\)/);
  assert.match(rootHtml, /Jawaban selesai/);
  assert.match(rootHtml, /Proses dihentikan/);
  assert.match(rootHtml, /Proses gagal/);
  assert.match(rootHtml, /finishThinkingRoad\(\)/);
});

test('natural Flow status routes read-only questions to the scoped tool', () => {
  const source=readFileSync(new URL('../public/ujang.html',import.meta.url),'utf8');
  const block=source.match(/const flowStatus = ([\s\S]+?);\s*let reply;/)?.[1];
  assert.ok(block);
  const accepts=new Function('prompt','photoPayload','attachmentContext','return '+block);
  for(const text of ['UJANG, gue mau cek apakah worker Flow lo sudah jalan dari VPS Ubuntu.','VPS Ubuntu udah konek?','Periksa status scheduler tanpa buat tugas.'])assert.equal(accepts(text,false,''),true);
  assert.equal(accepts('Tolong cek status pesanan',false,''),false);
  assert.equal(accepts('Cek VPS',true,''),false);
  assert.equal(accepts('Cek VPS',false,'lampiran'),false);
  assert.match(source,/explicit\?explicit\[1\]\.toLowerCase\(\):'ujang_flow_status'/);
  assert.match(source,/Ini catatan Supabase, bukan log VPS langsung/);
});

test('free chat topics do not automatically import Owner memory or private Google context', () => {
  const source=readFileSync(new URL('../public/ujang.html',import.meta.url),'utf8');
  const fn=source.slice(source.indexOf('    async function callAiProvider(prompt)'),source.indexOf('      const autoExportTaskPdfToDrive'));
  assert.match(fn,/Bahas topik apa pun yang ditanyakan Owner/);
  assert.match(fn,/Hanya tugas operasional yang dijalankan harus untuk NexaFlow/);
  assert.ok(fn.indexOf("state.opMode === 'friend'")<fn.indexOf('verifiedSkillPool()'));
  assert.doesNotMatch(fn,/state\.memory|state\.lastGoogleContext/);
  assert.match(source,/return fail\('BLOCKED','Inbox dan file pribadi Owner tidak dapat diakses melalui chat\.'\)/);
});
