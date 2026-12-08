import { applyStrictCors, verifyOwnerSession } from './_security.js';

export default async function handler(req, res) {
  const cors = applyStrictCors(req, res, 'GET, POST, OPTIONS');
  if (!cors.ok) return res.status(403).json({ ok: false, status: 'CORS_FORBIDDEN', reason: 'Origin tidak diizinkan.' });
  if (req.method === 'OPTIONS') return res.status(200).end();

  const auth = await verifyOwnerSession(req);
  if (!auth.ok) return res.status(auth.status).json({ ok: false, status: auth.code, reason: auth.reason });

  const q = String((req.query && req.query.q) || '').trim();
  if (!q) return res.status(400).json({ ok: false, status: 'FAILED', reason: 'Query pencarian kosong.' });

  const ua = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
  const cleanHtml = (t) => String(t || '').replace(/<!\[CDATA\[|\]\]>/g, '').replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#x27;/g, "'").replace(/\s+/g, ' ').trim();
  const stop = new Set(['yang','dan','di','ke','dari','untuk','atau','dengan','kota','area','ini','itu','terbaru','hits','2025','2026']);
  const keywords = q.toLowerCase().replace(/[^a-z0-9\s]/g, ' ').split(/\s+/).filter(w => w.length >= 3 && !stop.has(w));
  const isRelevant = (title, snippet) => {
    if (!keywords.length) return true;
    const hay = `${title} ${snippet}`.toLowerCase();
    return keywords.some(k => hay.includes(k));
  };

  const results = [];
  const pushUnique = (item) => {
    if (!item.title || !item.url || !isRelevant(item.title, item.snippet || '')) return;
    if (!results.some(r => r.url === item.url)) results.push(item);
  };

  // 0. Google Custom Search JSON API (Primary Google Web Search if configured)
  const cseKey = (process.env.GOOGLE_CSE_API_KEY || '').trim();
  const cseCx = (process.env.GOOGLE_CSE_CX || '').trim();
  if (cseKey && cseCx) {
    try {
      const gUrl = `https://www.googleapis.com/customsearch/v1?key=${encodeURIComponent(cseKey)}&cx=${encodeURIComponent(cseCx)}&q=${encodeURIComponent(q)}&gl=id&hl=id&num=6`;
      const gRes = await fetch(gUrl, { headers: { 'User-Agent': ua } });
      if (gRes.ok) {
        const gData = await gRes.json();
        for (const it of (gData.items || [])) {
          pushUnique({ title: it.title, url: it.link, snippet: it.snippet || 'Google Search', category: 'google_web' });
        }
      }
    } catch {}
  }

  // 1. Google News RSS Indonesia (reliable from Vercel)
  try {
    const gn = await fetch(`https://news.google.com/rss/search?q=${encodeURIComponent(q)}&hl=id&gl=ID&ceid=ID:id`, { headers: { 'User-Agent': ua } });
    if (gn.ok) {
      const xml = await gn.text();
      for (const it of xml.split('<item>').slice(1, 8)) {
        const title = cleanHtml((it.match(/<title>([\s\S]*?)<\/title>/i) || [])[1]);
        const url = cleanHtml((it.match(/<link>([\s\S]*?)<\/link>/i) || [])[1]);
        pushUnique({ title, url, snippet: 'Google News ID', category: 'news' });
      }
    }
  } catch {}

  // 2. Bing News & Web RSS Indonesia (strictly filtered by isRelevant)
  if (results.length < 4) {
    for (const ep of [
      `https://www.bing.com/news/search?q=${encodeURIComponent(q)}&format=rss&cc=ID&setlang=id&mkt=id-ID`,
      `https://www.bing.com/search?q=${encodeURIComponent(q)}&format=rss&cc=ID&setlang=id&mkt=id-ID`
    ]) {
      try {
        const b = await fetch(ep, { headers: { 'User-Agent': ua, 'Accept-Language': 'id-ID,id;q=0.9' } });
        if (b.ok) {
          const xml = await b.text();
          for (const it of xml.split('<item>').slice(1, 8)) {
            const title = cleanHtml((it.match(/<title>([\s\S]*?)<\/title>/i) || [])[1]);
            const url = cleanHtml((it.match(/<link>([\s\S]*?)<\/link>/i) || [])[1]);
            const snippet = cleanHtml((it.match(/<description>([\s\S]*?)<\/description>/i) || [])[1]);
            pushUnique({ title, url, snippet, category: ep.includes('/news/') ? 'news' : 'web' });
          }
        }
      } catch {}
    }
  }

  // 3. DuckDuckGo Instant Answer JSON API (never CAPTCHA-blocked)
  if (results.length < 3) {
    try {
      const ddg = await fetch(`https://api.duckduckgo.com/?q=${encodeURIComponent(q)}&format=json&no_html=1&skip_disambig=1`, { headers: { 'User-Agent': ua } });
      if (ddg.ok) {
        const d = await ddg.json();
        if (d.AbstractText && d.AbstractURL) pushUnique({ title: d.Heading || q, url: d.AbstractURL, snippet: d.AbstractText, category: 'general' });
        for (const rt of (d.RelatedTopics || []).slice(0, 5)) {
          if (rt.Text && rt.FirstURL) pushUnique({ title: rt.Text.slice(0, 90), url: rt.FirstURL, snippet: rt.Text, category: 'general' });
        }
      }
    } catch {}
  }

  // 4. Wikipedia ID/EN OpenSearch fallback
  if (results.length < 3) {
    for (const lang of ['id', 'en']) {
      try {
        const wk = await fetch(`https://${lang}.wikipedia.org/w/api.php?action=opensearch&search=${encodeURIComponent(q)}&limit=4&namespace=0&format=json`, { headers: { 'User-Agent': ua } });
        if (wk.ok) {
          const arr = await wk.json();
          const titles = arr[1] || [], descs = arr[2] || [], urls = arr[3] || [];
          for (let i = 0; i < titles.length; i++) {
            pushUnique({ title: titles[i], url: urls[i], snippet: descs[i] || `Wikipedia (${lang.toUpperCase()})`, category: 'reference' });
          }
        }
      } catch {}
    }
  }

  return res.status(200).json({
    ok: results.length > 0,
    status: results.length > 0 ? 'VERIFIED' : 'EMPTY',
    query: q,
    fetched_at: new Date().toISOString(),
    count: results.length,
    results: results.slice(0, 6)
  });
}
