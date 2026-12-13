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


test('Telegram registration reports safe Owner Auth network phase without exposing credentials', async () => {
  const vaultSecret = 'test-vault-secret-material-at-least-32-bytes';
  const telegramCalls = [];
  const fetcher = async (input) => {
    const url = String(input);
    if (url.endsWith('/auth/v1/user')) throw new TypeError('network failure with secret data');
    if (url.startsWith('https://api.telegram.org/')) telegramCalls.push(url);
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
  assert.equal(body.status, 'TELEGRAM_OWNER_AUTH_UNREACHABLE_FAILED');
  assert.equal(telegramCalls.length, 0);
  assert.doesNotMatch(JSON.stringify(body), /fixture-owner-session|fixture-service-key|network failure/);
});

test('Telegram registration returns safe phase and HTTP status without exposing the bot token', async () => {
  const vaultSecret = 'test-vault-secret-material-at-least-32-bytes';
  const row = encryptedVaultRow(token, vaultSecret);
  const telegramCalls = [];
  const fetcher = async (input) => {
    const url = String(input);
    if (url.endsWith('/auth/v1/user')) return response(200, { id: owner });
    if (url.includes('/rest/v1/ujang_settings?')) return response(200, [{ emergency_stopped: false }]);
    if (url.includes('/rest/v1/ujang_connector_runtime_controls?')) return response(200, [{ master_stop: false }]);
    if (url.includes('/rest/v1/ujang_secrets_vault?')) return response(200, [row]);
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

test('Telegram owner verification follows only the same-origin Supabase auth redirect', async () => {
  const vaultSecret = 'test-vault-secret-material-at-least-32-bytes';
  const seen = [];
  const fetcher = async (input) => {
    const url = String(input);
    seen.push(url);
    if (url === 'https://lhqinxxgwsrduzdcxpox.supabase.co/auth/v1/user')
      return new Response(null, { status: 302, headers: { Location: '/auth/v1/user/' } });
    if (url === 'https://lhqinxxgwsrduzdcxpox.supabase.co/auth/v1/user/')
      return response(200, { id: owner });
    if (url.includes('/rest/v1/ujang_settings?')) return response(200, [{ emergency_stopped: true }]);
    if (url.includes('/rest/v1/ujang_connector_runtime_controls?')) return response(200, [{ master_stop: false }]);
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
  assert.equal((await result.json()).status, 'STOP_OR_UNKNOWN');
  assert.ok(seen.includes('https://lhqinxxgwsrduzdcxpox.supabase.co/auth/v1/user/'));
  assert.ok(seen.every(url => !url.includes('fixture-owner-session')));
});

test('Telegram owner verification blocks cross-origin auth redirects', async () => {
  const fetcher = async (input) => {
    if (String(input).endsWith('/auth/v1/user'))
      return new Response(null, { status: 302, headers: { Location: 'https://attacker.example/collect' } });
    throw new Error('Unexpected request');
  };
  const request = new Request('https://worker.example/api/telegram-register', {
    method: 'POST', headers: { Authorization: 'Bearer fixture-owner-session' }
  });
  const result = await telegram(request, {
    SUPABASE_SERVICE_ROLE_KEY: 'fixture-service-key',
    SUPABASE_URL: 'https://lhqinxxgwsrduzdcxpox.supabase.co',
    UJANG_OWNER_USER_ID: owner,
    UJANG_VAULT_KEY: 'test-vault-secret-material-at-least-32-bytes'
  }, fetcher);
  assert.equal((await result.json()).status, 'TELEGRAM_OWNER_AUTH_REDIRECT_BLOCKED_FAILED');
});
