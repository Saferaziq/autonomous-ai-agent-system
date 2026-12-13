import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { telegram } from '../cloudflare/telegram.mjs';

const owner = 'fa2c2a90-46b7-4633-bd89-6571aa6f9e37';
const token = '123456789:ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijk';

function encryptedVaultRow(value, vaultSecret) {
  const key = crypto.createHash('sha256').update(vaultSecret).digest();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
  return {
    encrypted_value: encrypted.toString('base64'),
    iv_hex: iv.toString('hex'),
    auth_tag_hex: cipher.getAuthTag().toString('hex')
  };
}

function response(status, value) {
  return new Response(JSON.stringify(value), {
    status,
    headers: { 'Content-Type': 'application/json' }
  });
}


test('Telegram registration validates the Owner session through the existing owner-scoped RLS policy', async () => {
  const vaultSecret = 'test-vault-secret-material-at-least-32-bytes';
  const row = encryptedVaultRow(token, vaultSecret);
  const telegramCalls = [];
  const seen = [];
  const fetcher = async (input, init = {}) => {
    const url = String(input);
    seen.push(url);
    if (url === 'https://lhqinxxgwsrduzdcxpox.supabase.co/rest/v1/ujang_settings?select=owner_id&owner_id=eq.'+owner) {
      assert.equal(init.headers.apikey, 'fixture-service-key');
      assert.equal(init.headers.Authorization, 'Bearer fixture-owner-session');
      return new Response(null, { status: 308, headers: { Location: '/rest/v1/ujang_settings/?select=owner_id&owner_id=eq.'+owner } });
    }
    if (url === 'https://lhqinxxgwsrduzdcxpox.supabase.co/rest/v1/ujang_settings/?select=owner_id&owner_id=eq.'+owner)
      return response(200, [{ owner_id: owner }]);
    if (url.includes('/rest/v1/ujang_settings/?select=emergency_stopped')) { assert.deepEqual(init.headers, { apikey:'fixture-service-key', 'Content-Type':'application/json', Authorization:'Bearer fixture-owner-session' }); return response(200, [{ emergency_stopped: false }]); }
    if (url.includes('/rest/v1/ujang_connector_runtime_controls/?')) { assert.deepEqual(init.headers, { apikey:'fixture-service-key', 'Content-Type':'application/json', Authorization:'Bearer fixture-owner-session' }); return response(200, [{ master_stop: false }]); }
    if (url.includes('/rest/v1/ujang_secrets_vault/?')) { assert.deepEqual(init.headers, { apikey:'fixture-service-key', 'Content-Type':'application/json', Authorization:'Bearer fixture-owner-session' }); return response(200, [row]); }
    if (url.startsWith('https://api.telegram.org/')) {
      telegramCalls.push(url);
      return response(401, { ok: false, description: 'Unauthorized' });
    }
    throw new Error('Unexpected test request');
  };
  const request = new Request('https://worker.example/api/telegram-register', {
    method: 'POST', headers: { Authorization: 'Bearer fixture-owner-session' }
  });
  const result = await telegram(request, {
    SUPABASE_SERVICE_ROLE_KEY: 'fixture-service-key',
    SUPABASE_URL: 'https://lhqinxxgwsrduzdcxpox.supabase.co',
    UJANG_OWNER_USER_ID: owner,
    UJANG_VAULT_KEY: vaultSecret
  }, fetcher);
  const body = await result.json();
  const safeBody = JSON.stringify(body);
  assert.equal(body.status, 'TELEGRAM_GETME_FAILED_401');
  assert.ok(seen.some(url => url.includes('/rest/v1/ujang_settings?select=owner_id')));
  assert.ok(seen.some(url => url.includes('/rest/v1/ujang_settings/?select=owner_id')));
  assert.equal(seen.some(url => url.includes('/auth/v1/user')), false);
  assert.equal(telegramCalls.length, 1);
  assert.equal(safeBody.includes('fixture-owner-session'), false);
  assert.equal(safeBody.includes('fixture-service-key'), false);
  assert.equal(safeBody.includes('123456789:'), false);
});
test('Telegram registration returns safe phase and HTTP status without exposing the bot token', async () => {
  const vaultSecret = 'test-vault-secret-material-at-least-32-bytes';
  const row = encryptedVaultRow(token, vaultSecret);
  const telegramCalls = [];
  const fetcher = async (input, init = {}) => {
    const url = String(input);
    if (url.includes('/rest/v1/ujang_settings?select=owner_id&owner_id=eq.')) {
      assert.equal(init.headers.Authorization, 'Bearer owner-session');
      return response(200, [{ owner_id: owner }]);
    }
    if (url.includes('/rest/v1/ujang_settings/?select=emergency_stopped')) {
      assert.equal(init.headers.apikey, 'fixture-service-key');
      assert.equal(init.headers.Authorization, 'Bearer owner-session');
      return response(200, [{ emergency_stopped: false }]);
    }
    if (url.includes('/rest/v1/ujang_connector_runtime_controls/?')) {
      assert.equal(init.headers.apikey, 'fixture-service-key');
      assert.equal(init.headers.Authorization, 'Bearer owner-session');
      return response(200, [{ master_stop: false }]);
    }
    if (url.includes('/rest/v1/ujang_secrets_vault/?')) {
      assert.equal(init.headers.apikey, 'fixture-service-key');
      assert.equal(init.headers.Authorization, 'Bearer owner-session');
      return response(200, [row]);
    }
    if (url.startsWith('https://api.telegram.org/')) {
      telegramCalls.push(url);
      return response(401, { ok: false, description: 'Unauthorized' });
    }
    throw new Error('Unexpected test request');
  };

  const request = new Request('https://worker.test/api/telegram-register', {
    method: 'POST',
    headers: {
      Origin: 'https://autonomous-ai-agent-system.vercel.app',
      Authorization: 'Bearer owner-session'
    }
  });
  const result = await telegram(request, {
    SUPABASE_SERVICE_ROLE_KEY: 'fixture-service-key',
    UJANG_VAULT_KEY: vaultSecret,
    SUPABASE_URL: 'https://lhqinxxgwsrduzdcxpox.supabase.co',
    UJANG_OWNER_USER_ID: owner
  }, fetcher);
  const body = await result.json();

  assert.equal(result.status, 502);
  assert.equal(body.status, 'TELEGRAM_GETME_FAILED_401');
  assert.equal(telegramCalls.length, 1);
  assert.equal(JSON.stringify(body).includes(token), false);
  assert.equal(JSON.stringify(body).includes(vaultSecret), false);
});


test('Telegram owner auth refuses cross-origin redirects without forwarding the Owner session', async () => {
  const seen = [];
  const fetcher = async (input, init = {}) => {
    const url = String(input);
    seen.push(url);
    if (url.includes('/rest/v1/ujang_settings?select=owner_id&owner_id=eq.'))
      return new Response(null, { status: 302, headers: { Location: 'https://attacker.example/collect' } });
    throw new Error('Unexpected test request');
  };
  const request = new Request('https://worker.test/api/telegram-register', {
    method: 'POST', headers: { Authorization: 'Bearer fixture-owner-session' }
  });
  const result = await telegram(request, {
    SUPABASE_SERVICE_ROLE_KEY: 'fixture-service-key',
    UJANG_VAULT_KEY: 'test-vault-secret-material-at-least-32-bytes',
    SUPABASE_URL: 'https://lhqinxxgwsrduzdcxpox.supabase.co',
    UJANG_OWNER_USER_ID: owner
  }, fetcher);
  assert.equal((await result.json()).status, 'TELEGRAM_OWNER_AUTH_REDIRECT_BLOCKED_FAILED');
  assert.equal(seen.some(url => url.startsWith('https://attacker.example/')), false);
});
