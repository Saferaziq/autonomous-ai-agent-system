import test from 'node:test';
import vm from 'node:vm';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const html = readFileSync(new URL('../public/ujang.html', import.meta.url), 'utf8');

test('UJANG initializes auth only against the explicitly allowed Supabase project', () => {
  assert.match(html, /configuredProjectRef !== 'lhqinxxgwsrduzdcxpox'/);
  assert.doesNotMatch(html, /configuredProjectRef === 'lhqinxxgwsrduzdcxpox'[\s\S]{0,350}Koneksi diblokir:[^\n]*APK Kas/);
});

test('Google Owner login requests identity scopes only', async () => {
  const button = {};
  const requests = [];
  const setup = html.slice(html.indexOf('    async function connectGoogleWorkspace('),
    html.indexOf("    if ('serviceWorker' in navigator)", html.indexOf('    async function connectGoogleWorkspace(')));
  vm.runInNewContext(setup, {document:{getElementById:()=>button}, URL,
    window:{location:{origin:'https://fixture.invalid'}}, invalidateGoogleOAuthToken(){},
    state:{supabase:{auth:{signInWithOAuth:async request=>{requests.push(request);return {};}}}}});
  await button.onclick({type:'click'});
  assert.equal(requests.length,1);
  assert.equal(requests[0].provider,'google');
  assert.equal(requests[0].options.scopes,'openid email profile');
  assert.doesNotMatch(html, /googleLoginBtn[\s\S]{0,1200}gmail\.readonly/);
  assert.match(html, /new URL\('\/ujang\.html', window\.location\.origin\)/);
});
