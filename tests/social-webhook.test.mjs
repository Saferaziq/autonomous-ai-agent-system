import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { verifyMetaSignature } from '../api/social-webhook.js';
import { readFileSync } from 'node:fs';

const source = readFileSync(new URL('../api/social-webhook.js', import.meta.url), 'utf8');

test('WhatsApp webhook verifies Meta HMAC signature before parsing and storing events', () => {
  const verify = source.indexOf("if (!verifyMetaSignature(raw,signature,appSecret))");
  const parse = source.indexOf("payload=JSON.parse(raw.toString('utf8'))");
  const store = source.indexOf("restWrite(sbUrl,serviceKey,'ujang_social_accounts'");
  assert.ok(verify > 0 && parse > verify && store > parse);
  assert.match(source, /createHmac\('sha256',String\(appSecret\)\)/);
  assert.match(source, /RAW_BODY_REQUIRED/);
});

test('WhatsApp webhook writes only UJANG social inbox tables and never sends auto replies', () => {
  for (const table of ['ujang_social_accounts','ujang_social_conversations','ujang_social_messages','ujang_social_events']) {
    assert.ok(source.includes(table));
  }
  assert.match(source, /autoReplySent:false/);
  assert.doesNotMatch(source, /messages\.send|graph\.facebook\.com\/v\d+\/.*\/messages/);
  assert.doesNotMatch(source, /ujang_clients|hrd_|kas_/);
});

test('webhook secret is resolved from owner-scoped encrypted vault', () => {
  assert.match(source, /vaultSecret\('WA_VERIFY_TOKEN'/);
  assert.match(source, /vaultSecret\('META_APP_SECRET'/);
  assert.match(source, /owner_id=eq\.\$\{encodeURIComponent\(ownerId\)\}/);
  assert.match(source, /decryptSecret\(rows\[0\]\)/);
});

test('WhatsApp delivery callbacks update message state and append deduplicated status events', () => {
  assert.match(source, /WHATSAPP_DELIVERY_STATUS/);
  assert.ok(source.includes('external_event_id:`status:${externalMessageId}:${state}:${eventStamp}`'));
  assert.match(source, /delivery_status:mapped/);
});

test('Meta webhook HMAC verifier accepts only the exact signed raw body', () => {
  const secret = 'test-meta-app-secret';
  const raw = Buffer.from('{"object":"whatsapp_business_account","entry":[]}', 'utf8');
  const signature = 'sha256=' + crypto.createHmac('sha256', secret).update(raw).digest('hex');
  assert.equal(verifyMetaSignature(raw, signature, secret), true);
  assert.equal(verifyMetaSignature(raw, signature, 'wrong-secret'), false);
  assert.equal(verifyMetaSignature(Buffer.from(raw.toString() + ' '), signature, secret), false);
  assert.equal(verifyMetaSignature(null, signature, secret), false);
});
