import test from 'node:test';
import assert from 'node:assert/strict';

test('vault refuses to derive its encryption key from the service-role credential', async () => {
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-role-secret-that-must-not-be-used';
  delete process.env.UJANG_VAULT_KEY;
  const vault = await import('../api/connectors.js?test=no-dedicated-vault-key');
  assert.throws(() => vault.encryptSecret('provider-token'), /UJANG_VAULT_KEY khusus belum diset/);
});

test('vault encrypts and decrypts with a dedicated stable key and returns only a mask', async () => {
  process.env.UJANG_VAULT_KEY = 'test-only-dedicated-ujang-vault-key-32-bytes-minimum';
  const vault = await import('../api/connectors.js?test=dedicated-vault-key');
  const encrypted = vault.encryptSecret('provider-token-123456');
  assert.equal(typeof encrypted.encrypted_value, 'string');
  assert.equal(typeof encrypted.iv_hex, 'string');
  assert.equal(typeof encrypted.auth_tag_hex, 'string');
  assert.equal(encrypted.masked_hint.includes('provider-token-123456'), false);
  assert.equal(vault.decryptSecret(encrypted), 'provider-token-123456');
});

test('vault rejects an undersized dedicated encryption key', async () => {
  process.env.UJANG_VAULT_KEY = 'short';
  const vault = await import('../api/connectors.js?test=short-vault-key');
  assert.throws(() => vault.encryptSecret('provider-token'), /minimal 32 byte/);
});
