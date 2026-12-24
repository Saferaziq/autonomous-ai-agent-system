import { lookup } from 'node:dns/promises';
import http from 'node:http';
import https from 'node:https';
import { applyStrictCors, verifyOwnerSession, checkRuntimeStops, FORBIDDEN_HRD_KAS_REGEX } from './security.js';

const MAX_BYTES = 160 * 1024;
const MAX_REDIRECTS = 3;
const ISOLATED_LINK = /(?:^|[^a-z0-9])(?:kas(?:ir)?|hrd|asnet|addr|adi[\s._-]+sanggoro)(?=$|[^a-z0-9])/i;

function publicIPv4(address) {
  const parts = String(address).split('.');
  if (parts.length !== 4 || parts.some(part => !/^\d{1,3}$/.test(part) || Number(part) > 255)) return false;
  const [a, b, c] = parts.map(Number);
  return !(a === 0 || a === 10 || a === 127 || a >= 224 ||
    (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && (b === 0 || b === 168 || (b === 88 && c === 99))) ||
    (a === 198 && (b === 18 || b === 19 || (b === 51 && c === 100))) ||
    (a === 203 && b === 0 && c === 113));
}

function targetUrl(value, base) {
  if (typeof value !== 'string' || value.length > 2048) throw Error('INVALID_URL');
  let url;
  try { url = new URL(value, base); } catch { throw Error('INVALID_URL'); }
  const host = url.hostname.replace(/\.$/, '');
  const scope = decodeURIComponent(url.hostname + url.pathname + url.search);
  const privateQuery = [...url.searchParams.keys()].some(key => /^(?:token|access_token|refresh_token|api_key|apikey|password|signature|sig|x-amz-.+|x-goog-.+)$/i.test(key));
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.port ||
      !host.includes('.') || /\.(?:local|localhost|internal|test|invalid|onion)$/i.test(host) ||
      privateQuery || ISOLATED_LINK.test(scope) || FORBIDDEN_HRD_KAS_REGEX.test(scope)) {
    throw Error('URL_BLOCKED');
  }
  url.hash = '';
  return url;
}

function requestPublic(url, pinnedAddress, signal) {
  const transport = url.protocol === 'https:' ? https : http;
  return new Promise((resolve, reject) => {
    const req = transport.get(url, {
      agent: false,
      family: 4,
      signal,
      lookup: (_name, _options, callback) => callback(null, pinnedAddress, 4),
      headers: { Accept: 'text/html, text/plain, application/xhtml+xml', 'User-Agent': 'NexaFlow-NXA-PublicReader/1.0' }
    }, resolve);
    req.on('error', reject);
  });
}

export async function readPublicPage(value, { resolveHost = lookup, request = requestPublic,
  signal = AbortSignal.timeout(8500), inspectStructuredData, preferArticle = false, maxBytes = MAX_BYTES } = {}) {
  let url = targetUrl(value);
  const visited = new Set();
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    if (signal.aborted) throw Error('UPSTREAM_UNAVAILABLE');
    if (visited.has(url.href)) throw Error('REDIRECT_LIMIT');
    visited.add(url.href);
    const addresses = await resolveHost(url.hostname, { family: 4, all: true });
    if (!addresses.length || addresses.some(item => !publicIPv4(item.address))) throw Error('URL_BLOCKED');
    const resp = await request(url, addresses[0].address, signal);
    const http = resp.statusCode;
    if ([301, 302, 303, 307, 308].includes(http)) {
      const next = resp.headers.location;
      resp.destroy();
      if (!next || hop >= MAX_REDIRECTS) throw Error('REDIRECT_LIMIT');
      url = targetUrl(next, url);
      continue;
    }
    if (http < 200 || http >= 300) {
      resp.destroy();
      return { ok: false, status: 'UPSTREAM_HTTP_ERROR', http_status: http, url: url.href };
    }
    const type = String(resp.headers['content-type'] || '');
    if (!/^(?:text\/(?:html|plain)|application\/xhtml\+xml)(?:\s*;|$)/i.test(type)) {
      resp.destroy();
      return { ok: false, status: 'UNSUPPORTED_CONTENT', http_status: http, url: url.href };
    }
    const byteLimit = Math.max(MAX_BYTES, Math.min(768 * 1024, Number.isInteger(maxBytes) ? maxBytes : MAX_BYTES));
    const chunks = [];
    let size = 0;
    for await (const chunk of resp) {
      const remaining = byteLimit - size;
      chunks.push(chunk.subarray(0, remaining));
      size += Math.min(remaining, chunk.length);
      if (size >= byteLimit) break;
    }
    const body = Buffer.concat(chunks).toString('utf8');
    const html = !/^text\/plain/i.test(type);
    const plain = text => text.replace(/&nbsp;|&#160;/gi, ' ').replace(/&amp;/gi, '&').replace(/\s+/g, ' ').trim();
    const title = plain(html ? body.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] || url.hostname : url.hostname).slice(0, 180);
    const article = preferArticle && html ? body.match(/<article\b[^>]*>([\s\S]*?)<\/article\s*>/i)?.[1] || body.match(/<main\b[^>]*>([\s\S]*?)<\/main\s*>/i)?.[1] || body : body;
    const excerpt = plain(html ? article.replace(/<!--[^]*?-->/g, ' ')
      .replace(/<(script|style|head|noscript|template|nav|footer)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, ' ')
      .replace(/<[^>]+>/g, ' ') : body).slice(0, 4000);
    return { ok: Boolean(excerpt), status: excerpt ? 'VERIFIED' : 'EMPTY_CONTENT',
      http_status: http, url: url.href, title, text: excerpt,
      ...(html && typeof inspectStructuredData === 'function' ? { structuredSignals: inspectStructuredData(body) } : {}) };
  }
  throw Error('REDIRECT_LIMIT');
}

export default async function handler(req, res) {
  const cors = applyStrictCors(req, res, 'GET, OPTIONS');
  if (!cors.ok) return res.status(403).json({ ok: false, status: 'CORS_FORBIDDEN' });
  if (req.method === 'OPTIONS') return res.status(200).end();
  res.setHeader('Cache-Control', 'private, no-store');
  if (req.method !== 'GET') return res.status(405).json({ ok: false, status: 'METHOD_NOT_ALLOWED' });
  const auth = await verifyOwnerSession(req);
  if (!auth.ok) return res.status(auth.status).json({ ok: false, status: auth.code });
  const stop = await checkRuntimeStops({ ...auth, ownerId: auth.user.id });
  if (!stop.ok) return res.status(stop.status).json({ ok: false, status: stop.code });
  try {
    const result = await readPublicPage(req.query?.url);
    return res.status(result.ok ? 200 : 422).json(result);
  } catch (error) {
    const status = ['INVALID_URL', 'URL_BLOCKED', 'REDIRECT_LIMIT'].includes(error?.message)
      ? error.message : 'UPSTREAM_UNAVAILABLE';
    return res.status(status === 'URL_BLOCKED' ? 403 : status === 'INVALID_URL' ? 400 : 502).json({ ok: false, status });
  }
}
