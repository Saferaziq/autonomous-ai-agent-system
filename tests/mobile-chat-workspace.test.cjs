const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const loaderSource = fs.readFileSync('nxa-chat-inline-r2.js', 'utf8');
const loader = { window: {} };
vm.runInNewContext(loaderSource, loader);
const patched = loader.window.__applyNxaChatPatches(fs.readFileSync('nxa-chat-inline-r4.js', 'utf8'));
const bridgeStart = patched.indexOf('window.NXAWorkspaceBridge = Object.freeze(');
const bridgeEnd = patched.indexOf('\n})),', bridgeStart);
assert.ok(bridgeStart >= 0 && bridgeEnd > bridgeStart);
const bridgeSource = patched.slice(bridgeStart, bridgeEnd) + '\n});';

const origin = 'https://autonomous-ai-agent-system.vercel.app';
const owner = 'fixture-owner';
const foreign = 'fixture-other';

function fixture({ url = origin, user = owner, allowed = true, providerCode = 200, registry = 'saved' } = {}) {
  const calls = [];
  const keys = new Map();
  const writes = [];
  const audit = [];
  let time = 1_000_000;
  class FixtureDate extends Date {
    static now() { return time; }
  }
  const ctx = {
    window: {},
    location: { origin: url },
    Date: FixtureDate,
    AbortSignal,
    setTimeout(fn, ms) { time += ms; fn(); },
    logAudit: async (...args) => audit.push(args),
    state: {
      supabase: {
        auth: {
          getSession: async () => ({ data: { session: {
            user: { id: user }, access_token: 'test-auth', provider_token: 'test-oauth'
          } } }),
          async signInWithOAuth(oauth) { calls.push({ oauth }); return { error: null }; }
        },
        from(table) {
          return {
            upsert(rows, options) {
              return {
                async select(fields) {
                  writes.push({ table, rows, options, fields });
                  if (registry === 'denied') return { error: { code: '42501' } };
                  return { data: registry === 'saved' ? rows.map(({ slug, status }) => ({ slug, status })) : [] };
                }
              };
            }
          };
        }
      }
    },
    sessionStorage: { setItem: (k, v) => keys.set(k, v), removeItem: k => keys.delete(k) },
    fetch: async (u, opts) => {
      calls.push({ u, opts });
      return u.startsWith('/') ? Response.json({ ok: allowed }, { status: allowed ? 200 : 403 }) :
        new Response('{}', { status: providerCode });
    }
  };
  vm.runInNewContext(bridgeSource, ctx);
  return { bridge: ctx.window.NXAWorkspaceBridge, calls, keys, writes, audit };
}

test('Workspace redirect requests only the selected service with the canonical return URL', async () => {
  const drive = fixture();
  await drive.bridge.connect('drive');
  assert.equal(drive.calls[0].u, '/api/nxa-autonomous-feed?view=connections');
  assert.equal(drive.calls[1].oauth.provider, 'google');
  assert.equal(drive.calls[1].oauth.options.redirectTo, origin + '/ujang.html');
  assert.match(drive.calls[1].oauth.options.scopes, /drive.metadata.readonly/);
  assert.doesNotMatch(drive.calls[1].oauth.options.scopes, /gmail/);
  assert.doesNotMatch([...drive.keys.values()].join(''), /test-auth|test-oauth/);
  const gmail = fixture();
  await gmail.bridge.connect('gmail');
  assert.match(gmail.calls[1].oauth.options.scopes, /gmail.readonly/);
  assert.doesNotMatch(gmail.calls[1].oauth.options.scopes, /drive/);
});

test('Workspace blocks preview, unknown services, and failed Owner checks before Google redirect', async () => {
  const preview = fixture({ url: 'https://preview.example' });
  await assert.rejects(preview.bridge.connect('drive'));
  assert.equal(preview.calls.length, 0);
  const invalid = fixture();
  await assert.rejects(invalid.bridge.connect('anything'));
  assert.equal(invalid.calls.length, 0);
  const denied = fixture({ allowed: false });
  await assert.rejects(denied.bridge.connect('drive'));
  assert.equal(denied.calls.length, 1);
  assert.equal(denied.keys.size, 0);
});

test('Google callback probes only metadata and confirms only scoped connector records', async () => {
  const drive = fixture();
  assert.equal(await drive.bridge.complete({ service: 'drive', owner: foreign }), 'UNCONFIRMED');
  assert.equal(drive.calls.length, 0);
  assert.equal(await drive.bridge.complete({ service: 'drive', owner }), 'VERIFIED');
  assert.equal(drive.calls[0].u, 'https://www.googleapis.com/drive/v3/about?fields=kind');
  assert.equal(drive.calls[0].opts.redirect, 'error');
  assert.equal(drive.writes.length, 1);
  const [write] = drive.writes;
  assert.equal(write.table, 'ujang_connectors');
  assert.equal(write.fields, 'slug,status');
  assert.equal(write.options.onConflict, 'owner_id,slug');
  assert.equal(write.rows.map(row => row.slug).join(','), 'google-drive,google-workspace');
  assert.ok(write.rows.every(row => row.owner_id === owner));
  assert.doesNotMatch(JSON.stringify(write), /test-auth|test-oauth/);
  assert.equal(drive.audit[0][0], 'WORKSPACE_OAUTH_VERIFIED');

  const gmail = fixture({ providerCode: 403 });
  assert.equal(await gmail.bridge.complete({ service: 'gmail', owner }), 'PERMISSION_REQUIRED');
  assert.equal(gmail.calls[0].u, 'https://gmail.googleapis.com/gmail/v1/users/me/profile?fields=historyId');
  assert.equal(gmail.writes.length, 0);
});

test('Google callback reports an unconfirmed registry on an error or missing write proof', async () => {
  for (const registry of ['denied', 'empty']) {
    const candidate = fixture({ registry });
    assert.equal(await candidate.bridge.complete({ service: 'gmail', owner }), 'VERIFIED_NOT_RECORDED');
    assert.equal(candidate.writes.length, 1);
    assert.equal(candidate.audit.length, 0);
  }
});

test('mobile keeps STOP and composer, hides the duplicate header, and gates Gmail on permission', () => {
  const html = fs.readFileSync('nxa-autonomous.html', 'utf8');
  const css = fs.readFileSync('nxa-dash-b.css', 'utf8');
  const integrations = fs.readFileSync('nxa-core-2.js', 'utf8');
  assert.equal(html, fs.readFileSync('public/nxa-autonomous.html', 'utf8'));
  assert.equal(loaderSource, fs.readFileSync('public/nxa-chat-inline-r2.js', 'utf8'));
  assert.equal(css, fs.readFileSync('public/nxa-dash-b.css', 'utf8'));
  assert.equal(integrations, fs.readFileSync('public/nxa-core-2.js', 'utf8'));
  assert.match(html, /id="emergencyStopMobile"/);
  assert.match(html, /interactive-widget=resizes-content/);
  assert.match(css, /:has\(#nxaChat:not\(\[hidden\]\)\) #view\{display:none\}/);
  assert.match(css, /#nxaChat #mainContent \.ujang-chat-shell\{[^}]*height:auto!important;min-height:0!important/);
  assert.match(css, /:has\(#nxaChat:not\(\[hidden\]\)\) \.main \.topbar\{display:none\}/);
  assert.match(integrations, /gmail\.disabled = true/);
  assert.match(integrations, /gmail\.disabled = !mail\.connected/);
});
