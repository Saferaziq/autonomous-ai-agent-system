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
  assert.match(rootHtml, /const safeMessage = 'Eksekusi tool gagal\. UJANG tidak menampilkan payload internal/);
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
  assert.match(rootHtml, /const safeText = role === 'assistant' \? safeAssistantChatText\(text\)/);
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
  assert.match(rootHtml, /state\.chatHistory = Array\.isArray\(parsed\) \? parsed : \[\]/);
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
  assert.match(rootHtml, /setThinkingRoad\('tool', 'Menjalankan layanan: ' \+ call\.tool\)/);
  assert.match(rootHtml, /finishThinkingRoad\(\)/);
});
