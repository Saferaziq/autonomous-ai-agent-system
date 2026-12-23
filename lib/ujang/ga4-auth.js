import { sign } from 'node:crypto';

const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url');

export function normalizeGooglePrivateKey(raw) {
  let value=String(raw||'').trim();
  if (!value) throw Error('PRIVATE_KEY_MISSING');
  try {
    const candidate=/^"private_key"\s*:/.test(value)
      ? '{'+value.replace(/,\s*$/,'')+'}' : value;
    const parsed=JSON.parse(candidate);
    if (parsed && typeof parsed==='object' && typeof parsed.private_key==='string') value=parsed.private_key;
    else if (typeof parsed==='string') value=parsed;
  } catch {
    // A bare PEM value is expected to be non-JSON.
  }
  value=String(value).trim().replaceAll('\\n','\n').replaceAll('\r\n','\n');
  if (!/^-----BEGIN PRIVATE KEY-----\n[\s\S]+\n-----END PRIVATE KEY-----$/.test(value))
    throw Error('PRIVATE_KEY_FORMAT_INVALID');
  return value;
}

export function createGa4Jwt({serviceAccountEmail,privateKey,audience,scope,now}) {
  const email=String(serviceAccountEmail||'').trim();
  if (!email || !audience || !scope || !Number.isInteger(now)) throw Error('GA4_JWT_INPUT_INVALID');
  const body=encode({alg:'RS256',typ:'JWT'})+'.'+encode({iss:email,scope,aud:audience,iat:now,exp:now+300});
  return body+'.'+sign('RSA-SHA256',Buffer.from(body),normalizeGooglePrivateKey(privateKey)).toString('base64url');
}

