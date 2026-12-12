import { applyStrictCors, verifyOwnerSession } from '../lib/ujang/security.js';

export default async function handler(req, res) {
  const cors = applyStrictCors(req, res, 'GET, POST, OPTIONS');
  if (!cors.ok) return res.status(403).json({ ok: false, status: 'CORS_FORBIDDEN', reason: 'Origin tidak diizinkan.' });
  if (req.method === 'OPTIONS') return res.status(200).end();

  const auth = await verifyOwnerSession(req);
  if (!auth.ok) return res.status(auth.status).json({ ok: false, status: auth.code, reason: auth.reason });

  const target = (req.query && req.query.url) || '';
  if (!target || !/^https?:\/\//i.test(target)) {
    return res.status(400).json({ ok: false, status: 'FAILED', reason: 'URL tidak valid (harus http/https).' });
  }
  try {
    const resp = await fetch(target, {
      headers: { 'User-Agent': 'UJANG-Agent/1.8 (+https://nexaflow-kas.vercel.app)' }
    });
    const html = await resp.text();
    const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
    const title = titleMatch ? titleMatch[1].replace(/\s+/g, ' ').trim() : target;
    const text = html
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<[^>]+>/g, ' ')
      .replace(/&nbsp;/g, ' ')
      .replace(/&amp;/g, '&')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 4000);
    return res.status(200).json({ ok: resp.ok, status: resp.ok ? 'VERIFIED' : 'FAILED', title, text });
  } catch (err) {
    return res.status(500).json({ ok: false, status: 'FAILED', reason: err.message });
  }
}
