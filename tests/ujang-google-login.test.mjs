import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const html = readFileSync(new URL('../public/ujang.html', import.meta.url), 'utf8');

test('UJANG initializes auth only against the explicitly allowed Supabase project', () => {
  assert.match(html, /configuredProjectRef !== 'lhqinxxgwsrduzdcxpox'/);
  assert.doesNotMatch(html, /configuredProjectRef === 'lhqinxxgwsrduzdcxpox'[\s\S]{0,350}Koneksi diblokir:[^\n]*APK Kas/);
});

test('Google Owner login requests identity scopes only', () => {
  assert.match(html, /scopes: 'openid email profile'/);
  assert.doesNotMatch(html, /googleLoginBtn[\s\S]{0,1200}gmail\.readonly/);
  assert.match(html, /new URL\('\/ujang\.html', window\.location\.origin\)/);
});
