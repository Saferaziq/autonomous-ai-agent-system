export async function searchPublicSources(q) {
  const deadline = Date.now()+9000;
  const timedFetch = (url,options) => {
    const remaining=deadline-Date.now();
    if (remaining<=0) throw new Error('Search timeout');
    return fetch(url,{...options,signal:AbortSignal.timeout(Math.min(3000,remaining))});
  };


  const ua = 'Mozilla/5.0 (compatible; UJANGSearch/1.0)';
  const providerDiagnostics = [];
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
    try {
      const u=new URL(item.url);
      if (!['https:','http:'].includes(u.protocol) || u.username || u.password || results.length>=6) return;
      u.hash=''; item.url=u.href;
      item.title=cleanHtml(item.title).slice(0,240);
      if (!item.title || item.url.length>2048) return;
      item.snippet=cleanHtml(item.snippet).slice(0,600);
    } catch { return; }
    if (!results.some(r => r.url === item.url)) results.push(item);
  };
  const recordFailure = (provider, err) => providerDiagnostics.push({
    provider,
    outcome: 'ERROR',
    error_name: err?.name || 'Error',
    error_message: 'Provider tidak merespons dengan data yang valid.'
  });
  const fetchText = async (provider, url, headers = {}) => {
    try {
      const response = await timedFetch(url, { headers: { 'User-Agent': ua, ...headers } });
      providerDiagnostics.push({ provider, http_status: response.status, outcome: response.ok ? 'HTTP_OK' : 'HTTP_ERROR' });
      if (!response.ok) return null;
      return await response.text();
    } catch (err) {
      recordFailure(provider, err);
      return null;
    }
  };

  // Google Custom Search JSON API (only when configured).
  const cseKey = (process.env.GOOGLE_CSE_API_KEY || '').trim();
  const cseCx = (process.env.GOOGLE_CSE_CX || '').trim();
  if (cseKey && cseCx) {
    try {
      const gUrl = `https://www.googleapis.com/customsearch/v1?key=${encodeURIComponent(cseKey)}&cx=${encodeURIComponent(cseCx)}&q=${encodeURIComponent(q)}&gl=id&hl=id&num=6`;
      const gRes = await timedFetch(gUrl, { headers: { 'User-Agent': ua } });
      providerDiagnostics.push({ provider: 'google_cse', http_status: gRes.status, outcome: gRes.ok ? 'HTTP_OK' : 'HTTP_ERROR' });
      if (gRes.ok) {
        const gData = await gRes.json();
        for (const it of (gData.items || [])) pushUnique({ title: it.title, url: it.link, snippet: it.snippet || 'Google Search', category: 'google_web' });
      }
    } catch (err) { recordFailure('google_cse', err); }
  } else {
    providerDiagnostics.push({ provider: 'google_cse', outcome: 'SKIPPED', reason: 'GOOGLE_CSE_API_KEY atau GOOGLE_CSE_CX tidak tersedia.' });
  }

  if (results.length < 6) {
    const query=encodeURIComponent(q);
    const feeds=[
      ['bing_web_rss',`https://www.bing.com/search?q=${query}&format=rss&cc=ID&setlang=id&mkt=id-ID`,'web'],
      ['google_news_rss',`https://news.google.com/rss/search?q=${query}&hl=id&gl=ID&ceid=ID:id`,'news']
    ];
    if (/\b(berita|terbaru|news|hari ini)\b/i.test(q)) feeds.reverse();
    const addFeed=(xml,category)=>{
      if (!xml) return;
      for (const item of xml.split('<item>').slice(1,9)) {
        const title=cleanHtml(item.match(/<title>([\s\S]*?)<\/title>/i)?.[1]);
        const url=cleanHtml(item.match(/<link>([\s\S]*?)<\/link>/i)?.[1]);
        const snippet=cleanHtml(item.match(/<description>([\s\S]*?)<\/description>/i)?.[1]);
        const stamp=Date.parse(item.match(/<pubDate>([^<]+)<\/pubDate>/i)?.[1]);
        pushUnique({title,url,snippet,category,published_at:Number.isFinite(stamp)?new Date(stamp).toISOString():null});
      }
    };
    const responses=await Promise.all(feeds.map(([provider,url])=>fetchText(provider,url,{'Accept-Language':'id-ID,id;q=0.9'})));
    responses.forEach((xml,i)=>addFeed(xml,feeds[i][2]));
    if (results.length < 3) addFeed(await fetchText('bing_news_rss',`https://www.bing.com/news/search?q=${query}&format=rss&cc=ID&setlang=id&mkt=id-ID`),'news');
  }

  if (results.length < 3) {
    try {
      const ddgRes = await timedFetch(`https://api.duckduckgo.com/?q=${encodeURIComponent(q)}&format=json&no_html=1&skip_disambig=1`, { headers: { 'User-Agent': ua } });
      providerDiagnostics.push({ provider: 'duckduckgo_instant_answer', http_status: ddgRes.status, outcome: ddgRes.ok ? 'HTTP_OK' : 'HTTP_ERROR' });
      if (ddgRes.ok) {
        const d = await ddgRes.json();
        if (d.AbstractText && d.AbstractURL) pushUnique({ title: d.Heading || q, url: d.AbstractURL, snippet: d.AbstractText, category: 'general' });
        for (const rt of (d.RelatedTopics || []).slice(0, 5)) if (rt.Text && rt.FirstURL) pushUnique({ title: rt.Text.slice(0, 90), url: rt.FirstURL, snippet: rt.Text, category: 'general' });
      }
    } catch (err) { recordFailure('duckduckgo_instant_answer', err); }
  }

  if (results.length < 3) {
    for (const lang of ['id', 'en']) {
      const body = await fetchText(`wikipedia_${lang}`, `https://${lang}.wikipedia.org/w/api.php?action=opensearch&search=${encodeURIComponent(q)}&limit=4&namespace=0&format=json`);
      if (body) {
        try {
          const arr = JSON.parse(body);
          const titles = arr[1] || [], descs = arr[2] || [], urls = arr[3] || [];
          for (let i = 0; i < titles.length; i++) pushUnique({ title: titles[i], url: urls[i], snippet: descs[i] || `Wikipedia (${lang.toUpperCase()})`, category: 'reference' });
        } catch (err) { recordFailure(`wikipedia_${lang}_parse`, err); }
      }
    }
  }

  return {
    ok: results.length > 0,
    status: results.length > 0 ? 'RESULTS_FOUND' : 'EMPTY',
    query: q,
    fetched_at: new Date().toISOString(),
    count: results.length,
    results: results.slice(0, 6),
    diagnostics: providerDiagnostics
  };
}
