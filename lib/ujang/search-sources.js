const PROSPECT_QUERY = /\b(?:prospek(?:\s+pelanggan)?|calon\s+(?:pelanggan|klien|pembeli|mitra)|(?:sales\s+)?leads?|target penjualan)\b/i;
const STOCK_NOISE = /\b(?:saham(?:nya)?|emiten|valuasi|dividen|trading|IHSG|harga saham)\b/i;

function cleanSearchText(value) {
  const names={amp:'&',quot:'"',apos:"'",lt:'<',gt:'>',nbsp:' ',ndash:'–',mdash:'—'};
  let text=String(value??'').slice(0,12000).replace(/<!\[CDATA\[|\]\]>/g,'');
  for(let i=0;i<2;i++) text=text.replace(/&(#x[\da-f]{1,6}|#\d{1,7}|amp|quot|apos|lt|gt|nbsp|ndash|mdash);/gi, (all,entity)=>{
    const e=entity.toLowerCase();
    if(e[0]!=='#') return names[e]??all;
    const n=e[1]==='x'?parseInt(e.slice(2),16):Number(e.slice(1));
    return n>31&&n<0x110000&&!(n>=0xd800&&n<=0xdfff)?String.fromCodePoint(n):' ';
  });
  return text.replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>/gi,' ').replace(/<[^>]*>/g,' ').replace(/[\x00-\x20\x7f\s]+/g,' ').trim();
}

function normalizeSearchUrl(raw) {
  let u;
  try {
    u=new URL(cleanSearchText(raw));
    if(/^(?:www\.)?bing\.com$/i.test(u.hostname) && /^\/news\/apiclick\.aspx$/i.test(u.pathname)){
      const direct=u.searchParams.get('url');
      if(direct) u=new URL(direct);
    }
    if(!['http:','https:'].includes(u.protocol)||u.username||u.password||u.port||!u.hostname.includes('.')||u.href.length>2048) return null;
    if(u.hostname.startsWith('[')||/^\d+\.\d+\.\d+\.\d+$/.test(u.hostname)||/\.(?:local|localhost|internal|test)$/i.test(u.hostname))return null;
    u.hash='';
    for(const k of [...u.searchParams.keys()]) if(/^utm_/i.test(k)||/^(?:fbclid|gclid|msclkid)$/i.test(k))u.searchParams.delete(k);
    return {url:u.href,host:u.hostname.replace(/^www\./i,''),link_kind:u.hostname==='news.google.com'?'aggregator':'direct'};
  } catch {return null;}
}

function sameSearchStory(a,b){
  if(a.source_kind!=='news'||b.source_kind!=='news')return false;
  const words=s=>s.toLowerCase().split(/\s+-\s+/)[0].match(/[\p{L}\d]+/gu)||[];
  const x=words(a.title),y=words(b.title);
  const drop=new Set(['bisnis','prospek','digital','pasar','yang','dari','untuk','daerah','hingga','paling','dengan','pada','untuk']);
  const ax=new Set(x.filter(v=>v.length>3&&!drop.has(v))),ay=new Set(y.filter(v=>v.length>3&&!drop.has(v)));
  const overlap=[...ax].filter(v=>ay.has(v)).length;
  return (overlap>=4&&overlap/Math.min(ax.size,ay.size)>=.75) ||
    (x[0]===y[0]&&x[0]?.length>3&&x.some(v=>/^\d{2,}$/.test(v)&&!/^20\d\d$/.test(v)&&y.includes(v)));
}

export async function searchPublicSources(q, {preferWeb=false}={}) {
  const prospect=PROSPECT_QUERY.test(q);
  const generic=/^(?:riset\s+)?(?:prospek\s+pelanggan|calon\s+pelanggan|prospek|leads?)$/i.test(q.trim());
  const focus=prospect?(generic?'penyedia internet ISP lokal Indonesia layanan kontak perusahaan':q.replace(PROSPECT_QUERY,'').trim()+' profil perusahaan layanan kontak') : q;

  const deadline = Date.now()+9000;
  const timedFetch = (url,options) => {
    const remaining=deadline-Date.now();
    if (remaining<=0) throw new Error('Search timeout');
    return fetch(url,{...options,signal:AbortSignal.timeout(Math.min(3000,remaining))});
  };


  const ua = 'Mozilla/5.0 (compatible; UJANGSearch/1.0)';
  const providerDiagnostics = [];
  const cleanHtml = cleanSearchText;
  const stop = new Set(['yang','dan','di','ke','dari','untuk','atau','dengan','kota','area','ini','itu','terbaru','hits','2025','2026']);
  const keywords = (prospect&&generic?'ISP internet jaringan broadband':q).toLowerCase().replace(/[^a-z0-9\s]/g, ' ').split(/\s+/).filter(w => w.length >= 3 && !stop.has(w));
  const isRelevant = (title, snippet) => {
    if (!keywords.length) return true;
    const hay = `${title} ${snippet}`.toLowerCase();
    return keywords.some(k => hay.includes(k));
  };
  const results = [];
  const ispSupport = /\b(?:isp|penyedia internet|internet service provider)\b/i.test(q) &&
    /\b(?:helpdesk|gangguan|dukungan|layanan pelanggan|customer support|tiket)\b/i.test(q);
  const supportFallback = ispSupport ? Promise.all(Object.entries(ISP_REFERENCES).filter(([, ref]) => ref.live)
    .map(async ([company, ref]) => {
      try {
        const html = await boundedPublicHtml(ref.url, fetch, 2500);
        const text = cleanSearchText(html.replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi, ' '));
        const evidence = text.match(ref.live)?.[0];
        return evidence ? { title: company.toUpperCase() + ' · Dukungan pelanggan ISP',
          url: ref.url, snippet: evidence, category: 'official_support' } : null;
      } catch { return null; }
    })) : null;
  const pushUnique = (item) => {
    const link=normalizeSearchUrl(item.url);
    const title=cleanHtml(item.title).slice(0,240);
    const snippet=cleanHtml(item.snippet).slice(0,450);
    if(!link||!title||!isRelevant(title,snippet)||results.length>=30)return;
    const source_kind=item.category==='news'||link.link_kind==='aggregator'?'news':
      item.category==='reviewed_official_reference'||/(?:^|\.)wikipedia\.org$/.test(link.host)?'reference':'website';
    if(prospect&&STOCK_NOISE.test(title))return;
    const row={title,snippet,...link,source_kind,category:item.category,publisher:cleanHtml(item.publisher).slice(0,90)||link.host,published_at:item.published_at||null};
    const index=results.findIndex(r=>r.url===row.url||sameSearchStory(r,row));
    if(index===-1)results.push(row);
    else if(results[index].link_kind==='aggregator'&&row.link_kind==='direct')results[index]=row;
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
      const gUrl = `https://www.googleapis.com/customsearch/v1?key=${encodeURIComponent(cseKey)}&cx=${encodeURIComponent(cseCx)}&q=${encodeURIComponent(focus)}&gl=id&hl=id&num=6`;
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
    const query=encodeURIComponent(focus);
    const newsQuery=encodeURIComponent(prospect&&generic?'industri ISP lokal Indonesia':q);
    const feeds=[
      ['bing_web_rss',`https://www.bing.com/search?q=${query}&format=rss&cc=ID&setlang=id&mkt=id-ID`,'web'],
      ['google_news_rss',`https://news.google.com/rss/search?q=${newsQuery}&hl=id&gl=ID&ceid=ID:id`,'news']
    ];
    if (/\b(berita|terbaru|news|hari ini)\b/i.test(q)) feeds.reverse();
    const addFeed=(xml,category)=>{
      if (!xml) return;
      for (const item of xml.split('<item>').slice(1,9)) {
        const title=cleanHtml(item.match(/<title>([\s\S]*?)<\/title>/i)?.[1]);
        const url=cleanHtml(item.match(/<link>([\s\S]*?)<\/link>/i)?.[1]);
        const snippet=cleanHtml(item.match(/<description>([\s\S]*?)<\/description>/i)?.[1]);
        const stamp=Date.parse(item.match(/<pubDate>([^<]+)<\/pubDate>/i)?.[1]);
        const publisher=cleanHtml(item.match(/<source\b[^>]*>([\s\S]*?)<\/source>/i)?.[1]);
        pushUnique({title,url,snippet,category,publisher,published_at:Number.isFinite(stamp)?new Date(stamp).toISOString():null});
      }
    };
    const responses=await Promise.all(feeds.map(([provider,url])=>fetchText(provider,url,{'Accept-Language':'id-ID,id;q=0.9'})));
    responses.forEach((xml,i)=>addFeed(xml,feeds[i][2]));
    if (results.length < 3 || (prospect && !results.some(r=>r.source_kind==='website'))) addFeed(await fetchText('bing_news_rss',`https://www.bing.com/news/search?q=${newsQuery}&format=rss&cc=ID&setlang=id&mkt=id-ID`),'news');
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

  if (results.length === 0 && supportFallback) {
    const evidence = (await supportFallback).filter(Boolean);
    for (const item of evidence) pushUnique(item);
    providerDiagnostics.push({ provider: 'verified_isp_support_pages', outcome: results.length ? 'RESULTS_FOUND' : 'EMPTY' });
    if (results.length === 0) {
      for (const [company, ref] of Object.entries(ISP_REFERENCES)) {
        if (!ref.live) continue;
        pushUnique({
          title: company.toUpperCase() + ' · Referensi dukungan pelanggan ISP',
          url: ref.url,
          snippet: 'Referensi resmi yang pernah ditinjau; pembacaan langsung pada permintaan ini belum terverifikasi. ' + ref.label,
          category: 'reviewed_official_reference'
        });
      }
    }
  }
  const score=r=>prospect||preferWeb?(r.source_kind==='website'?10:r.source_kind==='news'?0:-5)+
    (r.link_kind==='direct'?2:0)+(/\b(?:layanan|profil|kontak|mitra|pelanggan)\b/i.test(r.title+' '+r.snippet)?1:0):0;
  const selected=results.sort((a,b)=>score(b)-score(a)).slice(0,6);
  return {
    purpose:prospect?'prospect_research':'general_search',
    website_count:selected.filter(r=>r.source_kind==='website').length,
    ok: results.length > 0,
    status: results.length > 0 ? 'RESULTS_FOUND' : 'EMPTY',
    query: q,
    fetched_at: new Date().toISOString(),
    count: selected.length,
    results: selected,
    diagnostics: providerDiagnostics
  };
}

const ISP_DIRECTORY='https://apjii.or.id/anggota/penyelengara?legality=ISP';
const supportWords=/\b(?:help[ -]?desk|dukungan teknis|pengaduan gangguan|lapor(?:an|kan)? gangguan|layanan gangguan|customer (?:support|care))\b/i;

// Reviewed public first-party references. Never use a directory/search-supplied
// destination for a server request. A reference review is not a live fetch.
const ISP_REFERENCES = {
  'pt cyberindo aditama': {
    hosts:['cbn.id','cbn.net.id'],
    url:'https://www.cbn.id/id/news/Tips%20Internet/di-cbn-app-untuk-laporan-gangguan-internet-cbn-fiber',
    label:'Laporan gangguan dari aplikasi diCBN diteruskan ke Customer Care.',
    question:'Apakah laporan mengenai gangguan yang sama sudah otomatis dikelompokkan sebelum diteruskan ke teknisi?',
    reason:'CBN sudah punya alur laporan digital. Uji apakah pengelompokan bisa melengkapi alur itu, bukan menggantikan aplikasinya.',
    score:2, live:/lapor(?:an|kan)? gangguan/i
  },
  'pt melvar lintasnusa': {
    hosts:['melsa.net.id'],
    url:'https://melsa.net.id/main/support/faq',
    label:'FAQ Melsa menyebut helpdesk telepon 24 jam.',
    question:'Saat beberapa pelanggan menelepon soal gangguan yang sama, bagaimana helpdesk menyatukan laporan sebelum diteruskan ke teknisi?',
    reason:'Melsa punya helpdesk telepon. Belum ada bukti cara tim menggabungkan laporan yang masuk.',
    score:1, live:/Melsa Helpdesk.{0,100}24\s*jam.{0,40}telepon/i
  },
  'pt uninet media sakti': {
    hosts:['uninet.net.id'],
    url:'https://portal.uninet.net.id/Term.and.Condition.PT.Uninet.Media.Sakti.pdf#page=7',
    label:'Pasal 4.2 mendokumentasikan pengaduan gangguan 24/7 lewat telepon atau kanal tertulis seperti email.',
    question:'Kalau gangguan yang sama masuk lewat telepon dan email, apakah laporan sudah tergabung otomatis atau masih dicocokkan tim?',
    reason:'Dua kanal pengaduan terdokumentasi. Layak diuji apakah laporan lintas kanal menambah pekerjaan triase.',
    score:3
  }
};
const reviewDate='2026-12-14';
const companyKey=name=>name.toLowerCase().replace(/[^a-z0-9]+/g,' ').trim();
function hostMatches(candidate,domain){
  return candidate===domain || candidate.endsWith('.'+domain);
}
function indexedSupport(row,domains){
  try{
    const link=new URL(row.url);
    if(link.protocol!=='https:'||link.port||link.username||link.password||!domains.some(d=>hostMatches(link.hostname,d)))return false;
    if(/(?:^|\/)(?:login|signin|sign-in|auth)(?:\/|$)/i.test(link.pathname))return false;
    return supportWords.test(cleanSearchText(row.title)+' '+cleanSearchText(row.snippet));
  }catch{return false;}
}

export function parseIspDirectory(html,directory=ISP_DIRECTORY){
  const output=[];
  for(const row of String(html).slice(0,750000).split(/<h5\b[^>]*class=["'][^"']*font-medium text-uppercase mb-0[^"']*["'][^>]*>/i).slice(1)){
    const name=cleanSearchText(row.split(/<\/h5>/i)[0]).slice(0,130);
    const field=k=>{
      const re=new RegExp('>\\s*'+k+'\\s*<\\/span>\\s*<span[^>]*>\\s*:\\s*([\\s\\S]*?)<\\/span>','i');
      return cleanSearchText(row.match(re)?.[1]).slice(0,140);
    };
    const id=field('No - Reg');
    const kind=field('Jenis Perizinan');
    const domain=field('Domain').replace(/^https?:\/\//i,'').replace(/\/$/,'').toLowerCase();
    if(!/^\d{2,12}$/.test(id)||!/^PT[.\s]+[\p{L}\d]/iu.test(name)||!/(?:^|[\s,])ISP(?:$|[\s,])/i.test(kind))continue;
    const website=/^(?!\d+(?:\.\d+)+$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,24}$/.test(domain)&&!(/\.(?:local|test|internal|localhost)$/.test(domain))
      ? 'https://'+domain+'/' : null;
    if(!website||output.some(x=>x.registration===id))continue;
    output.push({company:name,brand:field('Nama Merk Usaha')||null,city:field('Kota')||null,region:field('Propinsi')||null,
      registration:id,website,directory_url:directory});
  }
  return output;
}

function inRegion(row,region){
  if(!region)return true;
  const n=s=>String(s||'').toLowerCase().replace(/[^\p{L}\d]+/gu,' ').trim();
  const a=n(region),b=n(row.city),c=n(row.region);
  return [b,c].some(v=>v===a||v.startsWith(a+' ')||v.endsWith(' '+a));
}

async function boundedPublicHtml(url,fetcher,ms=3200){
  const res=await fetcher(url,{redirect:'error',signal:AbortSignal.timeout(ms),headers:{Accept:'text/html','User-Agent':'UJANG-NexaFlow-PublicResearch/1.0'}});
  if(!res.ok||res.headers?.get('content-type')&&!res.headers.get('content-type').includes('text/html'))return '';
  const reader=res.body?.getReader();
  if(!reader)return '';
  let len=0,html='';
  const decoder=new TextDecoder();
  try{
    for(;;){
      const {value,done}=await reader.read();
      if(done)return html+decoder.decode();
      len+=value.length;
      if(len>750000)return '';
      html+=decoder.decode(value,{stream:true});
    }
  }finally{void reader.cancel().catch(()=>{});}
}

export async function findIspCandidates(region,{fetcher=fetch,lookup=searchPublicSources}={}){
  const pages=region?[1,2,3]:[1];
  const dirs=await Promise.all(pages.map(async i=>{
    const u=i===1?ISP_DIRECTORY:ISP_DIRECTORY+'&page='+i;
    try{return parseIspDirectory(await boundedPublicHtml(u,fetcher),u);}catch{return [];}
  }));
  const rows=dirs.flat();
  const matched=[...new Map(rows.filter(row=>inRegion(row,region)).map(row=>[row.registration,row])).values()];
  // Public registry only; do not email, call, store, or open arbitrary hosts supplied by a page.
  const selected=matched.filter(r=>! /\b(?:TBK|TELKOM INDONESIA|INDOSAT|LINTASARTA)\b/i.test(r.company)).slice(0,5);
  const enriched=await Promise.all(selected.map(async row=>{
    const host=new URL(row.website).hostname.replace(/^www\./,'');
    const ref=ISP_REFERENCES[companyKey(row.company)];
    const reviewed=ref&&ref.hosts.some(d=>hostMatches(host,d))?ref:null;
    let evidence=null;
    const viaRef=(kind)=>({url:reviewed.url,kind,label:reviewed.label,question:reviewed.question,reason:reviewed.reason,
      score:reviewed.score,reviewed_on:reviewDate});
    // Fixed first-party HTML, no redirects. PDF is a separately reviewed reference.
    if(reviewed?.live){
      try{
        const html=await boundedPublicHtml(reviewed.url,fetcher,2400);
        const body=html.replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi,' ').replace(/<[^>]*>/g,' ').replace(/\s+/g,' ');
        if(reviewed.live.test(body))evidence=viaRef('official_page');
      }catch{}
    }
    if(!evidence&&reviewed)evidence=viaRef('reviewed_official_reference');
    if(!evidence){
      const brand=cleanSearchText(row.brand&&row.brand!=='-'?row.brand:row.company).replace(/[^\p{L}\d .-]/gu,' ').trim();
      for(const q of ['site:'+host+' helpdesk dukungan teknis gangguan','site:'+host+' '+brand+' "lapor gangguan" OR "customer care"']){
        try{
          const hits=await lookup(q);
          const hit=hits?.results?.find(r=>indexedSupport(r,[host]));
          if(!hit)continue;
          evidence={url:hit.url,kind:'indexed_official_page',
            label:'Judul atau cuplikan dari domain resmi menyebut layanan dukungan.',
            question:'Bagaimana tim menyatukan laporan pelanggan tentang gangguan yang sama sebelum diteruskan ke teknisi?',
            reason:'Ada sinyal dukungan pelanggan dari domain resmi, tetapi alur penggabungan laporan belum terdokumentasi.',score:1};
          break;
        }catch{}
      }
    }
    return {...row,evidence};
  }));
  enriched.sort((a,b)=>(b.evidence?.score||0)-(a.evidence?.score||0));
  return {ok:rows.length>0,status:rows.length>0?(enriched.length?'CANDIDATES_FOUND':'NO_LOCAL_CANDIDATES'):'DIRECTORY_UNAVAILABLE',
    purpose:'isp_candidates',region:region||null,pages_checked:pages.length,pages_with_data:dirs.filter(x=>x.length).length,
    records_scanned:rows.length,registry:ISP_DIRECTORY,candidates:enriched.slice(0,3)};
}
