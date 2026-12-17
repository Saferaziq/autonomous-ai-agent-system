import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const r4 = fs.readFileSync(new URL('../nxa-chat-inline-r4.js', import.meta.url), 'utf8');

test('NXA initializes auth only against the explicitly allowed Supabase project and legacy dashboards are removed', () => {
  assert.match(r4, /https:\/\/lhqinxxgwsrduzdcxpox\.supabase\.co/);
  assert.match(r4, /target Supabase tidak cocok dengan project NXA yang diizinkan/);
  for (const removed of ['ujang.html', 'public/ujang.html', 'nxa-chat-inline-r1.js', 'public/nxa-chat-inline-r1.js', 'nxa-chat-inline-r3.js', 'public/nxa-chat-inline-r3.js']) {
    assert.equal(fs.existsSync(new URL('../' + removed, import.meta.url)), false, `Expected legacy file ${removed} to be deleted`);
  }
});

test('Google Owner login requests identity scopes only by default', () => {
  const idx = r4.indexOf('document.getElementById("googleLoginBtn").onclick=');
  assert.ok(idx > 0, 'Expected googleLoginBtn handler in nxa-chat-inline-r4.js');
  const snippet = r4.slice(idx, idx + 750);
  assert.match(snippet, /onclick=\(\)=>async function\(workspace=!1\)/);
  assert.match(snippet, /:"openid email profile"/);
});
