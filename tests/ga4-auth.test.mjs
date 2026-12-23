import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { createGa4Jwt, normalizeGooglePrivateKey } from '../lib/ujang/ga4-auth.js';

const pem=generateKeyPairSync('rsa',{modulusLength:2048}).privateKey.export({type:'pkcs8',format:'pem'}).trim();

test('GA4 private key accepts PEM, escaped JSON value, or the downloaded service-account JSON',()=>{
  assert.equal(normalizeGooglePrivateKey(pem),pem);
  assert.equal(normalizeGooglePrivateKey(JSON.stringify(pem)),pem);
  assert.equal(normalizeGooglePrivateKey(JSON.stringify({type:'service_account',private_key:pem})),pem);
  assert.equal(normalizeGooglePrivateKey('"private_key": '+JSON.stringify(pem)+','),pem);
  assert.throws(()=>normalizeGooglePrivateKey('"private_key": "broken"'),/PRIVATE_KEY_FORMAT_INVALID/);
});

test('GA4 JWT is signed with the normalized service-account key',()=>{
  const jwt=createGa4Jwt({serviceAccountEmail:'reader@example.test',privateKey:pem,
    audience:'https://oauth2.googleapis.com/token',scope:'https://www.googleapis.com/auth/analytics.readonly',now:1700000000});
  const parts=jwt.split('.');
  assert.equal(parts.length,3);
  const claim=JSON.parse(Buffer.from(parts[1],'base64url').toString());
  assert.equal(claim.iss,'reader@example.test');
  assert.equal(claim.exp,1700000300);
});

